import Link from "next/link";
import { launchCopy } from "@/config";
import { formatInteger, shortAddress } from "@/lib/format";
import { ContractStub } from "../ui/Provenance";
import { StatusLine } from "../ui/StatusLine";
import { cx } from "../ui/cx";
import type { RegisterEntry } from "./model";
import { RegisterMotion } from "./RegisterMotion";

const H = launchCopy.home;

/** Share of the axis width the deployed blocks span; the rest is the dashed run to parts not deployed. */
const DEPLOYED_SPAN = 0.66;
/** Width a marker's label needs on the axis, as a share of the axis, before the next label must drop a lane. */
const LABEL_SHARE = 0.16;
/** Height of one label lane under the axis, in rem. */
const LANE = 3.25;

interface Placed {
  entry: RegisterEntry;
  x: number;
  lane: number;
}

/** Places each marker at its block and drops crowded labels to the next lane (Provide and Trade are 61 blocks apart). */
function place(entries: RegisterEntry[]): { placed: Placed[]; span: number } {
  const deployed = entries.filter((e) => e.at !== null);
  const pending = entries.filter((e) => e.at === null);
  const span = pending.length ? DEPLOYED_SPAN : 1;
  const laneEnd: number[] = [];
  const placed: Placed[] = [];
  const put = (entry: RegisterEntry, x: number) => {
    let lane = 0;
    while (laneEnd[lane] !== undefined && x < laneEnd[lane]!) lane++;
    laneEnd[lane] = x + LABEL_SHARE;
    placed.push({ entry, x, lane });
  };
  for (const e of deployed) put(e, e.at! * span);
  pending.forEach((e, i) => put(e, Math.min(span + 0.18 + i * LABEL_SHARE, 1 - LABEL_SHARE)));
  return { placed, span };
}

/**
 * S2: the deployment register. On a real block-height axis (desktop), each part sits at the block its contract was
 * deployed, in the order the chain deployed them; a part with no deployment sits past the dashed end, marked not
 * deployed. Below, the register itself: one ruled row per part with its contract, block and state. On phones the
 * axis becomes a rail down the left edge of the rows. Live or not comes from the deployment record only.
 */
export function DeploymentRegister({ entries, ticks, caption }: { entries: RegisterEntry[]; ticks: number[]; caption: string }) {
  const { placed, span } = place(entries);
  const hasAxis = placed.some((p) => p.entry.at !== null);
  const lanes = Math.max(1, ...placed.map((p) => p.lane + 1));
  const pendingX = placed.filter((p) => p.entry.at === null).map((p) => p.x);
  const firstPending = entries.findIndex((e) => e.at === null);

  return (
    <RegisterMotion>
      <figure>
        {hasAxis && (
          <div aria-hidden className="relative hidden md:block" style={{ height: `${2.75 + lanes * LANE}rem` }}>
            {/* The axis: linear in block height across the deployed span. */}
            <span className="reg-axis absolute top-4 left-0 h-[2px] origin-left bg-bone" style={{ width: `${span * 100}%` }} />
            {pendingX.length > 0 && (
              <span
                className="absolute top-4 h-0 border-t-2 border-dashed border-rule"
                style={{ left: `${span * 100}%`, right: `${(1 - Math.max(...pendingX)) * 100}%` }}
              />
            )}
            {ticks.map((t) => (
              <span key={t} className="absolute top-[1.125rem] h-1.5 w-px bg-rule" style={{ left: `${t * span * 100}%` }} />
            ))}
            {placed.map(({ entry, x, lane }) => {
              const pending = entry.at === null;
              return (
                <div key={entry.key} className="absolute top-4" style={{ left: `${x * 100}%` }}>
                  <span
                    className="reg-mark absolute top-0 left-0 w-px origin-top bg-rule"
                    style={{ height: `${1 + lane * LANE}rem` }}
                    data-at={entry.at ?? undefined}
                  />
                  <span
                    className={cx(
                      "reg-mark absolute -top-[5px] -left-[5px] size-3 rounded-full",
                      pending ? "border-2 border-rule bg-sable" : "bg-gild",
                    )}
                    data-at={entry.at ?? undefined}
                  />
                  <span className="absolute left-2.5 whitespace-nowrap" style={{ top: `${0.5 + lane * LANE}rem` }}>
                    <span className="block text-[1.0625rem] leading-6 font-semibold text-bone">{entry.name}</span>
                    <span className="type-machine block text-lichen">
                      {entry.block === null ? H.notDeployed : formatInteger(entry.block)}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <ol data-testid="home-suite" className="border-b border-seam">
          {entries.map((e, i) => {
            const pending = e.at === null;
            const isLast = i === entries.length - 1;
            const dashedNext = pending || i + 1 === firstPending;
            return (
              <li
                key={e.key}
                className="relative grid gap-x-8 gap-y-2 border-t border-seam py-5 pl-8 md:grid-cols-[9rem_17rem_minmax(0,1fr)_8rem] md:items-baseline md:pl-0"
              >
                {/* Phone rail: a segment from this row's dot to the next one, dashed into parts not deployed. */}
                {!isLast && (
                  <span
                    aria-hidden
                    className={cx(
                      "reg-rail absolute top-[2.2rem] -bottom-[2.2rem] left-[5px] origin-top md:hidden",
                      dashedNext ? "border-l-2 border-dashed border-rule" : "w-[2px] bg-bone",
                    )}
                    data-dashed={dashedNext || undefined}
                  />
                )}
                <span
                  aria-hidden
                  className={cx(
                    "reg-mark-m absolute top-[1.85rem] left-0 size-3 rounded-full md:hidden",
                    pending ? "border-2 border-rule bg-sable" : "bg-gild",
                  )}
                  data-at={e.at ?? undefined}
                />
                <Link href={e.href} data-testid={`suite-${e.key}`} className="type-h2 w-fit text-bone">
                  <span className="u-draw">{e.name}</span>
                </Link>
                <div className="min-w-0">
                  {e.block !== null ? (
                    <p className="type-figure text-bone">{formatInteger(e.block)}</p>
                  ) : (
                    <p className="type-small text-lichen">{H.notDeployed}</p>
                  )}
                  <div className="type-machine mt-0.5 text-lichen">
                    {e.address ? (
                      <ContractStub name={e.contract} address={e.address} />
                    ) : (
                      <span className="inline-flex flex-wrap items-baseline gap-x-2">
                        <span className="font-sans text-[0.8125rem] [font-stretch:100%]">{e.predicted ? `${e.contract}, ${H.predicted}` : e.contract}</span>
                        {e.predicted && <span>{shortAddress(e.predicted, 6, 4)}</span>}
                      </span>
                    )}
                  </div>
                </div>
                <p className="type-small max-w-[58ch] text-lichen md:text-[0.9375rem]">{e.line}</p>
                <StatusLine tone={e.live ? "gild" : "neutral"} className={cx("type-label", e.live ? "text-bone" : "text-lichen")}>
                  {e.live ? H.live : H.notLive}
                </StatusLine>
              </li>
            );
          })}
        </ol>
        <figcaption className="type-small mt-4 max-w-[90ch] text-lichen">{caption}</figcaption>
      </figure>
    </RegisterMotion>
  );
}
