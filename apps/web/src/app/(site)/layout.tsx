import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "@/components/shell/SiteChrome";

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative z-[1] flex min-h-dvh flex-col">
      <SiteHeader />
      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
