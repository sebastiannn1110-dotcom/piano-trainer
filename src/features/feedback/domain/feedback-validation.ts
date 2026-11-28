import { comparableAttempts, type AnalysisSnapshot, type AttemptEvidence } from "@/features/history/domain/practice-attempt";
import type { FeedbackReport, FeedbackResult, FeedbackStatement } from "./feedback-contract";

const object=(value:unknown):value is Record<string,unknown>=>typeof value==="object" && value!==null && !Array.isArray(value);
const keys=(value:Record<string,unknown>,allowed:readonly string[])=>Object.keys(value).length===allowed.length && Object.keys(value).every(key=>allowed.includes(key));
const text=(value:unknown,max=500):value is string=>typeof value==="string" && value.trim().length>0 && value.length<=max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]|https?:|www\.|\]\(/iu.test(value);
/** Prose cannot supply statistics, note octaves or unmeasured physical technique.
 * Numerical labels and measurements are rendered from the local evidence only. */
const narrative=(value:unknown):value is string=>text(value) && !/[\p{N}%]|soltaste|sostuviste|mantuviste la tecla|duraci[oó]n f[ií]sica|\b(?:dedos?|postura|tensi[oó]n|muñecas?|velocity|pedal|din[aá]mica|liberaci[oó]n)\b/iu.test(value);
export const GENERAL_FEEDBACK_LIMITATION="Las cifras y referencias proceden del resumen local. La interpretación y las sugerencias de IA pueden equivocarse.";
export const WAIT_FEEDBACK_LIMITATION="En Espera se evaluaron notas; no se midieron ritmo ni duración física de las teclas.";
export const ACOUSTIC_FEEDBACK_LIMITATION="El micrófono es experimental: una omisión o altura incorrecta puede proceder del detector, no necesariamente de tu interpretación. No mide pedal, velocity ni liberaciones físicas.";
export const MIDI_DURATION_FEEDBACK_LIMITATION="La duración sonora MIDI incluye sustain; no permite deducir cuándo soltaste físicamente una tecla.";
export const DETAIL_FEEDBACK_LIMITATION="Este análisis utiliza un resumen limitado de evidencias; los contadores locales completos se conservan.";
export function feedbackLimitations(snapshot:AnalysisSnapshot):string[]{
  return [...new Set([
    GENERAL_FEEDBACK_LIMITATION,
    ...(snapshot.attempts.some(attempt=>!attempt.capabilities.rhythm)?[WAIT_FEEDBACK_LIMITATION]:[]),
    ...(snapshot.attempts.some(attempt=>attempt.capabilities.acousticEstimate)?[ACOUSTIC_FEEDBACK_LIMITATION]:[]),
    ...(snapshot.attempts.some(attempt=>attempt.capabilities.keyDuration)?[MIDI_DURATION_FEEDBACK_LIMITATION]:[]),
    ...(snapshot.attempts.some(attempt=>attempt.detailTruncated)?[DETAIL_FEEDBACK_LIMITATION]:[]),
    ...snapshot.attempts.flatMap(attempt=>attempt.limitations),
  ])].slice(0,30);
}
export function parseFeedbackReport(value:unknown,snapshot:AnalysisSnapshot):FeedbackReport|null {
  if(!object(value)||!keys(value,["summary","strengths","priorities","exercise","comparison","limitations","practiceEvidenceIds"]))return null;
  const evidence=new Map<string,AttemptEvidence>();
  for(const attempt of snapshot.attempts)for(const item of attempt.evidence)evidence.set(item.id,item);
  const refs=(input:unknown,max=6):input is string[]=>Array.isArray(input)&&input.length<=max&&new Set(input).size===input.length&&input.every(id=>typeof id==="string"&&evidence.has(id));
  const statement=(input:unknown):input is FeedbackStatement=>{
    if(!object(input)||!keys(input,["type","text","dimension","evidenceIds"])||!narrative(input.text)||!["observation","suggestion"].includes(String(input.type))||!["notes","rhythm","keyDuration","general"].includes(String(input.dimension))||!refs(input.evidenceIds))return false;
    const linked=input.evidenceIds.map(id=>evidence.get(id)!);
    if(input.type==="observation"&&linked.length===0)return false;
    const attempts=snapshot.attempts.filter(attempt=>linked.some(item=>item.attemptId===attempt.id));
    if(input.dimension==="rhythm"&&(attempts.length===0||attempts.some(item=>!item.capabilities.rhythm)))return false;
    if(input.dimension==="keyDuration"&&(attempts.length===0||attempts.some(item=>!item.capabilities.keyDuration)))return false;
    if(input.type==="observation"){
      if(/\b(?:ritmo|adelantad[oa]|atrasad[oa]|tarde|temporal)\b/iu.test(input.text)&&input.dimension!=="rhythm")return false;
      if(/\b(?:duraci[oó]n|soltaste|sostuviste|mantuviste la tecla)\b/iu.test(input.text)&&input.dimension!=="keyDuration")return false;
      if(input.dimension==="rhythm"&&!linked.every(item=>item.kind==="timing"||item.kind==="missed"))return false;
      if(input.dimension==="keyDuration"&&!linked.every(item=>item.kind==="duration"))return false;
    }
    return true;
  };
  if(!statement(value.summary)||!Array.isArray(value.strengths)||value.strengths.length>3||!value.strengths.every(item=>statement(item)&&item.type==="observation"&&item.evidenceIds.every(id=>evidence.get(id)?.kind==="completed")))return null;
  if(!Array.isArray(value.priorities)||value.priorities.length>3||!value.priorities.every(statement))return null;
  if(!object(value.exercise)||!keys(value.exercise,["text","minutes","evidenceIds"])||!narrative(value.exercise.text)||!Number.isInteger(value.exercise.minutes)||Number(value.exercise.minutes)<2||Number(value.exercise.minutes)>10||!refs(value.exercise.evidenceIds))return null;
  if(value.comparison!==null){
    if(!snapshot.comparable||!comparableAttempts(snapshot.attempts)||!statement(value.comparison))return null;
    const attempts=new Set(value.comparison.evidenceIds.map(id=>evidence.get(id)?.attemptId));
    if(attempts.size<2)return null;
    const sorted=[...snapshot.attempts].sort((a,b)=>a.startedAt-b.startedAt);
    const first=sorted[0]!.metrics.accuracy,last=sorted.at(-1)!.metrics.accuracy;
    if(value.comparison.type==="observation"&&first!==null&&last!==null){
      if(/\b(?:mejoraste|mejor[oó]|progresaste|aument[oó] la precisi[oó]n)\b/iu.test(value.comparison.text)&&last<=first)return null;
      if(/\b(?:empeoraste|empeor[oó]|disminuy[oó] la precisi[oó]n)\b/iu.test(value.comparison.text)&&last>=first)return null;
    }
  }
  const allowedLimitations=feedbackLimitations(snapshot);
  if(!Array.isArray(value.limitations)||value.limitations.length>30||!value.limitations.every(item=>typeof item==="string"&&allowedLimitations.includes(item)))return null;
  if(!refs(value.practiceEvidenceIds,3)||!value.practiceEvidenceIds.every(id=>evidence.get(id)?.measure!==null))return null;
  return {...value,limitations:allowedLimitations} as unknown as FeedbackReport;
}
export function parseFeedbackResult(value:unknown,snapshot:AnalysisSnapshot):FeedbackResult|null {
  if(!object(value)||!keys(value,["schemaVersion","requestId","snapshotId","fingerprint","model","createdAt","attempts","report"])||value.schemaVersion!==1||!text(value.requestId,100)||value.snapshotId!==snapshot.id||!text(value.fingerprint,100)||!text(value.model,100)||typeof value.createdAt!=="number"||!Number.isFinite(value.createdAt)||value.createdAt<0)return null;
  if(!Array.isArray(value.attempts)||value.attempts.length!==snapshot.attempts.length||!value.attempts.every((item,index)=>object(item)&&keys(item,["id","revision","scoreVersion"])&&item.id===snapshot.attempts[index]!.id&&item.revision===snapshot.attempts[index]!.revision&&item.scoreVersion===snapshot.attempts[index]!.scoreVersion))return null;
  const report=parseFeedbackReport(value.report,snapshot);return report?{...value,report} as unknown as FeedbackResult:null;
}
