import type {Score} from "@/features/score/domain/score";
import type {ScoreHandSelection} from "@/features/score/domain/expected-event";
import {buildSilenceTimeline,SilenceEvaluator,type SilenceMetrics,type SilenceResult} from "../domain/silence-timeline";
import {buildRhythmTimeline,elapsedMsAtScoreBeat,scoreBeatAtElapsedMs,locateRhythmPosition,type RhythmTimeline} from "../domain/rhythm-timeline";
import type {Metronome} from "../infrastructure/web-audio-metronome";

export interface WaitPosition {readonly status:string;readonly measureIndex:number;readonly beatInMeasure:number;readonly scoreBeat:number;readonly remainingMs:number;readonly silence:boolean;readonly restarting:boolean;}
interface Pause {start:number;end:number|null}
interface Interval {id:string;measureIndex:number;startMs:number;endMs:number;total:boolean}
interface Gap {fromMs:number;toMs:number;origin:number;pauses:Pause[];delay:number;retry:{id:string;startMs:number;endMs:number;releaseAt:number|null}|null;done:()=>void;}
/** One active-time clock drives score position, rest recovery and audio. */
export class WaitSilenceTransport {
  private timeline:RhythmTimeline|null=null;
  private spans:ReturnType<typeof buildSilenceTimeline>["spans"]=[];
  private gap:Gap|null=null;
  private evaluator:SilenceEvaluator|null=null;
  private intervals:Interval[]=[];
  private results=new Map<string,SilenceResult>();
  private held=new Set<string>();
  private lastKeyAt=new Map<string,number>();
  private archives:{gap:Gap;evaluator:SilenceEvaluator;closedAt:number}[]=[];
  private timer:ReturnType<typeof setTimeout>|null=null;
  private enabled=true;
  private midi=true;
  private tolerance=80;
  private metronome:Metronome|null=null;
  private volume=0;
  private lastTick="";
  private position:WaitPosition={status:"idle",measureIndex:0,beatInMeasure:1,scoreBeat:0,remainingMs:0,silence:false,restarting:false};
  constructor(private readonly now:()=>number,private readonly publish:()=>void){}
  setMetronome(metronome:Metronome,volume:number){this.metronome=metronome;this.volume=volume;}
  configure(score:Score,hand:ScoreHandSelection,speed:number,enabled:boolean,midi:boolean,tolerance:number){
    this.stop();this.results.clear();this.enabled=enabled;this.midi=midi;this.tolerance=tolerance;
    this.timeline=buildRhythmTimeline(score,[],{countIn:false,speedPercent:speed,completionTailMs:0});this.spans=buildSilenceTimeline(score,hand).spans;
  }
  get active(){return this.gap!==null;}
  getPosition=()=>this.position;
  private activeAt(wall:number,gap=this.gap){if(!gap)return 0;return Math.max(0,wall-gap.origin-gap.pauses.reduce((sum,p)=>sum+Math.max(0,Math.min(wall,p.end??wall)-p.start),0));}
  metrics():SilenceMetrics {
    const all=new Map(this.results);for(const result of this.evaluator?.evaluate(this.activeAt(this.now())).results??[])all.set(result.id,result);
    const results=[...all.values()],satisfied=results.filter(r=>r.state==="satisfied").length,violated=results.filter(r=>r.state==="violated").length;
    return {policy:`rests-v1:${this.tolerance}`,evaluated:satisfied+violated,satisfied,violated,notEvaluated:results.filter(r=>r.state==="not-evaluated").length,results};
  }
  hasRest(from:number,to:number){return this.spans.some(span=>span.total&&span.startBeat<to-1e-9&&span.endBeat>from+1e-9);}
  seed(keys:readonly {channel:number;noteNumber:number}[]){this.held=new Set(keys.map(key=>`${key.channel-1}:${key.noteNumber}`));}
  start(from:number,to:number,done:()=>void,origin=this.now()){
    if(!this.timeline||to<=from){done();return;}
    this.clear();this.gap=null;this.evaluator=null;this.lastTick="";this.intervals=[];
    this.evaluator=new SilenceEvaluator(this.intervals,this.enabled,this.midi,this.tolerance);
    for(const key of this.held){const [channel,note]=key.split(":").map(Number);this.evaluator.key("on",channel!,note!,-1);}
    this.gap={fromMs:elapsedMsAtScoreBeat(this.timeline,from),toMs:elapsedMsAtScoreBeat(this.timeline,to),origin,pauses:[],delay:0,retry:null,done};this.wake();
  }
  key(type:"on"|"off",channel:number,note:number,at:number){
    const key=`${channel}:${note}`;
    if(at>=(this.lastKeyAt.get(key)??-Infinity)){this.lastKeyAt.set(key,at);if(type==="on")this.held.add(key);else this.held.delete(key);}
    let corrected=false;
    for(const archived of this.archives){
      if(this.now()-archived.closedAt>1500||at<archived.gap.origin||at>archived.closedAt||archived.gap.pauses.some(p=>at>=p.start&&(p.end===null||at<p.end)))continue;
      archived.evaluator.key(type,channel,note,this.activeAt(at,archived.gap));
      for(const result of archived.evaluator.evaluate(this.activeAt(this.now(),archived.gap),0).results)this.results.set(result.id,result);
      corrected=true;
    }
    if(corrected)this.publish();
    const gap=this.gap;if(!gap||at<gap.origin||gap.pauses.some(p=>at>=p.start&&(p.end===null||at<p.end)))return;
    const active=this.activeAt(at);this.evaluator?.key(type,channel,note,active);
    if(gap.retry&&active>=gap.retry.startMs-gap.fromMs+gap.delay){if(type==="on")gap.retry.releaseAt=null;else if(this.held.size===0)gap.retry.releaseAt=active;}
    this.wake();
  }
  pause(paused:boolean){
    const gap=this.gap;if(!gap)return;
    const last=gap.pauses.at(-1),isPaused=last?.end===null;
    if(paused&&!isPaused){
      const active=this.activeAt(this.now());
      for(const key of this.held){const [channel,note]=key.split(":").map(Number);this.evaluator?.key("off",channel!,note!,active);}
      gap.pauses.push({start:this.now(),end:null});this.clear();this.metronome?.silence();
    }else if(!paused&&isPaused){
      last.end=this.now();const active=this.activeAt(this.now());
      for(const key of this.held){const [channel,note]=key.split(":").map(Number);this.evaluator?.key("on",channel!,note!,active);}
      if(gap.retry)gap.retry.releaseAt=this.held.size?null:active;
      this.wake();
    }
  }
  stop(){this.clear();this.archives=[];this.lastKeyAt.clear();this.gap=null;this.evaluator=null;this.lastTick="";this.position={...this.position,status:"idle",silence:false,restarting:false};}
  private clear(){if(this.timer!==null)clearTimeout(this.timer);this.timer=null;}
  private wake=()=>{
    this.clear();const gap=this.gap,timeline=this.timeline;if(!gap||!timeline||gap.pauses.at(-1)?.end===null)return;
    const active=this.activeAt(this.now());let elapsed=gap.fromMs+Math.max(0,active-gap.delay);
    if(gap.retry){
      const retry=gap.retry;
      if(this.held.size)retry.releaseAt=null;
      elapsed=retry.startMs+(retry.releaseAt===null?0:Math.max(0,active-retry.releaseAt));
      if(elapsed>=retry.endMs){elapsed=retry.endMs;gap.delay=active-(elapsed-gap.fromMs);gap.retry=null;}
    }
    // Materialize each written interval once, after earlier recovery delays are known.
    for(const span of this.spans){
      const start=elapsedMsAtScoreBeat(timeline,span.startBeat),end=elapsedMsAtScoreBeat(timeline,span.endBeat);
      if(start>=gap.fromMs-1e-6&&end<=gap.toMs+1e-6&&start<=elapsed&&!this.intervals.some(item=>item.id===span.id))this.intervals.push({id:span.id,measureIndex:span.measureIndex,total:span.total,startMs:start-gap.fromMs+gap.delay,endMs:end-gap.fromMs+gap.delay});
    }
    const span=this.spans.find(item=>item.total&&elapsed>=elapsedMsAtScoreBeat(timeline,item.startBeat)+this.tolerance&&elapsed<elapsedMsAtScoreBeat(timeline,item.endBeat)-this.tolerance);
    if(this.enabled&&this.midi&&this.held.size&&span&&!gap.retry){gap.retry={id:span.id,startMs:elapsedMsAtScoreBeat(timeline,span.startBeat),endMs:elapsedMsAtScoreBeat(timeline,span.endBeat),releaseAt:null};elapsed=gap.retry.startMs;}
    const scoreBeat=scoreBeatAtElapsedMs(timeline,Math.min(elapsed,gap.toMs));
    const location=locateRhythmPosition(timeline,Math.min(elapsed,gap.toMs));
    const activeRest=this.spans.find(item=>item.startBeat<=scoreBeat&&item.endBeat>scoreBeat);
    const tick=`${location.measureIndex}:${Math.floor(location.beatInMeasure)}:${gap.retry?.releaseAt??"first"}`;
    if(tick!==this.lastTick&&this.volume>0&&(!gap.retry||gap.retry.releaseAt!==null)){this.metronome?.scheduleTick({deadlineMs:this.now(),accented:Math.floor(location.beatInMeasure)===1,volume:this.volume});this.lastTick=tick;}
    this.position={status:"running",scoreBeat,measureIndex:location.measureIndex,beatInMeasure:location.beatInMeasure,remainingMs:Math.max(0,(activeRest?elapsedMsAtScoreBeat(timeline,activeRest.endBeat):gap.toMs)-elapsed),silence:!!activeRest,restarting:!!gap.retry};
    this.publish();
    if(elapsed>=gap.toMs&&gap.retry===null){
      if(active<gap.delay+(gap.toMs-gap.fromMs)+120){this.timer=setTimeout(this.wake,25);return;}
      for(const result of this.evaluator?.evaluate(active,0).results??[])this.results.set(result.id,result);
      if(this.evaluator)this.archives=[...this.archives.filter(item=>this.now()-item.closedAt<=1500),{gap,evaluator:this.evaluator,closedAt:this.now()}].slice(-4);
      const done=gap.done;this.gap=null;this.evaluator=null;done();return;
    }
    this.timer=setTimeout(this.wake,25);
  };
}
