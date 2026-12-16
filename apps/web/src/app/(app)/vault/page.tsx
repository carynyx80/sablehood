import { copy } from "@/config";
import { VaultWorkspace } from "@/features/vault/VaultWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { DeployedStub } from "@/components/ui/Provenance";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("vault", "/vault");

export default function Page() {
  requireGate(1);
  const deployment = getDeployment();
  return (
    <>
      <PageHeader title={copy.seams.vault.title} lead={copy.seams.vault.lead} stub={<DeployedStub contracts={deployment?.contracts} name="SableVault" />} />
      <VaultWorkspace deployment={deployment} />
    </>
  );
}
