"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { brand } from "@/config";
import { activeChain } from "@/lib/viemChains";
import { wagmiConfig } from "@/lib/wagmi";

const theme = darkTheme({
  accentColor: brand.theme.gild,
  accentColorForeground: brand.theme.ink,
  borderRadius: "small",
  overlayBlur: "none",
  fontStack: "system",
});
theme.colors.modalBackground = brand.theme.moss;
theme.colors.modalBorder = brand.theme.rule;
theme.colors.generalBorder = brand.theme.seam;
theme.colors.modalText = brand.theme.bone;
theme.colors.modalTextSecondary = brand.theme.lichen;
theme.fonts.body = "var(--font-franklin), Arial, sans-serif";

export function WalletProviders({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 1 } },
      }),
  );
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={client}>
        <RainbowKitProvider
          theme={theme}
          initialChain={activeChain}
          modalSize="compact"
          locale="en-US"
          appInfo={{ appName: brand.name }}
        >
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
