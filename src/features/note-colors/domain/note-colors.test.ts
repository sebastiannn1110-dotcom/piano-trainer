import {describe,it,expect} from "vitest";
import {DEFAULT_NOTE_PALETTE,DEFAULT_NOTE_COLOR_PREFERENCES,NOTE_COLOR_STEPS,hasNoteFill,hasActivityColor,midiColorStep,resolveKeyColorStep,resolveExpectedNoteLabels,resolveNoteColor,noteColorInk,normalizeNoteColorPreferences} from "./note-colors";
describe("Musical color identity",()=>{
 it("keeps all seven user colors across every octave and both naming preferences",()=>{
  expect(Object.values(DEFAULT_NOTE_PALETTE)).toEqual(["#3B82F6","#22C55E","#D946EF","#D7F02A","#F97316","#F9A8D4","#FDE68A"]);
  for(let midi=21;midi<=108;midi++){
   expect(midiColorStep(midi)).toBe(midiColorStep(midi+12));
   expect(resolveNoteColor(DEFAULT_NOTE_COLOR_PREFERENCES,midiColorStep(midi))).toMatch(/^#[0-9A-F]{6}$/);
  }
  expect(midiColorStep(21)).toBe("A");expect(midiColorStep(60)).toBe("C");expect(midiColorStep(108)).toBe("C");
 });
 it("preserves C sharp and D flat spellings and resolves simultaneous enharmonics independent of order",()=>{
  expect(resolveKeyColorStep(61,["C#4"])).toBe("C");expect(resolveKeyColorStep(61,["Db4"])).toBe("D");
  expect(resolveKeyColorStep(61)).toBe("C");
  expect(resolveKeyColorStep(61,["Db4","C#4"])).toBe("C");expect(resolveKeyColorStep(61,["C#4","Db4"])).toBe("C");
  const notes=[{midiNumber:61,displayName:"Db4"},{midiNumber:61,displayName:"C#4"}];
  expect(resolveExpectedNoteLabels(notes)).toEqual({61:"C#4"});expect(resolveExpectedNoteLabels(notes.toReversed())).toEqual({61:"C#4"});
 });
 it("keeps disabled defaults and separates upcoming note fill from activity",()=>{
  expect(hasNoteFill(DEFAULT_NOTE_COLOR_PREFERENCES,true)).toBe(false);
  for(const mode of ["notes","activity","both"] as const){
   const preferences={...DEFAULT_NOTE_COLOR_PREFERENCES,enabled:true,mode};
   expect(hasNoteFill(preferences,false)).toBe(mode!=="activity");
   expect(hasNoteFill(preferences,true)).toBe(true);
   expect(hasActivityColor(preferences)).toBe(mode!=="notes");
  }
 });
 it("rejects arbitrary CSS, incomplete palettes and invalid modes",()=>{
  for(const invalid of [null,{}, {...DEFAULT_NOTE_COLOR_PREFERENCES,colors:{C:"red"}}, {...DEFAULT_NOTE_COLOR_PREFERENCES,mode:"random"}, {...DEFAULT_NOTE_COLOR_PREFERENCES,colors:{...DEFAULT_NOTE_PALETTE,D:"url(https://example.test)"}}])expect(normalizeNoteColorPreferences(invalid)).toBeNull();
  expect(normalizeNoteColorPreferences({...DEFAULT_NOTE_COLOR_PREFERENCES,colors:{...DEFAULT_NOTE_PALETTE,C:"#abcdef"}})?.colors.C).toBe("#ABCDEF");
 });
 it("chooses readable ink for every default color and extreme custom colors",()=>{
  const luminance=(hex:string)=>{const values=[1,3,5].map(i=>{const n=parseInt(hex.slice(i,i+2),16)/255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;});return values[0]!*.2126+values[1]!*.7152+values[2]!*.0722;};
  for(const color of [...NOTE_COLOR_STEPS.map(step=>DEFAULT_NOTE_PALETTE[step]),"#000000","#FFFFFF","#777777"]){
   const a=luminance(color),b=luminance(noteColorInk(color));expect((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toBeGreaterThanOrEqual(4.5);
  }
 });
});
