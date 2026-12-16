"use client";

import { launchCopy } from "@/config";
import { usePersistedState } from "@/hooks/useLocalStorage";

const G = launchCopy.home.guide;
const KEY = "home:launch-guide";

/**
 * The three-step guide above the Launch widget (DESIGN.md section 11). Dismissible; "Hide" is remembered in this
 * browser, and a small link brings it back. Shown by default, so a page without JavaScript keeps it.
 */
export function LaunchGuide() {
  const [state, setState] = usePersistedState<"shown" | "hidden">(KEY, "shown");
  if (state === "hidden") {
    return (
      <button type="button" onClick={() => setState("shown")} className="type-label w-fit text-lichen hover:text-bone" data-testid="launch-guide-show">
        <span className="u-draw">{G.show}</span>
      </button>
    );
  }
  return (
    <section aria-labelledby="launch-guide-title" className="border-y border-seam py-4" data-testid="launch-guide">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="launch-guide-title" className="type-h3 text-bone">
          {G.title}
        </h2>
        <button type="button" onClick={() => setState("hidden")} className="type-label -my-2 min-h-11 px-1 text-lichen hover:text-bone md:min-h-0">
          <span className="u-draw">{G.hide}</span>
        </button>
      </div>
      <ol className="mt-3 grid gap-x-6 gap-y-3 md:grid-cols-3">
        {G.steps.map((s, i) => (
          <li key={s.title} className="min-w-0">
            <p className="flex items-baseline gap-2.5">
              <span className="type-figure text-lichen">{G.step(i + 1, G.steps.length)}</span>
              <span className="text-[0.9375rem] font-semibold text-bone">{s.title}</span>
            </p>
            <p className="type-small mt-1 text-lichen">{s.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
