import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {createPitchEngine,ENGINE_VERSION} from '../public/audio/live-pitch-engine.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const fixture=path.join(root,'test-fixtures/live-piano');
const hz=midi=>440*2**((midi-69)/12);
let seed=1573;
function noise(){seed=(1664525*seed+1013904223)>>>0;return seed/4294967296*2-1;}
export function synthesize({sampleRate=48000,duration=2,events=[],noiseAmplitude=0}={}){
 const pcm=new Float32Array(Math.round(sampleRate*duration));
 for(let i=0;i<pcm.length;i++)pcm[i]=noise()*noiseAmplitude;
 for(const {at,notes,amplitude=.12,decay=3,harmonics=6,release=duration}of events)for(const midi of notes)for(let i=Math.ceil(at*sampleRate);i<pcm.length;i++){
  const t=i/sampleRate-at;if(t>release)break;
  let value=0;for(let h=1;h<=harmonics;h++)value+=Math.sin(2*Math.PI*hz(midi)*h*t+.07*h)/(h**1.4);
  pcm[i]+=amplitude/Math.sqrt(notes.length)*Math.exp(-decay*t)*(1-Math.exp(-t*200))*value;
 }
 return pcm;
}
export function readWav(file){
 const bytes=readFileSync(file);let at=12,sampleRate,pcm;
 while(at+8<=bytes.length){const tag=bytes.toString('ascii',at,at+4),length=bytes.readUInt32LE(at+4);
  if(tag==='fmt '){if(bytes.readUInt16LE(at+8)!==1||bytes.readUInt16LE(at+10)!==1||bytes.readUInt16LE(at+22)!==16)throw Error('Fixture PCM16 mono required');sampleRate=bytes.readUInt32LE(at+12);}
  if(tag==='data'){pcm=new Float32Array(length/2);for(let i=0;i<pcm.length;i++)pcm[i]=bytes.readInt16LE(at+8+i*2)/32768;}
  at+=8+length+(length%2);
 }
 return{pcm,sampleRate};
}
function quantile(values,q){if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b);return +sorted[Math.max(0,Math.ceil(sorted.length*q)-1)].toFixed(3);}
export function analysePcm(pcm,sampleRate,{noiseFloor=.0001,blockSize=1024}={}){
 const engine=createPitchEngine({sampleRate,noiseFloor});const attacks=[],durations=[];let lastFrame=null;
 const cpuBegin=process.cpuUsage(),begin=performance.now();
 for(let i=0;i<pcm.length;i+=blockSize){const start=performance.now();const frames=engine.process(pcm.subarray(i,i+blockSize),i/sampleRate);durations.push(performance.now()-start);
  for(const frame of frames){lastFrame=frame;for(const attack of frame.attacks)attacks.push({...attack,deliveredAudioTime:frame.captureEndTime});}
 }
 const wallProcessingMs=performance.now()-begin,cpuUsage=process.cpuUsage(cpuBegin);
 return {attacks,lastFrame,wallProcessingMs,cpuProcessingMs:(cpuUsage.user+cpuUsage.system)/1000,processWallMedianMs:quantile(durations,.5),processWallP95Ms:quantile(durations,.95),diagnostics:engine.diagnostics()};
}
function score(name,pcm,sampleRate,expected,options={}){
 const result=analysePcm(pcm,sampleRate,options);const matched=new Set();let correct=0,wrong=0,duplicates=0,octaveErrors=0,late=0;const delays=[],timestampErrors=[];
 for(const attack of result.attacks){
  const match=expected.findIndex((event,i)=>!matched.has(i)&&event.midi===attack.midi&&attack.deliveredAudioTime>=event.at&&attack.deliveredAudioTime-event.at<.65);
  if(match>=0){matched.add(match);correct++;delays.push((attack.deliveredAudioTime-expected[match].at)*1000);timestampErrors.push((attack.audioTime-expected[match].at)*1000);}
  else{wrong++;if(expected.some((event,i)=>event.midi===attack.midi&&matched.has(i)))duplicates++;if(expected.some(event=>event.midi===attack.midi&&attack.deliveredAudioTime-event.at>=.65))late++;if(expected.some(event=>Math.abs(event.midi-attack.midi)===12))octaveErrors++;}
 }
 return{name,expected:expected.length,correct,wrong,omitted:expected.length-correct,duplicates,octaveErrors,late,precision:correct+wrong?correct/(correct+wrong):null,recall:expected.length?correct/expected.length:null,latencyMedianMs:quantile(delays,.5),latencyP95Ms:quantile(delays,.95),timestampErrorMedianMs:quantile(timestampErrors,.5),latenciesMs:delays.map(v=>+v.toFixed(3)),wallProcessingMs:+result.wallProcessingMs.toFixed(2),cpuProcessingMs:+result.cpuProcessingMs.toFixed(2),processWallMedianMs:result.processWallMedianMs,processWallP95Ms:result.processWallP95Ms,durationSeconds:pcm.length/sampleRate,attacks:result.attacks.map(a=>({midi:a.midi,onsetGroupId:a.onsetGroupId,estimatedOnset:+a.audioTime.toFixed(4),delivery:+a.deliveredAudioTime.toFixed(4)}))};
}
function onset(pcm,sr){
 const width=Math.round(sr*.005),rms=[];for(let i=0;i+width<=pcm.length;i+=width){let sum=0;for(let j=0;j<width;j++)sum+=pcm[i+j]**2;rms.push(Math.sqrt(sum/width));}
 const threshold=Math.max(.0005,Math.max(...rms)*.12);
 const index=rms.findIndex((value,i)=>value>threshold&&rms[i+1]>threshold);
 return Math.max(0,index)*width/sr;
}
function mixReal(items){
 const clips=items.map(item=>({...readWav(path.join(fixture,item.file)),midi:item.midi}));
 const sampleRate=44100,pcm=new Float32Array(sampleRate*2.5);
 for(const clip of clips){const offset=Math.round(onset(clip.pcm,clip.sampleRate)*sampleRate);let peak=0;for(const v of clip.pcm)peak=Math.max(peak,Math.abs(v));
  for(let i=0;i<pcm.length-sampleRate*.1&&i+offset<clip.pcm.length;i++)pcm[i+Math.round(sampleRate*.1)]+=clip.pcm[i+offset]/Math.max(peak,.00001)*.16/Math.sqrt(clips.length);
 }
 return{pcm,sampleRate,expected:items.map(item=>({midi:item.midi,at:.1}))};
}
function sequenceReal(items){
 const sampleRate=44100,pcm=new Float32Array(sampleRate*3);
 for(const item of items){const clip=readWav(path.join(fixture,item.file)),offset=Math.round(onset(clip.pcm,sampleRate)*sampleRate),start=Math.round(item.at*sampleRate);let peak=0;for(const v of clip.pcm)peak=Math.max(peak,Math.abs(v));
  for(let i=0;start+i<pcm.length&&offset+i<clip.pcm.length;i++)pcm[start+i]+=clip.pcm[offset+i]/Math.max(peak,.00001)*.12;
 }
 return {pcm,sampleRate,expected:items.map(item=>({midi:item.midi,at:item.at}))};
}
function summary(cases){const latencies=cases.flatMap(test=>test.latenciesMs??[]);const count=key=>cases.reduce((sum,test)=>sum+test[key],0);const correct=count('correct'),wrong=count('wrong'),expected=count('expected');return{cases:cases.length,expected,correct,wrong,omitted:count('omitted'),precision:correct+wrong?+(correct/(correct+wrong)).toFixed(4):null,recall:expected?+(correct/expected).toFixed(4):null,duplicates:count('duplicates'),octaveErrors:count('octaveErrors'),late:count('late'),latencyMedianMs:quantile(latencies,.5),latencyP95Ms:quantile(latencies,.95),maximumLatencyMs:latencies.length?Math.max(...latencies):null,worstCaseLatencyP95Ms:Math.max(0,...cases.map(c=>c.latencyP95Ms??0))};}
function main(){
 const synthetic=[];
 for(const sampleRate of [32000,32768,44100,48000])for(const notes of [[48],[60],[61],[62],[64],[69],[72],[79],[84],[60,64],[60,67],[60,64,67],[64,67,72],[67,72,76]]){
  const events=[{at:.1,notes}];synthetic.push(score(`synthetic-${sampleRate}-${notes.join('-')}`,synthesize({sampleRate,events,duration:1.5}),sampleRate,notes.map(midi=>({midi,at:.1}))));
 }
 for(const [name,second]of [['repeated',[60]],['change',[62]],['octave-change',[72]],['extra-note',[60,64,67]]]){
  const events=[{at:.1,notes:[60]},{at:.7,notes:second}];synthetic.push(score(name,synthesize({events,duration:2}),48000,events.flatMap(event=>event.notes.map(midi=>({midi,at:event.at})))));
 }
 const noiseCases=[score('silence-60s',new Float32Array(48000*60),48000,[]),score('calibrated-noise-60s',synthesize({duration:60,noiseAmplitude:.001}),48000,[],{noiseFloor:.0007})];
 const real=[];const dev=JSON.parse(readFileSync(path.join(fixture,'sources.json'))),evaluation=JSON.parse(readFileSync(path.join(fixture,'evaluation-sources.json'))), heldOut=JSON.parse(readFileSync(path.join(fixture,'held-out-sources.json')));
 for(const item of [...dev.samples,...evaluation.samples,...heldOut.samples]){const {pcm,sampleRate}=readWav(path.join(fixture,item.file));real.push({...score(item.file,pcm,sampleRate,[{midi:item.midi,at:onset(pcm,sampleRate)}]),split:item.split,annotatedOnsetMethod:'5ms RMS crossing 12% of sample peak RMS, minimum .0005; approximate acoustic onset, not physical key time'});}
 const combos=[[60,64],[60,64,67],[64,67,72],[67,72,76]];const mixtures=[];
 for(const notes of combos){const items=notes.map(midi=>dev.samples.find(item=>item.dynamic==='mf'&&item.midi===midi));const mixed=mixReal(items);mixtures.push(score(`real-recording-mixture-${notes.join('-')}`,mixed.pcm,mixed.sampleRate,mixed.expected));}
 const heldOutMix=mixReal([74,77,81].map(midi=>evaluation.samples.find(item=>item.midi===midi)));mixtures.push({...score('held-out-recording-mixture-74-77-81',heldOutMix.pcm,heldOutMix.sampleRate,heldOutMix.expected),split:'diagnostic-refinement'});
 for(const [dynamic,notes] of [['mf',[62,65,69]],['pp',[64,67,71]]]) {const mixed=mixReal(notes.map(midi=>heldOut.samples.find(item=>item.midi===midi&&item.dynamic===dynamic)));mixtures.push({...score(`held-out-${dynamic}-mixture-${notes.join('-')}`,mixed.pcm,mixed.sampleRate,mixed.expected),split:'held-out-evaluation'});}
 const realSequences=[];
 for(const [name,second] of [['real-repeat-C4',dev.samples.find(c=>c.dynamic==='mf'&&c.midi===60)],['real-change-C4-D4',heldOut.samples.find(c=>c.dynamic==='mf'&&c.midi===62)]]){const mixed=sequenceReal([{...dev.samples.find(c=>c.dynamic==='mf'&&c.midi===60),at:.1},{...second,at:.8}]);realSequences.push(score(name,mixed.pcm,mixed.sampleRate,mixed.expected));}
 const sustain=synthesize({duration:60,events:[{at:.1,notes:[60,64,67],amplitude:.1,decay:0}]});const sustained=score('sustained-triad-60s',sustain,48000,[60,64,67].map(midi=>({midi,at:.1})));
 const report={version:ENGINE_VERSION,date:'2026-11-27',environment:{runtime:process.version,platform:process.platform,cpu:os.cpus()[0].model},processingMeasurement:{wallProcessingMs:'Elapsed performance.now time around incremental processing, including scheduling and harness overhead',cpuProcessingMs:'process.cpuUsage delta: user + system microseconds converted to milliseconds, including process threads and harness overhead',processWallMedianMs:'Median elapsed wall time per process block, not CPU time',processWallP95Ms:'Nearest-rank p95 elapsed wall time per process block, not CPU time'},method:'Incremental PCM injected into the exact production DSP. Latency ends at DSP frame delivery and excludes physical microphone/device/Worker/UI. Real mixtures are aligned sums of individually recorded piano notes, not recordings of a pianist playing chords.',range:[48,84],window:{at32000:4096/32000*1000,at32768:4096/32768*1000,at44100:8192/44100*1000,at48000:8192/48000*1000},footprint:{engineFileBytes:readFileSync(path.join(root,'public/audio/live-pitch-engine.mjs')).length,typedArrayBytesAt48k:294912,modelsBytes:0},summary:{synthetic:summary(synthetic),realDevelopment:summary(real.filter(c=>c.split!=='held-out-evaluation')),realHeldOut:summary(real.filter(c=>c.split==='held-out-evaluation')),realMixtures:{...summary(mixtures),completeChords:mixtures.filter(c=>!c.wrong&&!c.omitted).length,groups: Object.fromEntries([2,3].map(n=>[String(n),summary(mixtures.filter(c=>c.expected===n))]))},realSequences:summary(realSequences),noise:{minutes:2,falseAttacks:noiseCases.reduce((sum,c)=>sum+c.wrong,0)},sustained:{...summary([sustained]),wallProcessingMs:sustained.wallProcessingMs,cpuProcessingMs:sustained.cpuProcessingMs,processWallP95Ms:sustained.processWallP95Ms}},synthetic,real,mixtures,realSequences,noiseCases,sustained};
 mkdirSync(path.join(root,'docs/live-input-evidence'),{recursive:true});writeFileSync(path.join(root,'docs/live-input-evidence/pitch-engine-metrics.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report.summary,null,2));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
