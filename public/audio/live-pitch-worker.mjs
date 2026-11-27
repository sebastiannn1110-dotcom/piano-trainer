import { createPitchEngine } from './live-pitch-engine.mjs?v=1';
let engine;
let generation = 0;
self.onmessage = ({data}) => {
  try {
    if (data?.type === 'init') {
      generation = data.generation;
      engine = createPitchEngine({sampleRate: data.sampleRate, minimumMidi: 48, maximumMidi: 84, noiseFloor: 0.002});
      self.postMessage({type: 'ready', generation});
    } else if (data?.type === 'reset') {
      generation = data.generation;
      engine?.reset();
    } else if (data?.type === 'samples' && engine && data.generation === generation) {
      const begin = performance.now();
      engine.setNoiseFloor(data.noiseFloor);
      const frames = engine.process(data.samples, data.startTime);
      self.postMessage({type: 'result', generation, sequence: data.sequence, frames, processingMs: performance.now() - begin});
    }
  } catch {
    // Do not forward raw input, paths, or an unbounded exception object.
    self.postMessage({type: 'error', generation, message: 'No se pudo analizar el audio local.'});
  }
};
