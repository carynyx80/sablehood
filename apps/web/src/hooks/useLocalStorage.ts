"use client";

import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** A persisted string value shared across components, SSR-safe (server snapshot = fallback). */
export function usePersistedState<T extends string>(key: string, fallback: T): [T, (v: T) => void] {
  const subscribe = useCallback((fn: () => void) => {
    listeners.add(fn);
    const onStorage = (e: StorageEvent) => e.key === key && fn();
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(fn);
      window.removeEventListener("storage", onStorage);
    };
  }, [key]);
  const value = useSyncExternalStore(
    subscribe,
    () => (read(key) as T | null) ?? fallback,
    () => fallback,
  );
  const set = useCallback(
    (v: T) => {
      try {
        window.localStorage.setItem(key, v);
      } catch {
        // storage unavailable (private mode); state still updates for this page view
      }
      emit();
    },
    [key],
  );
  return [value, set];
}
