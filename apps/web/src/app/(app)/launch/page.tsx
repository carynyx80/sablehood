import type { Metadata } from "next";
import { launchCopy } from "@/config";
import { LaunchWorkspace } from "@/features/launch/LaunchWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { getDeployment } from "@/lib/deployments";
import { requireGate } from "@/lib/stage";

export const metadata: Metadata = {
  title: launchCopy.meta.title,
  description: launchCopy.meta.description,
  alternates: { canonical: "/launch" },
};

export default function Page() {
  requireGate(1);
  return (
    <>
      <PageHeader eyebrow={launchCopy.header.eyebrow} title={launchCopy.header.title} lead={launchCopy.header.lead} />
      <LaunchWorkspace deployment={getDeployment()} />
    </>
  );
}
