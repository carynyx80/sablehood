"use client";

import Link from "next/link";
import { copy, perpsCopy } from "@/config";
import { activeChainConfig } from "@/lib/chains";
import { formatInteger } from "@/lib/format";
import { StatusLine, type StatusTone } from "../ui/StatusLine";
import { cx } from "../ui/cx";
import { useReadSummary, type ReadSummary } from "./ShellState";

const r = perpsCopy.reads;

function describe(s: ReadSummary | null): { tone: StatusTone; text: string | null } {
  if (!s) return { tone: "neutral", text: null };
  switch (s.status) {
    case "loading":
      return { tone: "neutral", text: r.loading };
    case "agree":
      return { tone: "rise", text: r.agree(Math.max(2, s.sources), formatInteger(s.block)) };
    case "single":
      return { tone: "lamp", text: r.bar.single };
    case "disagree":
      return { tone: "ember", text: r.bar.disagree };
    default:
      return { tone: "ember", text: r.bar.unavailable };
  }
}

/**
 * The read state as one line: network, then the worst dual-read state on the screen (agree at block N, one RPC,
 * disagreement). Links to the status page. `strip` is the phone form: a 32 px strip under the top bar, shown only
 * while a read is on screen.
 */
export function ReadStateBar({ strip, className }: { strip?: boolean; className?: string }) {
  const summary = useReadSummary();
  const { tone, text } = describe(summary);
  if (strip && !summary) return null;
  const verified = activeChainConfig.publicRpc.verified && activeChainConfig.explorer.verified;
  const config = verified ? copy.shell.chainConfigVerified : copy.shell.chainConfigUnverified;
  return (
    <Link
      href="/status"
      title={`${copy.shell.readStateLink}. ${config}`}
      data-testid={strip ? "read-state-strip" : "read-state-bar"}
      data-read={summary?.status ?? "idle"}
      className={cx(
        "group flex min-w-0 items-center outline-offset-[-2px]",
        strip ? "min-h-8 border-b border-seam bg-sable px-4 py-1.5" : "min-h-11",
        className,
      )}
    >
      <StatusLine as="span" tone={tone} className="text-[0.875rem] text-bone">
        {strip ? (
          text
        ) : (
          <>
            <span className="u-draw text-lichen group-hover:text-bone">{activeChainConfig.name}</span>
            {text && <span className="text-lichen">, </span>}
            {text}
          </>
        )}
      </StatusLine>
    </Link>
  );
}
