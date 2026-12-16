"use client";

import { useState } from "react";
import { launchCopy } from "@/config";
import { cx } from "../ui/cx";
import type { HeaderField } from "./model";

const V = launchCopy.home.verify;

/** Hex bytes with an ink block that wipes in behind them when their field is selected (DESIGN.md section 7). */
function Bytes({ hex, on, className }: { hex: string; on: boolean; className?: string }) {
  return (
    <span
      data-on={on || undefined}
      className={cx(
        "relative inline-block break-all text-ink transition-colors duration-[120ms] data-on:text-gild data-on:duration-[180ms]",
        "before:absolute before:-inset-x-1 before:-inset-y-0.5 before:bg-ink before:transition-[clip-path] before:duration-[120ms] before:ease-[cubic-bezier(0.25,0.46,0.45,0.94)] before:[clip-path:inset(0_100%_0_0)]",
        "data-on:before:duration-[180ms] data-on:before:[clip-path:inset(0)]",
        className,
      )}
    >
      <span className="relative">{hex}</span>
    </span>
  );
}

/**
 * S5's lime plate: the 80-byte header of Bitcoin block 0. On wide screens the header runs as one strip whose fields
 * are as wide as their bytes; under it each field is a button that marks its bytes in the strip on hover, focus or
 * tap. On phones the fields stack, each with its own bytes.
 */
export function GenesisPlate({ fields, hash, height, time }: { fields: HeaderField[]; hash: string; height: string; time: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const active = hover ?? pinned;
  return (
    <div className="ground-gild" data-testid="home-genesis">
      <figure className="mx-auto w-full max-w-[1280px] px-5 py-10 md:px-8 md:py-12 lg:px-10">
        <figcaption className="type-h3 text-ink">{V.plateLabel}</figcaption>
        <p className="type-small mt-1 text-bark">{V.hint}</p>

        {/* The header as it is serialised: field widths follow byte counts (4, 32, 32, 4, 4, 4 of 80). */}
        <div aria-hidden className="mt-6 hidden border-y-2 border-ink md:flex">
          {fields.map((f) => (
            <div
              key={f.key}
              className="border-l border-ink px-2 py-2.5 first:border-l-0 first:pl-0"
              style={{ flexGrow: f.bytes, flexBasis: 0, minWidth: f.bytes <= 4 ? "max-content" : 0 }}
            >
              <Bytes hex={f.hex} on={active === f.key} className="font-mono text-[0.75rem] leading-5 [font-stretch:75%]" />
            </div>
          ))}
        </div>

        <ul className="mt-4 grid gap-x-8 md:grid-cols-3">
          {fields.map((f) => (
            <li key={f.key} className="min-w-0">
              <button
                type="button"
                aria-pressed={pinned === f.key}
                onPointerEnter={(e) => e.pointerType === "mouse" && setHover(f.key)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(f.key)}
                onBlur={() => setHover(null)}
                onClick={() => setPinned((p) => (p === f.key ? null : f.key))}
                className="group grid w-full grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 border-t border-bark py-3 text-left"
              >
                <span className="text-[0.9375rem] font-semibold text-ink">
                  <span className="u-draw">{V.fields[f.key]}</span>
                </span>
                <span className="type-label text-bark">{V.bytes(f.bytes)}</span>
                <span className="type-machine col-span-2 break-all text-ink">{f.value}</span>
                <Bytes hex={f.hex} on={active === f.key} className="col-span-2 mt-1 font-mono text-[0.75rem] leading-5 [font-stretch:75%] md:hidden" />
              </button>
            </li>
          ))}
        </ul>

        <dl className="mt-6 grid gap-x-8 gap-y-2 border-t-2 border-ink pt-4 md:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="type-label text-bark">{V.hash}</dt>
          <dd className="type-machine break-all text-ink">{hash}</dd>
          <dt className="type-label text-bark">{V.block(height)}</dt>
          <dd className="type-machine text-ink">{time}</dd>
        </dl>
        <p className="type-small mt-5 text-bark">{V.source}</p>
      </figure>
    </div>
  );
}
