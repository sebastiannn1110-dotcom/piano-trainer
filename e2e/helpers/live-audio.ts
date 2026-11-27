import {writeFileSync} from "node:fs";
/** Original generated PCM enters Chromium's real getUserMedia; no detection is mocked. */
export function writeLiveAudioFixture(file:string,events:{at:number;notes:number[]}[],duration=40,sampleRate=48000) {
  const pcm=new Float32Array(Math.ceil(duration*sampleRate));
  for(const {at,notes} of events) for(const midi of notes) for(let i=Math.ceil(at*sampleRate);i<Math.min(pcm.length,(at+1.6)*sampleRate);i++) {
    const t=i/sampleRate-at;let tone=0;
    for(let harmonic=1;harmonic<=6;harmonic++)tone+=Math.sin(2*Math.PI*440*2**((midi-69)/12)*harmonic*t+.07*harmonic)/harmonic**1.4;
    pcm[i]!+=.12/Math.sqrt(notes.length)*Math.exp(-2*t)*(1-Math.exp(-t*200))*tone;
  }
  const wav=Buffer.alloc(44+pcm.length*2);wav.write("RIFF",0);wav.writeUInt32LE(wav.length-8,4);wav.write("WAVEfmt ",8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(sampleRate,24);wav.writeUInt32LE(sampleRate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write("data",36);wav.writeUInt32LE(pcm.length*2,40);
  pcm.forEach((value,index)=>wav.writeInt16LE(Math.round(Math.max(-1,Math.min(1,value))*32767),44+index*2));writeFileSync(file,wav);
}

import type {Page} from "@playwright/test";
export interface LiveAudioMetrics {
  processingMs:number[]; attacks:{midi:number;attackId:string;audioTime:number;arrivedAt:number;captureToDeliveryMs:number}[];
  renders:{midi:number;kind:string;value:string;workerToUiMs:number;captureToUiMs:number}[];
  submittedBlocks:number; maxInFlight:number; workletDropped:number; captureRequests:number; workerCount:number;
  blocks:{sequence:number;startTime:number;length:number;arrival:number;dropped:number}[]; states:{at:number;status:string;message:string}[]; tracks:string[]; contextStates:string[]; contextSampleRates:number[]; heapBytes:number|null;
}
/** Read-only observers around native APIs. They never inject/modify samples or detections. */
export async function installLiveAudioDiagnostics(page:Page) {
  await page.addInitScript(()=>{
    const metrics={blocks:[] as {sequence:number;startTime:number;length:number;arrival:number;dropped:number}[],processingMs:[] as number[],attacks:[] as {midi:number;attackId:string;audioTime:number;arrivedAt:number;captureToDeliveryMs:number}[],renders:[] as {midi:number;kind:string;value:string;workerToUiMs:number;captureToUiMs:number}[],submittedBlocks:0,maxInFlight:0,workletDropped:0,captureRequests:0,workerCount:0,states:[] as {at:number;status:string;message:string}[]};
    const contexts:AudioContext[]=[],tracks:MediaStreamTrack[]=[];
    const originalSource=AudioContext.prototype.createMediaStreamSource;
    AudioContext.prototype.createMediaStreamSource=function(stream){contexts.push(this);return originalSource.call(this,stream);};
    const originalCapture=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia=async constraints=>{metrics.captureRequests++;const stream=await originalCapture(constraints);tracks.push(...stream.getTracks());return stream;};
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(url:string|URL,options?:WorkerOptions) {
        super(url,options);if(!String(url).includes('live-pitch-worker'))return;
        metrics.workerCount++;const pending=new Set<string>();const send=this.postMessage.bind(this);
        Object.defineProperty(this,'postMessage',{value:(message:Record<string,unknown>,transfer?:Transferable[])=>{
          if(message.type==='samples'){metrics.submittedBlocks++;pending.add(`${message.generation}:${message.sequence}`);metrics.maxInFlight=Math.max(metrics.maxInFlight,pending.size);}
          else if(message.type==='reset')pending.clear();
          return send(message,transfer??[]);
        }});
        this.addEventListener('message',({data})=>{
          if(data.type!=='result')return;
          pending.delete(`${data.generation}:${data.sequence}`);metrics.processingMs.push(data.processingMs);
          const arrivedAt=performance.now(),context=contexts.at(-1);
          for(const frame of data.frames)for(const attack of frame.attacks)metrics.attacks.push({...attack,arrivedAt,captureToDeliveryMs:context?(context.currentTime-attack.audioTime)*1000:NaN});
        });
      }
    };
    const NativeWorklet=window.AudioWorkletNode;
    window.AudioWorkletNode=class extends NativeWorklet {
      constructor(context:BaseAudioContext,name:string,options?:AudioWorkletNodeOptions){super(context,name,options);this.port.addEventListener('message',({data})=>{if(data.type==='block'){metrics.workletDropped=Math.max(metrics.workletDropped,data.dropped??0);metrics.blocks.push({sequence:data.sequence,startTime:data.startTime,length:data.samples.length,arrival:performance.now(),dropped:data.dropped??0});}});}
    };
    new MutationObserver(records=>{
      for(const {target,attributeName} of records){
        if(!(target instanceof Element))continue;
        if(attributeName==='data-microphone-status'){metrics.states.push({at:performance.now(),status:target.getAttribute(attributeName)??'',message:target.textContent??''});continue;}
        // Physical MIDI feedback after a source change is not the display of a prior acoustic attack.
        if(document.querySelector<HTMLSelectElement>('select[aria-label="Entrada musical"]')?.value!=='microphone')continue;
        const midi=Number(target.getAttribute('data-midi-note')),value=target.getAttribute(attributeName??'');
        if(!Number.isFinite(midi)||!value||value==='none'||value==='false')continue;
        const attack=metrics.attacks.findLast(a=>a.midi===midi),now=performance.now();
        if(attack&&now-attack.arrivedAt<1000)metrics.renders.push({midi,kind:attributeName!,value,workerToUiMs:now-attack.arrivedAt,captureToUiMs:attack.captureToDeliveryMs+now-attack.arrivedAt});
      }
    }).observe(document,{subtree:true,attributes:true,attributeFilter:['data-feedback','data-detected','data-microphone-status']});
    Object.defineProperty(window,'__liveAudioMetrics',{value:()=>({...metrics,tracks:tracks.map(t=>t.readyState),contextStates:contexts.map(c=>c.state),contextSampleRates:contexts.map(c=>c.sampleRate),heapBytes:(performance as Performance & {memory?:{usedJSHeapSize:number}}).memory?.usedJSHeapSize??null})});
  });
}
export async function readLiveAudioMetrics(page:Page):Promise<LiveAudioMetrics> {
  return page.evaluate(()=>(window as typeof window & {__liveAudioMetrics:()=>LiveAudioMetrics}).__liveAudioMetrics());
}
export function timingSummary(values:number[]) {
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
  return {samples:sorted.length,medianMs:sorted[Math.floor(sorted.length*.5)]??null,p95Ms:sorted[Math.min(sorted.length-1,Math.floor(sorted.length*.95))]??null,maxMs:sorted.at(-1)??null};
}

/** Read-only CDP measurements of the main renderer V8 heap; no forced garbage collection. */
export async function observeBrowserHeap(page:Page) {
  const session=await page.context().newCDPSession(page),startedAt=performance.now();
  const samples:{at:number;usedBytes:number;totalBytes:number;backingStorageBytes:number|null;embedderBytes:number|null;submittedBlocks:number;dropped:number;maxInFlight:number}[]=[];
  let pending:Promise<void>|null=null,samplingFailures=0;
  const sample=():Promise<void>=>{
    if(pending)return pending;
    pending=(async()=>{
      const [heap,counters]=await Promise.all([
        session.send("Runtime.getHeapUsage"),
        page.evaluate(()=>{
          const live=(window as typeof window & {__liveAudioMetrics?:()=>{submittedBlocks:number;workletDropped:number;maxInFlight:number}}).__liveAudioMetrics?.();
          return {submittedBlocks:live?.submittedBlocks??0,dropped:live?.workletDropped??0,maxInFlight:live?.maxInFlight??0};
        }),
      ]);
      samples.push({at:performance.now()-startedAt,usedBytes:heap.usedSize,totalBytes:heap.totalSize,backingStorageBytes:heap.backingStorageSize??null,embedderBytes:heap.embedderHeapUsedSize??null,...counters});
    })().catch(()=>{samplingFailures++;}).finally(()=>{pending=null;});
    return pending;
  };
  await sample();const timer=setInterval(()=>void sample(),1000);
  const finish=async()=>{
    clearInterval(timer);await pending;await sample();await session.detach();
    const sizes=samples.map(value=>value.usedBytes);
    return {scope:"Main renderer V8 heap via read-only CDP Runtime.getHeapUsage at 1Hz; includes test observers. No forced GC, no process RSS or long-term leak claim.",samples,samplingFailures,firstBytes:sizes[0]??null,maximumBytes:sizes.length?Math.max(...sizes):null,lastBytes:sizes.at(-1)??null};
  };
  let stopped:ReturnType<typeof finish>|null=null;
  return {stop:()=>stopped??=finish()};
}
