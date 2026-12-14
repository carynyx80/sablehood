import { copy } from "@/config";
import { TradeWorkspace } from "@/features/trade/TradeWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("trade", "/trade");

export default function Page() {
  requireGate(3);
  return (
    <>
      <PageHeader title={copy.seams.trade.title} lead={copy.seams.trade.lead} />
      <TradeWorkspace deployment={getDeployment()} />
    </>
  );
}
