export const ORIENTATION_STORAGE_KEY = "piano-trainer.rotation.v1";
export const ORIENTATION_EVENT = "piano-orientation-change";

export interface ClientRectangle {
  readonly left: number; readonly top: number; readonly right: number; readonly bottom: number;
  readonly width: number; readonly height: number;
}

/** Inverse of the sole application transform. Canvas perspective stays in its renderer. */
export function inverseHalfTurnRect(rect: ClientRectangle, frame: ClientRectangle): ClientRectangle {
  return {
    left: frame.left + frame.right - rect.right,
    right: frame.left + frame.right - rect.left,
    top: frame.top + frame.bottom - rect.bottom,
    bottom: frame.top + frame.bottom - rect.top,
    width: rect.width, height: rect.height,
  };
}

export function isApplicationRotated(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.pianoRotation === "180";
}

/** CSS pixels in the unrotated application viewport, independent of devicePixelRatio. */
export function logicalClientRect(element: Element): ClientRectangle {
  const rect = element.getBoundingClientRect();
  if (!isApplicationRotated()) return rect;
  const frame = element.closest<HTMLElement>("[data-orientation-frame]");
  return frame ? inverseHalfTurnRect(rect, frame.getBoundingClientRect()) : rect;
}

/** Only for custom pointer calculations. Native input/range/touch hit testing stays native. */
export function logicalPointerDelta(delta: number): number {
  return isApplicationRotated() ? -delta : delta;
}

let rotated = false;
const listeners = new Set<() => void>();
export const getOrientationSnapshot = () => rotated;
export const getOrientationServerSnapshot = () => false;
export function subscribeOrientation(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setApplicationRotation(next: boolean, persist = true): void {
  if (typeof window === "undefined") return;
  const previous = isApplicationRotated();
  const scroller = document.querySelector<HTMLElement>("[data-orientation-scroll]");
  const top = previous ? scroller?.scrollTop ?? 0 : window.scrollY;
  const left = previous ? scroller?.scrollLeft ?? 0 : window.scrollX;
  rotated = next;
  document.documentElement.dataset.pianoRotation = next ? "180" : "0";
  if (persist) {
    try { localStorage.setItem(ORIENTATION_STORAGE_KEY, next ? "180" : "0"); } catch { /* A session-only preference remains usable. */ }
  }
  if (previous !== next) {
    if (next) {
      window.scrollTo({ left: 0, top: 0, behavior: "instant" });
      if (scroller) { scroller.scrollTop = top; scroller.scrollLeft = left; }
    } else {
      if (scroller) { scroller.scrollTop = 0; scroller.scrollLeft = 0; }
      window.scrollTo({ left, top, behavior: "instant" });
    }
  }
  listeners.forEach(listener => listener());
  window.dispatchEvent(new Event(ORIENTATION_EVENT));
}

export function initializeApplicationRotation(): () => void {
  try { setApplicationRotation(localStorage.getItem(ORIENTATION_STORAGE_KEY) === "180", false); } catch { setApplicationRotation(false, false); }
  const onStorage = (event: StorageEvent) => {
    if (event.key === ORIENTATION_STORAGE_KEY) setApplicationRotation(event.newValue === "180", false);
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
