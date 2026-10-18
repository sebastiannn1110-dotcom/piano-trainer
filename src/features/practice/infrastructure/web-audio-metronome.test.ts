import { describe, expect, it, vi } from "vitest";
import {
  WebAudioMetronome,
  type AudioContextPort,
} from "@/features/practice/infrastructure/web-audio-metronome";

interface ScheduledValue {
  readonly kind: "set" | "linear" | "exponential";
  readonly value: number;
  readonly time: number;
}

class FakeAudioParam {
  readonly values: ScheduledValue[] = [];

  setValueAtTime(value: number, time: number): this {
    this.values.push({ kind: "set", value, time });
    return this;
  }

  linearRampToValueAtTime(value: number, time: number): this {
    this.values.push({ kind: "linear", value, time });
    return this;
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    this.values.push({ kind: "exponential", value, time });
    return this;
  }
}

class FakeOscillator {
  readonly frequency = new FakeAudioParam();
  type: OscillatorType = "sine";
  onended: (() => void) | null = null;
  readonly starts: number[] = [];
  readonly stops: number[] = [];
  disconnectCalls = 0;

  connect(): undefined {
    return undefined;
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }

  start(when = 0): void {
    this.starts.push(when);
  }

  stop(when = 0): void {
    this.stops.push(when);
  }
}

class FakeGain {
  readonly gain = new FakeAudioParam();
  disconnectCalls = 0;

  connect(): undefined {
    return undefined;
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }
}

class FakeAudioContext implements AudioContextPort {
  currentTime = 20;
  readonly destination = {};
  state = "suspended";
  readonly oscillators: FakeOscillator[] = [];
  readonly gains: FakeGain[] = [];
  resumeCalls = 0;
  closeCalls = 0;

  createOscillator(): FakeOscillator {
    const oscillator = new FakeOscillator();
    this.oscillators.push(oscillator);
    return oscillator;
  }

  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }

  async resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = "running";
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
    this.state = "closed";
  }
}

describe("WebAudioMetronome", () => {
  it("lazily creates and resumes one context from a user gesture", async () => {
    const context = new FakeAudioContext();
    const factory = vi.fn(() => context);
    const metronome = new WebAudioMetronome({ contextFactory: factory });

    expect(factory).not.toHaveBeenCalled();
    await expect(metronome.prepareFromUserGesture()).resolves.toBe(true);
    await expect(metronome.prepareFromUserGesture()).resolves.toBe(true);

    expect(factory).toHaveBeenCalledTimes(1);
    expect(context.resumeCalls).toBe(1);
  });

  it("converts monotonic deadlines to audio time and clamps late ticks", async () => {
    const context = new FakeAudioContext();
    const metronome = new WebAudioMetronome({
      contextFactory: () => context,
      now: () => 1_000,
    });
    await metronome.prepareFromUserGesture();

    expect(
      metronome.scheduleTick({
        deadlineMs: 1_250,
        accented: false,
        volume: 0.4,
      }),
    ).toBe(true);
    expect(
      metronome.scheduleTick({
        deadlineMs: 900,
        accented: false,
        volume: 0.4,
      }),
    ).toBe(true);

    expect(context.oscillators[0]?.starts).toEqual([20.25]);
    expect(context.oscillators[1]?.starts).toEqual([20]);
  });

  it("uses a distinct accent and applies normalized volume", async () => {
    const context = new FakeAudioContext();
    const metronome = new WebAudioMetronome({
      contextFactory: () => context,
      now: () => 0,
    });
    await metronome.prepareFromUserGesture();

    metronome.scheduleTick({ deadlineMs: 0, accented: false, volume: 0.35 });
    metronome.scheduleTick({ deadlineMs: 0, accented: true, volume: 5 });

    const regularFrequency = context.oscillators[0]?.frequency.values[0]?.value;
    const accentFrequency = context.oscillators[1]?.frequency.values[0]?.value;
    const regularPeak = context.gains[0]?.gain.values.find(
      ({ kind }) => kind === "linear",
    )?.value;
    const accentPeak = context.gains[1]?.gain.values.find(
      ({ kind }) => kind === "linear",
    )?.value;

    expect(accentFrequency).toBeGreaterThan(regularFrequency ?? 0);
    expect(context.oscillators[1]?.stops[0]).toBeGreaterThan(
      context.oscillators[0]?.stops[0] ?? 0,
    );
    expect(regularPeak).toBe(0.35);
    expect(accentPeak).toBe(1);
    expect(
      metronome.scheduleTick({ deadlineMs: 0, accented: false, volume: 0 }),
    ).toBe(false);
    expect(context.oscillators).toHaveLength(2);
  });

  it("cancels scheduled clicks and closes its context once", async () => {
    const context = new FakeAudioContext();
    const metronome = new WebAudioMetronome({
      contextFactory: () => context,
      now: () => 0,
    });
    await metronome.prepareFromUserGesture();
    metronome.scheduleTick({ deadlineMs: 5_000, accented: false, volume: 0.5 });
    metronome.scheduleTick({ deadlineMs: 6_000, accented: true, volume: 0.5 });

    context.currentTime = 21;
    metronome.silence();

    expect(context.oscillators[0]?.stops).toEqual([25.045, 21]);
    expect(context.oscillators[1]?.stops).toEqual([26.065, 21]);
    expect(context.oscillators.every(({ disconnectCalls }) => disconnectCalls === 1)).toBe(
      true,
    );
    expect(context.gains.every(({ disconnectCalls }) => disconnectCalls === 1)).toBe(
      true,
    );

    await metronome.dispose();
    await metronome.dispose();
    expect(context.closeCalls).toBe(1);
    await expect(metronome.prepareFromUserGesture()).resolves.toBe(false);
  });

  it("is a safe no-op when Web Audio is unavailable", async () => {
    const metronome = new WebAudioMetronome({ contextFactory: () => null });

    await expect(metronome.prepareFromUserGesture()).resolves.toBe(false);
    expect(
      metronome.scheduleTick({ deadlineMs: 100, accented: true, volume: 1 }),
    ).toBe(false);
    expect(() => metronome.silence()).not.toThrow();
    await expect(metronome.dispose()).resolves.toBeUndefined();
  });

  it("releases its AudioContext and can prepare a fresh one after lifecycle cleanup", async () => {
    const first = new FakeAudioContext();
    const second = new FakeAudioContext();
    const contexts = [first, second];
    const factory = vi.fn(() => contexts.shift() ?? null);
    const metronome = new WebAudioMetronome({ contextFactory: factory });

    await expect(metronome.prepareFromUserGesture()).resolves.toBe(true);
    await metronome.release();

    expect(first.closeCalls).toBe(1);
    await expect(metronome.prepareFromUserGesture()).resolves.toBe(true);
    expect(factory).toHaveBeenCalledTimes(2);

    await metronome.dispose();
    expect(second.closeCalls).toBe(1);
    await expect(metronome.prepareFromUserGesture()).resolves.toBe(false);
  });

  it("contains a rejected resume without leaking the error", async () => {
    const context = new FakeAudioContext();
    context.resume = vi.fn().mockRejectedValue(new Error("autoplay blocked"));
    const metronome = new WebAudioMetronome({
      contextFactory: () => context,
    });

    await expect(metronome.prepareFromUserGesture()).resolves.toBe(false);
    expect(
      metronome.scheduleTick({ deadlineMs: 100, accented: false, volume: 1 }),
    ).toBe(false);
  });
});
