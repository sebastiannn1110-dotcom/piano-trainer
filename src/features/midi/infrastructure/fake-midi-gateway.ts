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
  MidiStateChangeListener,
  Unsubscribe,
} from "@/features/midi/infrastructure/midi-gateway";

export interface FakeMidiInputOptions {
  readonly id: string;
  readonly name?: string;
  readonly manufacturer?: string;
  readonly state?: MidiDeviceState;
  readonly connection?: MidiConnectionState;
  readonly isNuxNpk10?: boolean;
  readonly openError?: unknown;
  readonly closeError?: unknown;
}

export class FakeMidiInputHandle implements MidiInputHandle {
  private readonly listeners = new Set<MidiMessageListener>();
  private deviceState: MidiDeviceState;
  private connectionState: MidiConnectionState;
  private openError: unknown;
  private closeError: unknown;

  readonly id: string;
  readonly name: string;
  readonly manufacturer: string;
  readonly nuxNpk10: boolean;
  openCount = 0;
  closeCount = 0;

  constructor(options: FakeMidiInputOptions) {
    this.id = options.id;
    this.name = options.name ?? "";
    this.manufacturer = options.manufacturer ?? "";
    this.deviceState = options.state ?? "connected";
    this.connectionState = options.connection ?? "closed";
    this.nuxNpk10 =
      options.isNuxNpk10 ??
      isNuxNpk10({ name: this.name, manufacturer: this.manufacturer });
    this.openError = options.openError;
    this.closeError = options.closeError;
  }

  get descriptor(): MidiInputDescriptor {
    return {
      id: this.id,
      name: this.name,
      manufacturer: this.manufacturer,
      state: this.deviceState,
      connection: this.connectionState,
      isNuxNpk10: this.nuxNpk10,
    };
  }

  async open(): Promise<void> {
    this.openCount += 1;
    if (this.openError !== undefined) {
      throw this.openError;
    }
    if (this.deviceState === "disconnected") {
      throw new Error(`MIDI input ${this.id} is disconnected`);
    }

    this.connectionState = "open";
  }

  async close(): Promise<void> {
    this.closeCount += 1;
    if (this.closeError !== undefined) {
      throw this.closeError;
    }

    this.connectionState = "closed";
  }

  subscribeToMessages(listener: MidiMessageListener): Unsubscribe {
    this.listeners.add(listener);
    let subscribed = true;

    return () => {
      if (!subscribed) {
        return;
      }
      subscribed = false;
      this.listeners.delete(listener);
    };
  }

  emit(data: ArrayLike<number>, timestamp: number): MidiPacket {
    const packet: MidiPacket = { data: Uint8Array.from(data), timestamp };
    for (const listener of this.listeners) {
      listener(packet);
    }
    return packet;
  }

  connect(): void {
    this.deviceState = "connected";
  }

  disconnect(): void {
    this.deviceState = "disconnected";
    this.connectionState = "closed";
  }

  setConnection(connection: MidiConnectionState): void {
    this.connectionState = connection;
  }

  setOpenError(error: unknown = undefined): void {
    this.openError = error;
  }

  setCloseError(error: unknown = undefined): void {
    this.closeError = error;
  }
}

export class FakeMidiAccessHandle implements MidiAccessHandle {
  private readonly inputHandles = new Map<string, FakeMidiInputHandle>();
  private readonly stateListeners = new Set<MidiStateChangeListener>();
  private closed = false;

  constructor(inputs: readonly FakeMidiInputHandle[] = []) {
    for (const input of inputs) {
      this.inputHandles.set(input.id, input);
    }
  }

  get inputs(): readonly MidiInputDescriptor[] {
    if (this.closed) {
      return [];
    }
    return Array.from(this.inputHandles.values(), (input) => input.descriptor);
  }

  getInput(id: string): FakeMidiInputHandle | null {
    if (this.closed) {
      return null;
    }
    return this.inputHandles.get(id) ?? null;
  }

  subscribeToStateChanges(listener: MidiStateChangeListener): Unsubscribe {
    if (this.closed) {
      return () => undefined;
    }

    this.stateListeners.add(listener);
    let subscribed = true;
    return () => {
      if (!subscribed) {
        return;
      }
      subscribed = false;
      this.stateListeners.delete(listener);
    };
  }

  addInput(
    inputOrOptions: FakeMidiInputHandle | FakeMidiInputOptions,
  ): FakeMidiInputHandle {
    const input =
      inputOrOptions instanceof FakeMidiInputHandle
        ? inputOrOptions
        : new FakeMidiInputHandle(inputOrOptions);
    this.inputHandles.set(input.id, input);
    this.emitStateChange();
    return input;
  }

  removeInput(id: string): FakeMidiInputHandle | null {
    const input = this.inputHandles.get(id) ?? null;
    if (input === null) {
      return null;
    }

    this.inputHandles.delete(id);
    input.disconnect();
    this.emitStateChange();
    return input;
  }

  connectInput(
    inputOrOptions: FakeMidiInputHandle | FakeMidiInputOptions,
  ): FakeMidiInputHandle {
    const input =
      inputOrOptions instanceof FakeMidiInputHandle
        ? inputOrOptions
        : new FakeMidiInputHandle(inputOrOptions);
    input.connect();
    this.inputHandles.set(input.id, input);
    this.emitStateChange();
    return input;
  }

  disconnectInput(id: string): FakeMidiInputHandle | null {
    const input = this.inputHandles.get(id) ?? null;
    if (input === null) {
      return null;
    }

    input.disconnect();
    this.emitStateChange();
    return input;
  }

  emit(inputId: string, data: ArrayLike<number>, timestamp: number): MidiPacket {
    const input = this.inputHandles.get(inputId);
    if (input === undefined) {
      throw new Error(`Unknown fake MIDI input: ${inputId}`);
    }
    return input.emit(data, timestamp);
  }

  emitStateChange(): void {
    if (this.closed) {
      return;
    }

    const inputs = this.inputs;
    for (const listener of this.stateListeners) {
      listener(inputs);
    }
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }

    this.closed = true;
    this.stateListeners.clear();
    await Promise.all(
      Array.from(this.inputHandles.values(), (input) => input.close()),
    );
  }
}

export interface FakeMidiGatewayOptions {
  readonly capability?: MidiCapabilityDescriptor;
  readonly permission?: MidiPermissionDescriptor;
  readonly access?: FakeMidiAccessHandle;
  readonly requestError?: unknown;
}

export class FakeMidiGateway implements MidiGateway {
  private capability: MidiCapabilityDescriptor;
  private permission: MidiPermissionDescriptor;
  private requestError: unknown;
  private accessHandle: FakeMidiAccessHandle;
  requestCount = 0;

  constructor(options: FakeMidiGatewayOptions = {}) {
    this.capability = options.capability ?? {
      status: "available",
      supported: true,
      secureContext: true,
    };
    this.permission = options.permission ?? {
      state: "prompt",
      querySupported: true,
    };
    this.accessHandle = options.access ?? new FakeMidiAccessHandle();
    this.requestError = options.requestError;
  }

  inspectCapability(): MidiCapabilityDescriptor {
    return this.capability;
  }

  async queryPermission(): Promise<MidiPermissionDescriptor> {
    return this.permission;
  }

  async requestAccess(): Promise<FakeMidiAccessHandle> {
    this.requestCount += 1;
    if (this.requestError !== undefined) {
      throw this.requestError;
    }
    return this.accessHandle;
  }

  setCapability(capability: MidiCapabilityDescriptor): void {
    this.capability = capability;
  }

  setPermission(permission: MidiPermissionDescriptor): void {
    this.permission = permission;
  }

  setRequestError(error: unknown = undefined): void {
    this.requestError = error;
  }

  setAccess(access: FakeMidiAccessHandle): void {
    this.accessHandle = access;
  }
}
