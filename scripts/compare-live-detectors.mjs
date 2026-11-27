// Diagnostic baseline only. Production uses live-pitch-engine, never this monophonic function.
import {readFileSync,writeFileSync} from 'node:fs';
import {createPitchEngine} from '../public/audio/live-pitch-engine.mjs';
import {synthesize,readWav} from './live-pitch-benchmark.mjs';
const root=new URL('../',import.meta.url);
function autocorrelation(pcm,sampleRate){
 const minimumLag=Math.floor(sampleRate/1100),maximumLag=Math.ceil(sampleRate/125),length=pcm.length-maximumLag;
 const scores=new Float64Array(maximumLag+1);let energy=0;
 for(let i=0;i<length;i++)energy+=pcm[i]*pcm[i];
 if(energy<1e-8)return[];
 for(let lag=minimumLag;lag<=maximumLag;lag++){let product=0,otherEnergy=0;for(let i=0;i<length;i++){product+=pcm[i]*pcm[i+lag];otherEnergy+=pcm[i+lag]*pcm[i+lag];}scores[lag]=product/Math.sqrt(energy*otherEnergy+1e-16);}
 let best=minimumLag;for(let lag=minimumLag+1;lag<maximumLag;lag++)if(scores[lag]>scores[best])best=lag;
 if(scores[best]<.5)return[];
 for(let lag=minimumLag+1;lag<maximumLag;lag++)if(scores[lag]>=scores[best]*.98&&scores[lag]>scores[lag-1]&&scores[lag]>=scores[lag+1]){best=lag;break;}
 return[Math.round(69+12*Math.log2(sampleRate/best/440))];
}
function assess(name,pcm,sampleRate,expected){
 // Compare a stable slice after the largest energy window; this does not measure onset latency.
 let strongest=0,at=0;for(let i=0;i+1024<pcm.length;i+=1024){let sum=0;for(let j=0;j<1024;j++)sum+=pcm[i+j]**2;if(sum>strongest){strongest=sum;at=i;}}
 const end=Math.min(pcm.length,at+Math.round(sampleRate*.3)),slice=pcm.subarray(Math.max(0,end-4096),end);
 const durations=[];let mono=[];for(let i=0;i<10;i++){const start=performance.now();mono=autocorrelation(slice,sampleRate);durations.push(performance.now()-start);}
 const engine=createPitchEngine({sampleRate,noiseFloor:.0001});let frame;
 const start=performance.now();for(let i=0;i<end;i+=1024){const frames=engine.process(pcm.subarray(i,Math.min(i+1024,end)),i/sampleRate);frame=frames.at(-1)??frame;}
 const multi=frame.pitches.map(p=>p.midi),multiWallMs=performance.now()-start;
 return{name,expected,mono,multi,monoCorrect:mono.filter(n=>expected.includes(n)).length,multiCorrect:multi.filter(n=>expected.includes(n)).length,monoFrameWallMedianMs:+durations.sort((a,b)=>a-b)[5].toFixed(3),multiStreamingWallMs:+multiWallMs.toFixed(3),streamedSeconds:end/sampleRate};
}
const cases=[];
for(const notes of [[48],[60],[61],[62],[64],[67],[72],[79],[84],[60,64],[60,64,67],[64,67,72],[67,72,76]])cases.push(assess(`synthetic-${notes.join('-')}`,synthesize({duration:1,events:[{at:.1,notes}]}),48000,notes));
for(const item of JSON.parse(readFileSync(new URL('test-fixtures/live-piano/sources.json',root))).samples){const{pcm,sampleRate}=readWav(new URL('test-fixtures/live-piano/'+item.file,root));cases.push(assess(item.file,pcm,sampleRate,[item.midi]));}
const sum=(list,key)=>list.reduce((total,item)=>total+item[key],0),mono=cases.filter(c=>c.expected.length===1),chords=cases.filter(c=>c.expected.length>1);
const summary={method:'Stable-frame comparison: normalized autocorrelation returns at most one pitch; production harmonic DSP processes the preceding PCM incrementally. Elapsed wall-time columns cover different scopes; they are not a speed ranking. No microphones or mobile hardware measured.',singleNotes:{cases:mono.length,autocorrelationCorrect:sum(mono,'monoCorrect'),harmonicDspCorrect:sum(mono,'multiCorrect')},chords:{cases:chords.length,notes:chords.reduce((n,c)=>n+c.expected.length,0),autocorrelationCorrect:sum(chords,'monoCorrect'),harmonicDspCorrect:sum(chords,'multiCorrect')},cases};
writeFileSync(new URL('docs/live-input-evidence/detector-comparison.json',root),JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify({singleNotes:summary.singleNotes,chords:summary.chords},null,2));
