import { launchCopy } from "@/config";
import { formatDuration, formatInteger } from "@/lib/format";
import { TREE, TREE_GEOM, leafToRoot, subtreePath, treeTopPath } from "./model";

const K = launchCopy.home.hold;

/**
 * S3's picture: the vault's key tree drawn from the WOTS+ constants. LEAVES one-time keys as a fringe of ticks under
 * a binary Merkle tree of height H_TREE; one leaf (an example, said so) drawn as used, with its path to the root and
 * one of its hash chains beside it. The numbers are annotations on the parts they describe, not a stat row. Static:
 * the tree is drawn, not animated.
 */
export function KeyTree() {
  const top = TREE.height - TREE_GEOM.subtreeLevels;
  const sub = subtreePath();
  const topY = top * TREE_GEOM.row;
  const leafY = TREE.height * TREE_GEOM.row;
  const H = leafY + TREE_GEOM.tick;
  const keys = formatInteger(TREE.leaves);
  const leafPct = ((TREE.burnedLeaf * 2 + 1 + 2) / (TREE_GEOM.width + 4)) * 100;
  const notes = [
    { key: "sig", text: K.signatures(TREE.signers) },
    { key: "exit", text: K.exit(formatDuration(TREE.exitDelaySec)) },
  ];
  return (
    <figure className="mt-10 md:mt-12" data-testid="home-keytree">
      <div className="relative">
        {/* Upper corners of the triangle: the two rules the tree is for. */}
        <p className="type-small absolute top-0 left-0 hidden max-w-[19rem] text-bone md:block">{notes[0]!.text}</p>
        <p className="type-small absolute top-0 right-0 hidden max-w-[17rem] text-right text-bone md:block">{notes[1]!.text}</p>
        <p className="type-small absolute top-0 left-[calc(50%+0.875rem)] z-[1] hidden max-w-[15rem] bg-sable pr-2 text-lichen md:block">{K.root}</p>

        <svg
          role="img"
          aria-label={K.treeLabel(keys, TREE.height)}
          viewBox={`-2 -6 ${TREE_GEOM.width + 4} ${H + 8}`}
          preserveAspectRatio="none"
          className="block h-44 w-full md:h-[17rem]"
        >
          <defs>
            <g id="kt-sub">
              <path d={sub.edges} className="fill-none stroke-rule" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              <path d={sub.ticks} className="fill-none stroke-lichen" strokeWidth={0.75} vectorEffect="non-scaling-stroke" />
            </g>
          </defs>
          <path d={treeTopPath()} className="fill-none stroke-rule" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          {Array.from({ length: 2 ** top }, (_, j) => (
            <use key={j} href="#kt-sub" x={j * sub.width} y={topY} />
          ))}
          <path d={leafToRoot(TREE.burnedLeaf)} className="fill-none stroke-bone" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          <path
            d={`M${TREE.burnedLeaf * 2 + 1} ${leafY}v${TREE_GEOM.tick}`}
            className="fill-none stroke-ember"
            strokeWidth={3}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {/* The root, and the used leaf at the bottom of its path. */}
        <span aria-hidden className="absolute top-0 left-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-bone" />
        <span aria-hidden className="absolute bottom-0 size-2.5 -translate-x-1/2 translate-y-1/2 bg-ember" style={{ left: `${leafPct}%` }} />
      </div>

      <div className="mt-4 grid gap-x-10 gap-y-5 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <p className="type-small flex items-baseline gap-2 text-bone">
            <span aria-hidden className="size-2 shrink-0 translate-y-[-1px] bg-ember" />
            {K.burned(TREE.burnedLeaf)}
          </p>
          {/* One WOTS+ chain of the used key: STEPS hash steps from its secret end to its public end. */}
          <div className="mt-3 flex items-center gap-3">
            <span className="type-label text-lichen">{K.chainFrom}</span>
            <ol aria-label={K.chain(TREE.chains, TREE.steps, TREE.w)} className="flex min-w-0 items-center">
              {Array.from({ length: TREE.steps + 1 }, (_, i) => (
                <li key={i} className="flex items-center">
                  {i > 0 && <span aria-hidden className="h-px w-2 bg-rule sm:w-3.5" />}
                  <span aria-hidden className={i === 0 || i === TREE.steps ? "size-2.5 bg-bone" : "size-2 border border-lichen"} />
                </li>
              ))}
            </ol>
            <span className="type-label text-lichen">{K.chainTo}</span>
          </div>
          <p className="type-small mt-2 text-lichen">{K.chain(TREE.chains, TREE.steps, TREE.w)}</p>
        </div>
        <p className="type-small text-lichen md:text-right">{K.leaves(keys)}</p>
      </div>

      {/* Phones: the annotations stack under the tree. */}
      <ul className="mt-5 divide-y divide-seam border-y border-seam md:hidden">
        <li className="type-small py-2.5 text-lichen">{K.root}</li>
        {notes.map((n) => (
          <li key={n.key} className="type-small py-2.5 text-bone">
            {n.text}
          </li>
        ))}
      </ul>

      <figcaption className="type-small mt-5 text-lichen">
        <a href={K.sourceUrl} target="_blank" rel="noreferrer noopener" className="underline-offset-2 hover:underline">
          {K.source}
        </a>
      </figcaption>
    </figure>
  );
}
