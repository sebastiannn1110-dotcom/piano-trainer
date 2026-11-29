export type AttemptPhase = "ready" | "preparing" | "running" | "paused" | "completed";
export interface AttemptTransportSnapshot {
  readonly phase: AttemptPhase;
  readonly remainingSeconds: number;
  readonly activeMs: number;
  readonly startedAtMs: number | null;
  readonly error: string | null;
}
const INITIAL: AttemptTransportSnapshot = Object.freeze({phase:"ready",remainingSeconds:0,activeMs:0,startedAtMs:null,error:null});
export interface AttemptTransportDependencies {
  readonly ready: () => boolean;
  readonly prepareAudio: () => Promise<unknown>;
  readonly begin: (resume: boolean) => boolean | Promise<boolean>;
  readonly pause: () => void;
  readonly finish: (status: "partial" | "interrupted") => void;
  readonly now?: () => number;
}
/** One monotonic preparation/session clock. No input is buffered by this owner. */
export class AttemptTransport {
  private snapshot = INITIAL;
  private listeners = new Set<() => void>();
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private deadline = 0;
  private activeSince = 0;
  private accumulated = 0;
  private resuming = false;
  private committing = false;
  private readonly now: () => number;
  constructor(private readonly deps: AttemptTransportDependencies) { this.now=deps.now??(()=>performance.now()); }
  getSnapshot = () => this.snapshot;
  getServerSnapshot = () => INITIAL;
  subscribe = (listener:()=>void) => {this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  private publish(patch:Partial<AttemptTransportSnapshot>) { this.snapshot=Object.freeze({...this.snapshot,...patch});for(const listener of this.listeners)listener(); }
  private clear() {if(this.timer!==null)clearTimeout(this.timer);this.timer=null;}
  async start(seconds:number):Promise<void> {
    if(this.snapshot.phase==="preparing"||this.snapshot.phase==="running"||this.committing)return;
    if(!this.deps.ready()){this.publish({error:"Prepara la partitura y conecta la entrada elegida antes de empezar."});return;}
    this.resuming=this.snapshot.phase==="paused";
    const generation=++this.generation;
    this.publish({phase:"preparing",remainingSeconds:Math.max(0,Math.min(60,Math.round(seconds))),error:null});
    try { await this.deps.prepareAudio(); }
    catch { if(generation===this.generation){this.cancel();this.publish({error:"No se pudo preparar el audio. Desactiva el metrónomo o vuelve a intentarlo."});}return; }
    if(generation!==this.generation)return;
    if(!this.deps.ready()){this.cancel();return;}
    this.deadline=this.now()+this.snapshot.remainingSeconds*1000;
    this.wake();
  }
  private wake = () => {
    this.clear();
    if(this.snapshot.phase==="preparing") {
      if(!this.deps.ready()){this.cancel();return;}
      const remaining=Math.max(0,Math.ceil((this.deadline-this.now())/1000));
      if(remaining===0){void this.commit();return;}
      if(remaining!==this.snapshot.remainingSeconds)this.publish({remainingSeconds:remaining});
    } else if(this.snapshot.phase==="running") this.publish({activeMs:this.accumulated+Math.max(0,this.now()-this.activeSince)});
    else return;
    this.timer=setTimeout(this.wake,50);
  };
  private async commit() {
    if(this.committing)return;
    this.committing=true;const generation=this.generation;
    try {
      const origin=this.now();
      const success=await this.deps.begin(this.resuming);
      if(generation!==this.generation){if(success)this.deps.pause();return;}
      if(!success){this.cancel();return;}
      if(!this.resuming)this.accumulated=0;
      this.activeSince=origin;
      this.publish({phase:"running",remainingSeconds:0,activeMs:this.accumulated,startedAtMs:this.resuming?this.snapshot.startedAtMs:origin});
      this.wake();
    } catch {if(generation===this.generation){this.cancel();this.publish({error:"No se pudo iniciar la práctica. Vuelve a pulsar Empezar."});}} finally {this.committing=false;}
  }
  cancel() {if(this.snapshot.phase!=="preparing")return;this.generation++;this.clear();this.publish({phase:this.resuming?"paused":"ready",remainingSeconds:0});}
  pause() {
    if(this.snapshot.phase==="preparing"){this.cancel();return;}
    if(this.snapshot.phase!=="running")return;
    this.accumulated+=Math.max(0,this.now()-this.activeSince);this.clear();
    this.publish({phase:"paused",activeMs:this.accumulated});this.deps.pause();
  }
  complete() {if(this.snapshot.phase!=="running"&&this.snapshot.phase!=="paused")return;this.pause();this.publish({phase:"completed"});}
  finish(status:"partial"|"interrupted"="partial") {
    const begun=this.snapshot.startedAtMs!==null;
    this.pause();this.cancel();this.generation++;this.clear();
    if(begun)this.deps.finish(status);
    this.accumulated=0;this.publish({...INITIAL});
  }
  dispose() {this.finish("interrupted");this.clear();}
}
