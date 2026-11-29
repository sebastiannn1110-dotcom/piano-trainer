import {
  elapsedMsAtScoreBeat,
  locateRhythmPosition,
  type RhythmPosition,
  type RhythmTimeline,
} from "../domain/rhythm-timeline";

export interface MonotonicTimeSource {
  readonly now: () => number;
}

export type PracticeClockStatus =
  | "idle"
  | "count-in"
  | "running"
  | "paused"
  | "completed";

export interface PracticeClockSnapshot {
  readonly status: PracticeClockStatus;
  readonly nowMs: number;
  readonly startedAtMs: number | null;
  readonly elapsedMs: number;
  readonly timeline: RhythmTimeline;
  readonly position: RhythmPosition;
}

export interface SetPracticeTimelineOptions {
  /** Keeps the current musical beat stable while tempo/speed changes. */
  readonly preserveMusicalPosition?: boolean;
}

type InternalTransportState = "idle" | "active" | "paused" | "completed";

const systemMonotonicTime: MonotonicTimeSource = Object.freeze({
  now: () => globalThis.performance.now(),
});

/**
 * A timer-free transport. Calling snapshot projects position from one monotonic
 * origin, so throttled animation frames and background-tab jumps cannot cause
 * accumulated drift.
 */
export class PracticeClock {
  private projections:{at:number;elapsed:number;active:boolean}[]=[];
  private timelineValue: RhythmTimeline;
  private readonly timeSource: MonotonicTimeSource;
  private transportState: InternalTransportState = "idle";
  private activeSinceMs = 0;
  private accumulatedElapsedMs = 0;
  private startedAtMs: number | null = null;
  private lastObservedNowMs = Number.NEGATIVE_INFINITY;
  private completedAtMs: number | null = null;
  private completionOriginMs = 0;
  private completionOriginElapsedMs = 0;

  constructor(
    timeline: RhythmTimeline,
    timeSource: MonotonicTimeSource = systemMonotonicTime,
  ) {
    this.timelineValue = timeline;
    this.timeSource = timeSource;
    this.readNow();
  }

  get timeline(): RhythmTimeline {
    return this.timelineValue;
  }

  start(): PracticeClockSnapshot {
    const nowMs = this.readNow();
    if (this.transportState !== "idle") {
      return this.snapshotAt(nowMs);
    }
    this.accumulatedElapsedMs = 0;
    this.activeSinceMs = nowMs;
    this.startedAtMs = nowMs;
    this.projections=[{at:nowMs,elapsed:0,active:true}];
    this.completedAtMs = null;
    this.transportState =
      this.timelineValue.totalDurationMs <= 0 ? "completed" : "active";
    return this.snapshotAt(nowMs);
  }

  pause(): PracticeClockSnapshot {
    const nowMs = this.readNow();
    this.synchronize(nowMs);
    if (this.transportState === "active") {
      this.projections.push({at:nowMs,elapsed:this.accumulatedElapsedMs,active:false});
      this.transportState = "paused";
    }
    return this.snapshotAt(nowMs);
  }

  resume(): PracticeClockSnapshot {
    const nowMs = this.readNow();
    if (this.transportState === "paused") {
      this.projections.push({at:nowMs,elapsed:this.accumulatedElapsedMs,active:true});
      this.activeSinceMs = nowMs;
      this.transportState = "active";
    }
    return this.snapshotAt(nowMs);
  }

  stop(): PracticeClockSnapshot {
    const nowMs = this.readNow();
    this.transportState = "idle";
    this.accumulatedElapsedMs = 0;
    this.activeSinceMs = nowMs;
    this.startedAtMs = null;
    this.projections=[];
    this.completedAtMs = null;
    return this.snapshotAt(nowMs);
  }

  restart(): PracticeClockSnapshot {
    const nowMs = this.readNow();
    this.accumulatedElapsedMs = 0;
    this.activeSinceMs = nowMs;
    this.startedAtMs = nowMs;
    this.projections=[{at:nowMs,elapsed:0,active:true}];
    this.completedAtMs = null;
    this.transportState =
      this.timelineValue.totalDurationMs <= 0 ? "completed" : "active";
    return this.snapshotAt(nowMs);
  }

  /**
   * Replaces tempo/speed/count-in data. By default the score playhead remains
   * on the same musical beat; this is the safe operation for a live speed edit.
   */
  configure(
    timeline: RhythmTimeline,
    options: SetPracticeTimelineOptions = {},
  ): PracticeClockSnapshot {
    const nowMs = this.readNow();
    this.synchronize(nowMs);
    const previousTimeline = this.timelineValue;
    const previousPosition = locateRhythmPosition(
      previousTimeline,
      this.accumulatedElapsedMs,
    );
    const preserve = options.preserveMusicalPosition ?? true;
    this.timelineValue = timeline;

    if (this.transportState === "idle") {
      this.accumulatedElapsedMs = 0;
    } else if (this.transportState === "completed") {
      this.accumulatedElapsedMs = timeline.totalDurationMs;
    } else if (!preserve) {
      this.accumulatedElapsedMs = Math.min(
        this.accumulatedElapsedMs,
        timeline.totalDurationMs,
      );
    } else if (previousPosition.phase === "count-in") {
      const progress =
        previousTimeline.countInDurationMs <= 0
          ? 1
          : previousPosition.elapsedMs / previousTimeline.countInDurationMs;
      this.accumulatedElapsedMs = Math.min(
        timeline.countInDurationMs * progress,
        timeline.totalDurationMs,
      );
    } else {
      this.accumulatedElapsedMs = elapsedMsAtScoreBeat(
        timeline,
        previousPosition.scoreBeat,
      );
    }

    if (this.accumulatedElapsedMs >= timeline.totalDurationMs) {
      this.accumulatedElapsedMs = timeline.totalDurationMs;
      this.transportState = "completed";
      this.completedAtMs = nowMs;
      this.completionOriginMs = nowMs;
      this.completionOriginElapsedMs = timeline.totalDurationMs;
    } else if (this.transportState === "active") {
      this.activeSinceMs = nowMs;
    }
    this.projections.push({at:nowMs,elapsed:this.accumulatedElapsedMs,active:this.transportState==="active"});
    return this.snapshotAt(nowMs);
  }

  /** Backwards-compatible descriptive alias for configure. */
  setTimeline(
    timeline: RhythmTimeline,
    options: SetPracticeTimelineOptions = {},
  ): PracticeClockSnapshot {
    return this.configure(timeline, options);
  }

  wasPausedAt(at:number):boolean {return [...this.projections].reverse().find(segment=>segment.at<=at)?.active===false;}

  /** Projects an incoming monotonic MIDI timestamp onto musical score time. */
  scoreTimeAt(monotonicTimeMs: number): RhythmPosition {
    if (!Number.isFinite(monotonicTimeMs)) {
      throw new RangeError("Monotonic timestamp must be finite");
    }
    const segment=[...this.projections].reverse().find(item=>item.at<=monotonicTimeMs);
    if(segment)return locateRhythmPosition(this.timelineValue,segment.elapsed+(segment.active?monotonicTimeMs-segment.at:0));
    let elapsedMs = this.accumulatedElapsedMs;
    if (this.transportState === "active") {
      elapsedMs += monotonicTimeMs - this.activeSinceMs;
    } else if (
      this.transportState === "completed" &&
      this.completedAtMs !== null
    ) {
      elapsedMs =
        monotonicTimeMs <= this.completedAtMs
          ? this.completionOriginElapsedMs +
            (monotonicTimeMs - this.completionOriginMs)
          : this.timelineValue.totalDurationMs +
            (monotonicTimeMs - this.completedAtMs);
    }
    return locateRhythmPosition(this.timelineValue, elapsedMs);
  }

  /**
   * Returns the projected monotonic timestamp for a musical quarter-note beat.
   * A paused/stopped clock intentionally has no moving wall-time projection.
   */
  monotonicTimeAt(scoreBeat: number): number | null {
    if (this.transportState !== "active") {
      return null;
    }
    if (!Number.isFinite(scoreBeat)) {
      throw new RangeError("Score beat must be finite");
    }
    const targetElapsedMs =
      scoreBeat < 0
        ? Math.max(
            0,
            this.timelineValue.scoreStartElapsedMs +
              (scoreBeat * 60_000) /
                this.timelineValue.initialEffectiveBpm,
          )
        : elapsedMsAtScoreBeat(this.timelineValue, scoreBeat);
    return (
      this.activeSinceMs + targetElapsedMs - this.accumulatedElapsedMs
    );
  }

  snapshot(): PracticeClockSnapshot {
    return this.snapshotAt(this.readNow());
  }

  private readNow(): number {
    const sampled = this.timeSource.now();
    if (!Number.isFinite(sampled)) {
      throw new RangeError("Monotonic time source must return a finite number");
    }
    this.lastObservedNowMs = Math.max(this.lastObservedNowMs, sampled);
    return this.lastObservedNowMs;
  }

  private synchronize(nowMs: number): void {
    if (this.transportState !== "active") {
      return;
    }
    const originMs = this.activeSinceMs;
    const originElapsedMs = this.accumulatedElapsedMs;
    const projectedElapsedMs =
      originElapsedMs + Math.max(0, nowMs - originMs);
    if (projectedElapsedMs >= this.timelineValue.totalDurationMs) {
      this.completionOriginMs = originMs;
      this.completionOriginElapsedMs = originElapsedMs;
      this.completedAtMs =
        originMs +
        Math.max(0, this.timelineValue.totalDurationMs - originElapsedMs);
      this.accumulatedElapsedMs = this.timelineValue.totalDurationMs;
      this.transportState = "completed";
      return;
    }
    this.accumulatedElapsedMs = projectedElapsedMs;
    this.activeSinceMs = nowMs;
  }

  private snapshotAt(nowMs: number): PracticeClockSnapshot {
    this.synchronize(nowMs);
    const position = locateRhythmPosition(
      this.timelineValue,
      this.accumulatedElapsedMs,
    );
    let status: PracticeClockStatus;
    if (this.transportState === "idle") {
      status = "idle";
    } else if (this.transportState === "paused") {
      status = "paused";
    } else if (this.transportState === "completed") {
      status = "completed";
    } else {
      status = position.phase === "count-in" ? "count-in" : "running";
    }
    return Object.freeze({
      status,
      nowMs,
      startedAtMs: this.startedAtMs,
      elapsedMs: this.accumulatedElapsedMs,
      timeline: this.timelineValue,
      position,
    });
  }
}
