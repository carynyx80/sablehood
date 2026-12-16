import { launchCopy } from "@/config";
import { formatBtc, formatInteger } from "@/lib/format";
import { Badge } from "../ui/Badge";
import { cx } from "../ui/cx";
import type { Ledger } from "./model";

const T = launchCopy.home.trade;

/** A signed amount of sats on the register's digit grid, BTC beneath. The sign is the shape; colour repeats it. */
function Entry({ sats, signed = true, memo = false, total = false }: { sats: bigint; signed?: boolean; memo?: boolean; total?: boolean }) {
  const sign = !signed || sats === 0n ? "" : sats > 0n ? "+" : "";
  const tone = memo ? "text-lichen" : !signed ? "text-bone" : sats > 0n ? "text-rise" : sats < 0n ? "text-ember" : "text-bone";
  return (
    <span className="inline-flex flex-col items-end">
      <span className="whitespace-nowrap">
        <span className={cx(total ? "type-figure-lg" : "type-figure", tone)}>{`${sign}${formatInteger(sats)}`}</span>
        <span className="type-small ml-1.5 text-lichen">{T.unit}</span>
      </span>
      <span className="mt-0.5 font-mono text-[0.75rem] leading-4 text-lichen [font-stretch:100%]">{formatBtc(sats)}</span>
    </span>
  );
}

function Row({ label, children, total = false }: { label: string; children: React.ReactNode; total?: boolean }) {
  return (
    <div className={cx("flex min-h-14 items-baseline justify-between gap-4 py-3", total && "border-t border-rule")}>
      <dt className={cx("type-label", total ? "text-bone" : "text-lichen")}>{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

/**
 * S4's picture: a T-account for one example position. Trader on the left, pool on the right, mirrored row for row:
 * what the trader gains, the pool pays. Computed with @sablehood/perps-math from the stated inputs and labelled
 * Example. Stacks into two ruled blocks on phones.
 */
export function PoolLedger({ ledger, inputs }: { ledger: Ledger; inputs: string }) {
  const { trader, pool } = ledger;
  return (
    <figure data-testid="home-ledger">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <Badge tone="lamp">{T.example}</Badge>
        <p className="type-small max-w-[80ch] text-lichen">{inputs}</p>
      </div>
      <div aria-label={T.ledgerLabel} role="group" className="mt-6 grid border-t-2 border-bone md:grid-cols-2">
        <section aria-labelledby="ledger-trader" className="md:border-r md:border-rule md:pr-8">
          <h3 id="ledger-trader" className="type-h3 border-b border-seam py-3 text-bone">
            {T.trader}
          </h3>
          <dl className="divide-y divide-seam">
            <Row label={T.rows.margin}>
              <Entry sats={trader.margin} signed={false} />
            </Row>
            <Row label={T.rows.fees}>
              <Entry sats={trader.fees} />
            </Row>
            <Row label={T.rows.pnl}>
              <Entry sats={trader.pnl} />
            </Row>
            <Row label={T.rows.returned} total>
              <Entry sats={trader.returned} signed={false} total />
            </Row>
          </dl>
        </section>
        <section aria-labelledby="ledger-pool" className="mt-8 border-t-2 border-bone md:mt-0 md:border-t-0 md:pl-8">
          <h3 id="ledger-pool" className="type-h3 border-b border-seam py-3 text-bone">
            {T.pool}
          </h3>
          <dl className="divide-y divide-seam">
            <Row label={T.rows.reserved}>
              <Entry sats={pool.reserved} signed={false} memo />
            </Row>
            <Row label={T.rows.feeShare(`${Number(pool.lpShareBps) / 100} %`)}>
              <Entry sats={pool.feeShare} />
            </Row>
            <Row label={T.rows.pays}>
              <Entry sats={pool.pays} />
            </Row>
            <Row label={T.rows.net} total>
              <Entry sats={pool.net} total />
            </Row>
          </dl>
        </section>
      </div>
      <figcaption className="type-small mt-4 text-lichen">{T.source}</figcaption>
    </figure>
  );
}
