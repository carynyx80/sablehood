import Link from "next/link";
import { copy } from "@/config";
import { Intro } from "@/components/intro/Intro";
import { BurnKeyToy } from "@/components/landing/BurnKeyToy";
import { HeroArt } from "@/components/landing/HeroArt";
import { CurveArt, HashArt } from "@/components/landing/LocksArt";
import { Section } from "@/components/landing/Section";
import { TrustTable } from "@/components/landing/TrustTable";
import { SatsBoard } from "@/components/spot/SatsBoard";
import { Badge } from "@/components/ui/Badge";
import { LinkButton } from "@/components/ui/Button";
import { pageMeta } from "@/lib/metadata";
import { gateOpen } from "@/lib/stage";

export const metadata = pageMeta("home", "/");

export default function Home() {
  const L = copy.landing;
  return (
    <>
      <Intro />

      <section className="hero-reveal relative mx-auto grid max-w-[1280px] items-center gap-10 px-4 pt-14 pb-10 md:grid-cols-[1.2fr_1fr] md:px-8 md:pt-24 md:pb-20">
        <div>
          <p className="eyebrow mb-5">{copy.hero.kicker}</p>
          <h1 className="font-display text-[2.9rem] leading-[1.02] text-bone xs:text-[3.3rem] md:text-[4.6rem]">{copy.hero.title}</h1>
          <p className="mt-6 max-w-xl text-[1.08rem] leading-relaxed text-ash">{copy.hero.sub}</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <LinkButton href="/vault" variant="primary" size="lg">
              {copy.hero.primary}
            </LinkButton>
            <LinkButton href="/docs/trust" size="lg">
              {copy.hero.secondary}
            </LinkButton>
          </div>
          <LinkButtonLight href="/scan">{copy.hero.scan}</LinkButtonLight>
        </div>
        <div className="relative mx-auto w-full max-w-sm md:max-w-none">
          <HeroArt className="h-auto w-full" />
        </div>
      </section>

      <Section id="hold" eyebrow={L.hold.eyebrow} title={L.hold.title}>
        <div className="grid gap-10 md:grid-cols-2 md:gap-14">
          <div className="space-y-5 text-[1.05rem] leading-relaxed text-ash">
            {L.hold.body.map((p) => (
              <p key={p}>{p}</p>
            ))}
            <LinkButton href="/docs/vault" variant="ghost" className="-ml-4">
              {L.hold.cta} →
            </LinkButton>
          </div>
          <BurnKeyToy />
        </div>
      </Section>

      <Section id="locks" eyebrow={L.locks.eyebrow} title={L.locks.title}>
        <div className="grid gap-4 md:grid-cols-3">
          <article className="card p-6">
            <CurveArt />
            <h3 className="mt-4 text-lg font-medium text-bone">{L.locks.curveTitle}</h3>
            <p className="mt-2 text-ash">{L.locks.curveBody}</p>
          </article>
          <article className="card p-6">
            <HashArt />
            <h3 className="mt-4 text-lg font-medium text-frost">{L.locks.hashTitle}</h3>
            <p className="mt-2 text-ash">{L.locks.hashBody}</p>
          </article>
          <article className="card flex flex-col justify-between p-6">
            <div>
              <Badge tone="neutral">{L.locks.label}</Badge>
              <h3 className="mt-4 font-display text-3xl text-gild">{L.locks.bothTitle}</h3>
              <p className="mt-2 text-ash">{L.locks.bothBody}</p>
            </div>
            <LinkButton href="/docs/signature" variant="ghost" className="mt-6 -ml-4 self-start">
              {L.locks.cta} →
            </LinkButton>
          </article>
        </div>
      </Section>

      <Section id="board" eyebrow={L.board.eyebrow} title={L.board.title}>
        <p className="mb-6 max-w-2xl text-ash">{L.board.body}</p>
        <SatsBoard />
        <LinkButton href="/spot" variant="ghost" className="mt-6 -ml-4">
          {L.board.cta} →
        </LinkButton>
      </Section>

      {gateOpen(2) && (
        <Section id="bridge" eyebrow={L.bridge.eyebrow} title={L.bridge.title}>
          <p className="max-w-2xl text-[1.05rem] text-ash">{L.bridge.body}</p>
          <LinkButton href="/docs/bridge" variant="ghost" className="mt-6 -ml-4">
            {L.bridge.cta} →
          </LinkButton>
        </Section>
      )}

      {gateOpen(3) && (
        <Section id="pool" eyebrow={L.pool.eyebrow} title={L.pool.title}>
          <p className="max-w-2xl text-[1.05rem] text-ash">{L.pool.body}</p>
          <LinkButton href="/docs/perps-math" variant="ghost" className="mt-6 -ml-4">
            {L.pool.cta} →
          </LinkButton>
        </Section>
      )}

      <Section id="trust" eyebrow={L.trust.eyebrow} title={L.trust.title}>
        <TrustTable />
        <LinkButton href="/docs/trust" variant="ghost" className="mt-6 -ml-4">
          {L.trust.cta} →
        </LinkButton>
      </Section>

      <section className="mx-auto max-w-[1280px] px-4 md:px-8">
        <div className="card relative overflow-hidden px-6 py-12 text-center md:px-12 md:py-16">
          <span className="seam-line absolute top-0 left-1/2 h-8 w-px opacity-60 md:h-10" aria-hidden />
          <span className="seam-line absolute bottom-0 left-1/2 h-8 w-px opacity-60 md:h-10" aria-hidden />
          <h2 className="relative font-display text-[2.2rem] text-bone md:text-[3rem]">{L.cta.title}</h2>
          <p className="relative mx-auto mt-3 max-w-xl text-ash">{L.cta.body}</p>
          <div className="relative mt-8 flex flex-wrap justify-center gap-3">
            <LinkButton href="/proof" variant="primary">
              {L.cta.proof}
            </LinkButton>
            <LinkButton href="/scan">{L.cta.scan}</LinkButton>
            <LinkButton href="/docs">{L.cta.docs}</LinkButton>
          </div>
        </div>
      </section>
    </>
  );
}

function LinkButtonLight({ href, children }: { href: string; children: string }) {
  return (
    <Link href={href} className="mt-6 inline-flex min-h-11 items-center gap-2 text-sm text-ash underline decoration-[#ffffff30] underline-offset-4 hover:text-bone">
      {children} →
    </Link>
  );
}
