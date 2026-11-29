"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  AlertIcon,
  CheckIcon,
  ClockIcon,
  InfoIcon,
  NoteIcon,
  PedalIcon,
  PianoLogo,
  RefreshIcon,
  UsbIcon,
} from "@/components/icons";
import { ThemeToggle } from "@/components/theme-toggle";
import { IndexedDbSettingsRepository } from "@/core/storage/settings-repository";
import {
  MidiController,
  type MidiSnapshot,
  type MidiUiStatus,
} from "@/features/midi/application/midi-controller";
import { WebMidiGateway } from "@/features/midi/infrastructure";
import type { ScoreSession } from "@/features/score/application/score-session";
import { ScorePracticeWorkspace } from "@/features/score/ui/score-practice-workspace";

interface MidiWorkspaceProps {
  readonly controller?: MidiController;
  readonly scoreSession?: ScoreSession;
}

interface StatusCopy {
  readonly title: string;
  readonly description: string;
  readonly tone: "neutral" | "positive" | "warning" | "danger";
}

const STATUS_COPY: Readonly<Record<MidiUiStatus, StatusCopy>> = {
  checking: {
    title: "Comprobando este navegador",
    description: "Estamos revisando la compatibilidad y tu última configuración.",
    tone: "neutral",
  },
  unsupported: {
    title: "Web MIDI no está disponible",
    description: "Puedes usar la biblioteca y escuchar ejemplos. La conexión USB MIDI depende del navegador y del dispositivo; cambiar de navegador en iPad no garantiza compatibilidad.",
    tone: "danger",
  },
  "insecure-context": {
    title: "Se necesita una conexión segura",
    description: "Abre la aplicación desde localhost o mediante HTTPS para usar MIDI.",
    tone: "danger",
  },
  "permission-required": {
    title: "Conecta tu piano",
    description: "Concede acceso una vez para detectar las entradas MIDI de este equipo.",
    tone: "neutral",
  },
  "requesting-permission": {
    title: "Esperando permiso MIDI",
    description: "Confirma la solicitud del navegador para continuar.",
    tone: "neutral",
  },
  "permission-denied": {
    title: "Acceso MIDI bloqueado",
    description: "Activa MIDI en los permisos de este sitio y vuelve a intentarlo.",
    tone: "danger",
  },
  "no-inputs": {
    title: "Esperando un teclado",
    description: "Conecta el piano por USB. Puede aparecer con un nombre genérico como Digital Piano.",
    tone: "warning",
  },
  ready: {
    title: "Elige una entrada MIDI",
    description: "Selecciona la entrada que quieres escuchar.",
    tone: "neutral",
  },
  opening: {
    title: "Abriendo entrada MIDI…",
    description: "Esperando a que el navegador confirme la apertura real del puerto.",
    tone: "neutral",
  },
  connected: {
    title: "Piano conectado",
    description: "La entrada está abierta y escuchando en tiempo real.",
    tone: "positive",
  },
  disconnected: {
    title: "Piano desconectado",
    description: "Conservamos tu selección y reconectaremos en cuanto vuelva a aparecer.",
    tone: "warning",
  },
  error: {
    title: "No pudimos completar la conexión MIDI",
    description: "Revisa la conexión o cierra otras aplicaciones que estén usando el piano.",
    tone: "danger",
  },
};

function formatLatency(value: number | null): string {
  if (value === null) {
    return "—";
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`;
}

function displayDeviceName(name: string): string {
  return name.trim() || "Entrada MIDI sin nombre";
}

function isListeningSnapshot(snapshot: MidiSnapshot): boolean {
  return (
    snapshot.status === "connected" &&
    snapshot.activeInput?.state === "connected" &&
    snapshot.activeInput.connection === "open" &&
    snapshot.listenerActive
  );
}

function connectionStatusCopy(snapshot: MidiSnapshot): StatusCopy {
  if (snapshot.status === "connected" && !isListeningSnapshot(snapshot)) {
    const port = snapshot.activeInput?.connection ?? snapshot.selectedInput?.connection;
    return port === "closed"
      ? {
          title: "Entrada MIDI cerrada",
          description: "El dispositivo existe, pero su puerto todavía no está abierto.",
          tone: "warning",
        }
      : {
          title: "La entrada aún no está escuchando",
          description: "Falta confirmar el puerto abierto y el listener MIDI activo.",
          tone: "warning",
        };
  }

  if (snapshot.status === "ready") {
    const connectedInputs = snapshot.inputs.filter((input) => input.state === "connected");
    if (connectedInputs.length === 1) {
      const input = connectedInputs[0];
      return {
        title: `${displayDeviceName(input?.name ?? "")} encontrado`,
        description: "Está físicamente conectado, con el puerto cerrado hasta que lo selecciones.",
        tone: "neutral",
      };
    }
  }

  return STATUS_COPY[snapshot.status];
}

function StatusIcon({ tone }: Pick<StatusCopy, "tone">) {
  if (tone === "positive") {
    return <CheckIcon />;
  }
  if (tone === "danger" || tone === "warning") {
    return <AlertIcon />;
  }
  return <UsbIcon />;
}

function ConnectionActions({
  snapshot,
  controller,
}: {
  readonly snapshot: MidiSnapshot;
  readonly controller: MidiController;
}) {
  const requiresPermission =
    snapshot.status === "permission-required" ||
    snapshot.status === "permission-denied" ||
    (snapshot.status === "error" && snapshot.inputs.length === 0);
  const retryInput =
    snapshot.status === "error" && snapshot.selectedInput?.state === "connected"
      ? snapshot.selectedInput
      : null;

  if (
    snapshot.status === "checking" ||
    snapshot.status === "requesting-permission" ||
    snapshot.status === "opening"
  ) {
    return (
      <button className="primary-button" type="button" disabled aria-busy="true">
        <span className="button-spinner" aria-hidden="true" />
        {snapshot.status === "checking"
          ? "Comprobando"
          : snapshot.status === "opening"
            ? "Abriendo entrada"
            : "Esperando permiso"}
      </button>
    );
  }

  if (snapshot.status === "unsupported" || snapshot.status === "insecure-context") {
    return null;
  }

  if (requiresPermission) {
    return (
      <button className="primary-button" type="button" onClick={() => void controller.connect()}>
        <UsbIcon />
        {snapshot.status === "permission-denied" ? "Volver a intentar" : "Permitir acceso MIDI"}
      </button>
    );
  }

  if (retryInput !== null) {
    return (
      <button
        className="primary-button"
        type="button"
        onClick={() => void controller.selectInput(retryInput.id)}
      >
        <RefreshIcon />
        Reintentar apertura
      </button>
    );
  }

  return (
    <button className="secondary-button" type="button" onClick={() => void controller.refresh()}>
      <RefreshIcon />
      Buscar dispositivos
    </button>
  );
}

function ConnectionPanel({
  snapshot,
  controller,
}: {
  readonly snapshot: MidiSnapshot;
  readonly controller: MidiController;
}) {
  const status = connectionStatusCopy(snapshot);
  const selectedId = snapshot.selectedInput?.id ?? snapshot.activeInput?.id ?? "";
  const nuxDetected = snapshot.inputs.some((input) => input.isNuxNpk10);
  const selectedDescriptor = snapshot.activeInput ?? snapshot.selectedInput;
  const currentSelectedDescriptor =
    selectedDescriptor === null
      ? null
      : (snapshot.inputs.find((input) => input.id === selectedDescriptor.id) ?? null);
  const diagnosticInput =
    (isListeningSnapshot(snapshot) ? snapshot.activeInput : null) ??
    currentSelectedDescriptor ??
    selectedDescriptor ??
    (snapshot.inputs.length === 1 ? (snapshot.inputs[0] ?? null) : null);

  return (
    <section className="panel connection-panel" aria-labelledby="connection-title">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Entrada USB MIDI</p>
          <h2 id="connection-title">Conexión</h2>
        </div>
        <span className="panel-icon" aria-hidden="true">
          <UsbIcon />
        </span>
      </div>

      <div
        className={`connection-status status-${status.tone}`}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="status-icon" aria-hidden="true">
          <StatusIcon tone={status.tone} />
        </span>
        <span>
          <strong>{status.title}</strong>
          <span>{status.description}</span>
        </span>
      </div>

      {snapshot.error !== null ? (
        <div className="inline-alert" role="alert">
          <AlertIcon />
          <div>
            <strong>{snapshot.error.message}</strong>
            <span>Código: {snapshot.error.code}</span>
            <details className="technical-error">
              <summary>Detalle técnico</summary>
              <code>{snapshot.error.detail}</code>
            </details>
          </div>
        </div>
      ) : null}

      {snapshot.storageWarning !== null ? (
        <div className="inline-alert inline-alert-warning" role="status">
          <InfoIcon />
          <span>{snapshot.storageWarning}</span>
        </div>
      ) : null}

      {snapshot.status === "disconnected" && snapshot.preferredInput !== null ? (
        <p className="remembered-device">
          <InfoIcon /> Esperando {displayDeviceName(snapshot.preferredInput.name)}
        </p>
      ) : null}

      {snapshot.inputs.length > 0 ? (
        <div className="device-field">
          <label htmlFor="midi-input">Entrada MIDI</label>
          <div className="select-wrap">
            <select
              id="midi-input"
              value={selectedId}
              onChange={(event) => void controller.selectInput(event.currentTarget.value)}
            >
              <option value="" disabled>
                Selecciona un dispositivo
              </option>
              {snapshot.inputs.map((input) => (
                <option key={input.id} value={input.id} disabled={input.state === "disconnected"}>
                  {displayDeviceName(input.name)}
                  {input.isNuxNpk10 ? " · NUX NPK-10" : ""}
                  {input.state === "disconnected" ? " · desconectado" : ""}
                </option>
              ))}
            </select>
          </div>
          <span className="field-hint">
            {nuxDetected ? (
              <>
                <CheckIcon /> NUX NPK-10 identificado
              </>
            ) : (
              "Digital Piano también es una entrada válida; no hace falta que el nombre incluya NUX."
            )}
          </span>
        </div>
      ) : null}

      {snapshot.activeInput !== null && isListeningSnapshot(snapshot) ? (
        <div className="active-device">
          <span className="device-dot" aria-hidden="true" />
          <div>
            <strong>{displayDeviceName(snapshot.activeInput.name)}</strong>
            <span>
              {snapshot.activeInput.manufacturer || "Fabricante no informado"} · ID {snapshot.activeInput.id.slice(0, 12)}
            </span>
          </div>
          {snapshot.activeInput.isNuxNpk10 ? <span className="nux-badge">NUX</span> : null}
        </div>
      ) : null}

      <dl className="connection-diagnostics" aria-label="Diagnóstico técnico MIDI">
        <div>
          <dt>Dispositivo</dt>
          <dd data-testid="midi-device">
            {diagnosticInput === null ? "—" : displayDeviceName(diagnosticInput.name)}
          </dd>
        </div>
        <div>
          <dt>Fabricante</dt>
          <dd data-testid="midi-manufacturer">
            {diagnosticInput?.manufacturer.trim() || "—"}
          </dd>
        </div>
        <div>
          <dt>Estado físico</dt>
          <dd data-testid="midi-physical-state">
            <code>{diagnosticInput?.state ?? "—"}</code>
          </dd>
        </div>
        <div>
          <dt>Puerto</dt>
          <dd data-testid="midi-port-connection">
            <code>{diagnosticInput?.connection ?? "—"}</code>
          </dd>
        </div>
        <div>
          <dt>Listener</dt>
          <dd data-testid="midi-listener-state">
            {snapshot.listenerActive ? "activo" : "inactivo"}
          </dd>
        </div>
        <div>
          <dt>Eventos</dt>
          <dd data-testid="midi-event-count">
            {snapshot.eventCount.toLocaleString("es-CO")}
          </dd>
        </div>
      </dl>

      <div className="panel-actions">
        <ConnectionActions snapshot={snapshot} controller={controller} />
        {snapshot.preferredInput !== null ? (
          <button className="text-button" type="button" onClick={() => void controller.forgetInput()}>
            Desconectar y olvidar
          </button>
        ) : null}
      </div>
    </section>
  );
}

function NoteMonitor({
  snapshot,
  listening,
}: {
  readonly snapshot: MidiSnapshot;
  readonly listening: boolean;
}) {
  const note = snapshot.lastNote;

  return (
    <section className="panel note-monitor" aria-labelledby="monitor-title">
      <div className="monitor-heading">
        <div>
          <p className="eyebrow">Prueba en vivo</p>
          <h2 id="monitor-title">
            {listening ? "Toca cualquier tecla" : "Monitor de notas"}
          </h2>
        </div>
        <span className={`live-indicator ${listening ? "is-live" : ""}`}>
          <span aria-hidden="true" />
          {listening ? "Escuchando" : "En espera"}
        </span>
      </div>

      {snapshot.readingIsHistorical ? (
        <p className="historical-note">
          <InfoIcon /> Última lectura conservada; el dispositivo ya no está conectado.
        </p>
      ) : null}

      <div className={`note-stage ${note !== null ? "has-note" : ""}`}>
        <div className="note-orbit" aria-hidden="true">
          <NoteIcon />
        </div>
        <div className="note-value" data-testid="note-name">
          {note?.noteName ?? "—"}
        </div>
        <p>{note === null ? "Tu última nota aparecerá aquí" : `Canal MIDI ${note.channel}`}</p>
      </div>

      <dl className="diagnostic-grid">
        <div>
          <dt>Número MIDI</dt>
          <dd data-testid="midi-number">{note?.noteNumber ?? "—"}</dd>
        </div>
        <div>
          <dt>Velocity</dt>
          <dd data-testid="midi-velocity">{note?.velocity ?? "—"}</dd>
        </div>
        <div>
          <dt>Canal</dt>
          <dd>{note?.channel ?? "—"}</dd>
        </div>
        <div>
          <dt>Notas pulsadas</dt>
          <dd>{snapshot.pressedNotes.length}</dd>
        </div>
      </dl>

      {snapshot.pressedNotes.length > 0 ? (
        <div className="active-note-list" aria-label="Notas pulsadas actualmente">
          {snapshot.pressedNotes.map((activeNote) => (
            <span key={`${activeNote.channel}-${activeNote.noteNumber}`}>
              {activeNote.noteName}
              <small>CH {activeNote.channel}</small>
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function MetricsPanel({ snapshot }: { readonly snapshot: MidiSnapshot }) {
  return (
    <section className="metric-row" aria-label="Diagnóstico MIDI">
      <article className="metric-card">
        <span className="metric-icon metric-icon-purple" aria-hidden="true">
          <PedalIcon />
        </span>
        <div>
          <p>Pedal sustain</p>
          <strong data-testid="sustain-state">
            {snapshot.pedal.engaged ? "Presionado" : "Liberado"}
          </strong>
          <span>
            Valor {snapshot.pedal.value}
            {snapshot.pedal.channel === null ? "" : ` · CH ${snapshot.pedal.channel}`}
          </span>
        </div>
        <span className={`binary-state ${snapshot.pedal.engaged ? "is-on" : ""}`} aria-hidden="true">
          {snapshot.pedal.engaged ? "ON" : "OFF"}
        </span>
      </article>

      <article className="metric-card">
        <span className="metric-icon metric-icon-blue" aria-hidden="true">
          <ClockIcon />
        </span>
        <div>
          <p>Entrega a la app</p>
          <strong>{formatLatency(snapshot.metrics.deliveryMs)}</strong>
          <span>Media {formatLatency(snapshot.metrics.averageDeliveryMs)}</span>
        </div>
      </article>

      <article className="metric-card">
        <span className="metric-icon metric-icon-green" aria-hidden="true">
          <NoteIcon />
        </span>
        <div>
          <p>Eventos recibidos</p>
          <strong>{snapshot.eventCount.toLocaleString("es-CO")}</strong>
          <span>{snapshot.soundingNotes.length} sonando ahora</span>
        </div>
      </article>
    </section>
  );
}

function AccessibleMidiUpdate({ snapshot }: { readonly snapshot: MidiSnapshot }) {
  const event = snapshot.lastEvent;
  return (
    <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {event === null
        ? "Sin eventos MIDI recibidos."
        : `${event.label}. ${event.detail}.${event.channel === null ? "" : ` Canal ${event.channel}.`}`}
    </p>
  );
}

function EventLog({ snapshot }: { readonly snapshot: MidiSnapshot }) {
  return (
    <section className="panel event-panel" aria-labelledby="event-title">
      <div className="panel-heading event-heading">
        <div>
          <p className="eyebrow">Flujo normalizado</p>
          <h2 id="event-title">Actividad MIDI</h2>
        </div>
        <span>{snapshot.recentEvents.length} recientes</span>
      </div>

      {snapshot.recentEvents.length === 0 ? (
        <div className="empty-events">
          <span aria-hidden="true">
            <NoteIcon />
          </span>
          <strong>Aún no hay eventos</strong>
          <p>Las notas, controles y pedal aparecerán aquí en cuanto toques.</p>
        </div>
      ) : (
        <div className="event-table-wrap">
          <table className="event-table">
            <caption className="sr-only">Últimos eventos recibidos desde la entrada MIDI activa</caption>
            <thead>
              <tr>
                <th scope="col">Evento</th>
                <th scope="col">Detalle</th>
                <th scope="col">Canal</th>
                <th scope="col">Bytes</th>
                <th scope="col">Entrega</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.recentEvents.map((event) => (
                <tr key={event.id}>
                  <td data-label="Evento">
                    <strong>{event.label}</strong>
                    <span>{event.kind}</span>
                  </td>
                  <td data-label="Detalle">{event.detail}</td>
                  <td data-label="Canal">{event.channel ?? "—"}</td>
                  <td data-label="Bytes">
                    <code>{event.rawHex}</code>
                  </td>
                  <td data-label="Entrega">{formatLatency(event.latencyMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function MidiWorkspace({
  controller: injectedController,
  scoreSession,
}: MidiWorkspaceProps) {
  const [ownedController] = useState(
    () => new MidiController(new WebMidiGateway(), new IndexedDbSettingsRepository()),
  );
  const controller = injectedController ?? ownedController;
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getServerSnapshot,
  );
  const listening = isListeningSnapshot(snapshot);
  const [area, setArea] = useState<"learn" | "library" | "progress" | "create" | "settings" | "practice">("learn");

  useEffect(() => {
    void controller.initialize();
    return () => {
      void controller.stop();
    };
  }, [controller]);

  return (
    <div className={`app-shell ${area === "practice" ? "is-practicing" : ""}`}>
      <header className="site-header">
        <a className="brand" href="#main-content" aria-label="Piano Trainer, ir al contenido">
          <span className="brand-mark" aria-hidden="true">
            <PianoLogo />
          </span>
          <span>
            <strong>Piano Trainer</strong>
            <small>Estudio personal</small>
          </span>
        </a>
        <nav className="main-nav" aria-label="Navegación principal">{([["learn", "Aprender"], ["library", "Biblioteca"], ["progress", "Progreso"], ["create", "Crear partitura"], ["settings", "Ajustes"]] as const).map(([id, label]) => <button key={id} aria-current={area === id ? "page" : undefined} onClick={() => setArea(id)}>{label}</button>)}</nav>
        <div className="header-actions">
          <button onClick={() => setArea("settings")} className={`phase-pill ${listening ? "is-live" : ""}`}>
            <span aria-hidden="true" /> {listening ? "Piano conectado" : "Conectar piano"}
          </button>
          <ThemeToggle />
        </div>
      </header>

      <main id="main-content" className="workspace">
        <ScorePracticeWorkspace midiController={controller} area={area} onAreaChange={setArea}
          {...(scoreSession === undefined ? {} : { session: scoreSession })}
          settingsPanel={<>        <details className="midi-diagnostics" open>
          <summary>
            <span>
              Diagnóstico MIDI
              <small>Conexión y actividad de tu piano</small>
            </span>
            <span className={`diagnostic-status ${listening ? "is-live" : ""}`}>
              {listening ? "MIDI activo" : "Revisar conexión"}
            </span>
          </summary>
          <div className="midi-diagnostics-content">
            <div className="primary-grid">
              <ConnectionPanel snapshot={snapshot} controller={controller} />
              <NoteMonitor snapshot={snapshot} listening={listening} />
            </div>

            <MetricsPanel snapshot={snapshot} />
            <EventLog snapshot={snapshot} />

            <aside className="latency-note">
              <InfoIcon />
              <p>
                <strong>Sobre la latencia.</strong> “Entrega a la app” estima el tiempo desde que el
                navegador marca el evento hasta que JavaScript lo procesa; no incluye todo el recorrido
                físico de tecla, USB y pantalla.
              </p>
            </aside>
          </div>
        </details></>} />
        <AccessibleMidiUpdate snapshot={snapshot} />
      </main>

      <footer className="site-footer">
        <span>
          <span className="privacy-dot" aria-hidden="true" /> Preferencias locales cuando el navegador lo permite
        </span>
        <span>Sin cuenta · Sin nube · Sin SysEx</span>
      </footer>
    </div>
  );
}
