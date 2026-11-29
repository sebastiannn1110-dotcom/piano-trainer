import { CHAT_INBOX_KEY,isChatInbox,chatInbox,type ChatMessage } from "@/features/feedback/application/chat-inbox";
import { PRACTICE_PREFERENCES_KEY,isPracticePreferences,normalizePracticePreferences } from "@/features/practice/application/practice-preferences";
import { DATABASE_SCHEMA_VERSION, getDatabase, type PianoTrainerDatabase, type StoredSetting } from "@/core/storage/database";
import { buildExpectedTimeline } from "@/features/score/domain/expected-event";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { NOTE_COLOR_KEY, isNoteColorPreferences, normalizeNoteColorPreferences } from "@/features/note-colors/domain/note-colors";
import { HISTORY_STORAGE_PREFIX, historySettingKey, HISTORY_CHANGED_EVENT } from "@/features/history/application/history-storage";
import { isStoredAttempt } from "@/features/history/domain/practice-attempt";
import { FEEDBACK_STORAGE_PREFIX, validateFeedbackSetting } from "@/features/feedback/application/feedback-client";
import { isNotationPreferences, NOTATION_PREFERENCES_KEY } from "@/features/notation/domain/notation-preferences";

const PREFIX = "learning.v1.";
const HISTORY_LIMIT = 30;
const BACKUP_SCHEMA = "piano-trainer-learning-1";
export const PERSONAL_TARGET_ID = "personal-mia-sebastian";
export const PERSONAL_TARGET_TITLE = "Mia & Sebastian’s Theme — Justin Hurwitz — La La Land";
export type LearningHand = "left" | "right" | "both";
export interface LearningRange { readonly startMeasure: number; readonly endMeasure: number; }
export interface LearningCheckpoint {
  /** XML version of an imported score; old checkpoints remain readable. */
  readonly scoreVersion?: string;
  /** Acoustic estimates must remain distinguishable in saved and exported results. */
  readonly inputSource?: "midi" | "microphone" | "mixed";
  readonly songId: string;
  readonly hand: LearningHand;
  readonly measure: number;
  readonly eventIndex: number;
  readonly tempo: number;
  readonly speedPercent: number;
  readonly completedEvents: number;
  readonly totalEvents: number;
  readonly accuracy: number | null;
  readonly errors: number;
  readonly omissions?: number;
  readonly rhythmScore?: number | null;
  readonly durationScore?: number | null;
  readonly mode: "learning" | "rhythm";
  readonly runId: string;
  readonly completed: boolean;
  readonly range?: LearningRange;
  readonly at?: number;
}
export interface ImportedScoreVersion {
  readonly progress?: readonly LearningCheckpoint[];
  readonly xml: string;
  readonly title: string;
  readonly sourceName: string;
  readonly at: number;
}
export interface ImportedScore {
  /** Set on musical corrections so preceding results are not applied to new notes. */
  readonly progressVersion?: string;
  readonly id: string;
  readonly title: string;
  readonly xml: string;
  readonly sourceName: string;
  readonly pendingReview: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly noteCount: number;
  readonly measureCount: number;
  readonly durationSeconds: number;
  readonly provenance?: string;
  readonly versions: readonly ImportedScoreVersion[];
}
export interface ImportedScoreInput {
  readonly id?: string;
  readonly title: string;
  readonly xml: string;
  readonly sourceName: string;
  readonly pendingReview?: boolean;
  readonly provenance?: string;
}
export interface LearningState {
  readonly checkpoints: Readonly<Record<string, Partial<Record<LearningHand, LearningCheckpoint>>>>;
  readonly achievements: Readonly<Record<string, Partial<Record<LearningHand, LearningCheckpoint>>>>;
  readonly last: LearningCheckpoint | null;
  readonly history: readonly LearningCheckpoint[];
  readonly favorites: readonly string[];
  readonly sessionMinutes: number;
}
export const EMPTY_LEARNING_STATE: LearningState = {
  checkpoints: {}, achievements: {}, last: null, history: [], favorites: [], sessionMinutes: 18,
};

function key(kind: string, ...parts: string[]): string {
  return `${PREFIX}${kind}.${parts.map(encodeURIComponent).join(".")}`;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function finiteNonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function isCheckpoint(value: unknown): value is LearningCheckpoint {
  if (!isRecord(value)) return false;
  return (value.scoreVersion === undefined || (typeof value.scoreVersion === "string" && value.scoreVersion.length <= 128)) && typeof value.songId === "string" && typeof value.runId === "string" &&
    ["left", "right", "both"].includes(String(value.hand)) &&
    ["learning", "rhythm"].includes(String(value.mode)) &&
    (value.inputSource === undefined || ["midi","microphone","mixed"].includes(String(value.inputSource))) &&
    [value.measure, value.eventIndex, value.tempo, value.speedPercent, value.completedEvents, value.totalEvents, value.errors].every(finiteNonnegative) &&
    (value.accuracy === null || (finiteNonnegative(value.accuracy) && value.accuracy <= 1)) &&
    typeof value.completed === "boolean" &&
    (value.omissions === undefined || finiteNonnegative(value.omissions)) &&
    [value.rhythmScore, value.durationScore].every(score => score === undefined || score === null || (finiteNonnegative(score) && score <= 1)) &&
    (value.at === undefined || finiteNonnegative(value.at)) &&
    (value.range === undefined || (isRecord(value.range) && finiteNonnegative(value.range.startMeasure) && finiteNonnegative(value.range.endMeasure) && value.range.endMeasure >= value.range.startMeasure));
}
function isImportedScore(value: unknown): value is ImportedScore {
  return isRecord(value) && typeof value.id === "string" && typeof value.xml === "string" &&
    typeof value.title === "string" && typeof value.sourceName === "string" &&
    typeof value.pendingReview === "boolean" && Array.isArray(value.versions) &&
    finiteNonnegative(value.createdAt) && finiteNonnegative(value.updatedAt) &&
    finiteNonnegative(value.noteCount) && finiteNonnegative(value.measureCount) && finiteNonnegative(value.durationSeconds);
}
function record(settingKey: string, value: unknown, now = Date.now()) {
  return { key: settingKey, value, updatedAt: now, schemaVersion: DATABASE_SCHEMA_VERSION };
}
function importedScoreFacts(xml: string, sourceName: string) {
  if (!xml.trim() || xml.length > 10_000_000) throw new Error("La partitura está vacía o supera el tamaño permitido.");
  const score = parseMusicXml(xml, { sourceName });
  if (buildExpectedTimeline(score).length === 0 && !score.measures.some(m=>m.events.some(e=>e.kind==="rest"))) throw new Error("La partitura importada no contiene notas practicables.");
  return {
    title: score.title,
    contentHash: score.source.contentHash,
    noteCount: score.measures.reduce((total, measure) => total + measure.events.filter(event => event.kind === "note").length, 0),
    measureCount: score.measures.length,
    durationSeconds: score.measures.reduce((total, measure) => total + measure.durationBeats, 0) * 60 / (score.tempo?.bpm ?? 80),
  };
}

/** Additive namespace in the existing settings store: no schema change or legacy data rewrite. */
export async function readLearningState(database: PianoTrainerDatabase = getDatabase()): Promise<LearningState> {
  const records = await database.settings.where("key").startsWith(PREFIX).toArray();
  const checkpoints: Record<string, Partial<Record<LearningHand, LearningCheckpoint>>> = Object.create(null);
  const achievements: Record<string, Partial<Record<LearningHand, LearningCheckpoint>>> = Object.create(null);
  const history: LearningCheckpoint[] = [];
  const favorites: string[] = [];
  let sessionMinutes = 18;
  let last: LearningCheckpoint | null = null;
  const versions = new Map(records.filter(item => item.key.startsWith(key("imported")) && isImportedScore(item.value)).map(item => [(item.value as ImportedScore).id, (item.value as ImportedScore).progressVersion]));
  for (const setting of records) {
    if ((setting.key.startsWith(key("checkpoint")) || setting.key.startsWith(key("achievement"))) && isCheckpoint(setting.value) && versions.get(setting.value.songId) && versions.get(setting.value.songId) !== setting.value.scoreVersion) continue;
    if (setting.key.startsWith(key("checkpoint")) && isCheckpoint(setting.value)) {
      const checkpoint = setting.value;
      (checkpoints[checkpoint.songId] ??= {})[checkpoint.hand] = checkpoint;
      if (last === null || (checkpoint.at ?? 0) > (last.at ?? 0)) last = checkpoint;
    } else if (setting.key.startsWith(key("achievement")) && isCheckpoint(setting.value)) {
      const checkpoint = setting.value;
      (achievements[checkpoint.songId] ??= {})[checkpoint.hand] = checkpoint;
    } else if (setting.key.startsWith(key("history")) && isCheckpoint(setting.value)) {
      history.push(setting.value);
    } else if (setting.key.startsWith(key("favorite")) && typeof setting.value === "string") {
      favorites.push(setting.value);
    } else if (setting.key === key("minutes") && finiteNonnegative(setting.value)) {
      sessionMinutes = Math.max(5, Math.min(60, Math.round(setting.value)));
    }
  }
  history.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return { checkpoints, achievements, last, history: history.slice(0, HISTORY_LIMIT), favorites, sessionMinutes };
}

/** Per-song/per-hand records and per-run history prevent unrelated updates from overwriting each other. */
export async function saveCheckpoint(input: LearningCheckpoint, database: PianoTrainerDatabase = getDatabase()): Promise<LearningCheckpoint> {
  if (!isCheckpoint(input)) throw new Error("El progreso de práctica no es válido.");
  const checkpoint: LearningCheckpoint = { ...input, at: input.at ?? Date.now() };
  await database.transaction("rw", database.settings, async () => {
    const checkpointKey = key("checkpoint", input.songId, input.hand);
    const current = await database.settings.get(checkpointKey);
    if (isCheckpoint(current?.value) && (current.value.at ?? 0) > (checkpoint.at ?? 0)) return;
    await database.settings.put(record(checkpointKey, checkpoint, checkpoint.at));
    if (checkpoint.completed && checkpoint.totalEvents > 0 && checkpoint.completedEvents >= checkpoint.totalEvents && !checkpoint.range) {
      await database.settings.put(record(key("achievement", input.songId, input.hand), checkpoint, checkpoint.at));
    }
    if (checkpoint.completedEvents > 0 || checkpoint.errors > 0 || checkpoint.completed) {
      await database.settings.put(record(key("history", input.songId, input.hand, input.runId), checkpoint, checkpoint.at));
      const history = await database.settings.where("key").startsWith(key("history")).toArray();
      history.sort((a, b) => b.updatedAt - a.updatedAt);
      await database.settings.bulkDelete(history.slice(HISTORY_LIMIT).map(item => item.key));
    }
  });
  return checkpoint;
}

export async function toggleLearningFavorite(id: string, database: PianoTrainerDatabase = getDatabase()): Promise<boolean> {
  return database.transaction("rw", database.settings, async () => {
    const favoriteKey = key("favorite", id);
    if (await database.settings.get(favoriteKey)) {
      await database.settings.delete(favoriteKey);
      return false;
    }
    await database.settings.put(record(favoriteKey, id));
    return true;
  });
}
export async function saveSessionMinutes(minutes: number, database: PianoTrainerDatabase = getDatabase()): Promise<void> {
  if (!Number.isFinite(minutes)) throw new Error("Indica una duración de sesión válida.");
  await database.settings.put(record(key("minutes"), Math.max(5, Math.min(60, Math.round(minutes)))));
}

export async function listImportedScores(database: PianoTrainerDatabase = getDatabase()): Promise<ImportedScore[]> {
  const records = await database.settings.where("key").startsWith(key("imported")).toArray();
  return records.map(item => item.value).filter(isImportedScore).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Parses the actual imported notes; a target placeholder never counts as a playable score. */
export async function saveImportedScore(input: ImportedScoreInput, database: PianoTrainerDatabase = getDatabase()): Promise<ImportedScore> {
  const facts = importedScoreFacts(input.xml, input.sourceName);
  const id = input.id ?? `imported-${facts.contentHash}`;
  if (id.startsWith("learning-")) throw new Error("Guarda tu edición con una identidad personal; el repertorio incluido se conserva.");
  const now = Date.now();
  return database.transaction("rw", database.settings, async () => {
    const existing = await database.settings.get(key("imported", id));
    const current = isImportedScore(existing?.value) ? existing.value : null;
    const changed = current !== null && current.xml !== input.xml;
    const currentVersion = changed ? current.progressVersion ?? importedScoreFacts(current.xml, current.sourceName).contentHash : undefined;
    const preceding = changed ? (await database.settings.bulkGet(["left", "right", "both"].flatMap(hand => [key("checkpoint", id, hand), key("achievement", id, hand)])))
      .map(item => item?.value)
      .filter(isCheckpoint)
      .filter(item => item.songId === id && (item.scoreVersion === currentVersion ||
        (current.progressVersion === undefined && item.scoreVersion === undefined))) : [];
    const versions = changed ? [...current.versions, { xml: current.xml, title: current.title, sourceName: current.sourceName, at: current.updatedAt, progress: preceding }] : current?.versions ?? [];
    const saved: ImportedScore = {
      id,
      ...(changed ? {progressVersion:facts.contentHash} : current?.progressVersion ? {progressVersion:current.progressVersion} : {}),
      title: id === PERSONAL_TARGET_ID ? PERSONAL_TARGET_TITLE : input.title.trim() || facts.title,
      xml: input.xml,
      sourceName: input.sourceName,
      pendingReview: input.pendingReview ?? (changed ? true : current?.pendingReview ?? true),
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
      noteCount: facts.noteCount,
      measureCount: facts.measureCount,
      durationSeconds: facts.durationSeconds,
      ...(input.provenance !== undefined ? { provenance: input.provenance } : current?.provenance !== undefined ? { provenance: current.provenance } : {}),
      versions,
    };
    await database.settings.put(record(key("imported", id), saved, now));
    return saved;
  });
}

function validBackupText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 1000;
}
function validateBackupRecord(value: unknown): StoredSetting {
  if (!isRecord(value) || !validBackupText(value.key) || !finiteNonnegative(value.updatedAt)) throw new Error("La copia contiene un registro inválido.");
  const settingKey = value.key;
  const payload = value.value;
  if (settingKey === CHAT_INBOX_KEY && isChatInbox(payload)) return record(settingKey,payload,value.updatedAt);
  if (settingKey === PRACTICE_PREFERENCES_KEY && isPracticePreferences(payload)) return record(settingKey,normalizePracticePreferences(payload),value.updatedAt);
  if (settingKey === NOTE_COLOR_KEY && isNoteColorPreferences(payload)) return record(settingKey,normalizeNoteColorPreferences(payload),value.updatedAt);
  if (settingKey.startsWith(HISTORY_STORAGE_PREFIX)) {
    if (!isStoredAttempt(payload) || settingKey !== historySettingKey(payload.summary.id)) throw new Error("La copia contiene un intento de práctica inválido.");
    return record(settingKey,payload,value.updatedAt);
  }
  if (settingKey.startsWith(FEEDBACK_STORAGE_PREFIX)) return validateFeedbackSetting(value);
  if (settingKey === NOTATION_PREFERENCES_KEY && isNotationPreferences(payload)) return record(settingKey, payload, value.updatedAt);
  if (settingKey.startsWith(key("imported"))) {
    if (!isImportedScore(payload) || !validBackupText(payload.id) || payload.id.startsWith("learning-") ||
      !validBackupText(payload.title) || !validBackupText(payload.sourceName) ||
      settingKey !== key("imported", payload.id) || payload.versions.length > 1000 ||
      (payload.progressVersion !== undefined && (typeof payload.progressVersion !== "string" || payload.progressVersion !== importedScoreFacts(payload.xml, payload.sourceName).contentHash)) ||
      (payload.provenance !== undefined && (typeof payload.provenance !== "string" || payload.provenance.length > 10000))) {
      throw new Error("La copia contiene una partitura inválida.");
    }
    const facts = importedScoreFacts(payload.xml, payload.sourceName);
    for (const version of payload.versions) {
      if (!isRecord(version) || !validBackupText(version.title) || !validBackupText(version.sourceName) || typeof version.xml !== "string" || !finiteNonnegative(version.at)) throw new Error("La copia contiene una revisión inválida.");
      importedScoreFacts(version.xml, version.sourceName);
      if (version.progress !== undefined && (!Array.isArray(version.progress) || version.progress.length > 6 || !version.progress.every(item => isCheckpoint(item) && item.songId === payload.id))) throw new Error("La copia contiene un progreso de revisión inválido.");
    }
    return record(settingKey, { ...payload, title: payload.id === PERSONAL_TARGET_ID ? PERSONAL_TARGET_TITLE : payload.title, noteCount: facts.noteCount, measureCount: facts.measureCount, durationSeconds: facts.durationSeconds }, value.updatedAt);
  }
  for (const kind of ["checkpoint", "history", "achievement"]) {
    if (!settingKey.startsWith(key(kind))) continue;
    if (!isCheckpoint(payload) || !validBackupText(payload.songId) || !validBackupText(payload.runId) ||
      ![payload.measure, payload.eventIndex, payload.completedEvents, payload.totalEvents, payload.errors].every(Number.isInteger) ||
      payload.completedEvents > payload.totalEvents || payload.tempo <= 0 || payload.speedPercent <= 0 ||
      (payload.range !== undefined && ![payload.range.startMeasure, payload.range.endMeasure].every(Number.isInteger)) ||
      settingKey !== (kind === "history" ? key(kind, payload.songId, payload.hand, payload.runId) : key(kind, payload.songId, payload.hand)) ||
      (kind === "achievement" && (!payload.completed || payload.completedEvents < payload.totalEvents || payload.totalEvents === 0 || payload.range))) {
      throw new Error("La copia contiene un progreso inválido.");
    }
    return record(settingKey, payload, value.updatedAt);
  }
  if (settingKey.startsWith(key("favorite")) && validBackupText(payload) && settingKey === key("favorite", payload)) return record(settingKey, payload, value.updatedAt);
  if (settingKey === key("minutes") && finiteNonnegative(payload) && Number.isInteger(payload) && payload >= 5 && payload <= 60) return record(settingKey, payload, value.updatedAt);
  throw new Error("La copia contiene ajustes ajenos a las partituras y al progreso.");
}

/** This backup intentionally excludes MIDI settings, credentials and the separate audio library. */
export async function exportLearningBackup(database: PianoTrainerDatabase = getDatabase()): Promise<Blob> {
  const groups = await Promise.all([
    database.settings.where("key").startsWith(PREFIX).toArray(),
    database.settings.where("key").startsWith(HISTORY_STORAGE_PREFIX).toArray(),
    database.settings.where("key").startsWith(FEEDBACK_STORAGE_PREFIX).toArray(),
    database.settings.get(CHAT_INBOX_KEY).then(value=>value?[value]:[]),
    database.settings.get(PRACTICE_PREFERENCES_KEY).then(value=>value?[value]:[]),
    database.settings.get(NOTE_COLOR_KEY).then(value=>value?[value]:[]),
  ]);
  const records = groups.flat().map(validateBackupRecord);
  return new Blob([JSON.stringify({ schema: BACKUP_SCHEMA, exportedAt: Date.now(), records })], { type: "application/json" });
}

export interface LearningRestoreResult { readonly added: number; readonly preserved: number; }
/** Validate everything before the transaction; existing personal records always win. */
export async function restoreLearningBackup(file: Pick<File, "size" | "text">, database: PianoTrainerDatabase = getDatabase()): Promise<LearningRestoreResult> {
  if (file.size > 60 * 1024 * 1024) throw new Error("La copia supera 60 MB.");
  let backup: unknown;
  try { backup = JSON.parse(await file.text()); }
  catch { throw new Error("No se pudo leer la copia JSON de partituras y progreso."); }
  if (!isRecord(backup) || backup.schema !== BACKUP_SCHEMA || !Array.isArray(backup.records) || backup.records.length > 100000) throw new Error("Formato de copia de partituras y progreso no compatible.");
  const records = backup.records.map(validateBackupRecord);
  if (new Set(records.map(item => item.key)).size !== records.length) throw new Error("La copia contiene registros duplicados.");
  const result = await database.transaction("rw", database.settings, async () => {
    let added = 0;
    const oldInbox=await database.settings.get(CHAT_INBOX_KEY);
    const messages=new Map((isChatInbox(oldInbox?.value)?oldInbox.value:[]).map(message=>[message.id,message]));
    for(const setting of records){
      const imported:ChatMessage[]=setting.key===CHAT_INBOX_KEY&&isChatInbox(setting.value)?[...setting.value]:setting.key.startsWith(HISTORY_STORAGE_PREFIX)&&isStoredAttempt(setting.value)?[{id:`local:${setting.value.summary.id}`,attemptId:setting.value.summary.id,kind:"local",createdAt:setting.value.summary.endedAt??setting.updatedAt,read:true}]:[];
      if(setting.key.startsWith(FEEDBACK_STORAGE_PREFIX)){const saved=validateFeedbackSetting(setting).value as import("@/features/feedback/application/feedback-client").SavedFeedback;imported.push({id:`ai:${saved.result.requestId}`,attemptId:saved.snapshot.attempts[0]!.id,kind:"ai",createdAt:saved.result.createdAt,read:true});}
      for(const message of imported)if(!messages.has(message.id))messages.set(message.id,{...message,read:true});
    }
    for (const setting of records) {
      if(setting.key===CHAT_INBOX_KEY)continue;
      if (await database.settings.get(setting.key)) continue;
      await database.settings.add(setting);
      added++;
    }
    if(messages.size)await database.settings.put(record(CHAT_INBOX_KEY,[...messages.values()]));
    return { added, preserved: records.length - added };
  });
  await chatInbox.load(true);
  // Imported preferences refresh the current view, but never start a session.
  if (records.some(item => item.key === NOTATION_PREFERENCES_KEY) && typeof window !== "undefined") {
    const { notationPreferencesStore } = await import("@/features/notation/application/notation-preferences");
    await notationPreferencesStore.load(true);
  }
  if (typeof window !== "undefined") {
    if (records.some(item => item.key === NOTE_COLOR_KEY)) {
      const { noteColorPreferencesStore } = await import("@/features/note-colors/application/note-color-preferences");
      await noteColorPreferencesStore.load(true);
    }
    if (records.some(item => item.key.startsWith(HISTORY_STORAGE_PREFIX))) window.dispatchEvent(new Event(HISTORY_CHANGED_EVENT));
    if (records.some(item => item.key.startsWith(FEEDBACK_STORAGE_PREFIX))) {
      const { feedbackClient } = await import("@/features/feedback/application/feedback-client");
      await feedbackClient.load(true);
    }
  }
  return result;
}
