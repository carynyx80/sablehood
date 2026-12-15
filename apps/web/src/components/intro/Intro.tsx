"use client";

import { AnimatePresence, animate, motion, useMotionTemplate, useMotionValue, useSpring, useTransform } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { brand, copy } from "@/config";
import { GENESIS_HASH, GENESIS_HEADER_HEX, formatHeaderTime, parseHeader } from "@/lib/btcHeader";
import { formatInteger } from "@/lib/format";
import { INTRO_REPLAY_EVENT, introSeen, markIntroSeen, takeReplayRequest } from "@/lib/introState";
import { IconSoundOff, IconSoundOn } from "../icons";
import { useSoundControls } from "../providers/SoundProvider";
import { MARK } from "../ui/Mark";
import { cx } from "../ui/cx";

/*
  Timeline, in ms. About four and a half seconds from black to Enter:
    0.0  a real Bitcoin block header decodes field by field on a terminal card (labelled as an example)
    1.3  its double SHA-256 (the block hash) types out in lime
    2.0  the card collapses into a single lime line
    2.3  the line draws the mark: arch, seam, keyhole, the sat in orbit; then the arch fills with light
    3.7  the wordmark rises letter by letter, the tagline and the three pillars follow, and Enter appears
  Enter opens an iris from the centre, ringed in lime, onto the page.
*/
const T = { skipAt: 400, hashAt: 1300, compress: 2000, draw: 2300, ready: 3700 };
const OPEN_MS = 950;
const FADE_MS = 400;

type Phase = "pending" | "print" | "compress" | "draw" | "ready" | "opening" | "fade" | "done";
const order: Phase[] = ["pending", "print", "compress", "draw", "ready", "opening", "fade", "done"];
const atLeast = (p: Phase, q: Phase) => order.indexOf(p) >= order.indexOf(q);
const EASE = [0.2, 0.8, 0.2, 1] as const;

export interface IntroHeader {
  hex: string;
  height: number;
}

function setInert(on: boolean, except: HTMLElement | null) {
  for (const el of Array.from(document.body.children)) {
    if (el === except || !(el instanceof HTMLElement)) continue;
    if (on) el.setAttribute("inert", "");
    else el.removeAttribute("inert");
  }
}

/** Double SHA-256 of the header, in display order (byte-reversed hex). The genesis hash is a known constant. */
function useHeaderHash(hex: string | undefined): string | null {
  const [hash, setHash] = useState<string | null>(hex ? null : GENESIS_HASH);
  useEffect(() => {
    if (!hex) return;
    let live = true;
    const raw = hex.replace(/^0x/, "");
    const bytes = new Uint8Array(raw.match(/../g)!.map((b) => parseInt(b, 16)));
    void (async () => {
      const h1 = await crypto.subtle.digest("SHA-256", bytes);
      const h2 = new Uint8Array(await crypto.subtle.digest("SHA-256", h1));
      if (live) setHash(Array.from(h2.reverse(), (b) => b.toString(16).padStart(2, "0")).join(""));
    })();
    return () => {
      live = false;
    };
  }, [hex]);
  return hash;
}

export function Intro({ header }: { header?: IntroHeader }) {
  const [phase, setPhase] = useState<Phase>("pending");
  const [mode, setMode] = useState<"full" | "reduced" | "fade">("full");
  const [skipVisible, setSkipVisible] = useState(false);
  const [hashShown, setHashShown] = useState(false);
  const [withSound, setWithSound] = useState(true);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const enterRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const sound = useSoundControls();
  const hole = useMotionValue(0);
  const hash = useHeaderHash(header?.hex);

  const fields = useMemo(() => {
    const hex = header?.hex ?? GENESIS_HEADER_HEX;
    const f = parseHeader(hex);
    const raw = hex.replace(/^0x/, "");
    return {
      label: header ? copy.intro.liveLabel(header.height) : copy.intro.exampleLabel,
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

  const play = useCallback(
    (m: "full" | "reduced" | "fade") => {
      clearTimers();
      setMode(m);
      setSkipVisible(false);
      setHashShown(m !== "full");
      hole.set(0);
      if (m === "fade") {
        setPhase("fade");
        at(FADE_MS, finish);
        return;
      }
      document.documentElement.dataset.intro = "on";
      if (m === "reduced") {
        setPhase("ready");
        return;
      }
      setPhase("print");
      at(T.skipAt, () => setSkipVisible(true));
      at(T.hashAt, () => setHashShown(true));
      at(T.compress, () => setPhase("compress"));
      at(T.draw, () => setPhase("draw"));
      at(T.ready, () => setPhase("ready"));
    },
    [finish, hole],
  );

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
    // Sound starts inside the user gesture, and only if it was left on.
    if (withSound) void sound.start().then(() => sound.engine?.play("door"));
    if (mode === "reduced") {
      at(200, finish);
      return;
    }
    animate(hole, 1, { duration: OPEN_MS / 1000, ease: [0.7, 0, 0.25, 1] });
    at(OPEN_MS, finish);
  }, [phase, mode, sound, finish, withSound, hole]);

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

  // The iris: a hole that grows from the centre of the mark, its rim lit in lime.
  const holeR = useTransform(hole, (v) => `${v * 150}vmax`);
  const holeEdge = useTransform(hole, (v) => `${v * 150 + 0.6}vmax`);
  const mask = useMotionTemplate`radial-gradient(circle at 50% 42%, transparent ${holeR}, var(--color-sable) ${holeEdge})`;
  const ringSize = useTransform(hole, (v) => `${v * 300}vmax`);
  const ringOpacity = useTransform(hole, [0, 0.05, 0.7, 1], [0, 1, 0.8, 0]);

  if (phase === "done") return null;

  const full = mode === "full";
  const stepIndex = phase === "print" ? (hashShown ? 1 : 0) : phase === "compress" || phase === "draw" ? 2 : 3;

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
      <motion.div className="absolute inset-0" style={phase === "opening" && mode === "full" ? { maskImage: mask, WebkitMaskImage: mask } : undefined}>
        <Backdrop lit={atLeast(phase, "draw")} />

        {mode !== "fade" && phase !== "pending" && (
          <>
            {/* top bar: what is on screen, and the timeline */}
            <div className="absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-4 px-4 pt-[calc(var(--safe-top)+0.9rem)] sm:px-6">
              <div className="min-w-0 pt-2.5">
                <p className="flex items-center gap-2 font-mono text-[0.62rem] tracking-[0.14em] text-ash uppercase sm:text-[0.68rem]">
                  <span className="size-1.5 shrink-0 bg-gild shadow-[0_0_8px_var(--color-gild)]" aria-hidden />
                  <span className="truncate">{fields.label}</span>
                </p>
                <ol className="mt-3 hidden items-center gap-4 font-mono text-[0.62rem] tracking-[0.14em] uppercase sm:flex" aria-hidden>
                  {copy.intro.steps.map((s, i) => (
                    <li key={s} className={cx("flex items-center gap-1.5 transition-colors duration-300", i <= stepIndex ? "text-gild" : "text-ash/50")}>
                      <span>{String(i + 1).padStart(2, "0")}</span>
                      <span>{s}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <AnimatePresence>
                {(skipVisible || mode === "reduced") && phase !== "opening" && phase !== "fade" && (
                  <motion.div
                    key="controls"
                    className="flex shrink-0 items-center gap-2"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                  >
                    {sound.available && (
                      <button
                        type="button"
                        onClick={() => setWithSound((s) => !s)}
                        aria-pressed={withSound}
                        data-testid="intro-sound"
                        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-seam bg-pelt/80 px-4 font-mono text-[0.7rem] tracking-[0.08em] text-bone uppercase backdrop-blur transition-colors hover:border-gild/50 hover:text-gild"
                      >
                        {withSound ? <IconSoundOn width={16} height={16} /> : <IconSoundOff width={16} height={16} />}
                        <span className="max-[400px]:sr-only">{withSound ? copy.intro.soundOn : copy.intro.soundOff}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="intro-skip"
                      onClick={skip}
                      className="inline-flex min-h-11 items-center rounded-full border border-seam bg-pelt/80 px-5 font-mono text-[0.7rem] tracking-[0.08em] text-bone uppercase backdrop-blur transition-colors hover:border-gild/50 hover:text-gild"
                    >
                      {copy.intro.skip}
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* the timeline as a hairline across the top */}
            {full && (
              <motion.span
                className="absolute top-0 left-0 h-px bg-gild shadow-[0_0_10px_var(--color-gild)]"
                initial={{ width: "0%" }}
                animate={{ width: "100%", opacity: atLeast(phase, "ready") ? 0 : 1 }}
                transition={{ width: { duration: T.ready / 1000, ease: "linear" }, opacity: { duration: 0.6 } }}
                aria-hidden
              />
            )}
          </>
        )}

        {/* 0.0–2.0 s: the header decodes, then its hash; 2.0 s: it collapses into a line. */}
        {full && phase !== "pending" && !atLeast(phase, "ready") && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4">
            <motion.div
              className="w-full max-w-[46rem] origin-center"
              initial={{ opacity: 0, y: 10 }}
              animate={atLeast(phase, "compress") ? { scaleY: 0.01, scaleX: 0.6, opacity: 0 } : { opacity: 1, y: 0, scaleY: 1, scaleX: 1 }}
              transition={atLeast(phase, "compress") ? { duration: 0.38, ease: [0.7, 0, 0.3, 1] } : { duration: 0.4, ease: EASE }}
            >
              <HeaderCard rows={fields.rows} hash={hash} label={fields.label} showHash={hashShown} />
            </motion.div>
            <AnimatePresence>
              {(phase === "compress" || phase === "draw") && (
                <motion.span
                  key="line"
                  className="absolute top-[42%] left-1/2 block h-px w-[min(80vw,46rem)] bg-gild shadow-[0_0_16px_2px_var(--color-gild)]"
                  initial={{ x: "-50%", scaleX: 1, opacity: 0 }}
                  animate={phase === "compress" ? { scaleX: 1, opacity: 1 } : { scaleX: 0, opacity: 0.2 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: phase === "compress" ? 0.25 : 0.5, ease: [0.7, 0, 0.3, 1] }}
                />
              )}
            </AnimatePresence>
          </div>
        )}

        {/* 0.6 s on: what the product runs on, as terminal lines (desktop). */}
        {full && phase !== "pending" && (
          <motion.ul
            className="pointer-events-none absolute bottom-[calc(var(--safe-bottom)+1.25rem)] left-6 hidden font-mono text-[0.66rem] leading-relaxed tracking-[0.04em] text-ash lg:block"
            initial={{ opacity: 0 }}
            animate={{ opacity: phase === "opening" ? 0 : 1 }}
            transition={{ duration: 0.4, delay: phase === "opening" ? 0 : 0.6 }}
            aria-hidden
          >
            {copy.intro.boot.map((b, i) => (
              <motion.li key={b.k} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.7 + i * 0.22, duration: 0.3 }}>
                <span className="text-gild">›</span> <span className="inline-block w-16 text-ash/70">{b.k}</span>
                <span className="text-bone/85">{b.v}</span>
              </motion.li>
            ))}
          </motion.ul>
        )}

        {/* 2.3 s on: the mark, then the wordmark, tagline, pillars and Enter, in one fixed column (no layout shift). */}
        {mode !== "fade" && atLeast(phase, "draw") && phase !== "fade" && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
            <DrawnMark animate={full} />
            <h1 className="mt-7 flex overflow-hidden font-display text-[clamp(2.9rem,9vw,6.2rem)] leading-[0.95] font-semibold tracking-[-0.055em] text-bone">
              <span className="sr-only">{brand.name}</span>
              {Array.from(brand.name).map((ch, i) => (
                <motion.span
                  key={i}
                  aria-hidden
                  className="inline-block"
                  initial={full ? { y: "105%", opacity: 0 } : false}
                  animate={atLeast(phase, "ready") ? { y: "0%", opacity: 1 } : undefined}
                  transition={{ delay: i * 0.035, duration: 0.6, ease: EASE }}
                >
                  {ch}
                </motion.span>
              ))}
            </h1>
            <motion.p
              className="mt-4 max-w-md text-[1.02rem] text-ash sm:text-[1.15rem]"
              initial={full ? { opacity: 0, y: 8 } : false}
              animate={atLeast(phase, "ready") ? { opacity: 1, y: 0 } : undefined}
              transition={{ delay: 0.3, duration: 0.6, ease: EASE }}
            >
              {brand.tagline}
            </motion.p>
            <motion.ul
              className="mt-5 flex items-center gap-3 font-mono text-[0.7rem] tracking-[0.2em] text-ash uppercase"
              initial={full ? { opacity: 0 } : false}
              animate={atLeast(phase, "ready") ? { opacity: 1 } : undefined}
              transition={{ delay: 0.45, duration: 0.5 }}
              aria-hidden
            >
              {copy.intro.pillars.map((p, i) => (
                <li key={p} className="flex items-center gap-3">
                  {i > 0 && <span className="size-1 rotate-45 bg-gild" />}
                  <span className={i === 0 ? "text-gild" : undefined}>{p}</span>
                </li>
              ))}
            </motion.ul>
            <motion.div
              className="pointer-events-auto mt-9"
              initial={full ? { opacity: 0, y: 10 } : false}
              animate={atLeast(phase, "ready") ? { opacity: phase === "opening" ? 0 : 1, y: 0 } : undefined}
              transition={{ delay: phase === "opening" ? 0 : 0.6, duration: 0.5, ease: EASE }}
            >
              <EnterButton ref={enterRef} onEnter={enter} disabled={phase !== "ready"} />
            </motion.div>
          </div>
        )}

        {mode !== "fade" && atLeast(phase, "ready") && phase !== "fade" && (
          <motion.p
            className="absolute inset-x-0 bottom-[calc(var(--safe-bottom)+1rem)] px-6 text-center text-[0.72rem] text-ash lg:left-auto lg:max-w-lg lg:text-right"
            initial={full ? { opacity: 0 } : false}
            animate={{ opacity: phase === "opening" ? 0 : 1 }}
            transition={{ delay: phase === "opening" ? 0 : 0.9 }}
          >
            {copy.intro.soundHint}
          </motion.p>
        )}
      </motion.div>

      {/* the iris rim */}
      {phase === "opening" && mode === "full" && (
        <motion.span
          aria-hidden
          className="pointer-events-none absolute top-[42%] left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-gild shadow-[0_0_40px_6px_var(--color-gild),inset_0_0_40px_2px_var(--color-gild)]"
          style={{ width: ringSize, height: ringSize, opacity: ringOpacity }}
        />
      )}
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

/** Black ground with a measuring grid, scanlines, a vignette, and a lime bloom that rises once the mark is drawn. */
function Backdrop({ lit }: { lit: boolean }) {
  return (
    <div className="absolute inset-0 bg-sable" aria-hidden>
      <div
        className="absolute inset-0 opacity-70"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--color-seam) 1px, transparent 1px), linear-gradient(to bottom, var(--color-seam) 1px, transparent 1px)",
          backgroundSize: "64px 64px",
          backgroundPosition: "center center",
          maskImage: "radial-gradient(ellipse 70% 60% at 50% 45%, var(--color-sable) 30%, transparent 80%)",
          WebkitMaskImage: "radial-gradient(ellipse 70% 60% at 50% 45%, var(--color-sable) 30%, transparent 80%)",
        }}
      />
      <motion.div
        className="absolute top-[42%] left-1/2 size-[min(120vw,70rem)] -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{ background: "radial-gradient(circle, color-mix(in oklab, var(--color-gild) 20%, transparent) 0%, color-mix(in oklab, var(--color-gild) 6%, transparent) 30%, transparent 55%)" }}
        initial={false}
        animate={{ opacity: lit ? 1 : 0.15, scale: lit ? 1 : 0.6 }}
        transition={{ duration: 1.4, ease: EASE }}
      />
      <div className="scanlines absolute inset-0" />
      <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse at 50% 45%, transparent 55%, var(--color-sable) 100%)" }} />
    </div>
  );
}

/** The 80-byte header on a terminal card: each field decodes from noise, then the block hash types out. */
function HeaderCard({
  rows,
  hash,
  label,
  showHash,
}: {
  rows: { k: string; raw: string; dec: string }[];
  hash: string | null;
  label: string;
  showHash: boolean;
}) {
  return (
    <div className="ticks rounded-[16px] border border-seam bg-pelt/85 shadow-float backdrop-blur-xl">
      <div className="flex items-center justify-between gap-3 border-b border-seam px-4 py-2.5 sm:px-5">
        <span className="flex items-center gap-1.5" aria-hidden>
          <span className="size-2 rounded-full bg-bone/15" />
          <span className="size-2 rounded-full bg-bone/15" />
          <span className="size-2 rounded-full bg-gild shadow-[0_0_8px_var(--color-gild)]" />
        </span>
        <span className="truncate font-mono text-[0.6rem] tracking-[0.14em] text-ash uppercase sm:text-[0.66rem]">{copy.intro.headerTitle}</span>
      </div>
      <p className="sr-only">{label}</p>
      <dl className="grid grid-cols-[3.6rem_1fr] gap-x-3 gap-y-1.5 px-4 py-4 font-mono text-[0.64rem] leading-snug sm:grid-cols-[4.5rem_1fr] sm:px-5 sm:text-[0.78rem]">
        {rows.map((r, i) => (
          <div key={r.k} className="contents">
            <dt className="text-gild/80">{r.k}</dt>
            <dd className="break-all text-bone">
              <Decode text={r.raw} delay={0.08 + i * 0.16} duration={0.5} />
              {r.dec && <Decode text={`  ${r.dec}`} delay={0.3 + i * 0.16} duration={0.3} className="text-ash" />}
            </dd>
          </div>
        ))}
      </dl>
      <div className="border-t border-seam px-4 py-3.5 sm:px-5">
        <div className="grid grid-cols-[3.6rem_1fr] gap-x-3 font-mono text-[0.64rem] leading-snug sm:grid-cols-[4.5rem_1fr] sm:text-[0.78rem]">
          <span className="text-ash">{copy.intro.hashLabel}</span>
          <span className="break-all text-glow">{showHash && hash ? <Decode text={hash} delay={0} duration={0.55} /> : " "}</span>
        </div>
        <p className="mt-2 text-[0.64rem] text-ash sm:text-[0.7rem]">{copy.intro.hashNote}</p>
      </div>
    </div>
  );
}

const HEX = "0123456789abcdef";

/** Text that resolves left to right out of random hex, like a decoder locking on. */
function Decode({ text, delay, duration, className }: { text: string; delay: number; duration: number; className?: string }) {
  const [t, setT] = useState(0);
  useEffect(() => {
    const c = animate(0, 1, { delay, duration, ease: "linear", onUpdate: setT });
    return () => c.stop();
  }, [text, delay, duration]);
  const done = Math.floor(t * text.length);
  let out = text.slice(0, done);
  if (t > 0 && t < 1) {
    const tail = Math.min(6, text.length - done);
    for (let i = 0; i < tail; i++) out += text[done + i] === " " ? " " : HEX[Math.floor(Math.random() * 16)];
  }
  return <span className={cx("whitespace-pre-wrap", className)}>{t >= 1 ? text : out}</span>;
}

/** The mark drawn in lime line, then filled with light. Static when `animate` is false. */
function DrawnMark({ animate: run }: { animate: boolean }) {
  const line = { fill: "none", stroke: "var(--color-gild)", strokeWidth: 0.9, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const draw = (delay: number, duration: number) =>
    run ? { initial: { pathLength: 0, opacity: 0 }, animate: { pathLength: 1, opacity: 1 }, transition: { delay, duration, ease: [0.65, 0, 0.35, 1] as const } } : {};
  const fadeIn = (delay: number, duration = 0.5) =>
    run ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { delay, duration } } : {};
  return (
    <motion.svg
      viewBox="0 0 64 64"
      className="size-[clamp(6.5rem,15vw,9.5rem)] overflow-visible"
      initial={run ? { scale: 1.18 } : false}
      animate={{ scale: 1 }}
      transition={{ duration: 1.6, ease: EASE }}
      aria-hidden
    >
      <defs>
        <linearGradient id="intro-arch" x1="18" y1="12" x2="46" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--color-gild-light)" />
          <stop offset=".55" stopColor="var(--color-gild)" />
          <stop offset="1" stopColor="var(--color-gild-deep)" />
        </linearGradient>
        <filter id="intro-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <motion.path d={MARK.arch} {...line} filter="url(#intro-glow)" {...draw(0, 0.9)} />
      <motion.path d={MARK.seam} {...line} {...draw(0.55, 0.45)} />
      <motion.path d={MARK.arch} fill="url(#intro-arch)" filter="url(#intro-glow)" {...fadeIn(0.95, 0.5)} />
      <motion.path d={MARK.seam} stroke="var(--color-sable)" strokeWidth="2.8" strokeLinecap="round" {...fadeIn(1.05, 0.4)} />
      <motion.circle cx={MARK.key.cx} cy={MARK.key.cy} r={MARK.key.r} fill="var(--color-sable)" {...fadeIn(1.05, 0.4)} />
      <motion.path d={MARK.keyhole} fill="var(--color-sable)" {...fadeIn(1.05, 0.4)} />
      <motion.circle
        cx={MARK.orbit.cx}
        cy={MARK.orbit.cy}
        r={MARK.orbit.r}
        fill="none"
        stroke="var(--color-gild)"
        strokeWidth="1.8"
        filter="url(#intro-glow)"
        {...draw(0.7, 0.5)}
      />
      <motion.circle cx={MARK.orbit.cx} cy={MARK.orbit.cy} r={MARK.orbit.dot} fill="var(--color-gild)" {...fadeIn(1.1, 0.3)} />
    </motion.svg>
  );
}

/** Enter: lime pill with a magnetic hover, a pulsing lime ring, focus-visible ring, Enter/Space via the native button. */
const EnterButton = ({ ref, onEnter, disabled }: { ref: React.Ref<HTMLButtonElement>; onEnter: () => void; disabled: boolean }) => {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 260, damping: 18 });
  const sy = useSpring(y, { stiffness: 260, damping: 18 });
  const innerX = useTransform(sx, (v) => v * 0.35);
  const innerY = useTransform(sy, (v) => v * 0.35);
  return (
    <motion.div
      className="relative flex flex-col items-center p-3"
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        x.set((e.clientX - (r.left + r.width / 2)) * 0.25);
        y.set((e.clientY - (r.top + r.height / 2)) * 0.25);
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
        className="group relative grid h-14 min-w-48 place-items-center overflow-hidden rounded-full bg-gild px-10 text-[1.02rem] font-semibold tracking-[-0.01em] text-on-accent shadow-glow transition-colors hover:bg-gild-light focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gild"
        aria-describedby="intro-enter-hint"
      >
        <span className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-bone/50 to-transparent group-hover:animate-[sweep_0.9s_ease-out]" aria-hidden />
        <motion.span style={{ x: innerX, y: innerY }} className="relative flex items-center gap-3">
          {copy.intro.enter}
          <span aria-hidden className="transition-transform group-hover:translate-x-0.5">
            →
          </span>
        </motion.span>
      </motion.button>
      <span id="intro-enter-hint" className="mt-3 flex items-center gap-2 font-mono text-[0.62rem] tracking-[0.14em] text-ash uppercase">
        <kbd className="rounded-[5px] border border-seam-strong bg-pelt px-1.5 py-0.5 font-mono text-[0.6rem] text-bone">↵</kbd>
        {copy.intro.enterHint}
      </span>
    </motion.div>
  );
};
