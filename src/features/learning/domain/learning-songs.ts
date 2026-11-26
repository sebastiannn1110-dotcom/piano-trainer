/** Stable catalogue. Included works are assets, never inserted over personal library records. */
export interface LearningFragment {
  readonly label: string;
  /** Zero-based, inclusive measure indexes; the pickup is index zero. */
  readonly startMeasure: number;
  readonly endMeasure: number;
}
export interface LearningStep extends LearningFragment {
  readonly id: string;
  readonly hand: "left" | "right" | "both";
  readonly speedPercent: number;
  readonly action: "listen" | "practice";
}
export interface LearningSong {
  readonly id: string;
  readonly title: string;
  readonly composer: string;
  readonly edition: string;
  readonly level: number;
  readonly objective: string;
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
}
const ownLicense = "Composición, arreglo y MusicXML propios de Piano Trainer: CC0 1.0.";
const historicalLicense = "Melodía histórica de dominio público. Arreglo y MusicXML propios de Piano Trainer: CC0 1.0. No se distribuyen grabaciones ni ediciones comerciales.";
const definitions: readonly Omit<LearningSong, "path" | "beatUnit" | "steps" | "fragments">[] = [
  { id: "learning-01-five-notes", title: "Paseo de cinco notas", composer: "Piano Trainer", edition: "Composición original · 8 compases", level: 1,
    objective: "Encuentra Do, Re, Mi, Fa y Sol; escucha cómo una mano responde a la otra.", meter: "4/4", key: "Do mayor", startTempo: 60, targetTempo: 80, durationSeconds: 32, measureCount: 8,
    firstNotes: {right:"Do4 · Re4 · Mi4",left:"Do3 · Re3 · Mi3 (desde el compás 2)"}, provenance:[],license:ownLicense },
  { id: "learning-02-ode", title: "Oda a la alegría", composer: "Ludwig van Beethoven", edition: "Tema principal adaptado · dos pasadas escritas · 16 compases", level: 2,
    objective: "Mantén un bajo largo mientras la derecha canta una melodía de cinco notas.", meter: "4/4", key: "Do mayor", startTempo: 60, targetTempo: 88, durationSeconds: 64, measureCount: 16,
    firstNotes: {right:"Mi4 · Mi4 · Fa4 · Sol4",left:"Do3"}, provenance:[{label:"Mutopia · melodía de Oda a la alegría, dominio público",url:"https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=528"}],license:historicalLicense },
  { id: "learning-03-star", title: "Estrellita", composer: "Tradicional francesa", edition: "Arreglo propio de Ah! vous dirai-je, maman · 12 compases", level: 3,
    objective: "Repite notas con claridad y amplía la posición de Do a La sin tensar la mano.", meter:"4/4",key:"Do mayor",startTempo:66,targetTempo:92,durationSeconds:44,measureCount:12,
    firstNotes:{right:"Do4 · Do4 · Sol4 · Sol4",left:"Do3"},provenance:[{label:"Johns Hopkins · Levy Collection, melodía histórica Ah, Vous Dirai Je Maman",url:"https://levysheetmusic.mse.jhu.edu/collection/108/013"}],license:historicalLicense },
  { id:"learning-04-jacques",title:"Frère Jacques / Hermano Jacobo",composer:"Tradicional francesa",edition:"Arreglo propio sin canon · dos pasadas escritas · 16 compases",level:4,
    objective:"Une las primeras corcheas de la melodía a un acompañamiento tranquilo.",meter:"4/4",key:"Do mayor",startTempo:64,targetTempo:88,durationSeconds:60,measureCount:16,
    firstNotes:{right:"Do4 · Re4 · Mi4 · Do4",left:"Do3"},provenance:[{label:"The Morgan Library · La clé du caveau, 1811, n.º 726",url:"https://www.themorgan.org/music-manuscripts-and-printed-music/130800"}],license:historicalLicense },
  { id:"learning-05-waltz",title:"Vals del jardín",composer:"Piano Trainer",edition:"Composición original · 16 compases",level:5,
    objective:"Siente los tres tiempos: bajo en el primero y acordes de dos notas después.",meter:"3/4",key:"Do mayor",startTempo:60,targetTempo:90,durationSeconds:48,measureCount:16,
    firstNotes:{right:"Mi4 · Sol4 · Mi4",left:"Do3 · Mi3 y Sol3"},provenance:[],license:ownLicense },
  { id:"learning-06-river",title:"El río pequeño",composer:"Piano Trainer",edition:"Composición original · 16 compases",level:6,
    objective:"Toca corcheas regulares mientras la izquierda sostiene notas más largas.",meter:"4/4",key:"La menor",startTempo:60,targetTempo:84,durationSeconds:64,measureCount:16,
    firstNotes:{right:"La4 · Si4 · Do5 · Si4",left:"La2 · Mi3"},provenance:[],license:ownLicense },
  { id:"learning-07-jingle",title:"Jingle Bells / Cascabeles",composer:"James Lord Pierpont",edition:"Estribillo · arreglo propio en Sol mayor · 16 compases",level:7,
    objective:"Repite notas sin correr, respeta los silencios y encuentra Fa sostenido en la izquierda.",meter:"4/4",key:"Sol mayor · un sostenido",startTempo:72,targetTempo:104,durationSeconds:53,measureCount:16,
    firstNotes:{right:"Si4 · Si4 · Si4",left:"Sol3 · Re3"},provenance:[{label:"Johns Hopkins · The One Horse Open Sleigh, 1857",url:"https://levysheetmusic.mse.jhu.edu/collection/062/044"}],license:historicalLicense },
  { id:"learning-08-grace",title:"Amazing Grace",composer:"Melodía tradicional New Britain",edition:"Arreglo propio · anacrusa y 16 compases, último abreviado",level:8,
    objective:"Prepara la entrada antes del primer tiempo y da aire a las frases con notas largas y puntillo.",meter:"3/4 · anacrusa de una negra",key:"Do mayor",startTempo:60,targetTempo:78,durationSeconds:48,measureCount:17,
    firstNotes:{right:"Sol4 (anacrusa) · Do5",left:"Do3 (tras la anacrusa)"},provenance:[{label:"Library of Congress · New Britain y Southern Harmony, 1835",url:"https://www.loc.gov/collections/amazing-grace/articles-and-essays/timeline/"}],license:historicalLicense },
  { id:"learning-09-nocturne",title:"Pequeño nocturno",composer:"Piano Trainer",edition:"Composición original · 24 compases",level:9,
    objective:"Canta una frase larga sobre acordes partidos y prepara desplazamientos de hasta una octava.",meter:"4/4",key:"Do mayor",startTempo:54,targetTempo:76,durationSeconds:107,measureCount:24,
    firstNotes:{right:"Mi5 · Re5 · Do5",left:"Do3 · Mi3 · Sol3 · Mi3"},provenance:[],license:ownLicense },
  { id:"learning-10-elise",title:"Para Elisa — inicio adaptado",composer:"Ludwig van Beethoven",edition:"Fragmento inicial simplificado · 12 compases · sin secciones rápidas",level:10,
    objective:"Alterna Mi y Re sostenido y coordina las entradas de la izquierda sin perder la melodía.",meter:"3/4 · adaptación rítmica",key:"La menor",startTempo:54,targetTempo:76,durationSeconds:40,measureCount:12,
    firstNotes:{right:"Mi5 · Re sostenido5 · Mi5",left:"La2 (desde el compás 2)"},provenance:[{label:"Beethoven-Haus · manuscrito de Für Elise, WoO 59",url:"https://www.beethoven.de/en/media/view/5010945952710656"}],license:historicalLicense },
];

function fragmentsFor(song: typeof definitions[number]): readonly LearningFragment[] {
  if (song.id === "learning-08-grace") return [
    {label:"Anacrusa y compases 1–4",startMeasure:0,endMeasure:4},
    {label:"Compases 5–8",startMeasure:5,endMeasure:8},
    {label:"Compases 9–12",startMeasure:9,endMeasure:12},
    {label:"Compases 13–16",startMeasure:13,endMeasure:16},
  ];
  const size=song.level===1 ? 2 : 4;
  return Array.from({length:Math.ceil(song.measureCount/size)},(_,i)=>({
    label: `Compases ${i*size+1}–${Math.min(song.measureCount,(i+1)*size)}`,
    startMeasure:i*size,endMeasure:Math.min(song.measureCount-1,(i+1)*size-1),
  }));
}
function stepsFor(song: typeof definitions[number], fragments: readonly LearningFragment[]): readonly LearningStep[] {
  const first=fragments[0]!;
  const whole={startMeasure:0,endMeasure:song.measureCount-1};
  return [
    {id:"listen",label:"Escuchar el ejemplo",...whole,hand:"both",speedPercent:100,action:"listen"},
    {id:"locate",...first,label:`Localizar las notas iniciales: ${song.firstNotes.right}`,hand:"right",speedPercent:70,action:"practice"},
    {id:"right",...first,label:song.level===1?"Tocar las preguntas con la derecha":"Practicar la derecha despacio",hand:"right",speedPercent:70,action:"practice"},
    {id:"left",...first,label:song.level===1?"Responder con la izquierda":"Practicar la izquierda despacio",hand:"left",speedPercent:70,action:"practice"},
    ...fragments.map((fragment,i)=>({id:`together-${i}`,...fragment,label:`${song.level===1?"Alternar las manos":"Unir ambas manos"} · ${fragment.label.toLowerCase()}`,hand:"both" as const,speedPercent:70,action:"practice" as const})),
    {id:"whole",label:"Tocar la pieza completa",...whole,hand:"both",speedPercent:100,action:"practice"},
    {id:"tempo",label:"Subir un poco la velocidad cuando resulte cómodo",...whole,hand:"both",speedPercent:110,action:"practice"},
  ];
}
export const LEARNING_COLLECTION_TITLE = "Canciones de prueba · Ruta de 10 canciones";
export const LEARNING_SONGS: readonly LearningSong[] = Object.freeze(definitions.map(song=> {
  const fragments=fragmentsFor(song);
  return Object.freeze({...song,path:`/scores/learning/${song.id}.musicxml`,beatUnit:"negra" as const,fragments,steps:stepsFor(song,fragments)});
}));
export function getLearningSong(id: string): LearningSong | undefined { return LEARNING_SONGS.find(song=>song.id===id); }
