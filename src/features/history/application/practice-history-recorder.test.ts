import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { buildExpectedTimeline } from "@/features/score/domain/expected-event";
import { INITIAL_PRACTICE_SNAPSHOT, type PracticeSnapshot } from "@/features/practice/application/practice-controller";
import { INITIAL_RHYTHM_PRACTICE_SNAPSHOT } from "@/features/practice/application/rhythm-practice-controller";
import { INITIAL_PRACTICE_RUNTIME_SNAPSHOT } from "@/features/practice/application/practice-runtime-controller";
import type { ScoreSessionSnapshot } from "@/features/score/application/score-session";
import type { PerformanceEvent } from "@/features/practice/domain/evaluation";
import { MemoryHistoryRepository } from "./history-storage";
import { PracticeHistoryRecorder, type HistoryRecorderDependencies } from "./practice-history-recorder";
import { analysisFingerprint, comparableAttempts, isStoredAttempt } from "../domain/practice-attempt";

class Source<T> {
  listeners=new Set<()=>void>();
  constructor(public value:T){}
  getSnapshot=()=>this.value;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  set(value:T){this.value=value;for(const listener of this.listeners)listener();}
}
const score=parseMusicXml(readFileSync('public/scores/do-re-mi.musicxml','utf8'),{sourceName:'do-re-mi.musicxml'});
const timeline=buildExpectedTimeline(score);
function performance(sequence:number,overrides:Partial<PerformanceEvent>={}):PerformanceEvent {
  const target=timeline[0]!;
  return {id:`p-${sequence}`,runId:'practice-1',sequence,generation:1,scoreId:score.id,expectedEventId:target.id,expectedNoteIds:[...target.noteIds],midiNumber:60,channel:0,velocity:80,classification:'correct',completesEvent:true,midiTimestamp:sequence*100,observedAt:sequence*100,evaluatedAt:sequence*100,latencyMs:0,practiceMode:'learning',rhythmEvaluationId:null,scoreNoteId:null,pitchResult:'correct',expectedOnsetMs:null,actualAttackMs:null,timingOffsetMs:null,timingResult:'not-evaluated',expectedDurationMs:null,physicalKeyDurationMs:null,effectiveSoundingDurationMs:null,durationResult:'not-evaluated',...overrides};
}
const cleanups:(()=>void)[]=[];
let globalIds=0;
async function setup(repository=new MemoryHistoryRepository(),input?:HistoryRecorderDependencies["input"],explicitStarts=false){
  let clock=0;
  const learning=new Source<PracticeSnapshot>({...INITIAL_PRACTICE_SNAPSHOT,runId:'practice-1',inputReady:true,midiConnected:true,canEvaluate:true,currentExpectedEventId:timeline[0]!.id,counters:{...INITIAL_PRACTICE_SNAPSHOT.counters,totalEvents:timeline.length}});
  const rhythm=new Source({...INITIAL_RHYTHM_PRACTICE_SNAPSHOT});
  const runtime=new Source({...INITIAL_PRACTICE_RUNTIME_SNAPSHOT,restoring:false});
  const session=new Source<ScoreSessionSnapshot>({status:'ready',document:{key:'built-in:do-re-mi',sourceName:'do-re-mi.musicxml',xml:'original fixture',score,timeline},selectedBuiltInId:'do-re-mi',requestedBuiltInId:null,visibleTimeline:timeline,range:null,position:{eventIndex:0,measureIndex:0,eventId:timeline[0]!.id,beat:timeline[0]!.beat,onsetBeats:timeline[0]!.onsetBeats},expectedEvent:timeline[0]!,navigationRevision:1,preferences:{zoom:100,viewMode:'score-keyboard',handFocus:'both'},importError:null,storageWarning:null,isPlaying:false,retryAvailable:false});
  const recorder=new PracticeHistoryRecorder({learningController:learning,rhythmController:rhythm,runtimeController:runtime,scoreSession:session,repository,explicitStarts,...(input?{input}:{}),now:()=>1_000_000+clock,monotonicNow:()=>clock,id:()=>`test-${++globalIds}`});
  recorder.setPracticeVisible(true);await recorder.start();cleanups.push(()=>recorder.stop());
  const advance=async(ms:number)=>{clock+=ms;await vi.advanceTimersByTimeAsync(ms);};
  const emit=(events:PerformanceEvent[])=>learning.set({...learning.value,performanceEvents:events,counters:{correctAttempts:events.filter(e=>e.classification==='correct').length,incorrectAttempts:events.filter(e=>e.classification!=='correct').length,extraNotes:events.filter(e=>e.classification==='extra').length,completedEvents:new Set(events.filter(e=>e.completesEvent).map(e=>e.expectedEventId)).size,totalEvents:timeline.length,accuracy:null}});
  return {recorder,repository,learning,rhythm,runtime,session,emit,advance};
}
beforeEach(()=>vi.useFakeTimers());
afterEach(async()=>{for(const close of cleanups.splice(0))close();await vi.runOnlyPendingTimersAsync();vi.useRealTimers();});

describe('local practice attempt journal',()=>{
  it('records one practice attempt with many attacks, exact source metrics, without writing on each event',async()=>{
    const h=await setup(),save=vi.spyOn(h.repository,'save');
    const events=[performance(1,{classification:'incorrect',pitchResult:'incorrect',completesEvent:false,midiNumber:62}),performance(2)];
    h.emit(events);expect(save).not.toHaveBeenCalled();
    await h.recorder.flush();
    const [attempt]=h.recorder.getSnapshot().entries;
    expect(attempt?.metrics).toMatchObject({attacks:2,correctAttacks:1,errorAttacks:1,completedEvents:1,accuracy:.5,missedNotes:null,rhythmScore:null});
    expect(attempt?.evidence.find(e=>e.kind==='incorrect')).toMatchObject({attemptId:attempt?.id,midiNumbers:[62],measure:0});
    expect(h.recorder.getSnapshot().entries).toHaveLength(1);
    const stored=await h.repository.get(attempt!.id);expect(isStoredAttempt(stored)).toBe(true);
  });
  it('keeps exact aggregate metrics after bounding event detail',async()=>{
    const h=await setup();h.emit(Array.from({length:230},(_,i)=>performance(i+1,{completesEvent:false})));
    await h.recorder.flush();const [item]=h.recorder.getSnapshot().entries;
    expect(item).toMatchObject({totalRecordedEvents:230,detailEventCount:200,detailTruncated:true});
    expect(item?.metrics.attacks).toBe(230);expect((await h.repository.get(item!.id))?.events).toHaveLength(200);
  });
  it('preserves completed automatic repetitions as distinct attempts even before the debounce fires',async()=>{
    const h=await setup();h.emit([performance(1)]);
    h.learning.set({...h.learning.value,completed:true,canEvaluate:false});
    h.learning.set({...h.learning.value,runId:'practice-2',completed:false,canEvaluate:true,performanceEvents:[],counters:{...INITIAL_PRACTICE_SNAPSHOT.counters,totalEvents:timeline.length}});
    h.emit([performance(1,{runId:'practice-2'})]);await h.recorder.flush();
    const entries=h.recorder.getSnapshot().entries;
    expect(entries).toHaveLength(2);expect(new Set(entries.map(e=>e.id)).size).toBe(2);
    expect(entries.find(e=>e.runId==='practice-1')?.status).toBe('completed');
    expect(entries.every(e=>e.metrics.attacks===1)).toBe(true);
  });
  it('splits tempo/hand changes without counting old attacks again',async()=>{
    const h=await setup();h.emit([performance(1)]);
    h.runtime.set({...h.runtime.value,preferences:{...h.runtime.value.preferences,speedPercent:50}});
    h.emit([performance(1),performance(2)]);await h.recorder.flush();
    expect(h.recorder.getSnapshot().entries).toHaveLength(2);
    expect(h.recorder.getSnapshot().entries.map(e=>e.metrics.attacks)).toEqual([1,1]);
    expect(comparableAttempts(h.recorder.getSnapshot().entries)).toBe(false);
  });
  it('counts active time only while practice is visible; pauses remain separate',async()=>{
    const h=await setup();h.emit([performance(1)]);await h.advance(1000);h.recorder.setPracticeVisible(false);
    await h.advance(500);await h.recorder.flush();
    expect(h.recorder.getSnapshot().entries[0]).toMatchObject({activeMs:1000,pausedMs:500,pauseCount:1,status:'paused'});
  });
  it('does not create analyzable history before there is measured evidence',async()=>{
    const h=await setup();await h.recorder.flush();expect(h.recorder.getSnapshot().entries).toHaveLength(0);
    await expect(h.recorder.snapshotForAnalysis(['missing'],'solfege',true)).rejects.toThrow('Practica primero');
  });
  it('freezes snapshots and keeps late results in their original attempt revision',async()=>{
    const h=await setup();h.emit([performance(1)]);h.learning.set({...h.learning.value,paused:true,canEvaluate:false});await h.recorder.flush();
    const id=h.recorder.getSnapshot().entries[0]!.id;
    const first=await h.recorder.snapshotForAnalysis([id],'solfege',true);
    h.emit([performance(1),performance(2,{classification:'extra',pitchResult:'extra',completesEvent:false,midiNumber:61})]);
    const next=await h.recorder.snapshotForAnalysis([id],'solfege',true);
    expect(first.attempts[0]!.metrics.attacks).toBe(1);expect(next.attempts[0]!.metrics.attacks).toBe(2);
    expect(next.attempts[0]!.revision).toBeGreaterThan(first.attempts[0]!.revision);expect(first.fingerprint).not.toBe(next.fingerprint);
    expect(Object.isFrozen(first.attempts[0]?.metrics)).toBe(true);expect(first.attempts[0]?.id).toBe(next.attempts[0]?.id);
  });
  it('waits for acoustic delivery without pausing and deduplicates preparation',async()=>{
    const h=await setup();h.learning.set({...h.learning.value,inputKind:'microphone'});
    h.emit([performance(1,{inputSource:'microphone',confidence:.9,velocity:null,channel:null,midiTimestamp:null})]);await h.recorder.flush();
    const id=h.recorder.getSnapshot().entries[0]!.id;
    const first=h.recorder.snapshotForAnalysis([id],'solfege',true),second=h.recorder.snapshotForAnalysis([id],'solfege',true);
    expect(first).toBe(second);expect(h.learning.value.paused).toBe(false);
    await h.advance(1200);const snapshot=await first;
    expect(snapshot.attempts[0]).toMatchObject({inputSource:'microphone',pending:{acousticDelivery:false},capabilities:{rhythm:false,keyDuration:false,acousticEstimate:true},acousticConfidence:{samples:1,mean:.9}});
  });
  it('leaves one source listener after Strict Mode start-stop-start and never calls fetch',async()=>{
    const fetch=vi.spyOn(globalThis,'fetch');const h=await setup();h.recorder.stop();await h.recorder.start();await h.recorder.start();
    expect(h.learning.listeners.size).toBe(1);expect(h.rhythm.listeners.size).toBe(1);expect(h.runtime.listeners.size).toBe(1);
    h.emit([performance(1)]);await h.recorder.flush();expect(fetch).not.toHaveBeenCalled();fetch.mockRestore();
  });
  it('retains incomplete chord expirations separately from musical attacks',async()=>{
    const h=await setup();h.emit([performance(1,{completesEvent:false})]);
    h.learning.set({...h.learning.value,chordExpirationCount:1,lastChordExpiration:{sequence:1,expectedEventId:timeline[0]!.id,missingMidiNumbers:[64,67]}});
    await h.recorder.flush();expect(h.recorder.getSnapshot().entries[0]?.metrics).toMatchObject({attacks:1,incompleteChords:1,completedEvents:0});
    expect(h.recorder.getSnapshot().entries[0]?.evidence.find(e=>e.kind==='incomplete-chord')?.midiNumbers).toEqual([64,67]);
  });
  it('keeps a score identity override bound to its document and limits analysis to three snapshots',async()=>{
    const h=await setup();h.recorder.setSongIdentity('personal-song',h.session.value.document!.key);h.emit([performance(1)]);await h.recorder.flush();
    expect(h.recorder.getSnapshot().entries[0]?.scoreId).toBe('personal-song');
    await expect(h.recorder.snapshotForAnalysis(['1','2','3','4'],'letters',false)).rejects.toThrow('tres');
    expect(analysisFingerprint(h.recorder.getSnapshot().entries,'solfege',true)).not.toBe(analysisFingerprint(h.recorder.getSnapshot().entries,'letters',true));
  });
  it('uses measured rhythm omissions in accuracy and waits for durations to close',async()=>{
    const h=await setup();
    h.runtime.set({...h.runtime.value,mode:'rhythm',preferences:{...h.runtime.value.preferences,mode:'rhythm'}});
    const attack=performance(1,{runId:'rhythm-1',practiceMode:'rhythm',durationResult:'pending',timingResult:'late',timingOffsetMs:80});
    h.rhythm.set({...h.rhythm.value,started:true,runId:'rhythm-1',status:'running',performanceEvents:[attack],evaluations:[{type:'missed',id:'m',expectedEventId:timeline[1]!.id,scoreNoteIds:[...timeline[1]!.noteIds],midiNumbers:[62],pitchResult:'missed',expectedOnsetMs:500,actualOnsetMs:null,timingOffsetMs:null,timingResult:'missed',durationResult:null}],counters:{...h.rhythm.value.counters,missedNotes:1,rhythmScore:.5,durationPending:1}});
    await h.recorder.flush();
    const entry=h.recorder.getSnapshot().entries[0]!;
    expect(entry.metrics).toMatchObject({attacks:1,missedNotes:1,accuracy:.5,late:1,rhythmScore:.5});
    expect(entry.pending.durations).toBe(1);
    h.rhythm.set({...h.rhythm.value,performanceEvents:[{...attack,durationResult:'ok',physicalKeyDurationMs:200,effectiveSoundingDurationMs:500}],counters:{...h.rhythm.value.counters,durationPending:0,durationScore:.8}});
    const analyzed=await h.recorder.snapshotForAnalysis([entry.id],'solfege',true);
    expect(analyzed.attempts[0]!.pending.durations).toBe(0);
    expect(analyzed.attempts[0]!.evidence.find(item=>item.kind==='duration')?.label).toContain('sonora MIDI');
    expect(analyzed.attempts[0]!.metrics.durationScore).toBe(.8);
  });
  it('keeps a requested acoustic snapshot attached to the original attempt after a score change',async()=>{
    const h=await setup();h.emit([performance(1,{inputSource:'microphone',confidence:.9,channel:null,velocity:null,midiTimestamp:null})]);await h.recorder.flush();
    const id=h.recorder.getSnapshot().entries[0]!.id;
    const pending=h.recorder.snapshotForAnalysis([id],'solfege',true);
    h.session.set({...h.session.value,document:{...h.session.value.document!,key:'another-song'}});
    h.learning.set({...h.learning.value,runId:'practice-2',performanceEvents:[]});
    await h.advance(1200);const snapshot=await pending;
    expect(snapshot.attempts[0]?.id).toBe(id);expect(snapshot.attempts[0]?.metrics.attacks).toBe(1);
  });
  it('retains failed closed-record writes and retries locally without a network call',async()=>{
    const h=await setup(),save=vi.spyOn(h.repository,'save').mockRejectedValueOnce(new Error('quota'));
    h.emit([performance(1)]);await h.recorder.flush();expect(h.recorder.getSnapshot().error).toContain('guardar');
    const oldId=h.recorder.getSnapshot().entries[0]!.id;
    h.learning.set({...h.learning.value,runId:'practice-2',performanceEvents:[]});
    await h.recorder.flush();expect(await h.repository.get(oldId)).not.toBeNull();expect(save).toHaveBeenCalledTimes(2);
  });
  it('recovers a previously interrupted session without inventing pending endings',async()=>{
    const h=await setup();h.emit([performance(1)]);await h.recorder.flush();
    const entry=(await h.repository.get(h.recorder.getSnapshot().entries[0]!.id))!;
    const repository=new MemoryHistoryRepository();
    await repository.save({...entry,summary:{...entry.summary,sessionId:'old-browser-session',status:'active',pending:{chord:true,durations:0,acousticDelivery:true}}});
    const resumed=await setup(repository);await resumed.recorder.flush();
    const recovered=resumed.recorder.getSnapshot().entries.find(item=>item.id===entry.summary.id)!;
    expect(recovered).toMatchObject({status:'interrupted',endedAt:null,pending:{chord:true,acousticDelivery:false}});
    expect(recovered.metrics).toEqual(entry.summary.metrics);
    expect(recovered.limitations.join(' ')).toContain('no se conoce su cierre');
    expect((await resumed.recorder.snapshotForAnalysis([recovered.id],'letters',false)).attempts[0]?.id).toBe(recovered.id);
  });

  it.each([false,true])('does not reassign stale controller attacks during loading, including identical music: %s',async(sameMusic)=>{
    const h=await setup();h.emit([performance(1)]);await h.recorder.flush();
    const oldId=h.recorder.getSnapshot().entries[0]!.id;
    h.session.set({...h.session.value,status:'fetching'});
    const nextScore=sameMusic?score:parseMusicXml(readFileSync('public/scores/do-mi-sol.musicxml','utf8'),{sourceName:'do-mi-sol.musicxml'});
    const nextTimeline=buildExpectedTimeline(nextScore);
    h.session.set({...h.session.value,status:'ready',document:{key:'new-document',sourceName:'next.musicxml',xml:'actual model fixture',score:nextScore,timeline:nextTimeline},selectedBuiltInId:'do-mi-sol',visibleTimeline:nextTimeline,expectedEvent:nextTimeline[0]!});
    // The old evaluated snapshot can be read during the ScoreSession notification.
    await h.recorder.flush();
    expect(h.recorder.getSnapshot().entries).toHaveLength(1);
    expect(h.recorder.getSnapshot().entries[0]?.id).toBe(oldId);
    h.learning.set({...h.learning.value,runId:'practice-2',performanceEvents:[]});await h.recorder.flush();
    expect(h.recorder.getSnapshot().entries).toHaveLength(1);
    expect(h.recorder.getSnapshot().activeId).toBeNull();
  });

  it('records evaluation policy and separates changed rhythm tolerance even without preceding attacks',async()=>{
    const h=await setup();
    h.runtime.set({...h.runtime.value,mode:'rhythm',preferences:{...h.runtime.value.preferences,mode:'rhythm'}});
    const missed={type:'missed' as const,id:'missed-1',expectedEventId:timeline[0]!.id,scoreNoteIds:[...timeline[0]!.noteIds],midiNumbers:[60],pitchResult:'missed' as const,expectedOnsetMs:0,actualOnsetMs:null,timingOffsetMs:null,timingResult:'missed' as const,durationResult:null};
    h.rhythm.set({...h.rhythm.value,started:true,runId:'rhythm-1',status:'running',evaluations:[missed],counters:{...h.rhythm.value.counters,missedNotes:1,rhythmScore:0}});
    await h.recorder.flush();
    expect(h.recorder.getSnapshot().entries[0]?.evaluationPolicy).toBe('rhythm-v1:normal');
    h.runtime.set({...h.runtime.value,preferences:{...h.runtime.value.preferences,timingPreset:'strict'}});
    h.rhythm.set({...h.rhythm.value,status:'completed',completed:true,evaluations:[missed,{...missed,id:'missed-2',expectedEventId:timeline[1]!.id,midiNumbers:[62]}],counters:{...h.rhythm.value.counters,missedNotes:2,rhythmScore:0}});
    await h.recorder.flush();
    const entries=h.recorder.getSnapshot().entries;
    expect(entries).toHaveLength(2);
    expect(entries.find(item=>item.evaluationPolicy==='rhythm-v1:normal')).toMatchObject({status:'interrupted',metrics:{attacks:0,missedNotes:1,rhythmScore:0}});
    expect(entries.find(item=>item.evaluationPolicy==='rhythm-v1:strict')).toMatchObject({status:'completed',metrics:{attacks:0,missedNotes:1,rhythmScore:null}});
    expect(comparableAttempts(entries)).toBe(false);
  });
  it('requires a known identical policy and full measured pass for comparisons',async()=>{
    const h=await setup();h.emit([performance(1)]);await h.recorder.flush();
    const entry=h.recorder.getSnapshot().entries[0]!;
    expect(entry.evaluationPolicy).toBe('notes-v1');
    const complete={...entry,status:'completed' as const,metrics:{...entry.metrics,completedEvents:entry.metrics.expectedEvents}};
    expect(comparableAttempts([complete,{...complete,id:'other'}])).toBe(true);
    const legacy={...complete};delete legacy.evaluationPolicy;
    expect(comparableAttempts([legacy,{...legacy,id:'other'}])).toBe(false);
    expect(comparableAttempts([complete,{...complete,id:'other',evaluationPolicy:'notes-v2'}])).toBe(false);
    const rhythm={...complete,mode:'rhythm' as const,evaluationPolicy:'rhythm-v1:normal',metrics:{...complete.metrics,completedEvents:0,rhythmScore:0}};
    expect(comparableAttempts([rhythm,{...rhythm,id:'other'}])).toBe(true);
    expect(comparableAttempts([rhythm,{...rhythm,id:'partial',metrics:{...rhythm.metrics,rhythmScore:null}}])).toBe(false);
  });
  it('closes pending durations when leaving a completed run without inventing releases',async()=>{
    const h=await setup();
    h.runtime.set({...h.runtime.value,mode:'rhythm',preferences:{...h.runtime.value.preferences,mode:'rhythm'}});
    const attack=performance(1,{runId:'rhythm-1',practiceMode:'rhythm',durationResult:'pending'});
    h.rhythm.set({...h.rhythm.value,started:true,runId:'rhythm-1',status:'completed',completed:true,performanceEvents:[attack],counters:{...h.rhythm.value.counters,rhythmScore:1,durationPending:1}});
    await h.recorder.flush();const id=h.recorder.getSnapshot().entries[0]!.id;
    expect(h.recorder.getSnapshot().entries[0]?.pending.durations).toBe(1);
    h.session.set({...h.session.value,status:'fetching'});await h.recorder.flush();
    const stored=(await h.repository.get(id))!;
    expect(stored.summary).toMatchObject({status:'completed',pending:{durations:0},metrics:{durationScore:null}});
    expect(stored.events[0]).toMatchObject({durationResult:'not-evaluated',physicalKeyDurationMs:null,effectiveSoundingDurationMs:null});
    expect((await h.recorder.snapshotForAnalysis([id],'solfege',true)).attempts[0]?.id).toBe(id);
  });
  it('recovers completed records with unfinished durations after a browser reload',async()=>{
    const h=await setup();
    h.runtime.set({...h.runtime.value,mode:'rhythm',preferences:{...h.runtime.value.preferences,mode:'rhythm'}});
    h.rhythm.set({...h.rhythm.value,started:true,runId:'rhythm-1',status:'completed',completed:true,performanceEvents:[performance(1,{runId:'rhythm-1',practiceMode:'rhythm',durationResult:'pending'})]});
    await h.recorder.flush();const stored=(await h.repository.get(h.recorder.getSnapshot().entries[0]!.id))!;
    const repository=new MemoryHistoryRepository();await repository.save(stored);
    const resumed=await setup(repository);await resumed.recorder.flush();
    const recovered=(await repository.get(stored.summary.id))!;
    expect(recovered.summary).toMatchObject({status:'completed',pending:{durations:0},metrics:{durationScore:null}});
    expect(recovered.events[0]?.durationResult).toBe('not-evaluated');
    expect((await resumed.recorder.snapshotForAnalysis([stored.summary.id],'letters',false)).attempts[0]?.id).toBe(stored.summary.id);
  });
  it('does not reuse stale rhythm omissions when an identical score is loaded with a new identity',async()=>{
    const h=await setup();
    h.runtime.set({...h.runtime.value,mode:'rhythm',preferences:{...h.runtime.value.preferences,mode:'rhythm'}});
    const missed={type:'missed' as const,id:'missed',expectedEventId:timeline[0]!.id,scoreNoteIds:[...timeline[0]!.noteIds],midiNumbers:[60],pitchResult:'missed' as const,expectedOnsetMs:0,actualOnsetMs:null,timingOffsetMs:null,timingResult:'missed' as const,durationResult:null};
    h.rhythm.set({...h.rhythm.value,started:true,runId:'rhythm-1',status:'running',evaluations:[missed]});
    await h.recorder.flush();const oldId=h.recorder.getSnapshot().entries[0]!.id;
    h.session.set({...h.session.value,status:'fetching'});
    h.session.set({...h.session.value,status:'ready',document:{...h.session.value.document!,key:'another-document'}});
    await h.recorder.flush();
    expect(h.recorder.getSnapshot().entries).toHaveLength(1);
    expect(h.recorder.getSnapshot().entries[0]?.id).toBe(oldId);
    expect(h.recorder.getSnapshot().activeId).toBeNull();
  });
  it('waits for a queued acoustic block even when the previous incorrect attack is old',async()=>{
    const input={getSnapshot:()=>({kind:'microphone'}),microphone:{subscribeFrames:()=>()=>{},getSnapshot:()=>({captureActive:true,queueDepth:1})}} as unknown as HistoryRecorderDependencies['input'];
    const h=await setup(new MemoryHistoryRepository(),input);
    h.learning.set({...h.learning.value,inputKind:'microphone'});
    const wrong=performance(1,{inputSource:'microphone',classification:'incorrect',pitchResult:'incorrect',completesEvent:false,confidence:.9,velocity:null,channel:null,midiTimestamp:null});
    h.emit([wrong]);await h.advance(2000);await h.recorder.flush();
    const id=h.recorder.getSnapshot().entries[0]!.id;
    let resolved=false;
    const pending=h.recorder.snapshotForAnalysis([id],'solfege',true).then(value=>{resolved=true;return value;});
    await h.advance(100);expect(resolved).toBe(false);
    h.emit([wrong,performance(2,{inputSource:'microphone',confidence:.9,velocity:null,channel:null,midiTimestamp:null})]);
    await h.advance(1200);
    expect((await pending).attempts[0]?.metrics.attacks).toBe(2);
    expect(h.learning.value.paused).toBe(false);
  });

});

it("creates summaries only for explicitly begun attempts, not a source transition",async()=>{
 const h=await setup(new MemoryHistoryRepository(),undefined,true);await h.recorder.flush();expect(h.recorder.getSnapshot().entries).toHaveLength(0);
 h.learning.set({...h.learning.value,attemptArmed:true});h.recorder.beginAttempt();h.emit([performance(1)]);await h.recorder.flush();expect(h.recorder.getSnapshot().entries).toHaveLength(1);
 h.learning.set({...h.learning.value,attemptArmed:false,canEvaluate:false,runId:"practice-2",performanceEvents:[]});await h.recorder.flush();expect(h.recorder.getSnapshot().entries).toHaveLength(1);expect(h.recorder.getSnapshot().entries[0]?.status).toBe("interrupted");
 h.recorder.endAttempt();h.learning.set({...h.learning.value,attemptArmed:true});h.recorder.beginAttempt();await h.recorder.flush();expect(h.recorder.getSnapshot().entries).toHaveLength(2);
});
