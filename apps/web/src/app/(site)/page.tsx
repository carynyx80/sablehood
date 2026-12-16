import Link from "next/link";
import type { ReactNode } from "react";
import { copy, launchCopy } from "@/config";
import { DenominationBand } from "@/components/home/DenominationBand";
import { DeploymentRegister } from "@/components/home/DeploymentRegister";
import { FactSheet } from "@/components/home/FactSheet";
import { GenesisPlate } from "@/components/home/GenesisPlate";
import { KeyTree } from "@/components/home/KeyTree";
import { LaunchGuide } from "@/components/home/LaunchGuide";
import { OnChainLedger } from "@/components/home/OnChainLedger";
import { PoolLedger } from "@/components/home/PoolLedger";
import {
  SAT_DIGITS,
  TREE,
  axisTicks,
  btcUsdListed,
  deploymentRoles,
  exampleLedger,
  explorerHost,
  genesisFields,
  placeValues,
  registerEntries,
} from "@/components/home/model";
import { TrustTable } from "@/components/landing/TrustTable";
import { WalletProviders } from "@/components/providers/WalletProviders";
import { LinkButton } from "@/components/ui/Button";
import { Register, RegisterRow } from "@/components/ui/Panel";
import { StatusLine } from "@/components/ui/StatusLine";
import { cx } from "@/components/ui/cx";
import { LaunchWorkspace } from "@/features/launch/LaunchWorkspace";
import { activeChainConfig } from "@/lib/chains";
import { getDeployment } from "@/lib/deployments";
import { formatDuration, formatInteger } from "@/lib/format";
import { pageMeta } from "@/lib/metadata";

export const metadata = pageMeta("home", "/");

const container = "mx-auto w-full max-w-[1280px] px-5 md:px-8 lg:px-10";

/** A home section: top-aligned, one screen tall on desktop so no neighbour's heading peeks in. */
function HomeSection({
  id,
  title,
  children,
  className,
  pad = "py-20 md:min-h-[calc(100svh-4rem)] md:py-28",
}: {
  id: string;
  title: string;
  children: ReactNode;
  className?: string;
  pad?: string;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cx("scroll-mt-20", pad, className)}>
      <div className={container}>
        <h2 id={`${id}-title`} className="type-display max-w-[17ch] text-bone">
          {title}
        </h2>
        {children}
      </div>
    </section>
  );
}

const textLink = "inline-flex min-h-11 items-center text-[1.0625rem] font-semibold text-bone";

export default function Home() {
  const H = launchCopy.home;
  const L = copy.landing;
  const chainId = activeChainConfig.id;
  const deployment = getDeployment(chainId);
  const file = `deployments/${chainId}.json`;
  const entries = registerEntries(deployment, chainId);
  const ticks = axisTicks(entries);
  const ledger = exampleLedger();
  const listed = btcUsdListed(deployment, chainId);
  const genesis = genesisFields();
  const keys = formatInteger(TREE.leaves);
  const commit = deployment?.commit?.slice(0, 7) ?? "";

  return (
    <>
      {/* The vault leads: the key tree is the first thing on the page. */}
      <HomeSection id="hold" title={H.hold.title} pad="pt-10 pb-16 md:pt-14 md:pb-20">
        <div className="mt-6 grid max-w-[64rem] gap-4 md:grid-cols-2 md:gap-10">
          {H.hold.body(keys, formatDuration(TREE.exitDelaySec)).map((p) => (
            <p key={p} className="type-body text-bone">
              {p}
            </p>
          ))}
        </div>
        <KeyTree />
        <Link href="/vault" className={cx(textLink, "mt-4")}>
          <span className="u-draw">{H.hold.cta}</span>
        </Link>
      </HomeSection>

      {/* S1, app-first (DESIGN.md section 11): the headline, then the Launch widget with its guide and on-chain ledger,
          and the fact sheet beside it. */}
      <section
        aria-labelledby="home-title"
        className={cx(container, "border-t border-seam pt-16 pb-16 md:pt-20 md:pb-20")}
      >
        <h1
          id="home-title"
          className="type-display-xl max-w-[24ch] text-[clamp(2.5rem,5vw,4.5rem)] text-bone"
        >
          {H.title}
        </h1>
        <div className="mt-5 flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-10">
          <p className="max-w-[54ch] text-[1.125rem] leading-snug text-lichen md:text-[1.1875rem]">
            {H.lead}
          </p>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <Link href="/launch" className={textLink}>
              <span className="u-draw">{H.fullPage}</span>
            </Link>
            <LinkButton href="/trade" variant="secondary">
              {H.secondary}
            </LinkButton>
          </div>
        </div>

        <div className="mt-10 grid gap-12 md:mt-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] lg:gap-14">
          <div
            id="launch"
            aria-label={H.widgetLabel}
            role="region"
            className="flex min-w-0 flex-col gap-6"
            data-testid="home-launch-cta"
          >
            <LaunchGuide />
            <WalletProviders>
              <LaunchWorkspace deployment={deployment} variant="widget" />
            </WalletProviders>
            <OnChainLedger />
          </div>
          <FactSheet
            chainId={chainId}
            deployment={deployment}
            roles={deploymentRoles(chainId)}
            file={file}
          />
        </div>
      </section>

      {/* The hinge into the explanation: everything is counted in sats. M1 plays when it enters view. */}
      <DenominationBand digits={SAT_DIGITS} places={placeValues()} />

      <HomeSection id="suite" title={H.suiteTitle}>
        <p className="type-body mt-5 max-w-[60ch] text-lichen">{H.suiteBody}</p>
        <div className="mt-10 md:mt-14">
          <DeploymentRegister
            entries={entries}
            ticks={ticks.at}
            caption={`${H.axisTicks(formatInteger(ticks.step))}. ${H.registerSource(file, commit, explorerHost())}`}
          />
        </div>
      </HomeSection>

      <HomeSection id="trade" title={H.trade.title}>
        <p className="type-body mt-5 max-w-[60ch] text-lichen">{H.trade.body}</p>
        <div className="mt-10 grid gap-12 md:mt-12 lg:grid-cols-[minmax(0,8fr)_minmax(0,3fr)] lg:gap-14">
          <PoolLedger ledger={ledger} inputs={H.trade.inputs(ledger.inputs)} />
          <div className="flex flex-col gap-6">
            <Register className="border-y border-seam">
              <RegisterRow label={H.trade.market}>
                <span className="type-small text-bone">{H.trade.marketValue}</span>
              </RegisterRow>
              <RegisterRow label={H.trade.margin}>
                <span className="type-small text-bone">{H.trade.marginValue}</span>
              </RegisterRow>
              <RegisterRow label={H.trade.status}>
                <StatusLine
                  tone={listed ? "gild" : "lamp"}
                  as="span"
                  className="type-small text-bone"
                >
                  {listed ? H.trade.listed : H.trade.notListed}
                </StatusLine>
              </RegisterRow>
            </Register>
            <div className="flex flex-col items-start">
              <Link href="/pool" className={textLink}>
                <span className="u-draw">{H.trade.provide}</span>
              </Link>
              <Link href="/docs/perps-math" className={textLink}>
                <span className="u-draw">{H.trade.maths}</span>
              </Link>
            </div>
          </div>
        </div>
      </HomeSection>

      <section
        id="verify"
        aria-labelledby="verify-title"
        className="scroll-mt-20 pt-20 pb-20 md:pt-28 md:pb-28"
      >
        <div className={container}>
          <h2 id="verify-title" className="type-display max-w-[17ch] text-bone">
            {H.verify.title}
          </h2>
          <figure className="mt-10 max-w-[52rem]">
            <blockquote
              cite={H.verify.citeUrl}
              className="type-quote text-[1.375rem] leading-[1.4] text-bone md:text-[1.75rem]"
            >
              <p>{`“${H.verify.quote}”`}</p>
            </blockquote>
            <figcaption className="type-small mt-4 text-lichen">
              <a
                href={H.verify.citeUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="underline-offset-2 hover:underline"
              >
                {H.verify.cite}
              </a>
            </figcaption>
          </figure>
        </div>
        <div className="mt-12 md:mt-16">
          <GenesisPlate
            fields={genesis.fields}
            hash={genesis.hash}
            height={formatInteger(genesis.height)}
            time={genesis.time}
          />
        </div>
        <div className={cx(container, "mt-12 md:mt-16")}>
          <h3 className="type-label text-lichen">{H.verify.toolsLabel}</h3>
          <ul className="mt-2 max-w-[56rem] border-b border-seam">
            {H.verify.tools.map((t) => (
              <li
                key={t.href}
                className="grid gap-x-10 gap-y-1 border-t border-seam py-4 md:grid-cols-[14rem_minmax(0,1fr)] md:items-baseline"
              >
                <Link href={t.href} className="type-h3 w-fit text-bone">
                  <span className="u-draw">{t.label}</span>
                </Link>
                <p className="type-small text-lichen md:text-[0.9375rem]">{t.lead}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <HomeSection id="trust" title={L.trust.title} pad="py-20 md:py-28">
        <div className="mt-10 md:mt-12">
          <TrustTable variant="register" />
        </div>
        <Link href="/docs/trust" className={cx(textLink, "mt-4")}>
          <span className="u-draw">{L.trust.cta}</span>
        </Link>
      </HomeSection>

      <section aria-labelledby="closing-title" className={cx(container, "pt-8 pb-4 md:pt-12")}>
        <div className="border-t-2 border-bone pt-10 md:pt-14">
          <h2 id="closing-title" className="type-display max-w-[16ch] text-bone">
            {H.closingTitle}
          </h2>
          <div className="mt-8 flex flex-wrap gap-3">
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
