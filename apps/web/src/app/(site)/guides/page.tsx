import { GUIDES, copy } from "@/config";
import { DocIndex } from "@/components/docs/DocShell";
import { pageMeta } from "@/lib/metadata";
import { currentStage, gateOpen } from "@/lib/stage";

export const metadata = pageMeta("guides", "/guides");

export default function GuidesIndex() {
  return (
    <DocIndex
      base="/guides"
      title={copy.guides.title}
      lead={copy.guides.lead}
      entries={GUIDES.filter((g) => gateOpen(g.stage))}
      stage={currentStage.stage}
    />
  );
}
