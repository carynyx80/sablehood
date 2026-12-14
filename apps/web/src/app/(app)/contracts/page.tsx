import { copy } from "@/config";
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
              <ul className="divide-y divide-[#ffffff12]">
                {group.names.map((name) => {
                  const d = deployment?.contracts[name];
                  return (
                    <li key={name} className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <span className="font-mono text-sm text-bone">{name}</span>
                      {d ? (
                        <span className="flex items-center gap-1">
                          <a
                            href={explorerAddressUrl(d.address)}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex min-h-11 items-center gap-1 font-mono text-sm text-gild"
                          >
                            {shortAddress(d.address)} <IconExternal width={12} height={12} />
                          </a>
                          <CopyButton value={d.address} />
                        </span>
                      ) : (
                        <span className="text-sm text-ash">{c.notDeployedCell}</span>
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
        {!activeChainConfig.explorer.verified && <p className="mb-2 text-sm text-ash">{c.explorerUnverified}</p>}
        <SourceTag s={activeChainConfig.explorer} />
        {deployment?.commit && (
          <p className="mt-3 font-mono text-xs text-ash">
            {c.commit}: {deployment.commit}
          </p>
        )}
      </section>

      <section className="mt-12" aria-labelledby="who">
        <h2 id="who" className="font-display text-3xl text-bone">
          {c.whoTitle}
        </h2>
        <p className="mt-2 mb-6 max-w-2xl text-ash">{c.whoNote}</p>
        <TrustTable />
      </section>

      <section className="mt-12" aria-labelledby="queue">
        <h2 id="queue" className="font-display text-3xl text-bone">
          {c.governorQueue}
        </h2>
        {!deployment?.contracts.SableGovernor && <p className="mt-2 text-ash">{c.governorPending}</p>}
      </section>
    </>
  );
}
