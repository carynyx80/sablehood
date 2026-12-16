"use client";

import { H_TREE, LEAVES } from "@sablehood/wots";
import { risk, vaultCopy } from "@/config";
import { WalletButton } from "@/components/shell/WalletButton";
import { Panel } from "@/components/ui/Panel";

const c = vaultCopy.intro;
const EXIT_DAYS = Math.round(risk.vault.exitDelay / 86_400);

/**
 * The small key-tree glyph: the root at the top, four levels of the tree drawn, then a fringe of 64 ticks standing
 * for the 1,024 one-time keys (one tick per 16 keys). One tick is marked spent. Drawn from the constants, not a picture.
 */
function KeyTreeGlyph() {
  const levels = 4;
  const width = 256;
  const top = 28;
  const step = 22;
  const nodes: { x: number; y: number; px?: number; py?: number }[] = [];
  for (let d = 0; d <= levels; d++) {
    const count = 2 ** d;
    for (let i = 0; i < count; i++) {
      const x = ((i + 0.5) / count) * width;
      const y = top + d * step;
      const parent = d === 0 ? undefined : { px: ((Math.floor(i / 2) + 0.5) / 2 ** (d - 1)) * width, py: top + (d - 1) * step };
      nodes.push({ x, y, ...parent });
    }
  }
  const fringeY = top + levels * step + 14;
  const ticks = 64;
  const spent = 5;
  return (
    <figure className="min-w-0">
      <svg viewBox={`0 0 ${width} ${fringeY + 34}`} className="h-auto w-full max-w-[22rem]" role="img" aria-label={c.glyph(LEAVES, H_TREE)}>
        {nodes.map((n, i) =>
          n.px === undefined ? null : <line key={`l${i}`} x1={n.px} y1={n.py} x2={n.x} y2={n.y} stroke="var(--color-rule)" strokeWidth={1} />,
        )}
        {nodes
          .filter((n) => n.y === top + levels * step)
          .map((n, i) => (
            <line key={`f${i}`} x1={n.x} y1={n.y} x2={n.x} y2={fringeY - 4} stroke="var(--color-seam)" strokeWidth={1} />
          ))}
        {Array.from({ length: ticks }, (_, i) => {
          const x = ((i + 0.5) / ticks) * width;
          return <line key={`t${i}`} x1={x} y1={fringeY} x2={x} y2={fringeY + 12} stroke={i === spent ? "var(--color-ember)" : "var(--color-lichen)"} strokeWidth={i === spent ? 2 : 1} />;
        })}
        <circle cx={width / 2} cy={top} r={5} fill="var(--color-frost)" />
        <text x={width / 2} y={top - 12} fill="var(--color-lichen)" fontSize={10} fontFamily="var(--font-sans)" textAnchor="middle">
          {c.root}
        </text>
        <text x={((spent + 0.5) / ticks) * width} y={fringeY + 26} fill="var(--color-ember)" fontSize={10} fontFamily="var(--font-sans)" textAnchor="start">
          {c.spent}
        </text>
        <text x={width} y={fringeY + 26} fill="var(--color-lichen)" fontSize={10} fontFamily="var(--font-sans)" textAnchor="end">
          {c.keys(LEAVES)}
        </text>
      </svg>
    </figure>
  );
}

/**
 * /vault before a wallet is connected (DESIGN.md section 5): the two-signature rule as a register beside the key-tree
 * glyph, and the screen's one lime action, Connect wallet.
 */
/** `action` false: another connect button already leads the screen (the portfolio), so this one says it in words. */
export function VaultIntro({ action = true }: { action?: boolean }) {
  const rows = [
    { k: c.walletKey, v: c.walletKeyBody },
    { k: c.hashKey, v: c.hashKeyBody(LEAVES) },
    { k: c.exit, v: c.exitBody(EXIT_DAYS) },
  ];
  return (
    <Panel title={c.title} testId="vault-connect">
      <div className="grid gap-8 lg:grid-cols-12 lg:items-start">
        <div className="min-w-0 lg:col-span-7">
          <p className="type-body max-w-[60ch] text-lichen">{c.lead}</p>
          <dl className="mt-5 divide-y divide-seam border-y border-seam">
            {rows.map((r) => (
              <div key={r.k} className="grid gap-1 py-3 sm:grid-cols-[10rem_1fr] sm:gap-6">
                <dt className="type-label pt-0.5 text-bone">{r.k}</dt>
                <dd className="type-small text-lichen">{r.v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-6">
            {action ? <WalletButton /> : <p className="type-small text-lichen">{vaultCopy.wallet.connect}</p>}
          </div>
        </div>
        <div className="min-w-0 lg:col-span-5 lg:pt-2">
          <KeyTreeGlyph />
        </div>
      </div>
    </Panel>
  );
}
