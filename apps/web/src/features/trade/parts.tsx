"use client";

import type { ReactNode } from "react";
import { perpsCopy } from "@/config";
import { useReportRead } from "@/components/shell/ShellState";
import { StatusLine } from "@/components/ui/StatusLine";
import { Skeleton } from "@/components/ui/Skeleton";
import { SatsFigure } from "@/components/ui/Figure";
import { cx } from "@/components/ui/cx";
import type { DualReadResult } from "@/lib/dualRead";
import { formatInteger } from "@/lib/format";

/**
 * Honest state of a dual read, as one quiet line next to the figures it covers: which block the figures were read
 * at, or why signing is off. The same state feeds the one-line read state in the top bar, so this line stays small.
 */
export function ReadStatus({ r, testId }: { r: DualReadResult<unknown> | undefined; testId?: string }) {
  const c = perpsCopy.reads;
  useReportRead(r);
  if (!r) return <Skeleton className="h-5 w-48" label={c.loading} />;
  if (r.status === "agree")
    return (
      <StatusLine tone="rise" data-testid={testId} data-read="agree" className="type-small text-lichen">
        {c.agree(r.sources.length, formatInteger(r.blockNumber))}
      </StatusLine>
    );
  const text = r.status === "single" ? c.single : r.status === "disagree" ? c.disagree : c.unavailable;
  return (
    <StatusLine as="div" tone={r.status === "single" ? "lamp" : "ember"} data-testid={testId} data-read={r.status} className="type-small text-lichen">
      {text}
    </StatusLine>
  );
}

const toneText = { rise: "text-rise", ember: "text-ember", lamp: "text-lamp" } as const;

/**
 * One register row (DESIGN.md section 5): label left in Franklin, the figure right in Martian Mono on the panel's
 * digit grid, a note beneath it in 12 px lichen. Pass `sats` for an amount of sats: it renders as the register
 * figure (integer sats, BTC beneath). Rows sit in a `Stats` list, which draws the rules between them.
 */
export function Stat({
  label,
  value,
  sub,
  testId,
  tone,
  sats,
  words,
}: {
  label: string;
  value?: ReactNode;
  sub?: ReactNode;
  testId?: string;
  tone?: "rise" | "ember" | "lamp";
  sats?: bigint | null;
  /** The value is words (a state, a name), set in Franklin rather than the figure face. */
  words?: boolean;
}) {
  return (
    <div className="flex min-h-10 items-baseline justify-between gap-4 py-2.5">
      <dt className="type-label min-w-0 flex-1 text-lichen">{label}</dt>
      <dd className="flex min-w-0 max-w-[62%] flex-col items-end text-right">
        {sats !== undefined ? (
          <SatsFigure sats={sats} testId={testId} />
        ) : (
          <span data-testid={testId} className={cx(words ? "text-[0.9375rem] font-medium" : "type-figure", "max-w-full break-words", tone ? toneText[tone] : "text-bone")}>
            {value}
          </span>
        )}
        {sub && <span className="mt-0.5 text-[0.75rem] leading-4 text-lichen">{sub}</span>}
      </dd>
    </div>
  );
}

/** The rows of a register: a definition list with a seam rule between rows. */
export function Stats({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <dl className={cx("divide-y divide-seam", className)} data-testid={testId}>
      {children}
    </dl>
  );
}

export function Field({
  id,
  label,
  help,
  value,
  onChange,
  suffix,
  inputMode = "numeric",
  placeholder,
  testId,
  disabled,
}: {
  id: string;
  label: string;
  help?: string;
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  inputMode?: "numeric" | "decimal" | "text";
  placeholder?: string;
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="type-label text-lichen">
        {label}
      </label>
      <div className="field mt-1.5 flex h-auto items-center px-0">
        <input
          id={id}
          data-testid={testId}
          inputMode={inputMode}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={help ? `${id}-help` : undefined}
          className="type-figure h-12 min-w-0 flex-1 bg-transparent px-4 text-bone outline-none placeholder:text-lichen disabled:cursor-not-allowed disabled:text-lichen"
        />
        {suffix && <span className="type-small pr-4 text-lichen">{suffix}</span>}
      </div>
      {help && (
        <p id={`${id}-help`} className="type-small mt-1.5 text-lichen">
          {help}
        </p>
      )}
    </div>
  );
}

/** Parses a non-negative integer amount typed by the user (grouping commas allowed). */
export function parseInteger(v: string): bigint | null {
  const s = v.trim().replace(/,/g, "");
  if (!/^\d+$/.test(s)) return null;
  return BigInt(s);
}
