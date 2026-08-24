export interface MidiEventTiming {
  /** High-resolution timestamp supplied with the MIDI packet, in milliseconds. */
  readonly timestamp: number | null;
  /** High-resolution time at which the application observed the packet. */
  readonly observedAt: number | null;
  /** Approximate processing latency. Never negative. */
  readonly latencyMs: number | null;
}

/** Makes a high-resolution timestamp finite and non-negative. */
export function normalizeMidiTimestamp(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }

  return Math.max(0, value);
}

/**
 * Calculates latency for timestamps from the same clock (normally
 * `performance.now()`). Clock skew is clamped to zero.
 */
export function calculateMidiLatencyMs(
  timestampValue: unknown,
  observedAtValue: unknown,
): number | null {
  const timestamp = normalizeMidiTimestamp(timestampValue);
  const observedAt = normalizeMidiTimestamp(observedAtValue);
  if (timestamp === null || observedAt === null) {
    return null;
  }

  const difference = observedAt - timestamp;
  if (!Number.isFinite(difference)) {
    return null;
  }

  return Math.max(0, difference);
}

export function createMidiEventTiming(
  timestampValue: unknown,
  observedAtValue: unknown,
): MidiEventTiming {
  const timestamp = normalizeMidiTimestamp(timestampValue);
  const observedAt = normalizeMidiTimestamp(observedAtValue);

  return {
    timestamp,
    observedAt,
    latencyMs: calculateMidiLatencyMs(timestamp, observedAt),
  };
}
