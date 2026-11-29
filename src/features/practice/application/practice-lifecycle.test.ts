import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {AttemptTransport} from "./attempt-transport";
import {WaitSilenceTransport} from "./wait-silence-transport";
import {parseMusicXml} from "@/features/score/infrastructure/musicxml-parser";
function score(notes:string){return parseMusicXml(`<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="120"/></direction>${notes}</measure></part></score-partwise>`);}
const rest='<note><rest/><duration>1</duration><type>quarter</type></note>';
const note='<note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><type>half</type></note>';
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(10000);});afterEach(()=>vi.useRealTimers());
describe("explicit attempt lifecycle",()=>{
 it.each([0,3,11])("uses a monotonic origin with %s preparation seconds",async seconds=>{
  const begin=vi.fn(()=>true),transport=new AttemptTransport({ready:()=>true,prepareAudio:async()=>{},begin,pause:vi.fn(),finish:vi.fn(),now:Date.now});
  await transport.start(seconds);
  if(seconds){await vi.advanceTimersByTimeAsync(seconds*1000-1);expect(begin).not.toHaveBeenCalled();await vi.advanceTimersByTimeAsync(1);}
  expect(begin).toHaveBeenCalledTimes(1);expect(transport.getSnapshot().activeMs).toBe(0);transport.dispose();
 });
 it("cancels preparation without a session and prevents duplicate starts",async()=>{
  const begin=vi.fn(()=>true),finish=vi.fn(),transport=new AttemptTransport({ready:()=>true,prepareAudio:async()=>{},begin,pause:vi.fn(),finish,now:Date.now});
  await transport.start(3);await transport.start(3);await vi.advanceTimersByTimeAsync(2000);
  expect(begin).not.toHaveBeenCalled();expect(transport.getSnapshot().remainingSeconds).toBe(1);
  transport.cancel();await vi.advanceTimersByTimeAsync(3000);expect(begin).not.toHaveBeenCalled();expect(finish).not.toHaveBeenCalled();
  await transport.start(0);await vi.advanceTimersByTimeAsync(1);expect(begin).toHaveBeenCalledTimes(1);transport.dispose();
 });
 it("excludes preparation and pauses and preserves one resumed session",async()=>{
  const begin=vi.fn(()=>true),finish=vi.fn(),transport=new AttemptTransport({ready:()=>true,prepareAudio:async()=>{},begin,pause:vi.fn(),finish,now:Date.now});
  await transport.start(3);await vi.advanceTimersByTimeAsync(4000);expect(transport.getSnapshot().activeMs).toBe(1000);
  transport.pause();await vi.advanceTimersByTimeAsync(8000);expect(transport.getSnapshot().activeMs).toBe(1000);
  await transport.start(0);await vi.advanceTimersByTimeAsync(500);expect(begin).toHaveBeenLastCalledWith(true);expect(transport.getSnapshot().activeMs).toBe(1500);
  transport.finish();expect(finish).toHaveBeenCalledTimes(1);expect(transport.getSnapshot().phase).toBe("ready");transport.dispose();expect(finish).toHaveBeenCalledTimes(1);
 });
 it("invalidates an audio preparation resolved after cancellation",async()=>{
  let resolve:()=>void=()=>{};const begin=vi.fn(()=>true);
  const transport=new AttemptTransport({ready:()=>true,prepareAudio:()=>new Promise<void>(done=>{resolve=done;}),begin,pause:vi.fn(),finish:vi.fn(),now:Date.now});
  const pending=transport.start(0);transport.cancel();resolve();await pending;expect(begin).not.toHaveBeenCalled();
 });
});
describe("wait-mode written rests",()=>{
 it.each([0,.5])("drives optional metronome from the same rest clock at volume %s",async volume=>{
  const transport=new WaitSilenceTransport(Date.now,vi.fn()),scheduleTick=vi.fn();
  transport.configure(score(rest.repeat(4)),"both",100,true,true,0);
  transport.setMetronome({prepareFromUserGesture:async()=>true,scheduleTick,silence:vi.fn(),dispose:vi.fn()},volume);
  transport.start(0,4,vi.fn());await vi.advanceTimersByTimeAsync(1100);
  expect(scheduleTick.mock.calls.length).toBe(volume?3:0);
  const count=scheduleTick.mock.calls.length;transport.pause(true);await vi.advanceTimersByTimeAsync(1000);expect(scheduleTick).toHaveBeenCalledTimes(count);transport.stop();
 });
 function setup(notes=note+rest+rest,enabled=true,midi=true){const done=vi.fn(),transport=new WaitSilenceTransport(Date.now,vi.fn());transport.configure(score(notes),"both",100,enabled,midi,0);transport.seed([]);transport.start(0,4,done);return {transport,done};}
 it("honors the preceding duration, then final and consecutive rests",async()=>{
  const {transport,done}=setup();await vi.advanceTimersByTimeAsync(999);expect(transport.getPosition().silence).toBe(false);expect(done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(101);expect(transport.getPosition().silence).toBe(true);
  await vi.advanceTimersByTimeAsync(1025);expect(done).toHaveBeenCalledTimes(1);expect(transport.metrics()).toMatchObject({satisfied:2,evaluated:2});transport.stop();
 });
 it("retains one infringement and requires a complete quiet recovery",async()=>{
  const {transport,done}=setup();await vi.advanceTimersByTimeAsync(1100);transport.key("on",0,60,Date.now());
  await vi.advanceTimersByTimeAsync(400);expect(transport.getPosition().restarting).toBe(true);transport.key("off",0,60,Date.now());
  await vi.advanceTimersByTimeAsync(300);transport.key("on",0,62,Date.now());transport.key("off",0,62,Date.now()+1);
  await vi.advanceTimersByTimeAsync(450);expect(done).not.toHaveBeenCalled();await vi.advanceTimersByTimeAsync(900);
  expect(done).toHaveBeenCalledTimes(1);expect(transport.metrics()).toMatchObject({evaluated:2,violated:1,satisfied:1});transport.stop();
 });
 it("freezes score time during pause and reconciles releases without pause errors",async()=>{
  const {transport,done}=setup(rest.repeat(4));await vi.advanceTimersByTimeAsync(250);transport.pause(true);
  transport.key("on",0,60,Date.now());await vi.advanceTimersByTimeAsync(3000);transport.key("off",0,60,Date.now());
  expect(transport.getPosition().scoreBeat).toBe(.5);transport.pause(false);await vi.advanceTimersByTimeAsync(1875);
  expect(done).toHaveBeenCalledTimes(1);expect(transport.metrics()).toMatchObject({evaluated:4,satisfied:4});transport.stop();
 });
 it("corrects a delayed release by capture time after the completion delivery window",async()=>{
  const {transport}=setup(rest.repeat(4),true,true);transport.key("on",0,60,10000);
  await vi.advanceTimersByTimeAsync(200);transport.key("off",0,60,10001);await vi.advanceTimersByTimeAsync(2300);
  // A note delivered late but captured on the exact boundary cannot contaminate the next rest.
  transport.key("on",0,62,10500);transport.key("off",0,62,10500);
  expect(transport.metrics().results.find(r=>r.startMs===0)?.violations.every(v=>v.midi!==62)).toBe(true);transport.stop();
 });
 it.each([[false,true],[true,false]])("keeps a guide with no fabricated metrics enabled=%s midi=%s",async(enabled,midi)=>{
  const {transport,done}=setup(rest.repeat(4),enabled,midi);transport.key("on",0,60,Date.now());await vi.advanceTimersByTimeAsync(2125);
  expect(done).toHaveBeenCalledTimes(1);expect(transport.metrics()).toMatchObject({evaluated:0,notEvaluated:4});transport.stop();
 });
});
