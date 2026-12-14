import { describe, expect, it } from "vitest";
import { dbToGain, IMPULSE_SECONDS, PEAK_DBFS, SAT_MAX_PER_SECOND, SoundEngine, type SoundName } from "@/lib/audio";

// A minimal stand-in for the Web Audio graph: just enough to observe connections, scheduling and
// disconnection. It lives only in this test.

class FakeParam {
  value: number;
  constructor(v = 0) {
    this.value = v;
  }
  setValueAtTime(v: number) {
    this.value = v;
    return this;
  }
  linearRampToValueAtTime(v: number) {
    this.value = v;
    return this;
  }
  exponentialRampToValueAtTime(v: number) {
    this.value = v;
    return this;
  }
  setTargetAtTime(v: number) {
    this.value = v;
    return this;
  }
  cancelScheduledValues() {
    return this;
  }
}

class FakeNode {
  outputs = new Set<unknown>();
  disconnected = 0;
  constructor(readonly ctx: FakeContext, readonly kind: string) {
    ctx.created.push(this);
  }
  connect<T>(dest: T): T {
    this.outputs.add(dest);
    return dest;
  }
  disconnect() {
    this.outputs.clear();
    this.disconnected += 1;
  }
  get connected() {
    return this.outputs.size > 0;
  }
}

class FakeSource extends FakeNode {
  onended: (() => void) | null = null;
  started = false;
  stopped = false;
  frequency = new FakeParam(440);
  playbackRate = new FakeParam(1);
  type = "sine";
  buffer: unknown = null;
  loop = false;
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
  }
  /** What the audio thread would do when the scheduled stop time passes. */
  end() {
    this.onended?.();
  }
}

class FakeContext {
  created: FakeNode[] = [];
  currentTime = 0;
  sampleRate = 4000;
  state: "running" | "suspended" | "closed" = "running";
  destination = { kind: "destination" };
  closed = false;
  createGain() {
    return Object.assign(new FakeNode(this, "gain"), { gain: new FakeParam(1) });
  }
  createDynamicsCompressor() {
    return Object.assign(new FakeNode(this, "compressor"), {
      threshold: new FakeParam(),
      knee: new FakeParam(),
      ratio: new FakeParam(),
      attack: new FakeParam(),
      release: new FakeParam(),
    });
  }
  createConvolver() {
    return Object.assign(new FakeNode(this, "convolver"), { buffer: null as unknown });
  }
  createBiquadFilter() {
    return Object.assign(new FakeNode(this, "filter"), { type: "lowpass", frequency: new FakeParam(), Q: new FakeParam() });
  }
  createOscillator() {
    return new FakeSource(this, "osc");
  }
  createBufferSource() {
    return new FakeSource(this, "buffer");
  }
  createBuffer(channels: number, length: number, sampleRate: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (c: number) => data[c]! };
  }
  async resume() {
    this.state = "running";
  }
  async suspend() {
    this.state = "suspended";
  }
  async close() {
    this.closed = true;
    this.state = "closed";
  }
}

function setup(opts: { now?: () => number; muted?: boolean } = {}) {
  let ctx!: FakeContext;
  const store = new Map<string, string>();
  if (opts.muted) store.set("sound:muted", "1");
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const engine = new SoundEngine({
    createContext: () => {
      ctx = new FakeContext();
      return ctx as unknown as AudioContext;
    },
    storage,
    now: opts.now,
  });
  return { engine, store, get ctx() {
    return ctx;
  } };
}

const sourcesOf = (ctx: FakeContext, from: number) => ctx.created.slice(from).filter((n): n is FakeSource => n instanceof FakeSource);

describe("SoundEngine", () => {
  it("creates no audio context until start(), i.e. until the user presses Enter", async () => {
    let made = 0;
    const engine = new SoundEngine({
      createContext: () => {
        made += 1;
        return new FakeContext() as unknown as AudioContext;
      },
    });
    engine.play("door");
    expect(made).toBe(0);
    expect(engine.started).toBe(false);
    await engine.start();
    await engine.start();
    expect(made).toBe(1);
    expect(engine.started).toBe(true);
  });

  it("sets the master gain to the −12 dBFS peak behind a limiter and builds a 1.6 s impulse", async () => {
    const t = setup();
    await t.engine.start();
    const master = t.ctx.created.find((n) => n.kind === "gain") as FakeNode & { gain: FakeParam };
    expect(master.gain.value).toBeCloseTo(dbToGain(PEAK_DBFS), 10);
    expect(PEAK_DBFS).toBeLessThanOrEqual(-12);
    const limiter = t.ctx.created.find((n) => n.kind === "compressor") as FakeNode & { threshold: FakeParam };
    expect(limiter.threshold.value).toBe(PEAK_DBFS);
    expect(limiter.outputs.has(t.ctx.destination)).toBe(true);
    const conv = t.ctx.created.find((n) => n.kind === "convolver") as FakeNode & { buffer: { duration: number } };
    expect(conv.buffer.duration).toBeCloseTo(IMPULSE_SECONDS, 2);
  });

  const oneShots: SoundName[] = ["door", "sat", "fill", "burn", "alarm", "confirm"];
  for (const name of oneShots) {
    it(`disconnects every node of "${name}" once its sources have ended`, async () => {
      const t = setup();
      await t.engine.start();
      const before = t.ctx.created.length;
      t.engine.play(name, { index: 3 });
      const nodes = t.ctx.created.slice(before);
      const sources = sourcesOf(t.ctx, before);
      expect(nodes.length).toBeGreaterThan(0);
      expect(sources.length).toBeGreaterThan(0);
      expect(sources.every((s) => s.started && s.stopped)).toBe(true);
      expect(t.engine.activeVoices).toBe(1);

      // Ending all but one source keeps the voice alive.
      sources.slice(0, -1).forEach((s) => s.end());
      expect(t.engine.activeVoices).toBe(1);

      sources.at(-1)!.end();
      expect(t.engine.activeVoices).toBe(0);
      for (const n of nodes) {
        expect(n.disconnected).toBeGreaterThan(0);
        expect(n.connected).toBe(false);
      }
      for (const s of sources) expect(s.onended).toBeNull();
    });
  }

  it("the bed loops until stopped, then releases its nodes", async () => {
    const t = setup();
    await t.engine.start();
    const before = t.ctx.created.length;
    t.engine.play("bed");
    t.engine.play("bed"); // idempotent
    const sources = sourcesOf(t.ctx, before);
    expect(t.engine.activeVoices).toBe(1);
    expect(sources.every((s) => s.started && !s.stopped)).toBe(true);
    t.engine.stopBed();
    expect(sources.every((s) => s.stopped)).toBe(true);
    sources.forEach((s) => s.end());
    expect(t.engine.activeVoices).toBe(0);
    expect(t.ctx.created.slice(before).every((n) => !n.connected)).toBe(true);
  });

  it("throttles sat ticks to the configured rate", async () => {
    let now = 0;
    const t = setup({ now: () => now });
    await t.engine.start();
    const before = t.ctx.created.length;
    for (let i = 0; i < 10; i++) t.engine.play("sat");
    expect(t.engine.activeVoices).toBe(1);
    now += 1000 / SAT_MAX_PER_SECOND;
    t.engine.play("sat");
    expect(t.engine.activeVoices).toBe(2);
    sourcesOf(t.ctx, before).forEach((s) => s.end());
    expect(t.engine.activeVoices).toBe(0);
  });

  it("persists mute, plays nothing while muted and ramps the master to zero", async () => {
    const t = setup();
    await t.engine.start();
    t.engine.setMuted(true);
    expect(t.store.get("sound:muted")).toBe("1");
    const master = t.ctx.created.find((n) => n.kind === "gain") as FakeNode & { gain: FakeParam };
    expect(master.gain.value).toBe(0);
    const before = t.ctx.created.length;
    t.engine.play("door");
    expect(t.ctx.created.length).toBe(before);
    t.engine.setMuted(false);
    expect(t.store.get("sound:muted")).toBe("0");
    expect(master.gain.value).toBeCloseTo(dbToGain(PEAK_DBFS), 10);

    const restored = setup({ muted: true });
    expect(restored.engine.muted).toBe(true);
  });

  it("auto-mutes while the document is hidden", async () => {
    const t = setup();
    await t.engine.start();
    const master = t.ctx.created.find((n) => n.kind === "gain") as FakeNode & { gain: FakeParam };
    t.engine.setHidden(true);
    expect(master.gain.value).toBe(0);
    t.engine.setHidden(false);
    expect(master.gain.value).toBeCloseTo(dbToGain(PEAK_DBFS), 10);
  });

  it("dispose disconnects everything and closes the context", async () => {
    const t = setup();
    await t.engine.start();
    t.engine.play("bed");
    t.engine.play("door");
    await t.engine.dispose();
    expect(t.ctx.closed).toBe(true);
    expect(t.engine.activeVoices).toBe(0);
    expect(t.ctx.created.every((n) => !n.connected)).toBe(true);
    expect(t.engine.started).toBe(false);
  });
});
