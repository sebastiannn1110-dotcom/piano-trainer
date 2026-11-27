import type { AcousticAttack, AcousticFrame, AcousticPitch, MicrophoneSnapshot, MicrophoneStatus } from "./types";
export type { AcousticFrame, AcousticAttack, MicrophoneSnapshot, MicrophoneStatus } from "./types";

type Unsubscribe = () => void;
export interface MicrophonePlatform {
  secure(): boolean;
  supported(): boolean;
  constraints(): MediaTrackSupportedConstraints;
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  createContext(): AudioContext;
  createWorklet(context: AudioContext, generation: number): AudioWorkletNode;
  createWorker(): Worker;
  now(): number;
  hidden(): boolean;
  onVisibility(callback: () => void): Unsubscribe;
  onDeviceChange(callback: () => void): Unsubscribe;
}
const browserPlatform: MicrophonePlatform = {
  secure: () => typeof window !== "undefined" && window.isSecureContext,
  supported: () => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" && typeof AudioContext !== "undefined" && typeof AudioWorkletNode !== "undefined" && typeof Worker !== "undefined",
  constraints: () => navigator.mediaDevices.getSupportedConstraints(),
  getUserMedia: constraints => navigator.mediaDevices.getUserMedia(constraints),
  createContext: () => new AudioContext({latencyHint: "interactive"}),
  createWorklet: (context, generation) => new AudioWorkletNode(context, "piano-microphone-capture-v1", {numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: "explicit", processorOptions: {generation}}),
  createWorker: () => new Worker("/audio/live-pitch-worker.mjs?v=1", {type: "module", name: "piano-live-pitch-v1"}),
  now: () => performance.now(),
  hidden: () => document.hidden,
  onVisibility: callback => { document.addEventListener("visibilitychange", callback); return () => document.removeEventListener("visibilitychange", callback); },
  onDeviceChange: callback => { navigator.mediaDevices.addEventListener("devicechange", callback); return () => navigator.mediaDevices.removeEventListener("devicechange", callback); },
};
const CALIBRATION_NOTES = [60, 62, 64] as const;
const INITIAL: MicrophoneSnapshot = {
  status: "disabled", generation: 0, captureGeneration: 0, captureActive: false, evaluationPaused: false,
  calibrationPhase: "ambient", calibratedNotes: [], calibrationTarget: null, calibrationProgress: 0,
  pitches: [], rms: 0, peak: 0, levelDb: -140, clipping: false, noiseFloor: 0.002, sensitivity: 1,
  sampleRate: null, settings: null, range: [48, 84], timing: {processingMs: 0, deliveryMs: 0, windowMs: 0},
  droppedBlocks: 0, queueDepth: 0, message: "Micrófono desactivado.", error: null,
};
interface Block { readonly sequence: number; readonly samples: Float32Array; readonly startTime: number; readonly rms: number; readonly peak: number; readonly dropped: number; }
interface EngineFrame {
  readonly audioTime: number; readonly captureEndTime: number; readonly rms: number; readonly peak: number;
  readonly pitches: readonly AcousticPitch[];
  readonly attacks: readonly {midi: number; confidence: number; attackId: string; onsetGroupId?: string; audioTime: number}[];
  readonly uncertain: boolean; readonly windowMs: number; readonly range: readonly [number, number];
}
interface Capture {
  readonly id: number; readonly context: AudioContext; readonly abort: AbortController;
  readonly startedAt: number; readonly removals: Unsubscribe[];
  stream?: MediaStream; worker?: Worker; processor?: AudioWorkletNode; source?: MediaStreamAudioSourceNode; silent?: GainNode;
  workerReady: boolean; processorReady: boolean; receivedBlock: boolean;
  lastBlockAt: number; readySince: number; audioOffsetMs: number; lastAnalysisAt: number;
  inFlight: number | null; pending: Block[]; ambientStart: number | null; analysisEndTime: number | null;
  ambient: number[]; stableNoteFrames: number; belowSince: number | null;
  seenAttacks: Set<string>; watchdog?: ReturnType<typeof setInterval>;
}
/** A small ownership boundary: capture is client-only and is never uploaded or persisted. */
export class MicrophoneController {
  private snapshot: MicrophoneSnapshot = INITIAL;
  private readonly listeners = new Set<() => void>();
  private readonly frameListeners = new Set<(frame: AcousticFrame) => void>();
  private readonly platform: MicrophonePlatform;
  private active: Capture | null = null;
  private serial = 0;
  private analysisGeneration = 0;
  private paused = false;
  private sensitivity = 1;
  private resumeBoundaryMs = -Infinity;
  private lastVisualAt = -Infinity;
  constructor(options: {platform?: MicrophonePlatform} = {}) { this.platform = options.platform ?? browserPlatform; }
  getSnapshot = (): MicrophoneSnapshot => this.snapshot;
  getServerSnapshot = (): MicrophoneSnapshot => INITIAL;
  subscribe = (listener: () => void): Unsubscribe => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  subscribeFrames = (listener: (frame: AcousticFrame) => void): Unsubscribe => { this.frameListeners.add(listener); return () => this.frameListeners.delete(listener); };
  private publish(patch: Partial<MicrophoneSnapshot>, force = true) {
    this.snapshot = {...this.snapshot, ...patch};
    if (force || this.platform.now() - this.lastVisualAt >= 50) {
      this.lastVisualAt = this.platform.now(); for (const listener of this.listeners) listener();
    }
  }
  private current(capture: Capture) { return this.active === capture && !capture.abort.signal.aborted; }
  private wait<T>(capture: Capture, operation: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const abort = () => reject(new Error("cancelled"));
      if (capture.abort.signal.aborted) { reject(new Error("cancelled")); return; }
      capture.abort.signal.addEventListener("abort", abort, {once: true});
      operation.then(value => { capture.abort.signal.removeEventListener("abort", abort); resolve(value); }, error => { capture.abort.signal.removeEventListener("abort", abort); reject(error); });
    });
  }
  /** Must be called directly from a user gesture; context/resume happen before the first await. */
  async start(): Promise<void> {
    this.stop();
    if (!this.platform.secure()) { this.fail(null, "INSECURE_CONTEXT", "El micrófono necesita HTTPS válido o localhost."); return; }
    if (!this.platform.supported()) { this.fail(null, "UNSUPPORTED", "Este navegador no ofrece la captura y el procesamiento de audio necesarios. Puedes usar Piano MIDI."); return; }
    let context: AudioContext;
    try { context = this.platform.createContext(); } catch { this.fail(null, "CONTEXT_FAILED", "No se pudo preparar el audio. Vuelve a activar el micrófono."); return; }
    const capture: Capture = {id: ++this.serial, context, abort: new AbortController(), startedAt: this.platform.now(), removals: [], workerReady: false, processorReady: false, receivedBlock: false, lastBlockAt: this.platform.now(), lastAnalysisAt: this.platform.now(), readySince: 0, audioOffsetMs: this.platform.now() - context.currentTime * 1000, inFlight: null, pending: [], ambientStart: null, analysisEndTime: null, ambient: [], stableNoteFrames: 0, belowSince: null, seenAttacks: new Set()};
    this.active = capture;
    this.analysisGeneration++;
    this.publish({...INITIAL, status: "requesting", generation: this.analysisGeneration, captureGeneration: capture.id, evaluationPaused: this.paused, sensitivity: this.sensitivity, message: "Confirma el permiso de micrófono del navegador."});
    // Both operations begin in the user activation task, before any awaited loading.
    let resumed: Promise<void>;
    let requested: Promise<MediaStream>;
    try {
      resumed = context.resume();
      // Attach immediately: a synchronous constraint/device failure must not leave resume unhandled.
      void resumed.catch(() => {});
      const supported = this.platform.constraints();
      const audio: MediaTrackConstraints = {};
      if (supported.echoCancellation) audio.echoCancellation = {ideal: false};
      if (supported.noiseSuppression) audio.noiseSuppression = {ideal: false};
      if (supported.autoGainControl) audio.autoGainControl = {ideal: false};
      if (supported.channelCount) audio.channelCount = {ideal: 1};
      requested = this.platform.getUserMedia({audio, video: false});
    } catch { this.fail(capture, "CAPTURE_FAILED", "No se pudo solicitar el micrófono. Comprueba los permisos y vuelve a intentarlo."); return; }
    // getUserMedia is not abortable. A permission granted after Stop must close its stream.
    void requested.then(stream => { if (this.current(capture)) capture.stream = stream; else for (const track of stream.getTracks()) track.stop(); }, () => {});
    try {
      const [, stream] = await this.wait(capture, Promise.all([resumed, requested]));
      if (!this.current(capture)) return;
      // Anchor only after resume: a new context can stay at time zero during permission/startup.
      // This maps the running audio clock, not the unknown physical microphone input latency.
      capture.audioOffsetMs=this.platform.now()-context.currentTime*1000;
      if (this.platform.hidden()) { this.interrupt("La aplicación está en segundo plano. Reactiva el micrófono al volver."); return; }
      const track = stream.getAudioTracks()[0];
      if (!track || track.readyState !== "live") throw new Error("track-unavailable");
      capture.stream = stream;
      capture.readySince = this.platform.now();
      const effective = track.getSettings() as MediaTrackSettings & {latency?: number};
      const settings: NonNullable<MicrophoneSnapshot["settings"]> = {};
      for (const key of ["sampleRate", "channelCount", "echoCancellation", "noiseSuppression", "autoGainControl", "latency"] as const) {
        if (effective[key] !== undefined) Object.assign(settings, {[key]: effective[key]});
      }
      this.publish({status: "preparing", sampleRate: context.sampleRate, settings, message: "Preparando el analizador local…"});
      const onContext = () => { if (this.current(capture) && capture.receivedBlock && String(context.state) !== "running") this.interrupt("El navegador interrumpió el audio. Reactiva el micrófono para continuar."); };
      const onTrack = () => { if (this.current(capture)) this.interrupt("La entrada de audio se interrumpió. Comprueba el dispositivo y reactiva el micrófono."); };
      context.addEventListener("statechange", onContext);
      track.addEventListener("ended", onTrack); track.addEventListener("mute", onTrack);
      capture.removals.push(() => context.removeEventListener("statechange", onContext), () => {track.removeEventListener("ended", onTrack);track.removeEventListener("mute", onTrack);});
      capture.removals.push(this.platform.onVisibility(() => { if (this.platform.hidden() && this.current(capture)) this.interrupt("La captura se detuvo al ocultar la aplicación. Reactívala para continuar."); }));
      capture.removals.push(this.platform.onDeviceChange(() => { if (this.current(capture)) this.interrupt("Cambió el dispositivo de audio. Reactiva el micrófono para comprobar la nueva entrada."); }));
      capture.watchdog = setInterval(() => {
        if (!this.current(capture)) return;
        if (track.readyState !== "live" || track.muted) { onTrack(); return; }
        if (capture.workerReady && capture.inFlight !== null && this.platform.now() - capture.lastAnalysisAt > 2500) this.interrupt("El analizador no puede seguir el audio en este dispositivo. Reactiva la captura o utiliza Piano MIDI.");
        else if (capture.receivedBlock && this.platform.now() - capture.lastBlockAt > 2500) this.interrupt("Dejamos de recibir audio. Reactiva el micrófono; no se registraron errores musicales.");
        else if (!capture.receivedBlock && this.platform.now() - capture.readySince > 12000) this.fail(capture, "PREPARATION_TIMEOUT", "El procesador no recibió audio. Vuelve a activar el micrófono.");
      }, 250);
      const worker = this.platform.createWorker(); capture.worker = worker;
      let resolveReady!: () => void;
      const ready = new Promise<void>(resolve => {resolveReady = resolve;});
      worker.onmessage = event => {
        if (!this.current(capture)) return;
        const message = event.data;
        if (message?.type === "ready" && message.generation === this.analysisGeneration) {capture.workerReady = true;capture.lastAnalysisAt=this.platform.now();resolveReady();}
        else if (message?.type === "result") this.analysis(capture, message);
        else if (message?.type === "error") this.fail(capture, "ANALYZER_FAILED", "El analizador local se detuvo. Vuelve a activar el micrófono.");
      };
      worker.onerror = () => { if (this.current(capture)) this.fail(capture, "WORKER_FAILED", "No se pudo cargar o ejecutar el analizador local."); };
      worker.onmessageerror = () => { if (this.current(capture)) this.fail(capture, "WORKER_MESSAGE_FAILED", "El analizador recibió datos incompletos. Vuelve a intentarlo."); };
      worker.postMessage({type: "init", generation: this.analysisGeneration, sampleRate: context.sampleRate});
      await this.wait(capture, Promise.all([context.audioWorklet.addModule("/audio/microphone-capture.worklet.js?v=1"), ready]));
      if (!this.current(capture)) return;
      const processor = this.platform.createWorklet(context, capture.id); capture.processor = processor;
      processor.port.onmessage = event => {
        if (!this.current(capture) || event.data?.generation !== capture.id) return;
        if (event.data.type === "ready") capture.processorReady = true;
        else if (event.data.type === "block") this.block(capture, event.data as Block);
      };
      processor.onprocessorerror = () => { if (this.current(capture)) this.fail(capture, "PROCESSOR_FAILED", "Se interrumpió el procesador de captura. Reactiva el micrófono."); };
      capture.source = context.createMediaStreamSource(stream);
      capture.silent = context.createGain(); capture.silent.gain.value = 0;
      capture.source.connect(processor); processor.connect(capture.silent); capture.silent.connect(context.destination);
      if (String(context.state) !== "running") this.interrupt("El audio quedó suspendido. Reactiva el micrófono mediante el botón.");
    } catch (error) {
      if (!this.current(capture)) return;
      const name = error && typeof error === "object" && "name" in error && typeof error.name === "string" ? error.name : "";
      this.fail(capture, name === "NotAllowedError" ? "PERMISSION_DENIED" : name === "NotFoundError" ? "NO_DEVICE" : "START_FAILED", name === "NotAllowedError" ? "El permiso de micrófono fue rechazado. Puedes cambiarlo en los permisos del sitio o usar Piano MIDI." : name === "NotFoundError" ? "No se encontró una entrada de micrófono." : "No se pudo iniciar la captura local. Comprueba el dispositivo y vuelve a intentarlo.");
    }
  }
  private block(capture: Capture, block: Block) {
    capture.processor?.port.postMessage({type: "ack", sequence: block.sequence});
    if (!this.current(capture) || !capture.workerReady || !capture.processorReady) return;
    if (!(block.samples instanceof Float32Array) || !block.samples.length || block.samples.length > 8192 || !Number.isFinite(block.startTime)) {this.fail(capture,"INVALID_BLOCK","El procesador entregó un bloque de audio no válido.");return;}
    const track = capture.stream?.getAudioTracks()[0];
    if (!track || track.readyState !== "live" || track.muted || String(capture.context.state) !== "running") {this.interrupt("La captura no está disponible. Reactiva el micrófono.");return;}
    const now = this.platform.now();
    capture.lastBlockAt = now; capture.receivedBlock = true;
    let status: MicrophoneStatus = this.snapshot.calibrationPhase === "ready" ? "listening" : "calibrating";
    if (this.snapshot.calibrationPhase === "ambient") {
      capture.ambientStart ??= block.startTime;
      capture.ambient.push(block.rms); if (capture.ambient.length > 160) capture.ambient.shift();
      const elapsed = block.startTime + block.samples.length / capture.context.sampleRate - capture.ambientStart;
      this.publish({calibrationProgress: Math.min(1, elapsed / 1.8)}, false);
      if (elapsed >= 1.8) {
        const sorted = [...capture.ambient].sort((a,b) => a-b);
        const noise = sorted[Math.floor(sorted.length * 0.5)] ?? 0.0005;
        this.publish({noiseFloor: Math.max(0.00005, Math.min(0.08, noise * 1.5)), calibrationPhase: "notes", calibrationTarget: 60, calibrationProgress: 0, message: "Toca Do4, Re4 y Mi4 por separado para comprobar la estabilidad."});
        this.resetAnalysis(capture);
      }
    }
    const threshold = this.snapshot.noiseFloor / this.sensitivity;
    if (block.rms < threshold && this.snapshot.calibrationPhase === "ready") {
      capture.belowSince ??= now;
      if (now - capture.belowSince > 1800) status = "insufficient";
    } else capture.belowSince = null;
    const message = this.snapshot.calibrationPhase === "ambient" ? "Calibrando ambiente: no toques durante dos segundos." : this.snapshot.calibrationPhase === "notes" ? "Toca Do4, Re4 y Mi4 por separado para comprobar la estabilidad." : status === "insufficient" ? "Silencio o señal baja. El piano debe sonar por sus altavoces." : this.paused ? "Micrófono activo; evaluación pausada." : "Escuchando el piano. El reconocimiento acústico es estimado.";
    this.publish({status, captureActive: true, rms: block.rms, peak: block.peak, levelDb: 20*Math.log10(Math.max(1e-7,block.rms)), clipping: block.peak >= 0.98, message, droppedBlocks: Math.max(this.snapshot.droppedBlocks,block.dropped ?? 0)}, status !== this.snapshot.status || !this.snapshot.captureActive);
    if (capture.inFlight !== null) {
      if (capture.pending.length >= 8) {
        this.publish({droppedBlocks:this.snapshot.droppedBlocks+1});
        this.interrupt("El analizador no puede seguir el audio. Reactiva el micrófono o utiliza Piano MIDI; no se evaluó el intervalo perdido.");
        return;
      }
      capture.pending.push(block);this.publish({queueDepth:1+capture.pending.length},false);
    } else this.send(capture, block);
  }
  private send(capture: Capture, block: Block) {
    if (capture.analysisEndTime !== null && Math.abs(block.startTime-capture.analysisEndTime) > 0.002) {
      // A gap can hide releases and attacks. Reacquiring a held tone would manufacture a new attempt.
      this.interrupt("Se perdieron bloques de audio. Reactiva y calibra el micrófono; no se registraron intentos de ese intervalo.");
      return;
    }
    capture.analysisEndTime=block.startTime+block.samples.length/capture.context.sampleRate;
    capture.inFlight = block.sequence;
    capture.worker?.postMessage({type:"samples",generation:this.analysisGeneration,sequence:block.sequence,samples:block.samples,startTime:block.startTime,noiseFloor:this.snapshot.noiseFloor / this.sensitivity}, [block.samples.buffer as ArrayBuffer]);
    this.publish({queueDepth:1+capture.pending.length},false);
  }
  private analysis(capture: Capture, result: {generation:number;sequence:number;frames:EngineFrame[];processingMs:number}) {
    if (result.generation !== this.analysisGeneration || result.sequence !== capture.inFlight) return;
    capture.inFlight = null;
    const now = this.platform.now();
    capture.lastAnalysisAt = now;
    for (const frame of result.frames) {
      const captureEndAtMs = capture.audioOffsetMs + frame.captureEndTime * 1000;
      if (now - captureEndAtMs > 450) { this.publish({droppedBlocks:this.snapshot.droppedBlocks+1},false); continue; }
      const pitches = frame.pitches.filter(p => Number.isInteger(p.midi) && p.midi >= 21 && p.midi <= 108 && Number.isFinite(p.confidence));
      if (this.snapshot.calibrationPhase === "notes") {
        const target = CALIBRATION_NOTES[this.snapshot.calibratedNotes.length];
        if (pitches.some(p => p.midi === target && p.confidence >= 0.72) && !frame.uncertain) capture.stableNoteFrames++;
        else capture.stableNoteFrames = 0;
        if (capture.stableNoteFrames >= 3 && target !== undefined) {
          const notes = [...this.snapshot.calibratedNotes,target];capture.stableNoteFrames=0;
          this.publish({calibratedNotes:notes,calibrationTarget:CALIBRATION_NOTES[notes.length] ?? null,calibrationProgress:notes.length/3,calibrationPhase:notes.length===3 ? "ready" : "notes",status:notes.length===3 ? "listening" : "calibrating"});
          // Do not count the last calibration note as a first performance attack.
          continue;
        }
      }
      const eligible = this.snapshot.calibrationPhase === "ready" && !this.paused;
      const attacks: AcousticAttack[] = [];
      for (const attack of frame.attacks) {
        const id = `${this.analysisGeneration}:${attack.attackId}:${attack.midi}`;
        if (capture.seenAttacks.has(id)) continue;
        capture.seenAttacks.add(id);
        if (capture.seenAttacks.size > 512) capture.seenAttacks.delete(capture.seenAttacks.values().next().value!);
        if (eligible && capture.audioOffsetMs+attack.audioTime*1000 >= this.resumeBoundaryMs) attacks.push({id,observationId:`${this.analysisGeneration}:${attack.onsetGroupId ?? attack.attackId}`,midi:attack.midi,confidence:attack.confidence,audioTime:attack.audioTime,capturedAtMs:capture.audioOffsetMs+attack.audioTime*1000});
      }
      this.publish({pitches,range:frame.range,timing:{processingMs:result.processingMs,deliveryMs:Math.max(0,now-captureEndAtMs),windowMs:frame.windowMs}},false);
      const observation: AcousticFrame = {source:"microphone",generation:this.analysisGeneration,captureGeneration:capture.id,sequence:result.sequence,observedAtMs:now,captureEndAtMs,pitches,attacks,uncertain:frame.uncertain,evaluationPaused:this.paused,calibrated:this.snapshot.calibrationPhase === "ready",rms:frame.rms,peak:frame.peak};
      for (const listener of this.frameListeners) listener(observation);
    }
    const pending = capture.pending.shift();
    this.publish({queueDepth:capture.pending.length},false);
    if (pending) {
      const age = this.platform.now() - (capture.audioOffsetMs + (pending.startTime + pending.samples.length/capture.context.sampleRate)*1000);
      if (age <= 300) this.send(capture,pending);
      else {this.publish({droppedBlocks:this.snapshot.droppedBlocks+1},false);this.interrupt("El audio llegó demasiado tarde. Reactiva el micrófono para continuar sin registrar intentos atrasados.");}
    }
  }
  private resetAnalysis(capture: Capture) {
    this.analysisGeneration++;
    capture.inFlight=null;capture.pending=[];capture.analysisEndTime=null;capture.seenAttacks.clear();
    capture.worker?.postMessage({type:"reset",generation:this.analysisGeneration});
    this.publish({generation:this.analysisGeneration,pitches:[],queueDepth:0});
  }
  /** Pause evaluation only: capture and calibration remain active and visibly indicated. */
  setEvaluationPaused(paused: boolean): void {
    if (this.paused===paused) return;
    this.paused=paused;
    // Keep detector state: a held tone must not become a new attack on resume.
    if (!paused) this.resumeBoundaryMs=this.platform.now();
    this.publish({evaluationPaused:paused});
  }
  setSensitivity(value: number): void {
    this.sensitivity=Math.max(0.5,Math.min(2,Number.isFinite(value)?value:1));
    this.publish({sensitivity:this.sensitivity});
  }
  calibrate(): void {
    const capture=this.active;
    if (!capture || !capture.receivedBlock) return;
    capture.ambientStart=null;capture.ambient=[];capture.stableNoteFrames=0;
    this.resetAnalysis(capture);
    this.publish({status:"calibrating",calibrationPhase:"ambient",calibratedNotes:[],calibrationTarget:null,calibrationProgress:0,message:"Calibrando ambiente: no toques durante dos segundos."});
  }
  private release(capture: Capture) {
    capture.abort.abort();
    if (capture.watchdog) clearInterval(capture.watchdog);
    for (const remove of capture.removals) remove();
    if (capture.processor) {capture.processor.port.postMessage({type:"stop"});capture.processor.port.onmessage=null;capture.processor.onprocessorerror=null;capture.processor.disconnect();capture.processor.port.close();}
    capture.source?.disconnect();capture.silent?.disconnect();
    if (capture.worker) {capture.worker.onmessage=null;capture.worker.onerror=null;capture.worker.onmessageerror=null;capture.worker.terminate();}
    for (const track of capture.stream?.getTracks() ?? []) track.stop();
    void capture.context.close().catch(() => {});
    capture.pending=[];capture.ambient=[];capture.seenAttacks.clear();
  }
  stop(): void {
    const capture=this.active;this.active=null;
    if (capture) this.release(capture);
    this.analysisGeneration++;
    this.publish({...INITIAL,generation:this.analysisGeneration,evaluationPaused:this.paused,sensitivity:this.sensitivity});
  }
  interrupt(message = "Se interrumpió la captura. Reactiva el micrófono para continuar."): void {
    const capture=this.active;this.active=null;if(capture)this.release(capture);
    this.analysisGeneration++;
    this.publish({status:"interrupted",generation:this.analysisGeneration,captureActive:false,pitches:[],rms:0,peak:0,queueDepth:0,message,error:null});
  }
  private fail(capture: Capture | null, code: string, message: string) {
    if(capture && !this.current(capture))return;
    if(capture){this.active=null;this.release(capture);}
    this.analysisGeneration++;
    this.publish({status:"error",generation:this.analysisGeneration,captureActive:false,pitches:[],rms:0,peak:0,queueDepth:0,message,error:{code,message}});
  }
  /** Restartable cleanup, including the development Strict Mode setup/cleanup/setup cycle. */
  dispose(): void {this.stop();}
}
