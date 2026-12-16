"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { copy } from "@/config";
import { shortAddress } from "@/lib/format";
import { IconWallet } from "../icons";
import { Button } from "../ui/Button";
import { useBodyConnect, useHasBodyConnect } from "./ShellState";

/**
 * Connect / account button. In the page body it is the lime primary action and tells the shell so; the top bar's
 * copy (`placement="bar"`) then steps down to a bone outline, so a screen never shows two lime actions.
 */
export function WalletButton({ placement = "body" }: { placement?: "body" | "bar" }) {
  useBodyConnect(placement === "body");
  const bodyHasConnect = useHasBodyConnect();
  const connectVariant = placement === "bar" && bodyHasConnect ? "secondary" : "primary";
  return (
    <ConnectButton.Custom>
      {({ account, chain, openAccountModal, openChainModal, openConnectModal, mounted }) => {
        const ready = mounted;
        if (!ready || !account || !chain) {
          return (
            <Button
              variant={connectVariant}
              size="sm"
              onClick={ready ? openConnectModal : undefined}
              aria-hidden={!ready}
              tabIndex={ready ? undefined : -1}
              data-testid="wallet-connect"
              data-placement={placement}
            >
              <IconWallet width={16} height={16} />
              <span className="max-[359px]:sr-only">{copy.wallet.connect}</span>
            </Button>
          );
        }
        if (chain.unsupported) {
          return (
            <Button variant="danger" size="sm" onClick={openChainModal}>
              {copy.wallet.wrongNetwork}
            </Button>
          );
        }
        return (
          <Button variant="secondary" size="sm" onClick={openAccountModal} aria-label={`${copy.wallet.account} ${account.address}`}>
            <span className="size-2 rounded-full bg-rise" aria-hidden />
            <span className="type-machine">{shortAddress(account.address, 5, 4)}</span>
          </Button>
        );
      }}
    </ConnectButton.Custom>
  );
}
