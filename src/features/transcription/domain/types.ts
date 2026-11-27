export type Hand = "right" | "left";
export interface DetectedNote {
  id: string;
  midi: number;
  start: number;
  end: number;
  velocity: number;
  amplitude?: number;
  sourceTrack: string;
}
export interface EngineResult {
  notes: DetectedNote[];
  engine: { name: string; version: string; model: string; modelSha256: string; weightsSource: string; license: string; runtime: string; config: Record<string, number> };
  elapsedSeconds: number;
  peakRssMiB?: number;
}
export interface AudioSource {
  id: string;
  title: string;
  kind: "file" | "direct" | "youtube" | "platform";
  platform?: "youtube" | "vimeo" | "soundcloud";
  audioTracks?: { index: number; codec: string; channels: number; sampleRate: number; language: string; title: string; default: boolean }[];
  selectedTrackIndex?: number;
  hasVideo?: boolean;
  inspectionValidated?: boolean;
  url?: string;
  originalUrl?: string;
  hash?: string;
  duration?: number;
  suggestedStart?: number;
  sourceId?: string;
  provider?: string;
  originalDuration?: number;
  offset?: number;
  requestedFragment?: { start: number; end: number };
  bytes?: number;
  downloadedBytes?: number;
  format?: string;
  localFile?: string;
  lastCompletedStage?: string;
  errorCode?: string;
  diagnostic?: {
    phase?: string;
    provider?: string;
    exceptionType?: string;
    detail?: string;
    httpStatus?: number;
    host?: string;
    formatId?: string;
    protocol?: string;
    restriction?: string;
    warnings?: string[];
  } | null;
  status: "preparing" | "awaiting_selection" | "ready" | "failed" | "cancelled" | "interrupted";
  stage: string;
  error?: string;
}
export interface AudioHealth {
  ready: boolean;
  provider: {
    provider: string;
    implemented: boolean;
    configured: boolean;
    available: boolean;
    status: string;
    missing: string[];
    checks: Record<string, { ok: boolean; version?: string; path?: string; fix?: string }>;
  };
}
export interface AudioJob {
  id: string;
  source: AudioSource;
  start: number;
  end: number;
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | "interrupted";
  stage: string;
  error?: string;
  result?: EngineResult;
  retainAudio?: boolean;
}
export interface WrittenNote {
  id: string;
  sourceIds: string[];
  midi: number;
  onset: number;
  duration: number;
  velocity: number;
  hand: Hand;
  suggestedHand: Hand;
  handSource: "suggested" | "user";
  staff: 1 | 2;
  voice: string;
  sourceTrack: string;
  excluded?: boolean;
}
export interface Notation {
  bpm: number;
  beats: number;
  beatType: 4 | 8;
  grid: number;
  /** Seconds relative to the selected fragment, independent of its original offset. */
  musicalStart: number;
  pickupBeats: number;
  lengthBeats: number;
  notes: WrittenNote[];
}
export interface SongVersion { at: number; notation: Notation; title: string; }
export interface TranscribedSong {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  status: "pending" | "reviewed" | "learning" | "mastered";
  source: AudioSource;
  fragment: { start: number; end: number };
  original: EngineResult;
  originalNotation: Notation;
  notation: Notation;
  versions: SongVersion[];
  musicXml: string;
  midi: number[];
  audio?: Blob | undefined;
  practice?: { at: number; hand: string; mode: string; measure: number; completedEvents: number; noteAccuracy?: number | null; rhythmScore?: number | null; durationScore?: number | null };
}
