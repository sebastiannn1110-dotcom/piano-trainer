import { describe, expect, it, vi } from "vitest";
import { NotationPreferencesStore } from "./notation-preferences";
import { DEFAULT_NOTATION_PREFERENCES, isNotationPreferences } from "../domain/notation-preferences";

describe("presentation preference store", () => {
  it("restores once under replayed mounts and does not store any musical session state", async () => {
    const saved = { view: "cascade", names: "letters", showOctave: false } as const;
    const persistence = { read: vi.fn(async () => saved), write: vi.fn<(value: unknown) => Promise<void>>(async () => {}) };
    const store = new NotationPreferencesStore(persistence);
    const notify = vi.fn();
    const unsubscribe = store.subscribe(notify);
    expect(store.getServerSnapshot()).toEqual(DEFAULT_NOTATION_PREFERENCES);
    await Promise.all([store.load(), store.load(), store.load()]);
    expect(persistence.read).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toEqual(saved);
    expect(persistence.write).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.setPreferences({ names: "solfege" });
    await store.flush();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(Object.keys(persistence.write.mock.calls[0]![0]!)).toEqual(["view", "names", "showOctave"]);
  });

  it("does not overwrite a new user choice with a slow restore; serializes rapid writes", async () => {
    let resolve!: (value: unknown) => void;
    const read = vi.fn(() => new Promise<unknown>(done => { resolve = done; }));
    const write = vi.fn<(value: unknown) => Promise<void>>(async () => {});
    const store = new NotationPreferencesStore({ read, write });
    const loading = store.load();
    await Promise.resolve();
    store.setPreferences({ names: "letters" });
    store.setPreferences({ view: "cascade" });
    resolve({ view: "score", names: "solfege", showOctave: false });
    await loading;
    await store.flush();
    expect(store.getSnapshot()).toEqual({ view: "cascade", names: "letters", showOctave: true });
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1]![0]).toEqual(store.getSnapshot());
  });

  it("ignores invalid storage and stays usable when storage is unavailable", async () => {
    expect(isNotationPreferences({ ...DEFAULT_NOTATION_PREFERENCES, autoplay: true })).toBe(false);
    const store = new NotationPreferencesStore({ read: async () => ({ view: "unsafe" }), write: async () => { throw new Error("quota"); } });
    await store.load();
    expect(store.getSnapshot()).toEqual(DEFAULT_NOTATION_PREFERENCES);
    store.setPreferences({ view: "cascade" });
    await store.flush();
    expect(store.getSnapshot().view).toBe("cascade");
    expect(store.getPersistenceError()).toContain("no se pudo guardar");
  });
});
