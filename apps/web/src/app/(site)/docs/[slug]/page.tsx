import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DOCS, copy } from "@/config";
import { DOC_CONTENT } from "@/content/registry";
import { DocShell } from "@/components/docs/DocShell";
import { pageMeta } from "@/lib/metadata";
import { currentStage } from "@/lib/stage";

export const dynamicParams = false;

export function generateStaticParams() {
  return DOCS.map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const d = DOCS.find((x) => x.slug === slug);
  return d ? pageMeta("docs", `/docs/${slug}`, { title: d.title, description: d.summary }) : {};
}

export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const entry = DOCS.find((d) => d.slug === slug);
  const load = DOC_CONTENT[slug];
  if (!entry || !load) notFound();
  const { default: Content } = await load();
  return (
    <DocShell base="/docs" section={copy.docs.title} entries={DOCS} current={entry} notLive={entry.stage > currentStage.stage}>
      <Content />
    </DocShell>
  );
}
