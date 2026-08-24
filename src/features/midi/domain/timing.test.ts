import { describe, expect, it } from "vitest";
import {
  calculateMidiLatencyMs,
  createMidiEventTiming,
  normalizeMidiTimestamp,
} from "./timing";

describe("MIDI event timing", () => {
  it("calculates approximate latency for timestamps on the same clock", () => {
    expect(createMidiEventTiming(100.25, 107.75)).toEqual({
      timestamp: 100.25,
      observedAt: 107.75,
      latencyMs: 7.5,
    });
  });

  it("clamps timestamps and negative clock skew to zero", () => {
    expect(normalizeMidiTimestamp(-20)).toBe(0);
    expect(createMidiEventTiming(-20, -1)).toEqual({
      timestamp: 0,
      observedAt: 0,
      latencyMs: 0,
    });
    expect(calculateMidiLatencyMs(200, 199)).toBe(0);
    expect(calculateMidiLatencyMs(-20, 10)).toBe(10);
  });

  it.each([undefined, null, Number.NaN, Number.POSITIVE_INFINITY, "100"])(
    "treats %s as an unavailable timestamp",
    (value) => {
      expect(normalizeMidiTimestamp(value)).toBeNull();
    },
  );

  it("does not invent latency if either timestamp is unavailable", () => {
    expect(createMidiEventTiming(undefined, 100)).toEqual({
      timestamp: null,
      observedAt: 100,
      latencyMs: null,
    });
    expect(calculateMidiLatencyMs(100, null)).toBeNull();
    expect(calculateMidiLatencyMs(Number.MAX_VALUE, Number.POSITIVE_INFINITY)).toBeNull();
  });
});
