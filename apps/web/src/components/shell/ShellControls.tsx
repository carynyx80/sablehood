"use client";

import { usePathname, useRouter } from "next/navigation";
import { brand, copy } from "@/config";
import { requestIntroReplay } from "@/lib/introState";
import { IconReplay, IconSoundOff, IconSoundOn, IconX } from "../icons";
import { useSoundControls } from "../providers/SoundProvider";
import { cx } from "../ui/cx";

const row =
  "flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-[0.9rem] font-medium text-ash transition-colors hover:bg-bone/5 hover:text-bone";

export function SoundToggle({ compact, className }: { compact?: boolean; className?: string }) {
  const { available, muted, started, setMuted } = useSoundControls();
  const on = started && !muted;
  if (!available) return null;
  return (
    <button
      type="button"
      onClick={() => void setMuted(on)}
      aria-pressed={on}
      aria-label={on ? copy.shell.soundOn : copy.shell.soundOff}
      data-testid="sound-toggle"
      title={compact ? (on ? copy.shell.soundOn : copy.shell.soundOff) : undefined}
      className={cx(row, className)}
    >
      <span className="grid w-6 shrink-0 place-items-center">{on ? <IconSoundOn /> : <IconSoundOff />}</span>
      <span className={cx("sb-label truncate", compact && "sr-only")}>{on ? copy.shell.soundOn : copy.shell.soundOff}</span>
    </button>
  );
}

export function ReplayIntroButton({ compact, className, onDone }: { compact?: boolean; className?: string; onDone?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  return (
    <button
      type="button"
      data-testid="replay-intro"
      onClick={() => {
        onDone?.();
        if (requestIntroReplay(pathname)) router.push("/");
      }}
      aria-label={copy.shell.replayIntro}
      title={compact ? copy.shell.replayIntro : undefined}
      className={cx(row, className)}
    >
      <span className="grid w-6 shrink-0 place-items-center">
        <IconReplay />
      </span>
      <span className={cx("sb-label truncate", compact && "sr-only")}>{copy.shell.replayIntro}</span>
    </button>
  );
}

export function XLink({ className, compact }: { className?: string; compact?: boolean }) {
  if (!brand.links.x) return null;
  return (
    <a href={brand.links.x} target="_blank" rel="noreferrer noopener" aria-label="X" className={cx(row, className)}>
      <span className="grid w-6 shrink-0 place-items-center">
        <IconX width={16} height={16} />
      </span>
      <span className={cx("sb-label truncate", compact && "sr-only")}>X</span>
    </a>
  );
}
