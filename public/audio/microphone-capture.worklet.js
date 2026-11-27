/* Piano Trainer capture v1. No monitoring, network, storage, or pitch analysis here. */
class PianoCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.generation = options.processorOptions?.generation ?? 0;
    this.blockSize = 1024;
    this.buffer = new Float32Array(this.blockSize);
    this.offset = 0;
    this.startTime = 0;
    this.sequence = 0;
    this.outstanding = false;
    this.pending = [];
    this.dropped = 0;
    this.running = true;
    this.port.onmessage = ({data}) => {
      if (data?.type === 'stop') { this.running = false; this.pending = []; return; }
      if (data?.type === 'ack') {
        this.outstanding = false;
        const next = this.pending.shift();
        if (next) this.send(next);
      }
    };
    this.port.postMessage({type: 'ready', generation: this.generation});
  }
  send(block) {
    this.outstanding = true;
    this.port.postMessage({...block, type: 'block', generation: this.generation, dropped: this.dropped}, [block.samples.buffer]);
  }
  process(inputs, outputs) {
    // The graph is connected to a zero-gain destination; also zero every output.
    for (const output of outputs) for (const channel of output) channel.fill(0);
    if (!this.running) return false;
    const channels = inputs[0];
    if (!channels?.length || !channels[0]?.length) return true;
    const size = channels[0].length; // Do not assume a 128-frame render quantum.
    for (let i = 0; i < size; i++) {
      if (!this.offset) this.startTime = currentTime + i / sampleRate;
      let value = 0;
      for (const channel of channels) value += channel[i] ?? 0;
      this.buffer[this.offset++] = value / channels.length;
      if (this.offset === this.blockSize) {
        const samples = this.buffer;
        let square = 0, peak = 0;
        for (let j = 0; j < samples.length; j++) { square += samples[j] * samples[j]; peak = Math.max(peak, Math.abs(samples[j])); }
        const block = {sequence: ++this.sequence, samples, startTime: this.startTime, rms: Math.sqrt(square / samples.length), peak};
        this.buffer = new Float32Array(this.blockSize);
        this.offset = 0;
        if (this.outstanding) {
          // Eight 1024-sample chunks absorb short UI tasks without adding steady-state delay.
          if (this.pending.length === 8) {this.pending.shift();this.dropped++;}
          this.pending.push(block);
        }
        else this.send(block);
      }
    }
    return true;
  }
}
registerProcessor('piano-microphone-capture-v1', PianoCaptureProcessor);
