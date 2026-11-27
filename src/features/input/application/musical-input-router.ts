import type { MidiController } from "@/features/midi/application/midi-controller";
import type { MidiEvent } from "@/features/midi/domain";
import { MicrophoneController } from "@/features/microphone/application/microphone-controller";
import type { AcousticFrame } from "@/features/microphone/application/types";
import { MIDI_CAPABILITIES, MICROPHONE_CAPABILITIES, MIN_ACOUSTIC_CONFIDENCE, type MusicalInputEvent, type MusicalInputKind, type MusicalInputSnapshot, type MusicalInputSource } from "../domain/musical-input";

export const INPUT_PREFERENCE_KEY = "piano-trainer.input-source.v1";
const INITIAL: MusicalInputSnapshot = {kind:"midi",ready:false,generation:0,capabilities:MIDI_CAPABILITIES};
type MidiSource = Pick<MidiController,"subscribe"|"getSnapshot"|"subscribeToEvents"|"getPerformanceStateSnapshot">;
/** Routes observations, never owns the MIDI port or creates another musical session. */
export class MusicalInputRouter implements MusicalInputSource {
  private snapshot = INITIAL;
  private listeners = new Set<() => void>();
  private events = new Set<(event:MusicalInputEvent) => void>();
  private cleanups: (() => void)[] = [];
  private started = false;
  private seen = new Set<string>();
  private blockedMidi = new Set<string>();
  private analysisGeneration = -1;
  private sequence = -1;
  private suppressUntil = 0;
  readonly microphone: MicrophoneController;
  constructor(private readonly midi:MidiSource, microphone = new MicrophoneController()) { this.microphone = microphone; }
  getSnapshot = ():MusicalInputSnapshot => this.snapshot;
  getServerSnapshot = ():MusicalInputSnapshot => INITIAL;
  subscribe = (listener:()=>void) => {this.listeners.add(listener);return () => {this.listeners.delete(listener);};};
  subscribeToEvents = (listener:(event:MusicalInputEvent)=>void) => {this.events.add(listener);return () => {this.events.delete(listener);};};
  start() {
    if (this.started) return;
    this.started = true;
    try { if (localStorage.getItem(INPUT_PREFERENCE_KEY)==="microphone") this.snapshot = {...this.snapshot,kind:"microphone",capabilities:MICROPHONE_CAPABILITIES}; } catch { /* Preference storage is optional. */ }
    this.cleanups = [this.midi.subscribe(this.sync),this.midi.subscribeToEvents(this.onMidi),this.microphone.subscribe(this.sync),this.microphone.subscribeFrames(this.onFrame)];
    this.blockHeldMidi();this.sync(true);
  }
  stop() {
    this.started=false;this.cleanups.splice(0).forEach(unsubscribe=>unsubscribe());
    this.microphone.stop();this.seen.clear();this.blockedMidi.clear();
    this.snapshot={...this.snapshot,ready:false,generation:this.snapshot.generation+1};
  }
  selectSource(kind:MusicalInputKind) {
    if (kind===this.snapshot.kind) return;
    this.snapshot={...this.snapshot,kind,ready:false,generation:this.snapshot.generation+1,capabilities:kind==="midi"?MIDI_CAPABILITIES:MICROPHONE_CAPABILITIES};
    this.seen.clear();this.analysisGeneration=-1;this.sequence=-1;
    this.microphone.setEvaluationPaused(true);
    if (kind==="midi") this.microphone.stop();
    this.blockHeldMidi();
    try {localStorage.setItem(INPUT_PREFERENCE_KEY,kind);} catch { /* No persistence required to practise. */ }
    this.sync(true);
  }
  /** User gesture only. Selecting/restoring a source never calls getUserMedia. */
  startMicrophone() { this.selectSource("microphone");return this.microphone.start(); }
  stopMicrophone() {this.microphone.stop();}
  /** Prevent the synthesizer and its room tail from becoming user attempts. */
  suppressPlayback(active:boolean) {
    if (active) this.suppressUntil=Infinity;
    else if (this.suppressUntil===Infinity) this.suppressUntil=performance.now()+750;
    if (active) this.microphone.setEvaluationPaused(true);
  }
  private blockHeldMidi() {
    this.blockedMidi.clear();
    this.midi.getPerformanceStateSnapshot().channels.forEach((channel,index)=>channel.pressedNotes.forEach(note=>this.blockedMidi.add(`${index}:${note}`)));
  }
  private sync = (force=false) => {
    if (!this.started) return;
    const m=this.midi.getSnapshot(), a=this.microphone.getSnapshot();
    const midiReady=m.status==="connected" && m.activeInput?.connection==="open" && m.listenerActive;
    // A disconnected port cannot retain a physical gate into the next connection.
    if (!midiReady) this.blockedMidi.clear();
    const ready=this.snapshot.kind==="midi" ? midiReady : a.captureActive && a.calibrationPhase==="ready" && (a.status==="listening" || a.status==="insufficient");
    if (!force && ready===this.snapshot.ready) return;
    this.snapshot={...this.snapshot,ready};
    for(const listener of this.listeners) listener();
  };
  private onMidi = (event:MidiEvent) => {
    if (!this.started || this.snapshot.kind!=="midi") return;
    if (event.type==="note-off") this.blockedMidi.delete(`${event.channel}:${event.note}`);
    if (event.type==="system-realtime" && event.realtimeType==="reset") this.blockedMidi.clear();
    if (event.type==="control-change" && event.controller===123) {
      for (const key of this.blockedMidi) if (key.startsWith(`${event.channel}:`)) this.blockedMidi.delete(key);
    }
    if (event.type==="note-on" && this.blockedMidi.has(`${event.channel}:${event.note}`)) return;
    for(const listener of this.events) listener({source:"midi",generation:this.snapshot.generation,event});
  };
  private onFrame = (frame:AcousticFrame) => {
    if (!this.started || this.snapshot.kind!=="microphone" || frame.generation!==this.microphone.getSnapshot().generation) return;
    if (frame.generation!==this.analysisGeneration) {this.analysisGeneration=frame.generation;this.sequence=-1;this.seen.clear();}
    if (frame.sequence<this.sequence) return;
    this.sequence=frame.sequence;
    const attacks=frame.attacks.filter(attack=>{
      const key=`${frame.generation}:${attack.id}`;
      if(this.seen.has(key)) return false;
      this.seen.add(key);if(this.seen.size>512)this.seen.delete(this.seen.values().next().value!);
      return Number.isInteger(attack.midi) && attack.midi>=21 && attack.midi<=108 && attack.confidence>=MIN_ACOUSTIC_CONFIDENCE && attack.confidence<=1 && Number.isFinite(attack.capturedAtMs) && frame.observedAtMs>=attack.capturedAtMs-50 && frame.observedAtMs-attack.capturedAtMs<=1000 && attack.capturedAtMs>=this.suppressUntil;
    }).map(attack=>({...attack,generation:this.snapshot.generation,observedAtMs:frame.observedAtMs}));
    if (!this.snapshot.ready || !frame.calibrated || frame.evaluationPaused || frame.uncertain || !attacks.length) return;
    for(const listener of this.events) listener({source:"microphone",generation:this.snapshot.generation,sequence:frame.sequence,attacks});
  };
}
