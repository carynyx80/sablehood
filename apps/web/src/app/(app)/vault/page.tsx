import { copy } from "@/config";
import { VaultWorkspace } from "@/features/vault/VaultWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("vault", "/vault");

export default function Page() {
  requireGate(1);
  return (
    <>
      <PageHeader title={copy.seams.vault.title} lead={copy.seams.vault.lead} />
      <VaultWorkspace deployment={getDeployment()} />
    </>
  );
}
