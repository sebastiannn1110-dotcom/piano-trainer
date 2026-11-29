import { analysisFingerprint, isAnalysisContext, attemptAccuracy, comparableAttempts, isAttemptSummary, type AnalysisSnapshot } from "@/features/history/domain/practice-attempt";
import type { FeedbackRequest } from "../domain/feedback-contract";
import { FeedbackError, invalidRequest } from "./feedback-errors";
const object=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const keys=(v:object,allowed:readonly string[])=>Object.keys(v).every(key=>allowed.includes(key));
const id=(v:unknown)=>typeof v==="string"&&v.length>=1&&v.length<=300&&!/[\u0000-\u001f]/u.test(v);
const SUMMARY_KEYS=["silences","schemaVersion","id","sessionId","runId","revision","scoreId","scoreVersion","title","startedAt","updatedAt","endedAt","status","hand","mode","inputSource","tempoBpm","speedPercent","range","activeMs","pausedMs","pauseCount","metrics","capabilities","evidence","detailTruncated","detailEventCount","totalRecordedEvents","limitations","uncertainObservations","acousticConfidence","pending","evaluationPolicy"];
export function parseFeedbackRequest(value:unknown):FeedbackRequest {
  if(!object(value)||!keys(value,["requestId","snapshot","regenerate"])||typeof value.requestId!=="string"||!/^[-\w]{8,100}$/.test(value.requestId)||(value.regenerate!==undefined&&typeof value.regenerate!=="boolean")||!object(value.snapshot))throw invalidRequest();
  const s=value.snapshot;
  if(!keys(s,["schemaVersion","id","createdAt","noteNaming","showOctave","attempts","comparable","fingerprint","context"])||s.schemaVersion!==1||!id(s.id)||typeof s.createdAt!=="number"||!Number.isFinite(s.createdAt)||s.createdAt<0||!["solfege","letters"].includes(String(s.noteNaming))||typeof s.showOctave!=="boolean"||typeof s.comparable!=="boolean"||!id(s.fingerprint)||!Array.isArray(s.attempts)||s.attempts.length<1||s.attempts.length>3)throw invalidRequest();
  const seen=new Set<string>();
  for(const a of s.attempts){
    if(!isAttemptSummary(a)||!keys(a,SUMMARY_KEYS)||a.evidence.length>48||seen.has(a.id))throw invalidRequest();seen.add(a.id);
    if(!keys(a.metrics,["rhythmSamples","durationSamples","attacks","correctAttacks","errorAttacks","extraNotes","expectedEvents","completedEvents","missedNotes","incompleteChords","accuracy","rhythmScore","durationScore","early","onTime","late"])||!keys(a.capabilities,["notes","rhythm","keyDuration","dynamics","pedal","acousticEstimate"])||!keys(a.pending,["chord","durations","acousticDelivery"])||!keys(a.acousticConfidence,["samples","minimum","mean"]))throw invalidRequest();
    if(a.range!==null&&!keys(a.range,["startMeasure","endMeasure"]))throw invalidRequest();
    if(a.evaluationPolicy!==undefined&&(typeof a.evaluationPolicy!=="string"||a.evaluationPolicy.length<1||a.evaluationPolicy.length>80))throw invalidRequest();
    if(a.tempoBpm<=0||a.tempoBpm>1000||a.speedPercent<1||a.speedPercent>400||a.updatedAt<a.startedAt||a.activeMs>604800000||a.pausedMs>604800000||a.metrics.attacks>1_000_000||a.metrics.expectedEvents>100_000)throw invalidRequest();
    const accuracy=attemptAccuracy(a.metrics);
    if((accuracy===null)!==(a.metrics.accuracy===null)||(accuracy!==null&&Math.abs(accuracy-a.metrics.accuracy!)>1e-6))throw invalidRequest();
    if(a.mode==="learning"&&(a.capabilities.rhythm||a.capabilities.keyDuration||[a.metrics.rhythmScore,a.metrics.durationScore,a.metrics.early,a.metrics.onTime,a.metrics.late,a.metrics.missedNotes].some(item=>item!==null)))throw invalidRequest();
    if(a.inputSource!=="midi"&&(a.mode!=="learning"||!a.capabilities.acousticEstimate||a.capabilities.rhythm||a.capabilities.keyDuration))throw invalidRequest();
    if(a.capabilities.acousticEstimate!==(a.inputSource!=="midi")||!a.capabilities.rhythm&&[a.metrics.rhythmScore,a.metrics.early,a.metrics.onTime,a.metrics.late].some(item=>item!==null)||!a.capabilities.keyDuration&&a.metrics.durationScore!==null)throw invalidRequest();
    for(const e of a.evidence){
      if(!keys(e,["id","attemptId","kind","count","measure","expectedEventId","noteIds","midiNumbers","label"])||e.count<1||e.count>1_000_000||e.noteIds.length>88||e.midiNumbers.length>88||e.measure!==null&&(!Number.isInteger(e.measure)||e.measure>100_000)||e.kind==="timing"&&!a.capabilities.rhythm||e.kind==="duration"&&!a.capabilities.keyDuration)throw invalidRequest();
    }
    if(a.pending.durations>0||a.pending.acousticDelivery)throw new FeedbackError("PENDING_RESULTS","Espera a que termine el resultado pendiente y vuelve a pedir feedback. No se ha enviado ninguna consulta.",409);
  }
  if(s.context!==undefined&&!isAnalysisContext(s.context))throw invalidRequest();
  const snapshot=s as unknown as AnalysisSnapshot;
  if(snapshot.comparable!==comparableAttempts(snapshot.attempts)||snapshot.fingerprint!==analysisFingerprint(snapshot.attempts,snapshot.noteNaming,snapshot.showOctave,snapshot.context))throw invalidRequest();
  if(!snapshot.attempts.some(a=>a.metrics.attacks>0 || (a.silences?.evaluated??0)>0 || a.mode==="rhythm"&&a.capabilities.rhythm&&(a.metrics.missedNotes??0)>0&&a.evidence.some(e=>e.kind==="missed")))throw new FeedbackError("INSUFFICIENT_EVIDENCE","Practica primero para recibir feedback",422);
  const all=snapshot.attempts.flatMap(a=>a.evidence.map(e=>e.id));if(new Set(all).size!==all.length)throw invalidRequest();
  return {requestId:value.requestId,snapshot,regenerate:value.regenerate===true};
}
export async function readFeedbackBody(request:Request,maximum:number):Promise<unknown>{
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type")??""))throw new FeedbackError("INVALID_CONTENT_TYPE","Envía el resumen desde el botón de feedback de esta aplicación.",415);
  if(request.headers.has("content-encoding")&&request.headers.get("content-encoding")!=="identity")throw invalidRequest();
  const declared=request.headers.get("content-length");if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>maximum))throw new FeedbackError("INPUT_TOO_LARGE","El resumen supera el límite permitido. Selecciona menos intentos.",413);
  const reader=request.body?.getReader();if(!reader)throw invalidRequest();
  const chunks:Uint8Array[]=[];let length=0;
  let expired=false;
  const timeout=setTimeout(()=>{expired=true;void reader.cancel().catch(()=>{});},5000);
  try{while(true){const part=await reader.read();if(part.done)break;length+=part.value.byteLength;if(length>maximum){await reader.cancel();throw new FeedbackError("INPUT_TOO_LARGE","El resumen supera el límite permitido. Selecciona menos intentos.",413);}chunks.push(part.value);}}
  finally{clearTimeout(timeout);reader.releaseLock();}
  if(expired)throw new FeedbackError("BODY_TIMEOUT","La carga del resumen tardó demasiado. Vuelve a intentarlo manualmente.",408);
  const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{throw invalidRequest();}
}
