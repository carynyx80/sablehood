"use client";

import { useRef } from "react";
import { launchCopy } from "@/config";
import { DURATION, EASE, firstThisSession, gsap, useMotion } from "@/lib/motion/gsap";
import { cx } from "../ui/cx";
import { M1_KEY, m1Pending, pointCells } from "./heroMotion";
import type { PlaceValue } from "./model";

const D = launchCopy.home.denom;

/** Commas follow these digits of "100000000" (en-US grouping, the readout's final state). */
const GROUP_AFTER = [3, 6] as const;

/**
 * S1's lime band: the readout "100,000,000 sats" and the denomination ruler, nine place values from 1 BTC to 1 sat.
 * Server-rendered in its final state. M1 (DESIGN.md sections 7 and 11) plays once per session, when the band first
 * enters view: the ruler draws, its ticks
 * stamp in, and the readout starts as "1.00 000 000 BTC" with the decimal point stepping right one digit cell at a
 * time until the count is whole sats; then the 1 sat cell inverts. Reduced motion: the readout cross-fades from
 * "1 BTC" to the sats count, nothing else moves.
 */
export function DenominationBand({ digits, places }: { digits: string; places: PlaceValue[] }) {
  const root = useRef<HTMLDivElement>(null);
  // Decided once per mount, so a remount by React's development double effects does not use up the session.
  const play = useRef<boolean | null>(null);

  useMotion(
    ({ reduceMotion, isDesktop }) => {
      if (play.current === null) play.current = m1Pending();
      if (!play.current || !root.current) return;
      const q = gsap.utils.selector(root);
      const trigger = { trigger: root.current, start: "top 75%", once: true };
      // The play is recorded when it starts, so a visitor who never scrolls this far still gets it later.
      const onStart = () => {
        firstThisSession(M1_KEY);
      };
      const onComplete = () => {
        play.current = false;
      };

      if (reduceMotion) {
        // Opacity only: the readout cross-fades from "1 BTC" to the sats count.
        gsap.set(q(".m1-readout"), { autoAlpha: 0 });
        gsap.set(q(".m1-alt"), { autoAlpha: 1 });
        gsap
          .timeline({ scrollTrigger: trigger, onStart, onComplete })
          .to(q(".m1-alt"), { autoAlpha: 0, duration: 0.2, ease: "none" }, 0.2)
          .to(q(".m1-readout"), { autoAlpha: 1, duration: 0.2, ease: "none" }, 0.2);
        return;
      }

      const cells = pointCells(digits.length, GROUP_AFTER);
      const base = q(".m1-base");
      const ticks = q(".m1-tick");
      const point = q(".m1-point");
      // Starting state, set while the band is still below the fold.
      gsap.set(point, { "--pt": cells[0], autoAlpha: 1 });
      gsap.set(q(".m1-comma"), { autoAlpha: 0 });
      gsap.set(q(".m1-unit-sats"), { autoAlpha: 0 });
      gsap.set(q(".m1-unit-btc"), { autoAlpha: 1 });
      gsap.set(base, isDesktop ? { scaleX: 0 } : { scaleY: 0 });
      gsap.set(ticks, isDesktop ? { scaleY: 0 } : { scaleX: 0 });
      gsap.set(q(".m1-sat-bg"), { autoAlpha: 0, scale: 1.06 });
      gsap.set(q(".m1-sat-text"), { color: "var(--ink)" });

      const tl = gsap.timeline({ scrollTrigger: trigger, onStart, onComplete });
      // 0.00 to 0.45 s: the baseline draws; the nine ticks stamp in as a list (down the ladder on phones).
      tl.to(base, { ...(isDesktop ? { scaleX: 1 } : { scaleY: 1 }), duration: 0.45, ease: EASE.draw }, 0);
      tl.to(ticks, { ...(isDesktop ? { scaleY: 1 } : { scaleX: 1 }), duration: 0.2, ease: EASE.stamp, stagger: 0.035 }, 0.05);
      // 0.30 to 1.10 s: the decimal point steps right, one digit cell every 0.1 s (eight steps).
      for (let k = 1; k < cells.length; k++) tl.set(point, { "--pt": cells[k] }, 0.3 + k * 0.1);
      // 1.10 to 1.40 s: the count is whole sats. The point leaves, the grouping commas and the unit arrive, and the
      // 1 sat cell at the far end of the ruler inverts.
      tl.to(point, { autoAlpha: 0, duration: DURATION.feedback, ease: "none" }, 1.15);
      tl.to(q(".m1-comma"), { autoAlpha: 1, duration: 0.15, ease: EASE.stamp }, 1.15);
      tl.set(q(".m1-unit-btc"), { autoAlpha: 0 }, 1.15);
      tl.set(q(".m1-unit-sats"), { autoAlpha: 1 }, 1.15);
      tl.set(q(".m1-sat-text"), { color: "var(--gild)" }, 1.15);
      tl.to(q(".m1-sat-bg"), { autoAlpha: 1, scale: 1, duration: 0.3, ease: EASE.stamp }, 1.15);
    },
    { scope: root },
  );

  const last = places.length - 1;
  return (
    <div ref={root} className="ground-gild" data-testid="home-denomination">
      <div className="mx-auto w-full max-w-[1280px] px-5 pt-8 pb-7 md:px-8 md:pt-10 md:pb-8 lg:px-10">
        <div className="relative">
          <p className="sr-only">{D.readoutLabel(places[0]!.sats)}</p>
          <p aria-hidden className="m1-readout type-denom relative inline-flex whitespace-nowrap text-ink max-md:text-[calc((100vw-2.5rem)/11.6)]">
            {digits.split("").map((d, i) => (
              <span key={i} className="contents">
                <span>{d}</span>
                {GROUP_AFTER.includes((i + 1) as 3 | 6) && <span className="m1-comma">,</span>}
              </span>
            ))}
            {/* The decimal point: one cell wide, placed by --pt in cells (pitch is 1ch plus the face's tracking). */}
            <span className="m1-point pointer-events-none absolute top-0 left-[calc(var(--pt,10.5)*(1ch-0.02em))] w-[1ch] text-center opacity-0">
              .
            </span>
            <span className="relative ml-[0.4ch]">
              <span className="m1-unit-sats">{D.sats}</span>
              <span className="m1-unit-btc absolute top-0 left-0 opacity-0">{D.btc}</span>
            </span>
          </p>
          <p aria-hidden className="m1-alt type-denom pointer-events-none absolute top-0 left-0 whitespace-nowrap text-ink opacity-0 max-md:text-[calc((100vw-2.5rem)/11.6)]">
            {`1 ${D.btc}`}
          </p>
        </div>

        <figure className="mt-6 md:mt-9">
          <ol aria-label={D.rulerLabel} className="relative md:h-[8.5rem]">
            {/* Baseline: vertical down the ladder on phones, horizontal under the ticks from 768 px. */}
            <span
              aria-hidden
              className="m1-base absolute top-0 bottom-0 left-0 w-[2px] origin-top bg-ink md:top-[5.5rem] md:right-0 md:bottom-auto md:h-[2px] md:w-auto md:origin-left"
            />
            {places.map((p, i) => {
              const end = i === last;
              return (
                <li
                  key={p.sats}
                  style={{ "--i": i, "--h": `${4 - (i * 3) / last}rem`, "--w": `${2.5 - (i * 2) / last}rem` } as React.CSSProperties}
                  className={cx(
                    "grid h-9 grid-cols-[3rem_minmax(0,1fr)_auto] items-center md:absolute md:inset-y-0 md:block md:h-auto md:w-0",
                    "md:left-[calc(var(--i)*100%/8)]",
                  )}
                >
                  <span
                    aria-hidden
                    className="m1-tick h-[2px] w-[var(--w)] origin-left bg-ink md:absolute md:top-[calc(5.5rem-var(--h))] md:left-0 md:h-[var(--h)] md:w-[2px] md:origin-bottom"
                  />
                  <span
                    className={cx(
                      "type-figure whitespace-nowrap text-ink md:absolute md:top-0 md:text-[0.8125rem] md:[font-stretch:87.5%]",
                      end ? "md:right-0" : i === 0 ? "md:left-0" : "md:-translate-x-1/2",
                    )}
                  >
                    {i === 0 ? `${p.btc} ${D.btc}` : p.btc}
                  </span>
                  <span
                    className={cx(
                      "type-figure justify-self-end whitespace-nowrap text-ink md:absolute md:top-[6.25rem] md:text-[0.8125rem] md:[font-stretch:87.5%]",
                      end ? "md:right-0" : i === 0 ? "md:left-0" : "md:-translate-x-1/2",
                    )}
                  >
                    {end ? (
                      <span className="relative inline-block px-1.5 py-0.5">
                        <span aria-hidden className="m1-sat-bg absolute inset-0 bg-ink" />
                        <span className="m1-sat-text relative text-gild">{`${p.sats} ${D.sat}`}</span>
                      </span>
                    ) : i === 0 ? (
                      <>
                        {p.sats}
                        {/* The unit is on the readout above; at ruler width it would run into the next label. */}
                        <span className="md:hidden">{` ${D.sats}`}</span>
                      </>
                    ) : (
                      p.sats
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
          <figcaption className="type-small mt-6 text-bark md:mt-4">
            <a href={D.sourceUrl} target="_blank" rel="noreferrer noopener" className="underline-offset-2 hover:underline">
              {D.source}
            </a>
          </figcaption>
        </figure>
      </div>
    </div>
  );
}
