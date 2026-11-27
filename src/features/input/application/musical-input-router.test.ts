import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INITIAL_MIDI_SNAPSHOT, type MidiSnapshot } from "@/features/midi/application/midi-controller";
import { createInitialMidiPerformanceState, parseMidiMessage, reduceMidiPerformanceState, type MidiEvent } from "@/features/midi/domain";
import { MicrophoneController } from "@/features/microphone/application/microphone-controller";
import type { AcousticFrame, MicrophoneSnapshot } from "@/features/microphone/application/types";
import type { MusicalInputEvent } from "../domain/musical-input";
import { INPUT_PREFERENCE_KEY, MusicalInputRouter } from "./musical-input-router";

/** Only the I/O devices are simulated; all routing and validation below use the real router. */
class MidiDevice {
  snapshot: MidiSnapshot = {...INITIAL_MIDI_SNAPSHOT, status:"connected", listenerActive:true, activeInput:{id:"nux",name:"Digital Piano",manufacturer:"DREAM S.A.S.",state:"connected",connection:"open",isNuxNpk10:true}};
  performance = createInitialMidiPerformanceState();
  listeners = new Set<()=>void>();
  events = new Set<(event:MidiEvent)=>void>();
  getSnapshot = () => this.snapshot;
  getPerformanceStateSnapshot = () => this.performance;
  subscribe = (listener:()=>void) => {this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  subscribeToEvents = (listener:(event:MidiEvent)=>void) => {this.events.add(listener);return()=>{this.events.delete(listener);};};
  emit(bytes:number[]) {
    const event = parseMidiMessage({data:bytes,timestamp:1000,observedAt:1001})!;
    this.performance = reduceMidiPerformanceState(this.performance,event);
    this.events.forEach(listener=>listener(event));
    return event;
  }
  patch(patch:Partial<MidiSnapshot>) {this.snapshot={...this.snapshot,...patch};this.listeners.forEach(listener=>listener());}
}
class AcousticDevice extends MicrophoneController {
  value:MicrophoneSnapshot = this.getServerSnapshot();
  changeListeners = new Set<()=>void>();
  observationListeners = new Set<(frame:AcousticFrame)=>void>();
  override getSnapshot = () => this.value;
  override subscribe = (listener:()=>void) => {this.changeListeners.add(listener);return()=>{this.changeListeners.delete(listener);};};
  override subscribeFrames = (listener:(frame:AcousticFrame)=>void) => {this.observationListeners.add(listener);return()=>{this.observationListeners.delete(listener);};};
  override start = vi.fn(async()=>{this.patch({status:"preparing",generation:this.value.generation+1,captureGeneration:this.value.captureGeneration+1});});
  override stop = vi.fn(()=>{this.patch({status:"disabled",captureActive:false,generation:this.value.generation+1});});
  override setEvaluationPaused = vi.fn((paused:boolean)=>{this.patch({evaluationPaused:paused});});
  patch(patch:Partial<MicrophoneSnapshot>) {this.value={...this.value,...patch};this.changeListeners.forEach(listener=>listener());}
  ready() {this.patch({status:"listening",calibrationPhase:"ready",captureActive:true,evaluationPaused:false});}
  emit(sequence:number,id:string,midi=60,patch:Partial<AcousticFrame>={}) {
    const frame:AcousticFrame = {source:"microphone",generation:this.value.generation,captureGeneration:this.value.captureGeneration,sequence,observedAtMs:1200,captureEndAtMs:1150,pitches:[{midi,confidence:.95}],attacks:[{id,midi,confidence:.95,audioTime:1,capturedAtMs:1000}],uncertain:false,evaluationPaused:this.value.evaluationPaused,calibrated:this.value.calibrationPhase==="ready",rms:.02,peak:.1,...patch};
    this.observationListeners.forEach(listener=>listener(frame));
    return frame;
  }
}
const routers:MusicalInputRouter[]=[];
function setup() {
  const midi=new MidiDevice();const microphone=new AcousticDevice();const router=new MusicalInputRouter(midi,microphone);routers.push(router);
  const events:MusicalInputEvent[]=[];router.subscribeToEvents(event=>events.push(event));
  return {midi,microphone,router,events};
}
beforeEach(()=>localStorage.clear());
afterEach(()=>{routers.splice(0).forEach(router=>router.stop());vi.restoreAllMocks();});

describe("shared musical input routing",()=>{
  it("restores a microphone preference without requesting permission or starting capture",()=>{
    localStorage.setItem(INPUT_PREFERENCE_KEY,"microphone");const h=setup();const changed=vi.fn();h.router.subscribe(changed);h.router.start();h.router.start();
    expect(changed).toHaveBeenCalledOnce();
    expect(h.router.getSnapshot()).toMatchObject({kind:"microphone",ready:false});expect(h.microphone.start).not.toHaveBeenCalled();
    expect(h.midi.listeners.size).toBe(1);expect(h.midi.events.size).toBe(1);expect(h.microphone.observationListeners.size).toBe(1);
    expect(h.router.getSnapshot().capabilities).toEqual({physicalRelease:false,velocity:false,pedal:false,timing:false});
  });
  it("starts capture only explicitly and keeps MIDI independently connected",async()=>{
    const h=setup();h.router.start();h.router.selectSource("microphone");expect(h.microphone.start).not.toHaveBeenCalled();expect(h.midi.getSnapshot().activeInput?.connection).toBe("open");
    await h.router.startMicrophone();expect(h.microphone.start).toHaveBeenCalledOnce();expect(h.router.getSnapshot().ready).toBe(false);
    h.microphone.ready();expect(h.router.getSnapshot().ready).toBe(true);h.router.stopMicrophone();expect(h.router.getSnapshot().ready).toBe(false);expect(h.midi.getSnapshot().listenerActive).toBe(true);
  });
  it("requires real input readiness and calibration, while a live quiet microphone remains usable",()=>{
    const h=setup();h.router.start();h.midi.patch({listenerActive:false});expect(h.router.getSnapshot().ready).toBe(false);
    h.midi.patch({listenerActive:true,activeInput:{...h.midi.snapshot.activeInput!,connection:"closed"}});expect(h.router.getSnapshot().ready).toBe(false);
    h.router.selectSource("microphone");h.microphone.patch({status:"listening",captureActive:false,calibrationPhase:"ready"});expect(h.router.getSnapshot().ready).toBe(false);
    h.microphone.patch({status:"calibrating",captureActive:true,calibrationPhase:"notes"});expect(h.router.getSnapshot().ready).toBe(false);
    h.microphone.ready();h.microphone.patch({status:"insufficient"});expect(h.router.getSnapshot().ready).toBe(true);
    h.microphone.patch({status:"interrupted",captureActive:false});expect(h.router.getSnapshot().ready).toBe(false);
  });
  it("keeps held MIDI notes blocked across a source switch until their own channel receives release",()=>{
    const h=setup();h.midi.emit([0x90,60,90]);h.midi.emit([0x92,60,90]);h.router.start();h.midi.emit([0x90,60,95]);expect(h.events).toHaveLength(0);
    h.router.selectSource("microphone");h.midi.emit([0x90,62,90]);expect(h.events).toHaveLength(0);
    h.router.selectSource("midi");h.midi.emit([0x90,60,95]);h.midi.emit([0x92,60,95]);expect(h.events).toHaveLength(0);
    h.midi.emit([0x80,60,0]);h.midi.emit([0x90,60,95]);h.midi.emit([0x92,60,95]);
    const ons=h.events.filter(event=>event.source==="midi"&&event.event.type==="note-on");expect(ons).toHaveLength(1);expect(ons[0]).toMatchObject({source:"midi",event:{channel:0,note:60}});
    expect(h.microphone.stop).toHaveBeenCalledOnce();
  });
  it("unblocks held notes on their channel All Notes Off and system reset, preserving All Sound Off semantics",()=>{
    const h=setup();h.midi.emit([0x90,60,90]);h.midi.emit([0x92,60,90]);h.router.start();
    h.midi.emit([0xB0,120,0]);h.midi.emit([0x90,60,90]);
    expect(h.events.filter(event=>event.source==="midi"&&event.event.type==="note-on")).toHaveLength(0);
    h.midi.emit([0xB0,123,0]);h.midi.emit([0x90,60,90]);h.midi.emit([0x92,60,90]);
    expect(h.events.filter(event=>event.source==="midi"&&event.event.type==="note-on")).toHaveLength(1);
    h.midi.emit([0xFF]);h.midi.emit([0x92,60,90]);
    const ons=h.events.filter(event=>event.source==="midi"&&event.event.type==="note-on");
    expect(ons).toHaveLength(2);expect(ons[1]).toMatchObject({source:"midi",event:{channel:2,note:60}});
  });
  it("does not carry a held-note gate into a reconnected MIDI port",()=>{
    const h=setup();h.midi.emit([0x90,60,90]);h.router.start();
    const input=h.midi.snapshot.activeInput!;
    h.midi.performance=createInitialMidiPerformanceState();
    h.midi.patch({status:"disconnected",activeInput:null,listenerActive:false});
    h.midi.patch({status:"connected",activeInput:input,listenerActive:true});
    h.midi.emit([0x90,60,90]);
    expect(h.events.filter(event=>event.source==="midi"&&event.event.type==="note-on")).toHaveLength(1);
  });
  it("preserves physical Note Off, sustain and timing without reinterpreting them as acoustic estimates",()=>{
    const h=setup();h.router.start();const on=h.midi.emit([0x90,60,75]);const pedal=h.midi.emit([0xB0,64,127]);const off=h.midi.emit([0x80,60,42]);
    expect(h.events).toEqual([on,pedal,off].map(event=>({source:"midi",generation:0,event})));
    expect(h.router.getSnapshot().capabilities).toEqual({physicalRelease:true,velocity:true,pedal:true,timing:true});
  });
  it("accepts distinct attacks in frames sharing a block sequence, and rejects duplicates, obsolete sequences and epochs",()=>{
    const h=setup();h.router.start();h.router.selectSource("microphone");h.microphone.ready();
    h.microphone.emit(4,"a",60);h.microphone.emit(4,"b",64);h.microphone.emit(4,"a",60);h.microphone.emit(3,"older",67);h.microphone.emit(5,"epoch-old",67,{generation:-1});
    expect(h.events).toHaveLength(2);expect(h.events.map(event=>event.source==="microphone"?event.attacks[0]!.midi:null)).toEqual([60,64]);
    const sourceGeneration=h.router.getSnapshot().generation;
    h.microphone.patch({generation:5});h.microphone.emit(1,"new",67);expect(h.events).toHaveLength(3);expect(h.router.getSnapshot().generation).toBe(sourceGeneration);
    h.router.selectSource("midi");h.microphone.emit(2,"after-switch",69);expect(h.events).toHaveLength(3);
  });
  it("consumes attacks during pause, uncertainty and calibration so none are replayed on resume",()=>{
    const h=setup();h.router.start();h.router.selectSource("microphone");h.microphone.ready();
    for(const [sequence,id,patch] of [[1,"paused",{evaluationPaused:true}],[2,"uncertain",{uncertain:true}],[3,"calibration",{calibrated:false}]] as const){h.microphone.emit(sequence,id,60,patch);h.microphone.emit(sequence,id);}
    expect(h.events).toHaveLength(0);h.microphone.emit(4,"fresh",62);expect(h.events).toHaveLength(1);
    expect(h.microphone.start).not.toHaveBeenCalled();expect(h.microphone.stop).not.toHaveBeenCalled();
  });
  it("rejects unreliable, out-of-range, stale and future attacks without manufacturing MIDI data",()=>{
    const h=setup();h.router.start();h.router.selectSource("microphone");h.microphone.ready();
    const attacks=[{midi:60,confidence:.6,capturedAtMs:1000},{midi:20,confidence:.99,capturedAtMs:1000},{midi:109,confidence:.99,capturedAtMs:1000},{midi:60,confidence:1.1,capturedAtMs:1000},{midi:60,confidence:.99,capturedAtMs:100},{midi:60,confidence:.99,capturedAtMs:1300}];
    attacks.forEach((attack,i)=>h.microphone.emit(i+1,`invalid-${i}`,60,{attacks:[{...attack,id:`invalid-${i}`,audioTime:1}]}));expect(h.events).toHaveLength(0);
    h.microphone.emit(8,"ok",60);expect(h.events[0]).toMatchObject({source:"microphone",attacks:[{midi:60,confidence:.95,capturedAtMs:1000}]});
    const event=h.events[0];if(event?.source!=="microphone")throw new Error("Expected acoustic event");expect(event.attacks[0]).not.toHaveProperty("velocity");expect(event.attacks[0]).not.toHaveProperty("pedal");
  });
  it("suppresses program playback and its room tail by capture time, without stopping the capture",()=>{
    const h=setup();h.router.start();h.router.selectSource("microphone");h.microphone.ready();vi.spyOn(performance,"now").mockReturnValue(1000);
    h.router.suppressPlayback(true);h.microphone.emit(1,"example",60);expect(h.events).toHaveLength(0);expect(h.microphone.setEvaluationPaused).toHaveBeenLastCalledWith(true);
    h.router.suppressPlayback(false);h.microphone.setEvaluationPaused(false);
    h.microphone.emit(2,"tail",60,{observedAtMs:1900,attacks:[{id:"tail",midi:60,confidence:.95,capturedAtMs:1700,audioTime:1.7}]});expect(h.events).toHaveLength(0);
    h.microphone.emit(3,"player",62,{observedAtMs:2050,attacks:[{id:"player",midi:62,confidence:.95,capturedAtMs:1800,audioTime:1.8}]});expect(h.events).toHaveLength(1);expect(h.microphone.stop).not.toHaveBeenCalled();
  });
  it("does not add a room-tail delay when stopping playback that was never active",()=>{
    const h=setup();h.router.start();h.router.selectSource("microphone");h.microphone.ready();vi.spyOn(performance,"now").mockReturnValue(1000);
    h.router.suppressPlayback(false);h.microphone.emit(1,"immediate-player",60);expect(h.events).toHaveLength(1);
  });
  it("cleans subscriptions and remains restartable without duplicating MIDI delivery",()=>{
    const h=setup();h.router.start();h.router.stop();expect(h.midi.listeners.size).toBe(0);expect(h.midi.events.size).toBe(0);expect(h.microphone.observationListeners.size).toBe(0);
    h.router.start();h.router.start();h.midi.emit([0x90,64,90]);expect(h.events).toHaveLength(1);expect(h.midi.events.size).toBe(1);expect(h.microphone.start).not.toHaveBeenCalled();
  });
});
