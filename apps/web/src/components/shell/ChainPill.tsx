import Link from "next/link";
import { copy } from "@/config";
import { activeChainConfig } from "@/lib/chains";
import { cx } from "../ui/cx";

/** Network pill. The dot is frost only when the chain's RPC and explorer values are verified (V1). */
export function ChainPill({ className }: { className?: string }) {
  const verified = activeChainConfig.publicRpc.verified && activeChainConfig.explorer.verified;
  const title = verified ? copy.shell.chainConfigVerified : copy.shell.chainConfigUnverified;
  return (
    <Link
      href="/status"
      title={title}
      aria-label={`${copy.shell.chainLabel}: ${activeChainConfig.name}. ${title}`}
      data-testid="chain-pill"
      className={cx(
        "inline-flex min-h-11 items-center gap-2 rounded-full border border-seam bg-pelt px-3.5 font-mono text-[0.74rem] tracking-[0.02em] text-bone transition-colors hover:border-gild/40 sm:min-h-9",
        className,
      )}
    >
      <span className={cx("size-2 rounded-full ring-4", verified ? "bg-frost ring-frost/15" : "bg-lamp ring-lamp/15")} aria-hidden />
      <span className="whitespace-nowrap">{activeChainConfig.name}</span>
    </Link>
  );
}
