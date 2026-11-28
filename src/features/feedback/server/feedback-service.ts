import { createHash } from "node:crypto";
import { immutableCopy, type AnalysisSnapshot } from "@/features/history/domain/practice-attempt";
import { FEEDBACK_PROMPT_VERSION, type FeedbackConfiguration, type FeedbackReport, type FeedbackRequest, type FeedbackResult } from "../domain/feedback-contract";
import { FeedbackError } from "./feedback-errors";
import { requestOpenAIFeedback } from "./openai-feedback.server";

type StoredResult={fingerprint:string;model:string;createdAt:number;report:FeedbackReport;attempts:FeedbackResult["attempts"]};
type RequestRecord={key:string;expires:number;result:Promise<StoredResult>};
const TTL=60*60*1000;
const LIMIT=100;
function canonical(value:unknown):string{if(Array.isArray(value))return `[${value.map(canonical).join(",")}]`;if(value!==null&&typeof value==="object")return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(",")}}`;return JSON.stringify(value);}
export function feedbackServerFingerprint(snapshot:AnalysisSnapshot,config:FeedbackConfiguration):string{
  return createHash("sha256").update(canonical({attempts:snapshot.attempts,noteNaming:snapshot.noteNaming,showOctave:snapshot.showOctave,comparable:snapshot.comparable,model:config.model,outputTokens:config.limits.outputTokens,prompt:FEEDBACK_PROMPT_VERSION})).digest("hex");
}
/** Personal, single-process guard. Limits/cache reset at process restart, not a spending cap. */
export class FeedbackService{
  private requests=new Map<string,RequestRecord>();
  private completed=new Map<string,StoredResult>();
  private pending=new Map<string,Promise<StoredResult>>();
  private timestamps:number[]=[];
  constructor(private readonly provider=requestOpenAIFeedback,private readonly now=()=>Date.now()){}
  async request(input:FeedbackRequest,config:FeedbackConfiguration):Promise<FeedbackResult>{
    const now=this.now();
    const snapshot=immutableCopy(input.snapshot);
    for(const [id,entry]of this.requests)if(entry.expires<now)this.requests.delete(id);
    for(const [key,entry]of this.completed)if(entry.createdAt+TTL<now)this.completed.delete(key);
    const fingerprint=feedbackServerFingerprint(snapshot,config);
    const key=fingerprint;
    const existing=this.requests.get(input.requestId);
    if(existing&&existing.key!==key)throw new FeedbackError("REQUEST_ID_CONFLICT","Este identificador pertenece a otro resumen. Vuelve a seleccionar el intento.",409);
    const bind=(result:StoredResult):FeedbackResult=>({schemaVersion:1,...result,requestId:input.requestId,snapshotId:input.snapshot.id});
    if(existing)return bind(await existing.result);
    const inFlight=this.pending.get(key);
    if(inFlight){this.remember(input.requestId,key,inFlight);return bind(await inFlight);}
    const saved=this.completed.get(key);
    if(saved&&!input.regenerate){const result=Promise.resolve(saved);this.remember(input.requestId,key,result);return bind(saved);}
    if(!config.configured)throw new FeedbackError("NOT_CONFIGURED","IA sin configurar. Añade la clave privada en el servidor para usar este botón.",503);
    if(this.pending.size>=config.limits.concurrency)throw new FeedbackError("BUSY","Ya hay un feedback en preparación. Espera a que termine antes de pedir otro.",429);
    this.timestamps=this.timestamps.filter(time=>time>now-TTL);
    if(this.timestamps.length>=config.limits.requestsPerHour||this.timestamps.filter(time=>time>now-60_000).length>=config.limits.requestsPerMinute)throw new FeedbackError("RATE_LIMIT","Has alcanzado el límite de consultas de este servidor. Espera antes de pulsar de nuevo.",429);
    this.timestamps.push(now);
    const abort=new AbortController();
    let cancelTimer:ReturnType<typeof setTimeout>|undefined;
    const deadline=new Promise<never>((_,reject)=>{cancelTimer=setTimeout(()=>{abort.abort();reject(new FeedbackError("TIMEOUT","La consulta superó el tiempo de espera. No se reintentó; podría haber sido procesada por OpenAI.",504));},config.limits.timeoutMs);});
    // This continues independently of closing the client panel: cancellation of
    // waiting cannot promise cancellation/billing prevention at the provider.
    const task=Promise.race([this.provider(snapshot,config,abort.signal),deadline]).then(report=>{
      const result={fingerprint,model:config.model,createdAt:this.now(),report,attempts:snapshot.attempts.map(attempt=>({id:attempt.id,revision:attempt.revision,scoreVersion:attempt.scoreVersion}))};
      this.completed.set(key,result);if(this.completed.size>LIMIT)this.completed.delete(this.completed.keys().next().value!);return result;
    }).finally(()=>{clearTimeout(cancelTimer);this.pending.delete(key);});
    this.pending.set(key,task);this.remember(input.requestId,key,task);return bind(await task);
  }
  private remember(id:string,key:string,result:Promise<StoredResult>){this.requests.set(id,{key,expires:this.now()+TTL,result});if(this.requests.size>LIMIT)this.requests.delete(this.requests.keys().next().value!);}
}
export const feedbackService=new FeedbackService();
