/** Synthetic, public fixtures for contract tests. Never credentials or user history. */
import { analysisFingerprint, type AnalysisSnapshot, type AttemptSummary } from "@/features/history/domain/practice-attempt";
import { feedbackLimitations } from "./feedback-validation";
import type { FeedbackReport } from "./feedback-contract";
export function feedbackSnapshot(overrides:Partial<AttemptSummary>={}):AnalysisSnapshot {
  const attempt:AttemptSummary={schemaVersion:1,evaluationPolicy:overrides.mode==="rhythm"?"rhythm-v1:normal":"notes-v1",id:"attempt-one",sessionId:"session-one",runId:"run-one",revision:2,scoreId:"song-one",scoreVersion:"score-version-one",title:"Ejercicio Do Re Mi",startedAt:1000,updatedAt:3000,endedAt:3000,status:"completed",hand:"right",mode:"learning",inputSource:"midi",tempoBpm:60,speedPercent:100,range:null,activeMs:2000,pausedMs:0,pauseCount:0,metrics:{attacks:3,correctAttacks:2,errorAttacks:1,extraNotes:0,expectedEvents:2,completedEvents:2,missedNotes:null,incompleteChords:0,accuracy:2/3,rhythmScore:null,durationScore:null,early:null,onTime:null,late:null},capabilities:{notes:true,rhythm:false,keyDuration:false,dynamics:false,pedal:false,acousticEstimate:false},evidence:[{id:"evidence-correct",attemptId:"attempt-one",kind:"completed",count:2,measure:0,expectedEventId:"expected-one",noteIds:["note-one"],midiNumbers:[60],label:"Do4 completado"},{id:"evidence-error",attemptId:"attempt-one",kind:"incorrect",count:1,measure:0,expectedEventId:"expected-one",noteIds:["note-one"],midiNumbers:[62],label:"Re4 recibido"}],detailTruncated:false,detailEventCount:3,totalRecordedEvents:3,limitations:[],uncertainObservations:0,acousticConfidence:{samples:0,minimum:null,mean:null},pending:{chord:false,durations:0,acousticDelivery:false},...overrides};
  const attempts=[attempt];return {schemaVersion:1,id:"snapshot-one",createdAt:4000,noteNaming:"solfege",showOctave:true,attempts,comparable:false,fingerprint:analysisFingerprint(attempts,"solfege",true)};
}
export function feedbackReport(snapshot=feedbackSnapshot()):FeedbackReport{return {
  summary:{type:"observation",text:"Completaste los objetivos de notas y hubo un error de altura.",dimension:"notes",evidenceIds:["evidence-correct","evidence-error"]},
  strengths:[{type:"observation",text:"Reconociste Do y avanzaste en la pieza.",dimension:"notes",evidenceIds:["evidence-correct"]}],
  priorities:[{type:"suggestion",text:"Repite el fragmento y localiza Do antes de tocar.",dimension:"notes",evidenceIds:["evidence-error"]}],
  exercise:{text:"Localiza Do, escucha el ejemplo y repite el fragmento con calma.",minutes:3,evidenceIds:["evidence-error"]},comparison:null,limitations:feedbackLimitations(snapshot),practiceEvidenceIds:["evidence-error"],
};}
