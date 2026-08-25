"use client";

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { VirtualKeyboardStore } from "@/features/keyboard/application/virtual-keyboard-store";
import { NPK10_PIANO_KEYS } from "@/features/keyboard/domain/piano-layout";
import type { MidiController } from "@/features/midi/application/midi-controller";
import { PianoKey } from "./piano-key";
import styles from "./virtual-keyboard.module.css";

export interface VirtualKeyboardProps {
  readonly controller: MidiController;
  readonly store?: VirtualKeyboardStore;
  readonly expectedMidiNumbers?: readonly number[];
  readonly correctMidiNumbers?: readonly number[];
  readonly incorrectMidiNumbers?: readonly number[];
}

function noteList(names: readonly string[]): string {
  return names.join(", ");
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
}: {
  readonly store: VirtualKeyboardStore;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
}) {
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
        summary.sustainedNotes.includes(lastActiveNote));
    if (scroll === null || lastActiveNote === null || !noteIsStillActive) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      revealNoteIfNeeded(scroll, lastActiveNote);
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollRef, summary.lastActiveNote, summary.pressedNotes, summary.sustainedNotes]);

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
          <strong>Esperadas:</strong> {noteList(summary.expectedNoteNames)}.
        </span>
      ) : null}{" "}
      {!summary.connected ? (
        "Conecta y selecciona una entrada MIDI para reflejar aquí el piano físico."
      ) : !hasPhysicalNotes ? (
        <>
          <strong>Listo.</strong> Toca una tecla o un acorde en tu piano.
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
}: VirtualKeyboardProps) {
  const ownedStore = useMemo(() => new VirtualKeyboardStore(controller), [controller]);
  const store = injectedStore ?? ownedStore;
  const scrollRef = useRef<HTMLDivElement>(null);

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
    if (scroll === null) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      const middleC = scroll.querySelector<HTMLElement>("[data-midi-note='60']");
      if (middleC === null || scroll.scrollWidth <= scroll.clientWidth) {
        return;
      }
      scroll.scrollLeft = Math.max(
        0,
        middleC.offsetLeft + middleC.offsetWidth / 2 - scroll.clientWidth / 2,
      );
    });

    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <section
      className={`panel ${styles.keyboardPanel}`}
      aria-labelledby="virtual-keyboard-title"
      aria-describedby="virtual-keyboard-summary"
    >
      <div className={styles.heading}>
        <div>
          <p className="eyebrow">Reflejo MIDI en tiempo real</p>
          <h2 id="virtual-keyboard-title">Teclado virtual</h2>
        </div>
        <span className={styles.rangeBadge}>88 teclas · A0–C8</span>
      </div>

      <div className={styles.supportRow}>
        <KeyboardSummary store={store} scrollRef={scrollRef} />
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
            Sustain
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

      <div
        ref={scrollRef}
        className={styles.scroll}
        data-testid="virtual-keyboard-scroll"
        role="region"
        aria-label="Teclado virtual desplazable"
        tabIndex={0}
      >
        <div
          className={styles.bed}
          data-testid="virtual-keyboard"
          role="group"
          aria-label="Teclado virtual de 88 teclas, desde A0 hasta C8"
        >
          {NPK10_PIANO_KEYS.map((descriptor) => (
            <PianoKey key={descriptor.midiNote} descriptor={descriptor} store={store} />
          ))}
        </div>
      </div>
      <p className={styles.scrollHint}>Desliza horizontalmente para recorrer las 88 teclas.</p>
    </section>
  );
}

export const VirtualKeyboard = memo(VirtualKeyboardComponent);
