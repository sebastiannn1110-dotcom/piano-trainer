import { describe, expect, it } from "vitest";
import {
  classifyDuration,
  classifyTiming,
  type RhythmAttack,
  type ScheduledRhythmNote,
} from "./rhythm-evaluation";
import { RhythmEvaluator } from "./rhythm-evaluator";
import {
  RHYTHM_PRESETS,
  resolveRhythmPolicy,
  type RhythmPresetId,
} from "./rhythm-policy";

function note(
  scoreNoteId: string,
  midiNumber: number,
  expectedOnsetMs = 1_000,
  expectedEventId = "event-1",
  expectedDurationMs = 1_000,
): ScheduledRhythmNote {
  return {
    expectedEventId,
    scoreNoteId,
    midiNumber,
    expectedOnsetMs,
    expectedDurationMs,
  };
}

function attack(
  midiNumber: number,
  actualOnsetMs: number,
): RhythmAttack {
  return {
    midiNumber,
    channel: 0,
    velocity: 73,
    actualOnsetMs,
  };
}

function evaluateAt(
  actualOnsetMs: number,
  preset: RhythmPresetId = "normal",
) {
  return new RhythmEvaluator([note("c4", 60)], preset).evaluateAttack(
    attack(60, actualOnsetMs),
  );
}

describe("rhythm policy", () => {
  it("centralizes the three requested pedagogical presets", () => {
    expect(RHYTHM_PRESETS).toEqual({
      beginner: {
        id: "beginner",
        label: "Principiante",
        timingToleranceMs: 250,
        associationWindowMs: 500,
        chordSpreadToleranceMs: 200,
        duration: { minimumRatio: 0.5, maximumRatio: 1.5 },
      },
      normal: {
        id: "normal",
        label: "Normal",
        timingToleranceMs: 150,
        associationWindowMs: 350,
        chordSpreadToleranceMs: 120,
        duration: { minimumRatio: 0.7, maximumRatio: 1.3 },
      },
      strict: {
        id: "strict",
        label: "Estricto",
        timingToleranceMs: 80,
        associationWindowMs: 250,
        chordSpreadToleranceMs: 70,
        duration: { minimumRatio: 0.85, maximumRatio: 1.15 },
      },
    });
    expect(Object.isFrozen(RHYTHM_PRESETS.normal.duration)).toBe(true);
  });

  it("keeps exact timing and duration limits inclusive", () => {
    expect(classifyTiming(-150, 150)).toBe("onTime");
    expect(classifyTiming(150, 150)).toBe("onTime");
    expect(classifyTiming(-151, 150)).toBe("early");
    expect(classifyTiming(151, 150)).toBe("late");

    expect(classifyDuration(1_000, 700, RHYTHM_PRESETS.normal.duration)).toBe("ok");
    expect(classifyDuration(1_000, 1_300, RHYTHM_PRESETS.normal.duration)).toBe("ok");
    expect(classifyDuration(1_000, 699, RHYTHM_PRESETS.normal.duration)).toBe("short");
    expect(classifyDuration(1_000, 1_301, RHYTHM_PRESETS.normal.duration)).toBe("long");
  });

  it.each([
    ["beginner", 250],
    ["normal", 150],
    ["strict", 80],
  ] as const)(
    "applies the exact inclusive %s timing boundary of ±%i ms",
    (preset, toleranceMs) => {
      expect(evaluateAt(1_000 - toleranceMs, preset).timingResult).toBe("onTime");
      expect(evaluateAt(1_000 + toleranceMs, preset).timingResult).toBe("onTime");
      expect(evaluateAt(999 - toleranceMs, preset).timingResult).toBe("early");
      expect(evaluateAt(1_001 + toleranceMs, preset).timingResult).toBe("late");
    },
  );

  it.each([
    ["beginner", 500, 1_500],
    ["normal", 700, 1_300],
    ["strict", 850, 1_150],
  ] as const)(
    "applies the exact inclusive %s duration ratios",
    (preset, minimumMs, maximumMs) => {
      const policy = RHYTHM_PRESETS[preset].duration;
      expect(classifyDuration(1_000, minimumMs, policy)).toBe("ok");
      expect(classifyDuration(1_000, maximumMs, policy)).toBe("ok");
      expect(classifyDuration(1_000, minimumMs - 1, policy)).toBe("short");
      expect(classifyDuration(1_000, maximumMs + 1, policy)).toBe("long");
    },
  );

  it("rejects contradictory custom policy windows", () => {
    expect(() =>
      resolveRhythmPolicy({
        ...RHYTHM_PRESETS.normal,
        associationWindowMs: 100,
      }),
    ).toThrow(RangeError);
  });
});

describe("RhythmEvaluator", () => {
  it("restores resolved notes when a paused tempo rebuilds its schedule", () => {
    const schedule = [
      note("c4", 60, 1_000, "event-1"),
      note("d4", 62, 2_000, "event-2"),
    ];
    const evaluator = new RhythmEvaluator(schedule, "normal");
    const first = schedule[0];
    const second = schedule[1];
    if (first === undefined || second === undefined) {
      throw new Error("Expected two scheduled fixture notes");
    }
    evaluator.restoreResolvedNotes([
      { scoreNoteId: first.scoreNoteId, status: "matched", attackMs: 990 },
      { scoreNoteId: second.scoreNoteId, status: "missed", attackMs: null },
    ]);

    expect(
      evaluator.evaluateAttack({
        midiNumber: first.midiNumber,
        channel: 0,
        velocity: 90,
        actualOnsetMs: first.expectedOnsetMs,
      }).pitchResult,
    ).not.toBe("correct");
    expect(evaluator.collectMissed(10_000)).toEqual([]);
    expect(() =>
      evaluator.restoreResolvedNotes([
        { scoreNoteId: "missing", status: "missed", attackMs: null },
      ]),
    ).toThrow(/Unknown rhythm score note/);
  });

  it.each([
    [800, -200, "early"],
    [1_080, 80, "onTime"],
    [1_250, 250, "late"],
  ] as const)(
    "separates correct pitch from timing at %i ms",
    (actualOnsetMs, offset, timingResult) => {
      expect(evaluateAt(actualOnsetMs)).toMatchObject({
        type: "attack",
        pitchResult: "correct",
        scoreNoteId: "c4",
        expectedOnsetMs: 1_000,
        actualOnsetMs,
        timingOffsetMs: offset,
        timingResult,
        expectedDurationMs: 1_000,
        durationResult: null,
      });
    },
  );

  it("accepts exact association boundaries and rejects one millisecond beyond", () => {
    expect(evaluateAt(650)).toMatchObject({
      pitchResult: "correct",
      timingResult: "early",
    });
    expect(evaluateAt(1_350)).toMatchObject({
      pitchResult: "correct",
      timingResult: "late",
    });
    expect(evaluateAt(649)).toMatchObject({
      pitchResult: "extra",
      expectedEventId: null,
      timingResult: null,
    });
    expect(evaluateAt(1_351)).toMatchObject({
      pitchResult: "extra",
      expectedEventId: null,
      timingResult: null,
    });
  });

  it("associates a repeated pitch with the nearest pending timeline note", () => {
    const schedule = [
      note("c4-first", 60, 1_000, "event-1"),
      note("c4-second", 60, 1_600, "event-2"),
    ];

    expect(
      new RhythmEvaluator(schedule).evaluateAttack(attack(60, 1_290)),
    ).toMatchObject({ scoreNoteId: "c4-first" });
    expect(
      new RhythmEvaluator(schedule).evaluateAttack(attack(60, 1_310)),
    ).toMatchObject({ scoreNoteId: "c4-second" });
  });

  it("reports a nearby wrong pitch without consuming the expected target", () => {
    const evaluator = new RhythmEvaluator([note("c4", 60)]);

    expect(evaluator.evaluateAttack(attack(62, 1_000))).toMatchObject({
      pitchResult: "incorrect",
      expectedEventId: "event-1",
      scoreNoteId: null,
      timingResult: "onTime",
    });
    expect(evaluator.evaluateAttack(attack(60, 1_020))).toMatchObject({
      pitchResult: "correct",
      scoreNoteId: "c4",
    });
  });

  it("maps one physical unison attack to every represented score head", () => {
    const evaluator = new RhythmEvaluator([
      {
        ...note("right-c4", 60),
        scoreNoteIds: ["right-c4", "left-c4"],
      },
    ]);

    expect(evaluator.evaluateAttack(attack(60, 1_000))).toMatchObject({
      pitchResult: "correct",
      scoreNoteId: "right-c4",
      scoreNoteIds: ["right-c4", "left-c4"],
      chord: null,
    });
    expect(evaluator.collectMissed(10_000)).toEqual([]);
    expect(() =>
      new RhythmEvaluator([
        note("right-c4", 60),
        note("left-c4", 60),
      ]),
    ).toThrow(/Duplicate physical rhythm target/);
  });

  it("keeps distant attacks as extras with no invented timing target", () => {
    expect(
      new RhythmEvaluator([note("c4", 60)]).evaluateAttack(attack(62, 2_000)),
    ).toMatchObject({
      pitchResult: "extra",
      expectedEventId: null,
      expectedOnsetMs: null,
      timingOffsetMs: null,
      timingResult: null,
    });
  });

  it("measures C-E-G spread independently from individual timing", () => {
    const schedule = [note("c4", 60), note("e4", 64), note("g4", 67)];
    const evaluator = new RhythmEvaluator(schedule, "normal");

    expect(evaluator.evaluateAttack(attack(60, 1_000)).chord).toEqual({
      expectedEventId: "event-1",
      expectedNoteCount: 3,
      matchedNoteCount: 1,
      firstAttackMs: 1_000,
      lastAttackMs: 1_000,
      spreadMs: 0,
      toleranceMs: 120,
      result: "pending",
    });
    evaluator.evaluateAttack(attack(64, 1_040));
    expect(evaluator.evaluateAttack(attack(67, 1_080))).toMatchObject({
      pitchResult: "correct",
      timingResult: "onTime",
      chord: {
        matchedNoteCount: 3,
        spreadMs: 80,
        result: "withinTolerance",
      },
    });
  });

  it("applies the dedicated preset chord spread, including its exact limit", () => {
    const schedule = [note("c4", 60), note("e4", 64), note("g4", 67)];
    const exact = new RhythmEvaluator(schedule, "normal");
    exact.evaluateAttack(attack(60, 1_000));
    exact.evaluateAttack(attack(64, 1_060));
    expect(exact.evaluateAttack(attack(67, 1_120)).chord).toMatchObject({
      spreadMs: 120,
      result: "withinTolerance",
    });

    const beyond = new RhythmEvaluator(schedule, "normal");
    beyond.evaluateAttack(attack(60, 1_000));
    beyond.evaluateAttack(attack(64, 1_060));
    expect(beyond.evaluateAttack(attack(67, 1_121)).chord).toMatchObject({
      spreadMs: 121,
      result: "tooWide",
    });

    const strict = new RhythmEvaluator(schedule, "strict");
    strict.evaluateAttack(attack(60, 1_000));
    strict.evaluateAttack(attack(64, 1_040));
    expect(strict.evaluateAttack(attack(67, 1_080)).chord).toMatchObject({
      toleranceMs: 70,
      spreadMs: 80,
      result: "tooWide",
    });
  });

  it.each([
    ["beginner", 200],
    ["normal", 120],
    ["strict", 70],
  ] as const)(
    "uses the exact inclusive %s chord-spread boundary of %i ms",
    (preset, toleranceMs) => {
      const schedule = [note("c4", 60), note("g4", 67)];
      const exact = new RhythmEvaluator(schedule, preset);
      exact.evaluateAttack(attack(60, 1_000));
      expect(
        exact.evaluateAttack(attack(67, 1_000 + toleranceMs)).chord,
      ).toMatchObject({
        toleranceMs,
        spreadMs: toleranceMs,
        result: "withinTolerance",
      });

      const beyond = new RhythmEvaluator(schedule, preset);
      beyond.evaluateAttack(attack(60, 1_000));
      expect(
        beyond.evaluateAttack(attack(67, 1_001 + toleranceMs)).chord,
      ).toMatchObject({
        spreadMs: toleranceMs + 1,
        result: "tooWide",
      });
    },
  );

  it("ignores chord extras for completion and spread", () => {
    const schedule = [note("c4", 60), note("e4", 64), note("g4", 67)];
    const evaluator = new RhythmEvaluator(schedule);
    evaluator.evaluateAttack(attack(60, 1_000));
    expect(evaluator.evaluateAttack(attack(65, 1_020))).toMatchObject({
      pitchResult: "incorrect",
      chord: null,
    });
    evaluator.evaluateAttack(attack(64, 1_040));
    expect(evaluator.evaluateAttack(attack(67, 1_080)).chord).toMatchObject({
      matchedNoteCount: 3,
      spreadMs: 80,
      result: "withinTolerance",
    });
  });

  it("emits a missed event exactly once after, but not at, the window limit", () => {
    const evaluator = new RhythmEvaluator([note("c4", 60)]);

    expect(evaluator.collectMissed(1_350)).toEqual([]);
    expect(evaluator.collectMissed(1_351)).toEqual([
      {
        type: "missed",
        id: "rhythm/missed/1",
        expectedEventId: "event-1",
        scoreNoteIds: ["c4"],
        midiNumbers: [60],
        pitchResult: "missed",
        expectedOnsetMs: 1_000,
        actualOnsetMs: null,
        timingOffsetMs: null,
        timingResult: "missed",
        durationResult: null,
      },
    ]);
    expect(evaluator.collectMissed(99_000)).toEqual([]);
  });

  it("only marks the unplayed members of a partial chord as missed", () => {
    const evaluator = new RhythmEvaluator([
      note("c4", 60),
      note("e4", 64),
      note("g4", 67),
    ]);
    evaluator.evaluateAttack(attack(60, 1_000));

    expect(evaluator.collectMissed(1_351)).toMatchObject([
      {
        expectedEventId: "event-1",
        scoreNoteIds: ["e4", "g4"],
        midiNumbers: [64, 67],
      },
    ]);
    expect(evaluator.collectMissed(2_000)).toEqual([]);
  });

  it("reset makes the deterministic schedule playable again", () => {
    const evaluator = new RhythmEvaluator([note("c4", 60)]);
    evaluator.evaluateAttack(attack(60, 1_000));
    expect(evaluator.evaluateAttack(attack(60, 1_000)).pitchResult).toBe("extra");

    evaluator.reset();
    expect(evaluator.evaluateAttack(attack(60, 1_000))).toMatchObject({
      id: "rhythm/attack/1",
      pitchResult: "correct",
    });
  });

  it("rejects inconsistent chord onsets so missed stays event-idempotent", () => {
    expect(
      () =>
        new RhythmEvaluator([
          note("c4", 60, 1_000),
          note("e4", 64, 1_001),
        ]),
    ).toThrow(/inconsistent onsets/);
  });
});
