import { describe,it,expect } from "vitest";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { buildSilenceTimeline,SilenceEvaluator } from "./silence-timeline";
function score(notes:string){return parseMusicXml(`<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><staves>2</staves><time><beats>4</beats><beat-type>4</beat-type></time><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>${notes}</measure></part></score-partwise>`);}
const rest=(duration:number,staff=1,voice=1)=>`<note><rest/><duration>${duration}</duration><voice>${voice}</voice><staff>${staff}</staff></note>`;
const note=(duration:number,staff=1)=>`<note><pitch><step>C</step><octave>4</octave></pitch><duration>${duration}</duration><voice>1</voice><staff>${staff}</staff></note>`;
describe("written silence timeline",()=>{
  it("retains exact rest identity and does not turn sustained notes into silence",()=>{
    const result=buildSilenceTimeline(score(note(2)+rest(1)+rest(1)));
    expect(result.written.map(r=>[r.start.value,r.end.value,r.voice])).toEqual([[2,3,"1"],[3,4,"1"]]);
    expect(result.spans.every(span=>span.startBeat>=2)).toBe(true);
  });
  it("a resting hand does not prohibit the other hand's legitimate note",()=>{
    const input=score(note(4)+"<backup><duration>4</duration></backup>"+rest(4,2));
    expect(buildSilenceTimeline(input).spans.every(span=>!span.total)).toBe(true);
    expect(buildSilenceTimeline(input,"left").spans.every(span=>span.total)).toBe(true);
  });
});
describe("physical silence evaluator",()=>{
  const intervals=[{id:"rest",measureIndex:0,startMs:1000,endMs:2000,total:true}];
  it("uses half-open capture boundaries, late releases, and one sustained infringement",()=>{
    const evaluator=new SilenceEvaluator(intervals,true,true,0);
    evaluator.key("on",0,60,200);evaluator.key("off",0,60,1000);evaluator.key("on",0,62,2000);
    expect(evaluator.evaluate(2200).satisfied).toBe(1);
    const held=new SilenceEvaluator(intervals,true,true,0);held.key("on",0,60,500);
    for(let frame=1000;frame<=2150;frame+=10)held.evaluate(frame);
    expect(held.evaluate(2200).results[0]!.violations).toHaveLength(1);
    expect(held.evaluate(2200).results[0]!.violations[0]!.durationMs).toBe(1000);
    held.key("off",0,60,1000);
    expect(held.evaluate(2200).satisfied).toBe(1);
  });
  it("separates attacks, moderate margins, disabled and unavailable dimensions",()=>{
    const strict=new SilenceEvaluator(intervals,true,true,0);strict.key("on",0,60,1000);strict.key("off",0,60,1100);
    expect(strict.evaluate(2120).violated).toBe(1);
    const moderate=new SilenceEvaluator(intervals,true,true,80);moderate.key("on",0,60,1000);moderate.key("off",0,60,1079);
    expect(moderate.evaluate(2120).satisfied).toBe(1);
    for(const evaluator of [new SilenceEvaluator(intervals,false),new SilenceEvaluator(intervals,true,false)]){
      expect(evaluator.evaluate(2200)).toMatchObject({evaluated:0,notEvaluated:1});
    }
    expect(strict.evaluate(2000).evaluated).toBe(0);
  });
});
