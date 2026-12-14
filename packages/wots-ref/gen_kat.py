"""Deterministic known-answer-test generator for the Sablehold WOTS+ core.

Usage (from the repo root):
    python packages/wots-ref/gen_kat.py            # writes kat/wots.json, kat/proof-vectors.json, kat/digests.json
    python packages/wots-ref/gen_kat.py --out DIR  # writes the same three files into DIR

Re-running produces byte-identical files (no timestamps, no randomness, fixed key order).
The seed strings are public: these vectors guard nothing and must never be used as real keys.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from multiprocessing import Pool

from eth_abi import encode as abi_encode

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wots_ref as w  # noqa: E402

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))

# ------------------------------------------------------------------ Q10.2 inputs
MASTER_PREFIX = b"sablehold kat master "   # Q10.2, including the trailing space
DIGEST_PREFIX = b"sablehold kat digest "   # Q10.2, including the trailing space
MASTER_INDEXES = [0, 1, 2]
CHAIN_IDS = [4663, 46630]
KAT_VAULT = "0x00000000000000000000000000000000000000c1"
EPOCHS = [0, 1]
KAT_LEAVES = [0, 1, 511, 512, 1022, 1023]
PATTERN = bytes([0x01, 0x23, 0x45, 0x67, 0x89, 0xAB, 0xCD, 0xEF]) * 4


def master(i: int) -> bytes:
    return w.H(MASTER_PREFIX, w.u32(i))


def kat_digest(k: int) -> bytes:
    return w.H(DIGEST_PREFIX, w.u32(k))


def digests_for_leaf(leaf: int) -> list[tuple[str, bytes]]:
    # k of keccak256("sablehold kat digest " || u32(k)) is the leaf being signed (documented choice).
    return [
        ("zero", b"\x00" * 32),
        ("ff", b"\xff" * 32),
        ("pattern", PATTERN),
        ("keccak", kat_digest(leaf)),
    ]


def contexts() -> list[tuple[int, int, int]]:
    return [(i, cid, ep) for i in MASTER_INDEXES for cid in CHAIN_IDS for ep in EPOCHS]


def _build(args: tuple[int, int, int]):
    i, cid, ep = args
    sk, pk = w.derive_seeds(master(i), cid, KAT_VAULT, ep)
    t = w.build_tree(sk, pk)
    return (i, cid, ep, sk, pk, t.levels)


def h(b: bytes) -> str:
    return w.hex0x(b)


def flat_nodes(t: w.Tree) -> bytes:
    """2,047 nodes, level by level: node(0,0..1023), node(1,0..511), ..., node(10,0)."""
    return b"".join(b"".join(level) for level in t.levels)


def flip(b: bytes, off: int) -> bytes:
    out = bytearray(b)
    out[off] ^= 0x01
    return bytes(out)


# ------------------------------------------------------------------ JSON writer
_INT_ARRAY = re.compile(r"\[\s*(-?\d+(?:\s*,\s*-?\d+)*)\s*\]")


def dump(obj, path: str) -> int:
    text = json.dumps(obj, indent=2, ensure_ascii=True)
    # put arrays of integers (digit arrays) on one line
    text = _INT_ARRAY.sub(lambda mt: "[" + ",".join(x.strip() for x in mt.group(1).split(",")) + "]", text)
    data = (text + "\n").encode("ascii")
    with open(path, "wb") as f:
        f.write(data)
    return len(data)


# ------------------------------------------------------------------ wots.json
def gen_wots(trees):
    tree_entries = []
    signatures = []
    corrupted = []
    for ti, (i, cid, ep, sk, pk, t) in enumerate(trees):
        nodes = flat_nodes(t)
        assert len(nodes) == 2047 * 32
        tree_entries.append({
            "tree": ti,
            "masterIndex": i,
            "master": h(master(i)),
            "chainId": cid,
            "vault": KAT_VAULT,
            "epoch": ep,
            "ctx": h(w.ctx_bytes(cid, KAT_VAULT, ep)),
            "skSeed": h(sk),
            "pubSeed": h(pk),
            "merkleRoot": h(t.merkle_root),
            "root": h(t.root),
            "nodesKeccak": h(w.H(nodes)),
            "leaves": [{"leaf": leaf, "pkLeaf": h(t.pk_leaf(leaf))} for leaf in KAT_LEAVES],
        })
        for leaf in KAT_LEAVES:
            for name, m in digests_for_leaf(leaf):
                sig = w.sign(t, sk, leaf, m)
                assert w.verify(m, t.root, leaf, sig)
                signatures.append({
                    "tree": ti,
                    "masterIndex": i,
                    "chainId": cid,
                    "epoch": ep,
                    "leaf": leaf,
                    "digestName": name,
                    "digest": h(m),
                    "digits": w.digits(m),
                    "root": h(t.root),
                    "sig": h(sig),
                })
        # corrupted vectors: leaf 511, keccak digest
        leaf = 511
        m = kat_digest(leaf)
        sig = w.sign(t, sk, leaf, m)
        cases = [
            ("leaf header byte 3", m, t.root, leaf, flip(sig, 3)),
            ("pubSeed byte 0", m, t.root, leaf, flip(sig, 4)),
            ("chain 5 byte 0", m, t.root, leaf, flip(sig, 36 + 5 * 32)),
            ("checksum chain 65 byte 16", m, t.root, leaf, flip(sig, 36 + 65 * 32 + 16)),
            ("auth level 9 byte 31", m, t.root, leaf, flip(sig, 2180 + 9 * 32 + 31)),
            ("digest byte 31", flip(m, 31), t.root, leaf, sig),
            ("root byte 0", m, flip(t.root, 0), leaf, sig),
            ("leaf parameter 510", m, t.root, 510, sig),
            ("length 2499", m, t.root, leaf, sig[:-1]),
            ("length 2501", m, t.root, leaf, sig + b"\x00"),
        ]
        for kind, cm, croot, cleaf, csig in cases:
            assert not w.verify(cm, croot, cleaf, csig), kind
            corrupted.append({
                "tree": ti,
                "corruption": kind,
                "expected": False,
                "digest": h(cm),
                "root": h(croot),
                "leaf": cleaf,
                "sig": h(csig),
            })

    sanity = []
    for name, m, C in [("zero", b"\x00" * 32, 960), ("ff", b"\xff" * 32, 0), ("pattern", PATTERN, 480)]:
        d = w.digits(m)
        assert w.checksum(d[:64]) == C
        sanity.append({"name": name, "digest": h(m), "checksum": C, "digits": d})

    meta = {
        "spec": "docs/spec/build-prompt.md Appendix Q (Q4, Q5, Q10.2)",
        "generator": "python packages/wots-ref/gen_kat.py",
        "warning": "Public seed strings. These keys guard nothing and must never hold funds.",
        "masterFormula": "M_i = keccak256(\"sablehold kat master \" || u32(i)), i = 0..2 (trailing space in the tag)",
        "digestFormula": "keccak digest = keccak256(\"sablehold kat digest \" || u32(k)) with k = the leaf being signed",
        "digestNames": {"zero": "0x00..00", "ff": "0xff..ff", "pattern": "0x0123456789abcdef x4", "keccak": "see digestFormula"},
        "chainIds": CHAIN_IDS,
        "vault": KAT_VAULT,
        "epochs": EPOCHS,
        "leaves": KAT_LEAVES,
        "treeOrder": "for masterIndex in 0..2, for chainId in [4663, 46630], for epoch in [0, 1]",
        "nodesKeccak": "keccak256 of the 2,047 tree nodes concatenated level by level: node(0,0..1023), node(1,0..511), ..., node(10,0)",
        "sigLayout": "u32 leaf (4) | pubSeed (32) | sigma_0..sigma_66 (67x32) | auth_0..auth_9 (10x32) = 2500 bytes",
        "coverage": "full signatures for every tree x every listed leaf x every digest (12 x 6 x 4 = 288)",
        "corrupted": "per tree: the leaf-511 keccak-digest signature with one corruption each; all must verify false",
    }
    return {
        "meta": meta,
        "params": {"n": w.N, "w": w.W, "len1": w.LEN1, "len2": w.LEN2, "len": w.LEN, "steps": w.STEPS,
                   "hTree": w.H_TREE, "leaves": w.LEAVES, "sigBytes": w.SIG_BYTES},
        "sanity": sanity,
        "trees": tree_entries,
        "signatures": signatures,
        "corrupted": corrupted,
    }


# ------------------------------------------------------------------ proof-vectors.json
PROOF_CORRUPTIONS = [
    # (label, kind, offset)  kind: sig | digest | root
    ("leaf header byte 3", "sig", 3),
    ("pubSeed byte 0", "sig", 4),
    ("pubSeed byte 31", "sig", 4 + 31),
    ("chain 0 byte 0", "sig", 36 + 0 * 32 + 0),
    ("chain 10 byte 17", "sig", 36 + 10 * 32 + 17),
    ("chain 33 byte 5", "sig", 36 + 33 * 32 + 5),
    ("chain 63 byte 31", "sig", 36 + 63 * 32 + 31),
    ("checksum chain 64 byte 0", "sig", 36 + 64 * 32 + 0),
    ("checksum chain 66 byte 31", "sig", 36 + 66 * 32 + 31),
    ("auth level 0 byte 0", "sig", 2180 + 0 * 32 + 0),
    ("auth level 4 byte 9", "sig", 2180 + 4 * 32 + 9),
    ("auth level 9 byte 31", "sig", 2180 + 9 * 32 + 31),
    ("digest byte 0", "digest", 0),
    ("expected root byte 31", "root", 31),
]
assert len(PROOF_CORRUPTIONS) == 14


def gen_proof_vectors(trees):
    valid = []
    seen = set()
    for k in range(14):
        ti = k % 12
        leaf = KAT_LEAVES[(k + k // 6) % 6]
        name, m = digests_for_leaf(leaf)[k % 4]
        assert (ti, leaf, name) not in seen
        seen.add((ti, leaf, name))
        i, cid, ep, sk, pk, t = trees[ti]
        sig = w.sign(t, sk, leaf, m)
        assert w.verify(m, t.root, leaf, sig)
        valid.append({"no": k + 1, "corruption": "none", "expected": True,
                      "digest": h(m), "root": h(t.root), "leaf": leaf, "sig": h(sig)})
    bad = []
    for k, (label, kind, off) in enumerate(PROOF_CORRUPTIONS):
        v = valid[k]
        m = bytes.fromhex(v["digest"][2:])
        root = bytes.fromhex(v["root"][2:])
        sig = bytes.fromhex(v["sig"][2:])
        if kind == "sig":
            sig = flip(sig, off)
        elif kind == "digest":
            m = flip(m, off)
        else:
            root = flip(root, off)
        assert not w.verify(m, root, v["leaf"], sig), label
        bad.append({"no": 15 + k, "corruption": f"{label} (copy of #{k + 1}, lowest bit flipped)",
                    "expected": False, "digest": h(m), "root": h(root), "leaf": v["leaf"], "sig": h(sig)})
    vectors = valid + bad
    assert len(vectors) == 28
    return {
        "meta": {
            "spec": "docs/spec/build-prompt.md Appendix Q, Q10.3",
            "generator": "python packages/wots-ref/gen_kat.py",
            "warning": "Public seed strings (see kat/wots.json meta). These keys guard nothing.",
            "layout": "#1..#14 valid; #(14+k) is #k with the lowest bit of one byte flipped at the k-th listed position",
            "selection": "valid #k (k=1..14): tree (k-1) mod 12 of kat/wots.json, leaf [0,1,511,512,1022,1023][((k-1) + (k-1) div 6) mod 6], digest [zero,ff,pattern,keccak][(k-1) mod 4]",
        },
        "vectors": vectors,
    }


# ------------------------------------------------------------------ digests.json
TAG_STRINGS = {
    "WITHDRAW_TAG": "sablehold/v1/withdraw",
    "ROTATE_TAG": "sablehold/v1/rotate",
    "CANCEL_TAG": "sablehold/v1/cancel",
    "MARGIN_WITHDRAW_TAG": "sablehold/v1/margin-withdraw",
    "MARGIN_ROTATE_TAG": "sablehold/v1/margin-rotate",
    "MARGIN_CANCEL_TAG": "sablehold/v1/margin-cancel",
    "GOV_TAG": "sablehold/v1/governor",
}

DIGEST_VAULT = KAT_VAULT
DIGEST_PERPS = "0x00000000000000000000000000000000000000d1"
DIGEST_GOVERNOR = "0x00000000000000000000000000000000000000e1"
ACCOUNT = "0x1111111111111111111111111111111111111111"
TO_A = "0x2222222222222222222222222222222222222222"
TOKEN = "0x3333333333333333333333333333333333333333"
TO_B = "0x4444444444444444444444444444444444444444"
TARGET = "0x5555555555555555555555555555555555555555"
NATIVE = "0x0000000000000000000000000000000000000000"
U256_MAX = 2**256 - 1
U64_MAX = 2**64 - 1


def tag(name: str) -> bytes:
    return w.H(TAG_STRINGS[name].encode())


def _withdraw_like(tag_name, contract, c):
    types = ["bytes32", "uint256", "address", "address", "bytes32", "address", "address", "uint256", "uint256"]
    vals = [tag(tag_name), c["chainId"], contract, c["account"], bytes.fromhex(c["root"][2:]), c["token"], c["to"],
            c["amount"], c["leaf"]]
    return types, vals


def _rotate_like(tag_name, contract, c):
    types = ["bytes32", "uint256", "address", "address", "bytes32", "bytes32"]
    vals = [tag(tag_name), c["chainId"], contract, c["account"], bytes.fromhex(c["oldRoot"][2:]),
            bytes.fromhex(c["newRoot"][2:])]
    return types, vals


def _cancel_like(tag_name, contract, c):
    types = ["bytes32", "uint256", "address", "address", "bytes32", "uint256"]
    vals = [tag(tag_name), c["chainId"], contract, c["account"], bytes.fromhex(c["root"][2:]), c["exitNonce"]]
    return types, vals


def _gov(c):
    call_data = bytes.fromhex(c["callData"][2:])
    types = ["bytes32", "uint256", "address", "uint256", "address", "bytes32", "uint256"]
    vals = [tag("GOV_TAG"), c["chainId"], c["governor"], c["proposalId"], c["target"], w.H(call_data), c["eta"]]
    return types, vals


def _jsonable(c):
    out = {}
    for k, v in c.items():
        out[k] = str(v) if isinstance(v, int) and not isinstance(v, bool) and k in ("amount", "exitNonce", "proposalId", "eta") else v
    return out


def gen_digests(trees):
    roots = {(i, cid, ep): h(t.root) for (i, cid, ep, sk, pk, t) in trees}
    r0 = roots[(0, 4663, 0)]
    r1 = roots[(0, 4663, 1)]
    r2 = roots[(1, 46630, 0)]
    r3 = roots[(1, 46630, 1)]

    withdraw_cases = [
        {"chainId": 4663, "account": ACCOUNT, "root": r0, "token": NATIVE, "to": TO_A, "amount": 10**18, "leaf": 0},
        {"chainId": 4663, "account": ACCOUNT, "root": r0, "token": TOKEN, "to": TO_B, "amount": U256_MAX, "leaf": 1023},
        {"chainId": 46630, "account": ACCOUNT, "root": r2, "token": TOKEN, "to": TO_A, "amount": 1, "leaf": 511},
    ]
    rotate_cases = [
        {"chainId": 4663, "account": ACCOUNT, "oldRoot": r0, "newRoot": r1},
        {"chainId": 46630, "account": ACCOUNT, "oldRoot": r2, "newRoot": r3},
    ]
    cancel_cases = [
        {"chainId": 4663, "account": ACCOUNT, "root": r0, "exitNonce": 1},
        {"chainId": 46630, "account": ACCOUNT, "root": r2, "exitNonce": U64_MAX},
    ]
    transfer_call = bytes.fromhex("a9059cbb") + abi_encode(["address", "uint256"], [TO_A, 12345])
    gov_cases = [
        {"chainId": 4663, "governor": DIGEST_GOVERNOR, "proposalId": 1, "target": TARGET, "callData": "0x",
         "eta": 1767225600},
        {"chainId": 46630, "governor": DIGEST_GOVERNOR, "proposalId": 42, "target": TARGET,
         "callData": h(transfer_call), "eta": 2**40},
    ]

    def run(kind, builder, cases, extra=None):
        rows = []
        for c in cases:
            types, vals = builder(c)
            enc = abi_encode(types, vals)
            row = dict(extra or {})
            row.update(_jsonable(c))
            if kind == "gov":
                row["callDataHash"] = h(w.H(bytes.fromhex(c["callData"][2:])))
            row["types"] = types
            row["encoded"] = h(enc)
            row["digest"] = h(w.H(enc))
            rows.append(row)
        return rows

    return {
        "meta": {
            "spec": "docs/spec/build-prompt.md Q4, Q6 and section 4.4",
            "generator": "python packages/wots-ref/gen_kat.py (eth_abi.encode)",
            "encoding": "digest = keccak256(abi.encode(...)) with the listed Solidity types; every argument is a 32-byte word",
            "uintsAsStrings": "amount, exitNonce, proposalId and eta are decimal strings (may exceed 2^53)",
            "roots": "roots are kat/wots.json tree roots: (M0,4663,e0), (M0,4663,e1), (M1,46630,e0), (M1,46630,e1)",
            "govTypes": "proposalId and eta are encoded as uint256; callData enters as keccak256(callData)",
        },
        "tags": {name: {"string": s, "hash": h(tag(name))} for name, s in TAG_STRINGS.items()},
        "withdraw": run("withdraw", lambda c: _withdraw_like("WITHDRAW_TAG", DIGEST_VAULT, c), withdraw_cases,
                        {"vault": DIGEST_VAULT}),
        "rotate": run("rotate", lambda c: _rotate_like("ROTATE_TAG", DIGEST_VAULT, c), rotate_cases,
                      {"vault": DIGEST_VAULT}),
        "cancel": run("cancel", lambda c: _cancel_like("CANCEL_TAG", DIGEST_VAULT, c), cancel_cases,
                      {"vault": DIGEST_VAULT}),
        "marginWithdraw": run("withdraw", lambda c: _withdraw_like("MARGIN_WITHDRAW_TAG", DIGEST_PERPS, c),
                              withdraw_cases, {"perps": DIGEST_PERPS}),
        "marginRotate": run("rotate", lambda c: _rotate_like("MARGIN_ROTATE_TAG", DIGEST_PERPS, c), rotate_cases,
                            {"perps": DIGEST_PERPS}),
        "marginCancel": run("cancel", lambda c: _cancel_like("MARGIN_CANCEL_TAG", DIGEST_PERPS, c), cancel_cases,
                            {"perps": DIGEST_PERPS}),
        "governor": run("gov", _gov, gov_cases),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", default=os.path.join(REPO_ROOT, "kat"))
    ap.add_argument("--jobs", type=int, default=min(12, os.cpu_count() or 1))
    args = ap.parse_args(argv)
    os.makedirs(args.out, exist_ok=True)

    ctxs = contexts()
    if args.jobs > 1:
        with Pool(args.jobs) as pool:
            built = pool.map(_build, ctxs)
    else:
        built = [_build(c) for c in ctxs]
    trees = []
    for (i, cid, ep, sk, pk, levels) in built:
        trees.append((i, cid, ep, sk, pk, w.Tree(pk, levels)))

    sizes = {
        "wots.json": dump(gen_wots(trees), os.path.join(args.out, "wots.json")),
        "proof-vectors.json": dump(gen_proof_vectors(trees), os.path.join(args.out, "proof-vectors.json")),
        "digests.json": dump(gen_digests(trees), os.path.join(args.out, "digests.json")),
    }
    for name, n in sizes.items():
        print(f"{name}: {n} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
