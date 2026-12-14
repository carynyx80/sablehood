import { copy } from "@/config";
import { StakeWorkspace } from "@/features/stake/StakeWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("stake", "/stake");

export default function Page() {
  requireGate("token");
  return (
    <>
      <PageHeader title={copy.seams.stake.title} lead={copy.seams.stake.lead} />
      <StakeWorkspace deployment={getDeployment()} />
    </>
  );
}
