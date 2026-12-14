import { copy } from "@/config";
import { activeChainConfig } from "@/lib/chains";

/** Honest empty state for any contract-backed view when deployments/<chainId>.json has no entry. */
export function NotDeployed({ contracts }: { contracts: string[] }) {
  return (
    <section aria-labelledby="nd-title" className="card relative overflow-hidden p-6 md:p-8">
      <DoorAjar className="pointer-events-none absolute -right-6 -bottom-8 h-48 w-auto opacity-[0.12] md:h-60" />
      <p className="eyebrow mb-3">{activeChainConfig.name}</p>
      <h2 id="nd-title" className="font-display text-2xl text-bone md:text-3xl">
        {copy.notDeployed.title}
      </h2>
      <p className="mt-2 max-w-xl text-ash">{copy.notDeployed.body(activeChainConfig.name)}</p>
      <p className="mt-1 max-w-xl text-ash">{copy.notDeployed.noFake}</p>
      {contracts.length > 0 && (
        <div className="mt-5">
          <p className="text-xs uppercase tracking-[0.14em] text-ash">{copy.notDeployed.contracts}</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {contracts.map((c) => (
              <li key={c} className="rounded-lg border border-seam bg-stone px-2.5 py-1 font-mono text-xs text-bone">
                {c}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function DoorAjar({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 160" className={className} aria-hidden>
      <path d="M20 156V58a40 40 0 0 1 80 0v98" fill="none" stroke="var(--bone)" strokeWidth="2" />
      <path d="M60 18v138" stroke="var(--gild)" strokeWidth="2" strokeDasharray="2 5" />
      <path d="M60 156V40l34 10v106z" fill="var(--stone)" stroke="var(--bone)" strokeWidth="2" />
      <path d="M60 40l-6 116" stroke="var(--gild)" strokeWidth="2.5" />
    </svg>
  );
}
