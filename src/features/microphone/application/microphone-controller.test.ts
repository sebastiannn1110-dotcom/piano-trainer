import { afterEach, describe, expect, it, vi } from "vitest";
import { MicrophoneController, type MicrophonePlatform } from "./microphone-controller";
import type { AcousticFrame } from "./types";

function deferred<T>() {let resolve!: (value:T)=>void;let reject!: (error:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
class Track extends EventTarget {
  readyState: MediaStreamTrackState = "live";
  muted=false;
  stop=vi.fn(() => {this.readyState="ended";});
  getSettings=()=>({sampleRate:44100,channelCount:2,echoCancellation:true,noiseSuppression:false,autoGainControl:false,deviceId:"not-exposed"});
}
class Node {
  connect=vi.fn();disconnect=vi.fn();
}
class FakeContext extends EventTarget {
  state:AudioContextState="running";currentTime=0;sampleRate=48000;
  destination=new Node();source=new Node();gain={...new Node(),gain:{value:1},connect:vi.fn(),disconnect:vi.fn()};
  audioWorklet={addModule:vi.fn(async()=>{})};
  resume=vi.fn(async()=>{});
  close=vi.fn(async()=>{this.state="closed";});
  createMediaStreamSource=vi.fn(()=>this.source);
  createGain=vi.fn(()=>this.gain);
}
class FakeWorker {
  onmessage:((event:MessageEvent)=>void)|null=null;
  onerror:((event:Event)=>void)|null=null;
  onmessageerror:((event:MessageEvent)=>void)|null=null;
  terminate=vi.fn();
  messages:Array<Record<string,unknown>>=[];
  autoReady=true;
  postMessage=(message:Record<string,unknown>)=>{
    this.messages.push(message);
    if(message.type==='init'&&this.autoReady)queueMicrotask(()=>this.onmessage?.({data:{type:'ready',generation:message.generation}} as MessageEvent));
  };
  reply(frames:unknown[]=[]) {
    const pending=this.messages.filter(m=>m.type==='samples').at(-1)!;
    this.onmessage?.({data:{type:'result',generation:pending.generation,sequence:pending.sequence,processingMs:4,frames}} as MessageEvent);
  }
}
class Processor extends Node {
  onprocessorerror:(()=>void)|null=null;
  port={onmessage:null as ((event:MessageEvent)=>void)|null,postMessage:vi.fn(),close:vi.fn()};
  ready(generation:number){this.port.onmessage?.({data:{type:'ready',generation}} as MessageEvent);}
}
function harness() {
  let now=0;let hidden=false;
  const permission=deferred<MediaStream>();const track=new Track();
  const stream={getTracks:()=>[track],getAudioTracks:()=>[track]} as unknown as MediaStream;
  const contexts:FakeContext[]=[];const workers:FakeWorker[]=[];const processors:Processor[]=[];
  const visibility=new Set<()=>void>();const devices=new Set<()=>void>();
  let captureGeneration=0;let sequence=0;
  const platform:MicrophonePlatform={
    secure:()=>true,supported:()=>true,constraints:()=>({echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:true}),
    getUserMedia:vi.fn(()=>permission.promise),
    createContext:()=>{const context=new FakeContext();contexts.push(context);return context as unknown as AudioContext;},
    createWorker:()=>{const worker=new FakeWorker();workers.push(worker);return worker as unknown as Worker;},
    createWorklet:(_context,generation)=>{captureGeneration=generation;const processor=new Processor();processors.push(processor);queueMicrotask(()=>processor.ready(generation));return processor as unknown as AudioWorkletNode;},
    now:()=>now,hidden:()=>hidden,
    onVisibility:callback=>{visibility.add(callback);return()=>visibility.delete(callback);},
    onDeviceChange:callback=>{devices.add(callback);return()=>devices.delete(callback);},
  };
  const controller=new MicrophoneController({platform});
  const instances=[controller];
  return {controller,instances,platform,permission,track,stream,contexts,workers,processors,visibility,devices,
    tick(ms:number){now+=ms;},
    async start(){const started=controller.start();permission.resolve(stream);await started;await Promise.resolve();},
    block(rms=0.00001){const sampleRate=contexts.at(-1)!.sampleRate;const duration=1024/sampleRate;const startTime=now/1000;now+=duration*1000;contexts.at(-1)!.currentTime=now/1000;processors.at(-1)!.port.onmessage?.({data:{type:'block',generation:captureGeneration,sequence:++sequence,samples:new Float32Array(1024),startTime,rms,peak:rms*2,dropped:0}} as MessageEvent);},
    frame(midi:number|null,attackId='one'){return {audioTime:now/1000,captureEndTime:now/1000,rms:.01,peak:.05,pitches:midi===null?[]:[{midi,confidence:.95}],attacks:midi===null?[]:[{midi,confidence:.95,attackId,audioTime:now/1000}],uncertain:false,windowMs:170,range:[48,84]};},
    async calibrate(){for(let i=0;i<86;i++){this.block();workers.at(-1)!.reply();}for(const midi of [60,62,64])for(let i=0;i<3;i++){this.block(.02);workers.at(-1)!.reply([this.frame(midi,`cal-${midi}`)]);}},
    hide(){hidden=true;for(const listener of visibility)listener();},
  };
}
const controllers:MicrophoneController[]=[];
afterEach(()=>{for(const controller of controllers.splice(0))controller.dispose();vi.useRealTimers();});
function setup(){const value=harness();controllers.push(value.controller);return value;}

describe('microphone ownership and lifecycle',()=>{
  it('never requests capture by construction and begins resume and permission in the activation task',async()=>{
    const h=setup();expect(h.platform.getUserMedia).not.toHaveBeenCalled();
    const started=h.controller.start();
    expect(h.contexts[0]!.resume).toHaveBeenCalledOnce();expect(h.platform.getUserMedia).toHaveBeenCalledOnce();
    expect(h.controller.getSnapshot().status).toBe('requesting');h.permission.resolve(h.stream);await started;
    expect(h.controller.getSnapshot().status).toBe('preparing');expect(h.controller.getSnapshot().captureActive).toBe(false);
    h.block();expect(h.controller.getSnapshot().status).toBe('calibrating');expect(h.controller.getSnapshot().captureActive).toBe(true);
    expect(h.contexts[0]!.gain.gain.value).toBe(0);
  });
  it('anchors capture timestamps after the context has actually resumed',async()=>{
    const h=setup();const started=h.controller.start();h.tick(500);h.contexts[0]!.currentTime=.2;h.permission.resolve(h.stream);await started;
    // The 300ms startup delay is not a musical onset. The running clocks now differ by 300ms.
    // Inspect the actual timestamp delivered from a diagnostic frame during calibration.
    const frames:AcousticFrame[]=[];h.controller.subscribeFrames(frame=>frames.push(frame));h.block();
    h.workers[0]!.reply([{audioTime:.221,captureEndTime:.221,rms:.01,peak:.1,pitches:[],attacks:[],uncertain:false,windowMs:170,range:[48,84]}]);
    expect(frames[0]!.captureEndAtMs).toBeCloseTo(521,5);
  });
  it('requests only audio with nonmandatory preferences and reports effective settings without device IDs',async()=>{
    const h=setup();await h.start();
    expect(h.platform.getUserMedia).toHaveBeenCalledWith({audio:{echoCancellation:{ideal:false},noiseSuppression:{ideal:false},autoGainControl:{ideal:false},channelCount:{ideal:1}},video:false});
    expect(h.controller.getSnapshot().sampleRate).toBe(48000);
    expect(h.controller.getSnapshot().settings).toMatchObject({sampleRate:44100,channelCount:2,echoCancellation:true});
    expect(h.controller.getSnapshot().settings).not.toHaveProperty('deviceId');
  });
  it('closes a stream whose permission arrives after cancellation',async()=>{
    const h=setup();const started=h.controller.start();h.controller.stop();await started;
    expect(h.controller.getSnapshot().status).toBe('disabled');h.permission.resolve(h.stream);await Promise.resolve();
    expect(h.track.stop).toHaveBeenCalledOnce();expect(h.workers).toHaveLength(0);expect(h.contexts[0]!.close).toHaveBeenCalledOnce();
  });
  it('reports permission denial and releases its context without starting processors',async()=>{
    const h=setup();const started=h.controller.start();h.permission.reject(new DOMException('denied','NotAllowedError'));await started;
    expect(h.controller.getSnapshot().error?.code).toBe('PERMISSION_DENIED');expect(h.contexts[0]!.close).toHaveBeenCalledOnce();expect(h.workers).toHaveLength(0);
  });
  it('leaves an ignored permission request cancellable rather than claiming listening',async()=>{
    const h=setup();const started=h.controller.start();await Promise.resolve();expect(h.controller.getSnapshot().status).toBe('requesting');h.controller.stop();await started;expect(h.controller.getSnapshot().captureActive).toBe(false);
  });
  it('disposes worklet, graph, tracks, worker, context and observers on stop',async()=>{
    const h=setup();await h.start();h.block();h.controller.stop();
    expect(h.track.stop).toHaveBeenCalledOnce();expect(h.workers[0]!.terminate).toHaveBeenCalledOnce();expect(h.processors[0]!.disconnect).toHaveBeenCalledOnce();expect(h.processors[0]!.port.close).toHaveBeenCalledOnce();expect(h.contexts[0]!.source.disconnect).toHaveBeenCalledOnce();expect(h.contexts[0]!.gain.disconnect).toHaveBeenCalledOnce();expect(h.visibility.size).toBe(0);expect(h.devices.size).toBe(0);
  });
  it('requires new activation after visibility, context suspension, track mute/end, or device change',async()=>{
    for(const trigger of ['visibility','context','ended','mute','device'] as const){
      const h=setup();await h.start();h.block();
      if(trigger==='visibility')h.hide();
      else if(trigger==='context'){h.contexts[0]!.state='suspended';h.contexts[0]!.dispatchEvent(new Event('statechange'));}
      else if(trigger==='device')for(const listener of h.devices)listener();
      else h.track.dispatchEvent(new Event(trigger));
      expect(h.controller.getSnapshot().status).toBe('interrupted');expect(h.controller.getSnapshot().captureActive).toBe(false);expect(h.track.stop).toHaveBeenCalledOnce();
      h.contexts[0]!.state='running';h.contexts[0]!.dispatchEvent(new Event('statechange'));expect(h.controller.getSnapshot().status).toBe('interrupted');
    }
  });
  it('turns processor and worker failures into recoverable errors and releases resources',async()=>{
    for(const type of ['worker','processor'] as const){const h=setup();await h.start();h.block();
      if(type==='worker')h.workers[0]!.onerror?.(new Event('error'));else h.processors[0]!.onprocessorerror?.();
      expect(h.controller.getSnapshot().status).toBe('error');expect(h.track.stop).toHaveBeenCalledOnce();
    }
  });
  it('limits analysis to one in flight and eight queued chunks; overflow interrupts without false attacks',async()=>{
    const h=setup();await h.start();for(let i=0;i<9;i++)h.block(.01);
    expect(h.workers[0]!.messages.filter(m=>m.type==='samples')).toHaveLength(1);expect(h.controller.getSnapshot().queueDepth).toBe(9);expect(h.controller.getSnapshot().droppedBlocks).toBe(0);
    h.block(.01);
    h.workers[0]!.reply();expect(h.workers[0]!.messages.filter(m=>m.type==='samples')).toHaveLength(1);
    expect(h.controller.getSnapshot().status).toBe('interrupted');expect(h.track.stop).toHaveBeenCalledOnce();
    expect(h.controller.getSnapshot().message).toContain('no puede seguir');
  });
  it('drains a short bounded backlog in order without resetting the detector',async()=>{
    const h=setup();await h.start();for(let i=0;i<7;i++)h.block(.01);
    for(let i=0;i<7;i++)h.workers[0]!.reply();
    const sent=h.workers[0]!.messages.filter(m=>m.type==='samples');
    expect(sent.map(m=>m.sequence)).toEqual([1,2,3,4,5,6,7]);expect(h.controller.getSnapshot().captureActive).toBe(true);expect(h.controller.getSnapshot().queueDepth).toBe(0);
  });
  it('neutralizes calibration attacks, emits captured-time observations and consumes an attack only once',async()=>{
    const h=setup();const observations:AcousticFrame[]=[];h.controller.subscribeFrames(frame=>observations.push(frame));await h.start();await h.calibrate();
    expect(h.controller.getSnapshot().calibrationPhase).toBe('ready');expect(h.controller.getSnapshot().calibratedNotes).toEqual([60,62,64]);expect(observations.flatMap(frame=>frame.attacks)).toHaveLength(0);
    h.block(.02);h.tick(20);h.workers[0]!.reply([h.frame(67,'new')]);
    h.block(.02);h.workers[0]!.reply([h.frame(67,'new')]);
    const attacks=observations.flatMap(frame=>frame.attacks);expect(attacks).toHaveLength(1);expect(attacks[0]).toMatchObject({midi:67,confidence:.95});expect(attacks[0]).not.toHaveProperty('velocity');expect(attacks[0]).not.toHaveProperty('pedal');
  });
  it('preserves a shared acoustic observation across separately confirmed chord voices',async()=>{
    const h=setup();await h.start();await h.calibrate();const observations:AcousticFrame[]=[];h.controller.subscribeFrames(frame=>observations.push(frame));
    for(const midi of [60,64,67]){
      h.block(.02);const frame=h.frame(midi,`chord-${midi}`);
      h.workers[0]!.reply([{...frame,attacks:frame.attacks.map(attack=>({...attack,onsetGroupId:'same-physical-onset'}))}]);
    }
    const attacks=observations.flatMap(frame=>frame.attacks);expect(attacks).toHaveLength(3);
    expect(new Set(attacks.map(attack=>attack.id)).size).toBe(3);expect(new Set(attacks.map(attack=>attack.observationId)).size).toBe(1);
    expect(attacks[0]!.observationId).toContain('same-physical-onset');
  });
  it('pauses attempts without stopping capture/calibration or resetting onset tracking, and ignores pre-resume attacks',async()=>{
    const h=setup();await h.start();h.controller.setEvaluationPaused(true);await h.calibrate();expect(h.controller.getSnapshot().calibrationPhase).toBe('ready');expect(h.controller.getSnapshot().captureActive).toBe(true);
    const observations:AcousticFrame[]=[];h.controller.subscribeFrames(frame=>observations.push(frame));h.block(.02);const previous=h.workers[0]!.messages.filter(m=>m.type==='samples').at(-1)!;
    const oldFrame=h.frame(60,'late');const resets=h.workers[0]!.messages.filter(m=>m.type==='reset').length;h.tick(30);
    h.controller.setEvaluationPaused(false);
    h.workers[0]!.onmessage?.({data:{type:'result',generation:previous.generation,sequence:previous.sequence,processingMs:2,frames:[oldFrame]}} as MessageEvent);
    expect(observations.flatMap(frame=>frame.attacks)).toHaveLength(0);expect(h.track.stop).not.toHaveBeenCalled();
    expect(h.workers[0]!.messages.filter(m=>m.type==='reset')).toHaveLength(resets);
  });
  it('does not deliver old audio after a delayed worker result',async()=>{
    const h=setup();await h.start();await h.calibrate();const observations:AcousticFrame[]=[];h.controller.subscribeFrames(frame=>observations.push(frame));h.block(.02);const frame=h.frame(60,'old');h.tick(500);h.workers[0]!.reply([frame]);expect(observations).toHaveLength(0);expect(h.controller.getSnapshot().droppedBlocks).toBeGreaterThan(0);
  });
  it('keeps silence distinct from missing permission and does not fabricate attempts',async()=>{
    const h=setup();await h.start();await h.calibrate();const observations:AcousticFrame[]=[];h.controller.subscribeFrames(frame=>observations.push(frame));
    for(let i=0;i<95;i++){h.block(0);h.workers[0]!.reply([h.frame(null)]);}
    expect(h.controller.getSnapshot().status).toBe('insufficient');expect(h.controller.getSnapshot().captureActive).toBe(true);expect(h.controller.getSnapshot().error).toBeNull();expect(observations.flatMap(frame=>frame.attacks)).toHaveLength(0);
  });
  it('interrupts stalled capture and times out preparing processors',async()=>{
    vi.useFakeTimers();const h=setup();await h.start();h.block();h.tick(2600);await vi.advanceTimersByTimeAsync(250);expect(h.controller.getSnapshot().status).toBe('interrupted');
    const second=setup();await second.start();second.tick(13000);await vi.advanceTimersByTimeAsync(250);expect(second.controller.getSnapshot().error?.code).toBe('PREPARATION_TIMEOUT');
  });
  it('is restartable after Strict Mode style disposal without reusing an old stream',async()=>{
    const h=setup();const first=h.controller.start();h.controller.dispose();await first;h.permission.resolve(h.stream);await Promise.resolve();
    const newTrack=new Track();const newStream={getTracks:()=>[newTrack],getAudioTracks:()=>[newTrack]} as unknown as MediaStream;
    vi.mocked(h.platform.getUserMedia).mockResolvedValue(newStream);await h.controller.start();await Promise.resolve();h.block();expect(h.controller.getSnapshot().captureActive).toBe(true);expect(h.track.stop).toHaveBeenCalledOnce();expect(newTrack.stop).not.toHaveBeenCalled();
  });
  it('does not request permission in insecure or unsupported contexts',async()=>{
    for(const flag of ['secure','supported'] as const){const h=setup();h.platform[flag]=()=>false;await h.controller.start();expect(h.controller.getSnapshot().status).toBe('error');expect(h.platform.getUserMedia).not.toHaveBeenCalled();}
  });
});
