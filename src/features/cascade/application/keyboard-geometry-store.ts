import { logicalClientRect, ORIENTATION_EVENT } from "@/core/orientation/orientation";
import { NPK10_PIANO_KEYS, type PianoKeyKind } from "@/features/keyboard/domain/piano-layout";

/** Logical application viewport coordinates, shared with the actual keyboard bed. */
export interface KeyboardKeyGeometry {
  readonly midiNumber: number;
  readonly kind: PianoKeyKind;
  readonly left: number;
  readonly width: number;
  readonly center: number;
}

export interface KeyboardGeometry {
  readonly viewportLeft: number;
  readonly viewportWidth: number;
  readonly keysTop: number;
  readonly bedLeft: number;
  readonly bedWidth: number;
  readonly scrollLeft: number;
  readonly keys: readonly KeyboardKeyGeometry[];
}

export type KeyboardLayoutMeasurement = Omit<KeyboardGeometry, "keys">;

export function projectKeyboardGeometry(measurement: KeyboardLayoutMeasurement): KeyboardGeometry {
  return Object.freeze({
    ...measurement,
    keys: Object.freeze(NPK10_PIANO_KEYS.map(key => {
      const left = measurement.bedLeft + key.leftPercent * measurement.bedWidth / 100;
      const width = key.widthPercent * measurement.bedWidth / 100;
      return Object.freeze({ midiNumber: key.midiNote, kind: key.kind, left, width, center: left + width / 2 });
    })),
  });
}

export class KeyboardGeometryStore {
  private snapshot: KeyboardGeometry | null = null;
  private readonly listeners = new Set<() => void>();
  private panHandler: ((delta: number) => void) | null = null;

  bindPanHandler(handler: (delta: number) => void): () => void {
    this.panHandler = handler;
    return () => { if (this.panHandler === handler) this.panHandler = null; };
  }

  panBy(delta: number): void { this.panHandler?.(delta); }
  readonly getSnapshot = () => this.snapshot;
  readonly getServerSnapshot = () => null;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  update(measurement: KeyboardLayoutMeasurement): void {
    const old = this.snapshot;
    if (old !== null && Object.keys(measurement).every(key =>
      old[key as keyof KeyboardLayoutMeasurement] === measurement[key as keyof KeyboardLayoutMeasurement])) return;
    this.snapshot = projectKeyboardGeometry(measurement);
    this.listeners.forEach(listener => listener());
  }
}

/** Two layout reads on resize/scroll, never 88 reads or any work on MIDI input. */
export function observeKeyboardGeometry(
  store: KeyboardGeometryStore,
  scroll: HTMLDivElement,
  bed: HTMLDivElement,
): () => void {
  let frame: number | null = null;
  const measure = () => {
    frame = null;
    const viewport = logicalClientRect(scroll);
    const bounds = logicalClientRect(bed);
    store.update({
      viewportLeft: viewport.left + scroll.clientLeft,
      viewportWidth: scroll.clientWidth,
      keysTop: bounds.top + bed.clientTop,
      bedLeft: bounds.left + bed.clientLeft,
      bedWidth: bed.clientWidth,
      scrollLeft: scroll.scrollLeft,
    });
  };
  const schedule = () => { if (frame === null) frame = requestAnimationFrame(measure); };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
  observer?.observe(scroll);
  observer?.observe(bed);
  const unbindPan = store.bindPanHandler(delta => { scroll.scrollLeft += delta; schedule(); });
  scroll.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule, { passive: true });
  window.addEventListener(ORIENTATION_EVENT, schedule);
  // Also realign after parent layout or document movement, without scrolling it.
  window.addEventListener("scroll", schedule, { passive: true, capture: true });
  schedule();
  return () => {
    observer?.disconnect();
    unbindPan();
    scroll.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    window.removeEventListener(ORIENTATION_EVENT, schedule);
    window.removeEventListener("scroll", schedule, true);
    if (frame !== null) cancelAnimationFrame(frame);
  };
}
