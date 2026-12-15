import type { ReactNode } from "react";
import { IconWallet } from "../icons";
import { WalletButton } from "../shell/WalletButton";
import { cx } from "./cx";

/** Empty state for a screen that needs a connected wallet: one line of why, and the connect button. */
export function ConnectPrompt({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <div
      data-testid={testId}
      className={cx("card flex flex-col items-start gap-4 p-5 sm:flex-row sm:items-center sm:justify-between md:p-6", className)}
    >
      <div className="flex min-w-0 items-center gap-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-[14px] border border-gild/20 bg-gild/[0.07] text-gild" aria-hidden>
          <IconWallet />
        </span>
        <p className="min-w-0 text-[0.97rem] leading-relaxed text-ash">{children}</p>
      </div>
      <div className="shrink-0">
        <WalletButton />
      </div>
    </div>
  );
}
