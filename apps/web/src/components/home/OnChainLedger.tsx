import { launchCopy } from "@/config";
import { StatusLine, type StatusTone } from "../ui/StatusLine";

const O = launchCopy.home.onChain;

/** "What happens on chain" under the Launch widget: what a launch makes public and where the money goes. */
export function OnChainLedger() {
  return (
    <section aria-labelledby="onchain-title" data-testid="home-onchain">
      <h2 id="onchain-title" className="type-label text-lichen">
        {O.title}
      </h2>
      <dl className="mt-2 divide-y divide-seam border-y border-seam">
        {O.rows.map((r) => (
          <div key={r.key} className="grid gap-x-6 gap-y-0.5 py-2.5 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <dt className="type-label text-lichen">{r.label}</dt>
            <dd>
              <StatusLine tone={r.tone as StatusTone} as="span" className="type-small text-bone">
                {r.value}
              </StatusLine>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
