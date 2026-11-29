import { comparableAttempts,type AttemptSummary } from "./practice-attempt";
export function localDay(timestamp:number):string {
  const date=new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
}
export function aggregateProgress(entries:readonly AttemptSummary[]){
  const unique=new Map<string,AttemptSummary>();
  for(const entry of entries)if((unique.get(entry.id)?.revision??-1)<entry.revision)unique.set(entry.id,entry);
  const attempts=[...unique.values()];
  const numerator=attempts.reduce((sum,item)=>sum+item.metrics.correctAttacks,0);
  const denominator=attempts.reduce((sum,item)=>sum+item.metrics.attacks+(item.metrics.missedNotes??0),0);
  const days=new Map<string,{date:string;activeMs:number;attempts:number;numerator:number;denominator:number}>();
  for(const item of attempts){const date=localDay(item.startedAt),day=days.get(date)??{date,activeMs:0,attempts:0,numerator:0,denominator:0};day.activeMs+=item.activeMs;day.attempts++;day.numerator+=item.metrics.correctAttacks;day.denominator+=item.metrics.attacks+(item.metrics.missedNotes??0);days.set(date,day);}
  const weighted=(kind:"rhythm"|"duration")=>{let samples=0,points=0;for(const item of attempts){const value=kind==="rhythm"?item.metrics.rhythmScore:item.metrics.durationScore,count=kind==="rhythm"?item.metrics.rhythmSamples:item.metrics.durationSamples;if(value!==null&&count!==undefined&&count>0){samples+=count;points+=value*count;}}return {samples,points,value:samples?points/samples:null};};
  const silences=attempts.reduce((total,item)=>({evaluated:total.evaluated+(item.silences?.evaluated??0),satisfied:total.satisfied+(item.silences?.satisfied??0),notEvaluated:total.notEvaluated+(item.silences?.notEvaluated??0)}),{evaluated:0,satisfied:0,notEvaluated:0});
  return {rhythm:weighted("rhythm"),duration:weighted("duration"),silences,attempts:attempts.length,sessions:new Set(attempts.map(item=>item.sessionId)).size,songs:new Set(attempts.map(item=>item.scoreId)).size,activeMs:attempts.reduce((sum,item)=>sum+item.activeMs,0),numerator,denominator,accuracy:denominator?numerator/denominator:null,days:[...days.values()].sort((a,b)=>a.date.localeCompare(b.date))};
}
export function comparableProgress(entries:readonly AttemptSummary[]):string {
  const sorted=[...entries].sort((a,b)=>b.startedAt-a.startedAt),latest=sorted.find(item=>item.status==="completed"&&item.metrics.accuracy!==null);
  if(!latest)return "Todavía no hay una pasada completa evaluada.";
  const previous=sorted.find(item=>item.id!==latest.id&&item.startedAt<=latest.startedAt&&comparableAttempts([latest,item]));
  if(!previous)return "Todavía no hay dos pasadas completas comparables.";
  const difference=(latest.metrics.accuracy!-previous.metrics.accuracy!)*100;
  return `Cambio entre dos pasadas comparables: ${difference>0?"+":""}${difference.toFixed(1)} puntos porcentuales (${new Date(previous.startedAt).toLocaleDateString("es")} → ${new Date(latest.startedAt).toLocaleDateString("es")}).`;
}
export function localAttemptSummary(attempt:AttemptSummary):string {
  const metrics=attempt.metrics;
  const strengths=metrics.correctAttacks?`${metrics.correctAttacks} ataques correctos; ${metrics.completedEvents} de ${metrics.expectedEvents} objetivos completados.`:"Aún no hay ataques correctos medidos.";
  const difficulties=metrics.errorAttacks?`${metrics.errorAttacks} ataques incorrectos, de ellos ${metrics.extraNotes} adicionales.`:"Sin ataques incorrectos registrados.";
  const evidence=attempt.evidence.filter(item=>!["completed","uncertain"].includes(item.kind)&&!(item.kind==="silence"&&item.midiNumbers.length===0)&&item.measure!==null).sort((a,b)=>b.count-a.count).slice(0,3);
  return `${strengths} ${difficulties} ${evidence.length?`Revisa los compases ${[...new Set(evidence.map(item=>item.measure!+1))].join(", ")}.`:"Repite despacio el fragmento que quieras afianzar."}${attempt.inputSource!=="midi"?" Detección acústica experimental: los fallos pueden proceder del detector.":""}`;
}
