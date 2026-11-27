"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { getOrientationSnapshot, getOrientationServerSnapshot, initializeApplicationRotation, setApplicationRotation, subscribeOrientation } from "@/core/orientation/orientation";

const PortalHostContext = createContext<HTMLElement | null>(null);

/** This wrapper never changes the identity of its page/session children. */
export function AppOrientationShell({ children }: { readonly children: ReactNode }) {
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  useEffect(initializeApplicationRotation, []);
  return <PortalHostContext.Provider value={portalHost}><div className="piano-orientation-frame" data-orientation-frame="true">
    <div className="piano-orientation-content" data-orientation-scroll="true">{children}</div>
    <div id="piano-app-portals" data-orientation-portals="true" ref={setPortalHost} />
    <div className="piano-orientation-fallback"><OrientationToggle fallback /></div>
  </div></PortalHostContext.Provider>;
}

export function OrientationToggle({ fallback = false }: { readonly fallback?: boolean }) {
  const rotated = useSyncExternalStore(subscribeOrientation, getOrientationSnapshot, getOrientationServerSnapshot);
  return <button type="button" className="piano-orientation-toggle" data-orientation-inline={fallback ? undefined : "true"}
    aria-label={rotated ? "Volver a posición normal" : "Girar 180°"} aria-pressed={rotated} title="Gira la aplicación; los permisos y la interfaz del navegador conservan su orientación."
    onClick={() => setApplicationRotation(!rotated)}>
    <span aria-hidden="true">↻</span><span className="piano-orientation-label" aria-hidden="true">{rotated ? "Volver a posición normal" : "Girar 180°"}</span><span className="piano-orientation-short" aria-hidden="true">{rotated ? "Restaurar" : "180°"}</span>
  </button>;
}

/** App-owned overlays belong to this host, so the shell rotates them exactly once. */
export function AppPortal({ children }: { readonly children: ReactNode }) {
  const host = useContext(PortalHostContext);
  return host ? createPortal(children, host) : null;
}
