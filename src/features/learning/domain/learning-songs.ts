import catalogue from "./learning-catalog.json";
/** Included works remain static assets. IDs never depend on their pedagogical order. */
export interface LearningFragment {
  readonly label: string;
  /** Zero-based inclusive indexes, including any pickup. */
  readonly startMeasure: number;
  readonly endMeasure: number;
}
export interface LearningStep extends LearningFragment {
  readonly id: string;
  readonly hand: "left" | "right" | "both";
  readonly speedPercent: number;
  readonly action: "listen" | "practice";
}
interface NoteRange { readonly min: number; readonly max: number; }
export interface LearningSong {
  readonly id: string;
  readonly compositionId: string;
  readonly arrangementVersion: number;
  readonly title: string;
  readonly composer: string;
  readonly edition: string;
  readonly order: number;
  readonly block: number;
  readonly blockTitle: string;
  readonly level: number;
  readonly objective: string;
  readonly techniques: readonly string[];
  readonly newTechnique: string;
  readonly prerequisites: readonly string[];
  readonly progressionReason: string;
  readonly hands: readonly ("left" | "right")[];
  readonly firstAttackMeasure: { readonly left: number; readonly right: number };
  readonly noteRange: NoteRange & { readonly left: NoteRange | null; readonly right: NoteRange | null };
  readonly meter: string;
  readonly key: string;
  readonly startTempo: number;
  readonly targetTempo: number;
  readonly beatUnit: "negra";
  readonly durationSeconds: number;
  readonly measureCount: number;
  readonly path: string;
  readonly fragments: readonly LearningFragment[];
  readonly provenance: readonly { readonly label: string; readonly url: string }[];
  readonly license: string;
  readonly firstNotes: { readonly right: string; readonly left: string };
  readonly steps: readonly LearningStep[];
  readonly validation: { readonly status: string; readonly sha256: string; readonly measureDurations: readonly number[]; readonly attacks: number; readonly reviewScope: string };
}
type Definition = Omit<LearningSong, "steps" | "fragments">;
const definitions = catalogue as readonly Definition[];
function fragmentsFor(song: Definition): readonly LearningFragment[] {
  if (song.id === "learning-08-grace") return [
    {label:"Anacrusa y compases 1–4",startMeasure:0,endMeasure:4},
    {label:"Compases 5–8",startMeasure:5,endMeasure:8},
    {label:"Compases 9–12",startMeasure:9,endMeasure:12},
    {label:"Compases 13–16",startMeasure:13,endMeasure:16},
  ];
  const size = song.level === 1 ? 2 : 4;
  return Array.from({length:Math.ceil(song.measureCount/size)}, (_,i)=>({
    label:`${song.meter.includes("anacrusa") ? "Sección" : "Compases"} ${i*size+1}–${Math.min(song.measureCount,(i+1)*size)}`,
    startMeasure:i*size,endMeasure:Math.min(song.measureCount-1,(i+1)*size-1),
  }));
}
function stepsFor(song: Definition, fragments: readonly LearningFragment[]): readonly LearningStep[] {
  const first = fragments[0]!;
  const rightFirst = fragments.find(f=>f.endMeasure>=song.firstAttackMeasure.right) ?? first;
  const leftFirst = fragments.find(f=>f.endMeasure>=song.firstAttackMeasure.left) ?? first;
  const whole = {startMeasure:0,endMeasure:song.measureCount-1};
  return [
    {id:"listen",label:"Escuchar el ejemplo",...whole,hand:"both",speedPercent:100,action:"listen"},
    {id:"locate",...rightFirst,label:`Localizar las notas iniciales: ${song.firstNotes.right}`,hand:"right",speedPercent:70,action:"practice"},
    {id:"right",...rightFirst,label:song.level===1?"Tocar las preguntas con la derecha":"Practicar la derecha despacio",hand:"right",speedPercent:70,action:"practice"},
    {id:"left",...leftFirst,label:song.level===1?"Responder con la izquierda":"Practicar la izquierda despacio",hand:"left",speedPercent:70,action:"practice"},
    ...fragments.map((fragment,i)=>({id:`together-${i}`,...fragment,label:`${song.level===1?"Alternar las manos":"Unir ambas manos"} · ${fragment.label.toLowerCase()}`,hand:"both" as const,speedPercent:70,action:"practice" as const})),
    {id:"whole",label:"Tocar la pieza completa",...whole,hand:"both",speedPercent:100,action:"practice"},
    {id:"tempo",label:"Subir un poco la velocidad cuando resulte cómodo",...whole,hand:"both",speedPercent:110,action:"practice"},
  ];
}
export const LEARNING_COLLECTION_TITLE = "Canciones de prueba · Ruta de 100 canciones";
export const LEARNING_SONGS: readonly LearningSong[] = Object.freeze(definitions.map(song=> {
  const fragments=fragmentsFor(song);
  return Object.freeze({...song,fragments,steps:stepsFor(song,fragments)});
}));
export function getLearningSong(id: string): LearningSong | undefined { return LEARNING_SONGS.find(song=>song.id===id); }
