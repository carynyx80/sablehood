import { copy } from "@/config";
import { ProofWorkspace } from "@/features/proof/ProofWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("proof", "/proof");

export default function Page() {
  requireGate(1);
  return (
    <>
      <PageHeader title={copy.seams.proof.title} lead={copy.seams.proof.lead} />
      <ProofWorkspace deployment={getDeployment()} />
    </>
  );
}
