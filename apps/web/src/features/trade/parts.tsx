"use client";

import type { ReactNode } from "react";
import { perpsCopy } from "@/config";
import { Callout } from "@/components/ui/Callout";
import { Skeleton } from "@/components/ui/Skeleton";
import { cx } from "@/components/ui/cx";
import type { DualReadResult } from "@/lib/dualRead";
import { formatInteger } from "@/lib/format";

/** Honest state of a dual read: who agreed at which block, or why signing is off. */
export function ReadStatus({ r, testId }: { r: DualReadResult<unknown> | undefined; testId?: string }) {
  const c = perpsCopy.reads;
  if (!r) return <Skeleton className="h-5 w-48" label={c.loading} />;
  if (r.status === "agree")
    return (
      <p data-testid={testId} data-read="agree" className="font-mono text-xs text-ash tnum">
        {c.agree(r.sources.length, formatInteger(r.blockNumber))}
      </p>
    );
  const text = r.status === "single" ? c.single : r.status === "disagree" ? c.disagree : c.unavailable;
  return (
    <div data-testid={testId} data-read={r.status}>
      <Callout tone={r.status === "single" ? "warn" : "danger"}>{text}</Callout>
    </div>
  );
}

export function Stat({ label, value, sub, testId, tone }: { label: string; value: ReactNode; sub?: ReactNode; testId?: string; tone?: "rise" | "ember" | "lamp" }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-ash">{label}</p>
      <p
        data-testid={testId}
        className={cx("mt-0.5 truncate font-mono text-[0.95rem] tnum", tone === "rise" ? "text-rise" : tone === "ember" ? "text-ember" : tone === "lamp" ? "text-lamp" : "text-bone")}
      >
        {value}
      </p>
      {sub && <p className="mt-0.5 truncate text-xs text-ash tnum">{sub}</p>}
    </div>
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
    <div>
      <label htmlFor={id} className="text-xs text-ash">
        {label}
      </label>
      <div className="mt-1 flex items-center rounded-xl border border-seam bg-stone focus-within:border-[#e3b45f80]">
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
          className="h-11 min-w-0 flex-1 bg-transparent px-3 font-mono text-bone tnum outline-none placeholder:text-ash/60 disabled:opacity-50"
        />
        {suffix && <span className="pr-3 text-sm text-ash">{suffix}</span>}
      </div>
      {help && (
        <p id={`${id}-help`} className="mt-1 text-xs text-ash">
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
