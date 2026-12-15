import Link from "next/link";
import { copy, launchCopy } from "@/config";
import { Intro } from "@/components/intro/Intro";
import { HeroArt } from "@/components/landing/HeroArt";
import { Section } from "@/components/landing/Section";
import { TrustTable } from "@/components/landing/TrustTable";
import { WalletProviders } from "@/components/providers/WalletProviders";
import { LinkButton } from "@/components/ui/Button";
import { LaunchWorkspace } from "@/features/launch/LaunchWorkspace";
import { contractAddress, getDeployment } from "@/lib/deployments";
import { Badge } from "@/components/ui/Badge";
import { pageMeta } from "@/lib/metadata";

export const metadata = pageMeta("home", "/");

export default function Home() {
  const L = copy.landing;
  const H = launchCopy.home;
  const deployment = getDeployment();
  return (
    <>
      <Intro />

      <section className="hero-reveal relative mx-auto grid max-w-[1280px] items-center gap-12 px-4 pt-12 pb-10 md:grid-cols-[1.15fr_1fr] md:gap-8 md:px-8 md:pt-20 md:pb-14">
        <div>
          <p className="eyebrow mb-6 inline-flex items-center gap-2 rounded-full border border-gild/15 bg-pelt/80 py-1.5 pr-3.5 pl-2 shadow-soft backdrop-blur">
            <span className="grid size-5 place-items-center rounded-full bg-gild/10">
              <span className="size-1.5 rounded-full bg-gild" aria-hidden />
            </span>
            {H.eyebrow}
          </p>
          <h1 className="font-display text-[2.75rem] leading-[1.02] text-bone xs:text-[3.2rem] md:text-[4.4rem] lg:text-[4.9rem]">{H.title}</h1>
          <p className="mt-6 max-w-xl text-[1.1rem] leading-relaxed text-ash">{H.lead}</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <LinkButton href="/launch" variant="primary" size="lg" data-testid="home-launch-cta">
              {H.primary}
              <span aria-hidden>→</span>
            </LinkButton>
            <LinkButton href="#launches" size="lg">
              {H.secondary}
            </LinkButton>
          </div>
        </div>
        <div className="relative mx-auto w-full max-w-[420px] md:max-w-none">
          <HeroArt />
        </div>
      </section>

      <section aria-label={H.pairTitle} className="mx-auto max-w-[1280px] px-4 md:px-8">
        <dl className="grid gap-3 rounded-[28px] border border-seam bg-pelt/80 p-3 shadow-soft backdrop-blur sm:grid-cols-3">
          {H.facts.map((f, i) => (
            <div key={f.label} className={`flex flex-col rounded-[20px] px-5 py-5 md:px-6 ${["bg-peach/60", "bg-lilac/60", "bg-sky/60"][i % 3]}`}>
              <dt className="order-2 mt-1 text-sm leading-snug text-ash">{f.label}</dt>
              <dd className="order-1 font-display text-[2.2rem] leading-none text-bone md:text-[2.6rem]">{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <Section id="suite" eyebrow={H.suiteEyebrow} title={H.suiteTitle}>
        <p className="mb-8 max-w-2xl text-ash">{H.suiteBody}</p>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="home-suite">
          {H.suite.map((p, i) => {
            const live = contractAddress(p.contract) !== null;
            return (
              <li key={p.key}>
                <Link
                  href={p.href}
                  data-testid={`suite-${p.key}`}
                  className={`card flex h-full flex-col gap-3 p-5 transition-colors hover:border-gild ${["bg-peach/40", "bg-lilac/40", "bg-sky/40", "bg-peach/40", "bg-lilac/40"][i % 5]}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-display text-[1.6rem] leading-none text-bone">{p.name}</span>
                    <Badge tone={live ? "rise" : "neutral"} dot={live}>
                      {live ? H.live : H.notLive}
                    </Badge>
                  </span>
                  <span className="text-sm leading-relaxed text-ash">{p.line}</span>
                  <span className="mt-auto text-sm font-medium text-gild" aria-hidden>
                    →
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Section>

      <section id="launches" aria-label={H.listTitle} className="mx-auto mt-14 max-w-[1280px] scroll-mt-24 px-4 md:px-8">
        <WalletProviders>
          <LaunchWorkspace deployment={deployment} />
        </WalletProviders>
      </section>

      <Section id="why-btc" eyebrow={launchCopy.btc.title} title={H.pairTitle}>
        <div className="max-w-3xl space-y-5 text-[1.05rem] leading-relaxed text-ash">
          {H.pairBody.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      </Section>

      <Section id="more" eyebrow={copy.nav.groups.hold} title={H.more}>
        <p className="mb-6 max-w-2xl text-ash">{H.moreBody}</p>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {(
            [
              ["/vault", H.moreLinks.vault],
              ["/spot", H.moreLinks.spot],
              ["/scan", H.moreLinks.scan],
              ["/proof", H.moreLinks.proof],
              ["/docs", H.moreLinks.docs],
            ] as const
          ).map(([href, label]) => (
            <li key={href}>
              <Link href={href} className="card flex min-h-16 items-center justify-between p-5 font-medium text-bone transition-colors hover:border-gild hover:text-gild">
                {label} <span aria-hidden>→</span>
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
        <div className="relative overflow-hidden rounded-[32px] border border-seam bg-pelt px-6 py-14 text-center shadow-lift md:px-12 md:py-20">
          <div className="pointer-events-none absolute -top-24 -left-16 size-72 rounded-full bg-lilac blur-3xl" aria-hidden />
          <div className="pointer-events-none absolute -right-10 -bottom-28 size-80 rounded-full bg-peach blur-3xl" aria-hidden />
          <div className="pointer-events-none absolute top-10 right-1/4 size-40 rounded-full bg-sky blur-3xl" aria-hidden />
          <h2 className="relative font-display text-[2.2rem] leading-tight text-bone md:text-[3.3rem]">{H.title}</h2>
          <p className="relative mx-auto mt-4 max-w-xl text-[1.05rem] leading-relaxed text-ash">{launchCopy.how.onlyOurs}</p>
          <div className="relative mt-9 flex flex-wrap justify-center gap-3">
            <LinkButton href="/launch" variant="primary" size="lg">
              {H.primary}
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
