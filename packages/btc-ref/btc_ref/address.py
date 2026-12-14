"""Addresses and BIP-32 public derivation (reference implementation).

Implements, from the public BIPs only: BIP-32 public child derivation (CKDpub) and xpub
serialization, Base58Check, BIP-173 bech32 / BIP-350 bech32m segwit addresses, and the
Sablehold deposit descriptor: P2WSH sortedmulti(2, xpubA/0/i, xpubB/0/i, xpubC/0/i).
"""

from __future__ import annotations

import hashlib
import hmac

from .core import BtcError, hash160, p2wsh_script_pubkey, sha256, sha256d, sortedmulti_script

# ---------------------------------------------------------------- secp256k1 (public operations only)

P = 2**256 - 2**32 - 977
N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
G = (
    0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798,
    0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8,
)


def _add(a, b):
    if a is None:
        return b
    if b is None:
        return a
    if a[0] == b[0] and (a[1] + b[1]) % P == 0:
        return None
    if a == b:
        lam = 3 * a[0] * a[0] * pow(2 * a[1], P - 2, P) % P
    else:
        lam = (b[1] - a[1]) * pow(b[0] - a[0], P - 2, P) % P
    x = (lam * lam - a[0] - b[0]) % P
    return (x, (lam * (a[0] - x) - a[1]) % P)


def _mul(k, pt):
    r = None
    while k:
        if k & 1:
            r = _add(r, pt)
        pt = _add(pt, pt)
        k >>= 1
    return r


def decompress(pk: bytes):
    if len(pk) != 33 or pk[0] not in (2, 3):
        raise BtcError("bad compressed point")
    x = int.from_bytes(pk[1:], "big")
    if x >= P:
        raise BtcError("x out of range")
    y = pow((x * x * x + 7) % P, (P + 1) // 4, P)
    if (y * y - (x * x * x + 7)) % P != 0:
        raise BtcError("point not on curve")
    if (y & 1) != (pk[0] & 1):
        y = P - y
    return (x, y)


def compress(pt) -> bytes:
    return bytes([2 + (pt[1] & 1)]) + pt[0].to_bytes(32, "big")


# ---------------------------------------------------------------- base58

B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def b58encode(b: bytes) -> str:
    n = int.from_bytes(b, "big")
    s = ""
    while n:
        n, r = divmod(n, 58)
        s = B58[r] + s
    pad = len(b) - len(b.lstrip(b"\0"))
    return "1" * pad + s


def b58decode(s: str) -> bytes:
    n = 0
    for c in s:
        i = B58.find(c)
        if i < 0:
            raise BtcError("invalid base58 character")
        n = n * 58 + i
    body = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    pad = len(s) - len(s.lstrip("1"))
    return b"\0" * pad + body


def b58check_encode(payload: bytes) -> str:
    return b58encode(payload + sha256d(payload)[:4])


def b58check_decode(s: str) -> bytes:
    raw = b58decode(s)
    if len(raw) < 5 or sha256d(raw[:-4])[:4] != raw[-4:]:
        raise BtcError("bad base58 checksum")
    return raw[:-4]


# ---------------------------------------------------------------- BIP-32 public derivation

XPUB_VERSIONS = {
    bytes.fromhex("0488b21e"): "mainnet",  # xpub
    bytes.fromhex("043587cf"): "testnet",  # tpub
}


class ExtendedPublicKey:
    def __init__(self, depth: int, fingerprint: bytes, child: int, chain_code: bytes, key: bytes, version: bytes):
        self.depth = depth
        self.parent_fingerprint = fingerprint
        self.child = child
        self.chain_code = chain_code
        self.key = key
        self.version = version

    @classmethod
    def parse(cls, s: str) -> "ExtendedPublicKey":
        raw = b58check_decode(s)
        if len(raw) != 78:
            raise BtcError("extended key must be 78 bytes")
        version = raw[:4]
        if version not in XPUB_VERSIONS:
            raise BtcError("not an xpub/tpub")
        key = raw[45:78]
        decompress(key)
        return cls(raw[4], raw[5:9], int.from_bytes(raw[9:13], "big"), raw[13:45], key, version)

    def serialize(self) -> str:
        return b58check_encode(
            self.version + bytes([self.depth]) + self.parent_fingerprint + self.child.to_bytes(4, "big")
            + self.chain_code + self.key
        )

    def fingerprint(self) -> bytes:
        return hash160(self.key)[:4]

    def child_pub(self, i: int) -> "ExtendedPublicKey":
        if not 0 <= i < 2**31:
            raise BtcError("hardened derivation needs a private key")
        I = hmac.new(self.chain_code, self.key + i.to_bytes(4, "big"), hashlib.sha512).digest()
        il = int.from_bytes(I[:32], "big")
        if il >= N:
            raise BtcError("invalid child (IL >= n)")
        pt = _add(_mul(il, G), decompress(self.key))
        if pt is None:
            raise BtcError("invalid child (point at infinity)")
        return ExtendedPublicKey(self.depth + 1, self.fingerprint(), i, I[32:], compress(pt), self.version)

    def derive(self, path: list[int]) -> "ExtendedPublicKey":
        k = self
        for i in path:
            k = k.child_pub(i)
        return k


# ---------------------------------------------------------------- bech32 / bech32m

CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
BECH32_CONST = 1
BECH32M_CONST = 0x2BC830A3
HRP = {"mainnet": "bc", "testnet": "tb", "signet": "tb", "regtest": "bcrt"}


def _polymod(values):
    gen = [0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3]
    chk = 1
    for v in values:
        b = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ v
        for i in range(5):
            chk ^= gen[i] if ((b >> i) & 1) else 0
    return chk


def _hrp_expand(hrp):
    return [ord(x) >> 5 for x in hrp] + [0] + [ord(x) & 31 for x in hrp]


def _convertbits(data, frombits, tobits, pad):
    acc = 0
    bits = 0
    ret = []
    maxv = (1 << tobits) - 1
    for value in data:
        if value < 0 or value >> frombits:
            raise BtcError("bad convertbits input")
        acc = (acc << frombits) | value
        bits += frombits
        while bits >= tobits:
            bits -= tobits
            ret.append((acc >> bits) & maxv)
    if pad:
        if bits:
            ret.append((acc << (tobits - bits)) & maxv)
    elif bits >= frombits or ((acc << (tobits - bits)) & maxv):
        raise BtcError("bad padding")
    return ret


def bech32_encode_segwit(hrp: str, witver: int, prog: bytes) -> str:
    const = BECH32_CONST if witver == 0 else BECH32M_CONST
    data = [witver] + _convertbits(prog, 8, 5, True)
    pm = _polymod(_hrp_expand(hrp) + data + [0] * 6) ^ const
    checksum = [(pm >> 5 * (5 - i)) & 31 for i in range(6)]
    return hrp + "1" + "".join(CHARSET[d] for d in data + checksum)


def bech32_decode_segwit(hrp: str, addr: str) -> tuple[int, bytes]:
    if addr.lower() != addr and addr.upper() != addr:
        raise BtcError("mixed case")
    addr = addr.lower()
    pos = addr.rfind("1")
    if pos < 1 or pos + 7 > len(addr) or len(addr) > 90:
        raise BtcError("bad bech32 length/separator")
    if addr[:pos] != hrp:
        raise BtcError("wrong hrp")
    data = []
    for c in addr[pos + 1:]:
        i = CHARSET.find(c)
        if i < 0:
            raise BtcError("bad bech32 character")
        data.append(i)
    const = _polymod(_hrp_expand(hrp) + data)
    if const not in (BECH32_CONST, BECH32M_CONST):
        raise BtcError("bad bech32 checksum")
    witver = data[0]
    if witver > 16:
        raise BtcError("bad witness version")
    prog = bytes(_convertbits(data[1:-6], 5, 8, False))
    if not 2 <= len(prog) <= 40:
        raise BtcError("bad program length")
    if witver == 0 and len(prog) not in (20, 32):
        raise BtcError("bad v0 program length")
    if (witver == 0) != (const == BECH32_CONST):
        raise BtcError("wrong checksum variant for witness version")
    return witver, prog


BASE58_PREFIX = {
    "mainnet": {"p2pkh": 0x00, "p2sh": 0x05},
    "testnet": {"p2pkh": 0x6F, "p2sh": 0xC4},
    "signet": {"p2pkh": 0x6F, "p2sh": 0xC4},
    "regtest": {"p2pkh": 0x6F, "p2sh": 0xC4},
}


def address_to_script(addr: str, network: str) -> bytes:
    hrp = HRP[network]
    if addr.lower().startswith(hrp + "1"):
        witver, prog = bech32_decode_segwit(hrp, addr)
        return bytes([0 if witver == 0 else 0x50 + witver, len(prog)]) + prog
    payload = b58check_decode(addr)
    if len(payload) != 21:
        raise BtcError("bad base58 payload length")
    pfx = BASE58_PREFIX[network]
    if payload[0] == pfx["p2pkh"]:
        return bytes([0x76, 0xA9, 0x14]) + payload[1:] + bytes([0x88, 0xAC])
    if payload[0] == pfx["p2sh"]:
        return bytes([0xA9, 0x14]) + payload[1:] + bytes([0x87])
    raise BtcError("unknown base58 version byte for network")


def script_to_address(spk: bytes, network: str) -> str:
    hrp = HRP[network]
    if len(spk) >= 4 and (spk[0] == 0 or 0x51 <= spk[0] <= 0x60) and spk[1] == len(spk) - 2:
        witver = 0 if spk[0] == 0 else spk[0] - 0x50
        return bech32_encode_segwit(hrp, witver, spk[2:])
    pfx = BASE58_PREFIX[network]
    if len(spk) == 25 and spk[:3] == b"\x76\xa9\x14" and spk[23:] == b"\x88\xac":
        return b58check_encode(bytes([pfx["p2pkh"]]) + spk[3:23])
    if len(spk) == 23 and spk[:2] == b"\xa9\x14" and spk[22] == 0x87:
        return b58check_encode(bytes([pfx["p2sh"]]) + spk[2:22])
    raise BtcError("no address form for script")


# ---------------------------------------------------------------- deposit descriptor


def derive_deposit(xpubs: list[str], index: int, network: str, threshold: int = 2) -> dict:
    """P2WSH sortedmulti(threshold, xpub_k/0/index ...)."""
    if len(xpubs) != 3:
        raise BtcError("exactly three xpubs required")
    keys = [ExtendedPublicKey.parse(x).derive([0, index]).key for x in xpubs]
    ws = sortedmulti_script(threshold, keys)
    spk = p2wsh_script_pubkey(ws)
    return {
        "pubkeys": [k.hex() for k in keys],
        "witnessScript": ws.hex(),
        "scriptHash": sha256(ws).hex(),
        "scriptPubKey": spk.hex(),
        "address": script_to_address(spk, network),
    }
