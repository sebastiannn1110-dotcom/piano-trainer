import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createPitchEngine} from '../public/audio/live-pitch-engine.mjs';
import {synthesize,analysePcm,readWav} from './live-pitch-benchmark.mjs';
const fixture = new URL('../test-fixtures/live-piano/', import.meta.url);
const midi = result => result.attacks.map(note => note.midi);

test('the real incremental engine identifies notes, sharps and C-major inversions at browser sample rates', () => {
  for (const sampleRate of [32000,32768,44100,48000]) {
    for (const notes of [[48],[60],[61],[62],[72],[84],[60,64],[60,64,67],[64,67,72],[67,72,76]]) {
      const pcm=synthesize({sampleRate,duration:1,events:[{at:.1,notes}]});
      assert.deepEqual(midi(analysePcm(pcm,sampleRate)),notes,`${sampleRate} Hz: ${notes}`);
    }
  }
});

test('same-note attacks require new acoustic energy; sustain alone never reattacks', () => {
  const pcm=synthesize({duration:3,events:[{at:.1,notes:[60],decay:1},{at:.8,notes:[60],decay:1}]});
  const result=analysePcm(pcm,48000);
  assert.deepEqual(midi(result),[60,60]);
  assert.notEqual(result.attacks[0].attackId,result.attacks[1].attackId);
  assert.notEqual(result.attacks[0].onsetGroupId,result.attacks[1].onsetGroupId);
  assert.ok(result.attacks[1].audioTime>=.75);
  const held=synthesize({duration:4,events:[{at:.1,notes:[60,64,67],decay:0}]});
  assert.deepEqual(midi(analysePcm(held,48000)),[60,64,67]);
});

test('a new pitch, another octave and added chord members are independent of any expected score', () => {
  for(const second of [[62],[72],[60,64,67]]) {
    const result=analysePcm(synthesize({events:[{at:.1,notes:[60]},{at:.7,notes:second}]}),48000);
    assert.deepEqual(midi(result),[60,...second]);
    for(const attack of result.attacks) {
      assert.equal('velocity' in attack,false);
      assert.equal('pedal' in attack,false);
      assert.ok(attack.confidence>=.76&&attack.confidence<=1);
      assert.ok(attack.audioTime<=attack.deliveredAudioTime);
    }
  }
});

test('silence, calibrated room-like noise and notes outside the supported range do not fabricate attacks', () => {
  assert.deepEqual(midi(analysePcm(new Float32Array(48000*2),48000)),[]);
  const noise=synthesize({duration:2,noiseAmplitude:.001});
  assert.deepEqual(midi(analysePcm(noise,48000,{noiseFloor:.0007})),[]);
  for(const note of [36,96])assert.deepEqual(midi(analysePcm(synthesize({events:[{at:.1,notes:[note]}]}),48000)),[]);
});

test('reset and discontinuities discard partial audio, retain unique attack IDs and bound state', () => {
  const engine=createPitchEngine({sampleRate:48000,noiseFloor:.0001});
  const pcm=synthesize({duration:1,events:[{at:.1,notes:[60]}]});
  const first=engine.process(pcm,0).flatMap(frame=>frame.attacks);
  assert.deepEqual(first.map(a=>a.midi),[60]);
  engine.reset();
  assert.deepEqual(engine.process(new Float32Array(4800),4).flatMap(f=>f.attacks),[]);
  const next=engine.process(pcm,8).flatMap(frame=>frame.attacks);
  assert.deepEqual(next.map(a=>a.midi),[60]);
  assert.notEqual(next[0].attackId,first[0].attackId);
  assert.notEqual(next[0].onsetGroupId,first[0].onsetGroupId);
  assert.ok(next[0].audioTime>=8);
  const diagnostic=engine.diagnostics();
  assert.ok(diagnostic.bufferedSamples<=diagnostic.windowSize);
  assert.ok(diagnostic.trackedNotes<=37);
  assert.equal(diagnostic.workingTypedArrayBytes,294912);
});

test('partitioning the same capture into different block sizes preserves actual attacks', () => {
  const pcm=synthesize({events:[{at:.1,notes:[60,64,67]},{at:.9,notes:[62]}]});
  const reference=analysePcm(pcm,48000,{blockSize:1024}).attacks;
  assert.deepEqual(reference.map(a=>a.midi),[60,64,67,62]);
  for(const blockSize of [128,511,2048]) {
    const actual=analysePcm(pcm,48000,{blockSize}).attacks;
    assert.deepEqual(actual.map(a=>({midi:a.midi,confidence:a.confidence,attackId:a.attackId,onsetGroupId:a.onsetGroupId})),reference.map(a=>({midi:a.midi,confidence:a.confidence,attackId:a.attackId,onsetGroupId:a.onsetGroupId})));
    actual.forEach((a,i)=>{assert.ok(Math.abs(a.audioTime-reference[i].audioTime)<1e-9);assert.ok(Math.abs(a.deliveredAudioTime-reference[i].deliveredAudioTime)<1e-9);});
  }
});

test('authorized development piano recordings reject their hammer noise, octaves and decaying tails', () => {
  for(const file of ['iowa-mf-C3.wav','iowa-mf-C4.wav','iowa-mf-E4.wav','iowa-mf-G4.wav','iowa-mf-Eb4.wav','iowa-ff-A3.wav']) {
    const expected={'iowa-mf-C3.wav':48,'iowa-mf-C4.wav':60,'iowa-mf-E4.wav':64,'iowa-mf-G4.wav':67,'iowa-mf-Eb4.wav':63,'iowa-ff-A3.wav':57}[file];
    const {pcm,sampleRate}=readWav(new URL(file,fixture));
    assert.deepEqual(midi(analysePcm(pcm,sampleRate)),[expected],file);
  }
});

test('every real fixture has provenance and an unchanged verified checksum', () => {
  for(const name of ['sources.json','evaluation-sources.json','held-out-sources.json'])for(const sample of JSON.parse(readFileSync(new URL(name,fixture),'utf8')).samples) {
    assert.ok(sample.source.startsWith('https://theremin.music.uiowa.edu/'));
    assert.equal(createHash('sha256').update(readFileSync(new URL(sample.file,fixture))).digest('hex'),sample.fixtureSha256);
  }
});


test('a weak voice recognised in a later frame retains the same acoustic onset group', () => {
  const sampleRate=48000,pcm=synthesize({duration:1.4,events:[{at:.1,notes:[60],amplitude:.15,decay:0}]});
  // Independent waveform starts with Do but develops a much weaker Mi fundamental.
  for(let i=4800;i<pcm.length;i++) {const t=i/sampleRate-.1;for(let h=1;h<=5;h++)pcm[i]+=.07*(1-Math.exp(-t*1.4))*Math.sin(2*Math.PI*329.6275569*h*t)/h**1.4;}
  const result=analysePcm(pcm,sampleRate);
  assert.deepEqual(midi(result),[60,64]);
  assert.ok(result.attacks[1].deliveredAudioTime-result.attacks[0].deliveredAudioTime>.25);
  assert.notEqual(result.attacks[0].attackId,result.attacks[1].attackId);
  assert.equal(result.attacks[0].onsetGroupId,result.attacks[1].onsetGroupId);
});
