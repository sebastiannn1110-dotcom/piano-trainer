"use client";

import { logicalClientRect, logicalPointerDelta, ORIENTATION_EVENT } from "@/core/orientation/orientation";

import { memo, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { VirtualKeyboardStore } from "@/features/keyboard/application/virtual-keyboard-store";
import { useNoteColorPreferences } from "@/features/note-colors/application/note-color-preferences";
import { hasNoteFill, hasActivityColor, resolveNoteColor, noteColorInk } from "@/features/note-colors/domain/note-colors";
import type { ScoreSession } from "@/features/score/application/score-session";
import type { PracticeController } from "@/features/practice/application/practice-controller";
import type { RhythmPracticeController } from "@/features/practice/application/rhythm-practice-controller";
import { useNotationPreferences } from "@/features/notation/application/notation-preferences";
import { formatWrittenNote } from "@/features/notation/domain/note-names";
import { CascadeTimeline, cascadeBarBounds, cascadeOccurrenceId } from "../domain/cascade-timeline";
import type { KeyboardGeometryStore } from "../application/keyboard-geometry-store";
import { projectCascadePoint, placeCascadeLabel, type CascadeLabelRect } from "../domain/cascade-projection";
import { belongsToCascadeHand, type CascadePanelHand } from "../domain/cascade-hand-layout";
import styles from "./cascade-view.module.css";

export interface CascadeViewProps {
  readonly session: ScoreSession;
  readonly learning: PracticeController;
  readonly rhythm: RhythmPracticeController;
  readonly mode: "learning" | "rhythm";
  readonly geometryStore: KeyboardGeometryStore;
  readonly keyboardStore?: VirtualKeyboardStore;
  readonly variant?: "classic" | "perspective";
  readonly hand?: CascadePanelHand;
  readonly anticipationBeats?: number;
  readonly perspectiveIntensity?: number;
}

export interface CascadeDrawnBar {
  readonly id: string;
  readonly noteId: string;
  readonly eventId: string;
  readonly midiNumber: number;
  readonly label: string;
  readonly noteColor?: string;
  readonly active?: boolean;
  readonly sustained?: boolean;
  readonly hand: string;
  /** Center on the actual key at the strike line, regardless of projection. */
  readonly centerX: number;
  readonly projectedAttackX: number;
  readonly projectedAttackY: number;
  readonly projectedTop: number;
  readonly labelBounds: CascadeLabelRect | null;
  readonly top: number;
  readonly height: number;
  readonly attackY: number;
  readonly status: "upcoming" | "expected" | "correct" | "missed";
}

/** Diagnostic measurements of actual drawing; not an animation/evaluation API. */
export interface CascadeRenderMetrics {
  readonly variant: "classic" | "perspective";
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

function CascadeViewComponent({ session, learning, rhythm, mode, geometryStore, keyboardStore,
  variant = "classic", hand = "both", anticipationBeats = 8, perspectiveIntensity = .35 }: CascadeViewProps) {
  const scoreState = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getServerSnapshot);
  const naming = useNotationPreferences();
  const colors = useNoteColorPreferences();
  const canvasRef = useRef<CascadeCanvasElement>(null);
  const activityBindingsRef=useRef({runId:"",performanceCount:0,notes:new Map<number,readonly string[]>()});
  const score = scoreState.document?.score ?? null;
  const timeline = useMemo(() => score === null ? null : new CascadeTimeline(score, scoreState.visibleTimeline), [score, scoreState.visibleTimeline]);
  const currentIndex = Math.max(0, scoreState.position?.eventIndex ?? 0);
  // A visible textual counterpart keeps chords/very short bars legible and
  // supplies full spelling and hands independently of Canvas or mouse hover.
  const nextEvents = scoreState.visibleTimeline.slice(currentIndex, currentIndex + 12).filter(event => event.notes.some(note => belongsToCascadeHand(note.hand, hand)));
  const noteById = useMemo(() => new Map(timeline?.bars.map(bar => [bar.noteId, bar]) ?? []), [timeline]);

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
    let bounds = logicalClientRect(canvas);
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
    const activeBindings = activityBindingsRef.current.notes;
    const correctNotes = new Set<string>();
    const missedNotes = new Set<string>();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let dark = document.documentElement.dataset.theme === "dark";
    const themeObserver = new MutationObserver(() => { dark = document.documentElement.dataset.theme === "dark"; invalidate(); });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const measure = () => {
      bounds = logicalClientRect(canvas);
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
    window.addEventListener(ORIENTATION_EVENT, measure);
    const unsubscribeGeometry = geometryStore.subscribe(measure);
    const unsubscribeSession = session.subscribe(invalidate);
    const unsubscribeLearning = learning.subscribe(invalidate);
    const unsubscribeRhythm = rhythm.subscribe(invalidate);
    const unsubscribeKeys = keyboardStore?.subscribeSummary(invalidate);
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
        if(activityBindingsRef.current.runId!==runId){activeBindings.clear();activityBindingsRef.current.runId=runId;activityBindingsRef.current.performanceCount=0;}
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

      // Evaluation already captured the exact occurrence. Capture every new
      // attack before reading batched key activity, even if several arrived
      // before this frame and the musical position has advanced meanwhile.
      const attacks=mode==="rhythm"?rhythmSnapshot.performanceEvents:learningSnapshot.performanceEvents;
      for(let i=activityBindingsRef.current.performanceCount;i<attacks.length;i++){
        const event=attacks[i]!;
        activeBindings.set(event.midiNumber,event.classification==="correct"?event.expectedNoteIds.filter(id=>noteById.get(id)?.midiNumber===event.midiNumber):[]);
      }
      activityBindingsRef.current.performanceCount=attacks.length;
      const activity = keyboardStore?.getSummarySnapshot();
      const activeMidi = new Set([...(activity?.pressedNotes ?? []), ...(activity?.detectedNotes ?? []), ...(activity?.sustainedNotes ?? [])]);
      for (const midi of activeBindings.keys()) if (!activeMidi.has(midi)) activeBindings.delete(midi);
      for (const midi of activeMidi) if (!activeBindings.has(midi)) activeBindings.set(midi, expected?.notes.filter(note=>note.midiNumber===midi).map(note=>note.noteId) ?? []);
      const activeNoteIds = new Set([...activeBindings.values()].flat());
      const width = bounds.width;
      const height = bounds.height;
      const strikeY = Math.max(0, height - 2);
      const aheadBeats = Math.max(4, Math.min(12, anticipationBeats));
      const pixelsPerBeat = height / aheadBeats;
      const visible = timeline.visibleBars(visualBeat - .6, visualBeat + aheadBeats + .2).filter(bar => belongsToCascadeHand(bar.hand, hand));
      context.setTransform(density, 0, 0, density, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = dark ? "#191b26" : "#f5f4fa";
      context.fillRect(0, 0, width, height);
      const drawnBars: CascadeDrawnBar[] = [];

      if (geometry !== null) {
        const clipLeft = Math.max(0, geometry.viewportLeft - bounds.left);
        const clipRight = Math.min(width, geometry.viewportLeft + geometry.viewportWidth - bounds.left);
        const center = (clipLeft + clipRight) / 2;
        const intensity = variant === "perspective" ? perspectiveIntensity : 0;
        const project = (x: number, y: number) => projectCascadePoint(x, y, strikeY, center, intensity);
        context.save();
        context.beginPath();
        context.rect(clipLeft, 0, Math.max(0, clipRight - clipLeft), height);
        context.clip();
        for (const key of geometry.keys) {
          const left = key.left - bounds.left;
          if (left + key.width < clipLeft || left > clipRight) continue;
          const farLeft = project(left, 0), farRight = project(left + key.width, 0);
          context.fillStyle = dark ? "#222532" : "#eae9f2";
          if (key.kind === "black") {
            context.beginPath(); context.moveTo(farLeft.x, 0); context.lineTo(farRight.x, 0);
            context.lineTo(left + key.width, strikeY); context.lineTo(left, strikeY); context.closePath(); context.fill();
          }
          context.strokeStyle = dark ? "#343747" : "#dcdbe8";
          context.lineWidth = .5;
          context.beginPath(); context.moveTo(farLeft.x, 0); context.lineTo(left, strikeY); context.stroke();
        }
        context.font = "12px system-ui, sans-serif";
        for (const measure of timeline.visibleMeasures(visualBeat, visualBeat + aheadBeats)) {
          const y = project(center, strikeY - (measure.beat - visualBeat) * pixelsPerBeat).y;
          if (y < 0 || y > height) continue;
          context.strokeStyle = dark ? "#53566b" : "#c4c1d6";
          context.lineWidth = 1;
          context.beginPath(); context.moveTo(clipLeft, y); context.lineTo(clipRight, y); context.stroke();
          context.fillStyle = dark ? "#cfccdf" : "#625d77";
          context.fillText(`Compás ${measure.number}`, clipLeft + 5, Math.max(13, y - 5));
        }
        const labels: { index: number; x: number; y: number; color: string; ink: string; text: string; expected: boolean }[] = [];
        // Far notes first: attacks closer to the keyboard remain unobscured.
        for (let barIndex = visible.length - 1; barIndex >= 0; barIndex--) {
          const bar = visible[barIndex]!;
          const key = geometry.keys[bar.midiNumber - 21];
          if (!key || key.left + key.width < geometry.viewportLeft || key.left > geometry.viewportLeft + geometry.viewportWidth) continue;
          const centerX = key.center - bounds.left;
          const barWidth = Math.max(5, key.width * (key.kind === "black" ? .85 : .76));
          const vertical = cascadeBarBounds(bar, visualBeat, strikeY, pixelsPerBeat);
          // Historical attacks keep completed notes green. The pending target
          // must reflect the evaluator's current partial chord, which can expire.
          const correct = mode === "learning" && bar.eventId === expected?.id
            ? learningSnapshot.correctNoteIds.includes(bar.noteId)
            : correctNotes.has(bar.noteId);
          const missed = missedNotes.has(bar.noteId);
          const isExpected = expected?.noteIds.includes(bar.noteId) === true && !correct;
          const status = correct ? "correct" : missed ? "missed" : isExpected ? "expected" : "upcoming";
          const active = activeNoteIds.has(bar.noteId) && Boolean(activity?.pressedNotes.includes(bar.midiNumber) || activity?.detectedNotes.includes(bar.midiNumber));
          const sustained = activeNoteIds.has(bar.noteId) && activity?.sustainedNotes.includes(bar.midiNumber) === true;
          const paletteFill = hasNoteFill(colors, active);
          const activityColor = hasActivityColor(colors) && active;
          const musicalColor = resolveNoteColor(colors, bar.note.step);
          const color = paletteFill ? musicalColor : correct ? "#16855c" : missed ? "#c53746" : bar.hand === "left" ? "#187c9d" : "#7355c3";
          const ink = paletteFill ? noteColorInk(color) : "#FFFFFF";
          const top = Math.max(0, vertical.top);
          const bottom = Math.min(height + 4, vertical.attackY);
          if (bottom < 0 || top > height) continue;
          const topLeft = project(centerX - barWidth / 2, top), topRight = project(centerX + barWidth / 2, top);
          const bottomLeft = project(centerX - barWidth / 2, bottom), bottomRight = project(centerX + barWidth / 2, bottom);
          const attack = project(centerX, vertical.attackY);
          context.fillStyle = color;
          context.beginPath(); context.moveTo(topLeft.x, topLeft.y); context.lineTo(topRight.x, topRight.y);
          context.lineTo(bottomRight.x, bottomRight.y); context.lineTo(bottomLeft.x, bottomLeft.y); context.closePath(); context.fill();
          context.lineWidth = colors.enabled && (correct || missed || activityColor) ? 3 : isExpected ? 2 : 1;
          context.strokeStyle = colors.enabled && missed ? "#d51f3c" : colors.enabled && correct ? (dark ? "#89f6c2" : "#075638") : activityColor ? ink : isExpected ? (dark ? "#eee6ff" : "#3b246c") : paletteFill ? ink : (dark ? "#bdb5d8" : "#ffffff");
          context.setLineDash(isExpected ? [4, 3] : []); context.stroke(); context.setLineDash([]);
          // Every attack retains its own edge, including repeated pitches.
          context.strokeStyle = ink; context.lineWidth = activityColor ? 4 : 2;
          context.beginPath(); context.moveTo(bottomLeft.x + 1, bottomLeft.y - 1); context.lineTo(bottomRight.x - 1, bottomRight.y - 1); context.stroke();
          const label = formatWrittenNote(bar.note, naming);
          labels.push({ index: drawnBars.length, x: attack.x, y: Math.min(height - 20, attack.y - 20), color, ink,
            text: `${label} ${handName(bar.hand)}${correct ? "✓" : missed ? "×" : isExpected ? "◎" : ""}${colors.enabled && active ? activity?.detectedNotes.includes(bar.midiNumber) ? "≈" : "●" : ""}${colors.enabled && sustained ? "S" : ""}`, expected: isExpected });
          drawnBars.push({ id: cascadeOccurrenceId(runId, bar), noteId: bar.noteId, eventId: bar.eventId, midiNumber: bar.midiNumber,
            label, noteColor:color, active, sustained, hand: bar.hand, centerX, ...vertical, projectedAttackX: attack.x, projectedAttackY: attack.y,
            projectedTop: topLeft.y, labelBounds: null, status });
        }
        // Horizontal callouts keep narrow black keys and short notes readable.
        // The optional textual list covers unusually dense passages as well.
        const occupied: CascadeLabelRect[] = [];
        const written = new Set<string>();
        context.font = "600 13px system-ui, sans-serif";
        for (const item of labels.sort((a, b) => Number(b.expected) - Number(a.expected) || b.y - a.y)) {
          const identity = `${Math.round(item.x)}:${Math.round(item.y)}:${item.text}`;
          if (written.has(identity)) continue;
          written.add(identity);
          const rect = placeCascadeLabel(item.x, item.y, context.measureText(item.text).width + 8, width, height, occupied);
          if (!rect) continue;
          occupied.push(rect);
          drawnBars[item.index] = { ...drawnBars[item.index]!, labelBounds: rect };
          context.strokeStyle = item.color; context.lineWidth = 1;
          context.beginPath(); context.moveTo(item.x, Math.max(0, Math.min(height, item.y + 18))); context.lineTo(rect.x + rect.width / 2, rect.y + 9); context.stroke();
          context.fillStyle = item.color; context.beginPath(); context.roundRect(rect.x, rect.y, rect.width, rect.height, 3); context.fill();
          context.fillStyle = item.ink; context.textAlign = "center"; context.fillText(item.text, rect.x + rect.width / 2, rect.y + 13);
        }
        context.textAlign = "left";
        context.restore();
        context.strokeStyle = dark ? "#c3b0ff" : "#6541ab"; context.lineWidth = 3;
        context.beginPath(); context.moveTo(clipLeft, strikeY); context.lineTo(clipRight, strikeY); context.stroke();
      }
      const drawMs = performance.now() - startedAt;
      maxDrawMs = Math.max(maxDrawMs, drawMs);
      samples.push(drawMs);
      if (samples.length > 180) samples.shift();
      canvas.cascadeMetrics = { variant, frameCount: ++frameCount, totalBars: timeline.bars.length, visibleBars: drawnBars.length, drawMs, maxDrawMs, recentDrawMs: samples, beat: visualBeat, strikeY, bars: drawnBars };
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
    let drag: { id: number; x: number; y: number; active: boolean } | null = null;
    const pointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, active: false };
      canvas.setPointerCapture(event.pointerId);
    };
    const pointerMove = (event: PointerEvent) => {
      if (drag?.id !== event.pointerId) return;
      const delta = logicalPointerDelta(drag.x - event.clientX);
      if (!drag.active && Math.abs(delta) > 5 && Math.abs(delta) > Math.abs(drag.y - event.clientY)) drag.active = true;
      if (!drag.active) return;
      geometryStore.panBy(delta); drag.x = event.clientX; drag.y = event.clientY;
    };
    const pointerEnd = (event: PointerEvent) => {
      if (drag?.id !== event.pointerId) return;
      drag = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    const wheel = (event: WheelEvent) => {
      const delta = event.deltaX || (event.shiftKey ? event.deltaY : 0);
      if (!delta) return;
      event.preventDefault(); geometryStore.panBy(delta);
    };
    canvas.addEventListener("pointerdown", pointerDown);
    canvas.addEventListener("pointermove", pointerMove);
    canvas.addEventListener("pointerup", pointerEnd);
    canvas.addEventListener("pointercancel", pointerEnd);
    canvas.addEventListener("wheel", wheel, { passive: false });
    document.addEventListener("visibilitychange", onVisibility);
    invalidate();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("pointerdown", pointerDown);
      canvas.removeEventListener("pointermove", pointerMove);
      canvas.removeEventListener("pointerup", pointerEnd);
      canvas.removeEventListener("pointercancel", pointerEnd);
      canvas.removeEventListener("wheel", wheel);
      themeObserver.disconnect();
      unsubscribeGeometry();
      unsubscribeSession();
      unsubscribeLearning();
      unsubscribeRhythm();
      unsubscribeKeys?.();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", measure);
      window.removeEventListener(ORIENTATION_EVENT, measure);
    };
  }, [session, learning, rhythm, mode, geometryStore, keyboardStore, timeline, naming, colors, noteById, hand, variant, anticipationBeats, perspectiveIntensity]);

  return (
    <section className={styles.view} data-testid="cascade-view" data-projection={variant} aria-label="Notas en cascada">
      <details className={styles.guide} onToggle={event => { if (event.currentTarget.open) { if (mode === "rhythm") rhythm.pause(); else learning.setPaused(true); } }}>
        <summary aria-label="Ver nombres y próximas notas de la cascada">Notas</summary>
        <p className={styles.legend}>Práctica pausada para consultar notas · I izquierda · D derecha. Cierra esta lista y pulsa Reanudar cuando quieras continuar.</p>
        <ol className={styles.notes} aria-label="Objetivo y próximas notas de la cascada">
          {nextEvents.map((event, index) => <li key={event.id} data-event-id={event.id} data-current={index === 0}>
            <strong>{index === 0 ? "Ahora" : "Luego"}:</strong>{" "}
            {event.notes.filter(note => belongsToCascadeHand(note.hand, hand)).map(note => {
              const bar = noteById.get(note.noteId);
              return bar ? `${formatWrittenNote(bar.note, naming)} · ${handName(note.hand)}` : "";
            }).join(" + ")}
          </li>)}
        </ol>
      </details>
      <canvas ref={canvasRef} className={styles.canvas} data-testid="cascade-canvas" role="img"
        aria-label={colors.enabled ? "Cascada: el color identifica la nota; ◎ esperada, ✓ correcta, × omisión, ● pulsada, ≈ detectada y S pedal MIDI. La tecla con × y contorno rojo indica un error. Abre Notas para consultar nombres y manos." : "Cascada de notas: la longitud indica su duración escrita. Abre Notas para consultar nombres y manos. Verde y ✓ indican acierto; rojo y × indican omisión. La tecla roja indica una nota equivocada."} />
    </section>
  );
}

export const CascadeView = memo(CascadeViewComponent);
