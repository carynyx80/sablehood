import { copy, governCopy } from "@/config";
import Link from "next/link";
import { TrustTable } from "@/components/landing/TrustTable";
import { Badge } from "@/components/ui/Badge";
import { CopyButton } from "@/components/ui/CopyButton";
import { NotDeployed } from "@/components/ui/NotDeployed";
import { PageHeader } from "@/components/ui/PageHeader";
import { SourceTag } from "@/components/ui/SourceTag";
import { IconExternal } from "@/components/icons";
import { activeChainConfig, explorerAddressUrl } from "@/lib/chains";
import { EXPECTED_CONTRACTS, getDeployment } from "@/lib/deployments";
import { shortAddress } from "@/lib/format";
import { pageMeta } from "@/lib/metadata";
import { currentStage, gateOpen, requireGate } from "@/lib/stage";

export const metadata = pageMeta("contracts", "/contracts");

export default function ContractsPage() {
  requireGate(1);
  const deployment = getDeployment();
  const c = copy.contracts;
  return (
    <>
      <PageHeader title={c.title} lead={c.lead} />
      {!deployment && <NotDeployed contracts={EXPECTED_CONTRACTS.filter((g) => gateOpen(g.stage)).flatMap((g) => g.names)} />}

      <div className="mt-8 grid gap-6">
        {EXPECTED_CONTRACTS.map((group) => {
          const live = gateOpen(group.stage, currentStage);
          return (
            <section key={group.stage} className="card overflow-hidden" aria-labelledby={`stage-${group.stage}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-seam px-5 py-4">
                <h2 id={`stage-${group.stage}`} className="font-display text-2xl text-bone">
                  {c.expectedByStage(group.stage)}
                </h2>
                {!live && <Badge>{c.stageNotLive}</Badge>}
              </div>
              <ul className="divide-y divide-seam">
                {group.names.map((name) => {
                  const d = deployment?.contracts[name];
                  return (
                    <li key={name} className="flex min-h-14 flex-col justify-center gap-1 px-5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <span className="min-w-0 truncate font-mono text-sm text-bone">{name}</span>
                      {d ? (
                        <span className="flex items-center gap-1">
                          <a
                            href={explorerAddressUrl(d.address)}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex min-h-11 items-center gap-1 font-mono text-sm text-bone underline decoration-rule underline-offset-4 hover:decoration-gild"
                          >
                            {shortAddress(d.address)} <IconExternal width={12} height={12} />
                          </a>
                          <CopyButton value={d.address} />
                        </span>
                      ) : (
                        <span>
                          <Badge>{c.notDeployedCell}</Badge>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      <section className="mt-10" aria-labelledby="explorer">
        <h2 id="explorer" className="sr-only">
          {activeChainConfig.name}
        </h2>
        {!activeChainConfig.explorer.verified && <p className="mb-2 text-sm text-lichen">{c.explorerUnverified}</p>}
        <SourceTag s={activeChainConfig.explorer} />
        {deployment?.commit && (
          <p className="mt-3 font-mono text-xs text-lichen">
            {c.commit}: {deployment.commit}
          </p>
        )}
      </section>

      <section className="mt-12" aria-labelledby="who">
        <h2 id="who" className="font-display text-[1.9rem] leading-tight text-bone md:text-[2.2rem]">
          {c.whoTitle}
        </h2>
        <p className="mt-2 mb-6 max-w-2xl text-lichen">{c.whoNote}</p>
        <TrustTable />
      </section>

      <section className="mt-12" aria-labelledby="queue">
        <h2 id="queue" className="font-display text-[1.9rem] leading-tight text-bone md:text-[2.2rem]">
          {c.governorQueue}
        </h2>
        {deployment?.contracts.SableGovernor ? (
          <div className="card mt-6 flex flex-col gap-4 p-5 md:flex-row md:items-center md:justify-between md:p-6">
            <div className="min-w-0">
              <p className="type-label text-lichen">{c.governorAt}</p>
              <p className="mt-1.5 max-w-2xl text-[0.94rem] leading-relaxed text-lichen">{c.governorQueueNote}</p>
              <Link href="/govern" className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-bone underline decoration-gild decoration-2 underline-offset-4" data-testid="govern-link">
                {governCopy.link}
              </Link>
            </div>
            <span className="flex shrink-0 items-center gap-1">
              <a
                href={explorerAddressUrl(deployment.contracts.SableGovernor.address)}
                target="_blank"
                rel="noreferrer noopener"
                title={c.openExplorer}
                className="inline-flex min-h-11 items-center gap-1 font-mono text-sm text-bone underline decoration-rule underline-offset-4 hover:decoration-gild"
              >
                {shortAddress(deployment.contracts.SableGovernor.address)} <IconExternal width={12} height={12} />
              </a>
              <CopyButton value={deployment.contracts.SableGovernor.address} />
            </span>
          </div>
        ) : (
          <p className="mt-2 text-lichen">{c.governorPending}</p>
        )}
      </section>
    </>
  );
}
