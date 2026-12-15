"use client";

import { AnimatePresence, motion } from "motion/react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { copy } from "@/config";
import { IconCheck, IconClose, IconInfo, IconWarn } from "../icons";
import { cx } from "./cx";

export type ToastTone = "info" | "success" | "warn" | "error";
interface Toast {
  id: number;
  tone: ToastTone;
  title: string;
  body?: string;
}

const Ctx = createContext<(t: Omit<Toast, "id">) => void>(() => {});

/** Toasts: bottom-center on desktop, top on mobile. Announced politely to screen readers. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (t: Omit<Toast, "id">) => {
      const id = next.current++;
      setItems((xs) => [...xs.slice(-2), { ...t, id }]);
      setTimeout(() => dismiss(id), t.tone === "error" ? 8000 : 4200);
    },
    [dismiss],
  );
  const value = useMemo(() => push, [push]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-top)+0.75rem)] z-[80] flex flex-col items-center gap-2 px-3 md:top-auto md:bottom-[calc(var(--safe-bottom)+1.25rem)]"
      >
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
              className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-[14px] border border-seam bg-stone/95 px-4 py-3 shadow-float backdrop-blur-xl"
              role="status"
            >
              <span
                className={cx(
                  "mt-0.5 shrink-0",
                  t.tone === "success" && "text-rise",
                  t.tone === "warn" && "text-lamp",
                  t.tone === "error" && "text-ember",
                  t.tone === "info" && "text-frost",
                )}
              >
                {t.tone === "success" ? <IconCheck /> : t.tone === "info" ? <IconInfo /> : <IconWarn />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-bone">{t.title}</p>
                {t.body && <p className="mt-0.5 text-sm text-ash">{t.body}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="-m-2 grid size-11 shrink-0 place-items-center rounded-lg text-ash hover:text-bone"
                aria-label={copy.components.dismiss}
              >
                <IconClose width={16} height={16} />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
