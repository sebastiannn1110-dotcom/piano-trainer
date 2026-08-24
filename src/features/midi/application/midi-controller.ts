import { AppError, toAppError } from "@/core/errors/app-error";
import { logger } from "@/core/logging/logger";
import type {
  MidiInputPreference,
  SettingsRepository,
} from "@/core/storage/settings-repository";
import {
  createInitialMidiPerformanceState,
  describeMidiNote,
  parseMidiMessage,
  reduceMidiPerformanceState,
  type MidiEvent,
  type MidiNoteOnEvent,
  type MidiPerformanceState,
} from "@/features/midi/domain";
import {
  getMidiDeviceIdentityKey,
  hasSameMidiDeviceIdentity,
} from "@/features/midi/infrastructure/midi-device-identification";
import type {
  MidiAccessHandle,
  MidiCapabilityDescriptor,
  MidiGateway,
  MidiInputDescriptor,
  MidiInputHandle,
  MidiPacket,
  MidiPermissionDescriptor,
  Unsubscribe,
} from "@/features/midi/infrastructure/midi-gateway";

export type MidiUiStatus =
  | "checking"
  | "unsupported"
  | "insecure-context"
  | "permission-required"
  | "requesting-permission"
  | "permission-denied"
  | "no-inputs"
  | "ready"
  | "opening"
  | "connected"
  | "disconnected"
  | "error";

export interface MidiNoteReading {
  readonly noteNumber: number;
  readonly noteName: string;
  readonly octave: number;
  readonly velocity: number;
  /** One-based channel for display. */
  readonly channel: number;
  readonly timestamp: number | null;
}

export interface MidiPedalReading {
  readonly engaged: boolean;
  readonly value: number;
  /** One-based channel for display. */
  readonly channel: number | null;
}

export interface MidiActiveNote {
  readonly noteNumber: number;
  readonly noteName: string;
  /** One-based channel for display. */
  readonly channel: number;
}

export interface MidiDiagnosticEvent {
  readonly id: number;
  readonly kind: string;
  readonly label: string;
  readonly detail: string;
  readonly channel: number | null;
  readonly rawHex: string;
  readonly timestamp: number | null;
  readonly latencyMs: number | null;
}

export interface MidiLatencyMetrics {
  /** Browser/OS timestamp to JavaScript callback. It is not total physical latency. */
  readonly deliveryMs: number | null;
  readonly averageDeliveryMs: number | null;
  readonly peakDeliveryMs: number | null;
  /** Source timestamp to the frame that publishes the diagnostic UI. */
  readonly visualResponseMs: number | null;
}

export interface MidiControllerError {
  readonly code: string;
  readonly message: string;
  readonly detail: string;
}

export interface MidiSnapshot {
  readonly status: MidiUiStatus;
  readonly capability: MidiCapabilityDescriptor | null;
  readonly permission: MidiPermissionDescriptor | null;
  readonly inputs: readonly MidiInputDescriptor[];
  readonly preferredInput: MidiInputPreference | null;
  readonly selectedInput: MidiInputDescriptor | null;
  readonly activeInput: MidiInputDescriptor | null;
  readonly lastNote: MidiNoteReading | null;
  readonly lastEvent: MidiDiagnosticEvent | null;
  readonly recentEvents: readonly MidiDiagnosticEvent[];
  readonly pedal: MidiPedalReading;
  readonly pressedNotes: readonly MidiActiveNote[];
  readonly soundingNotes: readonly MidiActiveNote[];
  readonly eventCount: number;
  readonly metrics: MidiLatencyMetrics;
  readonly error: MidiControllerError | null;
  readonly storageWarning: string | null;
  readonly readingIsHistorical: boolean;
}

export interface FrameScheduler {
  request(callback: (frameTime: number) => void): () => void;
}

export interface MonotonicClock {
  now(): number;
}

const EMPTY_PEDAL: MidiPedalReading = {
  engaged: false,
  value: 0,
  channel: null,
};

const EMPTY_METRICS: MidiLatencyMetrics = {
  deliveryMs: null,
  averageDeliveryMs: null,
  peakDeliveryMs: null,
  visualResponseMs: null,
};

export const INITIAL_MIDI_SNAPSHOT: MidiSnapshot = {
  status: "checking",
  capability: null,
  permission: null,
  inputs: [],
  preferredInput: null,
  selectedInput: null,
  activeInput: null,
  lastNote: null,
  lastEvent: null,
  recentEvents: [],
  pedal: EMPTY_PEDAL,
  pressedNotes: [],
  soundingNotes: [],
  eventCount: 0,
  metrics: EMPTY_METRICS,
  error: null,
  storageWarning: null,
  readingIsHistorical: false,
};

const MAX_DIAGNOSTIC_EVENTS = 24;

function createBrowserClock(): MonotonicClock {
  return {
    now: () => performance.now(),
  };
}

function createBrowserFrameScheduler(clock: MonotonicClock): FrameScheduler {
  return {
    request(callback) {
      if (typeof globalThis.requestAnimationFrame === "function") {
        const id = globalThis.requestAnimationFrame(callback);
        return () => globalThis.cancelAnimationFrame(id);
      }

      const id = globalThis.setTimeout(() => callback(clock.now()), 16);
      return () => globalThis.clearTimeout(id);
    },
  };
}

function errorName(error: unknown): string {
  if (error instanceof Error) {
    return error.name;
  }
  if (typeof error === "object" && error !== null && "name" in error) {
    const name = (error as { readonly name?: unknown }).name;
    return typeof name === "string" ? name : "UnknownError";
  }
  return "UnknownError";
}

function permissionError(error: unknown): boolean {
  const name = errorName(error);
  return name === "NotAllowedError" || name === "SecurityError";
}

function toControllerError(error: unknown, openingInput: boolean): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (permissionError(error)) {
    return new AppError(
      "MIDI_PERMISSION_DENIED",
      "MIDI permission was denied or blocked by policy",
      "El navegador bloqueó el acceso MIDI. Actívalo en los permisos del sitio y vuelve a intentar.",
      { cause: error },
    );
  }

  if (openingInput) {
    return new AppError(
      "MIDI_INPUT_OPEN_FAILED",
      `Could not open the MIDI input (${errorName(error)})`,
      "No pudimos abrir esta entrada MIDI. Cierra otras apps de música y vuelve a intentar.",
      { cause: error },
    );
  }

  return new AppError(
    "MIDI_ACCESS_FAILED",
    `Could not obtain MIDI access (${errorName(error)})`,
    "No pudimos acceder a los dispositivos MIDI. Revisa la conexión y vuelve a intentar.",
    { cause: error },
  );
}

function diagnosticError(error: unknown): MidiControllerError {
  const appError = toAppError(error);
  return {
    code: appError.code,
    message: appError.userMessage,
    detail: appError.message,
  };
}

function inputCloseDiagnostic(): MidiControllerError {
  return diagnosticError(
    new AppError(
      "MIDI_INPUT_CLOSE_FAILED",
      "The browser did not confirm that the previous MIDI input was closed",
      "No pudimos confirmar el cierre de la entrada MIDI anterior. Vuelve a intentar.",
    ),
  );
}

function preferenceFor(input: MidiInputDescriptor): MidiInputPreference {
  return {
    id: input.id,
    name: input.name,
    manufacturer: input.manufacturer,
    identityKey: getMidiDeviceIdentityKey(input),
    lastSeenAt: Date.now(),
  };
}

function isVisibleDiagnosticEvent(event: MidiEvent): boolean {
  return !(
    event.type === "system-realtime" &&
    (event.realtimeType === "timing-clock" || event.realtimeType === "active-sensing")
  );
}

function rawHex(event: MidiEvent): string {
  return event.rawData.map((byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

function describeEvent(event: MidiEvent, id: number): MidiDiagnosticEvent {
  const common = {
    id,
    kind: event.type,
    channel: event.channel === null ? null : event.channel + 1,
    rawHex: rawHex(event),
    timestamp: event.timestamp,
    latencyMs: event.latencyMs,
  } as const;

  switch (event.type) {
    case "note-on":
      return {
        ...common,
        label: `Nota ${event.noteName}`,
        detail: `MIDI ${event.note} · Velocity ${event.velocity}`,
      };
    case "note-off":
      return {
        ...common,
        label: `Liberada ${event.noteName}`,
        detail: `MIDI ${event.note} · Release ${event.velocity}`,
      };
    case "control-change":
      return {
        ...common,
        label: event.controllerName ?? `Control CC${event.controller}`,
        detail:
          event.controller === 64
            ? `${event.sustainEngaged ? "Presionado" : "Liberado"} · Valor ${event.value}`
            : `CC${event.controller} · Valor ${event.value}`,
      };
    case "polyphonic-key-pressure":
      return {
        ...common,
        label: `Presión ${event.noteName}`,
        detail: `Presión ${event.pressure}`,
      };
    case "program-change":
      return {
        ...common,
        label: "Cambio de programa",
        detail: `Programa ${event.program}`,
      };
    case "channel-pressure":
      return {
        ...common,
        label: "Presión de canal",
        detail: `Presión ${event.pressure}`,
      };
    case "pitch-bend":
      return {
        ...common,
        label: "Pitch bend",
        detail: `Valor ${event.value}`,
      };
    case "system-realtime":
      return {
        ...common,
        label: "Sistema MIDI",
        detail: event.realtimeType,
      };
  }
}

function collectActiveNotes(
  state: MidiPerformanceState,
  field: "pressedNotes" | "soundingNotes",
): readonly MidiActiveNote[] {
  return state.channels.flatMap((channelState, channel) =>
    [...channelState[field]]
      .sort((left, right) => left - right)
      .map((noteNumber) => ({
        noteNumber,
        noteName: describeMidiNote(noteNumber)?.name ?? String(noteNumber),
        channel: channel + 1,
      })),
  );
}

function resolveRememberedInput(
  inputs: readonly MidiInputDescriptor[],
  preference: MidiInputPreference,
): MidiInputDescriptor | null {
  const connected = inputs.filter((input) => input.state === "connected");
  const exact = connected.find((input) => input.id === preference.id);
  if (exact !== undefined) {
    return exact;
  }

  const identityMatches = connected.filter(
    (input) => hasSameMidiDeviceIdentity(input, preference),
  );
  return identityMatches.length === 1 ? (identityMatches[0] ?? null) : null;
}

function resolveFirstInput(inputs: readonly MidiInputDescriptor[]): MidiInputDescriptor | null {
  const connected = inputs.filter((input) => input.state === "connected");
  const nuxInputs = connected.filter((input) => input.isNuxNpk10);
  if (nuxInputs.length === 1) {
    return nuxInputs[0] ?? null;
  }
  return connected.length === 1 ? (connected[0] ?? null) : null;
}

interface PendingVisualSnapshot {
  lastNote: MidiNoteReading | null;
  lastEvent: MidiDiagnosticEvent | null;
  recentEvents: readonly MidiDiagnosticEvent[];
  pedal: MidiPedalReading;
  pressedNotes: readonly MidiActiveNote[];
  soundingNotes: readonly MidiActiveNote[];
  eventCount: number;
  metrics: MidiLatencyMetrics;
  latestSourceTimestamp: number | null;
}

export class MidiController {
  private snapshot: MidiSnapshot = INITIAL_MIDI_SNAPSHOT;
  private readonly listeners = new Set<() => void>();
  private readonly eventListeners = new Set<(event: MidiEvent) => void>();
  private readonly pendingInputClosures = new Set<MidiInputHandle>();
  private access: MidiAccessHandle | null = null;
  private activeInput: MidiInputHandle | null = null;
  private unsubscribeFromAccess: Unsubscribe | null = null;
  private unsubscribeFromInput: Unsubscribe | null = null;
  private preference: MidiInputPreference | null = null;
  private performanceState = createInitialMidiPerformanceState();
  private pendingVisual: PendingVisualSnapshot | null = null;
  private cancelPendingFrame: (() => void) | null = null;
  private lifecycle = 0;
  private inputOperation = 0;
  private started = false;
  private connectInFlight: Promise<void> | null = null;
  private reconcileInFlight: Promise<void> | null = null;
  private teardownInFlight: Promise<void> | null = null;
  private settingsMutationTail: Promise<void> = Promise.resolve();
  private pendingInputs: readonly MidiInputDescriptor[] | null = null;
  private suppressAutomaticSelection = false;
  private eventSequence = 0;
  private latencyTotal = 0;
  private latencySamples = 0;
  private latencyPeak: number | null = null;

  constructor(
    private readonly gateway: MidiGateway,
    private readonly settingsRepository: SettingsRepository,
    private readonly clock: MonotonicClock = createBrowserClock(),
    private readonly frameScheduler: FrameScheduler = createBrowserFrameScheduler(clock),
  ) {}

  readonly getSnapshot = (): MidiSnapshot => this.snapshot;

  readonly getServerSnapshot = (): MidiSnapshot => INITIAL_MIDI_SNAPSHOT;

  /** Detached musical state for synchronous domain consumers joining mid-session. */
  readonly getPerformanceStateSnapshot = (): MidiPerformanceState => ({
    channels: this.performanceState.channels.map((channel) => ({
      sustainEngaged: channel.sustainEngaged,
      pressedNotes: new Set(channel.pressedNotes),
      soundingNotes: new Set(channel.soundingNotes),
    })),
  });

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly subscribeToEvents = (listener: (event: MidiEvent) => void): (() => void) => {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  };

  async initialize(): Promise<void> {
    if (this.started) {
      return;
    }

    this.started = true;
    const lifecycle = ++this.lifecycle;
    this.setSnapshot({ ...INITIAL_MIDI_SNAPSHOT, status: "checking" });

    try {
      await this.teardownInFlight;
      if (!this.isCurrentLifecycle(lifecycle)) {
        return;
      }
      await this.settingsMutationTail;
      if (!this.isCurrentLifecycle(lifecycle)) {
        return;
      }

      const [preference, autoSelectionSuppressed] = await Promise.all([
        this.readPreference(lifecycle),
        this.readAutoSelectionSuppressed(lifecycle),
      ]);
      if (!this.isCurrentLifecycle(lifecycle)) {
        return;
      }
      this.preference = preference;
      this.suppressAutomaticSelection = preference === null && autoSelectionSuppressed;

      const capability = this.gateway.inspectCapability();
      if (capability.status !== "available") {
        this.setSnapshot({
          ...this.snapshot,
          status: capability.status === "unsupported" ? "unsupported" : "insecure-context",
          capability,
          preferredInput: this.preference,
        });
        return;
      }

      const permission = await this.gateway.queryPermission();
      if (!this.isCurrentLifecycle(lifecycle)) {
        return;
      }

      if (permission.state === "denied") {
        this.setSnapshot({
          ...this.snapshot,
          status: "permission-denied",
          capability,
          permission,
          preferredInput: this.preference,
        });
        return;
      }

      this.setSnapshot({
        ...this.snapshot,
        status: permission.state === "granted" ? "requesting-permission" : "permission-required",
        capability,
        permission,
        preferredInput: this.preference,
      });

      if (permission.state === "granted") {
        await this.connect();
      }
    } catch (error) {
      if (this.isCurrentLifecycle(lifecycle)) {
        this.reportError(error);
      }
    }
  }

  connect(): Promise<void> {
    if (!this.started) {
      return Promise.resolve();
    }
    if (this.connectInFlight !== null) {
      return this.connectInFlight;
    }

    const trackedRequest = this.requestAccess().finally(() => {
      if (this.connectInFlight === trackedRequest) {
        this.connectInFlight = null;
      }
    });
    this.connectInFlight = trackedRequest;
    return trackedRequest;
  }

  async refresh(): Promise<void> {
    if (!this.started) {
      return;
    }
    const lifecycle = this.lifecycle;
    if (await this.releaseAccessIfPermissionWasRevoked(lifecycle)) {
      return;
    }
    if (!this.isCurrentLifecycle(lifecycle)) {
      return;
    }
    if (this.access === null) {
      await this.connect();
      return;
    }
    await this.queueReconcile(this.access.inputs);
  }

  async selectInput(id: string): Promise<void> {
    if (!this.started) {
      return;
    }
    const descriptor = this.snapshot.inputs.find(
      (input) => input.id === id && input.state === "connected",
    );
    if (descriptor === undefined) {
      this.setSnapshot({
        ...this.snapshot,
        status: this.preference === null ? "ready" : "disconnected",
        error: {
          code: "MIDI_INPUT_NOT_FOUND",
          message: "Esa entrada MIDI ya no está disponible.",
          detail: `Input ${id} was not found while selecting`,
        },
      });
      return;
    }

    const previousId = this.activeInput?.descriptor.id ?? this.preference?.id ?? null;
    if (previousId !== null && previousId !== id) {
      this.resetDiagnosticSession();
    }
    this.suppressAutomaticSelection = false;
    await this.openInput(descriptor, true);
  }

  async forgetInput(): Promise<void> {
    if (!this.started) {
      return;
    }
    const lifecycle = this.lifecycle;
    // Closing a MIDIPort may itself emit a statechange event. Keep that event
    // from immediately selecting and persisting the same sole/NUX input again.
    this.suppressAutomaticSelection = true;
    this.preference = null;
    const detachPromise = this.detachActiveInput();
    this.resetDiagnosticSession();
    this.setSnapshot({
      ...this.snapshot,
      status: this.snapshot.inputs.some((input) => input.state === "connected")
        ? "ready"
        : "no-inputs",
      preferredInput: null,
      selectedInput: null,
      activeInput: null,
      error: null,
      readingIsHistorical: false,
    });
    let storageWarning: string | null = null;
    try {
      await this.enqueueSettingsMutation(() =>
        this.settingsRepository.clearMidiInputPreference(),
      );
    } catch (error) {
      logger.warn("Could not clear the MIDI input preference", { error: String(error) });
      storageWarning =
        "Se desconectó para esta sesión, pero no pudimos olvidar la selección guardada; puede reaparecer al recargar.";
    }
    const inputClosed = await detachPromise;
    if (!this.isCurrentLifecycle(lifecycle)) {
      return;
    }
    if (!inputClosed) {
      storageWarning ??=
        "Se dejó de escuchar el piano, pero el navegador no confirmó el cierre del puerto; vuelve a buscar dispositivos para reintentarlo.";
    }
    this.setSnapshot({
      ...this.snapshot,
      storageWarning,
    });
  }

  async stop(): Promise<void> {
    if (!this.started) {
      await this.teardownInFlight;
      return;
    }
    this.started = false;
    this.lifecycle += 1;
    this.pendingInputs = null;
    this.cancelVisualFrame();

    // A browser permission prompt can leave requestMIDIAccess() pending without
    // a cancellation API. Its lifecycle token neutralizes any eventual result,
    // so teardown must not wait for that external promise.
    this.connectInFlight = null;
    const reconcileInFlight = this.reconcileInFlight;
    const previousTeardown = this.teardownInFlight;
    const access = this.access;
    this.access = null;
    const unsubscribeFromAccess = this.unsubscribeFromAccess;
    this.unsubscribeFromAccess = null;
    unsubscribeFromAccess?.();
    const detachPromise = this.detachActiveInput();

    const trackedTeardown = (async () => {
      await previousTeardown;
      await detachPromise;
      await Promise.allSettled(
        [reconcileInFlight].filter(
          (operation): operation is Promise<void> => operation !== null,
        ),
      );
      if (access !== null) {
        let accessClosed = true;
        await access.close().catch((error: unknown) => {
          accessClosed = false;
          logger.warn("Could not close MIDI access cleanly", { error: String(error) });
        });
        if (accessClosed) {
          this.pendingInputClosures.clear();
        }
      }
    })().finally(() => {
      if (this.teardownInFlight === trackedTeardown) {
        this.teardownInFlight = null;
      }
    });
    this.teardownInFlight = trackedTeardown;
    await trackedTeardown;
  }

  private async requestAccess(): Promise<void> {
    const lifecycle = this.lifecycle;
    this.setSnapshot({
      ...this.snapshot,
      status: "requesting-permission",
      error: null,
    });

    try {
      const access = await this.gateway.requestAccess();
      if (!this.isCurrentLifecycle(lifecycle)) {
        await access.close().catch((error: unknown) => {
          logger.warn("Could not close stale MIDI access cleanly", { error: String(error) });
        });
        return;
      }

      if (this.access !== null && this.access !== access) {
        this.unsubscribeFromAccess?.();
        await this.access.close();
        if (!this.isCurrentLifecycle(lifecycle)) {
          await access.close().catch((error: unknown) => {
            logger.warn("Could not close stale MIDI access cleanly", {
              error: String(error),
            });
          });
          return;
        }
      }
      this.access = access;
      this.unsubscribeFromAccess = access.subscribeToStateChanges((inputs) => {
        if (this.isCurrentLifecycle(lifecycle) && this.access === access) {
          void this.queueReconcile(inputs);
        }
      });

      this.setSnapshot({
        ...this.snapshot,
        permission: { state: "granted", querySupported: this.snapshot.permission?.querySupported ?? false },
        error: null,
      });
      await this.queueReconcile(access.inputs);
    } catch (error) {
      if (!this.isCurrentLifecycle(lifecycle)) {
        return;
      }
      const appError = toControllerError(error, false);
      const denied = appError.code === "MIDI_PERMISSION_DENIED";
      this.setSnapshot({
        ...this.snapshot,
        status: denied ? "permission-denied" : "error",
        permission: denied
          ? { state: "denied", querySupported: this.snapshot.permission?.querySupported ?? false }
          : this.snapshot.permission,
        error: diagnosticError(appError),
      });
    }
  }

  private queueReconcile(inputs: readonly MidiInputDescriptor[]): Promise<void> {
    if (!this.started) {
      return Promise.resolve();
    }
    this.pendingInputs = inputs;
    if (this.reconcileInFlight !== null) {
      return this.reconcileInFlight;
    }

    const trackedReconciliation = this.drainReconciliation().finally(() => {
      if (this.reconcileInFlight === trackedReconciliation) {
        this.reconcileInFlight = null;
      }
    });
    this.reconcileInFlight = trackedReconciliation;
    return trackedReconciliation;
  }

  private async drainReconciliation(): Promise<void> {
    while (this.pendingInputs !== null && this.started) {
      const inputs = this.pendingInputs;
      this.pendingInputs = null;
      await this.reconcileInputs(inputs);
    }
  }

  private async reconcileInputs(inputs: readonly MidiInputDescriptor[]): Promise<void> {
    const lifecycle = this.lifecycle;
    if (!this.isCurrentLifecycle(lifecycle)) {
      return;
    }
    if (
      !inputs.some((input) => input.state === "connected") &&
      (await this.releaseAccessIfPermissionWasRevoked(lifecycle))
    ) {
      return;
    }
    if (!this.isCurrentLifecycle(lifecycle)) {
      return;
    }
    const pendingInputsClosed = await this.retryPendingInputClosures();
    if (!this.isCurrentLifecycle(lifecycle)) {
      return;
    }
    const connectedInputs = inputs.filter((input) => input.state === "connected");
    if (!pendingInputsClosed) {
      this.setSnapshot({
        ...this.snapshot,
        inputs,
        selectedInput: null,
        activeInput: null,
        status:
          this.preference === null
            ? connectedInputs.length === 0
              ? "no-inputs"
              : "ready"
            : "disconnected",
        error: inputCloseDiagnostic(),
        readingIsHistorical: this.snapshot.lastNote !== null,
      });
      return;
    }
    const liveActiveDescriptor = this.activeInput?.descriptor ?? null;
    const activeId = liveActiveDescriptor?.id ?? null;
    const activeDescriptor =
      activeId === null ? null : (inputs.find((input) => input.id === activeId) ?? null);

    if (
      activeDescriptor !== null &&
      activeDescriptor.state === "connected" &&
      liveActiveDescriptor?.state === "connected" &&
      liveActiveDescriptor.connection === "open"
    ) {
      this.setSnapshot({
        ...this.snapshot,
        status: "connected",
        inputs,
        selectedInput: liveActiveDescriptor,
        activeInput: liveActiveDescriptor,
        error: null,
        readingIsHistorical: this.snapshot.readingIsHistorical,
      });
      return;
    }

    if (this.activeInput !== null) {
      const inputClosed = await this.detachActiveInput();
      if (!this.isCurrentLifecycle(lifecycle)) {
        return;
      }
      if (!inputClosed) {
        this.setSnapshot({
          ...this.snapshot,
          inputs,
          selectedInput: null,
          activeInput: null,
          status: activeDescriptor?.state === "disconnected" ? "disconnected" : "error",
          error: inputCloseDiagnostic(),
          readingIsHistorical: this.snapshot.lastNote !== null,
        });
        return;
      }
    }

    const candidate =
      this.preference === null
        ? this.suppressAutomaticSelection
          ? null
          : resolveFirstInput(inputs)
        : resolveRememberedInput(inputs, this.preference);

    this.setSnapshot({
      ...this.snapshot,
      inputs,
      selectedInput: candidate,
      activeInput: null,
      status:
        connectedInputs.length === 0
          ? this.preference === null
            ? "no-inputs"
            : "disconnected"
          : candidate === null
            ? this.preference === null
              ? "ready"
              : "disconnected"
            : "opening",
      error: null,
      readingIsHistorical: this.snapshot.lastNote !== null,
    });

    if (candidate !== null) {
      await this.openInput(candidate, true);
    }
  }

  private async openInput(descriptor: MidiInputDescriptor, persist: boolean): Promise<void> {
    const lifecycle = this.lifecycle;
    if (!this.isCurrentLifecycle(lifecycle) || this.access === null) {
      return;
    }
    if (this.activeInput?.descriptor.id === descriptor.id) {
      return;
    }

    if (!(await this.retryPendingInputClosures())) {
      this.setSnapshot({
        ...this.snapshot,
        status: "error",
        activeInput: null,
        error: inputCloseDiagnostic(),
      });
      return;
    }
    const inputClosed = await this.detachActiveInput();
    if (!inputClosed) {
      this.setSnapshot({
        ...this.snapshot,
        status: "error",
        activeInput: null,
        error: inputCloseDiagnostic(),
      });
      return;
    }
    if (!this.isCurrentLifecycle(lifecycle) || this.access === null) {
      return;
    }
    const operation = ++this.inputOperation;
    const handle = this.access.getInput(descriptor.id);
    if (handle === null) {
      return;
    }

    this.setSnapshot({
      ...this.snapshot,
      status: "opening",
      selectedInput: descriptor,
      activeInput: null,
      error: null,
    });

    try {
      await handle.open();
      if (operation !== this.inputOperation || !this.isCurrentLifecycle(lifecycle)) {
        // A newer lifecycle may already have opened the same native port via a
        // fresh wrapper. Closing by id in that case would tear down its owner.
        if (this.activeInput?.descriptor.id !== descriptor.id) {
          try {
            await handle.close();
          } catch (error) {
            this.pendingInputClosures.add(handle);
            logger.warn("Could not close a stale MIDI input cleanly", {
              error: String(error),
            });
          }
        }
        return;
      }

      this.activeInput = handle;
      this.unsubscribeFromInput = handle.subscribeToMessages((packet) => {
        this.handlePacket(descriptor.id, packet);
      });
      const activeDescriptor = { ...handle.descriptor, connection: "open" as const };
      this.setSnapshot({
        ...this.snapshot,
        status: "connected",
        selectedInput: activeDescriptor,
        activeInput: activeDescriptor,
        error: null,
        readingIsHistorical: this.snapshot.lastNote !== null,
      });

      if (persist) {
        const preference = preferenceFor(activeDescriptor);
        this.preference = preference;
        this.setSnapshot({ ...this.snapshot, preferredInput: preference });
        try {
          await this.enqueueSettingsMutation(() =>
            this.settingsRepository.saveMidiInputPreference(preference),
          );
          if (operation === this.inputOperation && this.isCurrentLifecycle(lifecycle)) {
            this.setSnapshot({ ...this.snapshot, storageWarning: null });
          }
        } catch (error) {
          logger.warn("MIDI connected, but its preference could not be persisted", {
            error: String(error),
          });
          if (operation === this.inputOperation && this.isCurrentLifecycle(lifecycle)) {
            this.setSnapshot({
              ...this.snapshot,
              storageWarning: "El piano funciona, pero no pudimos recordar esta selección.",
            });
          }
        }
      }
    } catch (error) {
      if (operation !== this.inputOperation || !this.isCurrentLifecycle(lifecycle)) {
        return;
      }
      const appError = toControllerError(error, true);
      const denied = appError.code === "MIDI_PERMISSION_DENIED";
      this.setSnapshot({
        ...this.snapshot,
        status: denied ? "permission-denied" : "error",
        permission: denied
          ? { state: "denied", querySupported: this.snapshot.permission?.querySupported ?? false }
          : this.snapshot.permission,
        activeInput: null,
        error: diagnosticError(appError),
      });
    }
  }

  private async detachActiveInput(): Promise<boolean> {
    this.inputOperation += 1;
    this.unsubscribeFromInput?.();
    this.unsubscribeFromInput = null;
    const input = this.activeInput;
    this.activeInput = null;
    this.resetPerformanceState();
    if (input !== null) {
      try {
        await input.close();
        this.pendingInputClosures.delete(input);
      } catch (error) {
        this.pendingInputClosures.add(input);
        logger.warn("Could not close the previous MIDI input cleanly", {
          error: String(error),
        });
        return false;
      }
    }
    return true;
  }

  private async retryPendingInputClosures(): Promise<boolean> {
    if (this.pendingInputClosures.size === 0) {
      return true;
    }

    const results = await Promise.all(
      [...this.pendingInputClosures].map(async (input) => {
        try {
          await input.close();
          this.pendingInputClosures.delete(input);
          return true;
        } catch (error) {
          logger.warn("Could not close an orphaned MIDI input cleanly", {
            error: String(error),
          });
          return false;
        }
      }),
    );
    return results.every(Boolean);
  }

  private async releaseAccessIfPermissionWasRevoked(lifecycle: number): Promise<boolean> {
    const permission = await this.gateway.queryPermission();
    if (!this.isCurrentLifecycle(lifecycle)) {
      return true;
    }
    if (permission.state !== "denied") {
      return false;
    }

    const access = this.access;
    this.access = null;
    this.unsubscribeFromAccess?.();
    this.unsubscribeFromAccess = null;
    await this.detachActiveInput();
    if (access !== null) {
      await access.close().catch((error: unknown) => {
        logger.warn("Could not close MIDI access after permission revocation", {
          error: String(error),
        });
      });
    }
    if (!this.isCurrentLifecycle(lifecycle)) {
      return true;
    }

    this.setSnapshot({
      ...this.snapshot,
      status: "permission-denied",
      permission,
      inputs: [],
      selectedInput: null,
      activeInput: null,
      error: {
        code: "MIDI_PERMISSION_DENIED",
        message: "El permiso MIDI fue revocado en el navegador.",
        detail: "MIDI permission changed to denied while access was active",
      },
      readingIsHistorical: this.snapshot.lastNote !== null,
    });
    return true;
  }

  private handlePacket(inputId: string, packet: MidiPacket): void {
    if (this.activeInput?.descriptor.id !== inputId) {
      return;
    }

    const event = parseMidiMessage({
      data: packet.data,
      timestamp: packet.timestamp,
      observedAt: this.clock.now(),
    });
    if (event === null) {
      return;
    }

    this.performanceState = reduceMidiPerformanceState(this.performanceState, event);
    for (const listener of this.eventListeners) {
      try {
        listener(event);
      } catch (error) {
        logger.error("A MIDI event subscriber failed", error);
      }
    }

    this.queueVisualEvent(event);
  }

  private queueVisualEvent(event: MidiEvent): void {
    const current = this.pendingVisual ?? {
      lastNote: this.snapshot.lastNote,
      lastEvent: this.snapshot.lastEvent,
      recentEvents: this.snapshot.recentEvents,
      pedal: this.snapshot.pedal,
      pressedNotes: this.snapshot.pressedNotes,
      soundingNotes: this.snapshot.soundingNotes,
      eventCount: this.snapshot.eventCount,
      metrics: this.snapshot.metrics,
      latestSourceTimestamp: null,
    };

    if (event.latencyMs !== null) {
      this.latencySamples += 1;
      this.latencyTotal += event.latencyMs;
      this.latencyPeak = Math.max(this.latencyPeak ?? 0, event.latencyMs);
    }

    const visible = isVisibleDiagnosticEvent(event);
    const diagnostic = visible ? describeEvent(event, ++this.eventSequence) : current.lastEvent;
    const recentEvents =
      visible && diagnostic !== null
        ? [diagnostic, ...current.recentEvents].slice(0, MAX_DIAGNOSTIC_EVENTS)
        : current.recentEvents;

    let lastNote = current.lastNote;
    if (event.type === "note-on") {
      lastNote = this.noteReading(event);
    }

    let pedal = current.pedal;
    if (event.type === "control-change" && event.controller === 64) {
      pedal = {
        engaged: event.value >= 64,
        value: event.value,
        channel: event.channel + 1,
      };
    } else if (
      event.type === "control-change" &&
      event.controller === 121 &&
      pedal.channel === event.channel + 1
    ) {
      pedal = EMPTY_PEDAL;
    } else if (event.type === "system-realtime" && event.realtimeType === "reset") {
      pedal = EMPTY_PEDAL;
    }

    this.pendingVisual = {
      lastNote,
      lastEvent: diagnostic,
      recentEvents,
      pedal,
      pressedNotes: collectActiveNotes(this.performanceState, "pressedNotes"),
      soundingNotes: collectActiveNotes(this.performanceState, "soundingNotes"),
      eventCount: current.eventCount + 1,
      metrics: {
        deliveryMs: event.latencyMs,
        averageDeliveryMs:
          this.latencySamples === 0 ? null : this.latencyTotal / this.latencySamples,
        peakDeliveryMs: this.latencyPeak,
        visualResponseMs: current.metrics.visualResponseMs,
      },
      latestSourceTimestamp: event.timestamp,
    };

    if (this.cancelPendingFrame === null) {
      this.cancelPendingFrame = this.frameScheduler.request((frameTime) => {
        this.flushVisualState(frameTime);
      });
    }
  }

  private noteReading(event: MidiNoteOnEvent): MidiNoteReading {
    return {
      noteNumber: event.note,
      noteName: event.noteName,
      octave: event.octave,
      velocity: event.velocity,
      channel: event.channel + 1,
      timestamp: event.timestamp,
    };
  }

  private flushVisualState(frameTime: number): void {
    this.cancelPendingFrame = null;
    const pending = this.pendingVisual;
    this.pendingVisual = null;
    if (pending === null) {
      return;
    }

    const visualResponseMs =
      pending.latestSourceTimestamp === null
        ? null
        : Math.max(0, frameTime - pending.latestSourceTimestamp);
    this.setSnapshot({
      ...this.snapshot,
      lastNote: pending.lastNote,
      lastEvent: pending.lastEvent,
      recentEvents: pending.recentEvents,
      pedal: pending.pedal,
      pressedNotes: pending.pressedNotes,
      soundingNotes: pending.soundingNotes,
      eventCount: pending.eventCount,
      metrics: { ...pending.metrics, visualResponseMs },
      readingIsHistorical: false,
    });
  }

  private resetPerformanceState(): void {
    this.performanceState = createInitialMidiPerformanceState();
    this.cancelVisualFrame();
    this.setSnapshot({
      ...this.snapshot,
      pedal: EMPTY_PEDAL,
      pressedNotes: [],
      soundingNotes: [],
      readingIsHistorical: this.snapshot.lastNote !== null,
    });
  }

  private resetDiagnosticSession(): void {
    this.performanceState = createInitialMidiPerformanceState();
    this.cancelVisualFrame();
    this.eventSequence = 0;
    this.latencyTotal = 0;
    this.latencySamples = 0;
    this.latencyPeak = null;
    this.setSnapshot({
      ...this.snapshot,
      lastNote: null,
      lastEvent: null,
      recentEvents: [],
      pedal: EMPTY_PEDAL,
      pressedNotes: [],
      soundingNotes: [],
      eventCount: 0,
      metrics: EMPTY_METRICS,
      readingIsHistorical: false,
    });
  }

  private cancelVisualFrame(): void {
    this.cancelPendingFrame?.();
    this.cancelPendingFrame = null;
    this.pendingVisual = null;
  }

  private enqueueSettingsMutation(mutation: () => Promise<void>): Promise<void> {
    const result = this.settingsMutationTail.then(mutation, mutation);
    this.settingsMutationTail = result.catch(() => undefined);
    return result;
  }

  private async readPreference(lifecycle: number): Promise<MidiInputPreference | null> {
    try {
      return await this.settingsRepository.getMidiInputPreference();
    } catch (error) {
      logger.warn("Could not read the MIDI input preference", { error: String(error) });
      if (this.isCurrentLifecycle(lifecycle)) {
        this.setSnapshot({
          ...this.snapshot,
          storageWarning: "No pudimos leer la selección MIDI guardada.",
        });
      }
      return null;
    }
  }

  private async readAutoSelectionSuppressed(lifecycle: number): Promise<boolean> {
    try {
      return await this.settingsRepository.getMidiAutoSelectionSuppressed();
    } catch (error) {
      logger.warn("Could not read the MIDI auto-selection setting", {
        error: String(error),
      });
      if (this.isCurrentLifecycle(lifecycle)) {
        this.setSnapshot({
          ...this.snapshot,
          storageWarning: "No pudimos leer la selección MIDI guardada.",
        });
      }
      return false;
    }
  }

  private reportError(error: unknown): void {
    logger.error("MIDI controller failed", error);
    this.setSnapshot({
      ...this.snapshot,
      status: "error",
      error: diagnosticError(error),
    });
  }

  private isCurrentLifecycle(lifecycle: number): boolean {
    return this.started && lifecycle === this.lifecycle;
  }

  private setSnapshot(snapshot: MidiSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) {
      listener();
    }
  }
}
