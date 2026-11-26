import type { Hand, Notation } from "../domain/types";

/** Output-only synthesizer. Never publishes PerformanceEvents or sends MIDI. */
export class ScoreSynthesizer {
  private context: AudioContext | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nodes: OscillatorNode[] = [];
  private generation = 0;
  private playingListeners = new Set<(playing: boolean) => void>();
  subscribePlaying(listener: (playing: boolean) => void) { this.playingListeners.add(listener); return () => { this.playingListeners.delete(listener); }; }
  stop() {
    this.playingListeners.forEach(listener => listener(false));
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const node of this.nodes) { try { node.stop(); } catch { /* already ended */ } node.disconnect(); }
    this.nodes = [];
  }
  async prepare() { this.context ??= new AudioContext(); await this.context.resume(); }
  async play(n: Notation, hand: Hand | "both", start: number, end: number, loop: boolean, cursor: (beat: number) => void, speed = 100) {
    this.stop();
    const generation = this.generation;
    this.context ??= new AudioContext();
    await this.context.resume();
    if (generation !== this.generation) return;
    this.playingListeners.forEach(listener => listener(true));
    const context = this.context;
    const secondsPerBeat = 60 / n.bpm * 100 / speed;
    const begin = context.currentTime + .04;
    let scheduled = start;
    const tick = () => {
      if (generation !== this.generation) return;
      const current = start + Math.max(0, context.currentTime - begin) / secondsPerBeat;
      cursor(Math.min(end, current));
      if (current >= end) {
        if (loop) void this.play(n, hand, start, end, true, cursor, speed);
        else this.stop();
        return;
      }
      const horizon = Math.min(end, current + .2 / secondsPerBeat);
      for (const note of n.notes) {
        const onset = Math.max(start, note.onset);
        if (note.excluded || (hand !== "both" && note.hand !== hand) || note.onset + note.duration <= start || onset < scheduled || onset >= horizon) continue;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "triangle";
        oscillator.frequency.value = 440 * 2 ** ((note.midi - 69) / 12);
        const at = Math.max(context.currentTime, begin + (onset - start) * secondsPerBeat);
        const duration = (Math.min(note.onset + note.duration, end) - onset) * secondsPerBeat;
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(.06 * note.velocity / 127, at + .01);
        gain.gain.exponentialRampToValueAtTime(.001, at + Math.max(.02, duration));
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(at); oscillator.stop(at + Math.max(.02, duration) + .02);
        this.nodes.push(oscillator);
        oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); this.nodes = this.nodes.filter(n => n !== oscillator); };
      }
      scheduled = horizon;
      this.timer = setTimeout(tick, 30);
    };
    tick();
  }
  async release() { this.stop(); const context = this.context; this.context = null; await context?.close(); }
}
