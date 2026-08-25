import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryScorePreferencesRepository } from "./score-preferences";
import { ScoreSession } from "./score-session";
import { parseMusicXml } from "../infrastructure/musicxml-parser";
import { validateMusicXmlFile } from "../infrastructure/musicxml-file-validator";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("built-in score pipeline", () => {
  it("fetches the real do-re-mi URL, parses it, and prepares C4 as the first event", async () => {
    const xml = readFileSync(
      resolve(process.cwd(), "public/scores/do-re-mi.musicxml"),
      "utf8",
    );
    const fetchMock = vi.fn(async () => new Response(xml, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const session = new ScoreSession({
      preferences: new MemoryScorePreferencesRepository(),
      parse: (source, sourceName) => parseMusicXml(source, { sourceName }),
      readFile: validateMusicXmlFile,
    });

    await session.start();
    await session.loadBuiltIn("do-re-mi");

    expect(fetchMock).toHaveBeenCalledWith(
      "/scores/do-re-mi.musicxml",
      expect.objectContaining({
        credentials: "same-origin",
        signal: expect.any(AbortSignal),
      }),
    );
    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      selectedBuiltInId: "do-re-mi",
      document: {
        score: {
          title: "Ejercicio de prueba — Do Re Mi",
          measures: [{ index: 0 }, { index: 1 }],
        },
      },
      expectedEvent: {
        midiNumbers: [60],
        measureIndex: 0,
        beat: 1,
      },
    });
    expect(session.getSnapshot().document?.timeline).toHaveLength(5);
  });
});
