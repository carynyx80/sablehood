import { governCopy } from "@/config";
import { GovernWorkspace } from "@/features/govern/GovernWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { DeployedStub } from "@/components/ui/Provenance";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

// Owner tooling, reached from /contracts. Not in the navigation and not in the sitemap.
export const metadata = { ...pageMeta("govern", "/govern"), robots: { index: false, follow: false } };

export default function Page() {
  requireGate(1);
  const deployment = getDeployment();
  return (
    <>
      <PageHeader title={governCopy.title} lead={governCopy.lead} stub={<DeployedStub contracts={deployment?.contracts} name="SableGovernor" />} />
      <GovernWorkspace deployment={deployment} />
    </>
  );
}
