"use client";

import { logicalClientRect, ORIENTATION_EVENT } from "@/core/orientation/orientation";

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useId,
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
  readonly rangeMode?: "full" | "song";
  readonly onRangeModeChange?: (range: "full" | "song") => void;
  readonly scale?: number;
  readonly keyHeight?: number;
  readonly compact?: boolean;
  readonly label?: string;
  /** Presentation-only scoping; never modifies the shared evaluator/store. */
  readonly noteScope?: readonly number[] | undefined;
  readonly expectedDisplayNotes?: readonly number[] | undefined;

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

  const scrollBounds = logicalClientRect(scroll);
  const keyBounds = logicalClientRect(key);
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

/** Keep all notes of a playable visible chord together, not only its bass. */
function revealExpectedNotes(scroll: HTMLDivElement, notes: readonly number[]): void {
  const boxes = notes.map(note => scroll.querySelector<HTMLElement>(`[data-midi-note='${note}']`)).filter((key): key is HTMLElement => key !== null).map(logicalClientRect);
  if (!boxes.length) return;
  const left = Math.min(...boxes.map(box => box.left));
  const right = Math.max(...boxes.map(box => box.right));
  const viewport = logicalClientRect(scroll);
  const inset = 4;
  if (right - left <= viewport.width - inset * 2) {
    if (left < viewport.left + inset) scroll.scrollLeft += left - viewport.left - inset;
    else if (right > viewport.right - inset) scroll.scrollLeft += right - viewport.right + inset;
  } else if (notes[0] !== undefined) {
    // Extremely wide chords retain legible keys and the shared textual target.
    revealNoteIfNeeded(scroll, notes[0]);
  }
}

function KeyboardSummary({
  store,
  scrollRef,
  expectedNoteLabels,
  summaryId,
  noteScope,
  expectedDisplayNotes,
}: {
  readonly store: VirtualKeyboardStore;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly summaryId: string;
  readonly noteScope?: readonly number[] | undefined;
  readonly expectedDisplayNotes?: readonly number[] | undefined;
  readonly expectedNoteLabels?: Readonly<Record<number, string>> | undefined;
}) {
  const naming = useNotationPreferences();
  const noteList = (names: readonly string[]) => names.map(name => formatWrittenNote(name, naming)).join(", ");
  const summary = useSyncExternalStore(
    store.subscribeSummary,
    store.getSummarySnapshot,
    store.getServerSummarySnapshot,
  );
  const expectedNotes = expectedDisplayNotes ?? summary.expectedNotes;
  const expectedKey = expectedNotes.join(",");
  const stableExpectedNotes = useMemo(() => expectedKey ? expectedKey.split(",").map(Number) : [], [expectedKey]);
  const firstExpectedNote = stableExpectedNotes[0] ?? null;

  useEffect(() => {
    const scroll = scrollRef.current;
    const lastActiveNote = summary.inputSource === "microphone" ? summary.detectedNotes.at(-1) ?? null : summary.lastActiveNote;
    const noteIsStillActive =
      lastActiveNote !== null &&
      (summary.pressedNotes.includes(lastActiveNote) ||
        summary.sustainedNotes.includes(lastActiveNote) ||
        summary.incorrectNotes.includes(lastActiveNote) || summary.detectedNotes.includes(lastActiveNote));
    if (scroll === null || lastActiveNote === null || !noteIsStillActive || (noteScope && !noteScope.includes(lastActiveNote))) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      revealNoteIfNeeded(scroll, lastActiveNote);
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollRef, noteScope, summary.inputSource, summary.lastActiveNote, summary.pressedNotes, summary.sustainedNotes, summary.incorrectNotes, summary.detectedNotes]);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (scroll === null || firstExpectedNote === null) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      revealExpectedNotes(scroll, stableExpectedNotes);
    });
    return () => cancelAnimationFrame(frame);
  }, [firstExpectedNote, stableExpectedNotes, scrollRef]);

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
        const lastActiveNote = summary.inputSource === "microphone" ? summary.detectedNotes.at(-1) ?? null : summary.lastActiveNote;
        const noteIsStillActive =
          lastActiveNote !== null &&
          (summary.pressedNotes.includes(lastActiveNote) ||
            summary.sustainedNotes.includes(lastActiveNote) || summary.detectedNotes.includes(lastActiveNote));
        if (stableExpectedNotes.length) revealExpectedNotes(scroll, stableExpectedNotes);
        else revealNoteIfNeeded(scroll, noteIsStillActive && (!noteScope || noteScope.includes(lastActiveNote!)) ? lastActiveNote! : noteScope?.[0] ?? 60);
      });
    };
    window.addEventListener("resize", handleResize);
    window.addEventListener(ORIENTATION_EVENT, handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener(ORIENTATION_EVENT, handleResize);
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
    };
  }, [
    scrollRef,
    stableExpectedNotes,
    noteScope,
    summary.lastActiveNote,
    summary.inputSource,
    summary.pressedNotes,
    summary.sustainedNotes,
    summary.detectedNotes,
  ]);

  const hasPhysicalNotes =
    summary.pressedNoteNames.length > 0 || summary.sustainedNoteNames.length > 0;

  return (
    <p className={styles.summary} id={summaryId}>
      {expectedNotes.length > 0 ? (
        <span data-testid="expected-note-summary">
          <strong>Esperadas:</strong> {expectedNotes.map(note => expectedNoteLabels?.[note] ? formatWrittenNote(expectedNoteLabels[note]!, naming) : formatMidiNote(note, naming)).join(", ")}.
        </span>
      ) : null}{" "}
      {summary.inputSource === "microphone" ? (
        summary.detectedNotes.length ? <span data-testid="detected-note-summary"><strong>Detectadas:</strong> {summary.detectedNotes.map(note => formatMidiNote(note, naming)).join(", ")}. Estimación acústica.</span> : "Esperando una nota detectada por el micrófono."
      ) : !summary.connected ? (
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
  rangeMode: controlledRange,
  onRangeModeChange,
  scale = 1,
  keyHeight,
  compact = false,
  label = "Teclado virtual",
  noteScope,
  expectedDisplayNotes,
}: VirtualKeyboardProps) {
  const naming = useNotationPreferences();
  const ownedStore = useMemo(() => new VirtualKeyboardStore(controller), [controller]);
  const store = injectedStore ?? ownedStore;
  const scrollRef = useRef<HTMLDivElement>(null);
  const bedRef = useRef<HTMLDivElement>(null);
  const latestDisplayNotes = useRef(expectedDisplayNotes);
  useEffect(() => { latestDisplayNotes.current = expectedDisplayNotes; }, [expectedDisplayNotes]);
  const [localRange, setLocalRange] = useState<"full" | "song">("full");
  const rangeMode = controlledRange ?? localRange;
  const setRangeMode = (range: "full" | "song") => { setLocalRange(range); onRangeModeChange?.(range); };
  const id = useId();
  const titleId = `${id}-title`;
  const summaryId = `${id}-summary`;
  const rangeId = `${id}-range`;
  const boundedScale = Math.max(.75, Math.min(1.5, scale));
  const rangeWindow = songWindow(songRange);
  const windowCenter = rangeWindow.centerPercent;
  const windowWidth = rangeWindow.widthPercent;

  useEffect(() => {
    const scroll = scrollRef.current;
    const bed = bedRef.current;
    if (!geometryStore || !scroll || !bed) return;
    return observeKeyboardGeometry(geometryStore, scroll, bed);
  }, [geometryStore, attachedCascade, rangeMode, windowWidth, boundedScale]);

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
    const bed = bedRef.current;
    if (scroll === null || bed === null) return;
    let frame: number | null = null;
    let previousWidth = 0, previousBedWidth = 0;
    const realign = () => {
      frame = null;
      const viewportWidth = scroll.clientWidth, bedWidth = bed.clientWidth;
      if (viewportWidth === previousWidth && bedWidth === previousBedWidth) return;
      const oldCenter = previousBedWidth ? (scroll.scrollLeft + previousWidth / 2) / previousBedWidth : .46;
      const expectedMidi = latestDisplayNotes.current === undefined ? store.getSummarySnapshot().expectedNotes[0] : latestDisplayNotes.current[0];
      const expectedKey = NPK10_PIANO_KEYS.find(key => key.midiNote === expectedMidi);
      const initialCenter = expectedKey ? (expectedKey.leftPercent + expectedKey.widthPercent / 2) / 100 : .46;
      const center = rangeMode === "song" ? windowCenter / 100 : previousBedWidth ? oldCenter : initialCenter;
      scroll.scrollLeft = Math.max(0, bedWidth * center - viewportWidth / 2);
      previousWidth = viewportWidth; previousBedWidth = bedWidth;
      const snapshot = store.getSummarySnapshot();
      const targets = latestDisplayNotes.current ?? snapshot.expectedNotes;
      if (targets.length) revealExpectedNotes(scroll, targets);
      else if (snapshot.lastActiveNote !== null &&
          (!noteScope || noteScope.includes(snapshot.lastActiveNote)) &&
          (snapshot.pressedNotes.includes(snapshot.lastActiveNote) ||
            snapshot.sustainedNotes.includes(snapshot.lastActiveNote) ||
            snapshot.incorrectNotes.includes(snapshot.lastActiveNote))) {
        revealNoteIfNeeded(scroll, snapshot.lastActiveNote);
      }
    };
    const schedule = () => { if (frame === null) frame = requestAnimationFrame(realign); };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(scroll); observer?.observe(bed);
    schedule();
    return () => { observer?.disconnect(); if (frame !== null) cancelAnimationFrame(frame); };
  }, [rangeMode, windowCenter, windowWidth, attachedCascade, store, boundedScale, noteScope]);

  function pan(direction: number) {
    const scroll = scrollRef.current;
    if (scroll) scroll.scrollLeft += direction * scroll.clientWidth * .65;
  }

  return (
    <section
      className={`${styles.keyboardPanel} ${attachedCascade ? styles.attachedCascade : ""} ${compact ? styles.compact : ""}`}
      style={{ ...(keyHeight === undefined ? {} : { "--keyboard-height": `${keyHeight}px` }), "--keyboard-min-width": `${1118 * boundedScale}px` } as CSSProperties}
      data-testid="virtual-keyboard-panel"
      aria-labelledby={compact ? undefined : titleId}
      aria-label={compact ? label : undefined}
      aria-describedby={summaryId}
    >
      <div className={styles.heading} inert={compact} aria-hidden={compact}>
        <h2 id={titleId}>{label}</h2>
        <div className={styles.rangeControls}>
          <label className="sr-only" htmlFor={rangeId}>Registro del teclado</label>
          <select id={rangeId} value={rangeMode} onChange={event => setRangeMode(event.target.value as "full" | "song")}>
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
      <KeyboardSummary store={store} scrollRef={scrollRef} expectedNoteLabels={expectedNoteLabels} summaryId={summaryId} noteScope={noteScope} expectedDisplayNotes={expectedDisplayNotes} />

      <div
        ref={scrollRef}
        className={styles.scroll}
        data-testid="virtual-keyboard-scroll"
        role="region"
        aria-label={`${label} desplazable`}
        tabIndex={0}
      >
        <div
          ref={bedRef}
          className={styles.bed}
          style={{ "--keyboard-width": `${(rangeMode === "song" ? windowWidth : 100) * boundedScale}%` } as CSSProperties}
          data-testid="virtual-keyboard"
          role="group"
          aria-label={`Teclado virtual de 88 teclas, desde ${formatMidiNote(21, naming)} hasta ${formatMidiNote(108, naming)}`}
        >
          {NPK10_PIANO_KEYS.map((descriptor) => (
            <PianoKey key={descriptor.midiNote} descriptor={descriptor} store={store} expectedLabel={expectedNoteLabels?.[descriptor.midiNote]} expectedVisible={expectedDisplayNotes === undefined || expectedDisplayNotes.includes(descriptor.midiNote)} />
          ))}
        </div>
      </div>

    </section>
  );
}

export const VirtualKeyboard = memo(VirtualKeyboardComponent);
