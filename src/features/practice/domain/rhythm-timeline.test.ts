import { describe, expect, it } from "vitest";
import type { ExpectedEvent } from "@/features/score/domain/expected-event";
import { createMusicalTime } from "@/features/score/domain/musical-time";
import type {
  Score,
  TempoChange,
  TimeSignature,
} from "@/features/score/domain/score";
import {
  buildRhythmTimeline,
  elapsedMsAtScoreBeat,
  locateRhythmPosition,
  scoreBeatAtElapsedMs,
} from "./rhythm-timeline";

interface ScoreFixtureOptions {
  readonly bpm?: number | null;
  readonly signatures?: readonly TimeSignature[];
  readonly tempoChanges?: readonly { readonly beat: number; readonly bpm: number }[];
}

function scoreFixture(options: ScoreFixtureOptions = {}): Score {
  const signatures = options.signatures ?? [{ beats: 4, beatType: 4 }];
  let absoluteBeat = 0;
  const measures = signatures.map((signature, index) => {
    const durationBeats = signature.beats * (4 / signature.beatType);
    const measure = {
      id: `measure-${String(index)}`,
      index,
      displayNumber: String(index + 1),
      implicit: false,
      duration: createMusicalTime(signature.beats * 4, signature.beatType),
      durationBeats,
      timeSignature: signature,
      keySignature: null,
      clefs: [],
      events: [],
    } as const;
    absoluteBeat += durationBeats;
    return measure;
  });
  const tempoMap: readonly TempoChange[] = (options.tempoChanges ?? []).map(
    (change, index) => ({
      id: `tempo-${String(index)}`,
      bpm: change.bpm,
      source: "sound",
      measureIndex: 0,
      onset: createMusicalTime(change.beat),
      onsetBeats: change.beat,
    }),
  );
  const bpm = options.bpm === undefined ? 120 : options.bpm;

  return {
    id: `fixture-${String(absoluteBeat)}`,
    title: "Fixture",
    composer: null,
    tempo: bpm === null ? null : { bpm, source: "sound" },
    tempoMap,
    timeSignature: signatures[0] ?? null,
    keySignature: null,
    parts: [],
    staves: [],
    measures,
    warnings: [],
    source: { format: "musicxml", name: null, contentHash: "fixture" },
  };
}

function expectedEvent(onsetBeats: number, durationBeats: number): ExpectedEvent {
  const onset = createMusicalTime(onsetBeats);
  const duration = createMusicalTime(durationBeats);
  return {
    id: `event-${String(onsetBeats)}`,
    scoreId: "fixture",
    noteIds: ["note-60"],
    midiNumbers: [60],
    measureId: "measure-0",
    measureIndex: 0,
    displayMeasureNumber: "1",
    beat: onsetBeats + 1,
    onsetInMeasure: onset,
    onset,
    onsetBeats,
    duration,
    durationBeats,
    staffIds: ["staff-1"],
    hands: ["right"],
    notes: [
      {
        noteId: "note-60",
        midiNumber: 60,
        duration,
        durationBeats,
        staffId: "staff-1",
        hand: "right",
      },
    ],
  };
}

describe("rhythm timeline", () => {
  it("maps a 120 BPM 4/4 score, expected timestamps, beats and completion", () => {
    const event = expectedEvent(1, 1);
    const timeline = buildRhythmTimeline(scoreFixture(), [event]);

    expect(timeline.initialOriginalBpm).toBe(120);
    expect(timeline.initialEffectiveBpm).toBe(120);
    expect(timeline.scoreDurationBeats).toBe(4);
    expect(timeline.scoreDurationMs).toBe(2_000);
    expect(timeline.totalDurationMs).toBe(2_000);
    expect(timeline.beats.map((beat) => beat.elapsedMs)).toEqual([
      0, 500, 1_000, 1_500,
    ]);
    expect(timeline.beats.map((beat) => beat.accent)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(timeline.expectedEvents[0]).toMatchObject({
      event,
      onsetElapsedMs: 500,
      releaseElapsedMs: 1_000,
      durationMs: 500,
    });

    expect(elapsedMsAtScoreBeat(timeline, 2.5)).toBe(1_250);
    expect(scoreBeatAtElapsedMs(timeline, 1_250)).toBe(2.5);
    expect(locateRhythmPosition(timeline, 1_250)).toMatchObject({
      phase: "score",
      scoreBeat: 2.5,
      measureIndex: 0,
      beatInMeasure: 3.5,
    });
    expect(locateRhythmPosition(timeline, 2_000).phase).toBe("completed");
  });

  it.each([
    { bpm: 60, speedPercent: 100, durationMs: 4_000, effective: 60 },
    { bpm: 120, speedPercent: 50, durationMs: 4_000, effective: 60 },
    { bpm: 120, speedPercent: 150, durationMs: 4_000 / 3, effective: 180 },
  ])(
    "integrates $bpm BPM at $speedPercent% without averaging ticks",
    ({ bpm, speedPercent, durationMs, effective }) => {
      const timeline = buildRhythmTimeline(scoreFixture({ bpm }), [], {
        speedPercent,
      });

      expect(timeline.initialEffectiveBpm).toBe(effective);
      expect(timeline.scoreDurationMs).toBeCloseTo(durationMs, 8);
      expect(elapsedMsAtScoreBeat(timeline, 1)).toBeCloseTo(durationMs / 4, 8);
    },
  );

  it("integrates tempo changes by segment, including a note that crosses one", () => {
    const timeline = buildRhythmTimeline(
      scoreFixture({
        bpm: 120,
        signatures: [
          { beats: 4, beatType: 4 },
          { beats: 4, beatType: 4 },
        ],
        tempoChanges: [
          { beat: 0, bpm: 120 },
          { beat: 4, bpm: 60 },
        ],
      }),
      [expectedEvent(3, 2)],
    );

    expect(timeline.tempoSegments).toEqual([
      {
        startBeat: 0,
        endBeat: 4,
        startScoreMs: 0,
        endScoreMs: 2_000,
        originalBpm: 120,
        effectiveBpm: 120,
      },
      {
        startBeat: 4,
        endBeat: 8,
        startScoreMs: 2_000,
        endScoreMs: 6_000,
        originalBpm: 60,
        effectiveBpm: 60,
      },
    ]);
    expect(elapsedMsAtScoreBeat(timeline, 6)).toBe(4_000);
    expect(scoreBeatAtElapsedMs(timeline, 4_000)).toBe(6);
    expect(timeline.expectedEvents[0]).toMatchObject({
      onsetElapsedMs: 1_500,
      releaseElapsedMs: 3_000,
      durationMs: 1_500,
    });
    expect(locateRhythmPosition(timeline, 3_000)).toMatchObject({
      scoreBeat: 5,
      originalBpm: 60,
      effectiveBpm: 60,
      measureIndex: 1,
      beatInMeasure: 2,
    });
  });

  it("uses fallback tempo before the first MusicXML tempo direction", () => {
    const timeline = buildRhythmTimeline(
      scoreFixture({
        // The parser exposes the first direction as Score.tempo even when its
        // actual onset is later. It must not leak backwards into beats 0–2.
        bpm: 60,
        tempoChanges: [{ beat: 2, bpm: 60 }],
      }),
      [],
      { fallbackBpm: 90, countIn: true },
    );

    expect(timeline.initialOriginalBpm).toBe(90);
    expect(timeline.initialEffectiveBpm).toBe(90);
    expect(timeline.countInDurationMs).toBeCloseTo(8_000 / 3, 8);
    expect(timeline.tempoSegments).toMatchObject([
      {
        startBeat: 0,
        endBeat: 2,
        startScoreMs: 0,
        originalBpm: 90,
        effectiveBpm: 90,
      },
      {
        startBeat: 2,
        endBeat: 4,
        originalBpm: 60,
        effectiveBpm: 60,
      },
    ]);
    expect(timeline.tempoSegments[0]?.endScoreMs).toBeCloseTo(4_000 / 3, 8);
    expect(timeline.tempoSegments[1]?.startScoreMs).toBeCloseTo(4_000 / 3, 8);
    expect(timeline.tempoSegments[1]?.endScoreMs).toBeCloseTo(10_000 / 3, 8);
    expect(elapsedMsAtScoreBeat(timeline, 2)).toBeCloseTo(4_000, 8);
    expect(elapsedMsAtScoreBeat(timeline, 3)).toBeCloseTo(5_000, 8);
  });

  it("lets a tempo direction at beat zero override a stale score summary", () => {
    const timeline = buildRhythmTimeline(
      scoreFixture({
        bpm: 80,
        tempoChanges: [{ beat: 0, bpm: 100 }],
      }),
      [],
    );

    expect(timeline.initialOriginalBpm).toBe(100);
    expect(timeline.tempoSegments[0]?.originalBpm).toBe(100);
    expect(timeline.scoreDurationMs).toBe(2_400);
  });

  it("adds exactly one 4/4 count-in measure before score time zero", () => {
    const timeline = buildRhythmTimeline(scoreFixture(), [], { countIn: true });
    const countIn = timeline.beats.filter((beat) => beat.kind === "count-in");
    const scoreBeats = timeline.beats.filter((beat) => beat.kind === "score");

    expect(timeline.countInQuarterBeats).toBe(4);
    expect(timeline.countInDurationMs).toBe(2_000);
    expect(timeline.scoreStartElapsedMs).toBe(2_000);
    expect(timeline.totalDurationMs).toBe(4_000);
    expect(countIn.map((beat) => beat.elapsedMs)).toEqual([
      0, 500, 1_000, 1_500,
    ]);
    expect(countIn.map((beat) => beat.scoreBeat)).toEqual([-4, -3, -2, -1]);
    expect(scoreBeats[0]?.elapsedMs).toBe(2_000);
    expect(locateRhythmPosition(timeline, 1_000)).toMatchObject({
      phase: "count-in",
      scoreElapsedMs: -1_000,
      scoreBeat: -2,
      beatInMeasure: 3,
    });
    expect(locateRhythmPosition(timeline, 2_000)).toMatchObject({
      phase: "score",
      scoreElapsedMs: 0,
      scoreBeat: 0,
      beatInMeasure: 1,
    });
  });

  it("uses six eighth-note metric pulses for 6/8 and keeps quarter-note time exact", () => {
    const timeline = buildRhythmTimeline(
      scoreFixture({ signatures: [{ beats: 6, beatType: 8 }] }),
      [],
      { countIn: true },
    );
    const countIn = timeline.beats.filter((beat) => beat.kind === "count-in");
    const scoreBeats = timeline.beats.filter((beat) => beat.kind === "score");

    expect(timeline.scoreDurationBeats).toBe(3);
    expect(timeline.scoreDurationMs).toBe(1_500);
    expect(timeline.countInQuarterBeats).toBe(3);
    expect(timeline.countInDurationMs).toBe(1_500);
    expect(countIn).toHaveLength(6);
    expect(countIn.map((beat) => beat.elapsedMs)).toEqual([
      0, 250, 500, 750, 1_000, 1_250,
    ]);
    expect(scoreBeats).toHaveLength(6);
    expect(scoreBeats.map((beat) => beat.elapsedMs)).toEqual([
      1_500, 1_750, 2_000, 2_250, 2_500, 2_750,
    ]);
    expect(locateRhythmPosition(timeline, 2_000)).toMatchObject({
      measureIndex: 0,
      scoreBeat: 1,
      beatInMeasure: 3,
    });
  });

  it("carries and changes meter between 4/4 and 6/8 measures", () => {
    const timeline = buildRhythmTimeline(
      scoreFixture({
        signatures: [
          { beats: 4, beatType: 4 },
          { beats: 6, beatType: 8 },
        ],
      }),
      [],
    );
    const firstMeasureTicks = timeline.beats.filter(
      (tick) => tick.measureIndex === 0,
    );
    const secondMeasureTicks = timeline.beats.filter(
      (tick) => tick.measureIndex === 1,
    );

    expect(firstMeasureTicks).toHaveLength(4);
    expect(secondMeasureTicks).toHaveLength(6);
    expect(secondMeasureTicks.map((tick) => tick.scoreBeat)).toEqual([
      4, 4.5, 5, 5.5, 6, 6.5,
    ]);
    expect(secondMeasureTicks.filter((tick) => tick.accent)).toHaveLength(1);
    expect(locateRhythmPosition(timeline, 2_500)).toMatchObject({
      measureIndex: 1,
      displayMeasureNumber: "2",
      beatInMeasure: 3,
    });
  });

  it("does not project a later meter backwards over an undeclared first measure", () => {
    const source = scoreFixture({
      signatures: [
        { beats: 4, beatType: 4 },
        { beats: 6, beatType: 8 },
      ],
    });
    const score: Score = {
      ...source,
      timeSignature: { beats: 4, beatType: 4 },
      measures: source.measures.map((measure, index) =>
        index === 0 ? { ...measure, timeSignature: null } : measure,
      ),
    };
    const timeline = buildRhythmTimeline(score, [], { countIn: true });

    expect(timeline.initialTimeSignature).toEqual({ beats: 4, beatType: 4 });
    expect(timeline.measures.map((measure) => measure.timeSignature)).toEqual([
      { beats: 4, beatType: 4 },
      { beats: 6, beatType: 8 },
    ]);
    expect(
      timeline.beats.filter((tick) => tick.kind === "count-in"),
    ).toHaveLength(4);
  });

  it.each([
    {
      signature: { beats: 3, beatType: 4 },
      tickBeats: [0, 1, 2],
      durationMs: 1_500,
    },
    {
      signature: { beats: 2, beatType: 2 },
      tickBeats: [0, 2],
      durationMs: 2_000,
    },
  ])(
    "uses the metric beat unit for $signature.beats/$signature.beatType",
    ({ signature, tickBeats, durationMs }) => {
      const timeline = buildRhythmTimeline(
        scoreFixture({ signatures: [signature] }),
        [],
        { countIn: true },
      );
      const scoreTicks = timeline.beats.filter((tick) => tick.kind === "score");
      const countInTicks = timeline.beats.filter(
        (tick) => tick.kind === "count-in",
      );

      expect(scoreTicks.map((tick) => tick.scoreBeat)).toEqual(tickBeats);
      expect(countInTicks).toHaveLength(signature.beats);
      expect(timeline.scoreDurationMs).toBe(durationMs);
      expect(timeline.countInDurationMs).toBe(durationMs);
    },
  );

  it("uses a fallback tempo and rejects unsafe speed or tempo configuration", () => {
    const score = scoreFixture({ bpm: null });

    expect(buildRhythmTimeline(score, []).initialOriginalBpm).toBe(120);
    expect(
      buildRhythmTimeline(score, [], { fallbackBpm: 90 }).initialOriginalBpm,
    ).toBe(90);
    expect(
      buildRhythmTimeline(scoreFixture(), [], { speedPercent: 25 })
        .initialEffectiveBpm,
    ).toBe(30);
    expect(
      buildRhythmTimeline(scoreFixture(), [], { speedPercent: 150 })
        .initialEffectiveBpm,
    ).toBe(180);
    expect(() => buildRhythmTimeline(score, [], { speedPercent: 24 })).toThrow(
      /between 25 and 150/,
    );
    expect(() => buildRhythmTimeline(score, [], { speedPercent: 151 })).toThrow(
      /between 25 and 150/,
    );
    expect(() => buildRhythmTimeline(score, [], { fallbackBpm: 0 })).toThrow(
      /positive finite/,
    );
    expect(() =>
      buildRhythmTimeline(score, [], { completionTailMs: -1 }),
    ).toThrow(/Completion tail/);
  });

  it("rejects non-finite conversion inputs instead of leaking NaN", () => {
    const timeline = buildRhythmTimeline(scoreFixture(), []);

    expect(() => elapsedMsAtScoreBeat(timeline, Number.NaN)).toThrow(
      /Score beat must be finite/,
    );
    expect(() => scoreBeatAtElapsedMs(timeline, Number.POSITIVE_INFINITY)).toThrow(
      /Elapsed time must be finite/,
    );
    expect(() => locateRhythmPosition(timeline, Number.NaN)).toThrow(
      /Elapsed time must be finite/,
    );
  });

  it("reports the final score at the last metric beat, not a fictitious next beat", () => {
    const timeline = buildRhythmTimeline(scoreFixture(), []);

    expect(locateRhythmPosition(timeline, timeline.totalDurationMs)).toMatchObject({
      phase: "completed",
      measureIndex: 0,
      beatInMeasure: 4,
      scoreBeat: 4,
    });
  });

  it("keeps a silent evaluation tail without inventing score beats", () => {
    const timeline = buildRhythmTimeline(
      scoreFixture(),
      [expectedEvent(3, 1)],
      { completionTailMs: 501 },
    );

    expect(timeline).toMatchObject({
      scoreDurationMs: 2_000,
      completionTailMs: 501,
      totalDurationMs: 2_501,
    });
    expect(timeline.beats.map((beat) => beat.elapsedMs)).toEqual([
      0, 500, 1_000, 1_500,
    ]);
    expect(locateRhythmPosition(timeline, 2_300)).toMatchObject({
      phase: "score",
      scoreElapsedMs: 2_300,
      scoreBeat: 4,
    });
    expect(locateRhythmPosition(timeline, 3_000)).toMatchObject({
      phase: "completed",
      elapsedMs: 3_000,
      scoreElapsedMs: 3_000,
      scoreBeat: 4,
    });
  });
});
