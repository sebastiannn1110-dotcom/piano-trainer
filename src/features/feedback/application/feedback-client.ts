import { DATABASE_SCHEMA_VERSION, getDatabase, type PianoTrainerDatabase, type StoredSetting } from "@/core/storage/database";
import { analysisFingerprint, isAnalysisContext, comparableAttempts, immutableCopy, isAttemptSummary, type AnalysisSnapshot } from "@/features/history/domain/practice-attempt";
import { FEEDBACK_PROMPT_VERSION, type FeedbackConfiguration, type FeedbackResult } from "../domain/feedback-contract";
import { parseFeedbackResult } from "../domain/feedback-validation";

export const FEEDBACK_STORAGE_PREFIX = "practice-feedback.v1.";
export const FEEDBACK_HISTORY_LIMIT = 100;
export interface SavedFeedback { readonly snapshot: AnalysisSnapshot; readonly result: FeedbackResult; readonly configurationKey: string; }
export interface PendingFeedback { readonly requestId: string; readonly fingerprint: string; readonly attemptIds: readonly string[]; }
export interface FeedbackClientSnapshot {
  readonly records: readonly SavedFeedback[];
  readonly pending: readonly PendingFeedback[];
  readonly failures: Readonly<Record<string,{readonly message:string;readonly attemptIds:readonly string[]}>>;
  readonly configuration: FeedbackConfiguration | null;
  readonly configurationError: string | null;
  readonly storageError: string | null;
  readonly loading: boolean;
}
const INITIAL: FeedbackClientSnapshot = Object.freeze({records:[],pending:[],failures:{},configuration:null,configurationError:null,storageError:null,loading:false});
function object(value:unknown): value is Record<string,unknown> {return value !== null && typeof value === "object" && !Array.isArray(value);}
export function canonicalSavedFeedback(value:unknown): SavedFeedback|null {
  if(!object(value) || !object(value.snapshot) || typeof value.configurationKey!=="string" || value.configurationKey.length>200) return null;
  const s=value.snapshot;
  if(s.schemaVersion!==1 || typeof s.id!=="string" || s.id.length>300 || typeof s.createdAt!=="number" || !Number.isFinite(s.createdAt) || !["solfege","letters"].includes(String(s.noteNaming)) || typeof s.showOctave!=="boolean" || !Array.isArray(s.attempts) || s.attempts.length<1 || s.attempts.length>3 || !s.attempts.every(isAttemptSummary)) return null;
  if(s.context!==undefined&&!isAnalysisContext(s.context))return null;
  const snapshot=s as unknown as AnalysisSnapshot;
  if(snapshot.fingerprint!==analysisFingerprint(snapshot.attempts,snapshot.noteNaming,snapshot.showOctave,snapshot.context) || snapshot.comparable!==comparableAttempts(snapshot.attempts)) return null;
  const result=parseFeedbackResult(value.result,snapshot);
  return result?immutableCopy({snapshot,result,configurationKey:value.configurationKey}):null;
}
export function isSavedFeedback(value:unknown): value is SavedFeedback {return canonicalSavedFeedback(value)!==null;}
export function validateFeedbackSetting(setting:unknown): StoredSetting {
  if(!object(setting) || typeof setting.key!=="string" || !isSavedFeedback(setting.value) || setting.key!==FEEDBACK_STORAGE_PREFIX+setting.value.result.requestId || typeof setting.updatedAt!=="number" || !Number.isFinite(setting.updatedAt)) throw new Error("La copia contiene feedback inválido.");
  return {key:setting.key,value:canonicalSavedFeedback(setting.value)!,updatedAt:setting.updatedAt,schemaVersion:DATABASE_SCHEMA_VERSION};
}
export interface FeedbackPersistence { read():Promise<readonly SavedFeedback[]>; save(record:SavedFeedback):Promise<void>; }
export function feedbackPersistence(database:PianoTrainerDatabase=getDatabase()):FeedbackPersistence {
  return {
    async read(){return (await database.settings.where("key").startsWith(FEEDBACK_STORAGE_PREFIX).toArray()).map(row=>canonicalSavedFeedback(row.value)).filter((row):row is SavedFeedback=>row!==null).sort((a,b)=>b.result.createdAt-a.result.createdAt);},
    async save(input){
      const value=canonicalSavedFeedback(input);
      if(!value) throw new Error("No se pudo validar el feedback para guardarlo.");
      await database.transaction("rw",database.settings,async()=>{
        await database.settings.put({key:FEEDBACK_STORAGE_PREFIX+value.result.requestId,value,updatedAt:value.result.createdAt,schemaVersion:DATABASE_SCHEMA_VERSION});
        const rows=await database.settings.where("key").startsWith(FEEDBACK_STORAGE_PREFIX).toArray();
        rows.sort((a,b)=>b.updatedAt-a.updatedAt);
        // Saved feedback is user history, never evicted to enforce a detail limit.
      });
    },
  };
}
export interface FeedbackClientDependencies { readonly fetch?:typeof fetch; readonly persistence?:FeedbackPersistence; readonly requestId?:()=>string; }
/** Only request() issues POST, and only the informed button calls request(). No retries or mount effects. */
export class FeedbackClient {
  private state:FeedbackClientSnapshot=INITIAL;
  private readonly listeners=new Set<()=>void>();
  private loading:Promise<void>|null=null;
  private configLoading:Promise<void>|null=null;
  private readonly inFlight=new Map<string,Promise<SavedFeedback>>();
  private readonly storage:FeedbackPersistence;
  private readonly fetcher:typeof fetch;
  private readonly newId:()=>string;
  constructor(dependencies:FeedbackClientDependencies={}) {
    this.storage=dependencies.persistence??feedbackPersistence();
    this.fetcher=dependencies.fetch??((...args)=>fetch(...args));
    this.newId=dependencies.requestId??(()=>crypto.randomUUID());
  }
  getSnapshot=()=>this.state;
  getServerSnapshot=()=>INITIAL;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  private publish(patch:Partial<FeedbackClientSnapshot>){this.state=Object.freeze({...this.state,...patch});for(const listener of this.listeners)listener();}
  load=(refresh=false):Promise<void>=>{
    if(this.loading&&!refresh)return this.loading;
    this.publish({loading:true});
    this.loading=this.storage.read().then(records=>{
      const all=new Map(this.state.records.map(item=>[item.result.requestId,item]));
      records.forEach(item=>{const canonical=canonicalSavedFeedback(item);if(canonical)all.set(canonical.result.requestId,canonical);});
      this.publish({records:[...all.values()].sort((a,b)=>b.result.createdAt-a.result.createdAt),loading:false});
    }).catch(()=>this.publish({loading:false,storageError:"No se pudo leer el feedback guardado de este navegador."}));
    return this.loading;
  };
  /** Local configuration endpoint; this never calls OpenAI. */
  loadConfiguration=(refresh=false):Promise<void>=>{
    if(this.configLoading&&!refresh)return this.configLoading;
    this.configLoading=this.fetcher("/api/feedback",{credentials:"same-origin",cache:"no-store"}).then(async response=>{
      if(!response.ok)throw new Error();
      const value:unknown=await response.json();
      if(!object(value)||typeof value.configured!=="boolean"||typeof value.model!=="string"||!object(value.limits)||typeof value.limits.timeoutMs!=="number")throw new Error();
      this.publish({configuration:value as unknown as FeedbackConfiguration,configurationError:null});
    }).catch(()=>this.publish({configurationError:"No se pudo comprobar la configuración de IA. La práctica sigue disponible."}));
    return this.configLoading;
  };
  cached(snapshot:AnalysisSnapshot):SavedFeedback|undefined {
    const key=this.configurationKey();
    return this.state.records.find(item=>item.snapshot.fingerprint===snapshot.fingerprint && item.configurationKey===key);
  }
  private configurationKey(model=this.state.configuration?.model??"unconfigured"){return `${FEEDBACK_PROMPT_VERSION}:${model}:${this.state.configuration?.limits.outputTokens??"unknown"}`;}
  request(snapshotInput:AnalysisSnapshot,regenerate=false):Promise<SavedFeedback> {
    if(!snapshotInput.attempts.some(item=>item.metrics.attacks>0 || (item.metrics.missedNotes??0)>0 || (item.silences?.evaluated??0)>0))return Promise.reject(new Error("Practica primero para recibir feedback"));
    const key=`${snapshotInput.fingerprint}:${this.configurationKey()}`;
    const pending=this.inFlight.get(key);if(pending)return pending;
    const cached=!regenerate&&this.cached(snapshotInput);if(cached)return Promise.resolve(cached);
    if(!this.state.configuration?.configured)return Promise.reject(new Error("IA sin configurar. Añade OPENAI_API_KEY en el servidor para usarla."));
    const snapshot=immutableCopy(snapshotInput),requestId=this.newId(),configurationKey=this.configurationKey();
    const request={requestId,snapshot,regenerate};
    const failures={...this.state.failures};delete failures[snapshot.fingerprint];
    this.publish({pending:[...this.state.pending,{requestId,fingerprint:snapshot.fingerprint,attemptIds:snapshot.attempts.map(item=>item.id)}],failures});
    const task=(async()=>{
      try {
        const response=await this.fetcher("/api/feedback",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","X-Piano-Feedback":"1"},body:JSON.stringify(request)});
        const value:unknown=await response.json().catch(()=>null);
        if(!response.ok) {
          const safeMessages:Record<string,string>={not_configured:"IA sin configurar. Revisa OPENAI_API_KEY en el servidor.",authentication:"OpenAI rechazó la clave configurada. Revisa el entorno del servidor.",quota:"No hay cuota disponible para esta petición. Revisa tu cuenta antes de reintentar.",timeout:"Se agotó el tiempo de espera. Puedes reintentar manualmente; la petición anterior podría haberse procesado.",rate_limit:"Espera un momento antes de volver a pedir feedback.",busy:"Ya hay un análisis en curso. Espera a que termine.",invalid_response:"La respuesta no pudo verificarse. El resumen local se conserva."};
          const code=object(value)&&typeof value.code==="string"?value.code.toLowerCase():"";
          throw new Error(safeMessages[code]??"No se pudo obtener feedback verificado. Conservamos tus resultados; puedes reintentar manualmente.");
        }
        const result=parseFeedbackResult(value,snapshot);
        if(!result || result.requestId!==requestId)throw new Error("La respuesta no corresponde a este intento. El resumen local se conserva.");
        const saved=immutableCopy({snapshot,result,configurationKey:result.model===this.state.configuration?.model?configurationKey:this.configurationKey(result.model)});
        this.publish({records:[saved,...this.state.records.filter(item=>item.result.requestId!==result.requestId)]});
        try{await this.storage.save(saved);}catch{this.publish({storageError:"El feedback está disponible, pero no se pudo guardarlo en este navegador. Conserva una copia antes de cerrar."});}
        return saved;
      }catch(error){
        const message=error instanceof Error && !/fetch|network|json|token|key=/i.test(error.message)?error.message:"No se pudo completar la petición. Tus resultados locales siguen guardados.";
        this.publish({failures:{...this.state.failures,[snapshot.fingerprint]:{message,attemptIds:snapshot.attempts.map(item=>item.id)}}});
        throw new Error(message);
      }finally{
        this.inFlight.delete(key);this.publish({pending:this.state.pending.filter(item=>item.requestId!==requestId)});
      }
    })();
    this.inFlight.set(key,task);return task;
  }
}
export const feedbackClient=new FeedbackClient();
