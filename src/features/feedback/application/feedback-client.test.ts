import { describe,expect,it,vi } from "vitest";
import { FeedbackClient,type FeedbackPersistence,type SavedFeedback } from "./feedback-client";
import { feedbackSnapshot,feedbackReport } from "../domain/feedback-fixtures";
import type { FeedbackRequest,FeedbackResult } from "../domain/feedback-contract";
const configuration={configured:true,model:"mock-model",limits:{inputBytes:65536,outputTokens:1200,timeoutMs:30000,requestsPerMinute:3,requestsPerHour:10,concurrency:1}};
function result(request:FeedbackRequest):FeedbackResult{return{schemaVersion:1,requestId:request.requestId,snapshotId:request.snapshot.id,fingerprint:request.snapshot.fingerprint,model:"mock-model",createdAt:5000,attempts:request.snapshot.attempts.map(a=>({id:a.id,revision:a.revision,scoreVersion:a.scoreVersion})),report:feedbackReport(request.snapshot)};}
function persistence(){const rows:SavedFeedback[]=[];const store:FeedbackPersistence={read:async()=>rows,save:async row=>{rows.push(row);}};return{rows,store};}
function harness(options:{configured?:boolean}={}){
 const storage=persistence();let id=0;
 const fetcher=vi.fn<typeof fetch>(async(_url,init)=>init?.method==="POST"?Response.json(result(JSON.parse(String(init.body)))):Response.json({...configuration,configured:options.configured??true}));
 const client=new FeedbackClient({fetch:fetcher,persistence:storage.store,requestId:()=>`request-${++id}`});
 return{client,fetcher,...storage};
}
describe("explicit feedback client",()=>{
 it("construction and repeated loads do not post; configuration is local GET only",async()=>{const{client,fetcher}=harness();expect(fetcher).not.toHaveBeenCalled();await Promise.all([client.load(),client.load()]);expect(fetcher).not.toHaveBeenCalled();await Promise.all([client.loadConfiguration(),client.loadConfiguration()]);expect(fetcher).toHaveBeenCalledOnce();expect(fetcher.mock.calls[0]?.[1]?.method).toBeUndefined();});
 it("deduplicates clicks, stores the frozen source snapshot and never mutates new practice",async()=>{
  const{client,fetcher,rows}=harness();await client.loadConfiguration();let finish:(r:Response)=>void=()=>{};
  fetcher.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const snapshot=feedbackSnapshot();const one=client.request(snapshot),two=client.request(snapshot);expect(one).toBe(two);expect(fetcher).toHaveBeenCalledTimes(2);
  const request=JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body)) as FeedbackRequest;
  finish(Response.json(result(request)));const saved=await one;
  expect(saved.snapshot.attempts[0]?.revision).toBe(2);expect(Object.isFrozen(saved.snapshot.attempts[0])).toBe(true);expect(rows).toHaveLength(1);
  expect(client.getSnapshot().pending).toHaveLength(0);
 });
 it("rereads saved feedback without another paid request and regenerates only explicitly",async()=>{
  const{client,fetcher,store}=harness();await client.loadConfiguration();const snapshot=feedbackSnapshot();await client.request(snapshot);await client.request(snapshot);expect(fetcher).toHaveBeenCalledTimes(2);
  const next=new FeedbackClient({fetch:fetcher,persistence:store,requestId:()=>"request-new"});await next.load();await next.loadConfiguration();await next.request(snapshot);expect(fetcher).toHaveBeenCalledTimes(3);await next.request(snapshot,true);expect(fetcher).toHaveBeenCalledTimes(4);
 });
 it("does not retry quota or timeout failures automatically",async()=>{const{client,fetcher}=harness();await client.loadConfiguration();fetcher.mockResolvedValueOnce(Response.json({code:"QUOTA",message:"provider secret should never reach UI"},{status:429}));await expect(client.request(feedbackSnapshot())).rejects.toThrow(/cuota/);expect(fetcher).toHaveBeenCalledTimes(2);await Promise.resolve();expect(fetcher).toHaveBeenCalledTimes(2);await client.request(feedbackSnapshot());expect(fetcher).toHaveBeenCalledTimes(3);});
 it("requires evidence and configuration before posting",async()=>{const{client,fetcher}=harness({configured:false});await client.loadConfiguration();await expect(client.request(feedbackSnapshot())).rejects.toThrow(/sin configurar/);const empty=feedbackSnapshot({metrics:{...feedbackSnapshot().attempts[0]!.metrics,attacks:0,correctAttacks:0,errorAttacks:0,accuracy:null}});await expect(client.request(empty)).rejects.toThrow(/Practica primero/);expect(fetcher).toHaveBeenCalledTimes(1);});
 it("rejects feedback for another revision and never persists it",async()=>{const{client,fetcher,rows}=harness();await client.loadConfiguration();fetcher.mockImplementationOnce(async(_url,init)=>{const r=result(JSON.parse(String(init?.body)));return Response.json({...r,attempts:[{...r.attempts[0],revision:99}]});});await expect(client.request(feedbackSnapshot())).rejects.toThrow(/no corresponde/);expect(rows).toHaveLength(0);expect(client.getSnapshot().records).toHaveLength(0);});
 it("canonicalizes restored reports and freezes their required limitations",async()=>{
  const snapshot=feedbackSnapshot(),source=result({requestId:"restored",snapshot});
  const restored={snapshot,configurationKey:"mock",result:{...source,report:{...source.report,limitations:[]}}};
  const client=new FeedbackClient({persistence:{read:async()=>[restored],save:async()=>{}},fetch:vi.fn()});
  await client.load();const saved=client.getSnapshot().records[0]!;
  expect(saved.result.report.limitations.length).toBeGreaterThan(0);expect(Object.isFrozen(saved.result.report.limitations)).toBe(true);
  expect(source.report.limitations.length).toBeGreaterThan(0);expect(restored.result.report.limitations).toEqual([]);
 });

});
