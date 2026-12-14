"""Sablehold WOTS+ reference implementation (Python).

Written from Appendix Q, section Q5 of docs/spec/build-prompt.md only.
This module is the independent reference that the TypeScript library
(`@sablehold/wots`) and the Solidity verifier are checked against via the
known-answer tests in `kat/`.

Conventions (Q4):
  * every integer inside a hashed byte string is big-endian, fixed width
    (u32 = 4 bytes, u256 = 32 bytes); addresses are the raw 20 bytes;
  * H = Keccak-256 with the original Keccak padding (Ethereum's keccak256),
    NOT FIPS-202 SHA3-256;
  * ASCII tags are raw UTF-8 bytes, no length prefix, no terminator.
"""

from __future__ import annotations

from Crypto.Hash import keccak as _keccak

# ---------------------------------------------------------------- Q5.1 params
N = 32
W = 16
LEN1 = 64
LEN2 = 3
LEN = 67
STEPS = 15
H_TREE = 10
LEAVES = 1024
SIG_BYTES = 4 + 32 + LEN * 32 + H_TREE * 32  # 2500
assert SIG_BYTES == 2500

# ADRS types (Q5.2)
T_CHAIN = 0
T_LEAF_PK = 1
T_TREE_NODE = 2
T_ROOT = 3
T_SECRET = 4

SK_SEED_TAG = b"sablehold/v1/sk-seed"
PUB_SEED_TAG = b"sablehold/v1/pub-seed"

# Signature layout (Q5.6)
OFF_LEAF = 0
OFF_PUBSEED = 4
OFF_CHAINS = 36
OFF_AUTH = OFF_CHAINS + LEN * 32  # 2180
assert OFF_AUTH == 2180


# ---------------------------------------------------------------- helpers
def H(*parts: bytes) -> bytes:
    """Keccak-256 of the concatenation of parts."""
    return _keccak.new(data=b"".join(parts), digest_bits=256).digest()


def u32(x: int) -> bytes:
    if not 0 <= x < 2**32:
        raise ValueError("u32 out of range")
    return x.to_bytes(4, "big")


def u256(x: int) -> bytes:
    if not 0 <= x < 2**256:
        raise ValueError("u256 out of range")
    return x.to_bytes(32, "big")


def address_bytes(a: str | bytes) -> bytes:
    if isinstance(a, bytes):
        b = a
    else:
        s = a[2:] if a.lower().startswith("0x") else a
        b = bytes.fromhex(s)
    if len(b) != 20:
        raise ValueError("address must be 20 bytes")
    return b


def adrs_int(type_: int = 0, leaf: int = 0, chain: int = 0, step: int = 0,
             height: int = 0, index: int = 0) -> int:
    """ADRS as a uint256 (Q5.2)."""
    for v in (type_, leaf, chain, step, height, index):
        if not 0 <= v < 2**32:
            raise ValueError("ADRS field out of u32 range")
    return ((type_ << 224) | (leaf << 192) | (chain << 160) | (step << 128)
            | (height << 96) | (index << 64))


def adrs(type_: int = 0, leaf: int = 0, chain: int = 0, step: int = 0,
         height: int = 0, index: int = 0) -> bytes:
    """ADRS as 32 bytes: type|leaf|chain|step|height|index (u32 each) | 8 zero bytes."""
    return adrs_int(type_, leaf, chain, step, height, index).to_bytes(32, "big")


# ---------------------------------------------------------------- Q5.3 seeds
def ctx_bytes(chain_id: int, vault: str | bytes, epoch: int) -> bytes:
    """ctx = u256(chainId) || vault(20 bytes) || u32(epoch) -- 56 bytes."""
    c = u256(chain_id) + address_bytes(vault) + u32(epoch)
    assert len(c) == 56
    return c


def derive_seeds(master: bytes, chain_id: int, vault: str | bytes, epoch: int) -> tuple[bytes, bytes]:
    """Returns (skSeed, pubSeed)."""
    if len(master) != 32:
        raise ValueError("master secret must be 32 bytes")
    c = ctx_bytes(chain_id, vault, epoch)
    sk_seed = H(SK_SEED_TAG, master, c)
    pub_seed = H(PUB_SEED_TAG, master, c)
    return sk_seed, pub_seed


# ---------------------------------------------------------------- Q5.4 hashes
def sk(sk_seed: bytes, leaf: int, c: int) -> bytes:
    """Secret chain start: H(skSeed || ADRS(type=4, leaf, chain=c)) -- 64-byte input."""
    return H(sk_seed, adrs(T_SECRET, leaf=leaf, chain=c))


def F(pub_seed: bytes, leaf: int, c: int, s: int, x: bytes) -> bytes:
    """Chain step: H(pubSeed || ADRS(type=0, leaf, chain=c, step=s) || x) -- 96-byte input."""
    return H(pub_seed, adrs(T_CHAIN, leaf=leaf, chain=c, step=s), x)


def chain(x: bytes, pub_seed: bytes, leaf: int, c: int, start: int, count: int) -> bytes:
    for s in range(start, start + count):
        x = F(pub_seed, leaf, c, s, x)
    return x


def chain_end(sk_seed: bytes, pub_seed: bytes, leaf: int, c: int) -> bytes:
    return chain(sk(sk_seed, leaf, c), pub_seed, leaf, c, 0, STEPS)


def leaf_compress(pub_seed: bytes, leaf: int, ends: list[bytes]) -> bytes:
    """H(pubSeed || ADRS(type=1, leaf) || e_0 || ... || e_66) -- 2,208-byte input."""
    assert len(ends) == LEN
    return H(pub_seed, adrs(T_LEAF_PK, leaf=leaf), *ends)


def pk_leaf(sk_seed: bytes, pub_seed: bytes, leaf: int) -> bytes:
    return leaf_compress(pub_seed, leaf, [chain_end(sk_seed, pub_seed, leaf, c) for c in range(LEN)])


def tree_node(pub_seed: bytes, h: int, i: int, left: bytes, right: bytes) -> bytes:
    """node(h, i) = H(pubSeed || ADRS(type=2, height=h, index=i) || left || right) -- 128-byte input."""
    return H(pub_seed, adrs(T_TREE_NODE, height=h, index=i), left, right)


def account_root(pub_seed: bytes, merkle_root: bytes) -> bytes:
    """root = H(pubSeed || ADRS(type=3) || merkleRoot) -- 96-byte input."""
    return H(pub_seed, adrs(T_ROOT), merkle_root)


class Tree:
    """levels[h][i] = node(h, i); levels[0] are the 1,024 leaf public keys."""

    def __init__(self, pub_seed: bytes, levels: list[list[bytes]]):
        assert len(levels) == H_TREE + 1 and len(levels[0]) == LEAVES and len(levels[H_TREE]) == 1
        self.pub_seed = pub_seed
        self.levels = levels
        self.merkle_root = levels[H_TREE][0]
        self.root = account_root(pub_seed, self.merkle_root)

    def node(self, h: int, i: int) -> bytes:
        return self.levels[h][i]

    def pk_leaf(self, leaf: int) -> bytes:
        return self.levels[0][leaf]

    def auth_path(self, leaf: int) -> list[bytes]:
        return [self.levels[h][(leaf >> h) ^ 1] for h in range(H_TREE)]


def build_tree(sk_seed: bytes, pub_seed: bytes) -> Tree:
    level = [pk_leaf(sk_seed, pub_seed, i) for i in range(LEAVES)]
    levels = [level]
    for h in range(1, H_TREE + 1):
        prev = levels[h - 1]
        levels.append([tree_node(pub_seed, h, i, prev[2 * i], prev[2 * i + 1])
                       for i in range(len(prev) // 2)])
    return Tree(pub_seed, levels)


# ---------------------------------------------------------------- Q5.5 digits
def checksum(d64: list[int]) -> int:
    return sum(15 - d for d in d64)


def digits(m: bytes) -> list[int]:
    if len(m) != 32:
        raise ValueError("digest must be 32 bytes")
    d = []
    for j in range(32):
        d.append(m[j] >> 4)
        d.append(m[j] & 0x0F)
    C = checksum(d)
    assert 0 <= C <= 960
    d.append((C >> 8) & 0xF)
    d.append((C >> 4) & 0xF)
    d.append(C & 0xF)
    assert len(d) == LEN
    return d


# ---------------------------------------------------------------- Q5.6 sign
def sign(tree: Tree, sk_seed: bytes, leaf: int, m: bytes) -> bytes:
    if not 0 <= leaf < LEAVES:
        raise ValueError("leaf out of range")
    pub_seed = tree.pub_seed
    d = digits(m)
    sigmas = [chain(sk(sk_seed, leaf, c), pub_seed, leaf, c, 0, d[c]) for c in range(LEN)]
    auth = tree.auth_path(leaf)
    out = u32(leaf) + pub_seed + b"".join(sigmas) + b"".join(auth)
    assert len(out) == SIG_BYTES
    return out


# ---------------------------------------------------------------- Q5.7 verify
def verify(m: bytes, root: bytes, leaf: int, sig: bytes) -> bool:
    """Never raises on malformed input; returns False instead."""
    try:
        if not isinstance(sig, (bytes, bytearray)) or len(sig) != SIG_BYTES:
            return False
        if not isinstance(leaf, int) or leaf < 0 or leaf >= LEAVES:
            return False
        if not isinstance(m, (bytes, bytearray)) or len(m) != 32:
            return False
        if not isinstance(root, (bytes, bytearray)) or len(root) != 32:
            return False
        sig = bytes(sig)
        if int.from_bytes(sig[0:4], "big") != leaf:
            return False
        pub_seed = sig[OFF_PUBSEED:OFF_PUBSEED + 32]
        d = digits(bytes(m))
        ends = []
        for c in range(LEN):
            sigma = sig[OFF_CHAINS + 32 * c:OFF_CHAINS + 32 * (c + 1)]
            ends.append(chain(sigma, pub_seed, leaf, c, d[c], STEPS - d[c]))
        x = leaf_compress(pub_seed, leaf, ends)
        idx = leaf
        for h in range(H_TREE):
            a = sig[OFF_AUTH + 32 * h:OFF_AUTH + 32 * (h + 1)]
            node_adrs = adrs(T_TREE_NODE, height=h + 1, index=idx >> 1)
            if idx & 1 == 0:
                x = H(pub_seed, node_adrs, x, a)
            else:
                x = H(pub_seed, node_adrs, a, x)
            idx >>= 1
        return account_root(pub_seed, x) == bytes(root)
    except Exception:  # malformed input must never raise
        return False


def hex0x(b: bytes) -> str:
    return "0x" + b.hex()
