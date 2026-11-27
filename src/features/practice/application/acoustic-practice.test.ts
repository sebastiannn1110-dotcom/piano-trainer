import {createElement} from "react";
import {render,cleanup} from "@testing-library/react";
import {PracticeStatus} from "../ui/practice-status";
import {readFileSync} from "node:fs";
import {afterEach,describe,it,expect,vi} from "vitest";
import {MidiController} from "@/features/midi/application/midi-controller";
import {FakeMidiGateway} from "@/features/midi/infrastructure";
import {MemorySettingsRepository} from "@/core/storage/settings-repository";
import {ScoreSession} from "@/features/score/application/score-session";
import {MemoryScorePreferencesRepository} from "@/features/score/application/score-preferences";
import {parseMusicXml} from "@/features/score/infrastructure/musicxml-parser";
import {PracticeController} from "./practice-controller";
import {MICROPHONE_CAPABILITIES,type MusicalInputSnapshot,type MusicalInputEvent,type AcousticAttack} from "@/features/input/domain/musical-input";
class AcousticSource {
  state:MusicalInputSnapshot={kind:"microphone",ready:true,generation:1,capabilities:MICROPHONE_CAPABILITIES};
  listeners=new Set<()=>void>();events=new Set<(e:MusicalInputEvent)=>void>();
  getSnapshot=()=>this.state;
  subscribe=(l:()=>void)=>{this.listeners.add(l);return()=>{this.listeners.delete(l);};};
  subscribeToEvents=(l:(e:MusicalInputEvent)=>void)=>{this.events.add(l);return()=>{this.events.delete(l);};};
  change(patch:Partial<MusicalInputSnapshot>){this.state={...this.state,...patch};this.listeners.forEach(l=>l());}
  frame(notes:number[],id=String(++this.sequence),confidence=.98,observationId=id,timing?:{capturedAtMs:number;observedAtMs?:number}){const attacks:AcousticAttack[]=notes.map(midi=>({id:`${id}:${midi}`,observationId,midi,confidence,capturedAtMs:timing?.capturedAtMs??performance.now(),observedAtMs:timing?.observedAtMs??performance.now()+10,generation:this.state.generation}));this.events.forEach(l=>l({source:"microphone",generation:this.state.generation,sequence:this.sequence,attacks}));}
  sequence=0;
}
const cleanups:(()=>void)[]=[];
afterEach(()=>{cleanup();cleanups.splice(0).forEach(f=>f());vi.useRealTimers();});
async function setup(song="do-re-mi",fixtureName=song) {
  vi.useFakeTimers();
  const midi=new MidiController(new FakeMidiGateway(),new MemorySettingsRepository());
  const source=new AcousticSource();
  const score=new ScoreSession({preferences:new MemoryScorePreferencesRepository(),parse:(xml,name)=>parseMusicXml(xml,{sourceName:name}),readFile:async f=>f.text(),loadBuiltIn:async ()=>readFileSync(`public/scores/${fixtureName}.musicxml`,"utf8")});
  await score.start();await score.loadBuiltIn(song);
  const keyboard={setExpectedNotes:vi.fn(),setEvaluationFeedback:vi.fn()};
  const practice=new PracticeController({midiController:midi,musicalInput:source,scoreSession:score,keyboard});practice.start();practice.setRendererReady(true);practice.setPaused(false);
  cleanups.push(()=>{practice.stop();score.stop();});
  return {midi,source,score,practice,keyboard};
}
describe("Acoustic attacks in the shared real score/evaluator",()=>{
  it("counts a confident wrong note and correct Do/Re/Mi without MIDI capability",async()=>{
    const {source,score,practice}=await setup();const first=score.getSnapshot().position?.eventIndex;
    source.frame([61]);expect(score.getSnapshot().position?.eventIndex).toBe(first);expect(practice.getSnapshot().counters.incorrectAttempts).toBe(1);
    source.frame([60]);vi.advanceTimersByTime(250);expect(score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    source.frame([62]);vi.advanceTimersByTime(250);source.frame([64]);vi.advanceTimersByTime(250);
    expect(practice.getSnapshot().counters.completedEvents).toBe(3);
    expect(practice.getSnapshot().midiConnected).toBe(false);expect(practice.getSnapshot().inputReady).toBe(true);
    const event=practice.getSnapshot().performanceEvents[0]!;expect(event.inputSource).toBe("microphone");expect(event.velocity).toBeNull();expect(event.channel).toBeNull();expect(event.midiTimestamp).toBeNull();
  });
  it("does not score uncertain, repeated identities or paused attacks",async()=>{
    const {source,practice}=await setup();source.frame([60],"weak",.5);expect(practice.getSnapshot().performanceEvents.length).toBe(0);
    practice.setPaused(true);source.frame([60],"held");practice.setPaused(false);source.frame([60],"held");expect(practice.getSnapshot().performanceEvents.length).toBe(0);
    source.frame([60],"new");source.frame([60],"new");expect(practice.getSnapshot().counters.correctAttempts).toBe(1);
  });
  it("one simultaneous observation cannot complete successive monophonic targets",async()=>{
    const {source,score,practice}=await setup();source.frame([60,62,64]);vi.advanceTimersByTime(250);
    expect(score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);expect(practice.getSnapshot().counters.completedEvents).toBe(1);expect(practice.getSnapshot().counters.incorrectAttempts).toBe(2);
  });
  it("binds late voices of one acoustic onset to one target across Worker frames",async()=>{
    const {source,score,practice}=await setup();
    source.frame([60],"do",.98,"same-onset");
    source.frame([62],"late-re",.98,"same-onset");
    vi.advanceTimersByTime(250);
    expect(score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    source.frame([64],"later-mi",.98,"same-onset");
    expect(practice.getSnapshot().counters.completedEvents).toBe(1);
    source.frame([62],"new-re",.98,"new-onset");vi.advanceTimersByTime(250);
    expect(score.getSnapshot().expectedEvent?.midiNumbers).toEqual([64]);
  });
  it("accepts late chord voices from the same onset while its target is still partial",async()=>{
    const {source,score,practice}=await setup("do-mi-sol");const notes=score.getSnapshot().expectedEvent!.midiNumbers;
    source.frame([notes[0]!],"first",.98,"chord-onset");source.frame(notes.slice(1),"late",.98,"chord-onset");
    expect(practice.getSnapshot().counters.completedEvents).toBe(1);
  });
  it("waits for partial chords, then completes without forcing a visual wait",async()=>{
    const {source,score,practice}=await setup("do-mi-sol");
    const target=score.getSnapshot().expectedEvent!;expect(target.midiNumbers.length).toBeGreaterThan(1);
    source.frame([target.midiNumbers[0]!]);expect(practice.getSnapshot().lastResult?.type).toBe("partial");
    expect(score.getSnapshot().expectedEvent?.id).toBe(target.id);
    source.frame(target.midiNumbers.slice(1));expect(practice.getSnapshot().lastResult?.type).toBe("correct");
    expect(practice.getSnapshot().counters.completedEvents).toBe(1);
  });
  it("switching source pauses and clears only a partial chord, keeping counters and score position",async()=>{
    const {source,score,practice}=await setup("do-mi-sol");const target=score.getSnapshot().expectedEvent!;
    source.frame([target.midiNumbers[0]!]);const counters=practice.getSnapshot().counters;
    source.change({generation:2,kind:"midi",ready:true});
    expect(practice.getSnapshot().paused).toBe(true);expect(practice.getSnapshot().lastResult).toBeNull();expect(practice.getSnapshot().counters).toEqual(counters);expect(score.getSnapshot().expectedEvent?.id).toBe(target.id);
    vi.advanceTimersByTime(3000);expect(practice.getSnapshot().counters).toEqual(counters);
  });
  it("keeps a confirmed pending advance across a source switch",async()=>{
    const {source,score,practice}=await setup();source.frame([60]);source.change({generation:2,kind:"midi",ready:true});vi.advanceTimersByTime(250);
    expect(score.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);expect(practice.getSnapshot().counters.completedEvents).toBe(1);
    practice.setPaused(false);expect(score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
  });
});


describe("Late acoustic extras retain their original musical target",()=>{
  it("records an extra before auto-advance once without losing the confirmed result",async()=>{
    const {source,score,practice,keyboard}=await setup();const original=score.getSnapshot().expectedEvent!;
    source.frame([60],"do",.98,"onset-a");
    const accepted=practice.getSnapshot().lastResult;
    source.frame([62],"extra-re",.98,"onset-a");source.frame([62],"extra-re",.98,"onset-a");source.frame([62],"same-pitch-another-id",.98,"onset-a");
    const state=practice.getSnapshot();
    expect(state.lastResult).toBe(accepted);expect(state.counters).toMatchObject({correctAttempts:1,incorrectAttempts:1,extraNotes:1,completedEvents:1});
    expect(state.hasIncorrectScoreFeedback).toBe(false);expect(state.incorrectMidiNumbers).toEqual([62]);
    expect(keyboard.setEvaluationFeedback).toHaveBeenLastCalledWith([60],[62]);
    expect(state.performanceEvents.at(-1)).toMatchObject({expectedEventId:original.id,generation:accepted!.generation,runId:state.runId,classification:"extra",inputSource:"microphone",channel:null,velocity:null,midiTimestamp:null,scoreNoteId:null,completesEvent:false,durationResult:"not-evaluated"});
    const ui=render(createElement(PracticeStatus,{controller:practice,compact:true}));
    expect(ui.getByText(/Nota adicional detectada en el ataque anterior: Re/)).toBeInTheDocument();ui.unmount();
    vi.advanceTimersByTime(250);
    expect(score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);expect(practice.getSnapshot().historicalExtra?.midiNumber).toBe(62);
    vi.advanceTimersByTime(251);expect(practice.getSnapshot().historicalExtra).toBeNull();expect(practice.getSnapshot().incorrectMidiNumbers).toEqual([]);
  });
  it("records an extra after auto-advance against the old target without satisfying the new one",async()=>{
    const {source,score,practice}=await setup();const original=score.getSnapshot().expectedEvent!;
    source.frame([60],"do",.98,"onset-a");vi.advanceTimersByTime(250);
    const next=score.getSnapshot().expectedEvent!;
    source.frame([62],"late-re",.98,"onset-a");
    expect(score.getSnapshot().expectedEvent?.id).toBe(next.id);expect(practice.getSnapshot().counters.completedEvents).toBe(1);
    expect(practice.getSnapshot().performanceEvents.at(-1)?.expectedEventId).toBe(original.id);
    source.frame([62],"intentional-re",.98,"onset-b");vi.advanceTimersByTime(250);
    expect(score.getSnapshot().expectedEvent?.midiNumbers).toEqual([64]);expect(practice.getSnapshot().counters).toMatchObject({correctAttempts:2,incorrectAttempts:1});
  });
  it("does not reset the new target's partial chord when recording a historical extra",async()=>{
    const {source,score,practice}=await setup("do-mi-sol","grand-staff");const original=score.getSnapshot().expectedEvent!;
    source.frame([...original.midiNumbers],"chord-one",.98,"onset-a");vi.advanceTimersByTime(250);
    const next=score.getSnapshot().expectedEvent!;expect(next.midiNumbers.length).toBeGreaterThan(1);
    source.frame([next.midiNumbers[0]!],"partial-next",.98,"onset-b");
    const partial=practice.getSnapshot().lastResult;expect(partial?.type).toBe("partial");
    source.frame([61],"extra-old",.98,"onset-a");expect(practice.getSnapshot().lastResult).toBe(partial);
    source.frame(next.midiNumbers.slice(1),"finish-next",.98,"onset-b");
    expect(practice.getSnapshot().counters.completedEvents).toBe(2);expect(practice.getSnapshot().counters.extraNotes).toBe(1);
  });
  it("ignores late extras after pause, source switch, manual navigation or restart",async()=>{
    for(const action of ["pause","source","navigate","restart"]){
      const {source,score,practice}=await setup();source.frame([60],"do",.98,"onset-a");
      if(action==="pause"){practice.setPaused(true);source.frame([62],"while-paused",.98,"onset-a");practice.setPaused(false);}
      else if(action==="source"){source.change({generation:2,kind:"midi",ready:true});source.change({generation:1,kind:"microphone",ready:true});practice.setPaused(false);}
      else if(action==="navigate")score.goToExpectedEventIndex(2);
      else practice.restartExercise();
      const count=practice.getSnapshot().performanceEvents.length;
      source.frame([62],"late-extra",.98,"onset-a");
      expect(practice.getSnapshot().performanceEvents.length).toBe(count);expect(practice.getSnapshot().historicalExtra).toBeNull();
    }
  });
  it("ignores late extras after a completed pass and after automatic repetition",async()=>{
    for(const repeat of [false,true]){
      const {source,score,practice}=await setup();const last=score.getSnapshot().visibleTimeline.length-1;
      score.goToExpectedEventIndex(last);practice.setRepeat(repeat);
      const notes=[...score.getSnapshot().expectedEvent!.midiNumbers];source.frame(notes,"final",.98,"final-onset");vi.advanceTimersByTime(250);
      const count=practice.getSnapshot().performanceEvents.length;const position=score.getSnapshot().position;
      source.frame([61],"late-after-final",.98,"final-onset");
      expect(practice.getSnapshot().performanceEvents.length).toBe(count);expect(score.getSnapshot().position).toEqual(position);expect(practice.getSnapshot().historicalExtra).toBeNull();
    }
  });
  it("allows delayed delivery inside the captured chord window and rejects capture beyond 800ms",async()=>{
    for(const capturedDelay of [609,801]){
      const {source,score,practice}=await setup("do-mi-sol");const target=score.getSnapshot().expectedEvent!,at=performance.now();
      source.frame([target.midiNumbers[0]!],"first",.98,"same-onset",{capturedAtMs:at,observedAtMs:at});
      vi.advanceTimersByTime(810);
      expect(practice.getSnapshot().lastResult?.type).toBe("partial");
      source.frame(target.midiNumbers.slice(1),"delayed",.98,"same-onset",{capturedAtMs:at+capturedDelay,observedAtMs:performance.now()});
      expect(practice.getSnapshot().counters.completedEvents).toBe(capturedDelay===609?1:0);
      if(capturedDelay===801)expect(practice.getSnapshot().lastResult?.type).toBe("partial");
    }
  });
});
