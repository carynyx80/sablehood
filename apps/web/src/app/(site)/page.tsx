import Link from "next/link";
import { copy, launchCopy } from "@/config";
import { Section } from "@/components/landing/Section";
import { TrustTable } from "@/components/landing/TrustTable";
import { WalletProviders } from "@/components/providers/WalletProviders";
import { LinkButton } from "@/components/ui/Button";
import { cx } from "@/components/ui/cx";
import { LaunchWorkspace } from "@/features/launch/LaunchWorkspace";
import { contractAddress, getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";

export const metadata = pageMeta("home", "/");

const container = "mx-auto max-w-[1280px] px-4 md:px-8";

export default function Home() {
  const L = copy.landing;
  const H = launchCopy.home;
  const deployment = getDeployment();
  return (
    <>
      {/* The hero is a full-bleed lime slab. Its headline compresses into place once, on load. */}
      <section aria-labelledby="home-title" className="bg-gild text-on-accent">
        <div className={cx(container, "flex min-h-[80svh] flex-col justify-between gap-12 pt-10 pb-8 md:min-h-[min(calc(100svh-72px),60rem)] md:pt-14 md:pb-12")}>
          <h1 id="home-title" className="headline-compress type-display max-w-[12ch] text-[clamp(3.75rem,10vw,10rem)] md:max-w-none">
            {H.title}
          </h1>
          <div className="flex flex-col gap-7 md:flex-row md:items-end md:justify-between">
            <p className="max-w-[34ch] text-[1.25rem] leading-snug font-medium md:text-[1.5rem]">{H.lead}</p>
            <div className="flex flex-wrap gap-3">
              <LinkButton href="/launch" variant="ink" size="lg" data-testid="home-launch-cta">
                {H.primary}
              </LinkButton>
              <LinkButton href="/trade" variant="ink-outline" size="lg">
                {H.secondary}
              </LinkButton>
            </div>
          </div>
        </div>
      </section>

      {/* Products: an index of full-width rows. Hovering a row turns it into a lime slab. */}
      <section id="suite" aria-labelledby="suite-title" className={cx(container, "pt-20 md:pt-28")}>
        <div className="mb-8 grid gap-4 md:mb-12 md:grid-cols-2 md:items-end md:gap-10">
          <h2 id="suite-title" className="font-display text-[2.25rem] leading-[0.95] text-bone md:text-[3.5rem]">
            {H.suiteTitle}
          </h2>
          <p className="max-w-[52ch] text-ash">{H.suiteBody}</p>
        </div>
        <ul className="-mx-4 border-t border-seam md:-mx-6" data-testid="home-suite">
          {H.suite.map((p) => {
            const live = contractAddress(p.contract) !== null;
            return (
              <li key={p.key} className="border-b border-seam">
                <Link
                  href={p.href}
                  data-testid={`suite-${p.key}`}
                  className="group grid gap-x-10 gap-y-2 px-4 py-6 transition-colors duration-150 hover:bg-gild focus-visible:bg-gild md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_11rem] md:items-center md:px-6 md:py-7"
                >
                  <span className="type-display text-[3rem] text-bone group-hover:text-on-accent group-focus-visible:text-on-accent md:text-[4rem]">{p.name}</span>
                  <span className="max-w-[56ch] text-[1.0625rem] leading-relaxed text-ash group-hover:text-on-accent group-focus-visible:text-on-accent">
                    {p.line}
                  </span>
                  <span className="mt-2 flex items-center justify-between gap-4 md:mt-0">
                    <span
                      className={cx(
                        "type-label inline-flex items-center gap-2 group-hover:text-on-accent group-focus-visible:text-on-accent",
                        live ? "text-gild" : "text-ash",
                      )}
                    >
                      <span className={cx("size-2 rounded-full bg-current", !live && "opacity-70")} aria-hidden />
                      {live ? H.live : H.notLive}
                    </span>
                    <span className="font-semibold [font-stretch:87%] text-bone group-hover:text-on-accent group-focus-visible:text-on-accent">{H.open}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section id="launches" aria-labelledby="launches-title" className={cx(container, "scroll-mt-24 pt-20 md:pt-28")}>
        <div className="mb-8 border-t border-seam pt-6 md:mb-12 md:pt-8">
          <h2 id="launches-title" className="font-display text-[2.25rem] leading-[0.95] text-bone md:text-[3.5rem]">
            {H.listTitle}
          </h2>
        </div>
        <WalletProviders>
          <LaunchWorkspace deployment={deployment} />
        </WalletProviders>
      </section>

      <Section id="why-btc" title={H.pairTitle}>
        <div className="grid gap-6 md:grid-cols-2 md:gap-10">
          {H.pairBody.map((p) => (
            <p key={p} className="max-w-[52ch] text-[1.125rem] leading-relaxed text-bone/90">
              {p}
            </p>
          ))}
        </div>
      </Section>

      <Section id="more" title={H.more} className="!pt-0">
        <p className="-mt-2 mb-6 max-w-2xl text-ash">{H.moreBody}</p>
        <ul className="flex flex-wrap gap-x-8 gap-y-3">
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
              <Link
                href={href}
                className="-mx-1 rounded-[3px] px-1 text-[1.125rem] font-semibold text-bone underline decoration-gild decoration-2 underline-offset-[6px] transition-colors hover:bg-gild hover:text-on-accent hover:no-underline"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="trust" title={L.trust.title} className="!pt-0">
        <TrustTable />
        <LinkButton href="/docs/trust" variant="secondary" className="mt-6">
          {L.trust.cta}
        </LinkButton>
      </Section>

      <section aria-labelledby="closing-title" className={container}>
        <div className="border-t border-seam pt-10 md:pt-14">
          <h2 id="closing-title" className="type-display max-w-[14ch] text-[clamp(3rem,7vw,7rem)] text-bone">
            {H.closingTitle}
          </h2>
          <div className="mt-10 flex flex-wrap gap-3">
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
