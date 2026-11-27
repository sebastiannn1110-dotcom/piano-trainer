/** Acoustic observations never represent physical MIDI velocity, pedal or key release. */
export type MicrophoneStatus = "disabled" | "requesting" | "preparing" | "calibrating" | "listening" | "insufficient" | "interrupted" | "error";
export type CalibrationPhase = "ambient" | "notes" | "ready";
export interface AcousticPitch { readonly midi: number; readonly confidence: number; readonly frequency?: number; }
export interface AcousticAttack extends AcousticPitch {
  readonly id: string;
  /** Shared by estimated simultaneous voices, even when confirmation spans several frames. */
  readonly observationId?: string;
  /** Estimated onset in the AudioContext timeline, in seconds. */
  readonly audioTime: number;
  /** AudioContext time mapped to performance.now; excludes unknown physical input latency. */
  readonly capturedAtMs: number;
}
export interface AcousticFrame {
  readonly source: "microphone";
  readonly generation: number;
  readonly captureGeneration: number;
  readonly sequence: number;
  readonly observedAtMs: number;
  readonly captureEndAtMs: number;
  readonly pitches: readonly AcousticPitch[];
  readonly attacks: readonly AcousticAttack[];
  readonly uncertain: boolean;
  readonly evaluationPaused: boolean;
  readonly calibrated: boolean;
  readonly rms: number;
  readonly peak: number;
}
export interface MicrophoneSnapshot {
  readonly status: MicrophoneStatus;
  readonly generation: number;
  readonly captureGeneration: number;
  readonly captureActive: boolean;
  readonly evaluationPaused: boolean;
  readonly calibrationPhase: CalibrationPhase;
  readonly calibratedNotes: readonly number[];
  readonly calibrationTarget: number | null;
  readonly calibrationProgress: number;
  readonly pitches: readonly AcousticPitch[];
  readonly rms: number;
  readonly peak: number;
  readonly levelDb: number;
  readonly clipping: boolean;
  readonly noiseFloor: number;
  readonly sensitivity: number;
  readonly sampleRate: number | null;
  /** Only non-identifying effective track settings; deviceId/groupId are not exposed. */
  readonly settings: Readonly<Pick<MediaTrackSettings, "sampleRate" | "channelCount" | "echoCancellation" | "noiseSuppression" | "autoGainControl"> & {latency?: number}> | null;
  readonly range: readonly [number, number];
  readonly timing: { readonly processingMs: number; readonly deliveryMs: number; readonly windowMs: number };
  readonly droppedBlocks: number;
  readonly queueDepth: number;
  readonly message: string;
  readonly error: { readonly code: string; readonly message: string } | null;
}
