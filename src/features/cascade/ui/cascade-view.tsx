"use client";

import { memo, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ScoreSession } from "@/features/score/application/score-session";
import type { PracticeController } from "@/features/practice/application/practice-controller";
import type { RhythmPracticeController } from "@/features/practice/application/rhythm-practice-controller";
import { useNotationPreferences } from "@/features/notation/application/notation-preferences";
import { formatWrittenNote } from "@/features/notation/domain/note-names";
import { CascadeTimeline, cascadeBarBounds, cascadeOccurrenceId } from "../domain/cascade-timeline";
import type { KeyboardGeometryStore } from "../application/keyboard-geometry-store";
import styles from "./cascade-view.module.css";

export interface CascadeViewProps {
  readonly session: ScoreSession;
  readonly learning: PracticeController;
  readonly rhythm: RhythmPracticeController;
  readonly mode: "learning" | "rhythm";
  readonly geometryStore: KeyboardGeometryStore;
}

export interface CascadeDrawnBar {
  readonly id: string;
  readonly noteId: string;
  readonly eventId: string;
  readonly midiNumber: number;
  readonly label: string;
  readonly hand: string;
  readonly centerX: number;
  readonly top: number;
  readonly height: number;
  readonly attackY: number;
  readonly status: "upcoming" | "expected" | "correct" | "missed";
}

/** Diagnostic measurements of actual drawing; not an animation/evaluation API. */
export interface CascadeRenderMetrics {
  readonly frameCount: number;
  readonly totalBars: number;
  readonly visibleBars: number;
  readonly drawMs: number;
  readonly maxDrawMs: number;
  readonly recentDrawMs: readonly number[];
  readonly beat: number;
  readonly strikeY: number;
  readonly bars: readonly CascadeDrawnBar[];
}

export interface CascadeCanvasElement extends HTMLCanvasElement {
  cascadeMetrics?: CascadeRenderMetrics;
}

const handName = (hand: string) => hand === "left" ? "I" : hand === "right" ? "D" : "?";

function CascadeViewComponent({ session, learning, rhythm, mode, geometryStore }: CascadeViewProps) {
  const scoreState = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getServerSnapshot);
  const naming = useNotationPreferences();
  const canvasRef = useRef<CascadeCanvasElement>(null);
  const score = scoreState.document?.score ?? null;
  const timeline = useMemo(() => score === null ? null : new CascadeTimeline(score, scoreState.visibleTimeline), [score, scoreState.visibleTimeline]);
  const currentIndex = Math.max(0, scoreState.position?.eventIndex ?? 0);
  // A visible textual counterpart keeps chords/very short bars legible and
  // supplies full spelling and hands independently of Canvas or mouse hover.
  const nextEvents = scoreState.visibleTimeline.slice(currentIndex, currentIndex + 32);
  const noteById = useMemo(() => new Map(timeline?.bars.map(bar => [bar.noteId, bar]) ?? []), [timeline]);
  const eventIndexById = useMemo(() => new Map(scoreState.visibleTimeline.map((event, index) => [event.id, index])), [scoreState.visibleTimeline]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !timeline) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    let frame: number | null = null;
    let draw: FrameRequestCallback = () => undefined;
    const invalidate = () => {
      if (frame === null && !document.hidden) frame = requestAnimationFrame(time => draw(time));
    };
    let bounds = canvas.getBoundingClientRect();
    let density = Math.max(1, window.devicePixelRatio || 1);
    let frameCount = 0;
    let maxDrawMs = 0;
    const samples: number[] = [];
    let targetBeat = Number.NaN;
    let visualBeat = 0;
    let transitionFrom = 0;
    let transitionStart = 0;
    let transitionEnd = 0;
    let lastRun = "";
    let processedPerformances = 0;
    let processedEvaluations = 0;
    const correctNotes = new Set<string>();
    const missedNotes = new Set<string>();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let dark = document.documentElement.dataset.theme === "dark";
    const themeObserver = new MutationObserver(() => { dark = document.documentElement.dataset.theme === "dark"; invalidate(); });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const measure = () => {
      bounds = canvas.getBoundingClientRect();
      density = Math.max(1, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(bounds.width * density));
      const height = Math.max(1, Math.round(bounds.height * density));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      invalidate();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    window.addEventListener("resize", measure);
    const unsubscribeGeometry = geometryStore.subscribe(measure);
    const unsubscribeSession = session.subscribe(invalidate);
    const unsubscribeLearning = learning.subscribe(invalidate);
    const unsubscribeRhythm = rhythm.subscribe(invalidate);
    measure();

    draw = (now: number) => {
      frame = null;
      if (document.hidden) return;
      const startedAt = performance.now();
      const geometry = geometryStore.getSnapshot();
      const sessionSnapshot = session.getSnapshot();
      const learningSnapshot = learning.getSnapshot();
      const rhythmSnapshot = rhythm.getSnapshot();
      const runId = mode === "rhythm" ? rhythmSnapshot.runId : learningSnapshot.runId;
      const expected = sessionSnapshot.expectedEvent;
      const paused = mode === "rhythm"
        ? !["running", "count-in"].includes(rhythmSnapshot.status)
        : learningSnapshot.paused;

      if (runId !== lastRun) {
        lastRun = runId;
        processedPerformances = 0;
        processedEvaluations = 0;
        correctNotes.clear();
        missedNotes.clear();
        targetBeat = Number.NaN;
      }
      if (mode === "rhythm") {
        // The controller reads its original monotonic PracticeClock here.
        // rAF only presents it; it never creates or advances musical time.
        visualBeat = rhythm.getPresentationPosition()?.scoreBeat ?? rhythmSnapshot.scoreBeat;
        const evaluations = rhythmSnapshot.evaluations;
        for (; processedEvaluations < evaluations.length; processedEvaluations++) {
          const evaluation = evaluations[processedEvaluations]!;
          if (evaluation.pitchResult === "correct") evaluation.scoreNoteIds.forEach(id => correctNotes.add(id));
          if (evaluation.type === "missed") evaluation.scoreNoteIds.forEach(id => missedNotes.add(id));
        }
      } else {
        const nextBeat = expected?.onsetBeats ?? sessionSnapshot.position?.onsetBeats ?? 0;
        if (targetBeat !== nextBeat) {
          // A fast second target cancels the preceding transition immediately.
          // Animation can never hold up accepted MIDI or a partial chord.
          const catchUp = !Number.isFinite(targetBeat) || reducedMotion.matches || paused || nextBeat < targetBeat || nextBeat - targetBeat > 2 || now < transitionEnd;
          transitionFrom = visualBeat;
          targetBeat = nextBeat;
          transitionStart = now;
          transitionEnd = catchUp ? now : now + 90;
          if (catchUp) visualBeat = targetBeat;
        }
        if (!paused) {
          const ratio = transitionEnd <= transitionStart ? 1 : Math.min(1, (now - transitionStart) / (transitionEnd - transitionStart));
          visualBeat = transitionFrom + (targetBeat - transitionFrom) * (1 - (1 - ratio) ** 3);
        }
        const performances = learningSnapshot.performanceEvents;
        for (; processedPerformances < performances.length; processedPerformances++) {
          const event = performances[processedPerformances]!;
          if (event.classification !== "correct") continue;
          event.expectedNoteIds.forEach(id => {
            if (noteById.get(id)?.midiNumber === event.midiNumber) correctNotes.add(id);
          });
        }
      }

      const width = bounds.width;
      const height = bounds.height;
      const strikeY = Math.max(0, height - 2);
      const pixelsPerBeat = Math.max(36, Math.min(70, height / 4.4));
      const aheadBeats = height / pixelsPerBeat;
      const visible = timeline.visibleBars(visualBeat - .6, visualBeat + aheadBeats + .2);
      context.setTransform(density, 0, 0, density, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = dark ? "#191b26" : "#f5f4fa";
      context.fillRect(0, 0, width, height);
      const drawnBars: CascadeDrawnBar[] = [];

      if (geometry !== null) {
        const clipLeft = Math.max(0, geometry.viewportLeft - bounds.left);
        const clipRight = Math.min(width, geometry.viewportLeft + geometry.viewportWidth - bounds.left);
        context.save();
        context.beginPath();
        context.rect(clipLeft, 0, Math.max(0, clipRight - clipLeft), height);
        context.clip();
        for (const key of geometry.keys) {
          const left = key.left - bounds.left;
          if (left + key.width < clipLeft || left > clipRight) continue;
          context.fillStyle = dark ? "#222532" : "#eae9f2";
          if (key.kind === "black") context.fillRect(left, 0, key.width, height);
          context.strokeStyle = dark ? "#343747" : "#dcdbe8";
          context.lineWidth = .5;
          context.beginPath();
          context.moveTo(left, 0);
          context.lineTo(left, height);
          context.stroke();
        }
        context.font = "12px system-ui, sans-serif";
        for (const measure of timeline.visibleMeasures(visualBeat, visualBeat + aheadBeats)) {
          const y = strikeY - (measure.beat - visualBeat) * pixelsPerBeat;
          if (y < 0 || y > height) continue;
          context.strokeStyle = dark ? "#53566b" : "#c4c1d6";
          context.lineWidth = 1;
          context.beginPath(); context.moveTo(clipLeft, y); context.lineTo(clipRight, y); context.stroke();
          context.fillStyle = dark ? "#cfccdf" : "#625d77";
          context.fillText(`Compás ${measure.number}`, clipLeft + 5, Math.max(13, y - 5));
        }
        for (const bar of visible) {
          const key = geometry.keys[bar.midiNumber - 21];
          if (!key || key.left + key.width < geometry.viewportLeft || key.left > geometry.viewportLeft + geometry.viewportWidth) continue;
          const centerX = key.center - bounds.left;
          const barWidth = Math.max(5, key.width * (key.kind === "black" ? .85 : .76));
          const vertical = cascadeBarBounds(bar, visualBeat, strikeY, pixelsPerBeat);
          const correct = correctNotes.has(bar.noteId);
          const missed = missedNotes.has(bar.noteId);
          const isExpected = expected?.noteIds.includes(bar.noteId) === true && !correct;
          const status = correct ? "correct" : missed ? "missed" : isExpected ? "expected" : "upcoming";
          const color = correct ? "#16855c" : missed ? "#c53746" : bar.hand === "left" ? "#187c9d" : "#7355c3";
          const top = Math.max(-4, vertical.top);
          const bottom = Math.min(height + 4, vertical.attackY);
          if (bottom < 0 || top > height) continue;
          context.fillStyle = color;
          context.beginPath();
          context.roundRect(centerX - barWidth / 2, top, barWidth, Math.max(1, bottom - top), Math.min(5, barWidth / 4));
          context.fill();
          context.lineWidth = isExpected ? 2 : 1;
          context.strokeStyle = isExpected ? (dark ? "#eee6ff" : "#3b246c") : (dark ? "#bdb5d8" : "#ffffff");
          context.setLineDash(isExpected ? [4, 3] : []);
          context.stroke();
          context.setLineDash([]);
          // The separate attack edge keeps repeated pitches visibly distinct.
          context.strokeStyle = "#ffffff";
          context.lineWidth = 2;
          context.beginPath(); context.moveTo(centerX - barWidth / 2 + 1, vertical.attackY - 1); context.lineTo(centerX + barWidth / 2 - 1, vertical.attackY - 1); context.stroke();

          const label = formatWrittenNote(bar.note, naming);
          context.font = "600 13px system-ui, sans-serif";
          context.fillStyle = "#ffffff";
          const textWidth = context.measureText(label).width;
          const availableHeight = bottom - Math.max(0, top);
          if (barWidth >= textWidth + 5 && availableHeight >= 18) {
            context.textAlign = "center";
            context.fillText(label, centerX, Math.min(height - 7, bottom - 7));
          } else if (barWidth >= 14 && availableHeight >= textWidth + 8) {
            context.save();
            context.translate(centerX + 4, Math.min(height - 6, bottom - 6));
            context.rotate(-Math.PI / 2);
            context.textAlign = "left";
            context.fillText(label, 0, 0);
            context.restore();
          } else {
            // Short/narrow bars link to the visible numbered text ledger.
            const ordinal = (eventIndexById.get(bar.eventId) ?? -1) - Math.max(0, sessionSnapshot.position?.eventIndex ?? 0) + 1;
            if (ordinal >= 1 && ordinal <= 32) {
              context.textAlign = "center";
              context.fillText(String(ordinal), centerX, Math.max(13, Math.min(height - 5, bottom - 4)));
            }
          }
          if (barWidth >= 16 && availableHeight > textWidth + 29) {
            context.textAlign = "center";
            context.font = "700 11px system-ui, sans-serif";
            context.fillText(correct ? "✓" : missed ? "×" : `${handName(bar.hand)}${isExpected ? "◎" : ""}`, centerX, Math.max(13, top + 14));
          }
          context.textAlign = "left";
          drawnBars.push({ id: cascadeOccurrenceId(runId, bar), noteId: bar.noteId, eventId: bar.eventId, midiNumber: bar.midiNumber, label, hand: bar.hand, centerX, ...vertical, status });
        }
        context.restore();
        context.strokeStyle = dark ? "#c3b0ff" : "#6541ab";
        context.lineWidth = 3;
        context.beginPath(); context.moveTo(clipLeft, strikeY); context.lineTo(clipRight, strikeY); context.stroke();
      }
      const drawMs = performance.now() - startedAt;
      maxDrawMs = Math.max(maxDrawMs, drawMs);
      samples.push(drawMs);
      if (samples.length > 180) samples.shift();
      canvas.cascadeMetrics = { frameCount: ++frameCount, totalBars: timeline.bars.length, visibleBars: drawnBars.length, drawMs, maxDrawMs, recentDrawMs: samples, beat: visualBeat, strikeY, bars: drawnBars };
      if ((mode === "rhythm" && !paused) || (mode === "learning" && !paused && now < transitionEnd)) invalidate();
    };

    const onVisibility = () => {
      if (document.hidden && frame !== null) { cancelAnimationFrame(frame); frame = null; }
      if (!document.hidden && frame === null) {
        // Re-enter from the actual session position, without accumulated frames.
        targetBeat = Number.NaN;
        measure();
        invalidate();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    invalidate();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
      themeObserver.disconnect();
      unsubscribeGeometry();
      unsubscribeSession();
      unsubscribeLearning();
      unsubscribeRhythm();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", measure);
    };
  }, [session, learning, rhythm, mode, geometryStore, timeline, naming, noteById, eventIndexById]);

  return (
    <section className={styles.view} data-testid="cascade-view" aria-label="Notas en cascada">
      <div className={styles.guide}>
        <span className={styles.legend}>↓ Toca en la línea · <b>I</b> izquierda · <b>D</b> derecha</span>
        <ol className={styles.notes} aria-label="Objetivo y próximas notas de la cascada">
          {nextEvents.map((event, index) => <li key={event.id} data-event-id={event.id} data-current={index === 0}>
            <strong>{index + 1}. {index === 0 ? "Ahora" : "Luego"}:</strong>{" "}
            {event.notes.map(note => {
              const bar = noteById.get(note.noteId);
              return bar ? `${formatWrittenNote(bar.note, naming)} · ${handName(note.hand)}` : "";
            }).join(" + ")}
          </li>)}
        </ol>
      </div>
      <canvas ref={canvasRef} className={styles.canvas} data-testid="cascade-canvas" role="img"
        aria-label="Cascada de notas: la longitud indica su duración escrita. La lista de arriba muestra nombres y manos. Verde y ✓ indican acierto; rojo y × indican omisión. La tecla roja indica una nota equivocada." />
    </section>
  );
}

export const CascadeView = memo(CascadeViewComponent);
