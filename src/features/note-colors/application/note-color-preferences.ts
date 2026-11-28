"use client";
import { useEffect, useSyncExternalStore } from "react";
import { DATABASE_SCHEMA_VERSION, getDatabase } from "@/core/storage/database";
import { DEFAULT_NOTE_COLOR_PREFERENCES, DEFAULT_NOTE_PALETTE, NOTE_COLOR_KEY, normalizeNoteColorPreferences, type NoteColorPreferences } from "../domain/note-colors";
export interface NoteColorPersistence { read():Promise<unknown>; write(value:NoteColorPreferences):Promise<void>; }
const persistence:NoteColorPersistence = {
  async read(){return (await getDatabase().settings.get(NOTE_COLOR_KEY))?.value;},
  async write(value){await getDatabase().settings.put({key:NOTE_COLOR_KEY,value,updatedAt:Date.now(),schemaVersion:DATABASE_SCHEMA_VERSION});},
};
/** Presentation only: this store never receives musical input or starts requests. */
export class NoteColorPreferencesStore {
  private snapshot=DEFAULT_NOTE_COLOR_PREFERENCES;
  private listeners=new Set<()=>void>();
  private loading:Promise<void>|null=null;
  private writes=Promise.resolve();
  private revision=0;
  private error:string|null=null;
  constructor(private readonly storage:NoteColorPersistence=persistence){}
  getSnapshot=()=>this.snapshot;
  getServerSnapshot=()=>DEFAULT_NOTE_COLOR_PREFERENCES;
  getPersistenceError=()=>this.error;
  exportPreferences=()=>this.snapshot;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  load=(reload=false):Promise<void>=>{
    if(this.loading && !reload)return this.loading;
    const revision=this.revision;
    this.loading=this.writes.then(()=>this.storage.read()).then(value=>{const normalized=normalizeNoteColorPreferences(value);if(normalized && revision===this.revision)this.publish(normalized);}).catch(()=>{this.error="No se pudo recuperar la paleta guardada.";});
    return this.loading;
  };
  setPreferences=(patch:Partial<NoteColorPreferences>):void=>{
    const normalized=normalizeNoteColorPreferences({...this.snapshot,...patch});if(!normalized)return;
    this.revision++;this.publish(normalized);
    this.writes=this.writes.then(()=>this.storage.write(normalized)).then(()=>{this.error=null;}).catch(()=>{this.error="La paleta funciona ahora, pero no se pudo guardar.";});
  };
  restorePalette=()=>this.setPreferences({colors:DEFAULT_NOTE_PALETTE});
  flush=()=>this.writes;
  private publish(value:NoteColorPreferences){
    if(JSON.stringify(value)===JSON.stringify(this.snapshot))return;
    this.snapshot=value;for(const listener of this.listeners)listener();
  }
}
export const noteColorPreferencesStore=new NoteColorPreferencesStore();
export function useNoteColorPreferences():NoteColorPreferences {
  const value=useSyncExternalStore(noteColorPreferencesStore.subscribe,noteColorPreferencesStore.getSnapshot,noteColorPreferencesStore.getServerSnapshot);
  useEffect(()=>{void noteColorPreferencesStore.load();},[]);
  return value;
}
