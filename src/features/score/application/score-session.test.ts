import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import {
  MemoryScorePreferencesRepository,
  type ScorePreferences,
  type ScorePreferencesRepository,
} from "@/features/score/application/score-preferences";
import {
  ScoreSession,
  type ScoreSessionDependencies,
} from "@/features/score/application/score-session";
import {
  createMusicalTime,
  type Score,
  type ScoreHand,
  type ScoreMeasureEvent,
  type ScoreNote,
  type ScoreStaff,
} from "@/features/score/domain";

const quarter = createMusicalTime(1);
const whole = createMusicalTime(4);

function note(
  id: string,
  midiNumber: number,
  measureIndex: number,
  onset: number,
  staff: number,
): ScoreNote {
  const stepByMidi: Record<number, ScoreNote["step"]> = {
    48: "C",
    60: "C",
    62: "D",
    64: "E",
    67: "G",
  };
  const step = stepByMidi[midiNumber] ?? "C";
  const octave = Math.floor(midiNumber / 12) - 1;
  return Object.freeze({
    kind: "note",
    id,
    midiNumber,
    step,
    pitchName: step,
    displayName: `${step}${octave}`,
    octave,
    alter: 0,
    accidental: null,
    chordId: null,
    chordIndex: null,
    tie: { start: false, stop: false },
    measureId: `score/measure/${measureIndex}`,
    measureIndex,
    beat: onset + 1,
    onset: createMusicalTime(onset),
    onsetBeats: onset,
    duration: quarter,
    durationBeats: 1,
    staffId: `part/staff/${staff}`,
    staff,
    partId: "part",
    voice: "1",
    sourceRef: {
      partSourceId: "P1",
      partIndex: 0,
      measureIndex,
      measureNumber: String(measureIndex + 1),
      noteOrdinal: Number(id.replace(/\D/g, "")) || 0,
      staffNumber: staff,
      voice: "1",
      xmlId: null,
    },
  });
}

function staff(number: number, hand: ScoreHand): ScoreStaff {
  return Object.freeze({
    id: `part/staff/${number}`,
    partId: "part",
    number,
    name: number === 1 ? "Superior" : "Inferior",
    initialClef: null,
    hand: { value: hand, source: "inferred-order" as const },
  });
}

function score(
  id: string,
  measures: readonly (readonly ScoreMeasureEvent[])[],
): Score {
  return Object.freeze({
    id,
    title: id,
    composer: null,
    tempo: { bpm: 120, source: "sound" as const },
    tempoMap: [],
    timeSignature: { beats: 4, beatType: 4 },
    keySignature: { fifths: 0, mode: "major" },
    parts: [
      {
        id: "part",
        sourcePartId: "P1",
        name: "Piano",
        staffIds: ["part/staff/1", "part/staff/2"],
        measureIds: measures.map((_, index) => `score/measure/${index}`),
      },
    ],
    staves: [staff(1, "right"), staff(2, "left")],
    measures: measures.map((events, index) => ({
      id: `score/measure/${index}`,
      index,
      displayNumber: String(index + 1),
      implicit: false,
      duration: whole,
      durationBeats: 4,
      timeSignature: { beats: 4, beatType: 4 },
      keySignature: { fifths: 0, mode: "major" },
      clefs: [],
      events,
    })),
    warnings: [],
    source: {
      format: "musicxml" as const,
      name: `${id}.musicxml`,
      contentHash: id,
    },
  });
}

const doReMi = score("do-re-mi", [
  [note("n1", 60, 0, 0, 1), note("n2", 62, 0, 1, 1)],
  [note("n3", 64, 1, 0, 1)],
]);

const chord = score("chord", [
  [
    note("n1", 60, 0, 0, 1),
    note("n2", 64, 0, 0, 1),
    note("n3", 67, 0, 0, 1),
  ],
]);

const grandStaff = score("grand", [
  [note("n1", 60, 0, 0, 1), note("n2", 48, 0, 0, 2)],
]);

function dependencies(
  overrides: Partial<ScoreSessionDependencies> = {},
): ScoreSessionDependencies {
  return {
    preferences: new MemoryScorePreferencesRepository(),
    parse(xml) {
      if (xml === "invalid") {
        throw Object.assign(new Error("malformed XML"), {
          code: "MUSICXML_MALFORMED",
          userMessage: "No pudimos interpretar esta partitura MusicXML.",
        });
      }
      if (xml === "chord") return chord;
      if (xml === "grand") return grandStaff;
      return doReMi;
    },
    readFile: async (file) => file.text(),
    loadBuiltIn: async (definition) =>
      definition.id === "do-mi-sol" ? "chord" : "do-re-mi",
    ...overrides,
  };
}

async function loadDefault(session: ScoreSession): Promise<void> {
  await session.initialize();
  await session.loadBuiltIn("do-re-mi");
}

function deferred<T>() {
  let resolvePromise: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve(value: T) {
      resolvePromise?.(value);
    },
  };
}

describe("ScoreSession", () => {
  it("selects the next written attack when switching to the answering hand in the real first song", async () => {
    const xml = readFileSync("public/scores/learning/learning-01-five-notes.musicxml", "utf8");
    const session = new ScoreSession(dependencies({ parse: (source, sourceName) => parseMusicXml(source, { sourceName }), loadBuiltIn: async () => xml }));
    await session.loadBuiltIn("learning-01-five-notes");
    session.setHandFocus("right");
    expect(session.getSnapshot().position?.measureIndex).toBe(0);
    session.setHandFocus("left");
    expect(session.getSnapshot()).toMatchObject({
      preferences: { handFocus: "left" },
      position: { measureIndex: 1, eventIndex: 0 },
      expectedEvent: { midiNumbers: [48] },
    });
    const nextExpected = session.getSnapshot().expectedEvent;
    session.setHandFocus("left");
    expect(session.getSnapshot().expectedEvent).toBe(nextExpected);
    session.dispose();
  });

  it("keeps a hand-switch fallback within the fragment and leaves truly silent hands without targets", async () => {
    const alternating = score("alternating", [
      [note("n1", 60, 0, 0, 1)],
      [note("n2", 48, 1, 0, 2)],
      [note("n3", 64, 2, 0, 1)],
      [note("n4", 48, 3, 0, 2)],
    ]);
    const session = new ScoreSession(dependencies({ parse: () => alternating }));
    await loadDefault(session);
    session.setPracticeRange({ startMeasure: 1, endMeasure: 2 });
    session.setHandFocus("right");
    expect(session.getSnapshot().position?.measureIndex).toBe(2);
    session.setHandFocus("left");
    expect(session.getSnapshot()).toMatchObject({ position: { measureIndex: 1, eventIndex: 0 }, expectedEvent: { midiNumbers: [48] } });
    session.setPracticeRange({ startMeasure: 2, endMeasure: 2 });
    session.setHandFocus("right");
    session.setHandFocus("left");
    expect(session.getSnapshot().visibleTimeline).toHaveLength(0);
    expect(session.getSnapshot().expectedEvent).toBeNull();
    session.dispose();
  });

  it("selects an inclusive fragment without changing source notes or their IDs and bounds manual navigation", async () => {
    const session = new ScoreSession(dependencies());
    await loadDefault(session);
    const document = session.getSnapshot().document;
    const finalEvent = document?.timeline.at(-1);
    session.setPracticeRange({ startMeasure: 1, endMeasure: 1 });
    expect(session.getSnapshot()).toMatchObject({
      range: { startMeasure: 1, endMeasure: 1 },
      position: { measureIndex: 1, eventIndex: 0 },
      expectedEvent: { midiNumbers: [64] },
    });
    expect(session.getSnapshot().document).toBe(document);
    expect(session.getSnapshot().visibleTimeline).toEqual([finalEvent]);
    expect(session.getSnapshot().visibleTimeline[0]).toBe(finalEvent);
    session.previousMeasure();
    session.goToMeasure(0);
    expect(session.getSnapshot().position?.measureIndex).toBe(1);
    session.nextMeasure();
    expect(session.getSnapshot().position?.measureIndex).toBe(1);
    session.restart();
    expect(session.getSnapshot().position?.eventIndex).toBe(0);
    session.setPracticeRange(null);
    expect(session.getSnapshot().visibleTimeline).toBe(document?.timeline);
    expect(session.getSnapshot().position?.measureIndex).toBe(0);
    session.dispose();
  });

  it("preserves the fragment across hands and makes identical range commands idempotent", async () => {
    const piece = score("two-hands", [
      [note("n1", 60, 0, 0, 1), note("n2", 48, 0, 0, 2)],
      [note("n3", 64, 1, 0, 1), note("n4", 48, 1, 0, 2)],
    ]);
    const session = new ScoreSession(dependencies({ parse: () => piece }));
    await loadDefault(session);
    session.setPracticeRange({ startMeasure: 1, endMeasure: 1 });
    const revision = session.getSnapshot().navigationRevision;
    session.setPracticeRange({ startMeasure: 1, endMeasure: 1 });
    expect(session.getSnapshot().navigationRevision).toBe(revision);
    session.setHandFocus("left");
    expect(session.getSnapshot()).toMatchObject({ range: { startMeasure: 1, endMeasure: 1 }, expectedEvent: { midiNumbers: [48] }, position: { measureIndex: 1 } });
    session.setHandFocus("right");
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([64]);
    session.setHandFocus("both");
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([48, 64]);
    session.dispose();
  });

  it("normalizes fragment bounds, preserves them on failed imports, and clears them for a new score", async () => {
    const session = new ScoreSession(dependencies());
    await loadDefault(session);
    session.setPracticeRange({ startMeasure: 400, endMeasure: -5 });
    expect(session.getSnapshot().range).toEqual({ startMeasure: 0, endMeasure: 1 });
    session.setPracticeRange({ startMeasure: 1, endMeasure: 1 });
    await session.importFile(new File(["invalid"], "invalid.musicxml"));
    expect(session.getSnapshot().range).toEqual({ startMeasure: 1, endMeasure: 1 });
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([64]);
    await session.loadBuiltIn("do-mi-sol");
    expect(session.getSnapshot().range).toBeNull();
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([60, 64, 67]);
    session.dispose();
  });

  it("cancels conversion when another score is chosen and ignores its late result", async () => {
    const conversion = deferred<string>();
    let conversionSignal: AbortSignal | undefined;
    const session = new ScoreSession(dependencies({ readFile: async (_file, options) => {
      conversionSignal = options?.signal;
      options?.onConverting?.();
      return conversion.promise;
    } }));
    await loadDefault(session);
    const importing = session.importFile(new File(["%PDF-1.7"], "scan.pdf"));
    await vi.waitFor(() => expect(session.getSnapshot().status).toBe("converting"));
    await session.loadBuiltIn("do-mi-sol");
    expect(conversionSignal?.aborted).toBe(true);
    conversion.resolve("do-re-mi");
    await importing;
    expect(session.getSnapshot()).toMatchObject({ status: "ready", selectedBuiltInId: "do-mi-sol", expectedEvent: { midiNumbers: [60, 64, 67] } });
    session.dispose();
  });

  it("starts idle, exposes every preparation stage, and navigates after an explicit selection", async () => {
    const session = new ScoreSession(dependencies());
    await session.initialize();
    expect(session.getSnapshot()).toMatchObject({
      status: "idle",
      document: null,
      selectedBuiltInId: null,
      requestedBuiltInId: null,
    });

    const statuses: string[] = [];
    const unsubscribe = session.subscribe(() => {
      statuses.push(session.getSnapshot().status);
    });
    await session.loadBuiltIn("do-re-mi");
    unsubscribe();

    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      selectedBuiltInId: "do-re-mi",
      requestedBuiltInId: null,
      expectedEvent: { midiNumbers: [60], measureIndex: 0, beat: 1 },
    });
    expect(statuses).toEqual([
      "fetching",
      "validating",
      "parsing",
      "preparing",
      "ready",
    ]);

    session.next();
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    session.next();
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([64]);
    session.next();
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([64]);
    session.previous();
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);

    session.nextMeasure();
    expect(session.getSnapshot().position).toMatchObject({ measureIndex: 1 });
    session.previousMeasure();
    expect(session.getSnapshot().position).toMatchObject({ measureIndex: 0 });
    session.goToMeasure(50);
    expect(session.getSnapshot().position).toMatchObject({ measureIndex: 1 });
  });

  it("keeps a chord as one expected event", async () => {
    const session = new ScoreSession(dependencies());
    await session.loadBuiltIn("do-mi-sol");

    expect(session.getSnapshot().visibleTimeline).toHaveLength(1);
    expect(session.getSnapshot().expectedEvent).toMatchObject({
      noteIds: ["n1", "n2", "n3"],
      midiNumbers: [60, 64, 67],
    });
  });

  it("restarts at the first expected event, stops playback, and revisions every navigation command", async () => {
    const cancellations: ReturnType<typeof vi.fn>[] = [];
    const session = new ScoreSession(
      dependencies({
        schedule() {
          const cancel = vi.fn();
          cancellations.push(cancel);
          return cancel;
        },
      }),
    );
    await loadDefault(session);
    const initialRevision = session.getSnapshot().navigationRevision;
    session.next();
    expect(session.getSnapshot()).toMatchObject({
      navigationRevision: initialRevision + 1,
      expectedEvent: { midiNumbers: [62] },
    });
    session.togglePlayback();
    expect(session.getSnapshot().isPlaying).toBe(true);

    session.restart();

    expect(session.getSnapshot()).toMatchObject({
      navigationRevision: initialRevision + 2,
      isPlaying: false,
      position: { eventIndex: 0 },
      expectedEvent: { midiNumbers: [60] },
    });
    expect(cancellations[0]).toHaveBeenCalledOnce();

    // Even a clamped command is observable to timer guards.
    session.previous();
    expect(session.getSnapshot().navigationRevision).toBe(initialRevision + 3);
  });

  it("moves the rhythm playhead by index without republishing the same event", async () => {
    const session = new ScoreSession(dependencies());
    await loadDefault(session);
    const initialRevision = session.getSnapshot().navigationRevision;

    session.goToExpectedEventIndex(0);
    expect(session.getSnapshot().navigationRevision).toBe(initialRevision);

    session.goToExpectedEventIndex(2);
    expect(session.getSnapshot()).toMatchObject({
      navigationRevision: initialRevision + 1,
      position: { eventIndex: 2 },
      expectedEvent: { midiNumbers: [64] },
    });

    session.goToExpectedEventIndex(2);
    expect(session.getSnapshot().navigationRevision).toBe(initialRevision + 1);
  });

  it("filters focus by correctable staff hand metadata", async () => {
    const saved: ScorePreferences = {
      zoom: 100,
      viewMode: "score-keyboard",
      handFocus: "both",
    };
    const repository = new MemoryScorePreferencesRepository(saved);
    const session = new ScoreSession(
      dependencies({
        preferences: repository,
        loadBuiltIn: async () => "grand",
      }),
    );
    await loadDefault(session);
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([48, 60]);

    session.setHandFocus("right");
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);
    session.setHandFocus("left");
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([48]);
    session.setHandFocus("both");
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([48, 60]);
  });

  it("preserves the active score and expected event after an invalid import", async () => {
    const session = new ScoreSession(dependencies());
    await loadDefault(session);
    session.next();
    const before = session.getSnapshot();
    const badFile = new File(["invalid"], "broken.musicxml", {
      type: "application/xml",
    });

    await session.importFile(badFile);

    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      document: before.document,
      expectedEvent: before.expectedEvent,
      importError: {
        code: "MUSICXML_MALFORMED",
        message: "No pudimos interpretar esta partitura MusicXML.",
        detail: "malformed XML",
      },
    });
  });

  it("lets only the newest concurrent load replace the current score", async () => {
    let resolveFirst: ((xml: string) => void) | undefined;
    const first = new Promise<string>((resolve) => {
      resolveFirst = resolve;
    });
    const session = new ScoreSession(
      dependencies({
        readFile: async (file) =>
          file.name === "slow.musicxml" ? first : "chord",
      }),
    );

    const slow = session.importFile(new File(["x"], "slow.musicxml"));
    await session.importFile(new File(["x"], "latest.musicxml"));
    resolveFirst?.("do-re-mi");
    await slow;

    expect(session.getSnapshot().document?.score.id).toBe("chord");
  });

  it("is restartable across a Strict Mode style start-stop-start lifecycle", async () => {
    const firstPreferences = deferred<ScorePreferences>();
    const secondPreferences = deferred<ScorePreferences>();
    let reads = 0;
    const repository: ScorePreferencesRepository = {
      get: vi.fn(() => {
        reads += 1;
        return reads === 1 ? firstPreferences.promise : secondPreferences.promise;
      }),
      save: vi.fn(async () => undefined),
    };
    const session = new ScoreSession(dependencies({ preferences: repository }));

    const firstStart = session.start();
    session.stop();
    const secondStart = session.start();
    secondPreferences.resolve({
      zoom: 120,
      viewMode: "score-keyboard",
      handFocus: "both",
    });
    await secondStart;
    firstPreferences.resolve({
      zoom: 80,
      viewMode: "score",
      handFocus: "left",
    });
    await firstStart;

    expect(repository.get).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot()).toMatchObject({
      status: "idle",
      preferences: { zoom: 120, viewMode: "score-keyboard", handFocus: "both" },
    });

    await session.loadBuiltIn("do-re-mi");
    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      selectedBuiltInId: "do-re-mi",
      expectedEvent: { midiNumbers: [60] },
    });
  });

  it("falls back from stalled preference storage and still loads the selection", async () => {
    const repository: ScorePreferencesRepository = {
      get: vi.fn(() => new Promise<ScorePreferences>(() => undefined)),
      save: vi.fn(async () => undefined),
    };
    const session = new ScoreSession(
      dependencies({
        preferences: repository,
        preferencesTimeoutMs: 10,
      }),
    );

    await session.loadBuiltIn("do-re-mi");

    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      selectedBuiltInId: "do-re-mi",
      expectedEvent: { midiNumbers: [60] },
    });
    expect(session.getSnapshot().storageWarning).toContain(
      "no se pudieron restaurar",
    );
  });

  it("keeps B active when A resolves after a rapid built-in change", async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const session = new ScoreSession(
      dependencies({
        loadBuiltIn: (definition) =>
          definition.id === "do-re-mi" ? first.promise : second.promise,
      }),
    );
    await session.start();

    const loadA = session.loadBuiltIn("do-re-mi");
    await vi.waitFor(() => {
      expect(session.getSnapshot()).toMatchObject({
        status: "fetching",
        requestedBuiltInId: "do-re-mi",
      });
    });
    const loadB = session.loadBuiltIn("do-mi-sol");
    second.resolve("chord");
    await loadB;
    first.resolve("do-re-mi");
    await loadA;

    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      selectedBuiltInId: "do-mi-sol",
      requestedBuiltInId: null,
      document: { score: { id: "chord" } },
      expectedEvent: { midiNumbers: [60, 64, 67] },
    });
  });

  it("turns a hung source into a recoverable timeout and retries without reload", async () => {
    let attempts = 0;
    const never = new Promise<string>(() => undefined);
    const session = new ScoreSession(
      dependencies({
        sourceTimeoutMs: 10,
        loadBuiltIn: async () => {
          attempts += 1;
          return attempts === 1 ? never : "do-re-mi";
        },
      }),
    );
    await session.start();

    await session.loadBuiltIn("do-re-mi");
    expect(session.getSnapshot()).toMatchObject({
      status: "error",
      requestedBuiltInId: "do-re-mi",
      retryAvailable: true,
      importError: {
        code: "SCORE_OPERATION_TIMEOUT",
        message: "No pudimos preparar esta partitura.",
      },
    });

    await session.retry();
    expect(attempts).toBe(2);
    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      selectedBuiltInId: "do-re-mi",
      retryAvailable: false,
    });
  });

  it("persists view and zoom while storage failure stays non-fatal", async () => {
    const restored: ScorePreferences = {
      zoom: 120,
      viewMode: "score",
      handFocus: "both",
    };
    const repository: ScorePreferencesRepository = {
      get: vi.fn(async () => restored),
      save: vi.fn(async () => {
        throw new Error("blocked");
      }),
    };
    const session = new ScoreSession(dependencies({ preferences: repository }));
    await session.initialize();
    expect(session.getSnapshot().preferences).toMatchObject({
      zoom: 120,
      viewMode: "score",
    });

    session.setZoom(140);
    session.setViewMode("score-keyboard");
    await vi.waitFor(() => {
      expect(session.getSnapshot().storageWarning).toContain("no se pudieron guardar");
    });
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({ zoom: 140 }),
    );
  });

  it("auto-navigates from tempo without evaluating MIDI", async () => {
    const scheduled: Array<{ callback: () => void; delay: number }> = [];
    const session = new ScoreSession(
      dependencies({
        schedule(callback, delay) {
          scheduled.push({ callback, delay });
          return vi.fn();
        },
      }),
    );
    await loadDefault(session);

    session.togglePlayback();
    expect(session.getSnapshot().isPlaying).toBe(true);
    expect(scheduled[0]?.delay).toBe(500);
    scheduled[0]?.callback();
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    scheduled[1]?.callback();
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([64]);
    scheduled[2]?.callback();
    expect(session.getSnapshot().isPlaying).toBe(false);
  });

  it("ignores unknown built-ins and does not publish after disposal", async () => {
    const listener = vi.fn();
    const session = new ScoreSession(dependencies());
    session.subscribe(listener);
    await session.loadBuiltIn("missing");
    expect(session.getSnapshot().status).toBe("error");

    session.dispose();
    const calls = listener.mock.calls.length;
    const snapshotAfterDispose = session.getSnapshot();
    session.setZoom(120);
    await session.loadBuiltIn("do-re-mi");
    expect(listener).toHaveBeenCalledTimes(calls);
    await session.initialize();
    expect(session.getSnapshot()).toBe(snapshotAfterDispose);
    expect(session.getSnapshot().document).toBeNull();
  });
});
