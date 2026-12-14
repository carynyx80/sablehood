import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { WalletProviders } from "@/components/providers/WalletProviders";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <WalletProviders>
      <AppShell>{children}</AppShell>
    </WalletProviders>
  );
}
