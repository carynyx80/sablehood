"use client";

import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { vaultCopy } from "@/config";
import { useReportRead } from "@/components/shell/ShellState";
import { StatusLine } from "@/components/ui/StatusLine";
import { CopyButton } from "@/components/ui/CopyButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { cx } from "@/components/ui/cx";
import type { DualReadResult } from "@/lib/dualRead";
import { formatInteger } from "@/lib/format";
import { Button } from "@/components/ui/Button";

const inputClass =
  "field font-mono text-[0.9375rem] aria-[invalid=true]:border-ember disabled:cursor-not-allowed disabled:text-lichen";

/**
 * A working panel on the Operate look (DESIGN.md section 5): moss, a seam edge, 4 px corners, the title in the panel
 * size with its provenance stub under it. `step` numbers a panel that is one stage of a real sequence, as a plain
 * figure before the title.
 */
export function Panel({
  title,
  lead,
  stub,
  children,
  className,
  testId,
  aside,
  step,
}: {
  title: string;
  lead?: ReactNode;
  /** Where the panel's figures come from: a contract and its address, or a block range. */
  stub?: ReactNode;
  children?: ReactNode;
  className?: string;
  testId?: string;
  aside?: ReactNode;
  step?: number;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cx("card min-w-0 p-5 md:p-6", className)} data-testid={testId}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="type-h3 flex items-baseline gap-2.5 text-bone">
            {step !== undefined && <span className="type-figure text-lichen">{step}</span>}
            <span>{title}</span>
          </h2>
          {stub && <div className="type-machine mt-1 text-lichen">{stub}</div>}
        </div>
        {aside}
      </div>
      {lead && <p className="type-small mt-2 max-w-[68ch] text-lichen">{lead}</p>}
      {children && <div className="mt-5">{children}</div>}
    </section>
  );
}

export function Field({
  label,
  hint,
  error,
  ...rest
}: { label: string; hint?: ReactNode; error?: string | null } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="type-label text-lichen">
        {label}
      </label>
      <input
        id={id}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
        className={inputClass}
        {...rest}
      />
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-lichen">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} role="alert" className="text-xs text-ember">
          {error}
        </p>
      )}
    </div>
  );
}

export function AreaField({ label, error, ...rest }: { label: string; error?: string | null } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="type-label text-lichen">
        {label}
      </label>
      <textarea
        id={id}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        className={cx(inputClass, "h-auto min-h-24 py-3 leading-relaxed")}
        {...rest}
      />
      {error && (
        <p role="alert" className="text-xs text-ember">
          {error}
        </p>
      )}
    </div>
  );
}

/** Long hex value: wraps, mono, with a copy button. */
export function HexValue({ value, label, testId }: { value: string; label?: string; testId?: string }) {
  return (
    <span className="flex min-w-0 items-start gap-1">
      <code className="type-machine min-w-0 break-all text-bone" data-testid={testId}>
        {value}
      </code>
      <CopyButton value={value} label={label} className="-mt-1 shrink-0" />
    </span>
  );
}

export function Row({ k, children, testId }: { k: string; children: ReactNode; testId?: string }) {
  return (
    <div className="grid min-h-10 gap-1 border-t border-seam py-2.5 first:border-t-0 sm:grid-cols-[13rem_1fr] sm:items-baseline sm:gap-4" data-testid={testId}>
      <dt className="type-label text-lichen">{k}</dt>
      <dd className="min-w-0 text-[0.9375rem] text-bone tnum">{children}</dd>
    </div>
  );
}

/**
 * Dual-read status line: dot + words, with "Read again" beside it. Signing is allowed only on "agree", and the
 * reason it is off stays on this line. The same state feeds the one-line read state in the top bar.
 */
export function ReadStatus({ result, onRefresh, busy, sourceCount }: { result: DualReadResult<unknown> | null; onRefresh: () => void; busy: boolean; sourceCount: number }) {
  const r = vaultCopy.reads;
  useReportRead(result);
  if (!result) return <Skeleton className="h-11 w-full" label={r.loading} />;
  const tone = result.status === "agree" ? "rise" : result.status === "single" ? "lamp" : "ember";
  const text =
    result.status === "agree"
      ? r.agree(formatInteger(result.blockNumber), result.sources.length)
      : result.status === "single"
        ? r.single(formatInteger(result.blockNumber))
        : result.status === "disagree"
          ? r.disagree(formatInteger(result.blockNumber))
          : r.unavailable;
  return (
    <div data-testid="read-status" data-status={result.status} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <StatusLine as="div" tone={tone} className="type-small text-lichen">
        <span className="sr-only">{r.title}: </span>
        {text}
        {result.status !== "agree" && sourceCount < 2 && <span className="mt-1 block text-lichen">{r.oneSource}</span>}
      </StatusLine>
      <Button size="sm" variant="ghost" onClick={onRefresh} disabled={busy} className="shrink-0">
        {r.refresh}
      </Button>
    </div>
  );
}

export function ErrorLine({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="mt-3 text-sm text-ember" data-testid="tx-error">
      {children}
    </p>
  );
}
