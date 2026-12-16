"use client";

import type { ReactNode } from "react";
import { perpsCopy } from "@/config";
import { useReportRead } from "@/components/shell/ShellState";
import { StatusLine } from "@/components/ui/StatusLine";
import { Skeleton } from "@/components/ui/Skeleton";
import { cx } from "@/components/ui/cx";
import type { DualReadResult } from "@/lib/dualRead";
import { formatInteger } from "@/lib/format";

/**
 * Honest state of a dual read, as one line next to the figures and actions it covers: who agreed at which block,
 * or why signing is off. The same state feeds the one-line read state in the top bar.
 */
export function ReadStatus({ r, testId }: { r: DualReadResult<unknown> | undefined; testId?: string }) {
  const c = perpsCopy.reads;
  useReportRead(r);
  if (!r) return <Skeleton className="h-5 w-48" label={c.loading} />;
  if (r.status === "agree")
    return (
      <StatusLine tone="rise" data-testid={testId} data-read="agree" className="text-xs text-lichen">
        {c.agree(r.sources.length, formatInteger(r.blockNumber))}
      </StatusLine>
    );
  const text = r.status === "single" ? c.single : r.status === "disagree" ? c.disagree : c.unavailable;
  return (
    <StatusLine as="div" tone={r.status === "single" ? "lamp" : "ember"} data-testid={testId} data-read={r.status} className="text-sm text-bone">
      {text}
    </StatusLine>
  );
}

export function Stat({ label, value, sub, testId, tone }: { label: string; value: ReactNode; sub?: ReactNode; testId?: string; tone?: "rise" | "ember" | "lamp" }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-lichen">{label}</p>
      <p
        data-testid={testId}
        className={cx("mt-0.5 truncate text-[1.02rem] font-semibold tnum", tone === "rise" ? "text-rise" : tone === "ember" ? "text-ember" : tone === "lamp" ? "text-lamp" : "text-bone")}
      >
        {value}
      </p>
      {sub && <p className="mt-0.5 truncate text-xs text-lichen tnum">{sub}</p>}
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
      <label htmlFor={id} className="text-xs text-lichen">
        {label}
      </label>
      <div className="field mt-1 flex h-auto items-center px-0">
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
          className="h-12 min-w-0 flex-1 bg-transparent px-4 text-[1.02rem] font-medium text-bone tnum outline-none placeholder:text-lichen/60 disabled:opacity-50"
        />
        {suffix && <span className="pr-3 text-sm text-lichen">{suffix}</span>}
      </div>
      {help && (
        <p id={`${id}-help`} className="mt-1 text-xs text-lichen">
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
