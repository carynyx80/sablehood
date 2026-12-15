import type { Metadata } from "next";
import { brand, copy } from "@/config";
import { siteUrl } from "./env";

type MetaKey = keyof typeof copy.meta;

/** Per-page metadata: title, description, canonical, and a brand-driven OG image from /og. */
export function pageMeta(key: MetaKey, path: string, override?: { title?: string; description?: string }): Metadata {
  const m = copy.meta[key];
  const title = override?.title ?? m.title;
  const description = override?.description ?? m.description;
  const og = `/og?title=${encodeURIComponent(title)}&kicker=${encodeURIComponent(key === "home" ? brand.chain.name : brand.name)}`;
  return {
    title: key === "home" ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url: path,
      siteName: brand.name,
      type: "website",
      images: [{ url: og, width: 1200, height: 630, alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [og] },
  };
}

export const rootMetadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: brand.name, template: `%s · ${brand.name}` },
  description: copy.meta.home.description,
  applicationName: brand.name,
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }], apple: "/apple-icon" },
  formatDetection: { telephone: false, address: false, email: false },
  robots: { index: true, follow: true },
};
