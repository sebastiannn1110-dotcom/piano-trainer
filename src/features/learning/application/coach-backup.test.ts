import { afterEach,describe,expect,it } from "vitest";
import { PianoTrainerDatabase } from "@/core/storage/database";
import { exportLearningBackup,restoreLearningBackup } from "./learning-storage";
import { NOTE_COLOR_KEY,DEFAULT_NOTE_COLOR_PREFERENCES } from "@/features/note-colors/domain/note-colors";
import { historySettingKey } from "@/features/history/application/history-storage";
import { FEEDBACK_STORAGE_PREFIX,type SavedFeedback } from "@/features/feedback/application/feedback-client";
import { feedbackSnapshot,feedbackReport } from "@/features/feedback/domain/feedback-fixtures";
const databases:PianoTrainerDatabase[]=[];
function database(){const db=new PianoTrainerDatabase(`coach-backup-${crypto.randomUUID()}`);databases.push(db);return db;}
afterEach(async()=>{await Promise.all(databases.splice(0).map(db=>db.delete()));});
function records(){const snapshot=feedbackSnapshot({detailEventCount:0,detailTruncated:true});const a=snapshot.attempts[0]!;const feedback:SavedFeedback={snapshot,configurationKey:"piano-coach-1:mock-model",result:{schemaVersion:1,requestId:"request-one",snapshotId:snapshot.id,fingerprint:snapshot.fingerprint,model:"mock-model",createdAt:5000,attempts:[{id:a.id,revision:a.revision,scoreVersion:a.scoreVersion}],report:feedbackReport(snapshot)}};return[
 {key:NOTE_COLOR_KEY,value:{...DEFAULT_NOTE_COLOR_PREFERENCES,enabled:true},updatedAt:5000,schemaVersion:2},
 {key:historySettingKey(a.id),value:{summary:a,events:[]},updatedAt:5000,schemaVersion:2},
 {key:FEEDBACK_STORAGE_PREFIX+feedback.result.requestId,value:feedback,updatedAt:5000,schemaVersion:2},
];}
describe("additive history, feedback and palette backups",()=>{
 it("moves all new data to another origin and never exports credentials",async()=>{const a=database(),b=database();await a.settings.bulkPut(records());await a.settings.put({key:"private.setting",value:"synthetic-secret",updatedAt:1,schemaVersion:2});const blob=await exportLearningBackup(a),text=await blob.text();expect(text).not.toContain("synthetic-secret");await restoreLearningBackup({size:blob.size,text:async()=>text},b);for(const record of records())expect((await b.settings.get(record.key))?.value).toEqual(record.value);expect((await restoreLearningBackup({size:blob.size,text:async()=>text},b)).added).toBe(0);});
 it("preserves existing colors and accepts a previous-schema empty backup",async()=>{const db=database();await db.settings.put({key:NOTE_COLOR_KEY,value:DEFAULT_NOTE_COLOR_PREFERENCES,updatedAt:9999,schemaVersion:2});const text=JSON.stringify({schema:"piano-trainer-learning-1",records:records()});await restoreLearningBackup({size:text.length,text:async()=>text},db);expect((await db.settings.get(NOTE_COLOR_KEY))?.value).toEqual(DEFAULT_NOTE_COLOR_PREFERENCES);const old=JSON.stringify({schema:"piano-trainer-learning-1",records:[]});await expect(restoreLearningBackup({size:old.length,text:async()=>old},db)).resolves.toEqual({added:0,preserved:0});});
 it("validates all feedback evidence before writing anything",async()=>{const db=database(),bad=records();const value=bad[2]!.value as SavedFeedback;bad[2]!.value={...value,result:{...value.result,report:{...value.result.report,summary:{...value.result.report.summary,evidenceIds:["other-attempt"]}}}};const text=JSON.stringify({schema:"piano-trainer-learning-1",records:bad});await expect(restoreLearningBackup({size:text.length,text:async()=>text},db)).rejects.toThrow(/feedback inválido/);expect(await db.settings.count()).toBe(0);});
});
