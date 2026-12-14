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
        "inline-flex min-h-11 items-center gap-2 rounded-full border border-seam bg-stone px-3 text-[0.8rem] text-bone hover:border-[#ffffff26] sm:min-h-9",
        className,
      )}
    >
      <span className={cx("size-2 rounded-full", verified ? "bg-frost" : "bg-lamp")} aria-hidden />
      <span className="whitespace-nowrap">{activeChainConfig.name}</span>
    </Link>
  );
}
