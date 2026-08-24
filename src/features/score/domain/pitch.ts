export type ScorePitchStep = "A" | "B" | "C" | "D" | "E" | "F" | "G";

const PITCH_CLASS_BY_STEP: Readonly<Record<ScorePitchStep, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const ALTERATION_LABELS: Readonly<Record<number, string>> = {
  [-2]: "bb",
  [-1]: "b",
  0: "",
  1: "#",
  2: "##",
};

export interface ScorePitch {
  readonly step: ScorePitchStep;
  readonly alter: number;
  readonly octave: number;
  readonly pitchName: string;
  readonly displayName: string;
  readonly midiNumber: number;
}

export function isScorePitchStep(value: string): value is ScorePitchStep {
  return Object.hasOwn(PITCH_CLASS_BY_STEP, value);
}

/**
 * Creates a written MusicXML pitch without replacing flats with enharmonic
 * sharps. Only integral semitone alterations can map to a MIDI key.
 */
export function createScorePitch(
  step: ScorePitchStep,
  alter: number,
  octave: number,
): ScorePitch | null {
  if (
    !Number.isInteger(alter) ||
    alter < -2 ||
    alter > 2 ||
    !Number.isInteger(octave)
  ) {
    return null;
  }

  const midiNumber = (octave + 1) * 12 + PITCH_CLASS_BY_STEP[step] + alter;
  if (midiNumber < 0 || midiNumber > 127) {
    return null;
  }

  const pitchName = `${step}${ALTERATION_LABELS[alter] ?? ""}`;
  return Object.freeze({
    step,
    alter,
    octave,
    pitchName,
    displayName: `${pitchName}${octave}`,
    midiNumber,
  });
}
