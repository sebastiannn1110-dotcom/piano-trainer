"use client";

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { VirtualKeyboardStore } from "@/features/keyboard/application/virtual-keyboard-store";
import { NPK10_PIANO_KEYS } from "@/features/keyboard/domain/piano-layout";
import { useNotationPreferences } from "@/features/notation/application/notation-preferences";
import { formatWrittenNote, formatMidiNote } from "@/features/notation/domain/note-names";
import { observeKeyboardGeometry, type KeyboardGeometryStore } from "@/features/cascade/application/keyboard-geometry-store";
import type { MidiController } from "@/features/midi/application/midi-controller";
import { PianoKey } from "./piano-key";
import styles from "./virtual-keyboard.module.css";

export interface VirtualKeyboardProps {
  readonly controller: MidiController;
  readonly store?: VirtualKeyboardStore;
  readonly expectedMidiNumbers?: readonly number[];
  readonly correctMidiNumbers?: readonly number[];
  readonly incorrectMidiNumbers?: readonly number[];
  readonly songRange?: readonly [number, number];
  readonly expectedNoteLabels?: Readonly<Record<number, string>> | undefined;
  readonly geometryStore?: KeyboardGeometryStore;
  readonly attachedCascade?: boolean;
}

function songWindow(songRange: readonly [number, number] | undefined) {
  const lower = Math.max(21, Math.min(108, songRange?.[0] ?? 48));
  const upper = Math.max(lower, Math.min(108, songRange?.[1] ?? 76));
  const first = NPK10_PIANO_KEYS.find(key => key.midiNote >= lower)!;
  const last = NPK10_PIANO_KEYS.find(key => key.midiNote >= upper)!;
  const left = Math.max(0, first.leftPercent - 4);
  const right = Math.min(100, last.leftPercent + last.widthPercent + 4);
  return { centerPercent: (left + right) / 2, widthPercent: Math.max(100, 10000 / (right - left)) };
}

function revealNoteIfNeeded(scroll: HTMLDivElement, noteNumber: number): void {
  const key = scroll.querySelector<HTMLElement>(`[data-midi-note='${noteNumber}']`);
  if (key === null) {
    return;
  }

  const scrollBounds = scroll.getBoundingClientRect();
  const keyBounds = key.getBoundingClientRect();
  const inset = 8;
  const outsideViewport =
    keyBounds.left < scrollBounds.left + inset ||
    keyBounds.right > scrollBounds.right - inset;
  if (!outsideViewport) {
    return;
  }

  scroll.scrollLeft = Math.max(
    0,
    key.offsetLeft + key.offsetWidth / 2 - scroll.clientWidth / 2,
  );
}

function KeyboardSummary({
  store,
  scrollRef,
  expectedNoteLabels,
}: {
  readonly store: VirtualKeyboardStore;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly expectedNoteLabels?: Readonly<Record<number, string>> | undefined;
}) {
  const naming = useNotationPreferences();
  const noteList = (names: readonly string[]) => names.map(name => formatWrittenNote(name, naming)).join(", ");
  const summary = useSyncExternalStore(
    store.subscribeSummary,
    store.getSummarySnapshot,
    store.getServerSummarySnapshot,
  );
  const firstExpectedNote = summary.expectedNotes[0] ?? null;

  useEffect(() => {
    const scroll = scrollRef.current;
    const lastActiveNote = summary.lastActiveNote;
    const noteIsStillActive =
      lastActiveNote !== null &&
      (summary.pressedNotes.includes(lastActiveNote) ||
        summary.sustainedNotes.includes(lastActiveNote) ||
        summary.incorrectNotes.includes(lastActiveNote));
    if (scroll === null || lastActiveNote === null || !noteIsStillActive) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      revealNoteIfNeeded(scroll, lastActiveNote);
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollRef, summary.lastActiveNote, summary.pressedNotes, summary.sustainedNotes, summary.incorrectNotes]);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (scroll === null || firstExpectedNote === null) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      revealNoteIfNeeded(scroll, firstExpectedNote);
    });
    return () => cancelAnimationFrame(frame);
  }, [firstExpectedNote, scrollRef]);

  useEffect(() => {
    let frame: number | null = null;
    const handleResize = () => {
      const scroll = scrollRef.current;
      if (scroll === null) {
        return;
      }
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
      frame = requestAnimationFrame(() => {
        frame = null;
        const lastActiveNote = summary.lastActiveNote;
        const noteIsStillActive =
          lastActiveNote !== null &&
          (summary.pressedNotes.includes(lastActiveNote) ||
            summary.sustainedNotes.includes(lastActiveNote));
        revealNoteIfNeeded(
          scroll,
          firstExpectedNote ?? (noteIsStillActive ? lastActiveNote : 60),
        );
      });
    };
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
    };
  }, [
    scrollRef,
    firstExpectedNote,
    summary.lastActiveNote,
    summary.pressedNotes,
    summary.sustainedNotes,
  ]);

  const hasPhysicalNotes =
    summary.pressedNoteNames.length > 0 || summary.sustainedNoteNames.length > 0;

  return (
    <p className={styles.summary} id="virtual-keyboard-summary">
      {summary.expectedNoteNames.length > 0 ? (
        <span data-testid="expected-note-summary">
          <strong>Esperadas:</strong> {summary.expectedNotes.map((note, index) => formatWrittenNote(expectedNoteLabels?.[note] ?? summary.expectedNoteNames[index] ?? "", naming)).join(", ")}.
        </span>
      ) : null}{" "}
      {!summary.connected ? (
        "Conecta tu piano en Ajustes."
      ) : !hasPhysicalNotes ? (
        <>
          <strong>Listo.</strong> Toca en tu piano.
        </>
      ) : null}{" "}
      {summary.pressedNoteNames.length > 0 ? (
        <>
          <strong>Pulsadas:</strong> {noteList(summary.pressedNoteNames)}.
        </>
      ) : null}{" "}
      {summary.sustainedNoteNames.length > 0 ? (
        <>
          <strong>Sostenidas:</strong> {noteList(summary.sustainedNoteNames)}.
        </>
      ) : null}{" "}
      {summary.correctNoteNames.length > 0 ? (
        <span data-testid="correct-note-summary">
          <strong>Correctas:</strong> {noteList(summary.correctNoteNames)}.
        </span>
      ) : null}{" "}
      {summary.incorrectNoteNames.length > 0 ? (
        <span data-testid="incorrect-note-summary">
          <strong>Incorrectas:</strong> {noteList(summary.incorrectNoteNames)}.
        </span>
      ) : null}
    </p>
  );
}

function VirtualKeyboardComponent({
  controller,
  store: injectedStore,
  expectedMidiNumbers,
  correctMidiNumbers,
  incorrectMidiNumbers,
  songRange,
  expectedNoteLabels,
  geometryStore,
  attachedCascade = false,
}: VirtualKeyboardProps) {
  const naming = useNotationPreferences();
  const ownedStore = useMemo(() => new VirtualKeyboardStore(controller), [controller]);
  const store = injectedStore ?? ownedStore;
  const scrollRef = useRef<HTMLDivElement>(null);
  const bedRef = useRef<HTMLDivElement>(null);
  const [rangeMode, setRangeMode] = useState<"full" | "song">("full");
  const rangeWindow = songWindow(songRange);
  const windowCenter = rangeWindow.centerPercent;
  const windowWidth = rangeWindow.widthPercent;

  useEffect(() => {
    const scroll = scrollRef.current;
    const bed = bedRef.current;
    if (!geometryStore || !scroll || !bed) return;
    return observeKeyboardGeometry(geometryStore, scroll, bed);
  }, [geometryStore, attachedCascade, rangeMode, windowWidth]);

  useEffect(() => {
    if (injectedStore !== undefined) {
      return;
    }
    store.start();
    return () => store.stop();
  }, [injectedStore, store]);

  useEffect(() => {
    if (expectedMidiNumbers !== undefined) {
      store.setExpectedNotes(expectedMidiNumbers);
    }
  }, [expectedMidiNumbers, store]);

  useEffect(() => {
    if (correctMidiNumbers !== undefined || incorrectMidiNumbers !== undefined) {
      store.setEvaluationFeedback(
        correctMidiNumbers ?? [],
        incorrectMidiNumbers ?? [],
      );
    }
  }, [correctMidiNumbers, incorrectMidiNumbers, store]);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (scroll === null) return;
    const frame = requestAnimationFrame(() => {
      const bed = scroll.querySelector<HTMLElement>("[data-testid='virtual-keyboard']");
      if (bed === null) return;
      const expectedMidi = store.getSummarySnapshot().expectedNotes[0];
      const expectedKey = NPK10_PIANO_KEYS.find(key => key.midiNote === expectedMidi);
      const targetPercent = rangeMode === "song" ? windowCenter
        : expectedKey ? expectedKey.leftPercent + expectedKey.widthPercent / 2 : 46;
      scroll.scrollLeft = Math.max(0, bed.offsetWidth * targetPercent / 100 - scroll.clientWidth / 2);
    });
    return () => cancelAnimationFrame(frame);
  }, [rangeMode, windowCenter, windowWidth, attachedCascade, store]);

  function pan(direction: number) {
    const scroll = scrollRef.current;
    if (scroll) scroll.scrollLeft += direction * scroll.clientWidth * .65;
  }

  return (
    <section
      className={`${styles.keyboardPanel} ${attachedCascade ? styles.attachedCascade : ""}`}
      data-testid="virtual-keyboard-panel"
      aria-labelledby="virtual-keyboard-title"
      aria-describedby="virtual-keyboard-summary"
    >
      <div className={styles.heading}>
        <h2 id="virtual-keyboard-title">Teclado virtual</h2>
        <div className={styles.rangeControls}>
          <label className="sr-only" htmlFor="keyboard-range">Registro del teclado</label>
          <select id="keyboard-range" value={rangeMode} onChange={event => setRangeMode(event.target.value as "full" | "song")}>
            <option value="full">88 teclas · {formatMidiNote(21, naming)}–{formatMidiNote(108, naming)}</option>
            <option value="song">Registro de la canción</option>
          </select>
          <button type="button" onClick={() => pan(-1)} aria-label="Ver teclas más graves" title="Ver teclas más graves">‹</button>
          <button type="button" onClick={() => pan(1)} aria-label="Ver teclas más agudas" title="Ver teclas más agudas">›</button>
        </div>
        <div className={styles.legend} aria-label="Leyenda del teclado">
          <span>
            <i className={styles.legendMark} aria-hidden="true">
              ●
            </i>
            Pulsada
          </span>
          <span>
            <i className={`${styles.legendMark} ${styles.sustainMark}`} aria-hidden="true">
              S
            </i>
            Pedal
          </span>
          <span>
            <i className={`${styles.legendMark} ${styles.expectedMark}`} aria-hidden="true">
              ◎
            </i>
            Esperada
          </span>
          <span>
            <i className={`${styles.legendMark} ${styles.correctMark}`} aria-hidden="true">
              ✓
            </i>
            Correcta
          </span>
          <span>
            <i className={`${styles.legendMark} ${styles.incorrectMark}`} aria-hidden="true">
              ×
            </i>
            Incorrecta
          </span>
        </div>
      </div>
      <KeyboardSummary store={store} scrollRef={scrollRef} expectedNoteLabels={expectedNoteLabels} />

      <div
        ref={scrollRef}
        className={styles.scroll}
        data-testid="virtual-keyboard-scroll"
        role="region"
        aria-label="Teclado virtual desplazable"
        tabIndex={0}
      >
        <div
          ref={bedRef}
          className={styles.bed}
          style={{ "--keyboard-width": rangeMode === "song" ? `${windowWidth}%` : "100%" } as CSSProperties}
          data-testid="virtual-keyboard"
          role="group"
          aria-label={`Teclado virtual de 88 teclas, desde ${formatMidiNote(21, naming)} hasta ${formatMidiNote(108, naming)}`}
        >
          {NPK10_PIANO_KEYS.map((descriptor) => (
            <PianoKey key={descriptor.midiNote} descriptor={descriptor} store={store} expectedLabel={expectedNoteLabels?.[descriptor.midiNote]} />
          ))}
        </div>
      </div>

    </section>
  );
}

export const VirtualKeyboard = memo(VirtualKeyboardComponent);
