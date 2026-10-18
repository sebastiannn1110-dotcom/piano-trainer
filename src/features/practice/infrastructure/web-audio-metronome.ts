export interface MetronomeTick {
  /** Absolute deadline from the same monotonic clock used by PracticeClock. */
  readonly deadlineMs: number;
  readonly accented: boolean;
  readonly volume: number;
}

export interface Metronome {
  prepareFromUserGesture(): Promise<boolean>;
  scheduleTick(tick: MetronomeTick): boolean;
  silence(): void;
  dispose(): Promise<void>;
}

interface AudioParamPort {
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
}

interface OscillatorPort {
  readonly frequency: AudioParamPort;
  type: OscillatorType;
  onended: (() => void) | null;
  connect(destination: unknown): unknown;
  disconnect(): void;
  start(when?: number): void;
  stop(when?: number): void;
}

interface GainPort {
  readonly gain: AudioParamPort;
  connect(destination: unknown): unknown;
  disconnect(): void;
}

export interface AudioContextPort {
  readonly currentTime: number;
  readonly destination: unknown;
  readonly state: string;
  createOscillator(): OscillatorPort;
  createGain(): GainPort;
  resume(): Promise<void>;
  close(): Promise<void>;
}

export type AudioContextFactory = () => AudioContextPort | null;

export interface WebAudioMetronomeOptions {
  readonly contextFactory?: AudioContextFactory;
  readonly now?: () => number;
}

interface ActiveClick {
  readonly oscillator: OscillatorPort;
  readonly gain: GainPort;
}

const REGULAR_FREQUENCY_HZ = 1_000;
const ACCENT_FREQUENCY_HZ = 1_600;
const REGULAR_DURATION_SECONDS = 0.045;
const ACCENT_DURATION_SECONDS = 0.065;
const ATTACK_SECONDS = 0.002;
const SILENT_GAIN = 0.0001;

function browserAudioContextFactory(): AudioContextPort | null {
  const scope = globalThis as unknown as {
    AudioContext?: new () => AudioContextPort;
    webkitAudioContext?: new () => AudioContextPort;
  };
  const Context = scope.AudioContext ?? scope.webkitAudioContext;

  if (Context === undefined) {
    return null;
  }

  try {
    return new Context();
  } catch {
    return null;
  }
}

function monotonicNow(): number {
  return globalThis.performance?.now() ?? Date.now();
}

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) {
    return 0;
  }

  return Math.min(1, Math.max(0, volume));
}

/**
 * Web Audio output only. PracticeClock owns all scheduling and calls
 * `scheduleTick`; this adapter deliberately creates no interval or timeout.
 */
export class WebAudioMetronome implements Metronome {
  private readonly contextFactory: AudioContextFactory;
  private readonly now: () => number;
  private context: AudioContextPort | null | undefined;
  private readonly activeClicks = new Set<ActiveClick>();
  private disposed = false;

  constructor(options: WebAudioMetronomeOptions = {}) {
    this.contextFactory = options.contextFactory ?? browserAudioContextFactory;
    this.now = options.now ?? monotonicNow;
  }

  async prepareFromUserGesture(): Promise<boolean> {
    if (this.disposed) {
      return false;
    }

    this.context ??= this.contextFactory();
    const context = this.context;
    if (context === null || context.state === "closed") {
      return false;
    }

    try {
      if (context.state !== "running") {
        await context.resume();
      }
      return (
        !this.disposed && this.context === context && context.state === "running"
      );
    } catch {
      return false;
    }
  }

  scheduleTick(tick: MetronomeTick): boolean {
    const context = this.context;
    if (
      this.disposed ||
      context === undefined ||
      context === null ||
      context.state !== "running"
    ) {
      return false;
    }

    const volume = clampVolume(tick.volume);
    if (volume === 0 || !Number.isFinite(tick.deadlineMs)) {
      return false;
    }

    const startTime =
      context.currentTime + Math.max(0, tick.deadlineMs - this.now()) / 1_000;
    const duration = tick.accented
      ? ACCENT_DURATION_SECONDS
      : REGULAR_DURATION_SECONDS;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const activeClick: ActiveClick = { oscillator, gain };

    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(
      tick.accented ? ACCENT_FREQUENCY_HZ : REGULAR_FREQUENCY_HZ,
      startTime,
    );
    gain.gain.setValueAtTime(SILENT_GAIN, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + ATTACK_SECONDS);
    gain.gain.exponentialRampToValueAtTime(
      SILENT_GAIN,
      startTime + duration,
    );

    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.onended = () => {
      this.activeClicks.delete(activeClick);
      oscillator.disconnect();
      gain.disconnect();
    };
    this.activeClicks.add(activeClick);
    oscillator.start(startTime);
    oscillator.stop(startTime + duration);
    return true;
  }

  silence(): void {
    const stopAt = this.context?.currentTime ?? 0;

    for (const click of this.activeClicks) {
      click.oscillator.onended = null;
      try {
        click.oscillator.stop(stopAt);
      } catch {
        // A source that has already ended is already silent.
      }
      click.oscillator.disconnect();
      click.gain.disconnect();
    }

    this.activeClicks.clear();
  }

  /**
   * Releases the current AudioContext while keeping this adapter reusable.
   * React may rehearse an effect cleanup in Strict Mode and then start the
   * same mounted workspace again, so UI ownership must not terminally dispose
   * the adapter during effect cleanup.
   */
  async release(): Promise<void> {
    this.silence();
    const context = this.context;
    this.context = undefined;

    if (context === undefined || context === null || context.state === "closed") {
      return;
    }

    try {
      await context.close();
    } catch {
      // Audio is optional; teardown must not break navigation or tests.
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    await this.release();
  }
}
