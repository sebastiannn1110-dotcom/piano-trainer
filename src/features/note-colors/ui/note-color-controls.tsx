"use client";
import { useNoteColorPreferences, noteColorPreferencesStore } from "../application/note-color-preferences";
import { NOTE_COLOR_STEPS, type NoteColorMode, noteColorInk } from "../domain/note-colors";
import { useNotationPreferences } from "@/features/notation/application/notation-preferences";
import styles from "./note-color-controls.module.css";
const names={C:"Do",D:"Re",E:"Mi",F:"Fa",G:"Sol",A:"La",B:"Si"};
export function NoteColorToggle(){
 const p=useNoteColorPreferences();
 return <button className={styles.toggle} aria-label="Colores por nota" aria-pressed={p.enabled} title="Colores por nota" onClick={()=>noteColorPreferencesStore.setPreferences({enabled:!p.enabled})}><span aria-hidden="true">◉</span><span className={styles.toggleText}> Colores por nota</span></button>;
}
export function NoteColorSettings(){
 const p=useNoteColorPreferences(),naming=useNotationPreferences();
 return <fieldset className={styles.panel}><legend>Colores por nota</legend>
  <label><input type="checkbox" checked={p.enabled} onChange={e=>noteColorPreferencesStore.setPreferences({enabled:e.target.checked})}/> Activar mi paleta</label>
  <label>Cuándo colorear<select aria-label="Modo de colores por nota" value={p.mode} onChange={e=>noteColorPreferencesStore.setPreferences({mode:e.target.value as NoteColorMode})}><option value="notes">Notas coloreadas</option><option value="activity">Resaltar al tocar</option><option value="both">Ambos</option></select></label>
  <div className={styles.swatches}>{NOTE_COLOR_STEPS.map(step=><label key={step} style={{background:p.colors[step],color:noteColorInk(p.colors[step])}}>{naming.names==="letters"?step:names[step]}<input type="color" aria-label={`Color de ${names[step]}`} value={p.colors[step]} onChange={e=>noteColorPreferencesStore.setPreferences({colors:{...p.colors,[step]:e.target.value}})}/></label>)}</div>
  <button onClick={()=>noteColorPreferencesStore.restorePalette()}>Restaurar mi paleta</button>
  <p className={styles.legend}>Color = nota · ◎ esperada · ● pulsada · ≈ detectada · ✓ correcta · × error · S pedal MIDI.</p>
  <p className={styles.help}>Do♯ conserva el azul de Do; Re♭, el verde de Re. Una tecla sin objetivo usa sostenidos; si coinciden escrituras, se elige siempre en orden Do–Re–Mi–Fa–Sol–La–Si.</p>
 </fieldset>;
}
