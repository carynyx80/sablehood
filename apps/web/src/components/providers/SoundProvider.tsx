"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { SoundEngine, type SoundName } from "@/lib/audio";

interface SoundApi {
  engine: SoundEngine | null;
}

const Ctx = createContext<SoundApi>({ engine: null });

let singleton: SoundEngine | null = null;
function getEngine(): SoundEngine | null {
  if (typeof window === "undefined") return null;
  if (!singleton) {
    const AC =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {
      storage = null;
    }
    singleton = new SoundEngine({ createContext: () => new AC({ latencyHint: "interactive" }), storage });
  }
  return singleton;
}

export function SoundProvider({ children }: { children: ReactNode }) {
  const engine = useMemo(() => getEngine(), []);
  useEffect(() => {
    if (!engine) return;
    const onVis = () => engine.setHidden(document.visibilityState === "hidden");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [engine]);
  return <Ctx.Provider value={{ engine }}>{children}</Ctx.Provider>;
}

/** `const play = useSound("burn"); play();` — a no-op until sound has been started by the user. */
export function useSound(name: SoundName) {
  const { engine } = useContext(Ctx);
  return useCallback((opts?: { index?: number }) => engine?.play(name, opts), [engine, name]);
}

const noop = () => () => {};
const noopSubscribe = () => () => {};

/** Mute state and the user-gesture start, for toggles and the intro's Enter. */
export function useSoundControls() {
  const { engine } = useContext(Ctx);
  const subscribe = useCallback((fn: () => void) => (engine ? engine.subscribe(fn) : noop()), [engine]);
  const muted = useSyncExternalStore(subscribe, () => engine?.muted ?? true, () => true);
  const started = useSyncExternalStore(subscribe, () => engine?.started ?? false, () => false);
  // Server and hydration render as "unavailable"; the client re-renders once mounted.
  const available = useSyncExternalStore(noopSubscribe, () => Boolean(engine), () => false);
  const start = useCallback(async () => {
    if (!engine) return;
    await engine.start();
    engine.play("bed");
  }, [engine]);
  const setMuted = useCallback(
    async (m: boolean) => {
      if (!engine) return;
      if (!m && !engine.started) await start();
      engine.setMuted(m);
      if (!m) engine.play("bed");
    },
    [engine, start],
  );
  return { available, muted, started, start, setMuted, engine };
}
