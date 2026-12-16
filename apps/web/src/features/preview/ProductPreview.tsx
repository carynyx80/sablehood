import Link from "next/link";
import type { ReactNode } from "react";
import { DOCS, copy, previewCopy } from "@/config";
import { IconWarn } from "@/components/icons";
import { Badge } from "@/components/ui/Badge";
import { LinkButton } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { cx } from "@/components/ui/cx";
import { activeChainConfig } from "@/lib/chains";
import { getDeployment } from "@/lib/deployments";
import { PRODUCTS, type Product } from "@/lib/products";

/**
 * The page for a part whose contracts are not deployed on the active chain: what it does, how it works, what it
 * trusts, its design defaults and which contracts it waits for. No live figure is shown or invented.
 */
export function ProductPreview({ product }: { product: Product }) {
  const P = previewCopy.products[product];
  const S = previewCopy;
  const chain = activeChainConfig.name;
  const deployment = getDeployment();
  const names = PRODUCTS[product].contracts;
  const deployed = names.filter((n) => deployment?.contracts[n]);
  const docs = P.docs.map((slug) => DOCS.find((d) => d.slug === slug)).filter((d): d is (typeof DOCS)[number] => Boolean(d));

  return (
    <div data-testid={`preview-${product}`} className="flex flex-col gap-5 md:gap-6">
      {/* Hero: the plain promise on the left, the deployment state on the right. */}
      <section aria-labelledby="preview-title" className="grid gap-6 pb-4 md:pb-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-end lg:gap-10">
        <div className="min-w-0">
          <h1 id="preview-title" className="type-display max-w-4xl text-[3rem] text-bone xs:text-[3.4rem] md:text-[5rem]">
            {P.headline}
          </h1>
          <p className="mt-6 max-w-2xl text-[1.0625rem] leading-relaxed text-lichen">{P.lead}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <LinkButton href={`/docs/${P.docs[0]}`} variant="primary">
              {S.readDocs}
            </LinkButton>
            <LinkButton href="/launch">{S.seeLive}</LinkButton>
          </div>
        </div>
        <StatusCard total={names.length} deployed={deployed.length} chain={chain} />
      </section>

      {product === "bridge" && (
        <Callout tone="danger" title={copy.badges.custodialBridge}>
          {copy.badges.custodialBridgeTitle}
        </Callout>
      )}

      {/* How it works: a real sequence, so the steps keep their numbers. */}
      <section aria-labelledby="preview-how" className="pt-2 md:pt-4">
        <h2 id="preview-how" className="mb-5 font-display text-[1.6rem] leading-tight text-bone md:text-[1.85rem]">
          {S.howTitle}
        </h2>
        <ol className="grid gap-px overflow-hidden rounded-card border border-seam bg-seam md:grid-cols-3">
          {P.steps.map((step, i) => (
            <li key={step.title} className="flex gap-4 bg-moss p-5 md:flex-col md:gap-6 md:p-6">
              <span className="type-display w-8 shrink-0 text-[2.75rem] text-bone md:w-auto md:text-[3.5rem]" aria-label={S.howStep(i + 1)}>
                {i + 1}
              </span>
              <div className="min-w-0">
                <h3 className="font-display text-[1.25rem] leading-tight text-bone">{step.title}</h3>
                <p className="mt-2 max-w-sm text-[0.95rem] leading-relaxed text-lichen">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* What it does: a ruled list, not a grid of identical cards. */}
      <section aria-labelledby="preview-what" className="py-2 md:py-4">
        <h2 id="preview-what" className="font-display text-[1.6rem] leading-tight text-bone md:text-[1.85rem]">
          {S.whatTitle}
        </h2>
        <ul className="mt-5 grid gap-x-10 sm:grid-cols-2">
          {P.points.map((p) => (
            <li key={p.title} className="border-t border-seam py-5">
              <h3 className="font-semibold text-bone">{p.title}</h3>
              <p className="mt-1.5 max-w-[56ch] text-[0.95rem] leading-relaxed text-lichen">{p.body}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* Trust and the interface preview */}
      <div className="grid gap-5 md:gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Panel id="preview-trust" title={S.trustTitle} lead={S.trustLead}>
          <ul className="flex flex-col divide-y divide-seam">
            {P.risks.map((r, i) => (
              <li key={r.title} className="flex gap-3 py-4 first:pt-0 last:pb-0">
                <IconWarn
                  width={18}
                  height={18}
                  className={cx("mt-0.5 shrink-0", product === "bridge" && i === 0 ? "text-ember" : "text-lamp")}
                  aria-hidden
                />
                <div className="min-w-0">
                  <h3 className="font-semibold text-bone">{r.title}</h3>
                  <p className="mt-1 text-[0.95rem] leading-relaxed text-lichen">{r.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
        <Sketch product={product} />
      </div>

      {/* Defaults and contracts */}
      <div className="grid gap-5 md:gap-6 lg:grid-cols-2">
        <Panel id="preview-params" title={S.paramsTitle} lead={S.paramsNote}>
          <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-seam bg-seam xs:grid-cols-2">
            {P.params.map((p) => (
              <div key={p.label} className="flex flex-col gap-1 bg-moss px-4 py-3.5">
                <dt className="type-label text-lichen">{p.label}</dt>
                <dd className="text-[1.05rem] font-medium text-bone tnum">{p.value}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        <Panel id="preview-contracts" title={S.contractsTitle} lead={S.contractsNote(chain)}>
          <ul className="flex flex-col divide-y divide-seam overflow-hidden rounded-card border border-seam bg-sable">
            {names.map((n) => {
              const ok = Boolean(deployment?.contracts[n]);
              return (
                <li key={n} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2.5">
                  <span className="min-w-0 truncate font-mono text-[0.86rem] text-bone">{n}</span>
                  <Badge tone={ok ? "rise" : "neutral"} dot={ok}>
                    {ok ? S.contractDeployed : S.contractPending}
                  </Badge>
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>

      {/* Docs: a plain list of links */}
      <section aria-labelledby="preview-docs" className="pt-4">
        <h2 id="preview-docs" className="font-display text-[1.6rem] leading-tight text-bone md:text-[1.85rem]">
          {S.docsTitle}
        </h2>
        <ul className="mt-4 flex flex-col border-b border-seam">
          {docs.map((d) => (
            <li key={d.slug} className="border-t border-seam">
              <Link
                href={`/docs/${d.slug}`}
                className="group flex flex-col gap-1 py-4 transition-colors hover:bg-gild hover:text-ink sm:flex-row sm:items-baseline sm:gap-6 sm:px-3"
              >
                <span className="font-semibold text-bone group-hover:text-ink sm:w-64 sm:shrink-0">{d.title}</span>
                <span className="text-[0.95rem] leading-relaxed text-lichen group-hover:text-ink">{d.summary}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Panel({ id, title, lead, children, className }: { id: string; title: string; lead?: string; children: ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id} className={cx("card min-w-0 p-5 md:p-7", className)}>
      <header className="mb-5 md:mb-6">
        <h2 id={id} className="font-display text-[1.6rem] leading-tight text-bone md:text-[1.85rem]">
          {title}
        </h2>
        {lead && <p className="mt-1.5 max-w-xl text-[0.9rem] leading-relaxed text-lichen">{lead}</p>}
      </header>
      {children}
    </section>
  );
}

function StatusCard({ total, deployed, chain }: { total: number; deployed: number; chain: string }) {
  const S = previewCopy.status;
  return (
    <aside aria-label={S.notLive(chain)} className="card p-5 md:p-6" data-testid="preview-status">
      <Badge tone="lamp" dot>
        {S.notLive(chain)}
      </Badge>
      <p className="type-label mt-5 text-bone tnum">{S.deployed(deployed, total)}</p>
      <div className="mt-2.5 flex gap-1" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={cx("h-1.5 flex-1", i < deployed ? "bg-bone" : "bg-bone/10")} />
        ))}
      </div>
      <p className="mt-5 text-[0.9rem] leading-relaxed text-lichen">{S.body(chain)}</p>
    </aside>
  );
}

/** A still picture of the screen to come: labels and empty values only, nothing interactive, nothing invented. */
function Sketch({ product }: { product: Product }) {
  const P = previewCopy.products[product];
  const S = previewCopy;
  return (
    <section aria-labelledby="preview-sketch" className="card flex min-w-0 flex-col overflow-hidden p-5 md:p-7" data-testid="preview-sketch">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3 md:mb-6">
        <h2 id="preview-sketch" className="font-display text-[1.6rem] leading-tight text-bone md:text-[1.85rem]">
          {P.sketch.title}
        </h2>
        <Badge>{S.sketchLabel}</Badge>
      </header>
      <div className="flex flex-col gap-2.5">
        {product === "trade" && (
          <div className="grid grid-cols-2 gap-1 rounded-field border border-seam bg-sable p-1">
            <span className="grid h-10 place-items-center rounded-sm bg-rise/10 text-sm font-semibold text-rise">{previewCopy.long}</span>
            <span className="grid h-10 place-items-center rounded-sm text-sm font-semibold text-lichen">{previewCopy.short}</span>
          </div>
        )}
        {P.sketch.rows.map((row) => (
          <div key={row} className="flex min-h-12 items-center justify-between gap-3 rounded-field border border-seam bg-sable px-4">
            <span className="min-w-0 truncate text-[0.88rem] text-lichen">{row}</span>
            <span className="text-lichen">{S.empty}</span>
          </div>
        ))}
        <span className="mt-2 grid h-12 place-items-center rounded-field bg-peat text-[0.95rem] font-semibold text-lichen">{P.sketch.action}</span>
      </div>
      <p className="mt-4 text-[0.82rem] leading-relaxed text-lichen lg:mt-auto lg:pt-4">{S.sketchNote}</p>
    </section>
  );
}
