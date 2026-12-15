import { copy } from "@/config";
import { IconCheck } from "../icons";
import { cx } from "../ui/cx";

const BURNED = new Set([1, 6, 11]);

/**
 * Hero illustration: the hold as a soft arched door with a light seam and keyhole, a warm sun behind it, and
 * floating cards for the two signatures every withdrawal needs. Decorative; no data.
 */
export function HeroArt({ className }: { className?: string }) {
  const L = copy.landing.locks;
  return (
    <div className={cx("relative mx-auto aspect-[11/12] w-full max-w-[520px]", className)} aria-hidden>
      <div className="absolute inset-[6%] rounded-full bg-lilac blur-3xl" />
      <div className="absolute top-[4%] right-[2%] size-[42%] rounded-full bg-sky blur-2xl" />
      <svg viewBox="0 0 440 480" className="relative h-full w-full">
        <defs>
          <linearGradient id="hero-arch" x1="120" y1="60" x2="330" y2="470" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="var(--color-gild-light)" />
            <stop offset=".55" stopColor="var(--color-gild)" />
            <stop offset="1" stopColor="var(--color-gild-deep)" />
          </linearGradient>
          <linearGradient id="hero-sheen" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--color-pelt)" stopOpacity=".55" />
            <stop offset=".5" stopColor="var(--color-pelt)" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="hero-sun" cx=".4" cy=".35" r=".7">
            <stop offset="0" stopColor="var(--color-butter)" />
            <stop offset="1" stopColor="var(--color-sun)" />
          </radialGradient>
        </defs>
        <circle cx="318" cy="118" r="70" fill="url(#hero-sun)" />
        <ellipse cx="220" cy="462" rx="150" ry="12" fill="var(--color-gild)" opacity=".12" />
        <path d="M110 456V196a110 110 0 0 1 220 0v260z" fill="url(#hero-arch)" />
        <path d="M110 456V196a110 110 0 0 1 220 0v260z" fill="url(#hero-sheen)" />
        <path d="M132 456V200a88 88 0 0 1 176 0v256" fill="none" stroke="var(--color-pelt)" strokeOpacity=".22" strokeWidth="1.5" />
        <path d="M220 116v118M220 300v156" stroke="var(--color-pelt)" strokeWidth="5" strokeLinecap="round" />
        <circle cx="220" cy="262" r="13" fill="var(--color-pelt)" />
        <path d="M213 268l-4 26h22l-4-26z" fill="var(--color-pelt)" />
      </svg>

      <div className="float-soft absolute top-[30%] -left-[2%] flex items-center gap-2.5 rounded-2xl border border-seam bg-pelt/90 py-2.5 pr-4 pl-2.5 shadow-float backdrop-blur-md sm:-left-[6%]">
        <span className="grid size-8 place-items-center rounded-full bg-mint text-rise">
          <IconCheck width={16} height={16} />
        </span>
        <span className="text-[0.8rem] font-semibold whitespace-nowrap text-bone">{L.curveTitle}</span>
      </div>

      <div
        className="float-soft absolute top-[48%] -right-[2%] flex items-center gap-2.5 rounded-2xl border border-seam bg-pelt/90 py-2.5 pr-4 pl-2.5 shadow-float backdrop-blur-md sm:-right-[6%]"
        style={{ animationDelay: "-2.4s" }}
      >
        <span className="grid size-8 place-items-center rounded-full bg-sky text-frost">
          <IconCheck width={16} height={16} />
        </span>
        <span className="text-[0.8rem] font-semibold whitespace-nowrap text-bone">{L.hashTitle}</span>
      </div>

      <div
        className="float-soft absolute bottom-[6%] left-[4%] w-[38%] min-w-[150px] rounded-[20px] border border-seam bg-pelt p-3 shadow-float backdrop-blur-md"
        style={{ animationDelay: "-4.6s" }}
      >
        <div className="flex items-center justify-between">
          <span className="text-[0.68rem] font-semibold tracking-[0.12em] text-ash uppercase">{L.label}</span>
          <span className="size-1.5 rounded-full bg-gild" />
        </div>
        <div className="mt-2.5 grid grid-cols-8 gap-1">
          {Array.from({ length: 16 }, (_, i) => (
            <span key={i} className={cx("aspect-square rounded-[4px]", BURNED.has(i) ? "bg-ember/70" : i === 2 ? "bg-gild" : "bg-stone")} />
          ))}
        </div>
      </div>
    </div>
  );
}
