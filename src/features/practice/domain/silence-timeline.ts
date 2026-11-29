import { addMusicalTime, ZERO_MUSICAL_TIME, type MusicalTime } from "@/features/score/domain/musical-time";
import type { Score, ScoreRest, ScoreMeasureEvent } from "@/features/score/domain/score";
import type { ScoreHandSelection } from "@/features/score/domain/expected-event";

export interface WrittenSilence {
  readonly id: string;
  readonly start: MusicalTime;
  readonly end: MusicalTime;
  readonly duration: MusicalTime;
  readonly measureIndex: number;
  readonly partId: string;
  readonly staffId: string;
  readonly voice: string;
}
export interface SilenceSpan {
  readonly id: string;
  readonly startBeat: number;
  readonly endBeat: number;
  readonly measureIndex: number;
  readonly restIds: readonly string[];
  readonly total: boolean;
}
export interface SilenceTimeline { readonly written: readonly WrittenSilence[]; readonly spans: readonly SilenceSpan[]; readonly endBeat: number; }

/** Preserve written rests and exact time; holes between attacks are never rests. */
export function buildSilenceTimeline(score:Score,hand:ScoreHandSelection="both"):SilenceTimeline {
  const staffHands=new Map(score.staves.map(staff=>[staff.id,staff.hand.value]));
  const selected=(event:ScoreMeasureEvent)=>hand==="both"||(event.kind==="note"?event.assignedHand??staffHands.get(event.staffId):staffHands.get(event.staffId))===hand;
  const written:WrittenSilence[]=[],spans:SilenceSpan[]=[];
  let offset=ZERO_MUSICAL_TIME;
  for(const measure of score.measures){
    const events=measure.events.filter(selected);
    const voices=new Set(events.map(event=>`${event.staffId}:${event.voice}`));
    const rests=events.filter((event):event is ScoreRest=>event.kind==="rest");
    for(const rest of rests)written.push({id:rest.id,start:addMusicalTime(offset,rest.onset),end:addMusicalTime(addMusicalTime(offset,rest.onset),rest.duration),duration:rest.duration,measureIndex:measure.index,partId:rest.partId,staffId:rest.staffId,voice:rest.voice});
    const boundaries=[...new Set(events.flatMap(event=>[event.onset.value,event.onset.value+event.duration.value]))].sort((a,b)=>a-b);
    for(let index=0;index<boundaries.length-1;index++){
      const start=boundaries[index]!,end=boundaries[index+1]!;
      const present=events.filter(event=>event.onset.value<=start+1e-9&&event.onset.value+event.duration.value>=end-1e-9);
      const activeRests=present.filter(event=>event.kind==="rest");
      if(!activeRests.length)continue;
      const restVoices=new Set(activeRests.map(event=>`${event.staffId}:${event.voice}`));
      const total=!present.some(event=>event.kind==="note")&&[...voices].every(voice=>restVoices.has(voice));
      spans.push({id:`silence:${measure.id}:${start}:${end}`,startBeat:offset.value+start,endBeat:offset.value+end,measureIndex:measure.index,restIds:activeRests.map(rest=>rest.id),total});
    }
    offset=addMusicalTime(offset,measure.duration);
  }
  return {written,spans,endBeat:offset.value};
}

export interface SilenceViolation { readonly id:string; readonly kind:"attack"|"held-key"; readonly midi:number; readonly atMs:number; readonly durationMs:number; }
export interface SilenceResult { readonly id:string; readonly measureIndex:number; readonly startMs:number; readonly endMs:number; readonly state:"pending"|"satisfied"|"violated"|"not-evaluated"; readonly violations:readonly SilenceViolation[]; }
export interface SilenceMetrics { readonly policy:string; readonly evaluated:number; readonly satisfied:number; readonly violated:number; readonly notEvaluated:number; readonly results:readonly SilenceResult[]; }
export const EMPTY_SILENCE_METRICS:SilenceMetrics=Object.freeze({policy:"rests-v1:80",evaluated:0,satisfied:0,violated:0,notEvaluated:0,results:[]});
interface KeyChange {type:"on"|"off";key:string;midi:number;at:number;}
/** Capture-time physical key intervals. Pedal resonance is deliberately excluded. */
export class SilenceEvaluator {
  private changes:KeyChange[]=[];
  constructor(readonly intervals:readonly {id:string;measureIndex:number;startMs:number;endMs:number;total:boolean}[],readonly enabled=true,readonly midi=true,readonly toleranceMs=80){}
  key(type:"on"|"off",channel:number,note:number,atMs:number){if(!Number.isFinite(atMs))return;this.changes.push({type,key:`${channel}:${note}`,midi:note,at:atMs});}
  evaluate(nowMs:number,settleMs=120):SilenceMetrics {
    const held=new Map<string,KeyChange>(),segments:{key:string;midi:number;start:number;end:number}[]=[];
    for(const change of [...this.changes].sort((a,b)=>a.at-b.at)){
      if(change.type==="on"){if(!held.has(change.key))held.set(change.key,change);}
      else {const on=held.get(change.key);if(on){segments.push({key:change.key,midi:change.midi,start:on.at,end:change.at});held.delete(change.key);}}
    }
    for(const on of held.values())segments.push({key:on.key,midi:on.midi,start:on.at,end:nowMs});
    const results:SilenceResult[]=this.intervals.map(interval=>{
      const start=interval.startMs+this.toleranceMs,end=interval.endMs-this.toleranceMs;
      const canEvaluate=this.enabled&&this.midi&&interval.total&&end>start;
      const violations:SilenceViolation[]=canEvaluate?segments.filter(key=>key.start>=start&&key.start<end||key.start<end&&key.end>start).map(key=>({id:`${interval.id}:${key.key}:${key.start}`,kind:key.start>=interval.startMs?"attack":"held-key",midi:key.midi,atMs:Math.max(interval.startMs,key.start),durationMs:Math.max(0,Math.min(interval.endMs,key.end)-Math.max(interval.startMs,key.start))})):[];
      return {...interval,state:nowMs<interval.endMs+settleMs?"pending":!canEvaluate?"not-evaluated":violations.length?"violated":"satisfied",violations};
    });
    const satisfied=results.filter(result=>result.state==="satisfied").length,violated=results.filter(result=>result.state==="violated").length;
    return {policy:`rests-v1:${this.toleranceMs}`,evaluated:satisfied+violated,satisfied,violated,notEvaluated:results.filter(result=>result.state==="not-evaluated").length,results};
  }
}
