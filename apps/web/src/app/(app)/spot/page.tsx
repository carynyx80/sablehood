import { copy } from "@/config";
import { SpotDesk } from "@/components/spot/SpotDesk";
import { SatsBoard } from "@/components/spot/SatsBoard";
import { PageHeader } from "@/components/ui/PageHeader";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("spot", "/spot");

export default function SpotPage() {
  requireGate(1);
  return (
    <>
      <PageHeader title={copy.spot.title} lead={copy.spot.lead} />
      <SpotDesk />
      <section className="mt-12" aria-labelledby="board-title">
        <h2 id="board-title" className="mb-4 font-display text-3xl text-bone">
          {copy.spot.boardTitle}
        </h2>
        <SatsBoard compact />
      </section>
    </>
  );
}
