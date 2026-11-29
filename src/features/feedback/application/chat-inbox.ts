import {DATABASE_SCHEMA_VERSION,getDatabase,type PianoTrainerDatabase} from "@/core/storage/database";
import type {AttemptSummary} from "@/features/history/domain/practice-attempt";
import type {SavedFeedback} from "./feedback-client";
export const CHAT_INBOX_KEY="practice-chat.v1.inbox";
export interface ChatMessage {readonly id:string;readonly attemptId:string;readonly kind:"local"|"ai";readonly createdAt:number;readonly read:boolean;}
interface InboxSnapshot {readonly messages:readonly ChatMessage[];readonly loaded:boolean;readonly error:string|null;}
const INITIAL:InboxSnapshot=Object.freeze({messages:[],loaded:false,error:null});
export function isChatInbox(value:unknown):value is readonly ChatMessage[]{return Array.isArray(value)&&value.length<=100_000&&new Set(value.map(item=>item?.id)).size===value.length&&value.every(item=>item&&typeof item.id==="string"&&item.id.length<=400&&typeof item.attemptId==="string"&&item.attemptId.length<=300&&["local","ai"].includes(item.kind)&&typeof item.read==="boolean"&&typeof item.createdAt==="number"&&Number.isFinite(item.createdAt));}
/** An inbox stores read state only. No method can call the AI endpoint. */
export class ChatInbox {
  private snapshot=INITIAL;
  private listeners=new Set<()=>void>();
  private startedAt:number;
  constructor(private readonly database:PianoTrainerDatabase=getDatabase(),private readonly now:()=>number=Date.now){this.startedAt=now();}
  flush(){return this.queue;}
  private queue=Promise.resolve();
  private loading:Promise<void>|null=null;
  getSnapshot=()=>this.snapshot;
  getServerSnapshot=()=>INITIAL;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  private publish(patch:Partial<InboxSnapshot>){this.snapshot={...this.snapshot,...patch};for(const listener of this.listeners)listener();}
  load(refresh=false){if(refresh)this.loading=null;return this.loading??=(async()=>{try{const row=await this.database.settings.get(CHAT_INBOX_KEY);this.publish({messages:isChatInbox(row?.value)?row.value:[],loaded:true});}catch{this.publish({loaded:true,error:"No se pudo leer el estado de mensajes. Puedes consultar los resúmenes en Progreso."});}})();}
  observe(attempts:readonly AttemptSummary[],reports:readonly SavedFeedback[],loadingReports=false){
    if(!this.snapshot.loaded)return;
    const additions:ChatMessage[]=[];
    for(const attempt of attempts)if(attempt.endedAt!==null&&attempt.endedAt>=this.startedAt&&!attempt.pending.durations&&!attempt.pending.acousticDelivery)additions.push({id:`local:${attempt.id}`,attemptId:attempt.id,kind:"local",createdAt:attempt.endedAt,read:false});
    if(!loadingReports)for(const report of reports)if(report.result.createdAt>=this.startedAt)additions.push({id:`ai:${report.result.requestId}`,attemptId:report.snapshot.attempts[0]!.id,kind:"ai",createdAt:report.result.createdAt,read:false});
    const existing=new Set(this.snapshot.messages.map(message=>message.id)),fresh=additions.filter(message=>!existing.has(message.id));
    if(fresh.length){this.publish({messages:[...this.snapshot.messages,...fresh]});this.save();}
  }
  read(ids:readonly string[]){const selected=new Set(ids);if(!this.snapshot.messages.some(message=>!message.read&&selected.has(message.id)))return;this.publish({messages:this.snapshot.messages.map(message=>selected.has(message.id)?{...message,read:true}:message)});this.save();}
  private save(){const messages=this.snapshot.messages;this.queue=this.queue.then(async()=>{await this.database.settings.put({key:CHAT_INBOX_KEY,value:messages,updatedAt:this.now(),schemaVersion:DATABASE_SCHEMA_VERSION});}).catch(()=>{this.publish({error:"No se pudo guardar la lectura de mensajes. Exporta una copia cuando el almacenamiento esté disponible."});});}
}

export const chatInbox=new ChatInbox();
