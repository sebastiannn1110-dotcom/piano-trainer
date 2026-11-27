/** Piano Trainer live DSP v1. Original implementation; no model, network, score or persisted audio. */
export const ENGINE_VERSION = '1.0.0';
export const DEFAULT_RANGE = [48, 84];
const TAU = 2 * Math.PI;
const frequency = midi => 440 * 2 ** ((midi - 69) / 12);
const cents = (a, b) => 1200 * Math.log2(a / b);

class Spectrum {
  constructor(size) {
    this.size = size;
    this.real = new Float64Array(size); this.imag = new Float64Array(size);
    this.magnitude = new Float64Array(size / 2);
    this.window = Float64Array.from({length: size}, (_, i) => 0.5 - 0.5 * Math.cos(TAU * i / (size - 1)));
    this.reverse = new Uint32Array(size);
    for (let i = 1, j = 0; i < size; i++) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit; this.reverse[i] = j;
    }
  }
  run(samples, offset) {
    const {size, real, imag, window, reverse, magnitude} = this;
    let mean = 0; for (const value of samples) mean += value / size;
    for (let i = 0; i < size; i++) {real[reverse[i]] = (samples[(offset + i) % size] - mean) * window[i]; imag[i] = 0;}
    for (let length = 2; length <= size; length *= 2) {
      const stepReal = Math.cos(-TAU / length), stepImag = Math.sin(-TAU / length);
      for (let i = 0; i < size; i += length) {
        let wr = 1, wi = 0;
        for (let j = 0; j < length / 2; j++) {
          const a = i + j, b = a + length / 2;
          const tr = wr * real[b] - wi * imag[b], ti = wr * imag[b] + wi * real[b];
          real[b] = real[a] - tr; imag[b] = imag[a] - ti; real[a] += tr; imag[a] += ti;
          const next = wr * stepReal - wi * stepImag; wi = wr * stepImag + wi * stepReal; wr = next;
        }
      }
    }
    for (let i = 0; i < magnitude.length; i++) magnitude[i] = Math.hypot(real[i], imag[i]) * 4 / size;
    return magnitude;
  }
}

/** Sum harmonic evidence and remove explained partials, rather than selecting FFT maxima as notes. */
function estimatePitches(magnitude, sampleRate, size, minimumMidi, maximumMidi) {
  const peaks = [];
  let strongest = 0;
  for (let i = 2; i < magnitude.length - 2; i++) strongest = Math.max(strongest, magnitude[i]);
  if (strongest < 1e-5) return [];
  for (let i = 2; i < magnitude.length - 2; i++) {
    const value = magnitude[i];
    if (value < strongest * 0.018 || value <= magnitude[i - 1] || value < magnitude[i + 1]) continue;
    const a = Math.log(magnitude[i - 1] + 1e-12), b = Math.log(value + 1e-12), c = Math.log(magnitude[i + 1] + 1e-12);
    const delta = Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / (a - 2 * b + c)));
    const hz = (i + delta) * sampleRate / size;
    if (hz >= 60 && hz <= Math.min(12000, sampleRate / 2)) peaks.push({frequency: hz, amplitude: value, original: value});
  }
  const findPeak = (hz, tolerance = 32) => {
    let winner = null;
    for (const peak of peaks) if (Math.abs(cents(peak.frequency, hz)) < tolerance && (!winner || peak.amplitude > winner.amplitude)) winner = peak;
    return winner;
  };
  const selected = [];
  let spectralPower = 0; for (const value of magnitude) spectralPower += value * value;
  for (let voice = 0; voice < 4; voice++) {
    let best = null;
    for (let midi = minimumMidi - 12; midi <= maximumMidi + 12; midi++) {
      if (selected.some(note => note.midi === midi)) continue;
      const fundamental = findPeak(frequency(midi), 40);
      if (!fundamental || fundamental.amplitude < strongest * 0.09) continue;
      const hz = fundamental.frequency;
      const partials = [];
      let score = 0;
      for (let harmonic = 1; harmonic <= 8; harmonic++) {
        const peak = findPeak(hz * harmonic, 27 + harmonic * 1.5);
        if (peak && peak.amplitude > strongest * 0.025) {score += peak.amplitude / Math.sqrt(harmonic);partials.push({peak,harmonic});}
      }
      // Fundamental evidence is necessary. More than one partial raises confidence,
      // but pure tones remain recognisable (and are labelled estimated acoustics).
      const narrowPower = partials.reduce((sum,{peak}) => sum + peak.original * peak.original * 1.6, 0);
      const tonal = narrowPower / Math.max(1e-12, spectralPower);
      if (tonal < 0.08 || (partials.length < 2 && tonal < 0.58)) continue;
      score *= 1 + Math.min(4, partials.length - 1) * 0.12;
      if (!best || score > best.score) best = {midi, frequency: hz, score, partials, fundamental};
    }
    if (!best || best.score < strongest * 0.16) break;
    const strength = best.fundamental.amplitude / strongest;
    const confidence = Math.min(0.99, 0.66 + Math.min(strength, 1) * 0.22 + Math.min(best.partials.length - 1, 3) * 0.035);
    selected.push({midi:best.midi,frequency:best.frequency,confidence,amplitude:best.fundamental.amplitude});
    // Suppress every explained harmonic, including high partials beyond the scoring band.
    // Octave-unison chords can be ambiguous: do not invent a second attack from one partial.
    for (const peak of peaks) {
      const harmonic = Math.round(peak.frequency / best.frequency);
      if (harmonic >= 1 && harmonic <= 18 && Math.abs(cents(peak.frequency, best.frequency * harmonic)) < 32 + harmonic * 1.4) peak.amplitude = 0;
    }
  }
  return selected.filter(note => note.midi >= minimumMidi && note.midi <= maximumMidi).sort((a,b) => a.midi - b.midi).slice(0, 3);
}

export function createPitchEngine({sampleRate, minimumMidi = 48, maximumMidi = 84, noiseFloor = 0.002} = {}) {
  if (!Number.isFinite(sampleRate) || sampleRate < 16000 || sampleRate > 192000) throw new Error('Unsupported microphone sample rate');
  // Power-of-two windows: 128 ms at 32 kHz, 186 ms at 44.1 kHz and 171 ms at 48 kHz.
  const size = 2 ** Math.round(Math.log2(sampleRate * 0.18));
  const hop = Math.max(256, Math.round(sampleRate * 0.021));
  const ring = new Float32Array(size), spectrum = new Spectrum(size);
  const tracked = new Map();
  let offset = 0, sinceHop = 0, received = 0, expectedTime = null, serial = 0, onsetSerial = 0;
  let recentEnergy = 0, rmsSum = 0, peak = 0, lastBroadbandOnset = -Infinity;
  let acousticOnset = null, acousticGroupId = null, quietFrames = 0;
  let floor = noiseFloor;
  const reset = () => {
    ring.fill(0); offset = 0; sinceHop = 0; received = 0; expectedTime = null;
    tracked.clear(); quietFrames = 0; recentEnergy = 0; rmsSum = 0; peak = 0; acousticOnset = null; acousticGroupId = null; lastBroadbandOnset = -Infinity;
  };
  function analyse(endTime) {
    const rms = Math.sqrt(rmsSum / Math.max(1, sinceHop));
    const hopPeak = peak;
    const rising = rms > Math.max(floor * 3, recentEnergy * 1.65) && rms - recentEnergy > Math.max(floor, 0.002);
    if (rising && endTime - lastBroadbandOnset > 0.13) {
      acousticOnset = endTime - sinceHop / sampleRate; lastBroadbandOnset = endTime;
      acousticGroupId = `onset-${++onsetSerial}`;
      for (const state of tracked.values()) {
        state.onsetAmplitude = state.lastAmplitude;
        if (state.lastAttack === -Infinity) state.onsetGroupId = acousticGroupId;
      }
    }
    recentEnergy = rms * 0.6 + recentEnergy * 0.4;
    const active = rms >= Math.max(0.0008, floor * 2.5);
    quietFrames = rms < Math.max(0.00004, floor * 1.35) ? quietFrames + 1 : 0;
    if (quietFrames >= 7) { tracked.clear(); acousticGroupId = null; acousticOnset = null; }
    const pitches = active ? estimatePitches(spectrum.run(ring, offset), sampleRate, size, minimumMidi, maximumMidi) : [];
    const attacks = [];
    const present = new Set(pitches.map(note => note.midi));
    for (const note of pitches) {
      let state = tracked.get(note.midi);
      if (!state) {
        acousticGroupId ??= `onset-${++onsetSerial}`;
        state={frames:0,missing:0,lastAttack:-Infinity,lastAmplitude:0,onsetAmplitude:0,firstTime:endTime,onsetGroupId:acousticGroupId}; tracked.set(note.midi,state);
      }
      if (state.missing) state.frames = 0;
      state.frames++; state.missing = 0;
      const explainedByTail = [...tracked.entries()].some(([previousMidi,previous]) => {
        if (previousMidi >= note.midi || previous.lastAttack === -Infinity) return false;
        const ratio = frequency(note.midi) / frequency(previousMidi), harmonic = Math.round(ratio);
        return harmonic >= 2 && harmonic <= 12 && Math.abs(cents(ratio,harmonic)) < 35 && (acousticOnset === null || acousticOnset <= previous.lastAttack || endTime - acousticOnset > 0.22);
      });
      const onsetSettled = endTime - (acousticOnset ?? state.firstTime) >= Math.min(0.17, size / sampleRate * 0.95);
      const newPitch = state.frames >= 4 && onsetSettled && state.lastAttack === -Infinity && !explainedByTail;
      const repeated = state.lastAttack !== -Infinity && state.frames >= 4 && onsetSettled && acousticOnset !== null && acousticOnset > state.lastAttack + 0.14 && endTime - acousticOnset < 0.4 && note.amplitude > Math.max(state.onsetAmplitude * 1.5, floor * 1.5);
      if ((newPitch || repeated) && note.confidence >= 0.76) {
        const attackTime = acousticOnset !== null && endTime - acousticOnset < 0.25 ? acousticOnset : state.firstTime - hop / sampleRate;
        state.lastAttack = endTime;
        attacks.push({midi:note.midi,confidence:note.confidence,attackId:`attack-${++serial}`,onsetGroupId:repeated ? acousticGroupId : state.onsetGroupId,audioTime:Math.max(0, attackTime)});
      }
      state.lastAmplitude = note.amplitude;
    }
    for (const [midi,state] of tracked) if (!present.has(midi)) {
      state.missing++;
      if (state.lastAttack === -Infinity && state.missing >= 4) tracked.delete(midi);
    }
    return {audioTime:endTime,captureEndTime:endTime,rms,peak:hopPeak,pitches:pitches.map(({midi,confidence,frequency})=>({midi,confidence,frequency})),attacks,uncertain:active && pitches.length===0,windowMs:size/sampleRate*1000,range:[minimumMidi,maximumMidi]};
  }
  return {
    sampleRate,windowSize:size,hopSize:hop,
    setNoiseFloor(value) {if(Number.isFinite(value))floor=Math.max(0.00005,Math.min(0.1,value));},
    reset,
    process(samples,startAudioTime) {
      if (!(samples instanceof Float32Array) || !Number.isFinite(startAudioTime)) throw new Error('Invalid captured audio block');
      if (expectedTime !== null && Math.abs(startAudioTime - expectedTime) > Math.max(0.002, 4/sampleRate)) reset();
      const frames=[];
      for (let i=0;i<samples.length;i++) {
        const value=Number.isFinite(samples[i])?samples[i]:0;
        ring[offset]=value;offset=(offset+1)%size;received++;sinceHop++;rmsSum+=value*value;peak=Math.max(peak,Math.abs(value));
        if (sinceHop>=hop) {frames.push(analyse(startAudioTime+(i+1)/sampleRate));sinceHop=0;rmsSum=0;peak=0;}
      }
      expectedTime=startAudioTime+samples.length/sampleRate;
      return frames;
    },
    diagnostics() {return {version:ENGINE_VERSION,sampleRate,windowSize:size,hopSize:hop,bufferedSamples:Math.min(received,size),trackedNotes:tracked.size,workingTypedArrayBytes:size*36,range:[minimumMidi,maximumMidi]};},
  };
}
