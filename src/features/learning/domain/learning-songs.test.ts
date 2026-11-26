import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildExpectedTimeline, filterExpectedTimelineByHand, type ScoreNote } from "@/features/score/domain";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { LEARNING_SONGS } from "./learning-songs";

function load(index: number) {
  const definition=LEARNING_SONGS[index]!;
  const xml=readFileSync(join(process.cwd(),"public",definition.path),"utf8");
  return {definition,xml,score:parseMusicXml(xml,{sourceName:definition.path})};
}

describe("Repertorio pedagógico real",()=> {
  it("mantiene diez identidades estables sin mezclarlas con ejercicios técnicos",()=> {
    expect(LEARNING_SONGS).toHaveLength(10);
    expect(new Set(LEARNING_SONGS.map(s=>s.id)).size).toBe(10);
    expect(LEARNING_SONGS.map(s=>s.level)).toEqual([1,2,3,4,5,6,7,8,9,10]);
    expect(LEARNING_SONGS.every(s=>s.startTempo<s.targetTempo)).toBe(true);
  });

  it.each(LEARNING_SONGS.map((song,index)=>({title:song.title,index})))("$title: MusicXML, compases completos, manos y objetivos consistentes",({index})=> {
    const {definition,xml,score}=load(index);
    expect(score.warnings).toEqual([]);
    expect(score.title).toBe(definition.title);
    expect(score.tempo?.bpm).toBe(definition.startTempo);
    expect(score.measures).toHaveLength(definition.measureCount);
    expect(score.staves.map(staff=>staff.initialClef?.sign)).toEqual(["G","F"]);
    const allNotes=score.measures.flatMap(m=>m.events.filter((e):e is ScoreNote=>e.kind==="note"));
    expect(new Set(allNotes.map(note=>note.id)).size).toBe(allNotes.length);
    expect(allNotes.every(note=>note.assignedHand === (note.staff===1?"right":"left"))).toBe(true);
    expect(allNotes.every(note=>note.midiNumber>=21 && note.midiNumber<=108)).toBe(true);
    // Validate each independent voice, including rests and simultaneous chord members.
    for(const measure of score.measures) {
      const nominal=measure.timeSignature!.beats*4/measure.timeSignature!.beatType;
      if(!measure.implicit) expect(measure.durationBeats).toBe(nominal);
      for(const staff of [1,2]) {
        const events=measure.events.filter(e=>e.staff===staff && (e.kind==="rest" || !e.chordIndex));
        expect(events.reduce((total,e)=>total+e.durationBeats,0)).toBe(measure.durationBeats);
        for(let i=1;i<events.length;i++) expect(events[i]!.onsetBeats).toBe(events[i-1]!.onsetBeats+events[i-1]!.durationBeats);
      }
    }
    const timeline=buildExpectedTimeline(score);
    expect(timeline.length).toBeGreaterThan(10);
    for(const hand of ["left","right"] as const) {
      const filtered=filterExpectedTimelineByHand(timeline,hand);
      expect(filtered.length).toBeGreaterThan(0);
      expect(filtered.every(e=>e.notes.every(n=>n.hand===hand))).toBe(true);
      expect(filtered.flatMap(e=>e.notes).map(n=>n.noteId).sort()).toEqual(allNotes.filter(n=>n.assignedHand===hand && !n.tie.stop).map(n=>n.id).sort());
    }
    for(const event of timeline) for(const note of event.notes) {
      expect(allNotes.find(n=>n.id===note.noteId)?.midiNumber).toBe(note.midiNumber);
    }
    expect(parseMusicXml(xml).id).toBe(score.id);
    const seconds=score.measures.reduce((a,m)=>a+m.durationBeats,0)*60/definition.startTempo;
    expect(Math.round(seconds)).toBe(definition.durationSeconds);
    for(const step of definition.steps) {
      expect(step.startMeasure).toBeGreaterThanOrEqual(0);
      expect(step.endMeasure).toBeLessThan(definition.measureCount);
      expect(step.endMeasure).toBeGreaterThanOrEqual(step.startMeasure);
    }
  });

  it("las primeras tres piezas evitan corcheas, acordes y extensiones simultáneas",()=> {
    for(const index of [0,1,2]) {
      const {score}=load(index);
      const events=score.measures.flatMap(m=>m.events);
      expect(events.every(e=>e.durationBeats>=1)).toBe(true);
      expect(events.filter(e=>e.kind==="note").every(e=>e.chordId===null)).toBe(true);
    }
    const notes=load(0).score.measures.flatMap(m=>m.events.filter((e):e is ScoreNote=>e.kind==="note"));
    expect(new Set(notes.map(n=>n.step))).toEqual(new Set(["C","D","E","F","G"]));
    expect(buildExpectedTimeline(load(0).score).slice(0,3).map(e=>e.midiNumbers)).toEqual([[60],[62],[64]]);
  });

  it("Amazing Grace respeta anacrusa y cierre complementario, sin rellenar silencios ficticios",()=> {
    const {score}=load(7);
    expect(score.measures[0]).toMatchObject({implicit:true,displayNumber:"0",durationBeats:1});
    expect(score.measures.at(-1)).toMatchObject({implicit:true,durationBeats:2});
    expect(score.measures.reduce((a,m)=>a+m.durationBeats,0)).toBe(48);
    expect(buildExpectedTimeline(score).slice(0,2).map(e=>e.onsetBeats)).toEqual([0,1]);
    expect(score.measures.flatMap(m=>m.events).some(e=>e.durationBeats===1.5)).toBe(true);
    expect(buildExpectedTimeline(score).at(-1)?.durationBeats).toBe(5);
    expect(buildExpectedTimeline(score).some(e=>e.measureIndex===16)).toBe(false);
  });

  it("conserva Fa sostenido en Sol mayor y el motivo Mi–Re sostenido de Para Elisa",()=> {
    const jingle=load(6).score;
    expect(jingle.keySignature).toMatchObject({fifths:1,mode:"major"});
    expect(jingle.measures.flatMap(m=>m.events).some(e=>e.kind==="note" && e.step==="F" && e.alter===1 && e.midiNumber===54)).toBe(true);
    const elise=filterExpectedTimelineByHand(buildExpectedTimeline(load(9).score),"right");
    expect(elise.slice(0,9).map(e=>e.midiNumbers)).toEqual([[76],[75],[76],[75],[76],[71],[74],[72],[69]]);
  });
});
