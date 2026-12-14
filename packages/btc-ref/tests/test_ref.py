"""Tests for the reference implementation against the frozen extract and kat/btc.json."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))

from btc_ref.address import ExtendedPublicKey, address_to_script, derive_deposit  # noqa: E402
from btc_ref.core import (  # noqa: E402
    BtcError,
    block_work,
    decode_compact,
    encode_compact,
    from_display,
    median_time_past,
    merkle_proof,
    merkle_root,
    merkle_verify,
    parse_header,
    parse_tx,
    read_varint,
    retarget,
    sha256d,
    sortedmulti_script,
    target_from_bits,
    validate_chain,
)

KAT = json.loads((HERE.parent.parent / "kat" / "btc.json").read_text())
DATA = json.loads((HERE / "data" / "mainnet.json").read_text())


def b(x: str) -> bytes:
    return bytes.fromhex(x[2:] if x.startswith("0x") else x)


def test_kat_is_reproducible(tmp_path):
    before = (HERE.parent.parent / "kat" / "btc.json").read_bytes()
    subprocess.run([sys.executable, "-I", str(HERE / "gen_kat.py")], check=True, capture_output=True)
    assert (HERE.parent.parent / "kat" / "btc.json").read_bytes() == before


def test_spec_minimums():
    c = KAT["counts"]
    assert sum(1 for r in KAT["retargets"] if r["real"]) >= 5
    assert any(r["clamp"] == "lower" and r["real"] for r in KAT["retargets"])
    assert KAT["chains"]["early"]["count"] >= 20
    assert c["merkleBlocks"] >= 6
    assert c["txs"] >= 10
    assert any(m["txCount"] == 1 for m in KAT["merkle"])
    assert any(cs["lastDuplicated"] for m in KAT["merkle"] for cs in m["cases"])


def test_genesis_hash():
    g = next(h for h in KAT["headers"] if h["name"] == "genesis")
    assert g["hashDisplay"] == "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f"
    assert sha256d(b(g["raw"])) == b(g["hash"])


@pytest.mark.parametrize("case", KAT["compact"]["core"])
def test_compact_core_vectors(case):
    c = decode_compact(case["bits"])
    assert c.negative == case["negative"] and c.overflow == case["overflow"]
    if not case["overflow"]:
        assert c.target == int(case["target"], 16)


@pytest.mark.parametrize("case", KAT["compact"]["invalid"])
def test_compact_invalid(case):
    with pytest.raises(BtcError):
        target_from_bits(case["bits"])


def test_compact_round_trip_real():
    for v in KAT["compact"]["valid"]:
        assert encode_compact(target_from_bits(v["bits"])) == v["bits"]
    for e in KAT["compact"]["encode"]:
        assert encode_compact(int(e["target"], 16)) == e["bits"]


@pytest.mark.parametrize("r", KAT["retargets"], ids=lambda r: str(r["boundary"]))
def test_retarget(r):
    assert retarget(r["prevBits"], r["firstTime"], r["lastTime"]) == r["expectedBits"]
    if r["headersPresent"]:
        first, last, nxt = (parse_header(b(r[k])) for k in ("firstHeader", "lastHeader", "nextHeader"))
        assert nxt.prev_hash == last.hash and nxt.bits == r["expectedBits"]


def test_chains_validate_and_reject_mutations():
    for name in ("early", "late"):
        ch = KAT["chains"][name]
        cp = ch["checkpoint"]
        hs = b(ch["afterCheckpoint"]["headers"])
        hs = [hs[i:i + 80] for i in range(0, len(hs), 80)]
        out = validate_chain(hs, cp["height"] + 1, cp["priorTimestamps"] + [cp["epochStartTime"]], cp["epochStartTime"])
        assert out[-1]["hash"] == b(ch["afterCheckpoint"]["tipHash"])
        total = int(cp["chainwork"], 16) + sum(x["work"] for x in out)
        assert total == int(ch["afterCheckpoint"]["tipChainwork"], 16)
    ch = KAT["chains"]["early"]
    cp = ch["checkpoint"]
    first = b(ch["afterCheckpoint"]["headers"])[:80]
    hist = cp["priorTimestamps"] + [cp["epochStartTime"]]
    for neg in KAT["negative"]["headers"]:
        with pytest.raises(BtcError):
            validate_chain([b(neg["raw"])], cp["height"] + 1, hist, cp["epochStartTime"], parent=b(neg["parent"]))
    assert validate_chain([first], cp["height"] + 1, hist, cp["epochStartTime"], parent=b(cp["header"]))


def test_mtp():
    for m in KAT["mtp"]:
        assert median_time_past(m["timestamps"]) == m["median"]


def test_chainwork_steps():
    cw = {c["height"]: int(c["chainwork"], 16) for c in KAT["chainwork"]}
    w = {c["height"]: int(c["work"], 16) for c in KAT["chainwork"]}
    assert cw[4032] - cw[2016] == 2015 * w[2016] + w[4032]
    assert block_work(0x1D00FFFF) == 0x100010001


@pytest.mark.parametrize("m", KAT["merkle"], ids=lambda m: m["block"])
def test_merkle(m):
    root = b(m["merkleRoot"])
    for c in m["cases"]:
        assert merkle_verify(b(c["txid"]), [b(p) for p in c["proof"]], c["txIndex"], root)
    blk = next(x for x in DATA["blocks"] if x["name"] == m["block"])
    ids = [from_display(t) for t in blk["txids"]]
    assert merkle_root(ids) == root
    assert merkle_proof(ids, 0) == [b(p) for p in m["cases"][0]["proof"]]


def test_merkle_negative():
    for n in KAT["negative"]["merkle"]:
        assert not merkle_verify(b(n["txid"]), [b(p) for p in n["proof"]], n["txIndex"], b(n["merkleRoot"]))


@pytest.mark.parametrize("t", KAT["txs"], ids=lambda t: t["label"])
def test_tx_parse(t):
    tx = parse_tx(b(t["raw"]))
    assert tx.txid == b(t["txid"])
    assert [(o.value, o.script.hex()) for o in tx.outputs] == [(o["value"], o["script"][2:]) for o in t["outputs"]]


@pytest.mark.parametrize("t", KAT["negative"]["txs"], ids=lambda t: t["name"])
def test_tx_negative(t):
    with pytest.raises(BtcError):
        parse_tx(b(t["raw"]))


def test_varints():
    for v in KAT["varints"]:
        if v["valid"]:
            assert read_varint(b(v["hex"])) == (v["value"], v["size"])
        else:
            with pytest.raises(BtcError):
                read_varint(b(v["hex"]))


def test_bip32_public_derivation():
    for c in KAT["addresses"]["bip32PublicDerivation"]:
        assert ExtendedPublicKey.parse(c["parent"]).child_pub(c["index"]).serialize() == c["child"]


def test_deposits_and_multisig():
    xs = KAT["addresses"]["depositXpubs"]
    for d in KAT["addresses"]["deposits"]:
        assert derive_deposit(xs, d["index"], d["network"])["address"] == d["address"]
    for m in KAT["addresses"]["multisig"]:
        ws = sortedmulti_script(2, [b(k) for k in m["pubkeys"]])
        assert ws == b(m["witnessScript"])
        # BIP-67: order of input keys must not matter
        assert sortedmulti_script(2, [b(k) for k in reversed(m["pubkeys"])]) == ws


def test_addresses():
    for a in KAT["addresses"]["valid"]:
        assert address_to_script(a["address"], a["network"]).hex() == a["script"][2:]
    for a in KAT["addresses"]["invalid"]:
        for net in ("mainnet", "testnet", "regtest"):
            with pytest.raises((BtcError, ValueError)):
                address_to_script(a, net)
