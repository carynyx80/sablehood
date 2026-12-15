import { copy } from "@/config";
import { BridgeWorkspace } from "@/features/bridge/BridgeWorkspace";
import { BridgeFraming } from "@/features/bridge/Framing";
import { PageHeader } from "@/components/ui/PageHeader";
import { Callout } from "@/components/ui/Callout";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { productLive } from "@/lib/products";
import { ProductPreview } from "@/features/preview/ProductPreview";

export const metadata = pageMeta("bridge", "/bridge");

export default function Page() {
  // Not live on this network (stage off or contracts not deployed): the product preview, never a 404.
  if (!productLive("bridge")) return <ProductPreview product="bridge" />;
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
