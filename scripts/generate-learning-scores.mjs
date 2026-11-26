/** Deterministic, hand-authored pedagogical arrangements. No downloaded score assets. */
import { mkdirSync, writeFileSync } from 'node:fs';
const out = new URL('../public/scores/learning/', import.meta.url);
mkdirSync(out, { recursive: true });
// A token is pitch:quarter-note-duration. '+' joins simultaneous notes; R is a rest.
const line = s => s.split('|').map(m => m.trim().split(/\s+/).map(t => {
  const [p, d = '1', tie] = t.split(':'); return { pitches: p === 'R' ? [] : p.split('+'), beats: Number(d), tie };
}));
const repeated = (s, n) => Array.from({length:n}, () => s).join('|');
const bass = (notes, beats = 4) => notes.split(' ').map(p => `${p}:${beats}`).join('|');
const songs = [];
function add(id, title, composer, beats, fifths, mode, tempo, right, left, options={}) {
  const r=line(right), l=line(left);
  if(r.length !== l.length) throw new Error(`${id}: unequal hands`);
  const durations=r.map((events,i)=> {
    const total=events.reduce((a,e)=>a+e.beats,0), other=l[i].reduce((a,e)=>a+e.beats,0);
    const expected=options.pickup && i===0 ? options.pickup : options.last && i===r.length-1 ? options.last : beats;
    if(total!==expected || other!==expected) throw new Error(`${id}: measure ${i}: ${total}/${other}, expected ${expected}`);
    return total;
  });
  songs.push({id,title,composer,beats,fifths,mode,tempo,r,l,durations,...options});
}
add('learning-01-five-notes','Paseo de cinco notas','Piano Trainer · composición original',4,0,'major',60,
'C4 D4 E4:2 | R:4 | E4 F4 G4:2 | R:4 | G4 F4 E4 D4 | R:4 | E4 D4 C4:2 | C4:2 C4:2',
'R:4 | C3 D3 E3:2 | R:4 | E3 D3 C3:2 | R:4 | G3 F3 E3 D3 | C3:2 G3:2 | C3:2 C3:2');
const ode='E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4 D4 D4:2 | E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4 C4 C4:2';
add('learning-02-ode','Oda a la alegría','Ludwig van Beethoven · arreglo introductorio de Piano Trainer',4,0,'major',60,
repeated(ode,2),bass('C3 C3 C3 G3 C3 C3 G3 C3 C3 C3 C3 G3 C3 C3 G3 C3'));
add('learning-03-star','Estrellita','Tradicional francesa · arreglo de Piano Trainer',4,0,'major',66,
'C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2 | G4 G4 F4 F4 | E4 E4 D4:2 | G4 G4 F4 F4 | E4 E4 D4:2 | C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2',
'C3:4 | F3:2 C3:2 | F3:2 C3:2 | G3:2 C3:2 | C3:2 F3:2 | C3:2 G3:2 | C3:2 F3:2 | C3:2 G3:2 | C3:4 | F3:2 C3:2 | F3:2 C3:2 | G3:2 C3:2');
const jacques='C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4 F4 G4:2 | G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4 C4 | G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4 C4 | C4 G3 C4:2 | C4 G3 C4:2';
add('learning-04-jacques','Frère Jacques / Hermano Jacobo','Tradicional francesa · arreglo sin canon de Piano Trainer',4,0,'major',64,
repeated(jacques,2),repeated('C3:4 | C3:4 | C3:2 G2:2 | C3:2 G2:2 | C3:2 C3:2 | C3:2 C3:2 | C3:2 G2:2 | C3:4',2));
const waltzA='E4 G4 E4 | D4 F4:2 | C4 E4 G4 | F4 D4:2 | E4 G4 C5 | B4 G4:2 | A4 F4 D4 | G4:2 R';
const waltzB='E4 G4 E4 | D4 F4:2 | C4 E4 G4 | F4 D4:2 | E4 C5 G4 | F4 D4:2 | D4 B3 D4 | C4:2 C4';
const waltzBass='C3 E3+G3 E3+G3 | G2 D3+G3 D3+G3 | C3 E3+G3 E3+G3 | G2 D3+G3 D3+G3 | C3 E3+G3 E3+G3 | G2 D3+G3 D3+G3 | F3 A3+C4 A3+C4 | G2 D3+G3 D3+G3';
add('learning-05-waltz','Vals del jardín','Piano Trainer · composición original',3,0,'major',60,waltzA+'|'+waltzB,
waltzBass+'|'+waltzBass.replace(/F3 A3\+C4 A3\+C4 \| G2 D3\+G3 D3\+G3$/, 'G2 D3+G3 D3+G3 | C3 E3+G3:2'));
// Four beats: four eighths, two quarters. Long left-hand notes cross right-hand attacks.
const river='A4:0.5 B4:0.5 C5:0.5 B4:0.5 A4 E4 | G4:0.5 A4:0.5 B4:0.5 A4:0.5 G4 E4 | F4:0.5 G4:0.5 A4:0.5 G4:0.5 F4 D4 | E4:0.5 F4:0.5 E4:0.5 D4:0.5 E4 E4';
const riverReply='C5:0.5 B4:0.5 A4:0.5 B4:0.5 C5 A4 | B4:0.5 A4:0.5 G4:0.5 A4:0.5 B4 G4 | A4:0.5 G4:0.5 F4:0.5 E4:0.5 D4 E4 | A4:2 E4 A4';
add('learning-06-river','El río pequeño','Piano Trainer · composición original',4,0,'minor',60,river+'|'+riverReply+'|'+river+'|'+riverReply.replace(/A4:2 E4 A4$/, 'A4:4'),
repeated('A2:2 E3:2 | C3:2 E3:2 | D3:2 A3:2 | E3:4 | A2:2 E3:2 | G2:2 D3:2 | D3:2 E3:2 | A2:4',2));
add('learning-07-jingle','Jingle Bells / Cascabeles','James Lord Pierpont · estribillo, arreglo de Piano Trainer',4,1,'major',72,
'B4 B4 B4:2 | B4 B4 B4:2 | B4 D5 G4 A4 | B4:2 R:2 | C5 C5 C5 C5 | C5 B4 B4 B4 | B4 A4 A4 B4 | A4:2 D5:2 | B4 B4 B4:2 | B4 B4 B4:2 | B4 D5 G4 A4 | B4:2 R:2 | C5 C5 C5 C5 | C5 B4 B4 B4 | D5 D5 C5 A4 | G4:2 R:2',
'G3:2 D3:2 | G3:2 D3:2 | G3:2 D3:2 | G3:4 | C3:2 G3:2 | G3:2 D3:2 | D3:2 F#3:2 | D3:4 | G3:2 D3:2 | G3:2 D3:2 | G3:2 D3:2 | G3:4 | C3:2 G3:2 | G3:2 D3:2 | D3:2 F#3:2 | G3:2 R:2');
add('learning-08-grace','Amazing Grace','Melodía tradicional New Britain · arreglo de Piano Trainer',3,0,'major',60,
'G4 | C5:2 E5:0.5 C5:0.5 | E5:2 D5 | C5:2 A4 | G4:2 G4 | C5:2 E5:0.5 C5:0.5 | E5:2 D5:0.5 E5:0.5 | G5:3 | G5:2 E5 | G5:2 E5:0.5 C5:0.5 | E5:2 D5 | C5:2 A4 | G4:2 G4 | C5:2 E5:0.5 C5:0.5 | E5:1.5 D5:0.5 C5 | C5:3:start | C5:2:stop',
'R | C3:3 | C3:2 E3 | F3:3 | C3:3 | C3:3 | C3:2 G3 | C3:3 | C3:2 E3 | C3:3 | E3:2 G3 | F3:3 | C3:3 | C3:3 | G3:2 G3 | C3:3:start | C3:2:stop', {pickup:1,last:2});
const nightA='E5:2 D5 C5 | D5:2 B4:2 | C5:1.5 D5:0.5 E5:2 | A4:4 | F5:2 E5 D5 | E5:2 C5:2 | D5:1.5 C5:0.5 B4:2 | C5:4';
const nightB='G5:2 E5 C5 | F5:2 D5:2 | E5:1.5 F5:0.5 G5:2 | E5:4 | D5:2 E5 F5 | E5:2 D5 C5 | B4 D5 B4 G4 | C5:4';
const nightL='C3 E3 G3 E3 | G2 D3 G3 D3 | A2 E3 A3 E3 | A2 E3 A3 E3 | F2 C3 F3 C3 | C3 E3 G3 E3 | G2 D3 G3 D3 | C3 E3 G3 E3';
add('learning-09-nocturne','Pequeño nocturno','Piano Trainer · composición original',4,0,'major',54,nightA+'|'+nightB+'|'+nightA.replace(/C5:4$/, 'C5:4'),
nightL+'|'+nightL+'|'+nightL.replace(/C3 E3 G3 E3$/, 'C3+E3+G3:4'));
// Opening melody in original pitch, rhythms doubled into 3/4; simplified bass, closed A-minor ending.
add('learning-10-elise','Para Elisa — inicio adaptado','Ludwig van Beethoven · fragmento simplificado por Piano Trainer',3,0,'minor',54,
'E5:0.5 D#5:0.5 E5:0.5 D#5:0.5 E5:0.5 B4:0.5 | D5:0.5 C5:0.5 A4:2 | R E4:0.5 A4:0.5 C5:0.5 E5:0.5 | A4:0.5 B4:2 R:0.5 | R E4:0.5 G#4:0.5 B4:0.5 E5:0.5 | B4:0.5 C5:2 R:0.5 | R E5:0.5 D#5:0.5 E5:0.5 D#5:0.5 | E5:0.5 B4:0.5 D5:0.5 C5:0.5 A4 | R E4:0.5 A4:0.5 C5:0.5 E5:0.5 | A4:0.5 B4:2 R:0.5 | R E4:0.5 C5:0.5 B4:0.5 A4:0.5 | A4:3',
'R:3 | A2:2 E3 | A2 E3 A3 | E3:2 G#3 | E3 B3 E4 | A2:2 E3 | R:3 | A2:2 E3 | A2 E3 A3 | E3:2 G#3 | E3:2 E3 | A2:3');
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const types={4:['whole',false],3:['half',true],2:['half',false],1.5:['quarter',true],1:['quarter',false],0.5:['eighth',false]};
function noteXml(event,song,m,staff,n) {
  const [type,dot]=types[event.beats] ?? []; if(!type) throw new Error('Unsupported length');
  const pitches=event.pitches.length ? event.pitches : [null];
  return pitches.map((p,c)=> {
    const match=p?.match(/^([A-G])([#b]?)(\d)$/); if(p&&!match) throw new Error(p);
    const pitch=match?`<pitch><step>${match[1]}</step>${match[2]?`<alter>${match[2]==='#'?1:-1}</alter>`:''}<octave>${match[3]}</octave></pitch>`:'<rest/>';
    // Explicit accidental on altered notes is intentional: no reliance on key-signature inference.
    return `      <note id="${song.id}-m${m}-s${staff}-n${n}-${c}">${c?'<chord/>':''}${pitch}<duration>${event.beats*4}</duration>${event.tie?`<tie type="${event.tie}"/>`:""}<voice>${staff}</voice><type>${type}</type>${dot?'<dot/>':''}${match?.[2]?`<accidental>${match[2]==='#'?'sharp':'flat'}</accidental>`:''}<staff>${staff}</staff>${p?`<notations>${event.tie?`<tied type="${event.tie}"/>`:""}<other-notation type="single" print-object="no">piano-trainer:hand:${staff===1?'right':'left'}</other-notation></notations>`:''}</note>`;
  }).join('\n');
}
for(const s of songs) {
  const measures=s.r.map((r,i)=> {
    const implicit=s.durations[i]!==s.beats;
    return `    <measure number="${s.pickup?i:i+1}"${implicit?' implicit="yes"':''}>\n${i===0?`      <attributes><divisions>4</divisions><key><fifths>${s.fifths}</fifths><mode>${s.mode}</mode></key><time><beats>${s.beats}</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>\n      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${s.tempo}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${s.tempo}"/></direction>\n`:''}${r.map((n,j)=>noteXml(n,s,i,1,j)).join('\n')}\n      <backup><duration>${s.durations[i]*4}</duration></backup>\n${s.l[i].map((n,j)=>noteXml(n,s,i,2,j)).join('\n')}${i===s.r.length-1?'\n      <barline location="right"><bar-style>light-heavy</bar-style></barline>':''}\n    </measure>`;
  }).join('\n');
  const xml=`<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0">\n  <work><work-title>${escape(s.title)}</work-title></work>\n  <identification><creator type="composer">${escape(s.composer)}</creator><rights>MusicXML y arreglo propio de Piano Trainer: CC0 1.0. Melodías históricas de dominio público; procedencia en docs/LEARNING-REPERTOIRE.md.</rights></identification>\n  <part-list><score-part id="P1"><part-name>Piano</part-name><part-abbreviation>Pno.</part-abbreviation></score-part></part-list>\n  <part id="P1">\n${measures}\n  </part>\n</score-partwise>\n`;
  writeFileSync(new URL(`${s.id}.musicxml`,out),xml);
  console.log(`${s.id}: ${s.r.length} measures, ${s.durations.reduce((a,b)=>a+b,0)} beats, ${Math.round(s.durations.reduce((a,b)=>a+b,0)*60/s.tempo)} s`);
}
