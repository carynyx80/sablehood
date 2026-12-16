import Link from "next/link";
import { CHAINS, DEX, MARKETS, STOCK_TOKENS, TOKENS, copy, type Sourced } from "@/config";
import { ApiStatus } from "@/components/status/ApiStatus";
import { RpcHealth } from "@/components/status/RpcHealth";
import { Badge } from "@/components/ui/Badge";
import { PageHeader } from "@/components/ui/PageHeader";
import { SourceTag } from "@/components/ui/SourceTag";
import { activeChainConfig } from "@/lib/chains";
import { EXPECTED_CONTRACTS, getDeployment } from "@/lib/deployments";
import { shortAddress } from "@/lib/format";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("status", "/status");

interface Row {
  group: string;
  item: string;
  value: string;
  src: Pick<Sourced<unknown>, "verified" | "sourceUrl" | "asOf" | "vItem"> | null;
}

function configRows(): Row[] {
  const R = copy.status.rows;
  const rows: Row[] = [];
  for (const c of Object.values(CHAINS)) {
    rows.push({ group: c.name, item: R.chainId, value: String(c.id), src: c.publicRpc });
    rows.push({ group: c.name, item: R.rpc, value: c.publicRpc.value, src: c.publicRpc });
    rows.push({ group: c.name, item: R.explorer, value: c.explorer.value, src: c.explorer });
  }
  for (const [id, list] of Object.entries(TOKENS))
    for (const t of list) rows.push({ group: CHAINS[Number(id)]?.name ?? id, item: t.symbol, value: shortAddress(t.address.value), src: t.address });
  for (const [id, list] of Object.entries(MARKETS))
    for (const m of list)
      rows.push({
        group: CHAINS[Number(id)]?.name ?? id,
        item: R.feed(m.id),
        value: m.primaryFeed ? shortAddress(m.primaryFeed.value) : "—",
        src: m.primaryFeed ?? { verified: false, sourceUrl: "", asOf: "", vItem: "V13" },
      });
  for (const [id, list] of Object.entries(STOCK_TOKENS))
    rows.push({ group: CHAINS[Number(id)]?.name ?? id, item: R.allowlist, value: String(list.length), src: list.length ? list[0]!.address : { verified: false, sourceUrl: "", asOf: "", vItem: "V5" } });
  for (const [id, list] of Object.entries(DEX))
    rows.push({ group: CHAINS[Number(id)]?.name ?? id, item: R.venues, value: String(list.length), src: list.length ? list[0]!.factory : { verified: false, sourceUrl: "", asOf: "", vItem: "V19" } });
  return rows;
}

export default function StatusPage() {
  requireGate(1);
  const s = copy.status;
  const deployment = getDeployment();
  const rows = configRows();
  return (
    <>
      <PageHeader title={s.title} lead={s.lead} />
      <div className="grid gap-6">
        <ApiStatus />
        <RpcHealth />
        <section className="card overflow-hidden" aria-labelledby="dep-title">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-seam px-5 py-4">
            <div>
              <h2 id="dep-title" className="font-display text-2xl text-bone">
                {s.deploymentsTitle}
              </h2>
              <p className="mt-1 text-sm text-lichen">{s.deploymentsNote(activeChainConfig.name)}</p>
            </div>
            {deployment ? (
              <Badge tone="frost" dot>
                {s.deployedCount(Object.keys(deployment.contracts).length, activeChainConfig.name)}
              </Badge>
            ) : (
              <Badge tone="lamp" dot>
                {copy.notDeployed.title}
              </Badge>
            )}
          </div>
          <ul className="grid divide-y divide-seam md:grid-cols-3 md:divide-x md:divide-y-0">
            {EXPECTED_CONTRACTS.map((g) => {
              const n = g.names.filter((name) => deployment?.contracts[name]).length;
              return (
                <li key={g.stage} className="flex flex-col gap-2.5 px-5 py-4">
                  <span className="type-label text-bone tnum">{s.stageCount(g.stage, n, g.names.length)}</span>
                  <span className="flex gap-1" aria-hidden>
                    {g.names.map((name, i) => (
                      <span key={name} className={i < n ? "h-1.5 flex-1 bg-bone" : "h-1.5 flex-1 bg-bone/10"} />
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="border-t border-seam px-5 py-3">
            <Link href="/contracts" className="inline-flex min-h-11 items-center text-sm font-medium text-bone underline decoration-gild decoration-2 underline-offset-4 sm:min-h-0">
              {s.seeContracts}
            </Link>
          </div>
        </section>
        <section className="card overflow-hidden" aria-labelledby="cfg-title" data-testid="config-verification">
          <div className="border-b border-seam px-5 py-4">
            <h2 id="cfg-title" className="font-display text-2xl text-bone">
              {s.configTitle}
            </h2>
            <p className="mt-1 text-sm text-lichen">{s.configNote}</p>
          </div>
          <ul className="divide-y divide-seam">
            {rows.map((r) => (
              <li key={`${r.group}:${r.item}`} className="grid gap-2 px-5 py-3 md:grid-cols-[1.2fr_1fr_1.4fr] md:items-center">
                <span className="text-sm text-bone">
                  {r.item}
                  <span className="block text-xs text-lichen">{r.group}</span>
                </span>
                <span className="font-mono text-xs break-all text-lichen">{r.value}</span>
                <span>
                  {r.src && r.src.sourceUrl ? (
                    <SourceTag s={r.src} />
                  ) : (
                    <Badge tone="lamp" dot>
                      {copy.badges.unverified}
                      {r.src?.vItem ? ` (${r.src.vItem})` : ""}
                    </Badge>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
