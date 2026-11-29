import { describe, expect, it } from "vitest";
import { createMusicalTime } from "@/features/score/domain/musical-time";
import type { Score } from "@/features/score/domain/score";
import { buildRhythmTimeline } from "../domain/rhythm-timeline";
import { PracticeClock, type MonotonicTimeSource } from "./practice-clock";

class FakeMonotonicTime implements MonotonicTimeSource {
  value = 10_000;

  readonly now = (): number => this.value;

  advance(milliseconds: number): void {
    this.value += milliseconds;
  }
}

function scoreFixture(measureCount = 2): Score {
  const duration = createMusicalTime(4);
  return {
    id: "clock-score",
    title: "Clock score",
    composer: null,
    tempo: { bpm: 120, source: "sound" },
    tempoMap: [],
    timeSignature: { beats: 4, beatType: 4 },
    keySignature: null,
    parts: [],
    staves: [],
    measures: Array.from({ length: measureCount }, (_, index) => ({
      id: `measure-${String(index)}`,
      index,
      displayNumber: String(index + 1),
      implicit: false,
      duration,
      durationBeats: 4,
      timeSignature: { beats: 4, beatType: 4 },
      keySignature: null,
      clefs: [],
      events: [],
    })),
    warnings: [],
    source: { format: "musicxml", name: null, contentHash: "clock" },
  };
}

describe("PracticeClock", () => {
  it("moves idle → count-in → running → completed from monotonic time", () => {
    const time = new FakeMonotonicTime();
    const timeline = buildRhythmTimeline(scoreFixture(1), [], { countIn: true });
    const clock = new PracticeClock(timeline, time);

    expect(clock.snapshot()).toMatchObject({ status: "idle", elapsedMs: 0 });
    expect(clock.start()).toMatchObject({
      status: "count-in",
      startedAtMs: 10_000,
      elapsedMs: 0,
    });
    time.advance(1_500);
    expect(clock.snapshot()).toMatchObject({
      status: "count-in",
      elapsedMs: 1_500,
      position: { scoreBeat: -1 },
    });
    time.advance(500);
    expect(clock.snapshot()).toMatchObject({
      status: "running",
      elapsedMs: 2_000,
      position: { scoreBeat: 0 },
    });
    time.advance(2_000);
    expect(clock.snapshot()).toMatchObject({
      status: "completed",
      elapsedMs: 4_000,
      position: { phase: "completed", scoreBeat: 4 },
    });
  });

  it("freezes for a five-second pause and resumes without drift", () => {
    const time = new FakeMonotonicTime();
    const clock = new PracticeClock(buildRhythmTimeline(scoreFixture(), []), time);

    clock.start();
    time.advance(1_000);
    expect(clock.pause()).toMatchObject({
      status: "paused",
      elapsedMs: 1_000,
      position: { scoreBeat: 2 },
    });
    time.advance(5_000);
    expect(clock.snapshot()).toMatchObject({
      status: "paused",
      elapsedMs: 1_000,
      position: { scoreBeat: 2 },
    });
    expect(clock.resume().status).toBe("running");
    time.advance(500);
    expect(clock.snapshot()).toMatchObject({
      status: "running",
      elapsedMs: 1_500,
      position: { scoreBeat: 3 },
    });
  });

  it("recovers a background-tab jump from one origin without interval counting", () => {
    const time = new FakeMonotonicTime();
    const clock = new PracticeClock(buildRhythmTimeline(scoreFixture(), []), time);

    clock.start();
    time.advance(3_500);
    expect(clock.snapshot()).toMatchObject({
      status: "running",
      elapsedMs: 3_500,
      position: {
        scoreBeat: 7,
        measureIndex: 1,
        beatInMeasure: 4,
      },
    });
    time.advance(50_000);
    expect(clock.snapshot()).toMatchObject({
      status: "completed",
      elapsedMs: 4_000,
      position: { scoreBeat: 8 },
    });
  });

  it("stops, restarts, and makes duplicate start calls idempotent", () => {
    const time = new FakeMonotonicTime();
    const clock = new PracticeClock(buildRhythmTimeline(scoreFixture(), []), time);

    clock.start();
    time.advance(750);
    const duplicateStart = clock.start();
    expect(duplicateStart.elapsedMs).toBe(750);
    expect(duplicateStart.startedAtMs).toBe(10_000);
    expect(clock.stop()).toMatchObject({
      status: "idle",
      elapsedMs: 0,
      startedAtMs: null,
    });
    time.advance(250);
    expect(clock.restart()).toMatchObject({
      status: "running",
      elapsedMs: 0,
      startedAtMs: 11_000,
    });
  });

  it("preserves paused musical position while speed changes and maps timestamps both ways", () => {
    const time = new FakeMonotonicTime();
    const normal = buildRhythmTimeline(scoreFixture(), []);
    const halfSpeed = buildRhythmTimeline(scoreFixture(), [], { speedPercent: 50 });
    const clock = new PracticeClock(normal, time);

    clock.start();
    time.advance(1_000);
    clock.pause();
    const configured = clock.configure(halfSpeed);
    expect(configured).toMatchObject({
      status: "paused",
      elapsedMs: 2_000,
      position: { scoreBeat: 2, effectiveBpm: 60 },
    });
    expect(clock.monotonicTimeAt(3)).toBeNull();
    expect(clock.scoreTimeAt(11_500)).toMatchObject({
      phase: "score",
      scoreBeat: 2,
      scoreElapsedMs: 2_000,
    });
    clock.resume();
    expect(clock.monotonicTimeAt(3)).toBe(12_000);
    time.advance(1_000);
    expect(clock.snapshot()).toMatchObject({
      elapsedMs: 3_000,
      position: { scoreBeat: 3 },
    });
  });

  it("can preserve elapsed time instead of beat and keeps count-in progress on configure", () => {
    const time = new FakeMonotonicTime();
    const normal = buildRhythmTimeline(scoreFixture(1), [], { countIn: true });
    const halfSpeed = buildRhythmTimeline(scoreFixture(1), [], {
      countIn: true,
      speedPercent: 50,
    });
    const clock = new PracticeClock(normal, time);

    clock.start();
    time.advance(1_000);
    expect(clock.configure(halfSpeed)).toMatchObject({
      status: "count-in",
      elapsedMs: 2_000,
      position: { scoreBeat: -2 },
    });
    expect(clock.configure(normal, { preserveMusicalPosition: false })).toMatchObject({
      status: "running",
      elapsedMs: 2_000,
      position: { scoreBeat: 0 },
    });
  });

  it("does not project a monotonic score timestamp while paused or stopped", () => {
    const time = new FakeMonotonicTime();
    const clock = new PracticeClock(buildRhythmTimeline(scoreFixture(), []), time);

    expect(clock.monotonicTimeAt(1)).toBeNull();
    clock.start();
    expect(clock.monotonicTimeAt(1)).toBe(10_500);
    clock.pause();
    expect(clock.monotonicTimeAt(1)).toBeNull();
    expect(clock.scoreTimeAt(time.value).scoreBeat).toBe(0);
    clock.stop();
    expect(clock.monotonicTimeAt(1)).toBeNull();
  });

  it("projects negative count-in beats onto monotonic deadlines", () => {
    const time = new FakeMonotonicTime();
    const timeline = buildRhythmTimeline(scoreFixture(1), [], { countIn: true });
    const clock = new PracticeClock(timeline, time);

    clock.start();
    expect(clock.monotonicTimeAt(-4)).toBe(10_000);
    expect(clock.monotonicTimeAt(-3)).toBe(10_500);
    expect(clock.monotonicTimeAt(0)).toBe(12_000);
    expect(() => clock.monotonicTimeAt(Number.NaN)).toThrow(/must be finite/);
  });

  it("clamps a backwards fake sample and rejects non-finite event timestamps", () => {
    const time = new FakeMonotonicTime();
    const clock = new PracticeClock(buildRhythmTimeline(scoreFixture(), []), time);

    clock.start();
    time.advance(500);
    expect(clock.snapshot().elapsedMs).toBe(500);
    time.value -= 250;
    expect(clock.snapshot().elapsedMs).toBe(500);
    expect(() => clock.scoreTimeAt(Number.NaN)).toThrow(/must be finite/);
  });

  it("retains the monotonic completion mapping for delayed MIDI timestamps", () => {
    const time = new FakeMonotonicTime();
    const timeline = buildRhythmTimeline(scoreFixture(1), [], {
      completionTailMs: 500,
    });
    const clock = new PracticeClock(timeline, time);

    clock.start();
    time.advance(3_000);
    expect(clock.snapshot()).toMatchObject({
      status: "completed",
      elapsedMs: 2_500,
    });
    // The callback woke late, but the packet itself arrived inside the tail.
    expect(clock.scoreTimeAt(12_400)).toMatchObject({
      phase: "score",
      scoreElapsedMs: 2_400,
    });
    // A real release after completion keeps its full musical duration.
    expect(clock.scoreTimeAt(13_200)).toMatchObject({
      phase: "completed",
      scoreElapsedMs: 3_200,
    });
  });
});

it("projects capture timestamps through historical pauses",()=>{
 const time=new FakeMonotonicTime(),clock=new PracticeClock(buildRhythmTimeline(scoreFixture(3),[],{countIn:false}),time);
 clock.start();time.advance(500);clock.pause();time.advance(3000);clock.resume();time.advance(500);
 expect(clock.scoreTimeAt(10250).scoreElapsedMs).toBe(250);
 expect(clock.scoreTimeAt(12000).scoreElapsedMs).toBe(500);expect(clock.wasPausedAt(12000)).toBe(true);
 expect(clock.scoreTimeAt(13750).scoreElapsedMs).toBe(750);expect(clock.wasPausedAt(13750)).toBe(false);
});
