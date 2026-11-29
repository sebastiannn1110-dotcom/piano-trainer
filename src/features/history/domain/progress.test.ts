import {describe,expect,it} from "vitest";
import {feedbackSnapshot} from "@/features/feedback/domain/feedback-fixtures";
import {aggregateProgress,comparableProgress,localDay} from "./progress";
describe("historical aggregates",()=>{
 it("weights denominators, retains over one hundred attempts and deduplicates revisions",()=>{
  const base=feedbackSnapshot().attempts[0]!;
  const a={...base,id:"a",metrics:{...base.metrics,attacks:1,correctAttacks:1,errorAttacks:0}};
  const b={...base,id:"b",metrics:{...base.metrics,attacks:99,correctAttacks:0,errorAttacks:99}};
  expect(aggregateProgress([a,b,{...a,revision:1}]).accuracy).toBe(.01);
  expect(aggregateProgress(Array.from({length:150},(_,i)=>({...base,id:String(i)}))).attempts).toBe(150);
 });
 it("excludes unknown rhythm weights and never mixes incomparable attempts into an improvement claim",()=>{
  const base=feedbackSnapshot().attempts[0]!;
  expect(aggregateProgress([{...base,metrics:{...base.metrics,rhythmScore:1}}]).rhythm.value).toBeNull();
  expect(aggregateProgress([{...base,metrics:{...base.metrics,rhythmScore:1,rhythmSamples:1}},{...base,id:"b",metrics:{...base.metrics,rhythmScore:0,rhythmSamples:99}}]).rhythm.value).toBe(.01);
  expect(comparableProgress([base,{...base,id:"other",hand:"left"}])).toContain("no hay dos");
  expect(comparableProgress([base,{...base,id:"other",scoreVersion:"different"}])).toContain("no hay dos");
 });
 it("uses calendar dates in the local timezone",()=>{const date=new Date(2026,0,2,0,0,0);expect(localDay(date.getTime())).toBe("2026-01-02");expect(localDay(date.getTime()-1)).toBe("2026-01-01");});
});
