import {describe,it,expect,vi} from "vitest";
import {NoteColorPreferencesStore} from "./note-color-preferences";
import {DEFAULT_NOTE_COLOR_PREFERENCES,DEFAULT_NOTE_PALETTE} from "../domain/note-colors";
describe("Note color preferences persistence",()=>{
 it("deduplicates loading and never automatically enables an absent preference",async()=>{
  const read=vi.fn(async()=>undefined),write=vi.fn(async()=>{});const store=new NoteColorPreferencesStore({read,write});
  await Promise.all([store.load(),store.load(),store.load()]);expect(read).toHaveBeenCalledTimes(1);expect(store.getSnapshot().enabled).toBe(false);expect(write).not.toHaveBeenCalled();
 });
 it("preserves edits made while an older asynchronous value loads",async()=>{
  let resolve:(value:unknown)=>void=()=>{};const old=new Promise(r=>{resolve=r;});const write=vi.fn(async()=>{});
  const store=new NoteColorPreferencesStore({read:()=>old,write});const loading=store.load();store.setPreferences({enabled:true});resolve(DEFAULT_NOTE_COLOR_PREFERENCES);await loading;await store.flush();expect(store.getSnapshot().enabled).toBe(true);expect(write).toHaveBeenCalledTimes(1);
 });
 it("validates, exports and restores the palette without changing mode or enabled state",async()=>{
  const write=vi.fn(async()=>{});const store=new NoteColorPreferencesStore({read:async()=>undefined,write});
  store.setPreferences({enabled:true,mode:"activity",colors:{...DEFAULT_NOTE_PALETTE,F:"#444444"}});
  store.setPreferences({colors:{...DEFAULT_NOTE_PALETTE,C:"unsafe"}});expect(store.getSnapshot().colors.F).toBe("#444444");
  store.restorePalette();await store.flush();expect(store.exportPreferences()).toEqual({enabled:true,mode:"activity",colors:DEFAULT_NOTE_PALETTE});expect(write).toHaveBeenCalledTimes(2);
 });
 it("keeps working in this session when optional storage fails",async()=>{
  const store=new NoteColorPreferencesStore({read:async()=>{throw Error();},write:async()=>{throw Error();}});await store.load();store.setPreferences({enabled:true});await store.flush();expect(store.getSnapshot().enabled).toBe(true);expect(store.getPersistenceError()).toBeTruthy();
 });
});
