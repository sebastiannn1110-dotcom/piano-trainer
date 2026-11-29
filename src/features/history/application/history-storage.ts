import { DATABASE_SCHEMA_VERSION, getDatabase, type PianoTrainerDatabase } from "@/core/storage/database";
import { HISTORY_ATTEMPT_LIMIT, immutableCopy, isStoredAttempt, type StoredAttempt } from "../domain/practice-attempt";

export const HISTORY_STORAGE_PREFIX = "practice-history.v1.attempt.";
export const HISTORY_CHANGED_EVENT = "piano-trainer-history-changed";
export interface HistoryPage { readonly entries: readonly StoredAttempt[]; readonly total: number; readonly page: number; readonly pageSize: number; }
export interface HistoryRepository {
  list(page?: number, pageSize?: number): Promise<HistoryPage>;
  get(id: string): Promise<StoredAttempt | null>;
  save(attempt: StoredAttempt): Promise<void>;
}
function notify() { if (typeof window !== "undefined") window.dispatchEvent(new Event(HISTORY_CHANGED_EVENT)); }
export function historySettingKey(id: string): string { return HISTORY_STORAGE_PREFIX + encodeURIComponent(id); }
/** Detail is bounded; historical facts and stable identities are never discarded. */
export function compactAttempt(attempt:StoredAttempt):StoredAttempt {
  return {summary:{...attempt.summary,detailEventCount:0,detailTruncated:attempt.summary.totalRecordedEvents>0||attempt.summary.detailTruncated},events:[]};
}
/** Additive migration: uses the existing settings store; leaves legacy progress and songs untouched. */
export class IndexedDbHistoryRepository implements HistoryRepository {
  constructor(private readonly database: PianoTrainerDatabase = getDatabase()) {}
  async list(page = 0, pageSize = 10): Promise<HistoryPage> {
    const safeSize = Math.max(1,Math.min(20,Math.trunc(pageSize)));
    const safePage = Math.max(0,Math.trunc(page));
    const records = await this.database.settings.where("key").startsWith(HISTORY_STORAGE_PREFIX).toArray();
    const entries = records.map(item=>item.value).filter(isStoredAttempt).sort((a,b)=>b.summary.startedAt-a.summary.startedAt || b.summary.updatedAt-a.summary.updatedAt);
    return {entries:entries.slice(safePage*safeSize,(safePage+1)*safeSize),total:entries.length,page:safePage,pageSize:safeSize};
  }
  async get(id: string): Promise<StoredAttempt | null> {
    const item = await this.database.settings.get(historySettingKey(id));
    return isStoredAttempt(item?.value) ? item.value : null;
  }
  async save(attempt: StoredAttempt): Promise<void> {
    if (!isStoredAttempt(attempt)) throw new Error("El intento de práctica no es válido.");
    await this.database.transaction("rw",this.database.settings,async()=>{
      const key = historySettingKey(attempt.summary.id);
      const preceding = await this.database.settings.get(key);
      if (isStoredAttempt(preceding?.value) && preceding.value.summary.revision > attempt.summary.revision) return;
      await this.database.settings.put({key,value:attempt,updatedAt:attempt.summary.updatedAt,schemaVersion:DATABASE_SCHEMA_VERSION});
      const entries = await this.database.settings.where("key").startsWith(HISTORY_STORAGE_PREFIX).toArray();
      entries.sort((a,b)=>b.updatedAt-a.updatedAt);
      for(const item of entries.slice(HISTORY_ATTEMPT_LIMIT))if(isStoredAttempt(item.value)&&item.value.events.length)await this.database.settings.put({...item,value:compactAttempt(item.value)});
    });
  }
}
export class MemoryHistoryRepository implements HistoryRepository {
  private readonly entries = new Map<string,StoredAttempt>();
  async list(page = 0, pageSize = 10): Promise<HistoryPage> {
    const all = [...this.entries.values()].sort((a,b)=>b.summary.startedAt-a.summary.startedAt);
    return {entries:all.slice(page*pageSize,(page+1)*pageSize),total:all.length,page,pageSize};
  }
  async get(id: string): Promise<StoredAttempt | null> { return this.entries.get(id) ?? null; }
  async save(attempt: StoredAttempt): Promise<void> {
    if (!isStoredAttempt(attempt)) throw new Error("El intento de práctica no es válido.");
    const current = this.entries.get(attempt.summary.id);
    if (!current || current.summary.revision <= attempt.summary.revision) this.entries.set(attempt.summary.id,immutableCopy(attempt));
    for(const item of [...this.entries.values()].sort((a,b)=>b.summary.updatedAt-a.summary.updatedAt).slice(HISTORY_ATTEMPT_LIMIT))if(item.events.length)this.entries.set(item.summary.id,compactAttempt(item));
  }
}
export async function exportAttemptHistory(database: PianoTrainerDatabase = getDatabase()): Promise<readonly StoredAttempt[]> {
  const records = await database.settings.where("key").startsWith(HISTORY_STORAGE_PREFIX).toArray();
  return records.map(item=>item.value).filter(isStoredAttempt).sort((a,b)=>b.summary.updatedAt-a.summary.updatedAt);
}
export function validateAttemptHistoryExport(value: unknown): readonly StoredAttempt[] {
  if (!Array.isArray(value) || value.length>100_000 || !value.every(isStoredAttempt) || new Set(value.map(item=>item.summary.id)).size!==value.length) throw new Error("La copia contiene un historial no válido o supera 100 000 resúmenes. Conserva el archivo original.");
  return value;
}
export async function importAttemptHistory(value: unknown, database: PianoTrainerDatabase = getDatabase()): Promise<void> {
  const attempts = validateAttemptHistoryExport(value);
  await database.transaction("rw",database.settings,async()=>{
    for (const attempt of attempts) {
      const key = historySettingKey(attempt.summary.id), current = await database.settings.get(key);
      if (isStoredAttempt(current?.value) && current.value.summary.revision > attempt.summary.revision) continue;
      await database.settings.put({key,value:attempt,updatedAt:attempt.summary.updatedAt,schemaVersion:DATABASE_SCHEMA_VERSION});
    }
    const all = await database.settings.where("key").startsWith(HISTORY_STORAGE_PREFIX).toArray();
    all.sort((a,b)=>b.updatedAt-a.updatedAt);
    for(const item of all.slice(HISTORY_ATTEMPT_LIMIT))if(isStoredAttempt(item.value)&&item.value.events.length)await database.settings.put({...item,value:compactAttempt(item.value)});
  });
  notify();
}
