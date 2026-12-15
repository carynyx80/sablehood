"""Generate kat/btc.json from the frozen, cross-verified mainnet extract (data/mainnet.json).

Deterministic and offline. Every expected value is recomputed with btc_ref and checked against
what the sources state (header hashes, Merkle roots, Bitcoin Core / bitcoinj / Electrum values)
before it is written. Conventions in the output:

* bytes / hashes: "0x"-prefixed hex. Hashes are in INTERNAL byte order (as produced by
  sha256d and stored in headers) unless the key ends in "Display".
* integers that may exceed 2^53 (targets, work, chainwork): "0x" hex strings.
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from btc_ref.address import (  # noqa: E402
    ExtendedPublicKey,
    address_to_script,
    bech32_decode_segwit,
    derive_deposit,
    script_to_address,
)
from btc_ref.core import (  # noqa: E402
    MAINNET_POW_LIMIT,
    MAX_MERKLE_DEPTH,
    BtcError,
    block_work,
    check_pow,
    classify_script,
    decode_compact,
    encode_compact,
    encode_varint,
    from_display,
    median_time_past,
    merkle_proof,
    merkle_root,
    merkle_verify,
    parse_header,
    parse_tx,
    read_varint,
    retarget,
    retarget_clamp,
    sha256,
    sha256d,
    sortedmulti_script,
    target_from_bits,
    to_display,
    validate_chain,
)

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
DATA = HERE / "data" / "mainnet.json"
OUT = ROOT / "kat" / "btc.json"


def hx(b: bytes) -> str:
    return "0x" + b.hex()


def h256(n: int) -> str:
    return "0x" + format(n, "064x")


def check(cond: bool, msg: str) -> None:
    if not cond:
        raise SystemExit(f"KAT self-check failed: {msg}")


def header_entry(raw: bytes, height: int | None, name: str, sources: list[str]) -> dict:
    h = parse_header(raw)
    check(check_pow(h.hash, h.bits), f"pow {name}")
    target = target_from_bits(h.bits)
    return {
        "name": name,
        "height": height,
        "raw": hx(raw),
        "hash": hx(h.hash),
        "hashDisplay": to_display(h.hash),
        "version": h.version,
        "prevHash": hx(h.prev_hash),
        "merkleRoot": hx(h.merkle_root),
        "timestamp": h.timestamp,
        "bits": h.bits,
        "nonce": h.nonce,
        "target": h256(target),
        "work": h256(block_work(h.bits)),
        "sources": sources,
    }


def split_headers(blob: str) -> list[bytes]:
    b = bytes.fromhex(blob)
    check(len(b) % 80 == 0, "header blob length")
    return [b[i:i + 80] for i in range(0, len(b), 80)]


def chain_entry(c: dict, end_check: dict | None) -> dict:
    hs = split_headers(c["headers"])
    start = c["startHeight"]
    cp = c["checkpointHeight"]
    i_cp = cp - start
    prior = [parse_header(x).timestamp for x in hs[max(0, i_cp - 10):i_cp]]
    cp_header = parse_header(hs[i_cp])
    after = hs[i_cp + 1:]
    infos = validate_chain(after, cp + 1, prior + [cp_header.timestamp], cp_header.timestamp, parent=hs[i_cp])
    chainwork = int(c["checkpointChainwork"], 16)
    for info in infos:
        chainwork += info["work"]
    if end_check:
        idx = end_check["height"] - (cp + 1)
        cw = int(c["checkpointChainwork"], 16) + sum(x["work"] for x in infos[:idx + 1])
        check(cw == int(end_check["chainwork"], 16), "chainwork vs bitcoinj at end check")
    boundaries = [x["height"] for x in infos if x["height"] % 2016 == 0]
    return {
        "startHeight": start,
        "count": len(hs),
        "headers": hx(b"".join(hs)),
        "checkpoint": {
            "height": cp,
            "header": hx(hs[i_cp]),
            "hash": hx(cp_header.hash),
            "chainwork": c["checkpointChainwork"],
            "priorTimestamps": prior,
            "epochStartTime": cp_header.timestamp,
        },
        "afterCheckpoint": {
            "firstHeight": cp + 1,
            "count": len(after),
            "headers": hx(b"".join(after)),
            "tipHeight": cp + len(after),
            "tipHash": hx(infos[-1]["hash"]),
            "tipChainwork": h256(chainwork),
            "retargetBoundaries": boundaries,
            "bitsAtBoundaries": [parse_header(hs[b - start]).bits for b in boundaries],
        },
        "sources": c["sources"],
        "crossCheck": c["crossCheck"],
    }


def main() -> None:
    raw_data = DATA.read_bytes()
    d = json.loads(raw_data)
    kat: dict = {}

    # ---------------------------------------------------------------- hash256
    hash_cases = [b"", b"abc", b"hello", bytes(range(256))]
    kat["hash256"] = [{"input": hx(x), "output": hx(sha256d(x)), "sha256": hx(sha256(x))} for x in hash_cases]

    # ---------------------------------------------------------------- headers (parse vectors)
    headers = []
    for b in d["blocks"]:
        e = header_entry(bytes.fromhex(b["header"]), b["height"], b["name"], b["sources"])
        check(e["hashDisplay"] == b["hash"], f"hash {b['name']}")
        headers.append(e)
    for x in d["extraHeaders"]:
        headers.append(header_entry(bytes.fromhex(x["header"]), x["height"], f"header{x['height']}", x["sources"]))
    kat["headers"] = headers

    # ---------------------------------------------------------------- compact targets
    compact_valid = []
    seen = set()
    for e in headers + [header_entry(bytes.fromhex(r[k]), None, "", []) for r in d["retargets"]
                        for k in ("first", "next")]:
        if e["bits"] in seen:
            continue
        seen.add(e["bits"])
        t = int(e["target"], 16)
        check(encode_compact(t) == e["bits"], "real nBits round trip")
        compact_valid.append({"bits": e["bits"], "target": e["target"], "roundTrip": True})
    core_cases = []
    for c in d["compactCases"]:
        dc = decode_compact(c["bits"])
        check(dc.negative == c["negative"] and dc.overflow == c["overflow"], f"core compact flags {c['bits']:#x}")
        if c["target"] is not None:
            check(dc.target == int(c["target"], 16), f"core compact target {c['bits']:#x}")
            if not c["reencodedNegative"]:
                check(encode_compact(dc.target) == c["reencoded"], f"core compact encode {c['bits']:#x}")
        try:
            target_from_bits(c["bits"])
            accepted = True
        except BtcError:
            accepted = False
        core_cases.append({
            "bits": c["bits"],
            "target": c["target"] if c["target"] is not None else "0x00",
            "negative": c["negative"],
            "overflow": c["overflow"],
            "reencoded": c["reencoded"] if c["reencoded"] is not None else 0,
            "acceptedAsTarget": accepted,
        })
    synthetic_invalid = [
        (0x1D00FFFF + 0x00800000, "negative"),  # sign bit with non-zero mantissa
        (0x2300FFFF, "overflow"),  # 35-byte size
        (0x22010000, "overflow"),  # mantissa > 0xff with size 34
        (0x21010000 | 0x0100, "overflow"),
        (0x1D000000, "zero"),
        (0x1D010000, "aboveLimit"),  # 0x01 << 208 * 256 > powLimit
        (0x207FFFFF, "aboveLimit"),  # regtest nBits: above the mainnet limit
    ]
    invalid = []
    for bits, why in synthetic_invalid:
        try:
            target_from_bits(bits)
            check(False, f"synthetic invalid compact accepted {bits:#x}")
        except BtcError:
            pass
        invalid.append({"bits": bits, "reason": why})
    encode_cases = []
    for t in [0, 1, 0x7F, 0x80, 0xFF, 0x1234, 0x800000, 0x123456, MAINNET_POW_LIMIT, MAINNET_POW_LIMIT >> 1,
              (1 << 255) - 1, 0xFFFF << 208]:
        encode_cases.append({"target": h256(t), "bits": encode_compact(t)})
    kat["compact"] = {"valid": compact_valid, "core": core_cases, "invalid": invalid, "encode": encode_cases,
                      "powLimit": h256(MAINNET_POW_LIMIT),
                      "coreSource": d["compactCases"][0]["sources"][0]}

    # ---------------------------------------------------------------- retargets
    rts = []
    for r in d["retargets"]:
        f, l, n = (parse_header(bytes.fromhex(r[k])) for k in ("first", "last", "next"))
        check(n.prev_hash == l.hash, f"retarget link {r['boundary']}")
        want = retarget(l.bits, f.timestamp, l.timestamp)
        check(want == n.bits, f"retarget {r['boundary']}")
        raw_new = decode_compact(l.bits).target * max(min(l.timestamp - f.timestamp, 1209600 * 4), 1209600 // 4) \
            // 1209600
        rts.append({
            "boundary": r["boundary"],
            "real": True,
            "headersPresent": True,
            "firstHeader": hx(f.raw),
            "lastHeader": hx(l.raw),
            "nextHeader": hx(n.raw),
            "firstTime": f.timestamp,
            "lastTime": l.timestamp,
            "prevBits": l.bits,
            "expectedBits": n.bits,
            "clamp": retarget_clamp(f.timestamp, l.timestamp),
            "cappedAtPowLimit": raw_new > MAINNET_POW_LIMIT,
            "sources": r["sources"],
            "crossCheck": r["crossCheck"],
        })
    for c in d["retargetValueCases"]:
        want = retarget(c["prevBits"], c["firstTime"], c["lastTime"])
        check(want == c["expectedBits"], f"core retarget {c['name']}")
        raw_new = decode_compact(c["prevBits"]).target * max(min(c["lastTime"] - c["firstTime"], 1209600 * 4),
                                                             1209600 // 4) // 1209600
        rts.append({
            "boundary": c["lastHeight"] + 1,
            "real": not c["synthetic"],
            "headersPresent": False,
            "firstHeader": "0x",
            "lastHeader": "0x",
            "nextHeader": "0x",
            "firstTime": c["firstTime"],
            "lastTime": c["lastTime"],
            "prevBits": c["prevBits"],
            "expectedBits": c["expectedBits"],
            "clamp": retarget_clamp(c["firstTime"], c["lastTime"]),
            "cappedAtPowLimit": raw_new > MAINNET_POW_LIMIT,
            "sources": c["sources"],
            "crossCheck": "; ".join(c["crossChecks"]) + (
                "; NOTE: Bitcoin Core marks firstTime 'Not an actual block time' (synthetic upper-clamp case)"
                if c["synthetic"] else ""),
            "coreTestCase": c["name"],
        })
    kat["retargets"] = rts

    # ---------------------------------------------------------------- consecutive chains
    early = chain_entry(d["earlyChain"], {"height": 4032, "chainwork": d["earlyChain"]["chainworkAt4032"]})
    late = chain_entry(d["lateChain"], None)
    kat["chains"] = {"early": early, "late": late}

    # ---------------------------------------------------------------- MTP + chainwork
    mtp = []
    hs = split_headers(d["earlyChain"]["headers"])
    for end in (10, 11, 15, 30, 2026 - 2006, len(hs) - 1):
        ts = [parse_header(x).timestamp for x in hs[max(0, end - 10):end + 1]]
        mtp.append({"timestamps": ts, "median": median_time_past(ts)})
    for n in (1, 2, 5, 6):  # fewer than 11 ancestors (Core uses what exists)
        ts = [parse_header(x).timestamp for x in hs[:n]]
        mtp.append({"timestamps": ts, "median": median_time_past(ts)})
    kat["mtp"] = mtp
    kat["chainwork"] = [
        {"height": int(h), "header": hx(bytes.fromhex(v["header"])), "chainwork": v["chainwork"],
         "work": h256(block_work(parse_header(bytes.fromhex(v["header"])).bits))}
        for h, v in d["bitcoinjCheckpointsUsed"].items()
    ]

    # ---------------------------------------------------------------- merkle
    merkle = []
    for b in d["blocks"]:
        txids = [from_display(t) for t in b["txids"]]
        hdr = parse_header(bytes.fromhex(b["header"]))
        check(merkle_root(txids) == hdr.merkle_root, f"merkle {b['name']}")
        n = len(txids)
        idxs = sorted({0, n - 1, n // 2} | {int(k) for k in b["rawTxs"]} if n > 8 else set(range(n)))
        cases = []
        for i in idxs:
            p = merkle_proof(txids, i)
            check(merkle_verify(txids[i], p, i, hdr.merkle_root), f"proof {b['name']}[{i}]")
            cases.append({
                "txIndex": i,
                "txid": hx(txids[i]),
                "proof": [hx(x) for x in p],
                "lastDuplicated": (i == n - 1 and n % 2 == 1 and n > 1),
            })
        merkle.append({"block": b["name"], "height": b["height"], "header": hx(hdr.raw), "blockHash": hx(hdr.hash),
                       "merkleRoot": hx(hdr.merkle_root), "txCount": n, "cases": cases, "sources": b["sources"]})
    kat["merkle"] = merkle

    # ---------------------------------------------------------------- transactions
    txs = []

    def add_tx(label: str, raw: bytes, txid_display: str, sources: list[str], block: str | None, idx: int | None):
        t = parse_tx(raw)
        check(to_display(t.txid) == txid_display, f"txid {label}")
        txs.append({
            "label": label,
            "block": block,
            "txIndex": idx,
            "raw": hx(raw),
            "size": len(raw),
            "txid": hx(t.txid),
            "txidDisplay": txid_display,
            "version": t.version,
            "locktime": t.locktime,
            "inputCount": len(t.inputs),
            "outputCount": len(t.outputs),
            "outputs": [{"value": o.value, "script": hx(o.script), "type": classify_script(o.script)}
                        for o in t.outputs],
            "sources": sources,
        })

    for b in d["blocks"]:
        for k, rawhex in b["rawTxs"].items():
            if b["name"] in ("block170", "block546", "block586", "block2812") and k != "1":
                continue
            raw = bytes.fromhex(rawhex)
            add_tx(f"{b['name']}#{k}", raw, b["txids"][int(k)], b["sources"], b["name"], int(k))
    for k in d["kernelTxs"]:
        add_tx(f"{k['label']} {k['txid'][:8]}", bytes.fromhex(k["raw"]), k["txid"], k["sources"], None, None)
    kat["txs"] = txs

    # ---------------------------------------------------------------- varints
    varints = []
    for v in (0, 1, 0xFC, 0xFD, 0xFFFF, 0x10000, 0x02000000):
        enc = encode_varint(v)
        varints.append({"hex": hx(enc), "value": v, "size": len(enc), "valid": True})
    for enc, why in ((b"\xfd\xfc\x00", "non-canonical 0xfd"), (b"\xfe\xff\xff\x00\x00", "non-canonical 0xfe"),
                     (b"\xff\xff\xff\xff\xff\x00\x00\x00\x00", "non-canonical 0xff"),
                     (b"\xfe\x01\x00\x00\x02", "exceeds MAX_SIZE"),
                     (b"\xff\x00\x00\x00\x00\x01\x00\x00\x00", "exceeds MAX_SIZE"),
                     (b"\xfd\x00", "truncated"), (b"\xfe\x00\x00\x01", "truncated"), (b"", "truncated")):
        try:
            read_varint(enc)
            check(False, f"varint {enc.hex()} accepted")
        except BtcError:
            pass
        varints.append({"hex": hx(enc), "value": 0, "size": 0, "valid": False, "reason": why})
    kat["varints"] = varints

    # ---------------------------------------------------------------- scripts
    script_cases = []
    seen_types = set()
    for t in txs:
        for o in t["outputs"]:
            if o["type"] not in seen_types or len(script_cases) < 12:
                seen_types.add(o["type"])
                script_cases.append({"script": o["script"], "type": o["type"]})
    synthetic_scripts = [
        ("0x0014" + "00" * 19, "other"),  # truncated p2wpkh
        ("0x0020" + "00" * 33, "other"),  # p2wsh with 33-byte program
        ("0x5120" + "11" * 31, "other"),
        ("0x5220" + "11" * 32, "other"),  # witness v2
        ("0x76a914" + "22" * 20 + "88ad", "other"),
        ("0xa914" + "33" * 20 + "88", "other"),
        ("0x", "other"),
    ]
    for s, ty in synthetic_scripts:
        check(classify_script(bytes.fromhex(s[2:])) == ty, f"synthetic script {s}")
        script_cases.append({"script": s, "type": ty})
    kat["scripts"] = script_cases

    # ---------------------------------------------------------------- multisig + deposit derivation
    av = d["addressVectors"]
    bip32 = av["bip32Xpubs"]
    by_chain = {}
    vector_no = 0
    for x in bip32:
        if x["chain"].strip() == "m":
            vector_no += 1
        by_chain[(vector_no, x["chain"].strip())] = x["xpub"]
    ckd_checks = []
    for (vec, chain), xpub in by_chain.items():
        if chain == "m":
            continue
        parent_chain, last = chain.rsplit("/", 1)
        if last.endswith("H"):
            continue
        parent = by_chain.get((vec, parent_chain))
        if parent is None:
            continue
        got = ExtendedPublicKey.parse(parent).child_pub(int(last)).serialize()
        check(got == xpub, f"BIP32 CKDpub vector {vec} {chain}")
        ckd_checks.append({"vector": vec, "parentChain": parent_chain, "parent": parent, "index": int(last),
                           "child": xpub})
    check(len(ckd_checks) >= 3, "need public-derivation vectors")
    masters = [by_chain[(v, "m")] for v in (1, 2, 3)]
    deposits = []
    for net in ("mainnet", "testnet", "signet", "regtest"):
        for i in (0, 1, 2, 7, 1000):
            dd = derive_deposit(masters, i, net)
            deposits.append({"network": net, "index": i, **dd})
    multisig = []
    for dd in deposits[:5]:
        keys = [bytes.fromhex(k) for k in dd["pubkeys"]]
        ws = sortedmulti_script(2, keys)
        multisig.append({"pubkeys": ["0x" + k.hex() for k in keys], "witnessScript": hx(ws),
                         "scriptHash": hx(sha256(ws)), "scriptPubKey": "0x0020" + sha256(ws).hex()})

    # ---------------------------------------------------------------- addresses (validation vectors)
    net_map = {"main": "mainnet", "testnet4": "testnet", "signet": "signet", "regtest": "regtest"}
    addr_valid = []
    for a, script, meta in av["keyIoValid"]:
        net = net_map.get(meta["chain"])
        if net is None:
            continue
        try:
            spk = address_to_script(a, net)
        except BtcError:
            continue  # e.g. witness programs Core accepts that are outside our withdrawal set are still decodable
        check(spk.hex() == script, f"key_io {a}")
        check(script_to_address(spk, net) == a.lower() if a.lower().startswith(("bc1", "tb1", "bcrt1"))
              else script_to_address(spk, net) == a, f"key_io roundtrip {a}")
        addr_valid.append({"address": a, "network": net, "script": "0x" + script,
                           "type": classify_script(spk)})
    for v in av["bip350Valid"]:
        a = v["address"]
        hrp = a.lower().split("1")[0]
        net = {"bc": "mainnet", "tb": "testnet", "bcrt": "regtest"}.get(hrp)
        if net is None:
            continue
        witver, prog = bech32_decode_segwit(hrp, a)
        spk = bytes([0 if witver == 0 else 0x50 + witver, len(prog)]) + prog
        check(spk.hex() == v["script"], f"bip350 {a}")
        addr_valid.append({"address": a, "network": net, "script": "0x" + v["script"], "type": classify_script(spk)})
    addr_invalid = []
    for a in av["bip350Invalid"] + av["keyIoInvalid"]:
        for net in ("mainnet", "testnet", "regtest"):
            try:
                address_to_script(a, net)
                ok = True
            except (BtcError, ValueError):
                ok = False
            check(not ok, f"invalid address accepted {a} {net}")
        addr_invalid.append(a)
    kat["addresses"] = {
        "valid": addr_valid,
        "invalid": addr_invalid,
        "bip32PublicDerivation": ckd_checks,
        "depositXpubs": masters,
        "depositXpubsNote": "Master xpubs of BIP-32 test vectors 1, 2 and 3 (public test keys; never use for funds)",
        "deposits": deposits,
        "multisig": multisig,
        "sources": av["sources"],
    }

    # ---------------------------------------------------------------- negative cases (synthetic)
    neg_headers = []
    cp_raw = bytes.fromhex(early["checkpoint"]["header"][2:])
    nxt = split_headers(early["afterCheckpoint"]["headers"][2:])[0]
    for name, mutated, reason in (
        ("nonce bit flip", nxt[:76] + bytes([nxt[76] ^ 1]) + nxt[77:], "insufficient work"),
        ("merkle root bit flip", nxt[:40] + bytes([nxt[40] ^ 0x80]) + nxt[41:], "insufficient work"),
        ("prev hash bit flip", nxt[:4] + bytes([nxt[4] ^ 1]) + nxt[5:], "unknown parent"),
        ("wrong nBits (easier)", nxt[:72] + (0x1D01FFFF).to_bytes(4, "little") + nxt[76:], "target above limit"),
        ("wrong nBits (harder)", nxt[:72] + (0x1C00FFFF).to_bytes(4, "little") + nxt[76:], "wrong nBits"),
        ("truncated 79 bytes", nxt[:79], "bad length"),
    ):
        neg_headers.append({"name": name, "parent": hx(cp_raw), "raw": hx(mutated), "reason": reason})
    for x in neg_headers:
        raw = bytes.fromhex(x["raw"][2:])
        if len(raw) == 80:
            h = parse_header(raw)
            ok_link = h.prev_hash == sha256d(cp_raw)
            ok_pow = check_pow(h.hash, h.bits)
            check(not (ok_link and ok_pow and h.bits == 0x1D00FFFF), f"negative header {x['name']} is valid")
    neg_txs = []
    t64 = (1).to_bytes(4, "little") + b"\x01" + b"\x11" * 32 + b"\0\0\0\0" + b"\x00" + b"\xff\xff\xff\xff" + b"\x01" \
        + (5000).to_bytes(8, "little") + b"\x04" + b"\x6a\x02\xab\xcd" + b"\0\0\0\0"
    check(len(t64) == 64, "64-byte tx construction")
    base = bytes.fromhex(txs[-1]["raw"][2:])
    # BIP-144 serialization of a real stripped tx (marker 0x00, flag 0x01, one empty witness per input)
    t = parse_tx(base)
    witness_raw = base[:4] + b"\x00\x01" + base[4:-4] + b"\x00" * len(t.inputs) + base[-4:]
    neg_cases = [
        ("64-byte transaction", t64, "64-byte"),
        ("segwit serialization (marker+flag)", witness_raw, "segwit marker"),
        ("truncated by one byte", base[:-1], "truncated"),
        ("trailing byte", base + b"\x00", "trailing bytes"),
        ("zero outputs",
         (1).to_bytes(4, "little") + b"\x01" + b"\x22" * 32 + b"\0\0\0\0" + b"\x00" + b"\xff" * 4 + b"\x00" + b"\0" * 4,
         "no outputs"),
        ("input count 0xfe huge", (1).to_bytes(4, "little") + b"\xfe\xff\xff\xff\x00" + b"\0" * 60, "varint/size"),
        ("input count 0xff huge", (1).to_bytes(4, "little") + b"\xff" + b"\xff" * 8 + b"\0" * 60, "varint/size"),
        ("non-canonical input count", (1).to_bytes(4, "little") + b"\xfd\x01\x00" + base[5:], "non-canonical"),
        ("script length past end", (1).to_bytes(4, "little") + b"\x01" + b"\x33" * 36 + b"\xfd\xff\x00" + b"\0" * 30,
         "truncated"),
        ("empty", b"", "truncated"),
        ("version only", b"\x01\x00\x00\x00", "truncated"),
    ]
    for name, raw, why in neg_cases:
        try:
            parse_tx(raw)
            check(False, f"negative tx accepted: {name}")
        except BtcError:
            pass
        neg_txs.append({"name": name, "raw": hx(raw), "reason": why})
    neg_merkle = []
    m = next(x for x in merkle if x["txCount"] == 1557)
    c0 = m["cases"][1]
    proof = [bytes.fromhex(p[2:]) for p in c0["proof"]]
    leaf = bytes.fromhex(c0["txid"][2:])
    root = bytes.fromhex(m["merkleRoot"][2:])
    variants = [
        ("wrong index", proof, c0["txIndex"] ^ 1),
        ("index beyond proof height", proof, c0["txIndex"] + (1 << len(proof))),
        ("tampered sibling", [proof[0][:-1] + bytes([proof[0][-1] ^ 1])] + proof[1:], c0["txIndex"]),
        ("proof truncated", proof[:-1], c0["txIndex"]),
        ("proof too long (25)", proof + [b"\0" * 32] * (MAX_MERKLE_DEPTH + 1 - len(proof)), c0["txIndex"]),
    ]
    for name, p, idx in variants:
        check(not merkle_verify(leaf, p, idx, root), f"negative merkle accepted: {name}")
        neg_merkle.append({"name": name, "block": m["block"], "merkleRoot": m["merkleRoot"], "txid": c0["txid"],
                           "txIndex": idx, "proof": [hx(x) for x in p]})
    kat["negative"] = {"headers": neg_headers, "txs": neg_txs, "merkle": neg_merkle}

    # ---------------------------------------------------------------- counts + meta
    kat["counts"] = {
        "hash256": len(kat["hash256"]),
        "headers": len(headers),
        "compactValid": len(compact_valid),
        "compactCore": len(core_cases),
        "compactInvalid": len(invalid),
        "compactEncode": len(encode_cases),
        "retargets": len(rts),
        "retargetsWithHeaders": sum(1 for r in rts if r["headersPresent"]),
        "mtp": len(mtp),
        "chainwork": len(kat["chainwork"]),
        "merkleBlocks": len(merkle),
        "txs": len(txs),
        "varints": len(varints),
        "scripts": len(script_cases),
        "negativeHeaders": len(neg_headers),
        "negativeTxs": len(neg_txs),
        "negativeMerkle": len(neg_merkle),
        "deposits": len(deposits),
        "multisig": len(multisig),
        "addressesValid": len(addr_valid),
        "addressesInvalid": len(addr_invalid),
    }
    kat = {
        "meta": {
            "description": "Sablehood Bitcoin known-answer tests. Mainnet data (headers, blocks, transactions, "
                           "retarget values) comes from pinned public repositories, cross-verified by "
                           "packages/btc-ref/extract_sources.py; negative cases and deposit derivations are "
                           "synthetic and labelled as such.",
            "generator": "packages/btc-ref/gen_kat.py",
            "input": "packages/btc-ref/data/mainnet.json",
            "inputSha256": hashlib.sha256(raw_data).hexdigest(),
            "fetchedAt": d["meta"]["fetchedAt"],
            "sources": d["meta"]["files"],
            "repos": d["meta"]["repos"],
            "crossChecks": d["meta"]["crossChecks"],
            "byteOrder": "hashes are internal byte order unless the key ends in Display",
            "bitcoinApiUsed": False,
        },
        **kat,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(kat, indent=1) + "\n")
    print(f"wrote {OUT.relative_to(ROOT)}: " + ", ".join(f"{k}={v}" for k, v in kat["counts"].items()))


if __name__ == "__main__":
    main()
