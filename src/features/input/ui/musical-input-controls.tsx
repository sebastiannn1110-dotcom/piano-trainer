"use client";
import {useSyncExternalStore} from "react";
import type {MusicalInputRouter} from "../application/musical-input-router";
import {useNotationPreferences} from "@/features/notation/application/notation-preferences";
import {formatMidiNote} from "@/features/notation/domain/note-names";
import styles from "./musical-input-controls.module.css";
export function MusicalInputControls({input,onMidiSettings}:{input:MusicalInputRouter;onMidiSettings:()=>void}) {
  const source=useSyncExternalStore(input.subscribe,input.getSnapshot,input.getServerSnapshot);
  const mic=useSyncExternalStore(input.microphone.subscribe,input.microphone.getSnapshot,input.microphone.getServerSnapshot);
  const busy=mic.status==="requesting"||mic.status==="preparing";
  return <div className={styles.controls} data-musical-input-controls="true">
    <label><span className="sr-only">Entrada musical</span><select aria-label="Entrada musical" value={source.kind} onChange={e=>input.selectSource(e.target.value as "midi"|"microphone")}><option value="midi">Piano MIDI</option><option value="microphone">Micrófono</option></select></label>
    {source.kind==="microphone" ? <button type="button" aria-label={mic.captureActive||busy ? "■ Detener micrófono" : "Activar micrófono"} data-capture-active={mic.captureActive} onClick={()=>mic.captureActive||busy?input.stopMicrophone():void input.startMicrophone()}><span className={styles.fullLabel} aria-hidden="true">{mic.captureActive||busy ? "■ Detener micrófono" : "Activar micrófono"}</span><span className={styles.compactLabel} aria-hidden="true">{mic.captureActive||busy ? "■ Detener" : "Activar"}</span></button> : <button type="button" aria-label={source.ready?"Conexión MIDI: piano conectado":"Conexión MIDI: revisar en Ajustes"} onClick={onMidiSettings}>{source.ready?"● MIDI":"Sin MIDI"}</button>}
  </div>;
}
export function MicrophoneStatusLine({input,expectedNotes}:{input:MusicalInputRouter;expectedNotes?:readonly number[]|undefined}) {
  const source=useSyncExternalStore(input.subscribe,input.getSnapshot,input.getServerSnapshot);
  const mic=useSyncExternalStore(input.microphone.subscribe,input.microphone.getSnapshot,input.microphone.getServerSnapshot);
  const labels=useNotationPreferences();
  if(source.kind!=="microphone")return null;
  const calibration=mic.calibrationPhase==="notes"&&mic.calibrationTarget!==null ? `Toca ${formatMidiNote(mic.calibrationTarget,labels)} y mantenla un momento.` : mic.message;
  return <div className={styles.status} data-microphone-status={mic.status} data-microphone-calibration={mic.calibrationPhase}>
    <span role="status">{mic.captureActive?"● Micrófono activo · ":""}{calibration}</span>
    {mic.captureActive&&<><meter aria-label="Nivel del micrófono" min={-80} max={0} low={-55} high={-5} optimum={-25} value={Math.max(-80,mic.levelDb)}/><span className={styles.notes} aria-label="Notas detectadas">{mic.pitches.length?`≈ ${mic.pitches.map(p=>formatMidiNote(p.midi,labels)).join(" · ")}`:"Sin notas claras"}</span></>}
    {expectedNotes?.some(note=>note<mic.range[0]||note>mic.range[1])&&<span>El objetivo está fuera del registro acústico admitido. Usa Piano MIDI para estas notas.</span>}
    {mic.clipping&&<strong role="alert">Señal saturada: baja el volumen o aleja el micrófono.</strong>}
  </div>;
}
export function MicrophoneSettings({input}:{input:MusicalInputRouter}) {
  const mic=useSyncExternalStore(input.microphone.subscribe,input.microphone.getSnapshot,input.microphone.getServerSnapshot);
  const labels=useNotationPreferences();
  return <section className={styles.settings} aria-label="Ajustes del micrófono">
    <h3>Micrófono en vivo</h3><p>El audio se analiza en este navegador. No se graba ni se envía al servidor.</p>
    <p>Primero guarda silencio durante dos segundos; después toca { [60,62,64].map(n=>formatMidiNote(n,labels)).join(", ") } por separado. Usa un volumen moderado y una habitación tranquila. El piano debe sonar por sus altavoces: el micrófono no oye el sonido que sale solo por los auriculares del piano.</p>
    <button disabled={!mic.captureActive} onClick={()=>input.microphone.calibrate()}>Volver a calibrar</button>
    <label>Sensibilidad<input aria-label="Sensibilidad del micrófono" type="range" min="0.5" max="2" step="0.1" value={mic.sensitivity} onChange={e=>input.microphone.setSensitivity(Number(e.target.value))}/></label>
    <p>≈ significa nota estimada. Experimental · Espera. Registro analizado: {formatMidiNote(mic.range[0],labels)}–{formatMidiNote(mic.range[1],labels)}. Probado con notas y acordes sencillos de dos y tres sonidos; puede omitir voces suaves, agudas u octavas simultáneas. El ruido y el pedal reducen la precisión; una detección dudosa no cuenta como error.</p>
    <p>No se miden la fuerza, el pedal, la liberación física ni la duración tocada. La evaluación de ritmo requiere MIDI. Escuchar el ejemplo pausa la evaluación por micrófono.</p>
    <details><summary>Ver diagnóstico de captura</summary><dl><dt>Estado real</dt><dd>{mic.status}</dd><dt>Frecuencia</dt><dd>{mic.sampleRate??"—"} Hz</dd><dt>Ventana / análisis / entrega</dt><dd>{Math.round(mic.timing.windowMs)} / {Math.round(mic.timing.processingMs)} / {Math.round(mic.timing.deliveryMs)} ms</dd><dt>Cola / bloques descartados</dt><dd>{mic.queueDepth} / {mic.droppedBlocks}</dd><dt>Procesamiento efectivo del navegador</dt><dd>Eco: {String(mic.settings?.echoCancellation??"no informado")} · Ruido: {String(mic.settings?.noiseSuppression??"no informado")} · Ganancia: {String(mic.settings?.autoGainControl??"no informado")}</dd></dl><small>Estos tiempos internos no incluyen la latencia física del micrófono. No son una medición del dispositivo completo.</small></details>
  </section>;
}
