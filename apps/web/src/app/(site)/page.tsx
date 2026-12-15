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

      <section className="hero-reveal relative mx-auto grid max-w-[1280px] items-center gap-12 px-4 pt-12 pb-12 md:grid-cols-[1.15fr_1fr] md:gap-8 md:px-8 md:pt-20 md:pb-20">
        <div>
          <p className="eyebrow mb-6 inline-flex items-center gap-2 rounded-full border border-gild/15 bg-pelt/80 py-1.5 pr-3.5 pl-2 shadow-soft backdrop-blur">
            <span className="grid size-5 place-items-center rounded-full bg-gild/10">
              <span className="size-1.5 rounded-full bg-gild" aria-hidden />
            </span>
            {copy.hero.kicker}
          </p>
          <h1 className="font-display text-[2.75rem] leading-[1.02] text-bone xs:text-[3.2rem] md:text-[4.4rem] lg:text-[4.9rem]">
            {copy.hero.title}
          </h1>
          <p className="mt-6 max-w-xl text-[1.1rem] leading-relaxed text-ash">{copy.hero.sub}</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <LinkButton href="/vault" variant="primary" size="lg">
              {copy.hero.primary}
              <span aria-hidden>→</span>
            </LinkButton>
            <LinkButton href="/docs/trust" size="lg">
              {copy.hero.secondary}
            </LinkButton>
          </div>
          <LinkButtonLight href="/scan">{copy.hero.scan}</LinkButtonLight>
        </div>
        <div className="relative mx-auto w-full max-w-[420px] md:max-w-none">
          <HeroArt />
        </div>
      </section>

      <section aria-label={L.how.eyebrow} className="mx-auto max-w-[1280px] px-4 md:px-8">
        <dl className="grid gap-3 rounded-[28px] border border-seam bg-pelt/80 p-3 shadow-soft backdrop-blur sm:grid-cols-3">
          {L.facts.map((f, i) => (
            <div
              key={f.label}
              className={`flex flex-col rounded-[20px] px-5 py-5 md:px-6 ${["bg-lilac/60", "bg-sky/60", "bg-peach/60"][i % 3]}`}
            >
              <dt className="order-2 mt-1 text-sm leading-snug text-ash">{f.label}</dt>
              <dd className="order-1 font-display text-[2.2rem] leading-none text-bone md:text-[2.6rem]">{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <Section id="how" eyebrow={L.how.eyebrow} title={L.how.title}>
        <ol className="grid gap-4 md:grid-cols-3">
          {L.how.steps.map((st, i) => (
            <li key={st.title} className="card relative overflow-hidden p-6 md:p-7">
              <span
                className={`grid size-12 place-items-center rounded-2xl font-display text-[1.4rem] text-gild ${["bg-lilac", "bg-sky", "bg-mint"][i % 3]}`}
                aria-hidden
              >
                {i + 1}
              </span>
              <h3 className="mt-6 text-[1.15rem] font-semibold text-bone">{st.title}</h3>
              <p className="mt-2 leading-relaxed text-ash">{st.body}</p>
            </li>
          ))}
        </ol>
        <LinkButton href="/vault" variant="ghost" className="mt-6 -ml-4">
          {L.how.cta} →
        </LinkButton>
      </Section>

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
          <article className="card p-4 pb-6">
            <CurveArt />
            <h3 className="mt-5 px-2 text-[1.1rem] font-semibold text-bone">{L.locks.curveTitle}</h3>
            <p className="mt-2 px-2 leading-relaxed text-ash">{L.locks.curveBody}</p>
          </article>
          <article className="card p-4 pb-6">
            <HashArt />
            <h3 className="mt-5 px-2 text-[1.1rem] font-semibold text-frost">{L.locks.hashTitle}</h3>
            <p className="mt-2 px-2 leading-relaxed text-ash">{L.locks.hashBody}</p>
          </article>
          <article className="card wash flex flex-col justify-between p-7">
            <div>
              <Badge tone="neutral">{L.locks.label}</Badge>
              <h3 className="mt-5 font-display text-[2.4rem] leading-tight text-gild">{L.locks.bothTitle}</h3>
              <p className="mt-3 leading-relaxed text-ash">{L.locks.bothBody}</p>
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
          <p className="max-w-2xl text-[1.08rem] leading-relaxed text-ash">{L.bridge.body}</p>
          <LinkButton href="/docs/bridge" variant="ghost" className="mt-6 -ml-4">
            {L.bridge.cta} →
          </LinkButton>
        </Section>
      )}

      {gateOpen(3) && (
        <Section id="pool" eyebrow={L.pool.eyebrow} title={L.pool.title}>
          <p className="max-w-2xl text-[1.08rem] leading-relaxed text-ash">{L.pool.body}</p>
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
        <div className="relative overflow-hidden rounded-[32px] border border-seam bg-pelt px-6 py-14 text-center shadow-lift md:px-12 md:py-20">
          <div className="pointer-events-none absolute -top-24 -left-16 size-72 rounded-full bg-lilac blur-3xl" aria-hidden />
          <div className="pointer-events-none absolute -right-10 -bottom-28 size-80 rounded-full bg-peach blur-3xl" aria-hidden />
          <div className="pointer-events-none absolute top-10 right-1/4 size-40 rounded-full bg-sky blur-3xl" aria-hidden />
          <h2 className="relative font-display text-[2.2rem] leading-tight text-bone md:text-[3.3rem]">{L.cta.title}</h2>
          <p className="relative mx-auto mt-4 max-w-xl text-[1.05rem] leading-relaxed text-ash">{L.cta.body}</p>
          <div className="relative mt-9 flex flex-wrap justify-center gap-3">
            <LinkButton href="/proof" variant="primary" size="lg">
              {L.cta.proof}
            </LinkButton>
            <LinkButton href="/scan" size="lg">
              {L.cta.scan}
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

function LinkButtonLight({ href, children }: { href: string; children: string }) {
  return (
    <Link href={href} className="mt-6 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-ash underline decoration-seam-strong underline-offset-4 transition-colors hover:text-gild hover:decoration-gild/40">
      {children} →
    </Link>
  );
}
