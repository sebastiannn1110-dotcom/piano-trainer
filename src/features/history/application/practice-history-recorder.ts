import type { PracticeController, PracticeSnapshot } from "@/features/practice/application/practice-controller";
import type { RhythmPracticeController, RhythmPracticeSnapshot } from "@/features/practice/application/rhythm-practice-controller";
import type { PracticeRuntimeController } from "@/features/practice/application/practice-runtime-controller";
import type { ScoreSession, ScoreSessionSnapshot } from "@/features/score/application/score-session";
import type { PerformanceEvent } from "@/features/practice/domain/evaluation";
import type { ExpectedEvent } from "@/features/score/domain";
import type { MusicalInputRouter } from "@/features/input/application/musical-input-router";
import type { AcousticFrame } from "@/features/microphone/application/types";
import { ANALYSIS_ATTEMPT_LIMIT, ANALYSIS_EVIDENCE_LIMIT, HISTORY_DETAIL_LIMIT, analysisFingerprint, attemptAccuracy, comparableAttempts, immutableCopy, type AnalysisSnapshot, type AttemptEvidence, type AttemptEvidenceKind, type AttemptSummary, type StoredAttempt } from "../domain/practice-attempt";
import { HISTORY_CHANGED_EVENT, IndexedDbHistoryRepository, type HistoryRepository } from "./history-storage";

type LearningSource = Pick<PracticeController,"getSnapshot"|"subscribe">;
type RhythmSource = Pick<RhythmPracticeController,"getSnapshot"|"subscribe">;
type RuntimeSource = Pick<PracticeRuntimeController,"getSnapshot"|"subscribe">;
type ScoreSource = Pick<ScoreSession,"getSnapshot"|"subscribe">;
export interface HistoryRecorderDependencies {
  readonly explicitStarts?: boolean;
  readonly learningController: LearningSource;
  readonly rhythmController: RhythmSource;
  readonly runtimeController: RuntimeSource;
  readonly scoreSession: ScoreSource;
  readonly input?: Pick<MusicalInputRouter,"getSnapshot"|"microphone">;
  readonly repository?: HistoryRepository;
  readonly now?: () => number;
  readonly monotonicNow?: () => number;
  readonly id?: () => string;
  readonly settleMs?: number;
}
export interface HistoryRecorderSnapshot {
  readonly entries: readonly AttemptSummary[];
  readonly activeId: string | null;
  readonly error: string | null;
  readonly loading: boolean;
  readonly preparingAnalysis: boolean;
}
const INITIAL: HistoryRecorderSnapshot = Object.freeze({entries:Object.freeze([]),activeId:null,error:null,loading:true,preparingAnalysis:false});
interface WorkingAttempt {
  summary: AttemptSummary;
  fingerprint: string;
  scoreDomainId: string;
  timeline: Map<string,ExpectedEvent>;
  evidence: Map<string,AttemptEvidence>;
  evidenceSequence: number;
  events: PerformanceEvent[];
  eventOffset: number;
  evaluationOffset: number;
  expirationOffset: number;
  completed: Set<string>;
  sources: Set<"midi"|"microphone">;
  pendingEventIndexes: Map<string,number>;
  lastClock: number;
  wasRunning: boolean;
  confidenceTotal: number;
  lastAcousticAt: number;
  dirty: boolean;
  fullControllerRun: boolean;
}
function newId(): string { return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`; }
function active(snapshot: PracticeSnapshot | RhythmPracticeSnapshot): boolean { return snapshot.mode === "learning" ? snapshot.canEvaluate || !!snapshot.waitPosition && snapshot.waitPosition.status==="running" && !snapshot.paused && snapshot.inputReady : snapshot.status === "running"; }
function rank(evidence: AttemptEvidence): number { return evidence.kind === "completed" ? 0 : evidence.kind === "uncertain" ? 1 : evidence.count+2; }
/** A local observer, never a second evaluator or a caller of an AI endpoint. */
export class PracticeHistoryRecorder {
  private readonly repository: HistoryRepository;
  private readonly wall: () => number;
  private readonly clock: () => number;
  private readonly id: () => string;
  readonly sessionId: string;
  private started = false;
  private armed = false;
  private lifecycle = 0;
  private visible = false;
  private cleanups: (()=>void)[] = [];
  private readonly listeners = new Set<()=>void>();
  private readonly retained = new Map<string,StoredAttempt>();
  private current: WorkingAttempt | null = null;
  private snapshot = INITIAL;
  private publishTimer: ReturnType<typeof setTimeout> | null = null;
  private persistence: Promise<void> = Promise.resolve();
  private readonly writes = new Map<string,StoredAttempt>();
  private readonly runOffsets = new Map<string,number>();
  private readonly runEvaluationOffsets = new Map<string,number>();
  private readonly runExpirationOffsets = new Map<string,number>();
  private identity: {id:string;documentKey:string}|null = null;
  private lastFrame = "";
  private preparing: Promise<AnalysisSnapshot> | null = null;
  constructor(private readonly dependencies: HistoryRecorderDependencies) {
    this.repository = dependencies.repository ?? new IndexedDbHistoryRepository();
    this.wall = dependencies.now ?? Date.now;
    this.clock = dependencies.monotonicNow ?? (()=>performance.now());
    this.id = dependencies.id ?? newId;
    this.sessionId = `session-${this.id()}`;
  }
  getSnapshot = (): HistoryRecorderSnapshot => this.snapshot;
  getServerSnapshot = (): HistoryRecorderSnapshot => INITIAL;
  subscribe = (listener:()=>void) => {this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const lifecycle = ++this.lifecycle;
    this.cleanups = [this.dependencies.learningController.subscribe(this.observe),this.dependencies.rhythmController.subscribe(this.observe),this.dependencies.runtimeController.subscribe(this.observe),this.dependencies.scoreSession.subscribe(this.observe)];
    if (this.dependencies.input) this.cleanups.push(this.dependencies.input.microphone.subscribeFrames(this.onAcousticFrame));
    if (typeof window !== "undefined") {
      const flush = ()=>{void this.flush();};
      const refresh = ()=>{void this.refresh();};
      const hidden=()=>{if(document.visibilityState==="hidden")flush();};
      window.addEventListener("pagehide",flush);
      document.addEventListener("visibilitychange",hidden);
      window.addEventListener(HISTORY_CHANGED_EVENT,refresh);
      this.cleanups.push(()=>{window.removeEventListener("pagehide",flush);document.removeEventListener("visibilitychange",hidden);window.removeEventListener(HISTORY_CHANGED_EVENT,refresh);});
    }
    try {
      await this.loadAll();
      if (!this.started || lifecycle !== this.lifecycle) return;
      this.snapshot = {...this.snapshot,loading:false,error:null};
    } catch { this.snapshot = {...this.snapshot,loading:false,error:"No pudimos leer el historial local. La práctica continúa."}; }
    this.observe();this.publish();
  }
  stop(): void {
    if (!this.started) return;
    this.started=false;this.lifecycle++;
    this.cleanups.splice(0).forEach(clean=>clean());
    this.closeCurrent();
    if(this.publishTimer!==null){clearTimeout(this.publishTimer);this.publishTimer=null;}
    void this.flush();
  }
  setPracticeVisible(visible: boolean): void {
    if(visible===this.visible)return;
    this.tick();this.visible=visible;
    this.observe();
  }
  beginAttempt():void {this.armed=true;this.observe();}
  endAttempt(status:"partial"|"interrupted"="partial"):void {
    this.observe();this.armed=false;this.closeCurrent(status);void this.flush();
  }
  setSongIdentity(id: string|null,documentKey = this.dependencies.scoreSession.getSnapshot().document?.key): void {
    this.identity=id && documentKey ? {id,documentKey} : null;
    if(id && this.current && documentKey===this.dependencies.scoreSession.getSnapshot().document?.key && this.current.summary.scoreId!==id){this.current.summary={...this.current.summary,scoreId:id};this.current.dirty=true;}
    this.observe();
  }
  async refresh(): Promise<void> {try{await this.loadAll();this.publish();}catch{this.storageError();}}
  private async loadAll(): Promise<void> {
    const collected:StoredAttempt[]=[];
    for(let page=0;page<5000;page++){
      const result=await this.repository.list(page,20);collected.push(...result.entries);
      if(collected.length>=result.total)break;
    }
    for(const item of collected){
      const current=this.retained.get(item.summary.id);
      if(current && current.summary.revision>=item.summary.revision)continue;
      // A reload cannot know the physical ending of an earlier session. Keep its
      // measured facts, mark interruption, and explicitly exclude pending data.
      if(!current && item.summary.sessionId!==this.sessionId && (item.summary.status==="active" || item.summary.status==="paused" || item.summary.pending.durations>0 || item.summary.pending.acousticDelivery)){
        const recovered:StoredAttempt={summary:{...item.summary,revision:item.summary.revision+1,status:item.summary.status==="completed"?"completed":"interrupted",endedAt:item.summary.status==="completed"?item.summary.endedAt:null,pending:{...item.summary.pending,durations:0,acousticDelivery:false},metrics:{...item.summary.metrics,durationScore:item.summary.pending.durations?null:item.summary.metrics.durationScore},limitations:[...item.summary.limitations,"Registro guardado de otra sesión: no se conoce su cierre; los datos pendientes no se han completado ni inferido."]},events:item.events.map(event=>event.durationResult==="pending"?{...event,durationResult:"not-evaluated" as const}:event)};
        this.retained.set(item.summary.id,recovered);this.writes.set(item.summary.id,recovered);
      }else this.retained.set(item.summary.id,item);
    }
  }
  private practiceSnapshot(): PracticeSnapshot|RhythmPracticeSnapshot {
    return this.dependencies.runtimeController.getSnapshot().mode === "learning" ? this.dependencies.learningController.getSnapshot() : this.dependencies.rhythmController.getSnapshot();
  }
  private evaluationPolicy(practice:PracticeSnapshot|RhythmPracticeSnapshot):string {
    const preferences=this.dependencies.runtimeController.getSnapshot().preferences;
    const base=practice.mode === "rhythm" ? `rhythm-v1:${preferences.timingPreset}` : "notes-v1";
    return this.dependencies.explicitStarts ? `${base}:rests-v1:${preferences.respectRests!==false}:${preferences.restToleranceMs??80}` : base;
  }
  private contextFingerprint(score:ScoreSessionSnapshot,practice:PracticeSnapshot|RhythmPracticeSnapshot):string {
    const preferences=this.dependencies.runtimeController.getSnapshot().preferences;
    return JSON.stringify([score.document?.key,score.document?.score.source.contentHash,score.preferences.handFocus,score.range,practice.mode,practice.runId,preferences.speedPercent,this.evaluationPolicy(practice)]);
  }
  private create(score:ScoreSessionSnapshot,practice:PracticeSnapshot|RhythmPracticeSnapshot,fingerprint:string,offset=0):WorkingAttempt {
    const document=score.document!,now=this.wall(),monotonic=this.clock(),runtime=this.dependencies.runtimeController.getSnapshot();
    const id=`attempt-${this.id()}`;
    offset=Math.max(offset,this.runOffsets.get(`${practice.mode}:${practice.runId}`)??0);
    const runKey=`${practice.mode}:${practice.runId}`,evaluationOffset=this.runEvaluationOffsets.get(runKey)??0,expirationOffset=this.runExpirationOffsets.get(runKey)??0;
    const input=practice.mode==="learning" ? practice.inputKind : "midi";
    const summary:AttemptSummary={schemaVersion:1,id,sessionId:this.sessionId,runId:practice.runId,revision:1,scoreId:this.identity?.documentKey===document.key?this.identity.id:score.selectedBuiltInId??document.key,scoreVersion:document.score.source.contentHash,title:document.score.title.slice(0,500)||"Partitura",startedAt:now,updatedAt:now,endedAt:null,status:"paused",hand:score.preferences.handFocus,mode:practice.mode,inputSource:input,evaluationPolicy:this.evaluationPolicy(practice),tempoBpm:practice.mode==="rhythm"?(practice.effectiveBpm??(document.score.tempo?.bpm??120)*runtime.preferences.speedPercent/100):(document.score.tempo?.bpm??72)*runtime.preferences.speedPercent/100,speedPercent:runtime.preferences.speedPercent,range:score.range?{...score.range}:null,activeMs:0,pausedMs:0,pauseCount:0,metrics:{attacks:0,correctAttacks:0,errorAttacks:0,extraNotes:0,expectedEvents:score.visibleTimeline.length,completedEvents:0,missedNotes:practice.mode==="rhythm"?0:null,incompleteChords:0,accuracy:null,rhythmScore:null,durationScore:null,early:practice.mode==="rhythm"?0:null,onTime:practice.mode==="rhythm"?0:null,late:practice.mode==="rhythm"?0:null},capabilities:{notes:true,rhythm:practice.mode==="rhythm",keyDuration:practice.mode==="rhythm",dynamics:false,pedal:false,acousticEstimate:input==="microphone"},evidence:[],detailTruncated:false,detailEventCount:0,totalRecordedEvents:0,limitations:[],uncertainObservations:0,acousticConfidence:{samples:0,minimum:null,mean:null},pending:{chord:false,durations:0,acousticDelivery:false}};
    return {summary,fingerprint,scoreDomainId:document.score.id,timeline:new Map(score.visibleTimeline.map(event=>[event.id,event])),evidence:new Map(),evidenceSequence:0,events:[],eventOffset:offset,evaluationOffset,expirationOffset,completed:new Set(),sources:new Set(),pendingEventIndexes:new Map(),lastClock:monotonic,wasRunning:this.visible&&active(practice),confidenceTotal:0,lastAcousticAt:-Infinity,dirty:true,fullControllerRun:offset===0&&evaluationOffset===0&&expirationOffset===0};
  }
  private readonly observe = ():void => {
    if(!this.started)return;
    if(this.dependencies.explicitStarts&&!this.armed)return;
    const score=this.dependencies.scoreSession.getSnapshot(),practice=this.practiceSnapshot();
    this.tick();
    if(this.dependencies.explicitStarts&&practice.mode==="learning"&&practice.attemptArmed===false){this.closeCurrent();this.schedule();return;}
    if(!score.document || score.status!=="ready"){if(this.current)this.closeCurrent();this.schedule();return;}
    if(practice.mode==="rhythm"&&!practice.started){this.closeCurrent();this.schedule();return;}
    const fingerprint=this.contextFingerprint(score,practice);
    if(this.current?.fingerprint!==fingerprint){
      const sameRun=this.current?.summary.runId===practice.runId && this.current?.summary.mode===practice.mode;
      const offset=sameRun?this.current!.eventOffset:0;
      this.closeCurrent();this.current=this.create(score,practice,fingerprint,offset);
    }
    const current=this.current!;
    const events=practice.performanceEvents;
    for(let index=current.eventOffset;index<events.length;index++){
      const event=events[index]!;
      // ScoreSession publishes presentation transitions independently. A stale
      // controller snapshot must never become an attempt on the newly loaded score.
      if(event.scoreId!==current.scoreDomainId || event.runId!==practice.runId)continue;
      this.recordEvent(current,event,index);
    }
    current.eventOffset=Math.max(current.eventOffset,events.length);
    const runKey=`${practice.mode}:${practice.runId}`;
    this.runOffsets.set(runKey,Math.max(this.runOffsets.get(runKey)??0,current.eventOffset));
    if(this.runOffsets.size>1000){const oldest=this.runOffsets.keys().next().value!;this.runOffsets.delete(oldest);this.runEvaluationOffsets.delete(oldest);this.runExpirationOffsets.delete(oldest);}
    if(practice.mode==="rhythm"){
      for(let index=current.evaluationOffset;index<practice.evaluations.length;index++){
        const evaluation=practice.evaluations[index]!;
        if(evaluation.type!=="missed" || !current.timeline.has(evaluation.expectedEventId))continue;
        current.summary={...current.summary,metrics:{...current.summary.metrics,missedNotes:(current.summary.metrics.missedNotes??0)+evaluation.midiNumbers.length}};
        this.evidence(current,"missed",evaluation.expectedEventId,evaluation.midiNumbers,evaluation.midiNumbers.length,"Notas omitidas según el reloj de Ritmo");
        current.dirty=true;
      }
      current.evaluationOffset=Math.max(current.evaluationOffset,practice.evaluations.length);
      this.runEvaluationOffsets.set(runKey,current.evaluationOffset);
      for(const [id,index] of current.pendingEventIndexes){
        const event=events[index];
        if(!event || event.id!==id || event.durationResult==="pending")continue;
        const detail=current.events.findIndex(item=>item.id===id);if(detail>=0)current.events[detail]=event;
        if(event.durationResult!=="not-evaluated")this.evidence(current,"duration",event.expectedEventId,[event.midiNumber],1,`Duración sonora MIDI ${event.durationResult==="short"?"corta":event.durationResult==="long"?"larga":"ajustada"}`);
        current.pendingEventIndexes.delete(id);current.dirty=true;
      }
    } else if((practice.chordExpirationCount??0)>current.expirationOffset){
      const delta=(practice.chordExpirationCount??0)-current.expirationOffset;
      current.expirationOffset=practice.chordExpirationCount??0;
      this.runExpirationOffsets.set(runKey,current.expirationOffset);
      current.summary={...current.summary,metrics:{...current.summary.metrics,incompleteChords:current.summary.metrics.incompleteChords+delta}};
      const expiration=practice.lastChordExpiration;
      if(expiration)this.evidence(current,"incomplete-chord",expiration.expectedEventId,expiration.missingMidiNumbers,delta,"Acorde parcial expirado según la política de Espera");
      current.dirty=true;
    }
    const running=this.visible&&active(practice),status=practice.completed?"completed":running?"active":"paused";
    const pausedTransition=current.wasRunning&&!running&&!practice.completed;
    if(status!==current.summary.status || pausedTransition){current.summary={...current.summary,status,pauseCount:current.summary.pauseCount+(pausedTransition?1:0),endedAt:practice.completed?current.summary.endedAt??this.wall():null};current.dirty=true;}
    current.wasRunning=running&&!practice.completed;
    this.refreshFacts(current,practice);
    this.schedule();
  };
  private recordEvent(current:WorkingAttempt,event:PerformanceEvent,index:number):void {
    const metrics=current.summary.metrics,correct=event.classification==="correct";
    current.sources.add(event.inputSource??"midi");
    const newCompletion=event.completesEvent&&!current.completed.has(event.expectedEventId);
    if(event.completesEvent)current.completed.add(event.expectedEventId);
    current.events.push(event);if(current.events.length>HISTORY_DETAIL_LIMIT)current.events.shift();
    if(event.durationResult==="pending")current.pendingEventIndexes.set(event.id,index);
    current.summary={...current.summary,metrics:{...metrics,attacks:metrics.attacks+1,correctAttacks:metrics.correctAttacks+Number(correct),errorAttacks:metrics.errorAttacks+Number(!correct),extraNotes:metrics.extraNotes+Number(event.classification==="extra"),completedEvents:Math.min(metrics.expectedEvents,current.completed.size),early:metrics.early===null?null:metrics.early+Number(event.timingResult==="early"),onTime:metrics.onTime===null?null:metrics.onTime+Number(event.timingResult==="onTime"),late:metrics.late===null?null:metrics.late+Number(event.timingResult==="late")},totalRecordedEvents:current.summary.totalRecordedEvents+1,detailEventCount:current.events.length,detailTruncated:current.summary.totalRecordedEvents+1>current.events.length};
    if(newCompletion)this.evidence(current,"completed",event.expectedEventId,[],1,"Objetivo completado");
    if(!correct)this.evidence(current,event.classification==="extra"?"extra":"incorrect",event.expectedEventId,[event.midiNumber],1,event.classification==="extra"?"Nota adicional evaluada":"Nota incorrecta evaluada");
    if(event.timingResult==="early"||event.timingResult==="late")this.evidence(current,"timing",event.expectedEventId,[event.midiNumber],1,event.timingResult==="early"?"Ataque adelantado medido":"Ataque atrasado medido");
    if(event.inputSource==="microphone"){
      current.lastAcousticAt=this.clock();
      if(typeof event.confidence==="number"){
        const confidence=current.summary.acousticConfidence,samples=confidence.samples+1;current.confidenceTotal+=event.confidence;
        current.summary={...current.summary,acousticConfidence:{samples,minimum:confidence.minimum===null?event.confidence:Math.min(confidence.minimum,event.confidence),mean:current.confidenceTotal/samples}};
      }
    }
    current.dirty=true;
  }
  private evidence(current:WorkingAttempt,kind:AttemptEvidenceKind,eventId:string|null,midis:readonly number[],count:number,label:string):void {
    const target=eventId?current.timeline.get(eventId):undefined;
    // Aggregate by real measure and observed pitch, retaining exact counters even
    // when the bounded event detail is trimmed. Multiple targets have no single
    // expectedEventId: never attribute all repetitions to the first written note.
    const key=JSON.stringify([kind,target?.measureIndex??null,midis,label]);const previous=current.evidence.get(key);
    if(previous){current.evidence.set(key,{...previous,count:previous.count+count,expectedEventId:previous.expectedEventId===target?.id?previous.expectedEventId:null,noteIds:[...new Set([...previous.noteIds,...(target?.noteIds??[])])].slice(0,88),midiNumbers:[...new Set([...previous.midiNumbers,...midis,...(!midis.length?(target?.midiNumbers??[]):[])])].sort((a,b)=>a-b).slice(0,88)});return;}
    if(current.evidence.size>=1000){
      current.summary={...current.summary,detailTruncated:true};
      const expendable=kind!=="completed"?[...current.evidence.entries()].find(([,item])=>item.kind==="completed"):undefined;
      if(expendable)current.evidence.delete(expendable[0]);else return;
    }
    current.evidence.set(key,{id:`${current.summary.id}:e${++current.evidenceSequence}`,attemptId:current.summary.id,kind,count,measure:target?.measureIndex??null,expectedEventId:target?.id??null,noteIds:target?[...target.noteIds]:[],midiNumbers:midis.length?[...midis]:target?[...target.midiNumbers]:[],label});
  }
  private refreshFacts(current:WorkingAttempt,practice:PracticeSnapshot|RhythmPracticeSnapshot):void {
    if(practice.silenceMetrics){
      const {policy,evaluated,satisfied,violated,notEvaluated}=practice.silenceMetrics;
      if(JSON.stringify(current.summary.silences)!==JSON.stringify({policy,evaluated,satisfied,violated,notEvaluated}))current.dirty=true;
      current.summary={...current.summary,silences:{policy,evaluated,satisfied,violated,notEvaluated}};
      for(const result of practice.silenceMetrics.results){
        const key=`silence:${result.id}`;
        if(result.state==="pending"||result.state==="not-evaluated")continue;
        const previous=current.evidence.get(key);
        const attacks=result.violations.filter(item=>item.kind==="attack").length;
        const held=result.violations.filter(item=>item.kind==="held-key").length;
        const duration=Math.round(Math.max(0,...result.violations.map(item=>item.durationMs)));
        const label=result.state==="satisfied"?"Silencio escrito respetado según teclas MIDI físicas":`Silencio total escrito: ${attacks} ataques indebidos; ${held} teclas mantenidas. Duración máxima de infracción: ${duration} ms.`;
        if(previous?.label===label||!previous&&current.evidence.size>=1000)continue;
        current.evidence.set(key,{id:previous?.id??`${current.summary.id}:e${++current.evidenceSequence}`,attemptId:current.summary.id,kind:"silence",count:1,measure:result.measureIndex,expectedEventId:null,noteIds:[],midiNumbers:[...new Set(result.violations.map(v=>v.midi))],label});current.dirty=true;
      }
    }
    const inputSource=current.sources.size>1?"mixed":current.sources.values().next().value??current.summary.inputSource;
    const metrics=current.summary.metrics,hasRhythm=practice.mode==="rhythm"&&inputSource==="midi";
    const pending={chord:practice.mode==="learning"&&practice.lastResult?.type==="partial",durations:practice.mode==="rhythm"?current.pendingEventIndexes.size:0,acousticDelivery:!practice.completed&&inputSource!=="midi"&&this.clock()-current.lastAcousticAt<1000};
    const limitations=[...(practice.silenceMetrics?["Los silencios totales escritos se evalúan con teclas físicas MIDI, sin penalizar resonancia del pedal. Los descansos parciales de voz/mano y el micrófono no acreditan silencio acústico."]:[]),...(practice.mode==="rhythm"?["La puntuación de duración usa el sonido MIDI efectivo, incluido sustain; no demuestra por sí sola cuándo se soltó una tecla."]:[]),...(practice.mode==="learning"?["Espera evalúa notas; no acredita ritmo ni duración física. Llegar al final no demuestra una interpretación perfecta."]:[]),...(inputSource!=="midi"?["El micrófono es experimental. Una omisión o error puede proceder del detector; no se infieren pedal, dedos, postura, dinámica ni liberación física.","La confianza acústica es una medida heurística, no una probabilidad calibrada."]:[]),...(current.summary.uncertainObservations?["Las observaciones inciertas cuentan bloques de análisis, no ataques ni errores musicales."]:[]),...(current.summary.detailTruncated?["Detalle limitado; los contadores agregados conservan todos los eventos observados de este intento."]:[]),...(pending.chord?["Hay un acorde parcial pendiente; no se cuenta como omisión."]:[]),...(pending.durations?["Hay duraciones sonoras MIDI pendientes de cierre."]:[]),...(current.summary.status!=="completed"?["Es un intento parcial; lo que aún no se ha tocado no se atribuye como error en Espera."]:[]),"El tempo es el configurado y el tiempo activo es duración de práctica, no duración de cada tecla."];
    current.summary={...current.summary,inputSource,metrics:{...metrics,...(hasRhythm&&current.fullControllerRun?{rhythmSamples:practice.evaluations.reduce((n,e)=>n+(e.type==="missed"?e.midiNumbers.length:e.pitchResult==="correct"&&e.timingOffsetMs!==null?1:0),0),durationSamples:practice.durations.filter(e=>e.expectedDurationMs!==null).length+(metrics.missedNotes??0)}:{}),accuracy:attemptAccuracy(metrics),rhythmScore:hasRhythm&&current.fullControllerRun?practice.counters.rhythmScore:null,durationScore:hasRhythm&&current.fullControllerRun?practice.counters.durationScore:null},capabilities:{notes:true,rhythm:hasRhythm,keyDuration:hasRhythm,dynamics:false,pedal:false,acousticEstimate:inputSource!=="midi"},pending,limitations};
  }
  private tick():void {
    const current=this.current;if(!current)return;
    const now=this.clock(),delta=Math.max(0,now-current.lastClock);current.lastClock=now;
    if(current.summary.status==="completed"||current.summary.status==="interrupted")return;
    if(delta>0){current.summary={...current.summary,activeMs:current.summary.activeMs+(current.wasRunning?delta:0),pausedMs:current.summary.pausedMs+(!current.wasRunning?delta:0)};current.dirty=true;}
  }
  private readonly onAcousticFrame=(frame:AcousticFrame):void=>{
    const current=this.current;if(!current || !this.started || !this.visible || this.dependencies.input?.getSnapshot().kind!=="microphone" || !frame.calibrated || frame.evaluationPaused || !frame.uncertain)return;
    const identity=`${frame.generation}:${frame.sequence}`;if(identity===this.lastFrame)return;this.lastFrame=identity;
    current.summary={...current.summary,uncertainObservations:current.summary.uncertainObservations+1};current.dirty=true;
    // A counter in memory only: no React publication or storage work for each audio frame.
  };
  private meaningful(current:WorkingAttempt):boolean {return this.dependencies.explicitStarts===true || current.summary.metrics.attacks>0 || (current.summary.metrics.missedNotes??0)>0;}
  private materialize(current:WorkingAttempt):StoredAttempt {
    if(current.dirty){current.summary={...current.summary,revision:current.summary.revision+1,updatedAt:this.wall(),evidence:[...current.evidence.values()]};current.dirty=false;}
    return immutableCopy({summary:current.summary,events:current.events});
  }
  private closeCurrent(status:"partial"|"interrupted"="interrupted"):void {
    const current=this.current;if(!current)return;
    this.tick();
    const interruptedDurations=current.pendingEventIndexes.size;
    current.events=current.events.map(event=>event.durationResult==="pending"?{...event,durationResult:"not-evaluated" as const}:event);
    current.pendingEventIndexes.clear();
    current.summary={...current.summary,status:current.summary.status==="completed"?"completed":status,endedAt:current.summary.status==="completed"?current.summary.endedAt:this.wall(),pending:{...current.summary.pending,durations:0,acousticDelivery:false},metrics:{...current.summary.metrics,durationScore:interruptedDurations?null:current.summary.metrics.durationScore},limitations:interruptedDurations?[...current.summary.limitations,"Las duraciones pendientes al cerrar el intento no se evaluaron."]:current.summary.limitations};
    current.dirty=true;
    if(this.meaningful(current)){const item=this.materialize(current);this.retained.set(item.summary.id,item);this.writes.set(item.summary.id,item);}
    this.current=null;
  }
  private schedule():void {
    if(this.publishTimer!==null)return;
    this.publishTimer=setTimeout(()=>{this.publishTimer=null;void this.flush();},350);
  }
  async flush():Promise<void> {
    this.tick();
    if(this.current){this.refreshFacts(this.current,this.practiceSnapshot());if(this.meaningful(this.current)){const item=this.materialize(this.current);this.retained.set(item.summary.id,item);this.writes.set(item.summary.id,item);}}
    this.publish();
    const writes=[...this.writes.values()];this.writes.clear();
    this.persistence=this.persistence.then(async()=>{
      for(let index=0;index<writes.length;index++){
        const item=writes[index]!;
        try{await this.repository.save(item);}
        catch{
          for(const pending of writes.slice(index)){
            const newer=this.writes.get(pending.summary.id);
            if(!newer || newer.summary.revision<pending.summary.revision)this.writes.set(pending.summary.id,pending);
          }
          this.storageError();return;
        }
      }
    }).catch(()=>this.storageError());
    await this.persistence;
  }
  private publish():void {
    const entries=[...this.retained.values()].map(item=>item.summary).sort((a,b)=>b.startedAt-a.startedAt||b.updatedAt-a.updatedAt);
    this.snapshot={...this.snapshot,entries,activeId:this.current&&this.meaningful(this.current)?this.current.summary.id:null};
    for(const listener of this.listeners)listener();
  }
  private storageError():void {this.snapshot={...this.snapshot,error:"No pudimos guardar el historial local. La práctica continúa; conserva una copia cuando el almacenamiento vuelva a estar disponible."};this.publish();}
  snapshotForAnalysis(ids:readonly string[],noteNaming:AnalysisSnapshot["noteNaming"],showOctave:boolean,question?:string):Promise<AnalysisSnapshot> {
    if(this.preparing)return this.preparing;
    if(ids.length<1||ids.length>ANALYSIS_ATTEMPT_LIMIT||new Set(ids).size!==ids.length)return Promise.reject(new Error("Selecciona entre uno y tres intentos diferentes."));
    this.snapshot={...this.snapshot,preparingAnalysis:true};this.publish();
    this.preparing=(async()=>{
      await this.flush();
      const live=this.current&&ids.includes(this.current.summary.id)?this.current:null;
      const microphone=this.dependencies.input?.microphone.getSnapshot();
      const queuedAcoustic=this.dependencies.input?.getSnapshot().kind==="microphone" && microphone?.captureActive && microphone.queueDepth>0;
      // A block captured before the request may still be inside the worker. Give
      // it the existing delivery window; ambient queued blocks alone do not
      // prevent freezing a snapshot after that window.
      if(live&&(queuedAcoustic||live.summary.pending.acousticDelivery||live.summary.pending.durations>0||this.dependencies.learningController.getSnapshot().lastResult?.type==="correct"))await new Promise<void>(resolve=>setTimeout(resolve,this.dependencies.settleMs??1100));
      this.observe();await this.flush();
      const attempts:AttemptSummary[]=[];
      for(const id of ids){
        const item=this.retained.get(id)??await this.repository.get(id);
        if(!item || item.summary.metrics.attacks+(item.summary.metrics.missedNotes??0)+(item.summary.silences?.evaluated??0)===0)throw new Error("Practica primero para recibir feedback");
        if(item.summary.pending.acousticDelivery||item.summary.pending.durations>0)throw new Error("Espera a que termine el último ataque o suelta las teclas pendientes y vuelve a pedir feedback.");
        const evidence=[...item.summary.evidence].sort((a,b)=>rank(b)-rank(a)||a.id.localeCompare(b.id)).slice(0,ANALYSIS_EVIDENCE_LIMIT);
        attempts.push({...item.summary,evidence,limitations:evidence.length<item.summary.evidence.length?[...item.summary.limitations,"El análisis incluye las evidencias más relevantes; los contadores abarcan todo el intento."]:item.summary.limitations});
      }
      const relevant=[...this.retained.values()].map(item=>item.summary).filter(item=>item.scoreId===attempts[0]!.scoreId);
      if(!relevant.length)relevant.push(...attempts);
      if(question!==undefined&&attempts.length===1){
        const peers=relevant.filter(item=>item.id!==attempts[0]!.id&&comparableAttempts([attempts[0]!,item])).sort((a,b)=>b.startedAt-a.startedAt).slice(0,2);
        for(const peer of peers)attempts.push({...peer,evidence:[...peer.evidence].sort((a,b)=>rank(b)-rank(a)).slice(0,ANALYSIS_EVIDENCE_LIMIT)});
      }
      const context=question===undefined?undefined:{question:question.trim().slice(0,600),scoreId:attempts[0]!.scoreId,totalAttempts:relevant.length,activeMs:relevant.reduce((sum,item)=>sum+item.activeMs,0),activeDays:new Set(relevant.map(item=>new Date(item.startedAt).toLocaleDateString("en-CA"))).size,periodStart:Math.min(...relevant.map(item=>item.startedAt)),periodEnd:this.wall(),coverage:"Actividad local de esta canción en todo el historial conservado. Se adjuntan hasta tres intentos; los agregados no prueban mejora."};
      const snapshot:AnalysisSnapshot={schemaVersion:1,id:`analysis-${this.id()}`,createdAt:this.wall(),noteNaming,showOctave,attempts,comparable:comparableAttempts(attempts),...(context?{context}:{}),fingerprint:analysisFingerprint(attempts,noteNaming,showOctave,context)};
      return immutableCopy(snapshot);
    })().finally(()=>{this.preparing=null;this.snapshot={...this.snapshot,preparingAnalysis:false};this.publish();});
    return this.preparing;
  }
}
