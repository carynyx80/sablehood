import Link from "next/link";
import type { ReactNode } from "react";
import { DOCS, copy, previewCopy } from "@/config";
import { Badge } from "@/components/ui/Badge";
import { LinkButton } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Figure } from "@/components/ui/Figure";
import { Register, RegisterRow } from "@/components/ui/Panel";
import { StatusDot } from "@/components/ui/StatusLine";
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
      <section aria-labelledby="preview-title" className="grid gap-6 pb-2 md:pb-4 lg:grid-cols-12 lg:items-end lg:gap-10">
        <div className="min-w-0 lg:col-span-8">
          <h1 id="preview-title" className="type-title max-w-3xl text-bone">
            {P.headline}
          </h1>
          <p className="type-body mt-3 max-w-[60ch] text-lichen">{P.lead}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <LinkButton href={`/docs/${P.docs[0]}`}>{S.readDocs}</LinkButton>
            <LinkButton href="/launch" variant="ghost">
              {S.seeLive}
            </LinkButton>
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
      <section aria-labelledby="preview-how" className="max-w-3xl pt-2 md:pt-4">
        <h2 id="preview-how" className="type-h2 mb-4 text-bone">
          {S.howTitle}
        </h2>
        <ol className="divide-y divide-seam border-y border-seam">
          {P.steps.map((step, i) => (
            <li key={step.title} className="grid grid-cols-[2rem_1fr] gap-x-4 py-4">
              <span className="type-figure pt-px text-lichen" aria-label={S.howStep(i + 1)}>
                {i + 1}
              </span>
              <div className="min-w-0">
                <h3 className="font-semibold text-bone">{step.title}</h3>
                <p className="type-small mt-1 text-lichen">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* What it does: a ruled list, not a grid of identical cards. */}
      <section aria-labelledby="preview-what" className="py-2 md:py-4">
        <h2 id="preview-what" className="type-h2 text-bone">
          {S.whatTitle}
        </h2>
        <ul className="mt-5 grid gap-x-10 sm:grid-cols-2">
          {P.points.map((p) => (
            <li key={p.title} className="border-t border-seam py-5">
              <h3 className="font-semibold text-bone">{p.title}</h3>
              <p className="type-small mt-1.5 max-w-[56ch] text-lichen">{p.body}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* Trust and the interface preview */}
      <div className="grid items-start gap-5 md:gap-6 lg:grid-cols-12 [&>*:first-child]:lg:col-span-7 [&>*:last-child]:lg:col-span-5">
        <Panel id="preview-trust" title={S.trustTitle} lead={S.trustLead}>
          <ul className="flex flex-col divide-y divide-seam">
            {P.risks.map((r, i) => (
              <li key={r.title} className="flex gap-3 py-4 first:pt-0 last:pb-0">
                <StatusDot tone={product === "bridge" && i === 0 ? "ember" : "lamp"} className="mt-[0.55em]" />
                <div className="min-w-0">
                  <h3 className="font-semibold text-bone">{r.title}</h3>
                  <p className="type-small mt-1 text-lichen">{r.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
        <Sketch product={product} />
      </div>

      {/* Defaults and contracts */}
      <div className="grid items-start gap-5 md:gap-6 lg:grid-cols-12 [&>*:first-child]:lg:col-span-7 [&>*:last-child]:lg:col-span-5">
        <Panel id="preview-params" title={S.paramsTitle} lead={S.paramsNote}>
          <Register>
            {P.params.map((p) => (
              <RegisterRow key={p.label} label={p.label}>
                <Figure className="text-bone">{p.value}</Figure>
              </RegisterRow>
            ))}
          </Register>
        </Panel>
        <Panel id="preview-contracts" title={S.contractsTitle} lead={S.contractsNote(chain)}>
          <ul className="flex flex-col divide-y divide-seam border-y border-seam">
            {names.map((n) => {
              const ok = Boolean(deployment?.contracts[n]);
              return (
                <li key={n} className="flex min-h-10 items-center justify-between gap-3 py-2">
                  <span className="type-machine min-w-0 truncate text-bone">{n}</span>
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
        <h2 id="preview-docs" className="type-h2 text-bone">
          {S.docsTitle}
        </h2>
        <ul className="mt-4 flex flex-col border-b border-seam">
          {docs.map((d) => (
            <li key={d.slug} className="border-t border-seam">
              <Link
                href={`/docs/${d.slug}`}
                className="group flex flex-col gap-1 py-4 sm:flex-row sm:items-baseline sm:gap-6"
              >
                <span className="font-semibold text-bone sm:w-64 sm:shrink-0">
                  <span className="u-draw">{d.title}</span>
                </span>
                <span className="type-small text-lichen group-hover:text-bone">{d.summary}</span>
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
    <section aria-labelledby={id} className={cx("card min-w-0 p-5 md:p-6", className)}>
      <header className="mb-4">
        <h2 id={id} className="type-h3 text-bone">
          {title}
        </h2>
        {lead && <p className="type-small mt-1 max-w-xl text-lichen">{lead}</p>}
      </header>
      {children}
    </section>
  );
}

function StatusCard({ total, deployed, chain }: { total: number; deployed: number; chain: string }) {
  const S = previewCopy.status;
  return (
    <aside aria-label={S.notLive(chain)} className="card p-5 md:p-6 lg:col-span-4" data-testid="preview-status">
      <Badge tone="lamp" dot>
        {S.notLive(chain)}
      </Badge>
      <p className="type-label mt-5 text-bone tnum">{S.deployed(deployed, total)}</p>
      <div className="mt-2.5 flex gap-1" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={cx("h-1.5 flex-1", i < deployed ? "bg-bone" : "bg-seam")} />
        ))}
      </div>
      <p className="type-small mt-5 text-lichen">{S.body(chain)}</p>
    </aside>
  );
}

/** A still picture of the screen to come: labels and empty values only, nothing interactive, nothing invented. */
function Sketch({ product }: { product: Product }) {
  const P = previewCopy.products[product];
  const S = previewCopy;
  return (
    <section aria-labelledby="preview-sketch" className="card flex min-w-0 flex-col p-5 md:p-6" data-testid="preview-sketch">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="preview-sketch" className="type-h3 text-bone">
          {P.sketch.title}
        </h2>
        <Badge>{S.sketchLabel}</Badge>
      </header>
      <div className="flex flex-col gap-4">
        {product === "trade" && (
          <div className="grid grid-cols-2 gap-1 rounded-control bg-peat p-1">
            <span className="grid h-10 place-items-center rounded-control bg-moss text-sm font-semibold text-rise">{previewCopy.long}</span>
            <span className="grid h-10 place-items-center rounded-control text-sm font-semibold text-lichen">{previewCopy.short}</span>
          </div>
        )}
        <Register>
          {P.sketch.rows.map((row) => (
            <RegisterRow key={row} label={row}>
              <Figure className="text-lichen">{S.empty}</Figure>
            </RegisterRow>
          ))}
        </Register>
        <span className="grid h-11 place-items-center rounded-control bg-peat text-[0.9375rem] font-semibold text-lichen">{P.sketch.action}</span>
      </div>
      <p className="type-small mt-4 text-lichen">{S.sketchNote}</p>
    </section>
  );
}
