import { copy } from "@/config";
import { activeChainConfig } from "@/lib/chains";

/** Honest empty state for any contract-backed view when deployments/<chainId>.json has no entry. */
export function NotDeployed({ contracts }: { contracts: string[] }) {
  return (
    <section aria-labelledby="nd-title" className="card p-6 md:p-10">
      <p className="type-label mb-3 inline-flex items-center gap-2 text-lichen">
        <span className="size-1.5 rounded-full bg-lamp" aria-hidden />
        {activeChainConfig.name}
      </p>
      <h2 id="nd-title" className="max-w-xl font-display text-[1.75rem] leading-tight text-bone md:text-[2.25rem]">
        {copy.notDeployed.title}
      </h2>
      <p className="mt-3 max-w-xl text-lichen">{copy.notDeployed.body(activeChainConfig.name)}</p>
      <p className="mt-1 max-w-xl text-lichen">{copy.notDeployed.noFake}</p>
      {contracts.length > 0 && (
        <div className="mt-6 border-t border-seam pt-4">
          <p className="type-label text-lichen">{copy.notDeployed.contracts}</p>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
            {contracts.map((c) => (
              <li key={c} className="font-mono text-sm text-bone">
                {c}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** A door left open: flat shapes, lime door leaf on a raised panel. */
export function DoorAjar({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 160" className={className} aria-hidden>
      <path d="M20 156V58a40 40 0 0 1 80 0v98z" fill="var(--color-peat)" />
      <path d="M60 156V40l34 10v106z" fill="var(--color-gild)" />
      <circle cx="84" cy="104" r="3" fill="var(--color-ink)" />
    </svg>
  );
}
