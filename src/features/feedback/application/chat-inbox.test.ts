import {afterEach,describe,expect,it} from "vitest";
import {PianoTrainerDatabase} from "@/core/storage/database";
import {feedbackSnapshot} from "../domain/feedback-fixtures";
import {ChatInbox,CHAT_INBOX_KEY} from "./chat-inbox";
const databases:PianoTrainerDatabase[]=[];
afterEach(async()=>{await Promise.all(databases.splice(0).map(db=>db.delete()));});
describe("local inbox",()=>{
 it("persists one unread summary per attempt, reading and reload are idempotent",async()=>{
  const database=new PianoTrainerDatabase(`chat-test-${crypto.randomUUID()}`);databases.push(database);
  const inbox=new ChatInbox(database,()=>1000);await inbox.load();const attempt=feedbackSnapshot().attempts[0]!;
  inbox.observe([attempt],[]);inbox.observe([{...attempt,revision:9}],[]);await inbox.flush();expect(inbox.getSnapshot().messages).toHaveLength(1);expect(inbox.getSnapshot().messages[0]?.read).toBe(false);
  inbox.read([`local:${attempt.id}`]);await inbox.flush();const restored=new ChatInbox(database,()=>5000);await restored.load();restored.observe([attempt],[]);expect(restored.getSnapshot().messages).toHaveLength(1);expect(restored.getSnapshot().messages[0]?.read).toBe(true);
  expect((await database.settings.get(CHAT_INBOX_KEY))?.value).toHaveLength(1);
 });
 it("historical records and unresolved results do not generate new notifications",async()=>{
  const database=new PianoTrainerDatabase(`chat-test-${crypto.randomUUID()}`);databases.push(database);const inbox=new ChatInbox(database,()=>4000);await inbox.load();const attempt=feedbackSnapshot().attempts[0]!;
  inbox.observe([attempt,{...attempt,id:"pending",endedAt:5000,pending:{chord:false,durations:1,acousticDelivery:false}}],[]);expect(inbox.getSnapshot().messages).toHaveLength(0);
 });
});
