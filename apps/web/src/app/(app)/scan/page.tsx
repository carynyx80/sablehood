import { copy } from "@/config";
import { ScanForm } from "@/components/scan/ScanForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { pageMeta } from "@/lib/metadata";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("scan", "/scan");

export default function ScanPage() {
  requireGate(1);
  return (
    <>
      <PageHeader title={copy.scan.title} lead={copy.scan.lead} />
      <ScanForm />
    </>
  );
}
