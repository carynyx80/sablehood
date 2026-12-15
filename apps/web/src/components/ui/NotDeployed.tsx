import { copy } from "@/config";
import { activeChainConfig } from "@/lib/chains";

/** Honest empty state for any contract-backed view when deployments/<chainId>.json has no entry. */
export function NotDeployed({ contracts }: { contracts: string[] }) {
  return (
    <section aria-labelledby="nd-title" className="card wash relative overflow-hidden p-6 md:p-10">
      <DoorAjar className="pointer-events-none absolute -right-4 -bottom-6 h-44 w-auto opacity-90 max-sm:opacity-40 md:right-8 md:h-56" />
      <p className="eyebrow mb-3 inline-flex items-center gap-2"><span className="size-1.5 rounded-full bg-lamp" aria-hidden />{activeChainConfig.name}</p>
      <h2 id="nd-title" className="max-w-xl font-display text-[1.75rem] leading-tight text-bone md:text-[2.2rem]">
        {copy.notDeployed.title}
      </h2>
      <p className="mt-3 max-w-xl text-ash">{copy.notDeployed.body(activeChainConfig.name)}</p>
      <p className="mt-1 max-w-xl text-ash">{copy.notDeployed.noFake}</p>
      {contracts.length > 0 && (
        <div className="mt-5">
          <p className="font-mono text-[0.7rem] uppercase tracking-[0.14em] text-ash">{copy.notDeployed.contracts}</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {contracts.map((c) => (
              <li key={c} className="rounded-full border border-seam bg-sable/80 px-3 py-1 font-mono text-xs text-bone backdrop-blur">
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
      <circle cx="98" cy="30" r="10" fill="none" stroke="var(--gild)" strokeOpacity="0.6" strokeWidth="1.5" />
      <circle cx="98" cy="30" r="3.5" fill="var(--gild)" />
      <path d="M20 156V58a40 40 0 0 1 80 0v98z" fill="var(--color-gild-soft)" />
      <path d="M20 156V58a40 40 0 0 1 80 0v98" fill="none" stroke="var(--gild)" strokeOpacity="0.35" strokeWidth="1.5" />
      <path d="M60 18v138" stroke="var(--gild)" strokeOpacity="0.5" strokeWidth="1.5" strokeDasharray="2 5" />
      <path d="M60 156V40l34 10v106z" fill="var(--pelt)" stroke="var(--gild)" strokeOpacity="0.45" strokeWidth="1.5" />
      <path d="M60 40l-6 116" stroke="var(--gild)" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}
