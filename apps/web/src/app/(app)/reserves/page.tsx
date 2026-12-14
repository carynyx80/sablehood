import { copy } from "@/config";
import { ReservesWorkspace } from "@/features/reserves/ReservesWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { Callout } from "@/components/ui/Callout";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("reserves", "/reserves");

export default function Page() {
  requireGate(2);
  return (
    <>
      <PageHeader title={copy.seams.reserves.title} lead={copy.seams.reserves.lead} />
      <Callout tone="danger" title={copy.badges.custodialBridge} className="mb-6">
        {copy.badges.custodialBridgeTitle}
      </Callout>
      <ReservesWorkspace deployment={getDeployment()} />
    </>
  );
}
