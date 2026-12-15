import hashlib
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import wots_ref as w  # noqa: E402

VAULT = "0x00000000000000000000000000000000000000c1"


# ------------------------------------------------------------ hash function
def test_keccak_is_not_sha3():
    # Ethereum keccak256("") vs FIPS-202 SHA3-256("")
    k = w.H(b"")
    assert k.hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
    assert hashlib.sha3_256(b"").hexdigest() == "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a"
    assert k != hashlib.sha3_256(b"").digest()


def test_keccak_known_vector():
    # keccak256("abc") (original Keccak padding)
    assert w.H(b"abc").hex() == "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45"
    assert w.H(b"a", b"bc") == w.H(b"abc")


# ------------------------------------------------------------ params / ADRS
def test_parameters():
    assert (w.N, w.W, w.LEN1, w.LEN2, w.LEN, w.STEPS, w.H_TREE, w.LEAVES, w.SIG_BYTES) == (
        32, 16, 64, 3, 67, 15, 10, 1024, 2500)
    assert w.OFF_AUTH == 2180


def test_adrs_layout():
    a = w.adrs(1, leaf=2, chain=3, step=4, height=5, index=6)
    assert a == (bytes.fromhex("00000001 00000002 00000003 00000004 00000005 00000006".replace(" ", ""))
                 + b"\x00" * 8)
    assert int.from_bytes(a, "big") == w.adrs_int(1, 2, 3, 4, 5, 6)
    assert w.adrs(3) == b"\x00\x00\x00\x03" + b"\x00" * 28
    assert w.adrs_int(0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF) == \
        (2**256 - 1) ^ (2**64 - 1)
    with pytest.raises(ValueError):
        w.adrs(2**32)


def test_ctx_is_56_bytes_and_big_endian():
    c = w.ctx_bytes(4663, VAULT, 1)
    assert len(c) == 56
    assert c[:32] == (4663).to_bytes(32, "big")
    assert c[32:52] == bytes.fromhex("00" * 19 + "c1")
    assert c[52:] == b"\x00\x00\x00\x01"


def test_seed_derivation_formula():
    m = bytes(range(32))
    sk, pk = w.derive_seeds(m, 4663, VAULT, 0)
    c = w.ctx_bytes(4663, VAULT, 0)
    assert sk == w.H(b"sablehood/v1/sk-seed" + m + c)
    assert pk == w.H(b"sablehood/v1/pub-seed" + m + c)
    # different chain / vault / epoch => unrelated seeds
    assert w.derive_seeds(m, 46630, VAULT, 0) != (sk, pk)
    assert w.derive_seeds(m, 4663, VAULT, 1) != (sk, pk)
    assert w.derive_seeds(m, 4663, "0x" + "00" * 19 + "c2", 0) != (sk, pk)


# ------------------------------------------------------------ Q5.5 sanity vectors
def test_digits_zero():
    d = w.digits(b"\x00" * 32)
    assert d[:64] == [0] * 64
    assert w.checksum(d[:64]) == 960 == 0x3C0
    assert d[64:] == [3, 12, 0]


def test_digits_ff():
    d = w.digits(b"\xff" * 32)
    assert d[:64] == [15] * 64
    assert w.checksum(d[:64]) == 0
    assert d[64:] == [0, 0, 0]


def test_digits_pattern():
    m = bytes([0x01, 0x23, 0x45, 0x67, 0x89, 0xAB, 0xCD, 0xEF]) * 4
    d = w.digits(m)
    assert d[:64] == list(range(16)) * 4
    assert w.checksum(d[:64]) == 480 == 0x1E0
    assert d[64:] == [1, 14, 0]


def test_digits_rejects_bad_length():
    with pytest.raises(ValueError):
        w.digits(b"\x00" * 31)


# ------------------------------------------------------------ sign / verify
@pytest.fixture(scope="module")
def tree_ctx():
    master = w.H(b"wots-ref unit test master")
    sk, pk = w.derive_seeds(master, 4663, VAULT, 0)
    return sk, pk, w.build_tree(sk, pk)


def test_tree_shape(tree_ctx):
    sk, pk, t = tree_ctx
    assert len(t.levels[0]) == 1024 and len(t.levels[10]) == 1
    assert t.pk_leaf(7) == w.pk_leaf(sk, pk, 7)
    assert t.node(1, 3) == w.tree_node(pk, 1, 3, t.pk_leaf(6), t.pk_leaf(7))
    assert t.root == w.H(pk, w.adrs(3), t.merkle_root)


@pytest.mark.parametrize("leaf", [0, 1, 511, 512, 1022, 1023])
@pytest.mark.parametrize("m", [b"\x00" * 32, b"\xff" * 32, w.H(b"x")])
def test_sign_verify(tree_ctx, leaf, m):
    sk, pk, t = tree_ctx
    sig = w.sign(t, sk, leaf, m)
    assert len(sig) == 2500
    assert sig[:4] == leaf.to_bytes(4, "big")
    assert sig[4:36] == pk
    assert w.verify(m, t.root, leaf, sig)
    # wrong leaf param, wrong digest, wrong root
    assert not w.verify(m, t.root, leaf ^ 1, sig)
    assert not w.verify(bytes([m[0] ^ 1]) + m[1:], t.root, leaf, sig)
    assert not w.verify(m, bytes([t.root[0] ^ 1]) + t.root[1:], leaf, sig)


def test_sig_structure_zero_digit_is_secret(tree_ctx):
    sk, pk, t = tree_ctx
    sig = w.sign(t, sk, 3, b"\x00" * 32)
    # digit 0 => sigma_0 is the secret itself
    assert sig[36:68] == w.sk(sk, 3, 0)
    sig_ff = w.sign(t, sk, 3, b"\xff" * 32)
    # digit 15 => sigma_0 is the chain end
    assert sig_ff[36:68] == w.chain_end(sk, pk, 3, 0)
    # auth path
    for h in range(10):
        assert sig[2180 + 32 * h:2212 + 32 * h] == t.node(h, (3 >> h) ^ 1)


def test_every_bit_region_matters(tree_ctx):
    sk, pk, t = tree_ctx
    m = w.H(b"bitflip")
    sig = w.sign(t, sk, 700, m)
    for off in [3, 4, 35, 36, 36 + 32 * 10 + 17, 36 + 32 * 64, 36 + 32 * 66 + 31, 2180, 2180 + 32 * 4 + 9, 2499]:
        bad = bytearray(sig)
        bad[off] ^= 1
        assert not w.verify(m, t.root, 700, bytes(bad)), off


def test_verify_never_raises(tree_ctx):
    sk, pk, t = tree_ctx
    m = b"\x11" * 32
    sig = w.sign(t, sk, 1, m)
    assert not w.verify(m, t.root, 1, sig[:-1])
    assert not w.verify(m, t.root, 1, sig + b"\x00")
    assert not w.verify(m, t.root, 1, b"")
    assert not w.verify(m, t.root, 1024, sig)
    assert not w.verify(m, t.root, -1, sig)
    assert not w.verify(m, t.root, 2**40, sig)
    assert not w.verify(m[:31], t.root, 1, sig)
    assert not w.verify(m, t.root[:31], 1, sig)
    assert not w.verify(m, t.root, 1, None)  # type: ignore[arg-type]
    assert not w.verify(None, t.root, 1, sig)  # type: ignore[arg-type]


def test_header_mismatch_rejected(tree_ctx):
    sk, pk, t = tree_ctx
    m = b"\x22" * 32
    sig = w.sign(t, sk, 4, m)
    forged = (5).to_bytes(4, "big") + sig[4:]
    assert not w.verify(m, t.root, 5, forged)
    assert not w.verify(m, t.root, 4, forged)


def test_sign_rejects_bad_leaf(tree_ctx):
    sk, pk, t = tree_ctx
    with pytest.raises(ValueError):
        w.sign(t, sk, 1024, b"\x00" * 32)
