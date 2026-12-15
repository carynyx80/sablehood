import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GUIDES, copy } from "@/config";
import { GUIDE_CONTENT } from "@/content/registry";
import { DocShell } from "@/components/docs/DocShell";
import { pageMeta } from "@/lib/metadata";
import { gateOpen, requireGate } from "@/lib/stage";

export const dynamicParams = false;

export function generateStaticParams() {
  return GUIDES.map((g) => ({ slug: g.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const g = GUIDES.find((x) => x.slug === slug);
  return g && gateOpen(g.stage) ? pageMeta("guides", `/guides/${slug}`, { title: g.title, description: g.summary }) : {};
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const entry = GUIDES.find((g) => g.slug === slug);
  const load = GUIDE_CONTENT[slug];
  if (!entry || !load) notFound();
  requireGate(entry.stage);
  const { default: Content } = await load();
  return (
    <DocShell base="/guides" section={copy.guides.title} entries={GUIDES.filter((g) => gateOpen(g.stage))} current={entry} notLive={false}>
      <Content />
    </DocShell>
  );
}
