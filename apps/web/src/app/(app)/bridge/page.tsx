import { copy } from "@/config";
import { BridgeWorkspace } from "@/features/bridge/BridgeWorkspace";
import { BridgeFraming } from "@/features/bridge/Framing";
import { PageHeader } from "@/components/ui/PageHeader";
import { Callout } from "@/components/ui/Callout";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("bridge", "/bridge");

export default function Page() {
  requireGate(2);
  return (
    <>
      <PageHeader title={copy.seams.bridge.title} lead={copy.seams.bridge.lead} />
      <BridgeFraming />
      <Callout tone="danger" title={copy.badges.custodialBridge} className="mb-6">
        {copy.badges.custodialBridgeTitle}
      </Callout>
      <BridgeWorkspace deployment={getDeployment()} />
    </>
  );
}
