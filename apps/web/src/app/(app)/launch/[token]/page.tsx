import type { Metadata } from "next";
import { launchCopy } from "@/config";
import { TokenWorkspace } from "@/features/launch/TokenWorkspace";
import { getDeployment } from "@/lib/deployments";
import { requireGate } from "@/lib/stage";

export const metadata: Metadata = {
  title: launchCopy.meta.tokenTitle,
  description: launchCopy.meta.tokenDescription,
  robots: { index: false, follow: true },
};

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  requireGate(1);
  const { token } = await params;
  return <TokenWorkspace deployment={getDeployment()} token={token} />;
}
