// Synthesised sound (section 13.3). No audio files. One master gain, created only after the user presses
// Enter (or turns sound on). Every voice disconnects all of its nodes once its last source has ended.

export type SoundName = "bed" | "door" | "sat" | "fill" | "burn" | "alarm" | "confirm";

/** Peak output level. The master gain sits here and a hard-knee limiter catches overlapping voices. */
export const PEAK_DBFS = -12;
export const BED_DBFS = -36;
export const IMPULSE_SECONDS = 1.6;
export const SAT_MAX_PER_SECOND = 30;
const MUTE_KEY = "sound:muted";

export const dbToGain = (db: number) => 10 ** (db / 20);
/** Gain of a voice relative to the master, so that the voice peaks at `dbfs` absolute. */
const rel = (dbfs: number) => dbToGain(dbfs - PEAK_DBFS);

interface Voice {
  nodes: AudioNode[];
  pending: number;
}

export interface SoundEngineOptions {
  createContext: () => AudioContext;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  /** Wall clock in ms, used for throttling. */
  now?: () => number;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private wet: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private voices = new Set<Voice>();
  private bedVoice: { voice: Voice; stop: () => void } | null = null;
  private noise: { white: AudioBuffer; brown: AudioBuffer } | null = null;
  private lastSatAt = -Infinity;
  private hidden = false;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  muted: boolean;

  constructor(private readonly opts: SoundEngineOptions) {
    this.muted = opts.storage?.getItem(MUTE_KEY) === "1";
  }

  get started(): boolean {
    return this.ctx !== null;
  }

  /** Number of voices whose nodes are still connected (the bed counts as one while it plays). */
  get activeVoices(): number {
    return this.voices.size;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  /** Create the context and graph (first call), then resume. Must run inside a user gesture. */
  async start(): Promise<void> {
    if (!this.ctx) {
      const ctx = this.opts.createContext();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted || this.hidden ? 0 : dbToGain(PEAK_DBFS);
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = PEAK_DBFS;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.1;
      master.connect(limiter);
      limiter.connect(ctx.destination);

      const convolver = ctx.createConvolver();
      convolver.buffer = makeImpulse(ctx, IMPULSE_SECONDS);
      const wet = ctx.createGain();
      wet.gain.value = 0.28;
      wet.connect(convolver);
      convolver.connect(master);

      this.master = master;
      this.limiter = limiter;
      this.convolver = convolver;
      this.wet = wet;
      this.noise = { white: makeNoise(ctx, "white", 2), brown: makeNoise(ctx, "brown", 4) };
    }
    if (this.ctx.state === "suspended" && !this.hidden) await this.ctx.resume();
    this.emit();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.opts.storage?.setItem(MUTE_KEY, muted ? "1" : "0");
    this.applyLevel();
    this.emit();
  }

  /** Auto-mute while the document is hidden; suspend the context shortly after to save power. */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.applyLevel();
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
    if (!this.ctx) return;
    if (hidden) {
      this.suspendTimer = setTimeout(() => {
        if (this.hidden && this.ctx?.state === "running") void this.ctx.suspend();
      }, 300);
    } else if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
  }

  private applyLevel() {
    if (!this.ctx || !this.master) return;
    const target = this.muted || this.hidden ? 0 : dbToGain(PEAK_DBFS);
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(target, t + 0.12);
  }

  play(name: SoundName, opts: { index?: number } = {}): void {
    if (!this.ctx || this.muted) return;
    switch (name) {
      case "bed":
        return this.startBed();
      case "door":
        return this.door();
      case "sat":
        return this.sat();
      case "fill":
        return this.fill();
      case "burn":
        return this.burn();
      case "alarm":
        return this.alarm();
      case "confirm":
        return this.confirm(opts.index ?? 1);
    }
  }

  startBed(): void {
    if (!this.ctx || this.bedVoice) return;
    const ctx = this.ctx;
    const v = this.voice();
    const out = this.gain(v, 0);
    out.gain.setTargetAtTime(rel(BED_DBFS), ctx.currentTime, 1.2);
    out.connect(this.master!);

    // A low fifth: 41 Hz and 61.5 Hz, breathing slowly.
    const tone = this.gain(v, 0.6);
    tone.connect(out);
    for (const [f, g] of [
      [41, 0.6],
      [61.5, 0.4],
    ] as const) {
      const o = this.osc(v, "sine", f);
      const og = this.gain(v, g);
      o.connect(og).connect(tone);
    }
    const lfo = this.osc(v, "sine", 0.08);
    const depth = this.gain(v, 0.3);
    lfo.connect(depth).connect(tone.gain);

    // Brown noise, low-passed at 400 Hz.
    const n = this.source(v, this.noise!.brown, true);
    const lp = this.filter(v, "lowpass", 400, 0.7);
    const ng = this.gain(v, 0.35);
    n.connect(lp).connect(ng).connect(out);

    const sources = v.nodes.filter(isSource);
    for (const s of sources) s.start();
    this.bedVoice = {
      voice: v,
      stop: () => {
        const t = ctx.currentTime;
        out.gain.cancelScheduledValues(t);
        out.gain.setValueAtTime(out.gain.value, t);
        out.gain.linearRampToValueAtTime(0, t + 0.6);
        for (const s of sources) s.stop(t + 0.65);
      },
    };
  }

  stopBed(): void {
    this.bedVoice?.stop();
    this.bedVoice = null;
  }

  private door() {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const v = this.voice();
    const out = this.gain(v, 1);
    out.connect(this.master!);
    out.connect(this.wet!);

    // Thump: 55 Hz with a fast pitch drop.
    const o = this.osc(v, "sine", 55);
    o.frequency.setValueAtTime(55, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 0.35);
    const og = this.gain(v, 0);
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(0.8, t + 0.006);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.75);

    // Scrape: band-passed noise sweeping 200 → 1,200 Hz over 600 ms.
    const n = this.source(v, this.noise!.white, false);
    const bp = this.filter(v, "bandpass", 200, 2.2);
    bp.frequency.setValueAtTime(200, t);
    bp.frequency.exponentialRampToValueAtTime(1200, t + 0.6);
    const ng = this.gain(v, 0);
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(0.22, t + 0.08);
    ng.gain.linearRampToValueAtTime(0.0001, t + 0.62);
    n.connect(bp).connect(ng).connect(out);
    n.start(t);
    n.stop(t + 0.64);
  }

  private sat() {
    const now = (this.opts.now ?? Date.now)();
    if (now - this.lastSatAt < 1000 / SAT_MAX_PER_SECOND) return;
    this.lastSatAt = now;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const v = this.voice();
    const n = this.source(v, this.noise!.white, false);
    n.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.04;
    const bp = this.filter(v, "bandpass", 3000 * n.playbackRate.value, 6);
    const g = this.gain(v, 0);
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.004);
    n.connect(bp).connect(g).connect(this.master!);
    n.start(t, Math.random());
    n.stop(t + 0.006);
  }

  private fill() {
    const t = this.ctx!.currentTime;
    const v = this.voice();
    const out = this.gain(v, 1);
    out.connect(this.master!);
    out.connect(this.wet!);
    [587.33, 880].forEach((f, i) => {
      const s = t + i * 0.12;
      const o = this.osc(v, "triangle", f);
      const g = this.gain(v, 0);
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(0.28, s + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.42);
      o.connect(g).connect(out);
      o.start(s);
      o.stop(s + 0.45);
    });
  }

  private burn() {
    const t = this.ctx!.currentTime;
    const v = this.voice();
    const out = this.gain(v, 1);
    out.connect(this.master!);
    out.connect(this.wet!);
    const n = this.source(v, this.noise!.white, false);
    const hp = this.filter(v, "highpass", 2500, 0.7);
    const ng = this.gain(v, 0);
    ng.gain.setValueAtTime(0.3, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
    n.connect(hp).connect(ng).connect(out);
    n.start(t);
    n.stop(t + 0.03);
    const o = this.osc(v, "sine", 660);
    o.frequency.setValueAtTime(660, t);
    o.frequency.exponentialRampToValueAtTime(330, t + 0.16);
    const og = this.gain(v, 0);
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(0.32, t + 0.008);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.17);
  }

  private alarm() {
    const t = this.ctx!.currentTime;
    const v = this.voice();
    const out = this.gain(v, 1);
    out.connect(this.master!);
    for (const s of [t, t + 0.2]) {
      const o = this.osc(v, "sine", 70);
      const g = this.gain(v, 0);
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(0.75, s + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.16);
      o.connect(g).connect(out);
      o.start(s);
      o.stop(s + 0.18);
    }
  }

  private confirm(index: number) {
    const t = this.ctx!.currentTime;
    const v = this.voice();
    const out = this.gain(v, 1);
    out.connect(this.master!);
    out.connect(this.wet!);
    const i = Math.min(6, Math.max(1, Math.round(index)));
    const f = 660 * 2 ** ((i - 1) / 12);
    for (const [freq, level] of [
      [f, 0.24],
      [f * 2.76, 0.07],
    ] as const) {
      const o = this.osc(v, "sine", freq);
      const g = this.gain(v, 0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 1.15);
    }
  }

  /** Stop everything and close the context. */
  async dispose(): Promise<void> {
    this.stopBed();
    for (const v of this.voices) for (const n of v.nodes) safeDisconnect(n);
    this.voices.clear();
    for (const n of [this.wet, this.convolver, this.master, this.limiter]) if (n) safeDisconnect(n);
    const ctx = this.ctx;
    this.ctx = this.master = this.limiter = this.wet = this.convolver = null;
    if (ctx) await ctx.close();
    this.emit();
  }

  // ── node helpers: every node made here belongs to a voice and is disconnected when the voice ends ──

  private voice(): Voice {
    const v: Voice = { nodes: [], pending: 0 };
    this.voices.add(v);
    return v;
  }

  private track<N extends AudioNode>(v: Voice, n: N): N {
    v.nodes.push(n);
    if (isSource(n)) {
      v.pending += 1;
      n.onended = () => {
        v.pending -= 1;
        if (v.pending === 0) this.release(v);
      };
    }
    return n;
  }

  private release(v: Voice) {
    for (const n of v.nodes) {
      if (isSource(n)) n.onended = null;
      safeDisconnect(n);
    }
    v.nodes.length = 0;
    this.voices.delete(v);
    if (this.bedVoice?.voice === v) this.bedVoice = null;
  }

  private gain(v: Voice, value: number): GainNode {
    const g = this.track(v, this.ctx!.createGain());
    g.gain.value = value;
    return g;
  }

  private osc(v: Voice, type: OscillatorType, freq: number): OscillatorNode {
    const o = this.track(v, this.ctx!.createOscillator());
    o.type = type;
    o.frequency.value = freq;
    return o;
  }

  private filter(v: Voice, type: BiquadFilterType, freq: number, q: number): BiquadFilterNode {
    const f = this.track(v, this.ctx!.createBiquadFilter());
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  private source(v: Voice, buffer: AudioBuffer, loop: boolean): AudioBufferSourceNode {
    const s = this.track(v, this.ctx!.createBufferSource());
    s.buffer = buffer;
    s.loop = loop;
    return s;
  }
}

function isSource(n: AudioNode): n is AudioScheduledSourceNode {
  return typeof (n as AudioScheduledSourceNode).start === "function";
}

function safeDisconnect(n: AudioNode) {
  try {
    n.disconnect();
  } catch {
    // already disconnected
  }
}

/** Stereo impulse: decaying noise with a slightly darker right channel — a small stone room. */
export function makeImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const decay = (1 - i / len) ** 3.2;
      const white = Math.random() * 2 - 1;
      lp += (white - lp) * (ch === 0 ? 0.55 : 0.45);
      d[i] = lp * decay * (i < ctx.sampleRate * 0.004 ? i / (ctx.sampleRate * 0.004) : 1);
    }
  }
  return buf;
}

export function makeNoise(ctx: BaseAudioContext, kind: "white" | "brown", seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === "white") d[i] = w;
    else {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    }
  }
  return buf;
}
