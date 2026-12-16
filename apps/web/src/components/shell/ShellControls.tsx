"use client";

import { brand, copy } from "@/config";
import { IconGitHub, IconSoundOff, IconSoundOn, IconX } from "../icons";
import { useSoundControls } from "../providers/SoundProvider";
import { cx } from "../ui/cx";

const row =
  "flex min-h-11 w-full items-center gap-3 rounded-field px-2 text-[0.9375rem] font-medium text-lichen transition-colors hover:bg-peat hover:text-bone";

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

export function GitHubLink({ className, compact }: { className?: string; compact?: boolean }) {
  if (!brand.links.github) return null;
  return (
    <a href={brand.links.github} target="_blank" rel="noreferrer noopener" aria-label="GitHub" className={cx(row, className)}>
      <span className="grid w-6 shrink-0 place-items-center">
        <IconGitHub width={17} height={17} />
      </span>
      <span className={cx("sb-label truncate", compact && "sr-only")}>GitHub</span>
    </a>
  );
}
