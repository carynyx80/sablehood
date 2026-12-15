"use client";

import { AnimatePresence, animate, motion, useMotionValue, useSpring, useTransform } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { brand, copy } from "@/config";
import { GENESIS_HEADER_HEX, GENESIS_HEIGHT, formatHeaderTime, parseHeader } from "@/lib/btcHeader";
import { formatInteger } from "@/lib/format";
import { INTRO_REPLAY_EVENT, introSeen, markIntroSeen, takeReplayRequest } from "@/lib/introState";
import { useSoundControls } from "../providers/SoundProvider";
import { DoorCanvas, type DoorState } from "./DoorCanvas";

// Timeline (section 13.2), in ms.
const T = { printEnd: 1000, lineFall: 1450, riseStart: 1350, riseEnd: 2400, countStart: 2400, countEnd: 3800, skipAt: 500 };
const OPEN_MS = 880;
const FADE_MS = 400;

type Phase = "pending" | "print" | "compress" | "rise" | "count" | "ready" | "opening" | "fade" | "done";
const order: Phase[] = ["pending", "print", "compress", "rise", "count", "ready", "opening", "fade", "done"];
const atLeast = (p: Phase, q: Phase) => order.indexOf(p) >= order.indexOf(q);

export interface IntroHeader {
  hex: string;
  height: number;
}

/** Door geometry shared with the shader so DOM elements can sit on the seam and keyhole. */
function useDoorGeometry() {
  const [g, setG] = useState({ keyY: 0.56, topY: 0.22, ready: false });
  useLayoutEffect(() => {
    const f = () => {
      const W = window.innerWidth, H = window.innerHeight;
      const dh = H * 0.7;
      const hw = Math.min(dh * 0.21, W * 0.34);
      const st = dh - hw;
      const base = H * 0.08;
      setG({ keyY: 1 - (base + st * 0.62) / H, topY: 1 - (base + dh) / H, ready: true });
    };
    f();
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return g;
}

function setInert(on: boolean, except: HTMLElement | null) {
  for (const el of Array.from(document.body.children)) {
    if (el === except || !(el instanceof HTMLElement)) continue;
    if (on) el.setAttribute("inert", "");
    else el.removeAttribute("inert");
  }
}

export function Intro({ header }: { header?: IntroHeader }) {
  const [phase, setPhase] = useState<Phase>("pending");
  const [mode, setMode] = useState<"full" | "reduced" | "fade">("full");
  const [skipVisible, setSkipVisible] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const door = useRef<DoorState>({ rise: 0, open: 0, seam: 0 });
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const enterRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const sound = useSoundControls();
  const geo = useDoorGeometry();

  const fields = useMemo(() => {
    const hex = header?.hex ?? GENESIS_HEADER_HEX;
    const f = parseHeader(hex);
    const raw = hex.replace(/^0x/, "");
    return {
      label: header ? copy.intro.liveLabel(header.height) : copy.intro.exampleLabel,
      height: header?.height ?? GENESIS_HEIGHT,
      rows: [
        { k: copy.intro.fields.version, raw: raw.slice(0, 8), dec: String(f.version) },
        { k: copy.intro.fields.prev, raw: raw.slice(8, 72), dec: "" },
        { k: copy.intro.fields.merkle, raw: raw.slice(72, 136), dec: "" },
        { k: copy.intro.fields.time, raw: raw.slice(136, 144), dec: formatHeaderTime(f.time) },
        { k: copy.intro.fields.bits, raw: raw.slice(144, 152), dec: `0x${f.bits}` },
        { k: copy.intro.fields.nonce, raw: raw.slice(152, 160), dec: formatInteger(f.nonce) },
      ],
    };
  }, [header]);

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  const at = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));

  const finish = useCallback(() => {
    clearTimers();
    markIntroSeen();
    delete document.documentElement.dataset.intro;
    setPhase("done");
  }, []);

  const play = useCallback((m: "full" | "reduced" | "fade") => {
    clearTimers();
    setMode(m);
    setSkipVisible(false);
    if (m === "fade") {
      door.current = { rise: 1, open: 0, seam: 1 };
      setPhase("fade");
      at(FADE_MS, finish);
      return;
    }
    document.documentElement.dataset.intro = "on";
    if (m === "reduced") {
      door.current = { rise: 1, open: 0, seam: 1 };
      setPhase("ready");
      return;
    }
    door.current = { rise: 0, open: 0, seam: 0 };
    setPhase("print");
    at(T.skipAt, () => setSkipVisible(true));
    at(T.printEnd, () => setPhase("compress"));
    at(T.riseStart, () => {
      setPhase("rise");
      animate(0, 1, { duration: (T.riseEnd - T.riseStart) / 1000, ease: [0.22, 0.8, 0.2, 1], onUpdate: (v) => (door.current.rise = v) });
      animate(0, 1, { delay: 0.45, duration: 0.6, ease: "easeOut", onUpdate: (v) => (door.current.seam = v) });
    });
    at(T.countStart, () => setPhase("count"));
    at(T.countEnd, () => setPhase("ready"));
  }, [finish]);

  // Decide on mount: replay request or first visit in this session → full; otherwise a short fade.
  useEffect(() => {
    const el = document.createElement("div");
    el.setAttribute("data-intro-host", "");
    document.body.appendChild(el);
    setHost(el);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const replay = takeReplayRequest();
    play(replay || !introSeen() ? (reduced ? "reduced" : "full") : "fade");
    const onReplay = () => play(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduced" : "full");
    window.addEventListener(INTRO_REPLAY_EVENT, onReplay);
    return () => {
      clearTimers();
      window.removeEventListener(INTRO_REPLAY_EVENT, onReplay);
      delete document.documentElement.dataset.intro;
      el.remove();
    };
  }, [play]);

  const active = phase !== "done";

  // Lock scroll and make the page behind inert while the intro is up.
  useEffect(() => {
    if (!active || !host) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    setInert(true, host);
    return () => {
      document.documentElement.style.overflow = prev;
      setInert(false, host);
    };
  }, [active, host]);

  useEffect(() => {
    if (phase === "ready") enterRef.current?.focus({ preventScroll: true });
    else if (phase === "print") rootRef.current?.focus({ preventScroll: true });
  }, [phase]);

  const enter = useCallback(async () => {
    if (phase !== "ready") return;
    clearTimers();
    setPhase("opening");
    delete document.documentElement.dataset.intro;
    // Resume audio inside the user gesture, then the door.
    void sound.start().then(() => sound.engine?.play("door"));
    if (mode === "reduced") {
      at(200, finish);
      return;
    }
    animate(0, 1, { duration: OPEN_MS / 1000, ease: [0.65, 0, 0.35, 1], onUpdate: (v) => (door.current.open = v) });
    at(OPEN_MS, finish);
  }, [phase, mode, sound, finish]);

  const skip = useCallback(() => {
    clearTimers();
    setPhase("fade");
    delete document.documentElement.dataset.intro;
    at(FADE_MS, finish);
  }, [finish]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") skip();
      else if ((e.key === "Enter" || e.key === " ") && phase === "ready" && document.activeElement === document.body) {
        e.preventDefault();
        void enter();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, phase, enter, skip]);

  if (phase === "done") return null;

  const overlay = (
    <motion.div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={copy.intro.region}
      tabIndex={-1}
      data-testid="intro"
      data-phase={phase}
      data-mode={mode}
      className="fixed inset-0 z-[200] overflow-hidden outline-none"
      initial={false}
      animate={{ opacity: phase === "fade" ? 0 : 1 }}
      transition={{ duration: FADE_MS / 1000, ease: "easeOut" }}
    >
      <motion.div
        className="absolute inset-0 overflow-hidden bg-sable"
        initial={false}
        animate={{ opacity: phase === "opening" ? 0 : 1 }}
        transition={{ duration: 0.7, ease: [0.65, 0, 0.35, 1], delay: phase === "opening" ? 0.12 : 0 }}
      >
        <div className="absolute -top-[20vh] -left-[10vw] size-[60vmax] rounded-full bg-lilac blur-3xl" aria-hidden />
        <div className="absolute -top-[25vh] -right-[15vw] size-[55vmax] rounded-full bg-sky blur-3xl" aria-hidden />
        <div className="absolute -bottom-[30vh] left-[20vw] size-[50vmax] rounded-full bg-peach/80 blur-3xl" aria-hidden />
      </motion.div>
      {mode !== "fade" && phase !== "pending" && (
        <DoorCanvas state={door} still={mode === "reduced"} className="absolute inset-0 h-full w-full" />
      )}

      {/* 0.0–1.0 s: the header prints field by field, then compresses into a gold line. */}
      {mode === "full" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-5">
          <motion.div
            className="w-full max-w-[44rem] origin-center"
            initial={false}
            animate={
              atLeast(phase, "compress")
                ? { scaleY: 0.02, scaleX: 0.7, opacity: 0, filter: "blur(2px)" }
                : { scaleY: 1, scaleX: 1, opacity: 1, filter: "blur(0px)" }
            }
            transition={{ duration: 0.42, ease: [0.7, 0, 0.3, 1] }}
          >
            <p className="mb-4 text-[0.7rem] font-semibold tracking-[0.16em] text-gild uppercase">{fields.label}</p>
            <dl className="grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-1.5 rounded-[24px] border border-seam bg-pelt/80 p-5 font-mono text-[0.7rem] leading-snug shadow-float backdrop-blur-xl sm:p-6 sm:text-[0.8rem]">
              {fields.rows.map((r, i) => (
                <div key={r.k} className="contents">
                  <dt className={phase === "pending" ? "text-transparent" : "text-gild"}>{r.k}</dt>
                  <dd className="break-all text-bone">
                    <TypeOut text={r.raw} delay={0.05 + i * 0.14} run={phase !== "pending"} />
                    {r.dec && <TypeOut text={`  ${r.dec}`} delay={0.12 + i * 0.14} run={phase !== "pending"} className="text-ash" />}
                  </dd>
                </div>
              ))}
            </dl>
          </motion.div>
          <AnimatePresence>
            {(phase === "compress" || phase === "rise") && (
              <motion.span
                key="line"
                className="absolute top-1/2 left-1/2 block h-[3px] w-[min(70vw,40rem)] rounded-full bg-gild shadow-glow"
                initial={{ x: "-50%", y: "-50%", scaleX: 0.2, opacity: 0, rotate: 0 }}
                animate={
                  phase === "compress"
                    ? { scaleX: 1, opacity: 1, rotate: 0, y: "-50%" }
                    : { scaleX: 0.55, opacity: [1, 1, 0], rotate: 90, y: "40vh" }
                }
                exit={{ opacity: 0 }}
                transition={phase === "compress" ? { duration: 0.35, ease: "easeOut" } : { duration: 0.8, ease: [0.5, 0, 0.75, 0], times: [0, 0.7, 1] }}
              />
            )}
          </AnimatePresence>
        </div>
      )}

      {/* 2.4–3.8 s: sats counter; tickers drift behind frosted glass. */}
      {mode !== "fade" && atLeast(phase, "count") && (
        <motion.div
          className="pointer-events-none absolute inset-x-0 flex flex-col items-center"
          style={{ top: `${(geo.topY + (geo.keyY - geo.topY) * 0.42) * 100}%` }}
          initial={{ opacity: 0 }}
          animate={{ opacity: phase === "opening" ? 0 : 1 }}
          transition={{ duration: 0.4 }}
        >
          <Tickers moving={mode === "full"} />
          <SatsCounter run={mode === "full"} />
        </motion.div>
      )}

      {/* 3.8 s: wordmark, tagline, Enter. */}
      <AnimatePresence>
        {mode !== "fade" && atLeast(phase, "ready") && phase !== "fade" && (
          <motion.div
            key="ready"
            className="absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: phase === "opening" ? 0 : 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: phase === "opening" ? 0.25 : 0.5 }}
          >
            <div
              className="absolute inset-x-0 flex flex-col items-center px-6 text-center"
              style={{ bottom: `${(1 - geo.topY) * 100}%`, paddingBottom: "clamp(0.75rem, 3vh, 2rem)" }}
            >
              <motion.h1
                className="font-display text-[clamp(2.6rem,7vw,4.6rem)] leading-none text-bone"
                initial={mode === "full" ? { letterSpacing: "0.32em", opacity: 0 } : false}
                animate={{ letterSpacing: "-0.01em", opacity: 1 }}
                transition={{ duration: 1.1, ease: [0.2, 0.8, 0.2, 1] }}
              >
                {brand.name}
              </motion.h1>
              <motion.p
                className="mt-3 max-w-md text-[0.98rem] text-ash sm:text-[1.05rem]"
                initial={mode === "full" ? { opacity: 0, y: 6 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.25, duration: 0.6 }}
              >
                {brand.tagline}
              </motion.p>
            </div>
            <div className="absolute inset-x-0 flex justify-center" style={{ top: `${geo.keyY * 100}%` }}>
              <EnterButton ref={enterRef} onEnter={enter} disabled={phase !== "ready"} />
            </div>
            <p className="absolute inset-x-0 bottom-[calc(var(--safe-bottom)+0.9rem)] px-6 text-center text-[0.72rem] text-ash">
              {copy.intro.soundHint}
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      {mode !== "fade" && phase !== "opening" && phase !== "pending" && (
        <p className="pointer-events-none absolute top-[calc(var(--safe-top)+1.1rem)] left-4 max-w-[60vw] text-[0.64rem] font-semibold tracking-[0.12em] text-ash uppercase sm:left-6">
          {fields.label}
        </p>
      )}

      <AnimatePresence>
        {(skipVisible || mode === "reduced") && phase !== "opening" && phase !== "fade" && (
          <motion.button
            key="skip"
            type="button"
            data-testid="intro-skip"
            onClick={skip}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute top-[calc(var(--safe-top)+0.5rem)] right-3 min-h-11 rounded-full border border-seam bg-pelt/80 px-5 text-sm font-medium text-bone shadow-soft backdrop-blur hover:bg-pelt sm:right-5"
          >
            {copy.intro.skip}
          </motion.button>
        )}
      </AnimatePresence>
    </motion.div>
  );

  return (
    <>
      {/* Server-rendered cover so the page never flashes before the client decides; hidden without JS. */}
      {phase === "pending" && <div className="fixed inset-0 z-[200] bg-sable" data-intro-cover aria-hidden />}
      <noscript>
        <style>{"[data-intro-cover]{display:none!important}"}</style>
      </noscript>
      {host && createPortal(overlay, host)}
    </>
  );
}

function TypeOut({ text, delay, run, className }: { text: string; delay: number; run: boolean; className?: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!run) return;
    const c = animate(0, text.length, { delay, duration: 0.13, ease: "linear", onUpdate: (v) => setN(Math.round(v)) });
    return () => c.stop();
  }, [run, text, delay]);
  return <span className={className ? `${className} whitespace-pre-wrap` : undefined}>{text.slice(0, n)}</span>;
}

function SatsCounter({ run }: { run: boolean }) {
  const [t, setT] = useState(run ? 0 : 1);
  useEffect(() => {
    if (!run) return;
    const c = animate(0, 1, { duration: (T.countEnd - T.countStart - 200) / 1000, ease: [0.4, 0, 0.2, 1], onUpdate: setT });
    return () => c.stop();
  }, [run]);
  const sats = t >= 1 ? 100_000_000 : Math.max(1, Math.round(10 ** (8 * t)));
  return (
    <div className="mx-auto mt-3 w-fit rounded-[20px] border border-seam bg-pelt/90 px-6 py-2.5 text-center shadow-float backdrop-blur-xl">
      <p className="font-display text-[clamp(1.2rem,3.8vw,1.75rem)] text-gild tnum" aria-live="off">
        {t >= 1 ? copy.intro.counterTo : sats === 1 ? copy.intro.counterFrom : `${formatInteger(sats)} sats`}
      </p>
      <p className="mt-1 text-[0.72rem] text-ash">{copy.intro.counterNote}</p>
    </div>
  );
}

function Tickers({ moving }: { moving: boolean }) {
  const list = [...copy.intro.tickers, ...copy.intro.tickers];
  return (
    <div className="relative w-[min(92vw,36rem)] overflow-hidden rounded-[20px] border border-seam bg-pelt/70 py-2.5 shadow-soft backdrop-blur-xl">
      <motion.ul
        className="flex w-max gap-8 px-4"
        animate={moving ? { x: ["0%", "-50%"] } : undefined}
        transition={{ duration: 18, ease: "linear", repeat: Infinity }}
      >
        {list.map((t, i) => (
          <li key={i} className="flex items-baseline gap-1.5">
            <span className="font-mono text-[0.8rem] font-medium text-bone">{t}</span>
            <span className="text-[0.62rem] text-frost">{copy.intro.tickerSub}</span>
          </li>
        ))}
      </motion.ul>
      <p className="mt-1 text-center text-[0.6rem] tracking-[0.1em] text-ash uppercase">{copy.intro.tickersNote}</p>
    </div>
  );
}

/** Enter: magnetic hover, a pulsing gold ring on the seam, focus-visible ring, Enter/Space via the native button. */
const EnterButton = ({
  ref,
  onEnter,
  disabled,
}: {
  ref: React.Ref<HTMLButtonElement>;
  onEnter: () => void;
  disabled: boolean;
}) => {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 260, damping: 18 });
  const sy = useSpring(y, { stiffness: 260, damping: 18 });
  const innerX = useTransform(sx, (v) => v * 0.35);
  const innerY = useTransform(sy, (v) => v * 0.35);
  return (
    <motion.div
      className="relative -translate-y-1/2 p-6"
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        x.set((e.clientX - (r.left + r.width / 2)) * 0.3);
        y.set((e.clientY - (r.top + r.height / 2)) * 0.3);
      }}
      onPointerLeave={() => {
        x.set(0);
        y.set(0);
      }}
    >
      <motion.button
        ref={ref}
        type="button"
        data-testid="intro-enter"
        onClick={onEnter}
        disabled={disabled}
        style={{ x: sx, y: sy, animation: "seam-pulse 2.2s ease-out infinite" }}
        whileTap={{ scale: 0.95 }}
        className="relative grid h-14 min-w-40 place-items-center rounded-full bg-pelt px-9 text-[1.02rem] font-semibold tracking-[0.04em] text-bone shadow-float focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gild"
        aria-describedby="intro-enter-hint"
      >
        <motion.span style={{ x: innerX, y: innerY }} className="flex items-center gap-2">
          <span className="h-4 w-px bg-gild" aria-hidden />
          {copy.intro.enter}
          <span className="h-4 w-px bg-gild" aria-hidden />
        </motion.span>
      </motion.button>
      <span id="intro-enter-hint" className="sr-only">
        {copy.intro.enterHint}
      </span>
    </motion.div>
  );
};
