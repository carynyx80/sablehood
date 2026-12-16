import type { ReactNode } from "react";
import { IconWallet } from "../icons";
import { WalletButton } from "../shell/WalletButton";
import { cx } from "./cx";

/** Empty state for a screen that needs a connected wallet: one line of why, and the connect button. */
export function ConnectPrompt({
  children,
  className,
  testId,
  action = true,
}: {
  children: ReactNode;
  className?: string;
  testId?: string;
  /** False where another connect button already leads the screen: the line stays, the button does not. */
  action?: boolean;
}) {
  return (
    <div
      data-testid={testId}
      className={cx("card flex flex-col items-start gap-4 p-5 sm:flex-row sm:items-center sm:justify-between md:p-6", className)}
    >
      <div className="flex min-w-0 items-center gap-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-field bg-peat text-bone" aria-hidden>
          <IconWallet />
        </span>
        <p className="min-w-0 text-[0.97rem] leading-relaxed text-lichen">{children}</p>
      </div>
      {action && (
        <div className="shrink-0">
          <WalletButton />
        </div>
      )}
    </div>
  );
}
