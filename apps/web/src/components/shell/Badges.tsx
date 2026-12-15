"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { brand, copy } from "@/config";
import { isBridgeRelated } from "@/lib/nav";
import { Badge } from "../ui/Badge";

/** "Unaudited" until an audit report URL is set; "Custodial bridge" on every BTC-related screen, always. */
export function HonestyBadges({ className }: { className?: string }) {
  const pathname = usePathname();
  const bridge = isBridgeRelated(pathname);
  return (
    <div className={`flex items-center gap-1.5 ${className ?? ""}`}>
      {brand.audit.reportUrl ? (
        <a href={brand.audit.reportUrl} target="_blank" rel="noreferrer noopener">
          <Badge tone="frost">{copy.badges.audited}</Badge>
        </a>
      ) : (
        <Link href="/docs/threat-model" title={copy.badges.unauditedTitle} data-testid="badge-unaudited" className="inline-flex min-h-11 items-center">
          <Badge tone="lamp" dot>
            {copy.badges.unaudited}
          </Badge>
        </Link>
      )}
      {bridge && (
        <Link href="/docs/bridge" title={copy.badges.custodialBridgeTitle} data-testid="badge-custodial" className="inline-flex min-h-11 items-center">
          <Badge tone="ember" dot>
            {copy.badges.custodialBridge}
          </Badge>
        </Link>
      )}
    </div>
  );
}
