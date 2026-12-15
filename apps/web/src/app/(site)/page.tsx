import Link from "next/link";
import { copy, launchCopy } from "@/config";
import { Intro } from "@/components/intro/Intro";
import { HeroArt } from "@/components/landing/HeroArt";
import { Section } from "@/components/landing/Section";
import { TrustTable } from "@/components/landing/TrustTable";
import { WalletProviders } from "@/components/providers/WalletProviders";
import { LinkButton } from "@/components/ui/Button";
import { cx } from "@/components/ui/cx";
import { LaunchWorkspace } from "@/features/launch/LaunchWorkspace";
import { contractAddress, getDeployment } from "@/lib/deployments";
import { Badge } from "@/components/ui/Badge";
import { pageMeta } from "@/lib/metadata";

export const metadata = pageMeta("home", "/");

/** Lights up every "BTC" in a headline. */
function LitBtc({ text }: { text: string }) {
  return (
    <>
      {text.split(/(BTC)/).map((part, i) =>
        part === "BTC" ? (
          <span key={i} className="text-glow">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

// Bento placement for the five parts: launch is the feature, hold beside it, bridge and trade under hold,
// the pool as a wide strip.
const suiteLayout = ["lg:col-span-2 lg:row-span-2", "lg:col-span-2", "", "", "md:col-span-2 lg:col-span-4"];

export default function Home() {
  const L = copy.landing;
  const H = launchCopy.home;
  const deployment = getDeployment();
  return (
    <>
      <Intro />

      <section className="hero-reveal relative mx-auto grid max-w-[1280px] items-center gap-14 px-4 pt-12 pb-12 md:grid-cols-[1.1fr_1fr] md:gap-10 md:px-8 md:pt-20 md:pb-16">
        <div>
          <p className="eyebrow mb-7 inline-flex items-center gap-2.5 rounded-full border border-seam bg-pelt/80 py-1.5 pr-3.5 pl-2.5 backdrop-blur">
            <span className="relative grid size-2 place-items-center" aria-hidden>
              <span className="absolute size-2 animate-ping rounded-full bg-gild/60" />
              <span className="size-2 rounded-full bg-gild" />
            </span>
            <span className="text-bone/80">{H.eyebrow}</span>
          </p>
          <h1 className="font-display text-[3rem] leading-[0.94] text-bone xs:text-[3.5rem] md:text-[4.6rem] lg:text-[5.6rem]">
            <LitBtc text={H.title} />
          </h1>
          <p className="mt-7 max-w-xl text-[1.08rem] leading-relaxed text-ash">{H.lead}</p>
          <div className="mt-10 flex flex-wrap gap-3">
            <LinkButton href="/launch" variant="primary" size="lg" data-testid="home-launch-cta">
              {H.primary}
              <span aria-hidden>→</span>
            </LinkButton>
            <LinkButton href="#launches" size="lg">
              {H.secondary}
            </LinkButton>
          </div>
        </div>
        <div className="relative mx-auto w-full max-w-[460px] md:max-w-none">
          <HeroArt />
        </div>
      </section>

      <section aria-label={H.factsLabel} className="mx-auto max-w-[1280px] px-4 md:px-8">
        <dl className="grid overflow-hidden rounded-[20px] border border-seam bg-pelt/70 backdrop-blur sm:grid-cols-3 sm:divide-x sm:divide-seam max-sm:divide-y max-sm:divide-seam">
          {H.facts.map((f, i) => (
            <div key={f.label} className="relative flex flex-col px-6 py-7 md:px-8 md:py-9">
              <span className="absolute top-4 right-5 font-mono text-[0.66rem] tracking-[0.14em] text-ash/70" aria-hidden>
                {String(i + 1).padStart(2, "0")}
              </span>
              <dt className="order-2 mt-3 max-w-[18rem] text-sm leading-snug text-ash">{f.label}</dt>
              <dd className={cx("order-1 font-display text-[2.6rem] leading-none md:text-[3.2rem]", i === 0 ? "text-glow" : "text-bone")}>{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <Section id="suite" eyebrow={H.suiteEyebrow} title={H.suiteTitle}>
        <p className="-mt-4 mb-10 max-w-2xl text-[1.05rem] text-ash md:-mt-6">{H.suiteBody}</p>
        <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-4" data-testid="home-suite">
          {H.suite.map((p, i) => {
            const live = contractAddress(p.contract) !== null;
            const feature = i === 0;
            return (
              <li key={p.key} className={suiteLayout[i]}>
                <Link
                  href={live ? p.href : p.docsHref}
                  data-testid={`suite-${p.key}`}
                  className={cx(
                    "card group relative flex h-full flex-col gap-4 overflow-hidden p-6",
                    feature ? "min-h-[22rem] md:p-8" : "min-h-[12.5rem]",
                    live && "border-gild/25",
                  )}
                >
                  {live && <span className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-gild to-transparent" aria-hidden />}
                  {feature && <SuiteCurve />}
                  <span className="relative flex items-center justify-between gap-2">
                    <span className="font-mono text-[0.7rem] tracking-[0.14em] text-ash">{String(i + 1).padStart(2, "0")}</span>
                    <Badge tone={live ? "gild" : "neutral"} dot={live}>
                      {live ? H.live : H.notLive}
                    </Badge>
                  </span>
                  <span className={cx("relative font-display leading-none text-bone", feature ? "mt-auto text-[3.4rem] md:text-[4.4rem]" : "mt-2 text-[2rem]")}>
                    {p.name}
                  </span>
                  <span className={cx("relative leading-relaxed text-ash", feature ? "max-w-md text-[1.02rem]" : "text-sm")}>{p.line}</span>
                  <span
                    className={cx(
                      "relative inline-grid size-9 place-items-center self-start rounded-full border text-sm transition-colors",
                      live ? "border-gild/40 text-gild group-hover:bg-gild group-hover:text-on-accent" : "border-seam text-ash group-hover:border-gild/40 group-hover:text-gild",
                      feature ? "mt-4" : "mt-auto",
                    )}
                    aria-hidden
                  >
                    →
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Section>

      <section id="launches" aria-label={H.listTitle} className="mx-auto max-w-[1280px] scroll-mt-24 px-4 md:px-8">
        <WalletProviders>
          <LaunchWorkspace deployment={deployment} />
        </WalletProviders>
      </section>

      <Section id="why-btc" eyebrow={launchCopy.btc.title} title={H.pairTitle}>
        <div className="grid gap-5 md:grid-cols-2">
          {H.pairBody.map((p, i) => (
            <div key={p} className="card relative p-6 md:p-8">
              <span className="font-mono text-[0.7rem] tracking-[0.14em] text-gild">{String(i + 1).padStart(2, "0")}</span>
              <p className="mt-4 text-[1.08rem] leading-relaxed text-bone/85">{p}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section id="more" eyebrow={copy.nav.groups.hold} title={H.more}>
        <p className="-mt-4 mb-8 max-w-2xl text-ash md:-mt-6">{H.moreBody}</p>
        <ul className="grid overflow-hidden rounded-[18px] border border-seam bg-pelt sm:grid-cols-2 lg:grid-cols-5">
          {(
            [
              ["/vault", H.moreLinks.vault],
              ["/spot", H.moreLinks.spot],
              ["/scan", H.moreLinks.scan],
              ["/proof", H.moreLinks.proof],
              ["/docs", H.moreLinks.docs],
            ] as const
          ).map(([href, label]) => (
            <li key={href} className="border-seam max-lg:border-b lg:border-r lg:last:border-r-0">
              <Link
                href={href}
                className="group flex min-h-20 items-center justify-between gap-3 px-6 py-5 font-medium text-bone transition-colors hover:bg-gild/[0.06] hover:text-gild"
              >
                {label}
                <span aria-hidden className="text-ash transition-[color,transform] group-hover:translate-x-0.5 group-hover:text-gild">
                  →
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="trust" eyebrow={L.trust.eyebrow} title={L.trust.title}>
        <TrustTable />
        <LinkButton href="/docs/trust" variant="ghost" className="mt-6 -ml-4">
          {L.trust.cta} →
        </LinkButton>
      </Section>

      <section className="mx-auto max-w-[1280px] px-4 md:px-8">
        <div className="ticks relative overflow-hidden rounded-[28px] border border-gild/20 bg-pelt px-6 py-16 text-center md:px-12 md:py-24">
          <div
            className="pointer-events-none absolute inset-0 opacity-60"
            style={{
              backgroundImage:
                "linear-gradient(to right, var(--color-seam) 1px, transparent 1px), linear-gradient(to bottom, var(--color-seam) 1px, transparent 1px)",
              backgroundSize: "48px 48px",
              maskImage: "radial-gradient(ellipse at 50% 100%, var(--color-sable), transparent 70%)",
            }}
            aria-hidden
          />
          <div className="pointer-events-none absolute -bottom-40 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-gild/20 blur-[100px]" aria-hidden />
          <h2 className="relative mx-auto max-w-3xl font-display text-[2.6rem] leading-[0.98] text-bone md:text-[4.4rem]">
            <LitBtc text={H.title} />
          </h2>
          <p className="relative mx-auto mt-6 max-w-xl text-[1.05rem] leading-relaxed text-ash">{launchCopy.how.onlyOurs}</p>
          <div className="relative mt-10 flex flex-wrap justify-center gap-3">
            <LinkButton href="/launch" variant="primary" size="lg">
              {H.primary}
              <span aria-hidden>→</span>
            </LinkButton>
            <LinkButton href="/docs" size="lg">
              {L.cta.docs}
            </LinkButton>
          </div>
        </div>
      </section>
    </>
  );
}

/** Decorative curve for the launch card: a shape, no axes or values. */
function SuiteCurve() {
  return (
    <svg viewBox="0 0 400 220" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 top-16 h-[36%] w-full opacity-90" aria-hidden>
      <defs>
        <linearGradient id="suite-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-gild)" stopOpacity=".18" />
          <stop offset="1" stopColor="var(--color-gild)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M0 210 C 140 205, 230 170, 290 110 S 370 20, 400 8 L400 220 L0 220Z" fill="url(#suite-area)" />
      <path d="M0 210 C 140 205, 230 170, 290 110 S 370 20, 400 8" fill="none" stroke="var(--color-gild)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
