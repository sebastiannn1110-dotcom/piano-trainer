"use client";

import { logicalPointerDelta } from "@/core/orientation/orientation";
import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import styles from "./keyboard-height-divider.module.css";

export interface KeyboardHeightDividerProps {
  readonly value: number;
  readonly onChange: (height: number) => void;
  readonly min?: number;
  readonly max?: number;
}

export function KeyboardHeightDivider({ value, onChange, min = 80, max = 220 }: KeyboardHeightDividerProps) {
  const drag = useRef<{ pointer: number; y: number; value: number } | null>(null);
  const change = (next: number) => onChange(Math.max(min, Math.min(max, Math.round(next))));
  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    drag.current = { pointer: event.pointerId, y: event.clientY, value };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function end(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    const values: Record<string, number> = { ArrowUp: value + 10, ArrowDown: value - 10, Home: min, End: max };
    const next = values[event.key];
    if (next === undefined) return;
    event.preventDefault(); change(next);
  }
  return <div className={styles.divider} role="separator" aria-label="Altura del teclado" aria-orientation="horizontal"
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(value)} aria-valuetext={`${Math.round(value)} píxeles de teclado`}
    tabIndex={0} onKeyDown={keyDown} onPointerDown={pointerDown} onPointerMove={event => {
      if (drag.current?.pointer === event.pointerId) change(drag.current.value + logicalPointerDelta(drag.current.y - event.clientY));
    }} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={() => { drag.current = null; }}>
    <span aria-hidden="true" />
  </div>;
}
