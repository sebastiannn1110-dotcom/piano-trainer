"use client";

import { memo, useCallback, useSyncExternalStore, type CSSProperties } from "react";
import type { VirtualKeyboardStore } from "@/features/keyboard/application/virtual-keyboard-store";
import type { PianoKeyDescriptor } from "@/features/keyboard/domain/piano-layout";
import styles from "./virtual-keyboard.module.css";

interface PianoKeyProps {
  readonly descriptor: PianoKeyDescriptor;
  readonly store: VirtualKeyboardStore;
}

const SPANISH_PITCH_NAMES: Readonly<Record<string, string>> = Object.freeze({
  C: "Do",
  "C#": "Do sostenido",
  D: "Re",
  "D#": "Re sostenido",
  E: "Mi",
  F: "Fa",
  "F#": "Fa sostenido",
  G: "Sol",
  "G#": "Sol sostenido",
  A: "La",
  "A#": "La sostenido",
  B: "Si",
});

function keyPosition(descriptor: PianoKeyDescriptor): CSSProperties {
  return {
    left: `${descriptor.leftPercent}%`,
    width: `${descriptor.widthPercent}%`,
  };
}

function stateMarker(
  physical: "idle" | "pressed" | "sustained",
  isSustained: boolean,
  expected: boolean,
  feedback: "none" | "correct" | "incorrect",
): string {
  if (feedback === "correct") {
    return "✓";
  }
  if (feedback === "incorrect") {
    return "×";
  }
  if (expected) {
    return "◎";
  }
  if (physical === "pressed") {
    return isSustained ? "●S" : "●";
  }
  return physical === "sustained" ? "S" : "";
}

function feedbackAccessibleName(
  descriptor: PianoKeyDescriptor,
  feedback: "none" | "correct" | "incorrect",
): string | undefined {
  if (feedback === "none") {
    return undefined;
  }
  const pitchName =
    SPANISH_PITCH_NAMES[descriptor.pitchClass] ?? descriptor.pitchClass;
  const evaluation = feedback === "correct" ? "correcta" : "incorrecta";
  return `${pitchName} (${descriptor.noteName}), nota ${evaluation}`;
}

function PianoKeyComponent({ descriptor, store }: PianoKeyProps) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribeKey(descriptor.midiNote, listener),
    [descriptor.midiNote, store],
  );
  const getSnapshot = useCallback(
    () => store.getKeySnapshot(descriptor.midiNote),
    [descriptor.midiNote, store],
  );
  const getServerSnapshot = useCallback(
    () => store.getServerKeySnapshot(descriptor.midiNote),
    [descriptor.midiNote, store],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const showRestingLabel =
    descriptor.pitchClass === "C" ||
    descriptor.midiNote === 21 ||
    descriptor.midiNote === 108;
  const marker = stateMarker(
    snapshot.physical,
    snapshot.isSustained,
    snapshot.expected,
    snapshot.feedback,
  );
  const accessibleFeedback = feedbackAccessibleName(
    descriptor,
    snapshot.feedback,
  );

  return (
    <span
      className={`${styles.key} ${
        descriptor.kind === "white" ? styles.whiteKey : styles.blackKey
      }`}
      style={keyPosition(descriptor)}
      data-midi-note={descriptor.midiNote}
      data-note-name={descriptor.noteName}
      data-key-kind={descriptor.kind}
      data-physical={snapshot.physical}
      data-pressed={String(snapshot.isPressed)}
      data-sustained={String(snapshot.isSustained)}
      data-sounding={String(snapshot.isSounding)}
      data-expected={String(snapshot.expected)}
      data-feedback={snapshot.feedback}
      title={`${descriptor.noteName} · MIDI ${descriptor.midiNote}`}
      role={accessibleFeedback === undefined ? undefined : "img"}
      aria-label={accessibleFeedback}
      aria-hidden={accessibleFeedback === undefined ? "true" : undefined}
    >
      <span className={styles.stateMarker}>{marker}</span>
      <span className={styles.noteLabel}>
        {showRestingLabel || snapshot.physical !== "idle" ? descriptor.noteName : ""}
      </span>
    </span>
  );
}

export const PianoKey = memo(PianoKeyComponent);
