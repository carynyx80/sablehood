import { copy } from "@/config";
import { PoolWorkspace } from "@/features/pool/PoolWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { DeployedStub } from "@/components/ui/Provenance";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { productLive } from "@/lib/products";
import { ProductPreview } from "@/features/preview/ProductPreview";

export const metadata = pageMeta("pool", "/pool");

export default function Page() {
  // Not live on this network (stage off or contracts not deployed): the product preview, never a 404.
  if (!productLive("pool")) return <ProductPreview product="pool" />;
  const deployment = getDeployment();
  return (
    <>
      <PageHeader title={copy.seams.pool.title} lead={copy.seams.pool.lead} stub={<DeployedStub contracts={deployment?.contracts} name="SablePool" />} />
      <PoolWorkspace deployment={deployment} />
    </>
  );
}
