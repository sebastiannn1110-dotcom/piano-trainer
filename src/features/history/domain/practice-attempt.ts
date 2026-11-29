import type { PerformanceEvent } from "@/features/practice/domain/evaluation";

export const ATTEMPT_SCHEMA_VERSION = 1;
export const HISTORY_ATTEMPT_LIMIT = 100;
export const HISTORY_DETAIL_LIMIT = 200;
export const ANALYSIS_ATTEMPT_LIMIT = 3;
export const ANALYSIS_EVIDENCE_LIMIT = 48;
export type AttemptStatus = "active" | "paused" | "completed" | "partial" | "interrupted";
export type AttemptEvidenceKind = "completed" | "incorrect" | "extra" | "incomplete-chord" | "missed" | "timing" | "duration" | "uncertain" | "silence";
export interface AttemptEvidence {
  readonly id: string;
  readonly attemptId: string;
  readonly kind: AttemptEvidenceKind;
  readonly count: number;
  /** Zero-based domain measure index; UI displays index + 1 or the score's label. */
  readonly measure: number | null;
  readonly expectedEventId: string | null;
  readonly noteIds: readonly string[];
  readonly midiNumbers: readonly number[];
  readonly label: string;
}
export interface AttemptMetrics {
  readonly rhythmSamples?:number;
  readonly durationSamples?:number;
  readonly attacks: number;
  readonly correctAttacks: number;
  readonly errorAttacks: number;
  readonly extraNotes: number;
  readonly expectedEvents: number;
  readonly completedEvents: number;
  readonly missedNotes: number | null;
  readonly incompleteChords: number;
  readonly accuracy: number | null;
  readonly rhythmScore: number | null;
  readonly durationScore: number | null;
  readonly early: number | null;
  readonly onTime: number | null;
  readonly late: number | null;
}
/** Matches the evaluator: rhythm omissions join the denominator; Espera has none. */
export function attemptAccuracy(metrics: Pick<AttemptMetrics,"attacks"|"correctAttacks"|"missedNotes">): number|null {
  const denominator=metrics.attacks+(metrics.missedNotes??0);
  return denominator>0 ? metrics.correctAttacks/denominator : null;
}
export interface AttemptSummary {
  readonly silences?: {readonly policy:string;readonly evaluated:number;readonly satisfied:number;readonly violated:number;readonly notEvaluated:number};
  readonly schemaVersion: 1;
  readonly id: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly revision: number;
  readonly scoreId: string;
  readonly scoreVersion: string;
  readonly title: string;
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly endedAt: number | null;
  readonly status: AttemptStatus;
  readonly hand: "left" | "right" | "both";
  readonly mode: "learning" | "rhythm";
  readonly inputSource: "midi" | "microphone" | "mixed";
  /** Absent in older backups; unknown policies must not be compared. */
  readonly evaluationPolicy?: string;
  /** Configured quarter-note BPM, not an estimate of performed tempo. */
  readonly tempoBpm: number;
  readonly speedPercent: number;
  readonly range: { readonly startMeasure: number; readonly endMeasure: number } | null;
  readonly activeMs: number;
  readonly pausedMs: number;
  readonly pauseCount: number;
  readonly metrics: AttemptMetrics;
  readonly capabilities: { readonly notes: true; readonly rhythm: boolean; readonly keyDuration: boolean; readonly dynamics: false; readonly pedal: false; readonly acousticEstimate: boolean };
  readonly evidence: readonly AttemptEvidence[];
  readonly detailTruncated: boolean;
  readonly detailEventCount: number;
  readonly totalRecordedEvents: number;
  readonly limitations: readonly string[];
  readonly uncertainObservations: number;
  readonly acousticConfidence: { readonly samples: number; readonly minimum: number | null; readonly mean: number | null };
  readonly pending: { readonly chord: boolean; readonly durations: number; readonly acousticDelivery: boolean };
}
/** Local detail is never sent to OpenAI. Its bounded retention does not truncate metrics. */
export interface StoredAttempt { readonly summary: AttemptSummary; readonly events: readonly PerformanceEvent[]; }
export interface AnalysisContext {readonly question:string;readonly totalAttempts:number;readonly activeMs:number;readonly activeDays:number;readonly scoreId?:string;readonly periodStart?:number;readonly periodEnd?:number;readonly coverage?:string;}
export function isAnalysisContext(value:unknown):value is AnalysisContext {if(typeof value!=="object"||value===null)return false;const v=value as Record<string,unknown>;return Object.keys(v).every(k=>["question","totalAttempts","activeMs","activeDays","scoreId","periodStart","periodEnd","coverage"].includes(k))&&typeof v.question==="string"&&v.question.length<=600&&[v.totalAttempts,v.activeMs,v.activeDays].every(n=>typeof n==="number"&&Number.isFinite(n)&&n>=0)&&Number.isInteger(v.totalAttempts)&&Number.isInteger(v.activeDays)&&(v.scoreId===undefined||typeof v.scoreId==="string"&&v.scoreId.length<=300)&&(v.coverage===undefined||typeof v.coverage==="string"&&v.coverage.length<=300)&&[v.periodStart,v.periodEnd].every(n=>n===undefined||typeof n==="number"&&Number.isFinite(n)&&n>=0);}
export interface AnalysisSnapshot {
  readonly context?:AnalysisContext;
  readonly schemaVersion: 1;
  readonly id: string;
  readonly createdAt: number;
  readonly noteNaming: "solfege" | "letters";
  readonly showOctave: boolean;
  readonly attempts: readonly AttemptSummary[];
  readonly comparable: boolean;
  readonly fingerprint: string;
}

export function comparableAttempts(attempts: readonly AttemptSummary[]): boolean {
  if (attempts.length < 2) return false;
  const first = attempts[0]!;
  return !!first.evaluationPolicy && first.inputSource !== "mixed" && attempts.every(item => item.evaluationPolicy === first.evaluationPolicy && item.status === "completed" && item.metrics.expectedEvents === first.metrics.expectedEvents && (item.mode === "rhythm" ? item.metrics.rhythmScore !== null : item.metrics.completedEvents === item.metrics.expectedEvents) && item.scoreId === first.scoreId && item.scoreVersion === first.scoreVersion && item.hand === first.hand && item.mode === first.mode && item.inputSource === first.inputSource && item.tempoBpm === first.tempoBpm && item.speedPercent === first.speedPercent && JSON.stringify(item.range) === JSON.stringify(first.range));
}
/** Deterministic identity only, not a security signature. Server performs its own validation/hash. */
export function analysisFingerprint(attempts: readonly AttemptSummary[], names: AnalysisSnapshot["noteNaming"], octave: boolean,context?:AnalysisContext): string {
  const input = JSON.stringify({version:1,attempts,names,octave,...(context?{context}:{})});
  let first = 2166136261, second = 5381;
  for (let index = 0; index < input.length; index++) {
    first = Math.imul(first ^ input.charCodeAt(index),16777619);
    second = Math.imul(second,33) ^ input.charCodeAt(index);
  }
  return `summary-v1-${(first>>>0).toString(16)}-${(second>>>0).toString(16)}`;
}
export function immutableCopy<T>(input: T): T {
  const value = JSON.parse(JSON.stringify(input)) as T;
  const freeze = (item: unknown): void => {
    if (typeof item !== "object" || item === null || Object.isFrozen(item)) return;
    for (const child of Object.values(item)) freeze(child);
    Object.freeze(item);
  };
  freeze(value);
  return value;
}
const object = (value: unknown): value is Record<string,unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max = 300): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const integer = (value: unknown): value is number => number(value) && Number.isSafeInteger(value);
const ratio = (value: unknown): boolean => value === null || (number(value) && value <= 1);
const nullableNumber = (value: unknown): boolean => value === null || number(value);
const choices = (value: unknown, options: readonly string[]) => typeof value === "string" && options.includes(value);
const SUMMARY_KEYS = new Set(["silences","schemaVersion","id","sessionId","runId","revision","scoreId","scoreVersion","title","startedAt","updatedAt","endedAt","status","hand","mode","inputSource","evaluationPolicy","tempoBpm","speedPercent","range","activeMs","pausedMs","pauseCount","metrics","capabilities","evidence","detailTruncated","detailEventCount","totalRecordedEvents","limitations","uncertainObservations","acousticConfidence","pending"]);
const EVENT_KEYS = new Set(["id","runId","sequence","generation","scoreId","expectedEventId","expectedNoteIds","midiNumber","channel","velocity","inputSource","acousticAttackId","confidence","capturedAtMs","deliveredAtMs","classification","completesEvent","midiTimestamp","observedAt","evaluatedAt","latencyMs","practiceMode","rhythmEvaluationId","scoreNoteId","pitchResult","expectedOnsetMs","actualAttackMs","timingOffsetMs","timingResult","expectedDurationMs","physicalKeyDurationMs","effectiveSoundingDurationMs","durationResult"]);
export function isAttemptSummary(value: unknown): value is AttemptSummary {
  if (!object(value) || value.schemaVersion !== 1 || ![value.id,value.sessionId,value.runId,value.scoreId,value.scoreVersion].every(item=>text(item)) || !text(value.title,500)) return false;
  if(value.silences!==undefined){const s=value.silences;if(!object(s)||!text(s.policy,80)||Object.keys(s).some(k=>!["policy","evaluated","satisfied","violated","notEvaluated"].includes(k))||![s.evaluated,s.satisfied,s.violated,s.notEvaluated].every(integer)||Number(s.satisfied)+Number(s.violated)!==s.evaluated)return false;}
  if (![value.startedAt,value.updatedAt,value.activeMs,value.pausedMs,value.tempoBpm,value.speedPercent].every(number) || !nullableNumber(value.endedAt) || !integer(value.revision) || !integer(value.pauseCount)) return false;
  if (!choices(value.status,["active","paused","completed","partial","interrupted"]) || !choices(value.hand,["left","right","both"]) || !choices(value.mode,["learning","rhythm"]) || !choices(value.inputSource,["midi","microphone","mixed"])) return false;
  if (value.range !== null && (!object(value.range) || !integer(value.range.startMeasure) || !integer(value.range.endMeasure) || value.range.endMeasure < value.range.startMeasure)) return false;
  if (!Object.keys(value).every(key=>SUMMARY_KEYS.has(key)) || Number(value.tempoBpm)<=0 || Number(value.speedPercent)<=0 || Number(value.startedAt)>8.64e15 || Number(value.updatedAt)>8.64e15) return false;
  if (value.evaluationPolicy !== undefined && !text(value.evaluationPolicy,80)) return false;
  const metrics = value.metrics;
  if (!object(metrics) || ![metrics.attacks,metrics.correctAttacks,metrics.errorAttacks,metrics.extraNotes,metrics.expectedEvents,metrics.completedEvents,metrics.incompleteChords].every(integer) || ![metrics.missedNotes,metrics.early,metrics.onTime,metrics.late].every(nullableNumber) || ![metrics.accuracy,metrics.rhythmScore,metrics.durationScore].every(ratio)) return false;
  if (Number(metrics.correctAttacks) + Number(metrics.errorAttacks) !== metrics.attacks || Number(metrics.extraNotes) > Number(metrics.errorAttacks) || Number(metrics.completedEvents) > Number(metrics.expectedEvents)) return false;
  if (metrics.accuracy !== attemptAccuracy({attacks:Number(metrics.attacks),correctAttacks:Number(metrics.correctAttacks),missedNotes:metrics.missedNotes===null?null:Number(metrics.missedNotes)})) return false;
  if([metrics.rhythmSamples,metrics.durationSamples].some(n=>n!==undefined&&!integer(n)))return false;
  const capabilities = value.capabilities;
  if (!object(capabilities) || capabilities.notes !== true || capabilities.dynamics !== false || capabilities.pedal !== false || ![capabilities.rhythm,capabilities.keyDuration,capabilities.acousticEstimate].every(item=>typeof item === "boolean")) return false;
  if (capabilities.acousticEstimate !== (value.inputSource!=="midi")) return false;
  if (value.mode==="learning" && (capabilities.rhythm || capabilities.keyDuration || [metrics.missedNotes,metrics.rhythmScore,metrics.durationScore,metrics.early,metrics.onTime,metrics.late].some(item=>item!==null))) return false;
  if (!Array.isArray(value.evidence) || value.evidence.length > 1000 || !value.evidence.every(item=>object(item) && text(item.id) && item.attemptId===value.id && choices(item.kind,["completed","incorrect","extra","incomplete-chord","missed","timing","duration","uncertain","silence"]) && integer(item.count) && nullableNumber(item.measure) && (item.expectedEventId===null || text(item.expectedEventId)) && Array.isArray(item.noteIds) && item.noteIds.length <= 88 && item.noteIds.every(id=>text(id)) && Array.isArray(item.midiNumbers) && item.midiNumbers.length <= 88 && item.midiNumbers.every(midi=>integer(midi) && midi>=0 && midi<=127) && text(item.label,500))) return false;
  if (new Set(value.evidence.map(item=>(item as AttemptEvidence).id)).size !== value.evidence.length) return false;
  if (typeof value.detailTruncated !== "boolean" || !integer(value.detailEventCount) || value.detailEventCount>HISTORY_DETAIL_LIMIT || !integer(value.totalRecordedEvents) || value.detailEventCount>value.totalRecordedEvents) return false;
  if (!Array.isArray(value.limitations) || value.limitations.length > 20 || !value.limitations.every(item=>text(item,500)) || !integer(value.uncertainObservations)) return false;
  if (!object(value.acousticConfidence) || !integer(value.acousticConfidence.samples) || !ratio(value.acousticConfidence.minimum) || !ratio(value.acousticConfidence.mean)) return false;
  if (!object(value.pending) || typeof value.pending.chord !== "boolean" || typeof value.pending.acousticDelivery !== "boolean" || !integer(value.pending.durations)) return false;
  return true;
}
export function isStoredAttempt(value: unknown): value is StoredAttempt {
  if (!object(value) || Object.keys(value).some(key=>key!=="summary"&&key!=="events") || !isAttemptSummary(value.summary) || !Array.isArray(value.events) || value.events.length !== value.summary.detailEventCount || value.events.length > HISTORY_DETAIL_LIMIT) return false;
  const summary=value.summary;
  return new Set(value.events.map(event=>object(event)?event.id:null)).size===value.events.length && value.events.every(event=>object(event) && Object.keys(event).every(key=>EVENT_KEYS.has(key)) && event.runId===summary.runId && event.practiceMode===summary.mode && event.pitchResult===event.classification && text(event.id) && text(event.runId) && text(event.expectedEventId) && text(event.scoreId) && integer(event.sequence) && integer(event.generation) && integer(event.midiNumber) && event.midiNumber<=127 && choices(event.classification,["correct","incorrect","extra"]) && typeof event.completesEvent === "boolean" && choices(event.practiceMode,["learning","rhythm"]) && number(event.evaluatedAt) && Array.isArray(event.expectedNoteIds) && event.expectedNoteIds.length<=88 && event.expectedNoteIds.every(id=>text(id)) && [event.velocity,event.channel,event.midiTimestamp,event.observedAt,event.latencyMs,event.expectedOnsetMs,event.actualAttackMs,event.expectedDurationMs,event.physicalKeyDurationMs,event.effectiveSoundingDurationMs].every(nullableNumber) && (event.timingOffsetMs===null || typeof event.timingOffsetMs==="number" && Number.isFinite(event.timingOffsetMs)) && choices(event.timingResult,["early","onTime","late","not-evaluated"]) && choices(event.durationResult,["short","ok","long","pending","not-evaluated"]));
}
