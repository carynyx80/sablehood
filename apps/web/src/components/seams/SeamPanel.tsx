import { copy } from "@/config";
import type { Deployment } from "@/lib/deployments";
import { explorerAddressUrl } from "@/lib/chains";
import { shortAddress } from "@/lib/format";
import { IconExternal } from "../icons";
import { NotDeployed } from "../ui/NotDeployed";

type SeamKey = keyof Omit<typeof copy.seams, "connectsTo" | "whatItDoes">;

/**
 * Composition point shown by a workspace that has not yet been connected to its contracts. When the
 * contracts are missing from the deployment file it shows the honest not-deployed state; when they are
 * present it lists the flows and the addresses this screen will read. It never shows sample figures.
 */
export function SeamPanel({ seam, contracts, deployment }: { seam: SeamKey; contracts: string[]; deployment: Deployment | null }) {
  const s = copy.seams[seam];
  const found = contracts.map((c) => deployment?.contracts[c]).filter((c) => !!c);
  const missing = contracts.length > 0 && found.length < contracts.length;
  return (
    <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      {contracts.length === 0 ? (
        <section className="card p-6 md:p-8">
          <p className="text-ash">{"unavailable" in s ? s.unavailable : copy.notDeployed.noFake}</p>
        </section>
      ) : missing ? (
        <NotDeployed contracts={contracts} />
      ) : (
        <section className="card p-6 md:p-8">
          <p className="eyebrow mb-3">{copy.seams.connectsTo}</p>
          <ul className="flex flex-col gap-2">
            {found.map((c) => (
              <li key={c.name} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-transparent bg-stone/70 px-4 py-3">
                <span className="font-mono text-sm text-bone">{c.name}</span>
                <a
                  href={explorerAddressUrl(c.address)}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex min-h-11 items-center gap-1 font-mono text-sm text-gild sm:min-h-0"
                >
                  {shortAddress(c.address)} <IconExternal width={12} height={12} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="card p-6 md:p-8" aria-labelledby={`${seam}-flows`}>
        <h2 id={`${seam}-flows`} className="eyebrow mb-4">
          {copy.seams.whatItDoes}
        </h2>
        <ol className="flex flex-col gap-3">
          {s.flows.map((f, i) => (
            <li key={f} className="flex items-baseline gap-3 text-[0.95rem] text-bone/90">
              <span className="font-mono text-xs text-ash tnum">{String(i + 1).padStart(2, "0")}</span>
              {f}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
