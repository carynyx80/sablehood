"""Bitcoin consensus primitives used by Sablehold's SPV bridge (reference implementation).

Written from the Sablehold build spec (section 6.2) and Bitcoin's public consensus rules
(Bitcoin Core pow.cpp / arith_uint256 semantics, BIP-141 serialization, BIP-67, BIP-173/350).
Pure Python, standard library only. Byte-order conventions:

* "internal" order = the raw bytes produced by sha256d / stored inside headers and outpoints.
* "display" order = byte-reversed hex, as printed by Bitcoin Core RPC and block explorers.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field

# ---------------------------------------------------------------- constants

HEADER_SIZE = 80
DIFFICULTY_ADJUSTMENT_INTERVAL = 2016
TARGET_TIMESPAN = 14 * 24 * 60 * 60  # 1,209,600 s
TARGET_SPACING = 600
MTP_WINDOW = 11
MAX_MERKLE_DEPTH = 24

# consensus.powLimit for mainnet (and testnet3/testnet4/signet default): 0x00000000ffff...ff
MAINNET_POW_LIMIT = (1 << 224) - 1
# regtest powLimit: 0x7fffff00..00 range -> uint256{"7fff...ff"}
REGTEST_POW_LIMIT = (1 << 255) - 1


class BtcError(ValueError):
    """Raised for any malformed or consensus-invalid input."""


# ---------------------------------------------------------------- hashing


def sha256(b: bytes) -> bytes:
    return hashlib.sha256(b).digest()


def sha256d(b: bytes) -> bytes:
    return hashlib.sha256(hashlib.sha256(b).digest()).digest()


def hash160(b: bytes) -> bytes:
    return hashlib.new("ripemd160", hashlib.sha256(b).digest()).digest()


def to_display(h: bytes) -> str:
    return h[::-1].hex()


def from_display(s: str) -> bytes:
    b = bytes.fromhex(s)
    if len(b) != 32:
        raise BtcError("hash must be 32 bytes")
    return b[::-1]


def hash_to_int(h: bytes) -> int:
    """Interpret a sha256d digest as Bitcoin's little-endian uint256."""
    return int.from_bytes(h, "little")


# ---------------------------------------------------------------- headers


@dataclass(frozen=True)
class Header:
    version: int
    prev_hash: bytes  # internal order
    merkle_root: bytes  # internal order
    timestamp: int
    bits: int
    nonce: int
    raw: bytes

    @property
    def hash(self) -> bytes:
        return sha256d(self.raw)


def parse_header(raw: bytes) -> Header:
    if len(raw) != HEADER_SIZE:
        raise BtcError("header must be exactly 80 bytes")
    return Header(
        version=int.from_bytes(raw[0:4], "little", signed=True),
        prev_hash=raw[4:36],
        merkle_root=raw[36:68],
        timestamp=int.from_bytes(raw[68:72], "little"),
        bits=int.from_bytes(raw[72:76], "little"),
        nonce=int.from_bytes(raw[76:80], "little"),
        raw=raw,
    )


def serialize_header(version: int, prev_hash: bytes, merkle_root: bytes, timestamp: int, bits: int, nonce: int) -> bytes:
    return (
        version.to_bytes(4, "little", signed=version < 0)
        + prev_hash
        + merkle_root
        + timestamp.to_bytes(4, "little")
        + bits.to_bytes(4, "little")
        + nonce.to_bytes(4, "little")
    )


# ---------------------------------------------------------------- compact targets


@dataclass(frozen=True)
class Compact:
    target: int
    negative: bool
    overflow: bool


def decode_compact(bits: int) -> Compact:
    """arith_uint256::SetCompact, including the negative/overflow flags."""
    if not 0 <= bits <= 0xFFFFFFFF:
        raise BtcError("nBits must be a uint32")
    size = bits >> 24
    word = bits & 0x007FFFFF
    if size <= 3:
        word >>= 8 * (3 - size)  # Core shifts nWord itself, so the flags below see the shifted value
        target = word
    else:
        target = word << (8 * (size - 3))
    negative = word != 0 and (bits & 0x00800000) != 0
    overflow = word != 0 and (size > 34 or (word > 0xFF and size > 33) or (word > 0xFFFF and size > 32))
    if overflow:
        # arith_uint256 would silently truncate; callers must reject on the flag.
        target &= (1 << 256) - 1
    return Compact(target=target, negative=negative, overflow=overflow)


def target_from_bits(bits: int, pow_limit: int = MAINNET_POW_LIMIT) -> int:
    """DeriveTarget(): reject negative, zero, overflow, or above powLimit."""
    c = decode_compact(bits)
    if c.negative:
        raise BtcError("negative compact target")
    if c.overflow:
        raise BtcError("compact target overflows 256 bits")
    if c.target == 0:
        raise BtcError("zero target")
    if c.target > pow_limit:
        raise BtcError("target above proof-of-work limit")
    return c.target


def encode_compact(target: int) -> int:
    """arith_uint256::GetCompact (non-negative input)."""
    if target < 0 or target >= 1 << 256:
        raise BtcError("target must be a uint256")
    size = (target.bit_length() + 7) // 8
    if size <= 3:
        compact = (target << (8 * (3 - size))) & 0xFFFFFFFF
    else:
        compact = (target >> (8 * (size - 3))) & 0xFFFFFFFF
    if compact & 0x00800000:
        compact >>= 8
        size += 1
    return (compact | (size << 24)) & 0xFFFFFFFF


def check_pow(header_hash: bytes, bits: int, pow_limit: int = MAINNET_POW_LIMIT) -> bool:
    try:
        target = target_from_bits(bits, pow_limit)
    except BtcError:
        return False
    return hash_to_int(header_hash) <= target


# ---------------------------------------------------------------- retarget / work / MTP


def retarget(prev_bits: int, first_block_time: int, last_block_time: int, pow_limit: int = MAINNET_POW_LIMIT) -> int:
    """CalculateNextWorkRequired() for mainnet rules (no BIP94, retargeting on)."""
    actual = last_block_time - first_block_time
    if actual < TARGET_TIMESPAN // 4:
        actual = TARGET_TIMESPAN // 4
    if actual > TARGET_TIMESPAN * 4:
        actual = TARGET_TIMESPAN * 4
    new = decode_compact(prev_bits).target
    new = (new * actual) & ((1 << 256) - 1)  # arith_uint256 multiplication is mod 2^256
    new //= TARGET_TIMESPAN
    if new > pow_limit:
        new = pow_limit
    return encode_compact(new)


def retarget_clamp(first_block_time: int, last_block_time: int) -> str:
    actual = last_block_time - first_block_time
    if actual < TARGET_TIMESPAN // 4:
        return "lower"
    if actual > TARGET_TIMESPAN * 4:
        return "upper"
    return "none"


def block_work(bits: int) -> int:
    """GetBlockProof(): 2^256 / (target + 1), zero for invalid nBits."""
    c = decode_compact(bits)
    if c.negative or c.overflow or c.target == 0:
        return 0
    return (1 << 256) // (c.target + 1)


def median_time_past(timestamps: list[int]) -> int:
    """GetMedianTimePast() over the last <=11 timestamps (oldest first)."""
    window = list(timestamps[-MTP_WINDOW:])
    if not window:
        raise BtcError("no timestamps")
    window.sort()
    return window[len(window) // 2]


def expected_bits(height: int, parent_bits: int, epoch_first_time: int, parent_time: int,
                  pow_limit: int = MAINNET_POW_LIMIT) -> int:
    """nBits the block at `height` must carry (mainnet rules)."""
    if height % DIFFICULTY_ADJUSTMENT_INTERVAL != 0:
        return parent_bits
    return retarget(parent_bits, epoch_first_time, parent_time, pow_limit)


def validate_chain(headers: list[bytes], start_height: int, mtp_history: list[int],
                   epoch_first_time: int, pow_limit: int = MAINNET_POW_LIMIT,
                   parent: bytes | None = None) -> list[dict]:
    """Validate a contiguous run of headers following a known parent.

    `mtp_history` = timestamps of up to 11 ancestors (oldest first), the last being the parent.
    `epoch_first_time` = timestamp of the first block of the parent's retarget epoch.
    `parent` = the parent's 80-byte header (when given, the first header's link and nBits are checked too).
    Returns per-header info; raises BtcError on the first invalid header.
    """
    if not mtp_history:
        raise BtcError("need parent timestamp")
    out = []
    hist = list(mtp_history[-MTP_WINDOW:])
    parent_bits = parse_header(parent).bits if parent is not None else None
    parent_hash = sha256d(parent) if parent is not None else None
    first_time = epoch_first_time
    for i, raw in enumerate(headers):
        h = parse_header(raw)
        height = start_height + i
        if parent_hash is not None and h.prev_hash != parent_hash:
            raise BtcError(f"broken link at height {height}")
        if parent_bits is not None:
            want = expected_bits(height, parent_bits, first_time, hist[-1], pow_limit)
            if h.bits != want:
                raise BtcError(f"wrong nBits at height {height}")
        if not check_pow(h.hash, h.bits, pow_limit):
            raise BtcError(f"insufficient proof of work at height {height}")
        if h.timestamp <= median_time_past(hist):
            raise BtcError(f"timestamp not above median-time-past at height {height}")
        if height % DIFFICULTY_ADJUSTMENT_INTERVAL == 0:
            first_time = h.timestamp
        hist = (hist + [h.timestamp])[-MTP_WINDOW:]
        parent_bits = h.bits
        parent_hash = h.hash
        out.append({"height": height, "hash": h.hash, "work": block_work(h.bits)})
    return out


# ---------------------------------------------------------------- merkle


def merkle_root(txids: list[bytes]) -> bytes:
    """Bitcoin merkle root over internal-order txids (odd levels duplicate the last hash)."""
    if not txids:
        raise BtcError("empty tx list")
    level = list(txids)
    while len(level) > 1:
        if len(level) % 2:
            level.append(level[-1])
        level = [sha256d(level[i] + level[i + 1]) for i in range(0, len(level), 2)]
    return level[0]


def merkle_proof(txids: list[bytes], index: int) -> list[bytes]:
    if not 0 <= index < len(txids):
        raise BtcError("index out of range")
    proof = []
    level = list(txids)
    idx = index
    while len(level) > 1:
        if len(level) % 2:
            level.append(level[-1])
        proof.append(level[idx ^ 1])
        level = [sha256d(level[i] + level[i + 1]) for i in range(0, len(level), 2)]
        idx >>= 1
    return proof


def merkle_verify(leaf: bytes, proof: list[bytes], index: int, root: bytes) -> bool:
    """Verify an inclusion proof. Index must fit in the proof height; depth <= 24."""
    if len(proof) > MAX_MERKLE_DEPTH:
        return False
    if index < 0 or index >> len(proof) != 0:
        return False
    h = leaf
    for sib in proof:
        if index & 1:
            h = sha256d(sib + h)
        else:
            h = sha256d(h + sib)
        index >>= 1
    return h == root


# ---------------------------------------------------------------- transactions

MAX_COMPACT_SIZE = 0x02000000  # Core MAX_SIZE


class Reader:
    def __init__(self, data: bytes):
        self.data = data
        self.pos = 0

    def take(self, n: int) -> bytes:
        if n < 0 or self.pos + n > len(self.data):
            raise BtcError("truncated")
        b = self.data[self.pos:self.pos + n]
        self.pos += n
        return b

    def u32(self) -> int:
        return int.from_bytes(self.take(4), "little")

    def u64(self) -> int:
        return int.from_bytes(self.take(8), "little")

    def varint(self) -> int:
        """CompactSize, canonical encodings only (as Core's ReadCompactSize)."""
        first = self.take(1)[0]
        if first < 0xFD:
            return first
        if first == 0xFD:
            v = int.from_bytes(self.take(2), "little")
            if v < 0xFD:
                raise BtcError("non-canonical varint")
        elif first == 0xFE:
            v = int.from_bytes(self.take(4), "little")
            if v < 0x10000:
                raise BtcError("non-canonical varint")
        else:
            v = int.from_bytes(self.take(8), "little")
            if v < 0x100000000:
                raise BtcError("non-canonical varint")
        if v > MAX_COMPACT_SIZE:
            raise BtcError("varint too large")
        return v


def read_varint(data: bytes, pos: int = 0) -> tuple[int, int]:
    r = Reader(data)
    r.pos = pos
    v = r.varint()
    return v, r.pos


def encode_varint(n: int) -> bytes:
    if n < 0xFD:
        return bytes([n])
    if n <= 0xFFFF:
        return b"\xfd" + n.to_bytes(2, "little")
    if n <= 0xFFFFFFFF:
        return b"\xfe" + n.to_bytes(4, "little")
    return b"\xff" + n.to_bytes(8, "little")


@dataclass
class TxIn:
    prev_txid: bytes
    prev_vout: int
    script_sig: bytes
    sequence: int


@dataclass
class TxOut:
    value: int
    script: bytes


@dataclass
class Tx:
    version: int
    inputs: list[TxIn] = field(default_factory=list)
    outputs: list[TxOut] = field(default_factory=list)
    locktime: int = 0
    raw: bytes = b""

    @property
    def txid(self) -> bytes:
        return sha256d(self.raw)


def parse_tx(raw: bytes) -> Tx:
    """Parse a stripped (non-witness) serialization. Rejects the segwit marker, 64-byte
    transactions, empty input/output lists and trailing bytes."""
    if len(raw) == 64:
        raise BtcError("64-byte transaction rejected")
    r = Reader(raw)
    version = int.from_bytes(r.take(4), "little", signed=True)
    n_in = r.varint()
    if n_in == 0:
        # A 0x00 here is the BIP-144 segwit marker; a stripped tx always has inputs.
        raise BtcError("segwit marker / zero inputs")
    # each input is at least 41 bytes
    if n_in * 41 > len(raw) - r.pos:
        raise BtcError("truncated")
    inputs = []
    for _ in range(n_in):
        txid = r.take(32)
        vout = r.u32()
        slen = r.varint()
        ss = r.take(slen)
        seq = r.u32()
        inputs.append(TxIn(txid, vout, ss, seq))
    n_out = r.varint()
    if n_out == 0:
        raise BtcError("no outputs")
    if n_out * 9 > len(raw) - r.pos:
        raise BtcError("truncated")
    outputs = []
    for _ in range(n_out):
        value = r.u64()
        slen = r.varint()
        outputs.append(TxOut(value, r.take(slen)))
    locktime = r.u32()
    if r.pos != len(raw):
        raise BtcError("trailing bytes")
    return Tx(version, inputs, outputs, locktime, raw)


def strip_witness(raw: bytes) -> bytes:
    """Convert a BIP-144 serialization to the stripped (txid) serialization."""
    if len(raw) > 6 and raw[4] == 0x00 and raw[5] != 0x00:
        r = Reader(raw)
        version = r.take(4)
        r.take(2)  # marker, flag
        start = r.pos
        n_in = r.varint()
        for _ in range(n_in):
            r.take(36)
            r.take(r.varint())
            r.take(4)
        n_out = r.varint()
        for _ in range(n_out):
            r.take(8)
            r.take(r.varint())
        body = raw[start:r.pos]
        for _ in range(n_in):
            for _ in range(r.varint()):
                r.take(r.varint())
        locktime = r.take(4)
        if r.pos != len(raw):
            raise BtcError("trailing bytes")
        return version + body + locktime
    return raw


def split_block(raw: bytes) -> tuple[bytes, list[bytes]]:
    """Split a serialized block into its header and the list of full tx serializations."""
    header = raw[:80]
    r = Reader(raw)
    r.pos = 80
    n = r.varint()
    txs = []
    for _ in range(n):
        start = r.pos
        r.take(4)
        segwit = r.data[r.pos] == 0 and r.data[r.pos + 1] != 0
        if segwit:
            r.take(2)
        n_in = r.varint()
        for _ in range(n_in):
            r.take(36)
            r.take(r.varint())
            r.take(4)
        n_out = r.varint()
        for _ in range(n_out):
            r.take(8)
            r.take(r.varint())
        if segwit:
            for _ in range(n_in):
                for _ in range(r.varint()):
                    r.take(r.varint())
        r.take(4)
        txs.append(raw[start:r.pos])
    if r.pos != len(raw):
        raise BtcError("trailing bytes after block")
    return header, txs


# ---------------------------------------------------------------- scripts

OP_0 = 0x00
OP_1 = 0x51
OP_RETURN = 0x6A
OP_DUP = 0x76
OP_EQUAL = 0x87
OP_EQUALVERIFY = 0x88
OP_HASH160 = 0xA9
OP_CHECKSIG = 0xAC
OP_CHECKMULTISIG = 0xAE


def classify_script(spk: bytes) -> str:
    """Standard output pattern of a scriptPubKey."""
    n = len(spk)
    if n == 22 and spk[0] == OP_0 and spk[1] == 0x14:
        return "p2wpkh"
    if n == 34 and spk[0] == OP_0 and spk[1] == 0x20:
        return "p2wsh"
    if n == 34 and spk[0] == OP_1 and spk[1] == 0x20:
        return "p2tr"
    if n == 25 and spk[0] == OP_DUP and spk[1] == OP_HASH160 and spk[2] == 0x14 and spk[23] == OP_EQUALVERIFY \
            and spk[24] == OP_CHECKSIG:
        return "p2pkh"
    if n == 23 and spk[0] == OP_HASH160 and spk[1] == 0x14 and spk[22] == OP_EQUAL:
        return "p2sh"
    if n >= 1 and spk[0] == OP_RETURN:
        return "op_return"
    if (n == 35 and spk[0] == 0x21 and spk[34] == OP_CHECKSIG) or (n == 67 and spk[0] == 0x41 and spk[66] == OP_CHECKSIG):
        return "p2pk"
    return "other"


WITHDRAWAL_TYPES = ("p2wpkh", "p2wsh", "p2tr", "p2pkh", "p2sh")


def is_withdrawal_script(spk: bytes) -> bool:
    return classify_script(spk) in WITHDRAWAL_TYPES


def sortedmulti_script(m: int, pubkeys: list[bytes]) -> bytes:
    """`sortedmulti(m, ...)` witness script: keys sorted lexicographically (BIP-67)."""
    n = len(pubkeys)
    if not 1 <= m <= n <= 16:
        raise BtcError("bad multisig parameters")
    for pk in pubkeys:
        if len(pk) != 33 or pk[0] not in (2, 3):
            raise BtcError("compressed public keys required")
    keys = sorted(pubkeys)
    s = bytes([OP_1 + m - 1])
    for pk in keys:
        s += bytes([33]) + pk
    s += bytes([OP_1 + n - 1, OP_CHECKMULTISIG])
    return s


def p2wsh_script_pubkey(witness_script: bytes) -> bytes:
    return bytes([OP_0, 0x20]) + sha256(witness_script)
