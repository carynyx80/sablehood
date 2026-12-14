"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { copy } from "@/config";
import { shortAddress } from "@/lib/format";
import { IconWallet } from "../icons";
import { Button } from "../ui/Button";

export function WalletButton() {
  return (
    <ConnectButton.Custom>
      {({ account, chain, openAccountModal, openChainModal, openConnectModal, mounted }) => {
        const ready = mounted;
        if (!ready || !account || !chain) {
          return (
            <Button variant="primary" size="sm" onClick={openConnectModal} aria-hidden={!ready} disabled={!ready} data-testid="wallet-connect">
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
            <span className="font-mono text-[0.82rem] tnum">{shortAddress(account.address, 5, 4)}</span>
          </Button>
        );
      }}
    </ConnectButton.Custom>
  );
}
