"use client";

import { useCallback, useMemo, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { AppPortal } from "@/components/app-orientation-shell";
import type { PracticeHistoryRecorder } from "@/features/history/application/practice-history-recorder";
import type { AnalysisSnapshot, AttemptEvidence, AttemptSummary } from "@/features/history/domain/practice-attempt";
import {localAttemptSummary} from "@/features/history/domain/progress";
import {chatInbox} from "../application/chat-inbox";
import { formatMidiNote } from "@/features/notation/domain/note-names";
import { feedbackClient, type FeedbackClient, type SavedFeedback } from "../application/feedback-client";
import type { FeedbackStatement } from "../domain/feedback-contract";
import styles from "./feedback-history-panel.module.css";

const hands={left:"Izquierda",right:"Derecha",both:"Ambas"};
const sources={midi:"MIDI",microphone:"Micrófono · estimado",mixed:"Entrada mixta · estimada"};
const states={active:"En curso",paused:"En pausa",completed:"Completado",interrupted:"Interrumpido",partial:"Pasada parcial"};
const kinds:Record<AttemptEvidence["kind"],string>={silence:"Silencio escrito",completed:"Objetivos completados",incorrect:"Ataques incorrectos",extra:"Notas adicionales","incomplete-chord":"Acordes incompletos",missed:"Notas omitidas",timing:"Medición de ritmo",duration:"Medición de duración",uncertain:"Detecciones inciertas"};
const percent=(value:number|null)=>value===null?"No medido":`${Math.round(value*100)} %`;
const date=(value:number)=>new Date(value).toLocaleString("es",{dateStyle:"short",timeStyle:"short"});
const minutes=(value:number)=>`${(value/60000).toFixed(1)} min`;
const policyLabels:Record<string,string>={"rhythm-v1:beginner":"Inicial","rhythm-v1:normal":"Normal","rhythm-v1:strict":"Estricta"};

function AttemptFacts({attempt}:{readonly attempt:AttemptSummary}) {
 return <section className={styles.attemptSummary} aria-label={`Resumen local: ${attempt.title}`}>
  <h3>{attempt.title}</h3><p>{hands[attempt.hand]} · {attempt.mode==="learning"?"Espera":"Ritmo"} · {sources[attempt.inputSource]} · {date(attempt.startedAt)}</p>
  <p>{states[attempt.status]} · {attempt.range?`Compases ${attempt.range.startMeasure+1}–${attempt.range.endMeasure+1}`:"Pieza completa"} · Tempo configurado {Math.round(attempt.tempoBpm)} negras/min</p>
  {attempt.mode==="rhythm"&&<p>Tolerancia rítmica: {policyLabels[attempt.evaluationPolicy??""]??"Sin registrar; no se compara con otras pasadas"}.</p>}
  <dl className={styles.metrics}><div><dt>Ataques evaluados</dt><dd>{attempt.metrics.attacks}</dd></div><div><dt>Objetivos completados</dt><dd>{attempt.metrics.completedEvents} / {attempt.metrics.expectedEvents}</dd></div><div><dt>Ataques incorrectos</dt><dd>{attempt.metrics.errorAttacks}</dd></div><div><dt>Notas adicionales</dt><dd>{attempt.metrics.extraNotes}</dd></div><div><dt>Precisión de notas</dt><dd>{percent(attempt.metrics.accuracy)}</dd></div><div><dt>Práctica activa</dt><dd>{minutes(attempt.activeMs)}</dd></div><div><dt>Pausas</dt><dd>{attempt.pauseCount} · {minutes(attempt.pausedMs)}</dd></div><div><dt>Acordes incompletos</dt><dd>{attempt.metrics.incompleteChords}</dd></div>
  {attempt.metrics.missedNotes!==null&&<div><dt>Notas omitidas</dt><dd>{attempt.metrics.missedNotes}</dd></div>}
  {attempt.capabilities.rhythm&&<div><dt>Ritmo medido</dt><dd>{percent(attempt.metrics.rhythmScore)}</dd></div>}
  {attempt.capabilities.keyDuration&&<div><dt>Duración sonora MIDI</dt><dd>{percent(attempt.metrics.durationScore)}</dd></div>}</dl>
  {attempt.silences&&<p>Silencios: {attempt.silences.satisfied} respetados · {attempt.silences.violated} infringidos · {attempt.silences.notEvaluated} sin evaluar.</p>}
  {attempt.inputSource!=="midi"&&<p>Detecciones inciertas: {attempt.uncertainObservations}. El micrófono puede omitir o confundir notas; no se mide pedal ni liberación física.</p>}
  {attempt.detailTruncated&&<p>Se conserva el resumen completo; el detalle está limitado a los últimos {attempt.detailEventCount} eventos.</p>}
  <details><summary>Qué se midió y qué falta</summary><ul>{attempt.limitations.map((line,index)=><li key={index}>{line}</li>)}</ul><p>Intento {attempt.id} · revisión {attempt.revision}. Versión musical {attempt.scoreVersion}.</p></details>
 </section>;
}
function EvidenceText({evidence,snapshot}:{readonly evidence:AttemptEvidence;readonly snapshot:AnalysisSnapshot}) {
 const names=evidence.midiNumbers.map(note=>formatMidiNote(note,{names:snapshot.noteNaming,showOctave:snapshot.showOctave})).join(" + ");
 return <span>{kinds[evidence.kind]}: {evidence.count}{evidence.measure!==null?` · compás ${evidence.measure+1}`:""}{names?` · ${names}`:""}</span>;
}
function Statement({statement,snapshot}:{readonly statement:FeedbackStatement;readonly snapshot:AnalysisSnapshot}) {
 const evidence=snapshot.attempts.flatMap(item=>item.evidence).filter(item=>statement.evidenceIds.includes(item.id));
 return <div className={styles.statement}><p><strong>{statement.type==="observation"?"Observación":"Sugerencia"}:</strong> {statement.text}</p>{evidence.length>0&&<ul aria-label="Evidencia local">{evidence.map(item=><li key={item.id}><EvidenceText evidence={item} snapshot={snapshot}/></li>)}</ul>}</div>;
}
export function FeedbackHistoryPanel({open,onClose,recorder,onPracticeEvidence,client=feedbackClient,selectedAttemptId}:{readonly selectedAttemptId?:string|null;readonly open:boolean;readonly onClose:()=>void;readonly recorder:PracticeHistoryRecorder;readonly client?:FeedbackClient;readonly onPracticeEvidence:(attempt:AttemptSummary,evidence:AttemptEvidence)=>void|Promise<void>}) {
 const history=useSyncExternalStore(recorder.subscribe,recorder.getSnapshot,recorder.getServerSnapshot);
 const feedback=useSyncExternalStore(client.subscribe,client.getSnapshot,client.getServerSnapshot);
 const inbox=useSyncExternalStore(chatInbox.subscribe,chatInbox.getSnapshot,chatInbox.getServerSnapshot);
 const [question,setQuestion]=useState("");
 const [selected,setSelected]=useState<readonly string[]|null>(null),[page,setPage]=useState(0),[showSaved,setShowSaved]=useState<string|null>(null),[notice,setNotice]=useState(""),[requesting,setRequesting]=useState(false);
 const lock=useRef(false),epoch=useRef(0),panel=useRef<HTMLDivElement>(null),closeButton=useRef<HTMLButtonElement>(null);
 const invalidatePendingDisplay=useCallback(()=>{epoch.current++;},[]);
 const effectiveIds=useMemo(()=>selected??(selectedAttemptId?[selectedAttemptId]:history.entries[0]?[history.entries[0].id]:[]),[selected,selectedAttemptId,history.entries]);
 const attempts=history.entries.filter(item=>effectiveIds.includes(item.id));
 const records=feedback.records.filter(item=>item.snapshot.attempts.some(attempt=>effectiveIds.includes(attempt.id)));
 const failed=Object.values(feedback.failures).filter(item=>item.attemptIds.some(id=>effectiveIds.includes(id)));
 const shown=showSaved?feedback.records.find(item=>item.result.requestId===showSaved):undefined;
 const pages=Math.max(1,Math.ceil(history.entries.length/8)),safePage=Math.min(page,pages-1);
 const enough=attempts.some(item=>item.metrics.attacks>0||(item.metrics.missedNotes??0)>0||(item.silences?.evaluated??0)>0);
 const busy=requesting||history.preparingAnalysis||feedback.pending.length>0;
 useEffect(()=>{
  if(!open)return;
  void recorder.refresh();void client.load(true);void client.loadConfiguration();
  const prior=document.activeElement instanceof HTMLElement?document.activeElement:null;
  closeButton.current?.focus();
  return()=>{invalidatePendingDisplay();prior?.focus();};
 },[open,recorder,client,invalidatePendingDisplay]);
 useEffect(()=>{
  if(!open||document.visibilityState!=="visible")return;
  chatInbox.read(inbox.messages.filter(message=>effectiveIds.includes(message.attemptId)&&(message.kind==="local"||message.id===`ai:${showSaved}`)).map(message=>message.id));
 },[open,effectiveIds,inbox.messages,showSaved]);
 function select(id:string,checked:boolean){epoch.current++;setShowSaved(null);setNotice("");setSelected(current=>{const baseline=current??effectiveIds;return checked?[...new Set([...baseline,id])].slice(0,3):baseline.filter(item=>item!==id);});}
 async function requestFeedback(regenerate=false){
  if(lock.current||busy)return;
  lock.current=true;setRequesting(true);setNotice("");const current=epoch.current;
  try {
   const snapshot=await recorder.snapshotForAnalysis(effectiveIds,"solfege",true,question);
   const saved=await client.request(snapshot,regenerate);
   if(current===epoch.current)setShowSaved(saved.result.requestId);
  }catch(error){if(current===epoch.current)setNotice(error instanceof Error?error.message:"No se pudo preparar el análisis. Tus resultados se conservan.");}
  finally{lock.current=false;setRequesting(false);}
 }
 function keyboard(event:KeyboardEvent<HTMLDivElement>){
  if(event.key==="Escape"){event.stopPropagation();onClose();return;}
  if(event.key!=="Tab")return;
  const items=Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex="0"]')??[]).filter(item=>item.getClientRects().length>0);
  const first=items[0],last=items.at(-1);
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
 }
 if(!open)return null;
 return <AppPortal><div className={styles.backdrop} onClick={event=>{if(event.target===event.currentTarget)onClose();}}><div ref={panel} role="dialog" aria-modal="true" aria-labelledby="feedback-panel-title" className={styles.panel} onKeyDown={keyboard} data-testid="feedback-history-panel">
  <header className={styles.heading}><div><h2 id="feedback-panel-title">Tu profesor de piano</h2><p>Resultados locales. La IA se consulta solo si lo pides.</p></div><button ref={closeButton} onClick={onClose} aria-label="Cerrar historial y feedback">Cerrar</button></header>
  <div className={styles.content}>
   {(history.error||feedback.storageError)&&<p role="alert">{history.error??feedback.storageError}</p>}
   {history.loading&&<p role="status">Cargando intentos guardados…</p>}
   <p className={styles.explanation}>Una pasada contiene muchos ataques. Puedes seleccionar hasta tres intentos; sólo se comparan pasadas completas de la misma música, mano, tempo, fuente, modo y tolerancia. Abrir este panel no pausa la práctica.</p>
   {history.entries.length===0?<p>Practica primero para recibir feedback</p>:<>
    <fieldset className={styles.attemptList}><legend>Intentos de práctica</legend>{history.entries.slice(safePage*8,safePage*8+8).map(attempt=><label key={attempt.id} data-attempt-id={attempt.id}><input type="checkbox" checked={effectiveIds.includes(attempt.id)} disabled={!effectiveIds.includes(attempt.id)&&effectiveIds.length>=3} onChange={event=>select(attempt.id,event.target.checked)}/><span><strong>{attempt.title}</strong><small>{hands[attempt.hand]} · {sources[attempt.inputSource]} · {date(attempt.startedAt)} · {states[attempt.status]}</small></span></label>)}</fieldset>
    <nav className={styles.pagination} aria-label="Páginas del historial"><button disabled={safePage===0} onClick={()=>setPage(safePage-1)}>Anterior</button><span>Página {safePage+1} de {pages}</span><button disabled={safePage>=pages-1} onClick={()=>setPage(safePage+1)}>Siguiente</button></nav>
    <section aria-label="Resumen local seleccionado">{attempts.map(attempt=><div key={attempt.id}><AttemptFacts attempt={attempt}/><p><strong>Resumen local.</strong> {localAttemptSummary(attempt)}</p></div>)}</section>
   </>}
   <section className={styles.requestBox} aria-label="Profesor de apoyo IA">
    <h3>Profesor de apoyo IA</h3>
    <div className={styles.quickQuestions}>{["Analiza este intento","¿Qué debo mejorar?","Dame un ejercicio","¿Mejoré respecto al intento anterior?"].map(text=><button key={text} onClick={()=>setQuestion(text)}>{text}</button>)}</div>
    <label className={styles.question}>Tu pregunta<textarea aria-label="Tu pregunta" value={question} maxLength={600} rows={3} onChange={event=>setQuestion(event.target.value)} placeholder="Escribe una pregunta sobre tu práctica"/></label>
    {feedback.configuration&&!feedback.configuration.configured&&<p>IA sin configurar. Puedes seguir practicando y consultar tus resultados locales.</p>}
    {feedback.configurationError&&<p role="alert">{feedback.configurationError} <button onClick={()=>void client.loadConfiguration(true)}>Revisar configuración</button></p>}
    {!enough&&<p>Practica primero para recibir feedback</p>}
    <p className={styles.privacy}>Se enviará un resumen de este intento a OpenAI. Puede consumir saldo de API.</p>
    <button className={styles.primary} disabled={!enough||busy||!feedback.configuration?.configured} onClick={()=>void requestFeedback()}>Enviar al profesor IA</button>
    {busy&&<p role="status">{history.preparingAnalysis?"Cerrando los resultados pendientes del intento…":"Analizando tu interpretación"}</p>}
    {notice&&<p role="alert">{notice}</p>}
    {!notice&&failed.map((item,index)=><p role="alert" key={index}>{item.message} Puedes volver a pulsar Pedir feedback IA para reintentar.</p>)}
    <p className={styles.small}>No se envían audio ni partituras completas. Cerrar el panel conserva la petición en curso; no garantiza que se cancele el consumo del proveedor.</p>
   </section>
   {records.length>0&&<section aria-label="Feedback guardado"><h3>Feedback guardado</h3><ul className={styles.savedList}>{records.map(item=><li key={item.result.requestId}>{date(item.result.createdAt)} · {item.snapshot.attempts.length} intento(s) <button onClick={()=>setShowSaved(item.result.requestId)}>Ver feedback</button></li>)}</ul></section>}
   {shown&&<SavedReport record={shown} onPractice={async(attempt,evidence)=>{try{await onPracticeEvidence(attempt,evidence);onClose();}catch(error){setNotice(error instanceof Error?error.message:"No se pudo abrir ese fragmento.");}}}/>}
   {shown&&<button disabled={!enough||busy||!feedback.configuration?.configured} onClick={()=>void requestFeedback(true)}>Generar otro feedback</button>}
   <p className={styles.small}>Los resúmenes e informes se conservan en este navegador; el detalle reciente se limita a 100 intentos. Exporta tu biblioteca para trasladarlos; no hay sincronización entre dispositivos.</p>
  </div>
 </div></div></AppPortal>;
}
function SavedReport({record,onPractice}:{readonly record:SavedFeedback;readonly onPractice:(attempt:AttemptSummary,evidence:AttemptEvidence)=>Promise<void>}) {
 const {snapshot,result}=record,report=result.report;
 return <article className={styles.report} aria-label="Feedback IA guardado" data-testid="saved-ai-feedback">
  <h3>Feedback de {date(result.createdAt)}</h3>
  {snapshot.context?.question&&<p><strong>Tu pregunta:</strong> {snapshot.context.question}</p>}
  <p>Instantánea de {date(snapshot.createdAt)} · {result.model}. El informe corresponde a estas versiones; seguir practicando no lo modifica.</p>
  {snapshot.attempts.map(attempt=><div key={attempt.id}><p><strong>{attempt.title}</strong> · {hands[attempt.hand]} · {sources[attempt.inputSource]} · {date(attempt.startedAt)} · revisión {attempt.revision}</p><AttemptFacts attempt={attempt}/></div>)}
  <Statement statement={report.summary} snapshot={snapshot}/>
  {report.strengths.length>0&&<><h4>Lo que hiciste bien</h4>{report.strengths.map((item,index)=><Statement key={index} statement={item} snapshot={snapshot}/>)}</>}
  {report.priorities.length>0&&<><h4>Prioridades</h4>{report.priorities.map((item,index)=><Statement key={index} statement={item} snapshot={snapshot}/>)}</>}
  <h4>Ejercicio sugerido · {report.exercise.minutes} minutos</h4><p>{report.exercise.text}</p>
  {report.comparison&&<><h4>Comparación de intentos compatibles</h4><Statement statement={report.comparison} snapshot={snapshot}/></>}
  {report.practiceEvidenceIds.map(id=>{const attempt=snapshot.attempts.find(item=>item.evidence.some(e=>e.id===id));const evidence=attempt?.evidence.find(e=>e.id===id);return attempt&&evidence&&evidence.measure!==null?<button key={id} onClick={()=>void onPractice(attempt,evidence)}>Practicar este fragmento · compás {evidence.measure+1}</button>:null;})}
  <h4>Límites de este análisis</h4><ul>{report.limitations.map((line,index)=><li key={index}>{line}</li>)}</ul>
 </article>;
}
