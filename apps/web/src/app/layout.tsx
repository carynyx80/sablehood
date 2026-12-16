import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { brand } from "@/config";
import { SoundProvider } from "@/components/providers/SoundProvider";
import { WalletProviders } from "@/components/providers/WalletProviders";
import { ToastProvider } from "@/components/ui/Toast";
import { rootMetadata } from "@/lib/metadata";
import { franklin, franklinItalic, martian } from "./fonts";
import "./globals.css";

export const metadata: Metadata = rootMetadata;

export const viewport: Viewport = {
  themeColor: brand.theme.sable,
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// Applies the persisted sidebar state before first paint (no layout flash).
const sidebarBoot = `try{document.documentElement.dataset.sidebar=localStorage.getItem("shell:sidebar")==="collapsed"?"collapsed":"expanded"}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${franklin.variable} ${franklinItalic.variable} ${martian.variable}`}
      data-sidebar="expanded"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: sidebarBoot }} />
      </head>
      <body>
        <SoundProvider>
          <ToastProvider>
            {/* One wallet provider for the whole site: remounting it between pages listed every wallet twice. */}
            <WalletProviders>{children}</WalletProviders>
          </ToastProvider>
        </SoundProvider>
      </body>
    </html>
  );
}
