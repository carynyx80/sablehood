"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useDragControls, type PanInfo } from "motion/react";
import { useEffect, useRef } from "react";
import { copy } from "@/config";
import { isActive, type NavItem } from "@/lib/nav";
import { cx } from "../ui/cx";
import { ReplayIntroButton, SoundToggle } from "./ShellControls";

const extra = [
  { href: "/guides", label: copy.nav.guides },
  { href: "/answers", label: copy.nav.answers },
  { href: "/legal", label: copy.nav.legal },
];

/** Mobile "More" sheet. Drag the handle (or the sheet) down to dismiss; Escape and the backdrop close it too. */
export function MoreSheet({ items, open, onClose }: { items: NavItem[]; open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  const controls = useDragControls();
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    sheet.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [open, onClose]);

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 110 || info.velocity.y > 600) onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[75]" data-testid="more-sheet">
          <motion.button
            type="button"
            aria-label={copy.shell.close}
            tabIndex={-1}
            className="absolute inset-0 bg-sable/75 backdrop-blur-sm"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          />
          <motion.div
            ref={sheet}
            role="dialog"
            aria-modal="true"
            aria-label={copy.nav.more}
            tabIndex={-1}
            drag="y"
            dragControls={controls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.05, bottom: 0.9 }}
            onDragEnd={onDragEnd}
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 420, damping: 40 }}
            className="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-[30px] border-t border-seam bg-pelt pb-[calc(var(--safe-bottom)+16px)] shadow-float outline-none"
          >
            <div
              className="sticky top-0 z-10 flex cursor-grab touch-none justify-center bg-pelt pt-3 pb-2 active:cursor-grabbing"
              onPointerDown={(e) => controls.start(e)}
              data-testid="sheet-handle"
              aria-hidden
            >
              <span className="h-1.5 w-11 rounded-full bg-seam-strong" />
            </div>
            <p className="sr-only">{copy.shell.dragToClose}</p>
            <nav className="px-4" aria-label={copy.nav.more}>
              <ul className="grid grid-cols-3 gap-2">
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(pathname, item.href);
                  return (
                    <li key={item.key}>
                      <Link
                        href={item.href}
                        onClick={onClose}
                        aria-current={active ? "page" : undefined}
                        aria-label={item.soon ? copy.nav.soonLabel(item.label) : undefined}
                        className={cx(
                          "relative flex min-h-[80px] flex-col items-center justify-center gap-1.5 rounded-[20px] border text-[0.82rem] font-medium transition-colors",
                          active ? "border-gild/20 bg-gild/8 text-gild" : "border-seam bg-stone/60 text-bone active:bg-stone",
                        )}
                      >
                        {item.soon && (
                          <span className="absolute top-2 right-2 rounded-full border border-seam px-1.5 font-mono text-[0.55rem] leading-4 tracking-[0.1em] text-ash uppercase" aria-hidden>
                            {copy.nav.soon}
                          </span>
                        )}
                        <Icon className={active ? "text-gild" : "text-ash"} />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
              <ul className="mt-3 flex flex-col">
                {extra.map((x) => (
                  <li key={x.href}>
                    <Link
                      href={x.href}
                      onClick={onClose}
                      className="flex min-h-12 items-center border-b border-seam px-1 text-[0.95rem] font-medium text-bone"
                    >
                      {x.label}
                    </Link>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-col">
                <SoundToggle />
                <ReplayIntroButton onDone={onClose} />
              </div>
            </nav>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
