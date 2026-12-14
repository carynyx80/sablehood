import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import {
  coinbaseWallet,
  injectedWallet,
  metaMaskWallet,
  rabbyWallet,
  rainbowWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { createConfig, fallback, http } from "wagmi";
import { brand } from "@/config";
import { allChains } from "./viemChains";
import { env, rpcEndpoints } from "./env";

// Wallets: with a WalletConnect project id, the usual set; without one, only injected browser wallets
// (WalletConnect-based connectors cannot work without it).
const projectId = env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;

const connectors = connectorsForWallets(
  projectId
    ? [
        { groupName: "Popular", wallets: [injectedWallet, metaMaskWallet, rabbyWallet, rainbowWallet, coinbaseWallet, walletConnectWallet] },
      ]
    : [{ groupName: "Browser", wallets: [injectedWallet, rabbyWallet] }],
  { appName: brand.name, projectId: projectId ?? "not-configured", appUrl: env.NEXT_PUBLIC_SITE_URL },
);

const active = rpcEndpoints().map((r) => http(r.url, { timeout: 10_000 }));

export const wagmiConfig = createConfig({
  chains: allChains,
  connectors,
  ssr: true,
  transports: Object.fromEntries(
    allChains.map((c, i) => [c.id, i === 0 ? fallback(active.length ? active : [http()]) : http()]),
  ),
});
