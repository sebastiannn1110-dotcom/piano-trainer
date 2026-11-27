import { createHash } from "node:crypto";
import { scoreToPreview } from "../application/score-preview";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildExpectedTimeline, filterExpectedTimelineByHand, type ScoreNote } from "@/features/score/domain";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { LEARNING_SONGS } from "./learning-songs";

const loaded = new Map<string, { definition: typeof LEARNING_SONGS[number]; xml: string; score: ReturnType<typeof parseMusicXml> }>();
function load(index: number | string) {
  const definition=typeof index === "string" ? LEARNING_SONGS.find(song=>song.id===index)! : LEARNING_SONGS[index]!;
  const cached=loaded.get(definition.id);
  if(cached) return cached;
  const xml=readFileSync(join(process.cwd(),"public",definition.path),"utf8");
  const result={definition,xml,score:parseMusicXml(xml,{sourceName:definition.path})};
  loaded.set(definition.id,result);
  return result;
}

describe("Repertorio pedagógico real",()=> {
  it("mantiene cien identidades distintas, diez bloques y el orden separado del ID",()=> {
    expect(LEARNING_SONGS).toHaveLength(100);
    expect(new Set(LEARNING_SONGS.map(s=>s.id)).size).toBe(100);
    expect(LEARNING_SONGS.map(s=>s.order)).toEqual(Array.from({length:100},(_,i)=>i+1));
    expect(new Set(LEARNING_SONGS.map(s=>s.compositionId)).size).toBe(100);
    for(let level=1;level<=10;level++) expect(LEARNING_SONGS.filter(s=>s.level===level && s.block===level)).toHaveLength(10);
    expect(LEARNING_SONGS.filter(s=>/^learning-\d\d-/.test(s.id))).toHaveLength(10);
    expect(LEARNING_SONGS.every(s=>s.techniques.length>0 && s.prerequisites.length>0 && s.progressionReason.length>20)).toBe(true);
    expect(LEARNING_SONGS.every(s=>s.startTempo<s.targetTempo)).toBe(true);
    expect(readdirSync(join(process.cwd(),"public/scores/learning")).filter(name=>name.endsWith(".musicxml")).sort()).toEqual(LEARNING_SONGS.map(song=>song.path.split("/").at(-1)).sort());
  });

  it.each(LEARNING_SONGS.map((song,index)=>({title:song.title,index})))("$title: MusicXML, compases completos, manos y objetivos consistentes",({index})=> {
    const {definition,xml,score}=load(index);
    expect(score.warnings).toEqual([]);
    if (definition.license.startsWith("CC BY-SA")) {
      expect(xml).toContain("CC BY-SA");
      expect(xml).toContain("https://creativecommons.org/licenses/by-sa/");
      expect(xml).not.toContain("arreglo y MusicXML propios: CC0");
    }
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
    expect(createHash("sha256").update(xml).digest("hex")).toBe(definition.validation.sha256);
    expect(score.measures.map(m=>m.durationBeats)).toEqual(definition.validation.measureDurations);
    expect(Math.min(...allNotes.map(n=>n.midiNumber))).toBe(definition.noteRange.min);
    expect(Math.max(...allNotes.map(n=>n.midiNumber))).toBe(definition.noteRange.max);
    const timeline=buildExpectedTimeline(score);
    const preview=scoreToPreview(score);
    const expectedNotes=timeline.flatMap(event=>event.notes.map(note=>({id:note.noteId,midi:note.midiNumber,onset:event.onsetBeats,duration:note.durationBeats,hand:note.hand})));
    expect(preview.notes.map(note=>({id:note.id,midi:note.midi,onset:note.onset,duration:note.duration,hand:note.hand})).sort((a,b)=>a.id.localeCompare(b.id))).toEqual(expectedNotes.sort((a,b)=>a.id.localeCompare(b.id)));
    expect(preview.lengthBeats).toBe(score.measures.reduce((sum,m)=>sum+m.durationBeats,0));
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
      if (["locate", "right", "left"].includes(step.id)) {
        const stepTimeline=filterExpectedTimelineByHand(timeline,step.hand);
        expect(stepTimeline.some(event=>event.measureIndex>=step.startMeasure && event.measureIndex<=step.endMeasure), `${definition.title}: paso inicial sin ataques ${step.id}`).toBe(true);
      }
    }
  });

  it("no cuenta transposiciones, inversiones ni el mismo patrón rítmico-melódico como composiciones nuevas",()=> {
    const fingerprints=new Map<string,string>();
    const rhythms=new Set<string>();
    const intervals=new Set<string>();
    for(const song of LEARNING_SONGS) {
      const {score}=load(song.id);
      // Rejoin alternating first-band melodies in score order, ignoring octave only there.
      const events=score.measures.flatMap(m=>m.events.filter((e):e is ScoreNote=>e.kind==="note" && !e.chordIndex && !e.tie.stop && (song.level===1||e.assignedHand==="right")));
      const pitches=events.map(e=>song.level===1?e.midiNumber%12:e.midiNumber);
      const steps=pitches.slice(1).map((p,i)=>p-pitches[i]!);
      const durations=events.map(e=>e.durationBeats);
      const rhythm=durations.join(",");
      const direct=steps.join(","), inverse=steps.map(n=>-n).join(",");
      const signature=[direct,inverse].sort()[0]+"/"+rhythm;
      expect(fingerprints.get(signature),`Duplicado musical: ${song.title}`).toBeUndefined();
      fingerprints.set(signature,song.id);rhythms.add(rhythm);intervals.add(direct);
      const allVoices=score.measures.flatMap(measure=>measure.events.filter((event):event is ScoreNote=>event.kind==="note" && !event.chordIndex && !event.tie.stop));
      const byHand=(["left","right"] as const).map(hand=>allVoices.filter(e=>e.assignedHand===hand));
      for(const hand of byHand) {
        const jumps=hand.slice(1).map((n,i)=>Math.abs(n.midiNumber-hand[i]!.midiNumber));
        expect(Math.max(0,...jumps),`Salto de más de dos octavas en ${song.title}`).toBeLessThanOrEqual(24);
      }
      const grouped=new Map<string,number[]>();
      for(const measure of score.measures) for(const note of measure.events) if(note.kind==="note" && note.chordId) {
        const pitches=grouped.get(note.chordId)??[];pitches.push(note.midiNumber);grouped.set(note.chordId,pitches);
      }
      for(const pitches of grouped.values()) expect(Math.max(...pitches)-Math.min(...pitches),`Extensión simultánea en ${song.title}`).toBeLessThanOrEqual(12);
    }
    expect(rhythms.size).toBeGreaterThan(75);
    expect(intervals.size).toBe(100);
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
    const {score}=load("learning-08-grace");
    expect(score.measures[0]).toMatchObject({implicit:true,displayNumber:"0",durationBeats:1});
    expect(score.measures.at(-1)).toMatchObject({implicit:true,durationBeats:2});
    expect(score.measures.reduce((a,m)=>a+m.durationBeats,0)).toBe(48);
    expect(buildExpectedTimeline(score).slice(0,2).map(e=>e.onsetBeats)).toEqual([0,1]);
    expect(score.measures.flatMap(m=>m.events).some(e=>e.durationBeats===1.5)).toBe(true);
    expect(buildExpectedTimeline(score).at(-1)?.durationBeats).toBe(5);
    expect(buildExpectedTimeline(score).some(e=>e.measureIndex===16)).toBe(false);
  });

  it("conserva Fa sostenido en Sol mayor y el motivo Mi–Re sostenido de Para Elisa",()=> {
    const jingle=load("learning-07-jingle").score;
    expect(jingle.keySignature).toMatchObject({fifths:1,mode:"major"});
    expect(jingle.measures.flatMap(m=>m.events).some(e=>e.kind==="note" && e.step==="F" && e.alter===1 && e.midiNumber===54)).toBe(true);
    const elise=filterExpectedTimelineByHand(buildExpectedTimeline(load("learning-10-elise").score),"right");
    expect(elise.slice(0,9).map(e=>e.midiNumbers)).toEqual([[76],[75],[76],[75],[76],[71],[74],[72],[69]]);
  });
});
