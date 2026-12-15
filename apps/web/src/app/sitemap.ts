import type { MetadataRoute } from "next";
import { DOCS, GUIDES } from "@/config";
import { siteUrl } from "@/lib/env";
import { ROUTE_GATES, gateOpen, routeEnabled, routeServed } from "@/lib/stage";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  const routes = ["/", ...Object.keys(ROUTE_GATES).filter((k) => k !== "govern" && routeServed(`/${k}`)).map((k) => `/${k}`)];
  const docs = DOCS.map((d) => `/docs/${d.slug}`);
  const guides = GUIDES.filter((g) => routeEnabled("/guides") && gateOpen(g.stage)).map((g) => `/guides/${g.slug}`);
  return [...routes, ...docs, ...guides].map((p) => ({ url: `${base}${p}` }));
}
