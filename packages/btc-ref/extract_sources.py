"""Fetch pinned public sources, cross-verify them, and freeze the extracted mainnet data.

Usage:  python extract_sources.py [--cache DIR]

Network access is needed only for `git fetch` from github.com. Every Bitcoin header used is
checked for proof of work, parent links and (where blocks are present) Merkle roots, and is
compared with at least one other independent repository where one exists. The result,
data/mainnet.json, is the only input of gen_kat.py. Nothing is typed in by hand.
"""

from __future__ import annotations

import argparse
import base64
import bz2
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from btc_ref.core import (  # noqa: E402
    BtcError,
    block_work,
    check_pow,
    decode_compact,
    merkle_root,
    parse_header,
    parse_tx,
    sha256d,
    split_block,
    strip_witness,
    to_display,
)

HERE = Path(__file__).resolve().parent
SOURCES = json.loads((HERE / "sources.json").read_text())


def fail(msg: str) -> None:
    raise SystemExit(f"verification failed: {msg}")


def checkout(cache: Path, name: str) -> Path:
    repo = SOURCES["repos"][name]
    d = cache / name
    if not (d / ".git").exists():
        d.mkdir(parents=True, exist_ok=True)
        subprocess.run(["git", "init", "-q", str(d)], check=True)
        subprocess.run(["git", "-C", str(d), "remote", "add", "origin", repo["url"]], check=True)
    head = subprocess.run(["git", "-C", str(d), "rev-parse", "HEAD"], capture_output=True, text=True)
    if head.stdout.strip() != repo["commit"]:
        subprocess.run(["git", "-C", str(d), "fetch", "-q", "--depth", "1", "origin", repo["commit"]], check=True)
        subprocess.run(["git", "-C", str(d), "checkout", "-q", "FETCH_HEAD"], check=True)
    return d


FILE_HASHES: dict[str, str] = {}


def read(cache: Path, file_id: str) -> bytes:
    f = SOURCES["files"][file_id]
    data = (checkout(cache, f["repo"]) / f["path"]).read_bytes()
    FILE_HASHES[file_id] = hashlib.sha256(data).hexdigest()
    return data


def src(file_id: str) -> str:
    f = SOURCES["files"][file_id]
    r = SOURCES["repos"][f["repo"]]
    return f"{r['url']}/blob/{r['commit']}/{f['path']}"


def bip34_height(coinbase_raw: bytes) -> int:
    ss = parse_tx(strip_witness(coinbase_raw)).inputs[0].script_sig
    n = ss[0]
    if not 1 <= n <= 8:
        fail("coinbase has no BIP34 height push")
    return int.from_bytes(ss[1:1 + n], "little")


def block_record(name: str, source: list[str], raw: bytes, height: int, keep: list[int] | None) -> dict:
    header, txs = split_block(raw)
    h = parse_header(header)
    stripped = [strip_witness(t) for t in txs]
    txids = [sha256d(s) for s in stripped]
    if merkle_root(txids) != h.merkle_root:
        fail(f"{name}: merkle root mismatch")
    if not check_pow(h.hash, h.bits):
        fail(f"{name}: proof of work")
    for s in stripped:
        parse_tx(s)
    idx = range(len(txs)) if keep is None else keep
    return {
        "name": name,
        "height": height,
        "sources": source,
        "header": header.hex(),
        "hash": to_display(h.hash),
        "txCount": len(txs),
        "txids": [to_display(t) for t in txids],
        "rawTxs": {str(i): stripped[i].hex() for i in idx},
        "segwitTxs": sum(1 for s, t in zip(stripped, txs) if s != t),
    }


def blk_file_blocks(data: bytes) -> list[bytes]:
    out = []
    pos = 0
    magic = bytes.fromhex("f9beb4d9")
    while pos + 8 <= len(data) and data[pos:pos + 4] == magic:
        n = int.from_bytes(data[pos + 4:pos + 8], "little")
        out.append(data[pos + 8:pos + 8 + n])
        pos += 8 + n
    if any(data[pos:]):
        fail("unexpected non-zero bytes after last block in blk file")
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default=str(HERE / ".cache"))
    cache = Path(ap.parse_args().cache)

    # ------------------------------------------------ independent indexes: bitcoinj + Electrum
    cp_lines = read(cache, "bitcoinj-checkpoints").decode().split("\n")
    if cp_lines[0] != "TXT CHECKPOINTS 1":
        fail("bitcoinj checkpoint format")
    n_sig = int(cp_lines[1])
    n_cp = int(cp_lines[2 + n_sig])
    bj: dict[int, tuple[int, bytes]] = {}
    for line in cp_lines[3 + n_sig:3 + n_sig + n_cp]:
        b = base64.b64decode(line)
        work = int.from_bytes(b[0:12], "big")
        height = int.from_bytes(b[12:16], "big")
        header = b[16:96]
        h = parse_header(header)
        if height % 2016 or not check_pow(h.hash, h.bits):
            fail(f"bitcoinj checkpoint {height}")
        bj[height] = (work, header)
    for height in bj:
        if height - 2016 in bj:
            prev_work, prev_header = bj[height - 2016]
            # chainwork(H) - chainwork(H-2016) = 2015 blocks at the old target + 1 at the new one
            if bj[height][0] - prev_work != 2015 * block_work(parse_header(prev_header).bits) + block_work(
                    parse_header(bj[height][1]).bits):
                fail(f"bitcoinj chainwork step at {height}")
    el = json.loads(read(cache, "electrum-checkpoints"))
    # Electrum entry i = (hash of block 2016*(i+1)-1, target computed from chunk i = target of chunk i+1)
    for height, (_, header) in bj.items():
        i = height // 2016 - 1
        if i < len(el) and decode_compact(parse_header(header).bits).target != el[i][1]:
            fail(f"bitcoinj vs electrum target at {height}")

    def el_last_hash(boundary: int) -> str:
        return el[boundary // 2016 - 1][0]

    cross = {"bitcoinjElectrumTargetsAgree": len(bj), "bitcoinjChainworkSteps": len(bj) - 1}

    # ------------------------------------------------ btcd mainnet blocks 0..14131
    blocks = blk_file_blocks(read(cache, "btcd-blk-0-14131"))
    headers = []
    chainwork = []
    acc = 0
    prev = b"\0" * 32
    for i, raw in enumerate(blocks):
        header, txs = split_block(raw)
        h = parse_header(header)
        if h.prev_hash != prev:
            fail(f"btcd link at {i}")
        if not check_pow(h.hash, h.bits):
            fail(f"btcd pow at {i}")
        if merkle_root([sha256d(strip_witness(t)) for t in txs]) != h.merkle_root:
            fail(f"btcd merkle at {i}")
        acc += block_work(h.bits)
        headers.append(header)
        chainwork.append(acc)
        prev = h.hash
    tip = len(headers) - 1
    for boundary in range(2016, tip + 1, 2016):
        if to_display(sha256d(headers[boundary - 1])) != el_last_hash(boundary):
            fail(f"btcd vs electrum at {boundary - 1}")
        if headers[boundary] != bj[boundary][1]:
            fail(f"btcd vs bitcoinj header at {boundary}")
        if chainwork[boundary] != bj[boundary][0]:
            fail(f"btcd chainwork vs bitcoinj at {boundary}")
    cross["btcdBoundariesMatched"] = [b for b in range(2016, tip + 1, 2016)]
    genesis_display = to_display(sha256d(headers[0]))

    retargets = []
    for boundary in range(2016, tip + 1, 2016):
        retargets.append({
            "boundary": boundary,
            "first": headers[boundary - 2016].hex(),
            "last": headers[boundary - 1].hex(),
            "next": headers[boundary].hex(),
            "sources": [src("btcd-blk-0-14131"), src("bitcoinj-checkpoints"), src("electrum-checkpoints")],
            "crossCheck": "first/next header bytes equal bitcoinj checkpoints (except genesis), last header hash equals "
                          "Electrum checkpoint, chain links verified block by block",
        })

    chain_start, chain_end = 2006, 4041
    early_chain = {
        "startHeight": chain_start,
        "headers": b"".join(headers[chain_start:chain_end + 1]).hex(),
        "checkpointHeight": 2016,
        "checkpointChainwork": hex(bj[2016][0]),
        "chainworkAt4032": hex(bj[4032][0]),
        "sources": [src("btcd-blk-0-14131"), src("bitcoinj-checkpoints"), src("electrum-checkpoints")],
        "crossCheck": "headers 2016 and 4032 byte-equal to bitcoinj; hashes of 2015 and 4031 equal Electrum; "
                      "chainwork recomputed from genesis equals bitcoinj",
    }

    btcd_src = [src("btcd-blk-0-14131")]
    full_blocks = [
        block_record("genesis", btcd_src + [src("bitcoinjs-block-fixtures")], blocks[0], 0, None),
        block_record("block170", btcd_src, blocks[170], 170, None),
        block_record("block546", btcd_src, blocks[546], 546, None),
        block_record("block586", btcd_src, blocks[586], 586, None),
        block_record("block2812", btcd_src, blocks[2812], 2812, None),
    ]

    # genesis second source: bitcoinjs fixture
    bjs = json.loads(read(cache, "bitcoinjs-block-fixtures"))
    g = next(x for x in bjs["valid"] if x["description"] == "Genesis Block")
    if g["id"] != genesis_display or bytes.fromhex(g["hex"])[:80] != headers[0]:
        fail("genesis vs bitcoinjs")

    # ------------------------------------------------ larger blocks (single repository each)
    raw = read(cache, "core-block413567")
    h413 = bip34_height(split_block(raw)[1][0])
    full_blocks.append(block_record("block413567", [src("core-block413567")], raw, h413, [0, 1, 184, 556, 1556]))
    d = bz2.decompress(read(cache, "btcd-block277647"))
    raw = blk_file_blocks(d)[0]
    h277 = bip34_height(split_block(raw)[1][0])
    full_blocks.append(block_record("block277647", [src("btcd-block277647")], raw, h277, [0, 1, 212]))
    raw = read(cache, "rust-bitcoin-block702861")
    h702 = bip34_height(split_block(raw)[1][0])
    _, rtxs = split_block(raw)
    # pick representative transactions by output type
    picks = {0}
    from btc_ref.core import classify_script
    wanted = ["p2wpkh", "p2wsh", "p2sh", "p2pkh", "op_return"]
    for want in wanted:
        for i, t in enumerate(rtxs[1:], start=1):
            outs = parse_tx(strip_witness(t)).outputs
            if all(classify_script(o.script) == want for o in outs):
                picks.add(i)
                break
    picks.add(1133)  # 272 outputs: a real 0xfd varint output count
    full_blocks.append(block_record("block702861", [src("rust-bitcoin-block702861")], raw, h702, sorted(picks)))
    for b in full_blocks:
        if b["name"] in ("block413567", "block277647", "block702861") and b["height"] != int(b["name"][5:]):
            fail(f"{b['name']}: BIP34 height mismatch")

    # bitcoinjs-lib "Block with witness commit" (542213) and header-only 370090
    bjs_headers = []
    for x in bjs["valid"]:
        if x.get("height") in (370090, 542213) and x.get("valid"):
            hb = bytes.fromhex(x["hex"])[:80]
            hh = parse_header(hb)
            if to_display(hh.hash) != x["id"] or not check_pow(hh.hash, hh.bits):
                fail(f"bitcoinjs header {x['height']}")
            bjs_headers.append({"height": x["height"], "header": hb.hex(), "sources": [src("bitcoinjs-block-fixtures")]})

    # ------------------------------------------------ summa relays: consecutive headers around 554400
    rel = json.loads(read(cache, "relays-headers-retarget"))
    seq = [rel["genesis"]] + rel["chain"]
    rel_headers = [bytes.fromhex(x["hex"][2:]) for x in seq]
    for i in range(1, len(rel_headers)):
        if parse_header(rel_headers[i]).prev_hash != sha256d(rel_headers[i - 1]):
            fail("relays chain link")
    for x, hb in zip(seq, rel_headers):
        hh = parse_header(hb)
        if not check_pow(hh.hash, hh.bits) or to_display(hh.hash) != x["digest"][2:]:
            fail("relays header")
    start = seq[0]["height"]
    old_start = bytes.fromhex(rel["oldPeriodStart"]["hex"][2:])
    if old_start != bj[552384][1] or rel_headers[554400 - start] != bj[554400][1]:
        fail("relays vs bitcoinj")
    if to_display(sha256d(rel_headers[554399 - start])) != el_last_hash(554400):
        fail("relays vs electrum")
    retargets.append({
        "boundary": 554400,
        "first": old_start.hex(),
        "last": rel_headers[554399 - start].hex(),
        "next": rel_headers[554400 - start].hex(),
        "sources": [src("relays-headers-retarget"), src("bitcoinj-checkpoints"), src("electrum-checkpoints")],
        "crossCheck": "first/next byte-equal to bitcoinj checkpoints 552384/554400, last hash equals Electrum",
    })
    late_chain = {
        "startHeight": start,
        "headers": b"".join(rel_headers).hex(),
        "checkpointHeight": 554400,
        "checkpointChainwork": hex(bj[554400][0]),
        "sources": [src("relays-headers-retarget"), src("bitcoinj-checkpoints"), src("electrum-checkpoints")],
        "crossCheck": "554400 byte-equal to bitcoinj; 554399 hash equals Electrum; links verified",
    }

    # ------------------------------------------------ bitcoin-spv retarget vectors (556416..570528)
    spv = json.loads(read(cache, "spv-test-vectors"))
    for case in spv["retargetAlgorithm"]:
        first, last, nxt = case["input"]
        boundary = nxt["height"]
        if boundary < 500000:
            continue  # the 66528 vector uses a non-final "last" header (66543); covered by Core pow_tests instead
        fh, lh, nh = (bytes.fromhex(x["hex"][2:]) for x in (first, last, nxt))
        if parse_header(nh).prev_hash != sha256d(lh):
            fail(f"spv link {boundary}")
        for x, hb in ((first, fh), (last, lh), (nxt, nh)):
            hh = parse_header(hb)
            if not check_pow(hh.hash, hh.bits) or to_display(hh.hash) != x["hash"][2:]:
                fail(f"spv header {x['height']}")
        if fh != bj[boundary - 2016][1] or nh != bj[boundary][1]:
            fail(f"spv vs bitcoinj at {boundary}")
        if to_display(sha256d(lh)) != el_last_hash(boundary):
            fail(f"spv vs electrum at {boundary}")
        retargets.append({
            "boundary": boundary,
            "first": fh.hex(),
            "last": lh.hex(),
            "next": nh.hex(),
            "sources": [src("spv-test-vectors"), src("bitcoinj-checkpoints"), src("electrum-checkpoints")],
            "crossCheck": "first/next byte-equal to bitcoinj checkpoints, last hash equals Electrum",
        })

    # ------------------------------------------------ Bitcoin Core pow_tests: values only
    pow_src = read(cache, "core-pow-tests").decode()
    value_cases = []
    for name in ("get_next_work", "get_next_work_pow_limit", "get_next_work_lower_limit_actual",
                 "get_next_work_upper_limit_actual"):
        m = re.search(r"BOOST_AUTO_TEST_CASE\(" + name + r"\)\n\{(.*?)\n\}", pow_src, re.S)
        if not m:
            fail(f"pow_tests case {name}")
        body = m.group(1)
        first_line = re.search(r"nLastRetargetTime = (\d+);(.*)", body)
        value_cases.append({
            "name": name,
            "lastHeight": int(re.search(r"pindexLast\.nHeight = (\d+);", body).group(1)),
            "firstTime": int(first_line.group(1)),
            "firstTimeComment": first_line.group(2).strip(),
            "lastTime": int(re.search(r"pindexLast\.nTime = (\d+);", body).group(1)),
            "prevBits": int(re.search(r"pindexLast\.nBits = (0x[0-9a-f]+);", body).group(1), 16),
            "expectedBits": int(re.search(r"expected_nbits = (0x[0-9a-f]+)U;", body).group(1), 16),
        })
    for c in value_cases:
        boundary = c["lastHeight"] + 1
        first_cp = bj.get(boundary - 2016)
        next_cp = bj.get(boundary)
        checks = []
        if first_cp and parse_header(first_cp[1]).timestamp == c["firstTime"]:
            checks.append("firstTime equals bitcoinj checkpoint header timestamp")
        if next_cp and parse_header(next_cp[1]).bits == c["expectedBits"]:
            checks.append("expectedBits equals bitcoinj checkpoint header nBits")
        if el[boundary // 2016 - 1][1] == decode_compact(c["expectedBits"]).target:
            checks.append("expected target equals Electrum checkpoint target")
        if first_cp and parse_header(first_cp[1]).bits == c["prevBits"]:
            checks.append("prevBits equals bitcoinj epoch-first header nBits")
        c["synthetic"] = "Not an actual block time" in c["firstTimeComment"]
        c["crossChecks"] = checks
        c["sources"] = [src("core-pow-tests"), src("bitcoinj-checkpoints"), src("electrum-checkpoints")]

    # ------------------------------------------------ Bitcoin Core arith_uint256 SetCompact vectors
    arith = read(cache, "core-arith-tests").decode()
    body = re.search(r"BOOST_AUTO_TEST_CASE\(bignum_SetCompact\)\n\{(.*?)\n\}", arith, re.S).group(1)
    compact_cases = []
    for m in re.finditer(r"num\.SetCompact\((0x[0-9a-f]+|0), &fNegative, &fOverflow\);\n(.*?)(?=num\.SetCompact|num = |$)",
                         body, re.S):
        blk = m.group(2)
        hx = re.search(r'GetHex\(\), "([0-9a-f]{64})"', blk)
        gc = re.search(r"GetCompact\((true)?\), (0x[0-9a-f]+|0)U", blk)
        compact_cases.append({
            "bits": int(m.group(1), 16),
            "target": ("0x" + hx.group(1)) if hx else None,
            "reencoded": int(gc.group(2), 16) if gc else None,
            "reencodedNegative": bool(gc and gc.group(1)),
            "negative": "fNegative, true" in blk,
            "overflow": "fOverflow, true" in blk,
            "sources": [src("core-arith-tests")],
        })
    if len(compact_cases) < 15:
        fail("arith compact vectors")

    # ------------------------------------------------ Bitcoin Core kernel tests: real mainnet transactions
    kern = read(cache, "core-kernel-tests").decode()
    kernel_txs = []
    for m in re.finditer(r"// (Legacy|Segwit|Taproot|Two-input taproot) transaction ([0-9a-f]{64})\n(?:.*\n){0,2}?"
                         r".*?Transaction\{hex_string_to_byte_vec\(\"([0-9a-f]+)\"\)", kern):
        kind, txid, hexraw = m.group(1), m.group(2), m.group(3)
        stripped = strip_witness(bytes.fromhex(hexraw))
        if to_display(sha256d(stripped)) != txid:
            fail(f"kernel tx {txid}")
        if txid not in [k["txid"] for k in kernel_txs]:
            kernel_txs.append({"label": kind, "txid": txid, "raw": stripped.hex(), "sources": [src("core-kernel-tests")]})

    # ------------------------------------------------ address vectors
    key_io_valid = [x for x in json.loads(read(cache, "core-key-io-valid")) if not x[2].get("isPrivkey")]
    key_io_invalid = [x[0] for x in json.loads(read(cache, "core-key-io-invalid"))]
    bip32 = read(cache, "bip32").decode()
    xpubs = re.findall(r"\* Chain (m[^\n]*)\n\*\* ext pub: (xpub[0-9A-Za-z]+)", bip32)
    if len(xpubs) < 10:
        fail("bip32 vectors")
    bip350 = read(cache, "bip350").decode()
    sect = bip350[bip350.index("===Test vectors for v0-v16 native segregated witness addresses==="):]
    valid_part = sect[:sect.index("The following list gives invalid segwit addresses")]
    invalid_part = sect[sect.index("The following list gives invalid segwit addresses"):]
    segwit_valid = re.findall(r"\* <tt>([A-Za-z0-9]+)</tt>: <tt>([0-9a-f]+)</tt>", valid_part)
    segwit_invalid = re.findall(r"\* <tt>([^<]+)</tt>", invalid_part)
    if not segwit_valid or not segwit_invalid:
        fail("bip350 vectors")

    out = {
        "meta": {
            "fetchedAt": SOURCES["fetchedAt"],
            "repos": SOURCES["repos"],
            "files": {k: {**SOURCES["files"][k], "sha256": v, "url": src(k)} for k, v in sorted(FILE_HASHES.items())},
            "crossChecks": cross,
        },
        "retargets": retargets,
        "retargetValueCases": value_cases,
        "compactCases": compact_cases,
        "earlyChain": early_chain,
        "lateChain": late_chain,
        "blocks": full_blocks,
        "extraHeaders": bjs_headers,
        "kernelTxs": kernel_txs,
        "bitcoinjCheckpointsUsed": {str(h): {"chainwork": hex(bj[h][0]), "header": bj[h][1].hex()}
                                    for h in sorted({2016, 4032, 30240, 32256, 66528, 68544, 552384, 554400})},
        "addressVectors": {
            "keyIoValid": key_io_valid,
            "keyIoInvalid": key_io_invalid,
            "bip32Xpubs": [{"chain": c, "xpub": x} for c, x in xpubs],
            "bip350Valid": [{"address": a, "script": s} for a, s in segwit_valid],
            "bip350Invalid": segwit_invalid,
            "sources": [src("core-key-io-valid"), src("core-key-io-invalid"), src("bip32"), src("bip350")],
        },
    }
    (HERE / "data").mkdir(exist_ok=True)
    (HERE / "data" / "mainnet.json").write_text(json.dumps(out, indent=1) + "\n")
    print(f"wrote data/mainnet.json: {len(retargets)} header retargets, {len(value_cases)} value cases, "
          f"{len(full_blocks)} blocks, {len(kernel_txs)} kernel txs")


if __name__ == "__main__":
    try:
        main()
    except BtcError as e:
        fail(str(e))
    sys.exit(0)
