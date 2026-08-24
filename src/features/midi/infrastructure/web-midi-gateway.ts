import { AppError } from "@/core/errors/app-error";
import { isNuxNpk10 } from "@/features/midi/infrastructure/midi-device-identification";
import type {
  MidiAccessHandle,
  MidiCapabilityDescriptor,
  MidiConnectionState,
  MidiDeviceState,
  MidiGateway,
  MidiInputDescriptor,
  MidiInputHandle,
  MidiMessageListener,
  MidiPacket,
  MidiPermissionDescriptor,
  MidiPermissionState,
  MidiStateChangeListener,
  Unsubscribe,
} from "@/features/midi/infrastructure/midi-gateway";

interface BrowserMidiMessageEventLike extends Event {
  readonly data?: ArrayLike<number> | null;
}

interface BrowserMidiInputLike {
  readonly id: string;
  readonly name: string | null;
  readonly manufacturer: string | null;
  readonly state: string;
  readonly connection: string;
  open(): Promise<unknown>;
  close(): Promise<unknown>;
  addEventListener(type: "midimessage", listener: EventListener): void;
  removeEventListener(type: "midimessage", listener: EventListener): void;
}

interface BrowserMidiInputCollectionLike {
  values(): IterableIterator<BrowserMidiInputLike>;
}

interface BrowserMidiAccessLike {
  readonly inputs: BrowserMidiInputCollectionLike;
  addEventListener(type: "statechange", listener: EventListener): void;
  removeEventListener(type: "statechange", listener: EventListener): void;
}

interface BrowserPermissionStatusLike {
  readonly state: string;
}

interface BrowserPermissionsLike {
  query(descriptor: {
    readonly name: "midi";
    readonly sysex: false;
  }): Promise<BrowserPermissionStatusLike>;
}

export interface WebMidiNavigatorLike {
  readonly permissions?: BrowserPermissionsLike;
  requestMIDIAccess?(options: {
    readonly sysex: false;
  }): Promise<BrowserMidiAccessLike>;
}

export interface WebMidiRuntime {
  readonly navigator: WebMidiNavigatorLike | null;
  readonly secureContext: boolean;
}

export type WebMidiRuntimeProvider = () => WebMidiRuntime;

function readBrowserRuntime(): WebMidiRuntime {
  const browserNavigator =
    typeof globalThis.window === "undefined" ||
    typeof globalThis.navigator === "undefined"
      ? null
      : (globalThis.navigator as unknown as WebMidiNavigatorLike);
  const secureContext =
    (globalThis as typeof globalThis & { isSecureContext?: unknown })
      .isSecureContext === true;

  return { navigator: browserNavigator, secureContext };
}

function inspectRuntime(runtime: WebMidiRuntime): MidiCapabilityDescriptor {
  if (runtime.navigator === null) {
    return {
      status: "unsupported",
      supported: false,
      secureContext: runtime.secureContext,
    };
  }

  if (!runtime.secureContext) {
    return {
      status: "insecure-context",
      supported: false,
      secureContext: false,
    };
  }

  if (typeof runtime.navigator.requestMIDIAccess !== "function") {
    return {
      status: "unsupported",
      supported: false,
      secureContext: true,
    };
  }

  return { status: "available", supported: true, secureContext: true };
}

function isPermissionState(value: string): value is Exclude<
  MidiPermissionState,
  "unknown" | "unsupported"
> {
  return value === "granted" || value === "prompt" || value === "denied";
}

function isPermissionDeniedError(error: unknown): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name === "NotAllowedError" || error.name === "SecurityError";
  }

  if (typeof error !== "object" || error === null || !("name" in error)) {
    return false;
  }

  const name = (error as { readonly name?: unknown }).name;
  return name === "NotAllowedError" || name === "SecurityError";
}

function toDeviceState(state: string): MidiDeviceState {
  return state === "disconnected" ? "disconnected" : "connected";
}

function toConnectionState(connection: string): MidiConnectionState {
  if (
    connection === "open" ||
    connection === "closed" ||
    connection === "pending"
  ) {
    return connection;
  }

  return "closed";
}

function describeInput(input: BrowserMidiInputLike): MidiInputDescriptor {
  const name = input.name ?? "";
  const manufacturer = input.manufacturer ?? "";

  return {
    id: input.id,
    name,
    manufacturer,
    state: toDeviceState(input.state),
    connection: toConnectionState(input.connection),
    isNuxNpk10: isNuxNpk10({ name, manufacturer }),
  };
}

export class WebMidiGateway implements MidiGateway {
  constructor(
    private readonly runtimeProvider: WebMidiRuntimeProvider = readBrowserRuntime,
  ) {}

  inspectCapability(): MidiCapabilityDescriptor {
    return inspectRuntime(this.runtimeProvider());
  }

  async queryPermission(): Promise<MidiPermissionDescriptor> {
    const runtime = this.runtimeProvider();
    if (inspectRuntime(runtime).status !== "available") {
      return { state: "unsupported", querySupported: false };
    }

    const permissions = runtime.navigator?.permissions;
    if (permissions === undefined) {
      return { state: "unknown", querySupported: false };
    }

    try {
      const result = await permissions.query({ name: "midi", sysex: false });
      return isPermissionState(result.state)
        ? { state: result.state, querySupported: true }
        : { state: "unknown", querySupported: false };
    } catch {
      // Some otherwise compatible browsers reject the non-standard "midi"
      // permission descriptor. Access can still succeed after a user gesture.
      return { state: "unknown", querySupported: false };
    }
  }

  async requestAccess(): Promise<MidiAccessHandle> {
    const runtime = this.runtimeProvider();
    const capability = inspectRuntime(runtime);

    if (capability.status === "insecure-context") {
      throw new AppError(
        "MIDI_NOT_SUPPORTED",
        "Web MIDI requires a secure context",
        "La conexión MIDI requiere localhost o una conexión HTTPS segura.",
      );
    }

    const requestMIDIAccess = runtime.navigator?.requestMIDIAccess;
    if (capability.status !== "available" || requestMIDIAccess === undefined) {
      throw new AppError(
        "MIDI_NOT_SUPPORTED",
        "Web MIDI is not available in this browser",
        "Este navegador no es compatible con Web MIDI. Usa Chrome o Edge.",
      );
    }

    try {
      const access = await requestMIDIAccess.call(runtime.navigator, {
        sysex: false,
      });
      return new BrowserMidiAccessHandle(access);
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        throw new AppError(
          "MIDI_PERMISSION_DENIED",
          "Web MIDI permission was denied",
          "No se concedió acceso a los dispositivos MIDI.",
          { cause: error },
        );
      }

      throw new AppError(
        "MIDI_ACCESS_FAILED",
        "Could not request Web MIDI access",
        "No pudimos acceder a los dispositivos MIDI.",
        { cause: error },
      );
    }
  }
}

class BrowserMidiAccessHandle implements MidiAccessHandle {
  private readonly handles = new Map<
    string,
    { readonly port: BrowserMidiInputLike; readonly handle: BrowserMidiInputHandle }
  >();
  private readonly stateListeners = new Set<MidiStateChangeListener>();
  private closed = false;

  private readonly nativeStateListener: EventListener = () => {
    const inputs = this.inputs;
    for (const listener of this.stateListeners) {
      listener(inputs);
    }
  };

  constructor(private readonly access: BrowserMidiAccessLike) {
    this.access.addEventListener("statechange", this.nativeStateListener);
  }

  get inputs(): readonly MidiInputDescriptor[] {
    if (this.closed) {
      return [];
    }

    return Array.from(this.access.inputs.values(), describeInput);
  }

  getInput(id: string): MidiInputHandle | null {
    if (this.closed) {
      return null;
    }

    const port = Array.from(this.access.inputs.values()).find(
      (input) => input.id === id,
    );
    if (port === undefined) {
      const stale = this.handles.get(id);
      stale?.handle.dispose();
      this.handles.delete(id);
      return null;
    }

    const existing = this.handles.get(id);
    if (existing?.port === port) {
      return existing.handle;
    }

    existing?.handle.dispose();
    const handle = new BrowserMidiInputHandle(port);
    this.handles.set(id, { port, handle });
    return handle;
  }

  subscribeToStateChanges(listener: MidiStateChangeListener): Unsubscribe {
    if (this.closed) {
      return () => undefined;
    }

    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }

    this.closed = true;
    this.access.removeEventListener("statechange", this.nativeStateListener);
    this.stateListeners.clear();

    const handles = Array.from(this.handles.values(), ({ handle }) => handle);
    this.handles.clear();
    const results = await Promise.allSettled(
      handles.map(async (handle) => {
        handle.dispose();
        await handle.close();
      }),
    );
    const failed = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failed !== undefined) {
      throw failed.reason;
    }
  }
}

class BrowserMidiInputHandle implements MidiInputHandle {
  private readonly messageListeners = new Set<MidiMessageListener>();
  private listening = false;

  private readonly nativeMessageListener: EventListener = (event) => {
    const midiEvent = event as BrowserMidiMessageEventLike;
    if (midiEvent.data === null || midiEvent.data === undefined) {
      return;
    }

    const packet: MidiPacket = {
      data: Uint8Array.from(midiEvent.data),
      timestamp: midiEvent.timeStamp,
    };
    for (const listener of this.messageListeners) {
      listener(packet);
    }
  };

  constructor(private readonly input: BrowserMidiInputLike) {}

  get descriptor(): MidiInputDescriptor {
    return describeInput(this.input);
  }

  async open(): Promise<void> {
    try {
      await this.input.open();
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        throw new AppError(
          "MIDI_PERMISSION_DENIED",
          `Permission was revoked while opening MIDI input ${this.input.id}`,
          "El navegador bloqueó el permiso al abrir esta entrada MIDI.",
          { cause: error },
        );
      }
      throw new AppError(
        "MIDI_INPUT_OPEN_FAILED",
        `Could not open MIDI input ${this.input.id}`,
        "No pudimos abrir la entrada MIDI seleccionada.",
        { cause: error },
      );
    }

    const descriptor = this.descriptor;
    if (
      descriptor.state !== "connected" ||
      descriptor.connection !== "open"
    ) {
      throw new AppError(
        "MIDI_INPUT_OPEN_FAILED",
        `MIDI input ${this.input.id} did not become operational after open() (state=${descriptor.state}, connection=${descriptor.connection})`,
        "La entrada MIDI no quedó abierta. Vuelve a intentarlo.",
      );
    }
  }

  async close(): Promise<void> {
    try {
      await this.input.close();
    } catch (error) {
      throw new AppError(
        "MIDI_ACCESS_FAILED",
        `Could not close MIDI input ${this.input.id}`,
        "No pudimos cerrar la entrada MIDI seleccionada.",
        { cause: error },
      );
    }
  }

  subscribeToMessages(listener: MidiMessageListener): Unsubscribe {
    this.messageListeners.add(listener);
    if (!this.listening) {
      this.input.addEventListener("midimessage", this.nativeMessageListener);
      this.listening = true;
    }

    let subscribed = true;
    return () => {
      if (!subscribed) {
        return;
      }

      subscribed = false;
      this.messageListeners.delete(listener);
      if (this.messageListeners.size === 0 && this.listening) {
        this.input.removeEventListener("midimessage", this.nativeMessageListener);
        this.listening = false;
      }
    };
  }

  dispose(): void {
    this.messageListeners.clear();
    if (this.listening) {
      this.input.removeEventListener("midimessage", this.nativeMessageListener);
      this.listening = false;
    }
  }
}
