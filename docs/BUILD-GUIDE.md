# Build guide (for contributors and build agents)

## Toolchain
- Foundry: `export PATH=/root/.foundry/bin:$PATH` (in the build container). Always run forge with `--offline`
  (binaries.soliditylang.org is not reachable; solc 0.8.26 is pre-installed in `~/.svm`).
- Contracts project: `packages/contracts` (`forge build --offline`, `forge test --offline`).
- Node 22 + pnpm 10 workspace. Python 3.13: each Python package has its own `requirements.txt`;
  use a venv at `packages/<name>/.venv` (gitignored).

## Layout and ownership
| Area | Path |
|---|---|
| Config (shared, do not restructure) | `packages/config` |
| WOTS+ Python ref + KAT generator | `packages/wots-ref`, `kat/wots.json`, `kat/digests.json`, `kat/proof-vectors.json` |
| WOTS+ TS lib | `packages/wots` |
| PQ core contracts | `packages/contracts/src/core/*`, tests `test/core/*` |
| Bitcoin ref / TS / contracts | `packages/btc-ref`, `packages/btc`, `src/bridge/*`, `test/bridge/*`, `kat/btc.json` |
| Perps ref / TS / contracts | `packages/perps-ref`, `packages/perps-math`, `src/perps/*`, `test/perps/*`, `kat/perps.json` |
| Governance + token side | `src/gov/*`, `src/token/*`, `test/gov/*`, `test/token/*` |
| Web app | `apps/web` |
| Services | `apps/api`, `apps/indexer`, `apps/relayer`, `apps/keepers`, `apps/btc-watcher`, `apps/reserves`, `custody/` |

Shared interfaces: `packages/contracts/src/interfaces/` (`IWotsVerifier.sol`, `IKeyedVerifier.sol`).

## Rules that bite
- Never guess a [VERIFY] value. Log in `docs/verification-log.md`.
- No `TODO`, `FIXME`, `mock`, `dummy`, `lorem` in `apps/*/src` or contract `src/`. Mocks only in test files.
- The literal brand name only in `packages/config`, MDX content, docs.
- Crypto tags `sablehood/v1/...` are frozen constants.
- Banned words: unhackable, military-grade, guaranteed, risk-free, trustless bridge, insured, passive income, APY guaranteed.
