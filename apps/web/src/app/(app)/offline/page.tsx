import { copy, vaultCopy } from "@/config";
import { OfflineWorkspace } from "@/features/offline/OfflineWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("offline", "/offline");

export default function Page() {
  requireGate(1);
  return (
    <>
      <PageHeader title={copy.seams.offline.title} lead={vaultCopy.offline.lead2} />
      <OfflineWorkspace deployment={getDeployment()} />
    </>
  );
}
