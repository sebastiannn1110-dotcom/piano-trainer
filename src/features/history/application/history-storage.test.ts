import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PianoTrainerDatabase } from '@/core/storage/database';
import { HISTORY_ATTEMPT_LIMIT, type StoredAttempt, isAttemptSummary } from '../domain/practice-attempt';
import { exportAttemptHistory, importAttemptHistory, IndexedDbHistoryRepository, validateAttemptHistoryExport } from './history-storage';
import { exportLearningBackup,restoreLearningBackup } from '@/features/learning/application/learning-storage';
import { DEFAULT_PRACTICE_PREFERENCES,IndexedDbPracticePreferencesRepository } from '@/features/practice/application/practice-preferences';
import { CHAT_INBOX_KEY } from '@/features/feedback/application/chat-inbox';

export function attempt(id='a', revision=1):StoredAttempt {
  return {summary:{schemaVersion:1,id,sessionId:'session',runId:'practice-1',revision,scoreId:'do-re-mi',scoreVersion:'hash',title:'Do Re Mi',startedAt:100,updatedAt:revision+100,endedAt:120,status:'completed',hand:'both',mode:'learning',inputSource:'midi',tempoBpm:72,speedPercent:100,range:null,activeMs:2000,pausedMs:300,pauseCount:1,metrics:{attacks:1,correctAttacks:1,errorAttacks:0,extraNotes:0,expectedEvents:3,completedEvents:1,missedNotes:null,incompleteChords:0,accuracy:1,rhythmScore:null,durationScore:null,early:null,onTime:null,late:null},capabilities:{notes:true,rhythm:false,keyDuration:false,dynamics:false,pedal:false,acousticEstimate:false},evidence:[],detailTruncated:true,detailEventCount:0,totalRecordedEvents:1,limitations:['Resumen sin detalle de eventos.'],uncertainObservations:0,acousticConfidence:{samples:0,minimum:null,mean:null},pending:{chord:false,durations:0,acousticDelivery:false}},events:[]};
}
let database:PianoTrainerDatabase;
beforeEach(()=>{database=new PianoTrainerDatabase(`history-${crypto.randomUUID()}`);});
afterEach(async()=>{await database.delete();});
describe('additive history storage and compatible backup',()=>{
  it('round-trips preparation, rest policy and history without duplicate or new unread imported messages',async()=>{
    await new IndexedDbHistoryRepository(database).save(attempt('portable-practice'));
    await new IndexedDbPracticePreferencesRepository(database).save({...DEFAULT_PRACTICE_PREFERENCES,preparationSeconds:11,resumePreparation:true,respectRests:false,restToleranceMs:120,visualCounter:false,metronomeEnabled:true});
    await database.settings.put({key:CHAT_INBOX_KEY,value:[{id:'local:portable-practice',attemptId:'portable-practice',kind:'local',createdAt:120,read:false}],schemaVersion:2,updatedAt:120});
    const blob=await exportLearningBackup(database),text=await blob.text(),other=new PianoTrainerDatabase(`practice-backup-${crypto.randomUUID()}`);
    try{
      const file={size:blob.size,text:async()=>text};await restoreLearningBackup(file,other);await restoreLearningBackup(file,other);
      expect(await exportAttemptHistory(other)).toHaveLength(1);
      expect(await new IndexedDbPracticePreferencesRepository(other).get()).toMatchObject({preparationSeconds:11,resumePreparation:true,respectRests:false,restToleranceMs:120,visualCounter:false,metronomeEnabled:true});
      expect((await other.settings.get(CHAT_INBOX_KEY))?.value).toEqual([{id:'local:portable-practice',attemptId:'portable-practice',kind:'local',createdAt:120,read:true}]);
    }finally{await other.delete();}
  });
  it('leaves legacy progress, MIDI preferences and songs untouched and paginates new attempts',async()=>{
    await database.settings.put({key:'learning.v1.history.old',value:{old:true},updatedAt:1,schemaVersion:2});
    await database.settings.put({key:'midi.input.preference',value:{id:'existing'},updatedAt:1,schemaVersion:2});
    const storage=new IndexedDbHistoryRepository(database);
    for(let index=0;index<12;index++)await storage.save(attempt(`test-${index}`,index+1));
    const first=await storage.list(0,10),second=await storage.list(1,10);
    expect(first.total).toBe(12);expect(first.entries).toHaveLength(10);expect(second.entries).toHaveLength(2);
    expect((await database.settings.get('learning.v1.history.old'))?.value).toEqual({old:true});
    expect((await database.settings.get('midi.input.preference'))?.value).toEqual({id:'existing'});
    expect(await database.songs.count()).toBe(0);
  });
  it('never overwrites a newer revision with an older asynchronous write',async()=>{
    const storage=new IndexedDbHistoryRepository(database);
    await storage.save(attempt('a',4));await storage.save(attempt('a',2));
    expect((await storage.get('a'))?.summary.revision).toBe(4);
  });
  it('exports and restores an immutable measured summary in another database without personal files',async()=>{
    const storage=new IndexedDbHistoryRepository(database);await storage.save(attempt('portable'));
    const data=await exportAttemptHistory(database),other=new PianoTrainerDatabase(`history-other-${crypto.randomUUID()}`);
    try{
      await importAttemptHistory(JSON.parse(JSON.stringify(data)),other);
      expect((await new IndexedDbHistoryRepository(other).get('portable'))).toEqual(attempt('portable'));
      expect((await other.settings.toArray()).every(item=>item.key.startsWith('practice-history.v1.attempt.'))).toBe(true);
    }finally{await other.delete();}
  });
  it('validates the whole import before any writes and rejects mismatched evidence ids',async()=>{
    const corrupted=attempt('b');
    const bad={...corrupted,summary:{...corrupted.summary,evidence:[{id:'e',attemptId:'different',kind:'incorrect',count:1,measure:0,expectedEventId:null,noteIds:[],midiNumbers:[62],label:'Incorrecta'}]}};
    await expect(importAttemptHistory([attempt('good'),bad],database)).rejects.toThrow('no válido');
    expect(await database.settings.count()).toBe(0);
    expect(()=>validateAttemptHistoryExport([attempt('same'),attempt('same')])).toThrow('no válido');
    expect(isAttemptSummary({...attempt().summary,metrics:{...attempt().summary.metrics,attacks:10}})).toBe(false);
  });
  it('retains summaries past the detail limit without deleting legacy settings',async()=>{
    await database.settings.put({key:'learning.v1.checkpoint.legacy',value:{keep:true},updatedAt:1,schemaVersion:2});
    const storage=new IndexedDbHistoryRepository(database);
    await importAttemptHistory(Array.from({length:HISTORY_ATTEMPT_LIMIT},(_,index)=>attempt(`seed-${index}`,index+1)),database);
    await storage.save(attempt('newest',1000));
    expect((await storage.list()).total).toBe(HISTORY_ATTEMPT_LIMIT+1);
    expect(await storage.get('seed-0')).not.toBeNull();expect(await storage.get('newest')).not.toBeNull();
    expect(await database.settings.get('learning.v1.checkpoint.legacy')).toBeDefined();
  });
});
