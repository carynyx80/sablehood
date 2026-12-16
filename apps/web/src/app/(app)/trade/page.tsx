import { copy } from "@/config";
import { TradeWorkspace } from "@/features/trade/TradeWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { DeployedStub } from "@/components/ui/Provenance";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { productLive } from "@/lib/products";
import { ProductPreview } from "@/features/preview/ProductPreview";

export const metadata = pageMeta("trade", "/trade");

export default function Page() {
  // Not live on this network (stage off or contracts not deployed): the product preview, never a 404.
  if (!productLive("trade")) return <ProductPreview product="trade" />;
  const deployment = getDeployment();
  return (
    <>
      <PageHeader
        title={copy.seams.trade.title}
        lead={copy.seams.trade.lead}
        stub={<DeployedStub contracts={deployment?.contracts} name="SablePerps" />}
      />
      <TradeWorkspace deployment={deployment} />
    </>
  );
}
