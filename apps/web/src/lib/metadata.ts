import type { Metadata } from "next";
import { brand, copy } from "@/config";
import { siteUrl } from "./env";

type MetaKey = keyof typeof copy.meta;

// "@handle" from the brand's X profile URL, for the twitter:site card tag.
const xHandle = brand.links.x ? `@${brand.links.x.replace(/\/+$/, "").split("/").pop()}` : undefined;

/** Per-page metadata: title, description, canonical, and the brand banner as the link preview image. */
export function pageMeta(key: MetaKey, path: string, override?: { title?: string; description?: string }): Metadata {
  const m = copy.meta[key];
  const title = override?.title ?? m.title;
  const description = override?.description ?? m.description;
  const og = brand.logo.og;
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
      images: [{ url: og, width: 2400, height: 1260, alt: copy.meta.home.title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [og], ...(xHandle ? { site: xHandle, creator: xHandle } : {}) },
  };
}

export const rootMetadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: brand.name, template: `%s · ${brand.name}` },
  description: copy.meta.home.description,
  applicationName: brand.name,
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }], apple: "/apple-icon.png" },
  formatDetection: { telephone: false, address: false, email: false },
  robots: { index: true, follow: true },
};
