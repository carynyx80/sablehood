import { copy } from "@/config";
import { PoolWorkspace } from "@/features/pool/PoolWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("pool", "/pool");

export default function Page() {
  requireGate(3);
  return (
    <>
      <PageHeader title={copy.seams.pool.title} lead={copy.seams.pool.lead} />
      <PoolWorkspace deployment={getDeployment()} />
    </>
  );
}
