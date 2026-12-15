import Link from "next/link";
import type { ReactNode } from "react";
import { DOCS, copy, previewCopy } from "@/config";
import { IconBridge, IconPool, IconTrade, IconWarn } from "@/components/icons";
import { Badge } from "@/components/ui/Badge";
import { LinkButton } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { cx } from "@/components/ui/cx";
import { activeChainConfig } from "@/lib/chains";
import { getDeployment } from "@/lib/deployments";
import { PRODUCTS, type Product } from "@/lib/products";
import { StepGlyph } from "./glyphs";

const productIcon = { bridge: IconBridge, trade: IconTrade, pool: IconPool } as const;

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
  const Icon = productIcon[product];

  return (
    <div data-testid={`preview-${product}`} className="flex flex-col gap-5 md:gap-6">
      {/* Hero */}
      <section aria-labelledby="preview-title" className="grid gap-5 pb-4 md:pb-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-end lg:gap-10">
        <div className="min-w-0">
          <p className="eyebrow mb-5 inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="inline-flex items-center gap-2 text-bone">
              <Icon width={16} height={16} className="text-gild" />
              {P.name}
            </span>
            <span className="text-ash/60" aria-hidden>
              /
            </span>
            <span>{S.eyebrow(chain)}</span>
          </p>
          <h1 id="preview-title" className="max-w-3xl font-display text-[2.5rem] leading-[0.98] text-bone xs:text-[2.8rem] md:text-[3.9rem]">
            {P.headline}
          </h1>
          <p className="mt-5 max-w-2xl text-[1.05rem] leading-relaxed text-ash">{P.lead}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <LinkButton href={`/docs/${P.docs[0]}`} variant="primary">
              {S.readDocs}
              <span aria-hidden>→</span>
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

      {/* How it works */}
      <Panel id="preview-how" title={S.howTitle} className="overflow-hidden">
        <ol className="relative grid gap-6 md:grid-cols-3 md:gap-6">
          {P.steps.map((step, i) => (
            <li key={step.title} className="relative flex gap-4 md:flex-col md:gap-5">
              {i < P.steps.length - 1 && (
                <>
                  <span className="flow-link flow-link-h absolute top-7 right-[-1.1rem] left-[4.6rem] hidden md:block" aria-hidden />
                  <span className="flow-link flow-link-v absolute top-[4.25rem] bottom-[-1.25rem] left-7 md:hidden" aria-hidden />
                </>
              )}
              <span
                className={cx(
                  "relative grid size-14 shrink-0 place-items-center rounded-2xl border bg-sable",
                  i === P.steps.length - 1 ? "border-gild/40 text-gild shadow-glow" : "border-seam-strong text-bone",
                )}
                aria-hidden
              >
                <StepGlyph product={product} step={i} />
              </span>
              <div className="min-w-0 pt-1 md:pt-0">
                <p className="font-mono text-[0.68rem] tracking-[0.16em] text-gild uppercase">{S.howStep(i + 1)}</p>
                <h3 className="mt-1.5 text-[1.12rem] font-semibold tracking-[-0.01em] text-bone">{step.title}</h3>
                <p className="mt-1.5 max-w-sm text-[0.94rem] leading-relaxed text-ash">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </Panel>

      {/* What it does */}
      <section aria-labelledby="preview-what">
        <h2 id="preview-what" className="sr-only">
          {S.whatTitle}
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {P.points.map((p, i) => (
            <li key={p.title} className="card flex flex-col gap-3 p-5 md:p-6">
              <span className="font-mono text-[0.68rem] tracking-[0.16em] text-ash">{String(i + 1).padStart(2, "0")}</span>
              <h3 className="text-[1.08rem] font-semibold tracking-[-0.01em] text-bone">{p.title}</h3>
              <p className="text-[0.94rem] leading-relaxed text-ash">{p.body}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* Trust and the interface preview */}
      <div className="grid gap-5 md:gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Panel id="preview-trust" title={S.trustTitle} lead={S.trustLead}>
          <ul className="flex flex-col divide-y divide-seam">
            {P.risks.map((r, i) => (
              <li key={r.title} className="flex gap-3.5 py-4 first:pt-0 last:pb-0">
                <span
                  className={cx(
                    "mt-0.5 grid size-8 shrink-0 place-items-center rounded-[10px]",
                    product === "bridge" && i === 0 ? "bg-ember/10 text-ember" : "bg-lamp/10 text-lamp",
                  )}
                  aria-hidden
                >
                  <IconWarn width={16} height={16} />
                </span>
                <div className="min-w-0">
                  <h3 className="font-semibold text-bone">{r.title}</h3>
                  <p className="mt-1 text-[0.94rem] leading-relaxed text-ash">{r.body}</p>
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
          <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-[14px] border border-seam bg-seam xs:grid-cols-2">
            {P.params.map((p) => (
              <div key={p.label} className="flex flex-col gap-1 bg-pelt px-4 py-3.5">
                <dt className="text-[0.8rem] text-ash">{p.label}</dt>
                <dd className="font-mono text-[0.98rem] text-bone">{p.value}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        <Panel id="preview-contracts" title={S.contractsTitle} lead={S.contractsNote(chain)}>
          <ul className="flex flex-col divide-y divide-seam overflow-hidden rounded-[14px] border border-seam bg-sable/60">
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

      {/* Docs */}
      <section aria-labelledby="preview-docs" className="pt-2">
        <h2 id="preview-docs" className="mb-4 font-mono text-[0.7rem] tracking-[0.16em] text-ash uppercase">
          {S.docsTitle}
        </h2>
        <ul className={cx("grid gap-3 sm:grid-cols-2", docs.length === 4 ? "xl:grid-cols-4" : "lg:grid-cols-3")}>
          {docs.map((d) => (
            <li key={d.slug}>
              <Link href={`/docs/${d.slug}`} className="card group flex h-full flex-col gap-2 p-5">
                <span className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-bone transition-colors group-hover:text-gild">{d.title}</span>
                  <span className="text-ash transition-colors group-hover:text-gild" aria-hidden>
                    →
                  </span>
                </span>
                <span className="text-sm leading-relaxed text-ash">{d.summary}</span>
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
        {lead && <p className="mt-1.5 max-w-xl text-[0.9rem] leading-relaxed text-ash">{lead}</p>}
      </header>
      {children}
    </section>
  );
}

function StatusCard({ total, deployed, chain }: { total: number; deployed: number; chain: string }) {
  const S = previewCopy.status;
  return (
    <aside aria-label={S.notLive(chain)} className="card wash relative p-5 md:p-6" data-testid="preview-status">
      <Badge tone="lamp" dot>
        {S.notLive(chain)}
      </Badge>
      <p className="mt-5 font-mono text-[0.78rem] tracking-[0.08em] text-bone">{S.deployed(deployed, total)}</p>
      <div className="mt-2.5 flex gap-1" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={cx("h-1.5 flex-1 rounded-full", i < deployed ? "bg-gild shadow-[0_0_8px_var(--color-gild)]" : "bg-bone/10")} />
        ))}
      </div>
      <p className="mt-5 text-[0.9rem] leading-relaxed text-ash">{S.body(chain)}</p>
    </aside>
  );
}

/** A still picture of the screen to come: labels and empty values only, nothing interactive, nothing invented. */
function Sketch({ product }: { product: Product }) {
  const P = previewCopy.products[product];
  const S = previewCopy;
  return (
    <section aria-labelledby="preview-sketch" className="card relative flex min-w-0 flex-col overflow-hidden p-5 md:p-7" data-testid="preview-sketch">
      <div className="pointer-events-none absolute inset-0 scanlines opacity-60" aria-hidden />
      <header className="relative mb-5 flex flex-wrap items-center justify-between gap-3 md:mb-6">
        <h2 id="preview-sketch" className="font-display text-[1.6rem] leading-tight text-bone md:text-[1.85rem]">
          {P.sketch.title}
        </h2>
        <Badge>{S.sketchLabel}</Badge>
      </header>
      <div className="relative flex flex-col gap-2.5">
        {product === "trade" && (
          <div className="grid grid-cols-2 gap-1 rounded-[14px] border border-seam bg-sable p-1">
            <span className="grid h-10 place-items-center rounded-[10px] bg-rise/10 text-sm font-semibold text-rise">{previewCopy.long}</span>
            <span className="grid h-10 place-items-center rounded-[10px] text-sm font-semibold text-ash">{previewCopy.short}</span>
          </div>
        )}
        {P.sketch.rows.map((row) => (
          <div key={row} className="flex min-h-12 items-center justify-between gap-3 rounded-[12px] border border-seam bg-sable px-4">
            <span className="min-w-0 truncate text-[0.88rem] text-ash">{row}</span>
            <span className="font-mono text-bone/70">{S.empty}</span>
          </div>
        ))}
        <span className="mt-2 grid h-12 place-items-center rounded-full bg-bone/[0.06] text-[0.95rem] font-semibold text-ash">{P.sketch.action}</span>
      </div>
      <p className="relative mt-4 text-[0.82rem] leading-relaxed text-ash lg:mt-auto lg:pt-4">{S.sketchNote}</p>
    </section>
  );
}
