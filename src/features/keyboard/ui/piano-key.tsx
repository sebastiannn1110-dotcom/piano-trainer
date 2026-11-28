"use client";

import { memo, useCallback, useSyncExternalStore, type CSSProperties } from "react";
import type { VirtualKeyboardStore } from "@/features/keyboard/application/virtual-keyboard-store";
import type { PianoKeyDescriptor } from "@/features/keyboard/domain/piano-layout";
import { formatFeedbackNote, formatWrittenNote, type NoteLabelPreferences } from "@/features/notation/domain/note-names";
import { useNotationPreferences } from "@/features/notation/application/notation-preferences";
import { useNoteColorPreferences } from "@/features/note-colors/application/note-color-preferences";
import { hasNoteFill, hasActivityColor, resolveKeyColorStep, resolveNoteColor, noteColorInk } from "@/features/note-colors/domain/note-colors";
import styles from "./virtual-keyboard.module.css";

interface PianoKeyProps {
  readonly descriptor: PianoKeyDescriptor;
  readonly store: VirtualKeyboardStore;
  readonly expectedLabel?: string | undefined;
  readonly expectedVisible?: boolean;
}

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
  preferences: NoteLabelPreferences,
  expectedLabel?: string,
): string | undefined {
  if (feedback === "none") {
    return undefined;
  }
  const evaluation = feedback === "correct" ? "correcta" : "incorrecta";
  return `${formatFeedbackNote(expectedLabel ?? descriptor.noteName, preferences)}, nota ${evaluation}`;
}

function PianoKeyComponent({ descriptor, store, expectedLabel, expectedVisible = true }: PianoKeyProps) {
  const preferences = useNotationPreferences();
  const colors = useNoteColorPreferences();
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
  const isExpected = snapshot.expected && expectedVisible;
  const colorStep = resolveKeyColorStep(descriptor.midiNote, expectedLabel ? [expectedLabel] : []);
  const noteColor = resolveNoteColor(colors, colorStep);
  const active = snapshot.isPressed || snapshot.detected;
  const showFill = hasNoteFill(colors, active);
  const colorfulActivity = hasActivityColor(colors) && active;
  const showRestingLabel =
    descriptor.pitchClass === "C" ||
    descriptor.midiNote === 21 ||
    descriptor.midiNote === 108;
  const marker = snapshot.detected && snapshot.feedback === "none" && !isExpected ? "≈" : stateMarker(
    snapshot.physical,
    snapshot.isSustained,
    isExpected,
    snapshot.feedback,
  );
  const accessibleFeedback = feedbackAccessibleName(
    descriptor,
    snapshot.feedback,
    preferences,
    expectedLabel,
  );

  return (
    <span
      className={`${styles.key} ${
        descriptor.kind === "white" ? styles.whiteKey : styles.blackKey
      }`}
      style={{...keyPosition(descriptor), "--note-color":noteColor,"--note-color-ink":noteColorInk(noteColor)} as CSSProperties}
      data-note-colors={String(colors.enabled)}
      data-note-color-step={colorStep}
      data-note-color={noteColor}
      data-note-fill={String(showFill)}
      data-note-color-active={String(colorfulActivity)}
      data-midi-note={descriptor.midiNote}
      data-note-name={descriptor.noteName}
      data-key-kind={descriptor.kind}
      data-physical={snapshot.physical}
      data-detected={String(snapshot.detected)}
      data-pressed={String(snapshot.isPressed)}
      data-sustained={String(snapshot.isSustained)}
      data-sounding={String(snapshot.isSounding)}
      data-expected={String(isExpected)}
      data-feedback={snapshot.feedback}
      title={`${formatWrittenNote(expectedLabel ?? descriptor.noteName, preferences)} · MIDI ${descriptor.midiNote}`}
      role={accessibleFeedback === undefined ? undefined : "img"}
      aria-label={accessibleFeedback}
      aria-hidden={accessibleFeedback === undefined ? "true" : undefined}
    >
      <span className={styles.stateMarker}>{marker}</span>
      {snapshot.isSustained ? <span className={styles.pedalMarker} aria-hidden="true">S</span> : null}
      <span className={styles.noteLabel}>
        {showRestingLabel || snapshot.detected || snapshot.physical !== "idle" || isExpected || snapshot.feedback !== "none"
          ? formatWrittenNote(expectedLabel ?? descriptor.noteName, preferences) : ""}
      </span>
    </span>
  );
}

export const PianoKey = memo(PianoKeyComponent);
