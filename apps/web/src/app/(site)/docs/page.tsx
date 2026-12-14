import { DOCS, copy } from "@/config";
import { DocIndex } from "@/components/docs/DocShell";
import { pageMeta } from "@/lib/metadata";
import { currentStage } from "@/lib/stage";

export const metadata = pageMeta("docs", "/docs");

export default function DocsIndex() {
  return <DocIndex base="/docs" title={copy.docs.title} lead={copy.docs.lead} entries={DOCS} stage={currentStage.stage} />;
}
