import Link from "next/link";
import { bridgeCopy } from "@/config";

/** Section 6.1 honest framing, at the top of /bridge. */
export function BridgeFraming() {
  const f = bridgeCopy.framing;
  const items = [
    { t: f.custodyTitle, b: f.custody, tone: "border-l-ember" },
    { t: f.contractsTitle, b: f.contracts, tone: "border-l-frost" },
    { t: f.payoutsTitle, b: f.payouts, tone: "border-l-frost" },
    { t: f.reservesTitle, b: f.reserves, tone: "border-l-gild" },
  ];
  return (
    <section aria-labelledby="bridge-framing" className="card mb-6 p-5 md:p-6" data-testid="bridge-framing">
      <h2 id="bridge-framing" className="font-display text-2xl text-bone">
        {f.title}
      </h2>
      <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2">
        {items.map((i) => (
          <li key={i.t} className={`rounded-2xl border border-transparent border-l-[3px] ${i.tone} bg-stone/70 px-4 py-3`}>
            <p className="text-sm font-medium text-bone">{i.t}</p>
            <p className="mt-1 text-sm leading-relaxed text-ash">{i.b}</p>
          </li>
        ))}
      </ul>
      <p className="mt-4 flex flex-wrap gap-4 text-sm">
        <Link href="/docs/bridge" className="inline-flex min-h-11 items-center text-gild underline-offset-4 hover:underline sm:min-h-0">
          {f.readMore}
        </Link>
        <Link href="/reserves" className="inline-flex min-h-11 items-center text-gild underline-offset-4 hover:underline sm:min-h-0">
          {f.seeReserves}
        </Link>
      </p>
    </section>
  );
}
