// @vitest-environment node
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

function worklet(sampleRate: number) {
  const messages: Array<{type:string;sequence?:number;startTime?:number;samples?:Float32Array;dropped?:number}> = [];
  let Registered: new(options:unknown)=>{process(inputs:Float32Array[][],outputs:Float32Array[][]):boolean;port:{onmessage:({data}:{data:unknown})=>void}};
  class Processor {port={onmessage:({data}:{data:unknown})=>{void data;},postMessage:(value:typeof messages[number])=>messages.push(value)};}
  const scope=createContext({AudioWorkletProcessor:Processor,Float32Array,sampleRate,currentTime:0,registerProcessor:(_name:string,Constructor:typeof Registered)=>{Registered=Constructor;}});
  runInContext(readFileSync('public/audio/microphone-capture.worklet.js','utf8'),scope);
  const instance=new Registered!({processorOptions:{generation:7}});
  let samples=0;
  return {instance,messages,process(size:number) {scope.currentTime=samples/sampleRate;samples+=size;const output=new Float32Array(size).fill(1);instance.process([[new Float32Array(size).fill(.1),new Float32Array(size).fill(.3)]],[[output]]);expect(output.every(value=>value===0)).toBe(true);}};
}
describe('real worklet source',()=>{
  it.each([32000,44100,48000])('uses actual quantum and sample rate %i, mixes mono and produces only silence',rate=>{
    const h=worklet(rate);for(const size of [96,160,256,512])h.process(size);
    const block=h.messages.find(message=>message.type==='block')!;
    expect(block.samples).toHaveLength(1024);expect(block.samples!.every(value=>Math.abs(value-.2)<.000001)).toBe(true);
    expect(block.startTime).toBe(0);expect(block.sequence).toBe(1);
  });
  it('keeps one outstanding block and at most eight queued chunks with explicit loss reporting',()=>{
    const h=worklet(48000);for(let i=0;i<40;i++)h.process(1024);
    expect(h.messages.filter(message=>message.type==='block')).toHaveLength(1);
    h.instance.port.onmessage({data:{type:'ack'}});
    const blocks=h.messages.filter(message=>message.type==='block');expect(blocks).toHaveLength(2);expect(blocks[1]!.sequence).toBe(33);expect(blocks[1]!.dropped).toBe(31);
    h.instance.port.onmessage({data:{type:'stop'}});expect(h.instance.process([[new Float32Array(128)]],[[new Float32Array(128)]])).toBe(false);
  });
});
