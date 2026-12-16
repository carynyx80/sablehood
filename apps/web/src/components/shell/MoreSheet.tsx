"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useDragControls, type PanInfo } from "motion/react";
import { useEffect, useRef } from "react";
import { copy } from "@/config";
import { isActive, type NavItem } from "@/lib/nav";
import { cx } from "../ui/cx";
import { GitHubLink, SoundToggle, XLink } from "./ShellControls";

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
            className="absolute inset-0 bg-sable/80"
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
            transition={{ type: "tween", duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-card border-t border-rule bg-sable pb-[calc(var(--safe-bottom)+16px)] shadow-float outline-none"
          >
            <div
              className="sticky top-0 z-10 flex cursor-grab touch-none justify-center bg-sable pt-3 pb-2 active:cursor-grabbing"
              onPointerDown={(e) => controls.start(e)}
              data-testid="sheet-handle"
              aria-hidden
            >
              <span className="h-1 w-10 bg-rule" />
            </div>
            <p className="sr-only">{copy.shell.dragToClose}</p>
            <nav className="px-4" aria-label={copy.nav.more}>
              <ul className="grid grid-cols-3 gap-1.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(pathname, item.href);
                  return (
                    <li key={item.key}>
                      <Link
                        href={item.href}
                        onClick={onClose}
                        aria-current={active ? "page" : undefined}
                        className={cx(
                          "relative flex min-h-[76px] flex-col items-start justify-end gap-1.5 rounded-control border px-3 pb-2.5 text-[0.9rem] font-semibold transition-colors",
                          active ? "border-rule bg-peat text-bone" : "border-seam bg-moss text-bone active:bg-peat",
                        )}
                      >
                        {active && <span className="absolute top-3 left-3 size-1.5 bg-gild" aria-hidden />}
                        {item.soon && <span className="type-label absolute top-2.5 right-3 text-lichen">{copy.nav.soon}</span>}
                        <Icon className={active ? "text-bone" : "text-lichen"} />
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
                <XLink />
                <GitHubLink />
              </div>
            </nav>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
