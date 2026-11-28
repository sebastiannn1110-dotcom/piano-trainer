"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { MidiController } from "@/features/midi/application/midi-controller";
import type { VirtualKeyboardStore } from "@/features/keyboard/application/virtual-keyboard-store";
import { VirtualKeyboard } from "@/features/keyboard/ui/virtual-keyboard";
import { KeyboardHeightDivider } from "@/features/keyboard/ui/keyboard-height-divider";
import { KeyboardGeometryStore } from "../application/keyboard-geometry-store";
import { belongsToCascadeHand, cascadeHandRange, cascadePanelHands, type CascadeVariant, type CascadeHandsLayout } from "../domain/cascade-hand-layout";
import { CascadeView, type CascadeViewProps } from "./cascade-view";
import styles from "./cascade-practice-stage.module.css";

export interface CascadePracticeStageProps extends Omit<CascadeViewProps, "geometryStore" | "hand" | "variant"> {
  readonly controller: MidiController;
  readonly keyboardStore: VirtualKeyboardStore;
  readonly variant?: CascadeVariant;
  readonly handsLayout?: CascadeHandsLayout;
  readonly keyboardRange?: "song" | "full";
  readonly keyboardScale?: number;
  readonly keyboardHeight?: number;
  readonly onKeyboardHeightChange?: (height: number) => void;
  readonly expectedNoteLabels?: Readonly<Record<number, string>> | undefined;
}

/** Multiple representations; there is still exactly one musical session and keyboard store. */
export function CascadePracticeStage({ session, learning, rhythm, mode, controller, keyboardStore,
  variant = "classic", handsLayout = "auto", keyboardRange = "song", keyboardScale = 1,
  keyboardHeight = 140, onKeyboardHeightChange, expectedNoteLabels, anticipationBeats = 8,
  perspectiveIntensity = .35 }: CascadePracticeStageProps) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getServerSnapshot);
  const element = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!element.current) return;
    const observer = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize(previous => previous.width === rect.width && previous.height === rect.height ? previous : { width: rect.width, height: rect.height });
    });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  const geometries = useMemo(() => ({ left: new KeyboardGeometryStore(), right: new KeyboardGeometryStore(), both: new KeyboardGeometryStore() }), []);
  const panels = useMemo(() => cascadePanelHands(state.visibleTimeline, variant, state.preferences.handFocus).map(hand => ({
    hand, range: cascadeHandRange(state.visibleTimeline, hand),
    scope: [...new Set(state.visibleTimeline.flatMap(event => event.notes.filter(note => belongsToCascadeHand(note.hand, hand)).map(note => note.midiNumber)))],
  })), [state.visibleTimeline, variant, state.preferences.handFocus]);
  const unknownHands = useMemo(() => variant === "hands" && state.visibleTimeline.some(event => event.notes.some(note => note.hand === "unknown")), [variant, state.visibleTimeline]);
  const wantsRows = handsLayout === "rows" || (handsLayout === "auto" && size.height > size.width && size.width <= 1100);
  const effectiveLayout = panels.length > 1 && wantsRows && size.height >= 520 ? "rows" : "columns";
  const panelHeight = effectiveLayout === "rows" ? (size.height - 10) / 2 : size.height;
  const maxKeyboardHeight = panelHeight ? Math.max(80, Math.min(220, panelHeight - 150)) : 220;
  const visibleKeyboardHeight = Math.max(80, Math.min(maxKeyboardHeight, keyboardHeight));
  return <section ref={element} className={styles.stage} data-testid="cascade-practice-stage" data-variant={variant}
    data-layout={effectiveLayout} data-requested-layout={handsLayout} data-panels={panels.length} aria-label={variant === "hands" ? "Cascada de manos separadas" : variant === "perspective" ? "Cascada en perspectiva" : "Cascada clásica"}>
    {unknownHands ? <p className={styles.assignmentNotice}>Hay notas sin mano asignada: se muestran en ambos paneles. Puedes corregirlas en la revisión.</p> : null}
    {panels.map(({ hand, range, scope }) => <section key={hand} className={styles.panel} data-cascade-hand={hand} aria-label={hand === "left" ? "Izquierda" : hand === "right" ? "Derecha" : "Ambas manos"}>
      {variant === "hands" ? <h3 className={styles.handLabel}><span aria-hidden="true">{hand === "left" ? "I" : "D"}</span> {hand === "left" ? "Izquierda" : "Derecha"}</h3> : null}
      <div className={styles.music}>
        <CascadeView session={session} learning={learning} rhythm={rhythm} mode={mode} geometryStore={geometries[hand]} keyboardStore={keyboardStore}
          variant={variant === "perspective" ? "perspective" : "classic"} hand={hand} anticipationBeats={anticipationBeats} perspectiveIntensity={perspectiveIntensity} />
      </div>
      <div className={styles.keyboard}>
        {onKeyboardHeightChange ? <KeyboardHeightDivider value={visibleKeyboardHeight} max={maxKeyboardHeight} onChange={onKeyboardHeightChange} /> : null}
        <VirtualKeyboard controller={controller} store={keyboardStore} geometryStore={geometries[hand]} songRange={range}
          noteScope={hand === "both" ? undefined : scope} expectedDisplayNotes={hand === "both" ? undefined : state.expectedEvent?.notes.filter(note => belongsToCascadeHand(note.hand, hand)).map(note => note.midiNumber) ?? []}
          expectedNoteLabels={expectedNoteLabels} rangeMode={keyboardRange} scale={keyboardScale} keyHeight={visibleKeyboardHeight}
          label={hand === "left" ? "Teclado de la mano izquierda" : hand === "right" ? "Teclado de la mano derecha" : "Teclado virtual"} attachedCascade compact />
      </div>
    </section>)}
  </section>;
}
