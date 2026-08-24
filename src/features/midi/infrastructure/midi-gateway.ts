export type MidiDeviceState = "connected" | "disconnected";

export type MidiConnectionState = "open" | "closed" | "pending";

export interface MidiInputDescriptor {
  readonly id: string;
  readonly name: string;
  readonly manufacturer: string;
  readonly state: MidiDeviceState;
  readonly connection: MidiConnectionState;
  readonly isNuxNpk10: boolean;
}

export interface MidiPacket {
  readonly data: Uint8Array;
  /**
   * High-resolution time from the browser's MIDIMessageEvent.timeStamp.
   * It shares the same clock as performance.now().
   */
  readonly timestamp: number;
}

export type MidiCapabilityStatus =
  | "available"
  | "insecure-context"
  | "unsupported";

export interface MidiCapabilityDescriptor {
  readonly status: MidiCapabilityStatus;
  readonly supported: boolean;
  readonly secureContext: boolean;
}

export type MidiPermissionState =
  | "granted"
  | "prompt"
  | "denied"
  | "unknown"
  | "unsupported";

export interface MidiPermissionDescriptor {
  readonly state: MidiPermissionState;
  /** Whether this browser allowed the permission to be inspected in advance. */
  readonly querySupported: boolean;
}

export type MidiMessageListener = (packet: MidiPacket) => void;

export type MidiStateChangeListener = (
  inputs: readonly MidiInputDescriptor[],
) => void;

export type Unsubscribe = () => void;

export interface MidiInputHandle {
  readonly descriptor: MidiInputDescriptor;
  open(): Promise<void>;
  close(): Promise<void>;
  subscribeToMessages(listener: MidiMessageListener): Unsubscribe;
}

export interface MidiAccessHandle {
  readonly inputs: readonly MidiInputDescriptor[];
  getInput(id: string): MidiInputHandle | null;
  subscribeToStateChanges(listener: MidiStateChangeListener): Unsubscribe;
  close(): Promise<void>;
}

export interface MidiGateway {
  inspectCapability(): MidiCapabilityDescriptor;
  queryPermission(): Promise<MidiPermissionDescriptor>;
  requestAccess(): Promise<MidiAccessHandle>;
}
