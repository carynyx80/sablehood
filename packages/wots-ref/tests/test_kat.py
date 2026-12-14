"""Checks the committed kat/*.json files against the reference implementation."""
import filecmp
import json
import os
import sys

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
import gen_kat  # noqa: E402
import wots_ref as w  # noqa: E402

KAT = os.path.join(HERE, "..", "..", "..", "kat")


def load(name):
    with open(os.path.join(KAT, name)) as f:
        return json.load(f)


def b(x: str) -> bytes:
    assert x.startswith("0x") and x == x.lower()
    return bytes.fromhex(x[2:])


def test_regeneration_is_byte_identical(tmp_path):
    assert gen_kat.main(["--out", str(tmp_path)]) == 0
    for name in ("wots.json", "proof-vectors.json", "digests.json"):
        assert filecmp.cmp(tmp_path / name, os.path.join(KAT, name), shallow=False), name


def test_master_seed_strings():
    assert gen_kat.MASTER_PREFIX == b"sablehold kat master "
    k = load("wots.json")
    for t in k["trees"]:
        assert b(t["master"]) == w.H(b"sablehold kat master " + t["masterIndex"].to_bytes(4, "big"))
        sk, pk = w.derive_seeds(b(t["master"]), t["chainId"], t["vault"], t["epoch"])
        assert (b(t["skSeed"]), b(t["pubSeed"])) == (sk, pk)
    assert len(k["trees"]) == 12


def test_wots_signatures_verify():
    k = load("wots.json")
    assert len(k["signatures"]) == 288
    for s in k["signatures"]:
        sig = b(s["sig"])
        assert len(sig) == 2500
        assert w.digits(b(s["digest"])) == s["digits"]
        assert w.verify(b(s["digest"]), b(s["root"]), s["leaf"], sig)
    for c in k["corrupted"]:
        assert not w.verify(b(c["digest"]), b(c["root"]), c["leaf"], b(c["sig"])), c["corruption"]


def test_sanity_vectors_in_kat():
    k = load("wots.json")
    exp = {"zero": [3, 12, 0], "ff": [0, 0, 0], "pattern": [1, 14, 0]}
    for s in k["sanity"]:
        assert s["digits"][64:] == exp[s["name"]]
        assert w.digits(b(s["digest"])) == s["digits"]


def test_proof_vectors():
    p = load("proof-vectors.json")["vectors"]
    assert len(p) == 28
    assert [v["no"] for v in p] == list(range(1, 29))
    assert sum(v["expected"] for v in p) == 14
    for v in p:
        assert w.verify(b(v["digest"]), b(v["root"]), v["leaf"], b(v["sig"])) is v["expected"], v["no"]
        assert set(v) == {"no", "corruption", "expected", "digest", "root", "leaf", "sig"}


@pytest.mark.parametrize("section", ["withdraw", "rotate", "cancel", "marginWithdraw", "marginRotate",
                                     "marginCancel", "governor"])
def test_digests_are_keccak_of_encoding(section):
    d = load("digests.json")
    for row in d[section]:
        assert w.H(b(row["encoded"])) == b(row["digest"])
        assert len(b(row["encoded"])) == 32 * len(row["types"])


def test_tag_hashes():
    d = load("digests.json")
    for name, t in d["tags"].items():
        assert w.H(t["string"].encode()) == b(t["hash"])
        assert t["string"].startswith("sablehold/v1/")
