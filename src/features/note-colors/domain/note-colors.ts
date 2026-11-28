import type { ScorePitchStep } from "@/features/score/domain/pitch";

export const NOTE_COLOR_KEY = "presentation.note-colors.v1";
export const NOTE_COLOR_STEPS = ["C", "D", "E", "F", "G", "A", "B"] as const;
export type NoteColorMode = "notes" | "activity" | "both";
export type NotePalette = Readonly<Record<ScorePitchStep, string>>;
export interface NoteColorPreferences {
  readonly enabled: boolean;
  readonly mode: NoteColorMode;
  readonly colors: NotePalette;
}
export const DEFAULT_NOTE_PALETTE: NotePalette = Object.freeze({
  C: "#3B82F6", D: "#22C55E", E: "#D946EF", F: "#D7F02A",
  G: "#F97316", A: "#F9A8D4", B: "#FDE68A",
});
export const DEFAULT_NOTE_COLOR_PREFERENCES: NoteColorPreferences = Object.freeze({
  enabled: false, mode: "both", colors: DEFAULT_NOTE_PALETTE,
});
export function isNoteColorPreferences(value: unknown): value is NoteColorPreferences {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<NoteColorPreferences>;
  return typeof p.enabled === "boolean" && ["notes", "activity", "both"].includes(p.mode ?? "") &&
    Boolean(p.colors && typeof p.colors === "object" && NOTE_COLOR_STEPS.every(step => /^#[0-9a-f]{6}$/i.test(p.colors?.[step] ?? "")));
}
export function normalizeNoteColorPreferences(value: unknown): NoteColorPreferences | null {
  if (!isNoteColorPreferences(value)) return null;
  return Object.freeze({enabled: value.enabled, mode: value.mode,
    colors: Object.freeze(Object.fromEntries(NOTE_COLOR_STEPS.map(step => [step, value.colors[step].toUpperCase()])) as Record<ScorePitchStep,string>)});
}
/** MIDI without a score uses a stable sharp spelling, never MIDI modulo seven. */
const MIDI_STEPS: readonly ScorePitchStep[] = ["C","C","D","D","E","F","F","G","G","A","A","B"];
export function midiColorStep(midi: number): ScorePitchStep { return MIDI_STEPS[((midi % 12) + 12) % 12] ?? "C"; }
export function writtenColorStep(spelling: string): ScorePitchStep | null {
  const step = spelling.trim().charAt(0).toUpperCase();
  return NOTE_COLOR_STEPS.includes(step as ScorePitchStep) ? step as ScorePitchStep : null;
}
/** A physical key can have several enharmonic targets; fixed C,D,E,F,G,A,B order wins. */
export function resolveKeyColorStep(midi: number, spellings: readonly string[] = []): ScorePitchStep {
  const candidates = new Set(spellings.map(writtenColorStep).filter((step): step is ScorePitchStep => step !== null));
  return NOTE_COLOR_STEPS.find(step => candidates.has(step)) ?? midiColorStep(midi);
}
export function resolveNoteColor(preferences: NoteColorPreferences, step: ScorePitchStep): string { return preferences.colors[step]; }
export function hasNoteFill(preferences: NoteColorPreferences, active = false): boolean {
  return preferences.enabled && (preferences.mode !== "activity" || active);
}
export function hasActivityColor(preferences: NoteColorPreferences): boolean {
  return preferences.enabled && preferences.mode !== "notes";
}
function luminance(color: string): number {
  const channel = (offset: number) => { const value = parseInt(color.slice(offset,offset+2),16)/255;return value <= .04045 ? value/12.92 : ((value+.055)/1.055)**2.4; };
  return .2126*channel(1)+.7152*channel(3)+.0722*channel(5);
}
/** Black or white selected by WCAG contrast, also valid for custom colors. */
export function noteColorInk(color: string): "#000000" | "#FFFFFF" {
  const l = luminance(color), blackContrast = (l+.05)/(luminance("#000000")+.05), whiteContrast = 1.05/(l+.05);
  return blackContrast >= whiteContrast ? "#000000" : "#FFFFFF";
}
export interface NoteColorActivity {
  readonly pressedNotes: readonly number[];
  readonly sustainedNotes: readonly number[];
  readonly detectedNotes: readonly number[];
}
export const EMPTY_NOTE_COLOR_ACTIVITY: NoteColorActivity = Object.freeze({pressedNotes:[],sustainedNotes:[],detectedNotes:[]});

export function resolveExpectedNoteLabels(notes: readonly {readonly midiNumber:number;readonly displayName:string}[]): Readonly<Record<number,string>> {
  const groups=new Map<number,string[]>();
  for(const note of notes){const group=groups.get(note.midiNumber)??[];group.push(note.displayName);groups.set(note.midiNumber,group);}
  return Object.fromEntries([...groups].map(([midi,labels])=>{
    const step=resolveKeyColorStep(midi,labels);
    return [midi,labels.filter(label=>writtenColorStep(label)===step).sort()[0]??labels[0]!];
  }));
}
