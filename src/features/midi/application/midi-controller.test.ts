import { waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsRepository } from "@/core/storage/settings-repository";
import { MemorySettingsRepository } from "@/core/storage/settings-repository";
import {
  type FrameScheduler,
  MidiController,
  type MonotonicClock,
} from "@/features/midi/application/midi-controller";
import {
  FakeMidiAccessHandle,
  FakeMidiGateway,
  FakeMidiInputHandle,
  getMidiDeviceIdentityKey,
  type MidiConnectionState,
  type MidiMessageListener,
  type Unsubscribe,
  WebMidiGateway,
} from "@/features/midi/infrastructure";

class ManualClock implements MonotonicClock {
  value = 100;

  now(): number {
    return this.value;
  }
}

class ManualFrameScheduler implements FrameScheduler {
  private callback: ((frameTime: number) => void) | null = null;

  request(callback: (frameTime: number) => void): () => void {
    this.callback = callback;
    return () => {
      if (this.callback === callback) {
        this.callback = null;
      }
    };
  }

  flush(frameTime: number): void {
    const callback = this.callback;
    this.callback = null;
    callback?.(frameTime);
  }
}

class DeferredRequestGateway extends FakeMidiGateway {
  private rejectFirstRequest: ((reason?: unknown) => void) | null = null;
  private markRequestStarted: (() => void) | null = null;
  private readonly accessAfterRestart: FakeMidiAccessHandle;
  readonly requestStarted = new Promise<void>((resolve) => {
    this.markRequestStarted = resolve;
  });

  constructor(access: FakeMidiAccessHandle) {
    super({ access });
    this.accessAfterRestart = access;
  }

  override requestAccess(): Promise<FakeMidiAccessHandle> {
    this.requestCount += 1;
    if (this.requestCount > 1) {
      return Promise.resolve(this.accessAfterRestart);
    }
    this.markRequestStarted?.();
    return new Promise((_resolve, reject) => {
      this.rejectFirstRequest = reject;
    });
  }

  rejectFirst(error: unknown): void {
    this.rejectFirstRequest?.(error);
  }
}

class DeferredCloseMidiInput extends FakeMidiInputHandle {
  private releaseClose: (() => void) | null = null;
  private markCloseStarted: (() => void) | null = null;
  private readonly closeGate = new Promise<void>((resolve) => {
    this.releaseClose = resolve;
  });
  readonly closeStarted = new Promise<void>((resolve) => {
    this.markCloseStarted = resolve;
  });

  override async close(): Promise<void> {
    this.markCloseStarted?.();
    await this.closeGate;
    await super.close();
  }

  finishClose(): void {
    this.releaseClose?.();
  }
}

class DeferredOpenMidiInput extends FakeMidiInputHandle {
  private releaseOpen: ((connection: MidiConnectionState) => void) | null = null;
  private rejectOpen: ((reason?: unknown) => void) | null = null;
  private markOpenStarted: (() => void) | null = null;
  private readonly openGate = new Promise<MidiConnectionState>((resolve, reject) => {
    this.releaseOpen = resolve;
    this.rejectOpen = reject;
  });
  readonly openStarted = new Promise<void>((resolve) => {
    this.markOpenStarted = resolve;
  });

  override async open(): Promise<void> {
    this.beginOpenAttempt();
    this.markOpenStarted?.();
    const connection = await this.openGate;
    this.completeOpenAttempt(connection);
  }

  finishOpen(connection: MidiConnectionState = "open"): void {
    this.releaseOpen?.(connection);
  }

  failOpen(error: unknown): void {
    this.rejectOpen?.(error);
  }
}

class SharedRestartNativeMidiInput {
  readonly id = "shared-native-port";
  readonly name = "Digital Piano";
  readonly manufacturer = "DREAM S.A.S.";
  readonly state = "connected";
  connection: MidiConnectionState = "closed";
  openCount = 0;
  closeCount = 0;
  private readonly messageListeners = new Set<EventListener>();
  private releaseFirstOpen: (() => void) | null = null;
  private markFirstOpenStarted: (() => void) | null = null;
  private markFirstOpenCompleted: (() => void) | null = null;
  private readonly firstOpenGate = new Promise<void>((resolve) => {
    this.releaseFirstOpen = resolve;
  });
  readonly firstOpenStarted = new Promise<void>((resolve) => {
    this.markFirstOpenStarted = resolve;
  });
  readonly firstOpenCompleted = new Promise<void>((resolve) => {
    this.markFirstOpenCompleted = resolve;
  });

  get listenerCount(): number {
    return this.messageListeners.size;
  }

  async open(): Promise<void> {
    this.openCount += 1;
    const attempt = this.openCount;
    this.connection = "pending";
    if (attempt === 1) {
      this.markFirstOpenStarted?.();
      await this.firstOpenGate;
    }
    this.connection = "open";
    if (attempt === 1) {
      this.markFirstOpenCompleted?.();
    }
  }

  async close(): Promise<void> {
    this.closeCount += 1;
    this.connection = "closed";
  }

  addEventListener(type: "midimessage", listener: EventListener): void {
    if (type === "midimessage") {
      this.messageListeners.add(listener);
    }
  }

  removeEventListener(type: "midimessage", listener: EventListener): void {
    if (type === "midimessage") {
      this.messageListeners.delete(listener);
    }
  }

  finishFirstOpen(): void {
    this.releaseFirstOpen?.();
  }
}

class SharedRestartNativeMidiAccess {
  readonly inputs: Map<string, SharedRestartNativeMidiInput>;
  private readonly stateListeners = new Set<EventListener>();

  constructor(input: SharedRestartNativeMidiInput) {
    this.inputs = new Map([[input.id, input]]);
  }

  addEventListener(type: "statechange", listener: EventListener): void {
    if (type === "statechange") {
      this.stateListeners.add(listener);
    }
  }

  removeEventListener(type: "statechange", listener: EventListener): void {
    if (type === "statechange") {
      this.stateListeners.delete(listener);
    }
  }
}

class ToggleSubscribeFailureMidiInput extends FakeMidiInputHandle {
  private shouldFail = true;

  allowSubscriptions(): void {
    this.shouldFail = false;
  }

  override subscribeToMessages(listener: MidiMessageListener): Unsubscribe {
    if (this.shouldFail) {
      throw new Error("Could not install the native MIDI listener");
    }
    return super.subscribeToMessages(listener);
  }
}

class DeferredClearRepository extends MemorySettingsRepository {
  private releaseClear: (() => void) | null = null;
  private markClearStarted: (() => void) | null = null;
  private readonly clearGate = new Promise<void>((resolve) => {
    this.releaseClear = resolve;
  });
  readonly clearStarted = new Promise<void>((resolve) => {
    this.markClearStarted = resolve;
  });

  override async clearMidiInputPreference(): Promise<void> {
    this.markClearStarted?.();
    await this.clearGate;
    await super.clearMidiInputPreference();
  }

  finishClear(): void {
    this.releaseClear?.();
  }
}

function nuxInput(id = "nux-1"): FakeMidiInputHandle {
  return new FakeMidiInputHandle({
    id,
    name: "NUX NPK-10",
    manufacturer: "Cherub Technology",
  });
}

function createHarness(options?: {
  readonly permission?: "granted" | "prompt" | "denied";
  readonly inputs?: readonly FakeMidiInputHandle[];
  readonly repository?: SettingsRepository;
}) {
  const access = new FakeMidiAccessHandle(options?.inputs ?? [nuxInput()]);
  const gateway = new FakeMidiGateway({
    access,
    permission: {
      state: options?.permission ?? "prompt",
      querySupported: true,
    },
  });
  const repository = options?.repository ?? new MemorySettingsRepository();
  const clock = new ManualClock();
  const frames = new ManualFrameScheduler();
  const controller = new MidiController(gateway, repository, clock, frames);
  return { access, gateway, repository, clock, frames, controller };
}

describe("MidiController", () => {
  it("reports unsupported browsers without requesting access", async () => {
    const gateway = new FakeMidiGateway({
      capability: {
        status: "unsupported",
        supported: false,
        secureContext: true,
      },
    });
    const controller = new MidiController(gateway, new MemorySettingsRepository());

    await controller.initialize();

    expect(controller.getSnapshot().status).toBe("unsupported");
    expect(gateway.requestCount).toBe(0);
  });

  it("waits for an explicit gesture, then opens and remembers the NUX", async () => {
    const { controller, gateway, repository, access } = createHarness();

    await controller.initialize();
    expect(controller.getSnapshot().status).toBe("permission-required");
    expect(gateway.requestCount).toBe(0);

    await controller.connect();

    const snapshot = controller.getSnapshot();
    expect(snapshot.status).toBe("connected");
    expect(snapshot.activeInput).toMatchObject({ id: "nux-1", isNuxNpk10: true });
    expect(access.getInput("nux-1")?.openCount).toBe(1);
    await expect(repository.getMidiInputPreference()).resolves.toMatchObject({
      id: "nux-1",
      name: "NUX NPK-10",
    });
  });

  it("manually selects, persists and restores a generic Digital Piano identity", async () => {
    const repository = new MemorySettingsRepository();
    const otherInput = new FakeMidiInputHandle({
      id: "other-1",
      name: "Controller Keyboard",
      manufacturer: "Acme",
    });
    const digitalPiano = new FakeMidiInputHandle({
      id: "dream-1",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    const firstHarness = createHarness({
      inputs: [otherInput, digitalPiano],
      repository,
    });

    await firstHarness.controller.initialize();
    await firstHarness.controller.connect();

    expect(firstHarness.controller.getSnapshot()).toMatchObject({
      status: "ready",
      activeInput: null,
    });
    expect(digitalPiano.openCount).toBe(0);

    await firstHarness.controller.selectInput("dream-1");

    expect(firstHarness.controller.getSnapshot()).toMatchObject({
      status: "connected",
      activeInput: {
        id: "dream-1",
        name: "Digital Piano",
        manufacturer: "DREAM S.A.S.",
        isNuxNpk10: false,
      },
    });
    await expect(repository.getMidiInputPreference()).resolves.toMatchObject({
      id: "dream-1",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
      identityKey: "dream s a s::digital piano",
      lastSeenAt: expect.any(Number),
    });

    await firstHarness.controller.stop();

    const returnedOtherInput = new FakeMidiInputHandle({
      id: "other-2",
      name: "Controller Keyboard",
      manufacturer: "Acme",
    });
    const returnedDigitalPiano = new FakeMidiInputHandle({
      id: "dream-2",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    const restartedHarness = createHarness({
      permission: "granted",
      inputs: [returnedOtherInput, returnedDigitalPiano],
      repository,
    });

    await restartedHarness.controller.initialize();

    expect(restartedHarness.controller.getSnapshot()).toMatchObject({
      status: "connected",
      activeInput: {
        id: "dream-2",
        name: "Digital Piano",
        manufacturer: "DREAM S.A.S.",
        isNuxNpk10: false,
      },
    });
    expect(returnedOtherInput.openCount).toBe(0);
    expect(returnedDigitalPiano.openCount).toBe(1);
    await expect(repository.getMidiInputPreference()).resolves.toMatchObject({
      id: "dream-2",
      identityKey: "dream s a s::digital piano",
    });
  });

  it("stays opening with no listener until a connected closed port really opens", async () => {
    const digitalPiano = new DeferredOpenMidiInput({
      id: "dream-deferred",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
      state: "connected",
      connection: "closed",
    });
    const through = new FakeMidiInputHandle({ id: "through", name: "Midi Through Port-0" });
    const { controller, repository } = createHarness({ inputs: [through, digitalPiano] });
    await controller.initialize();
    await controller.connect();

    const selecting = controller.selectInput(digitalPiano.id);
    await digitalPiano.openStarted;

    expect(digitalPiano.descriptor).toMatchObject({
      state: "connected",
      connection: "pending",
    });
    expect(digitalPiano.openCount).toBe(1);
    expect(digitalPiano.listenerCount).toBe(0);
    expect(controller.getSnapshot()).toMatchObject({
      status: "opening",
      activeInput: null,
      listenerActive: false,
    });
    await expect(repository.getMidiInputPreference()).resolves.toBeNull();

    digitalPiano.finishOpen();
    await selecting;

    expect(digitalPiano.descriptor.connection).toBe("open");
    expect(digitalPiano.listenerCount).toBe(1);
    expect(digitalPiano.subscribeCount).toBe(1);
    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      listenerActive: true,
      activeInput: {
        id: "dream-deferred",
        state: "connected",
        connection: "open",
      },
    });
  });

  it("rejects a resolved open that leaves the native port closed", async () => {
    const digitalPiano = new FakeMidiInputHandle({
      id: "dream-still-closed",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
      state: "connected",
      connection: "closed",
      openResultConnection: "closed",
    });
    const through = new FakeMidiInputHandle({ id: "through", name: "Midi Through Port-0" });
    const { controller, repository } = createHarness({ inputs: [through, digitalPiano] });
    await controller.initialize();
    await controller.connect();

    await controller.selectInput(digitalPiano.id);

    expect(digitalPiano.openCount).toBe(1);
    expect(digitalPiano.listenerCount).toBe(0);
    expect(digitalPiano.subscribeCount).toBe(0);
    expect(controller.getSnapshot()).toMatchObject({
      status: "error",
      activeInput: null,
      listenerActive: false,
      error: { code: "MIDI_INPUT_OPEN_FAILED" },
    });
    expect(controller.getSnapshot().status).not.toBe("connected");
    await expect(repository.getMidiInputPreference()).resolves.toBeNull();
  });

  it("can retry an open failure without retaining an operational listener", async () => {
    const digitalPiano = new FakeMidiInputHandle({
      id: "dream-retry",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
      openError: new DOMException("Port busy", "InvalidAccessError"),
    });
    const through = new FakeMidiInputHandle({ id: "through", name: "Midi Through Port-0" });
    const { controller } = createHarness({ inputs: [through, digitalPiano] });
    await controller.initialize();
    await controller.connect();

    await controller.selectInput(digitalPiano.id);
    expect(controller.getSnapshot()).toMatchObject({
      status: "error",
      activeInput: null,
      listenerActive: false,
    });
    expect(digitalPiano.listenerCount).toBe(0);

    digitalPiano.setOpenError();
    await controller.selectInput(digitalPiano.id);

    expect(digitalPiano.openCount).toBe(2);
    expect(digitalPiano.listenerCount).toBe(1);
    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      listenerActive: true,
      activeInput: { id: "dream-retry", connection: "open" },
    });
  });

  it("cleans up a listener-install failure and allows a deterministic retry", async () => {
    const digitalPiano = new ToggleSubscribeFailureMidiInput({
      id: "dream-listener-failure",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    const through = new FakeMidiInputHandle({ id: "through", name: "Midi Through Port-0" });
    const { controller } = createHarness({ inputs: [through, digitalPiano] });
    await controller.initialize();
    await controller.connect();

    await controller.selectInput(digitalPiano.id);

    expect(controller.getSnapshot()).toMatchObject({
      status: "error",
      activeInput: null,
      listenerActive: false,
    });
    expect(digitalPiano.descriptor.connection).toBe("closed");
    expect(digitalPiano.listenerCount).toBe(0);
    expect(digitalPiano.closeCount).toBe(1);

    digitalPiano.allowSubscriptions();
    await controller.selectInput(digitalPiano.id);

    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      listenerActive: true,
      activeInput: { id: "dream-listener-failure", connection: "open" },
    });
    expect(digitalPiano.listenerCount).toBe(1);
  });

  it("delivers notes, a chord and sustain exactly once after confirmed opening", async () => {
    const digitalPiano = new FakeMidiInputHandle({
      id: "dream-pipeline",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
      state: "connected",
      connection: "closed",
    });
    const { access, controller, frames } = createHarness({ inputs: [digitalPiano] });
    const events = vi.fn();
    controller.subscribeToEvents(events);
    await controller.initialize();
    await controller.connect();

    access.emit(digitalPiano.id, [0x90, 60, 70], 100);
    frames.flush(101);
    expect(events).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().lastNote).toMatchObject({
      noteName: "C4",
      noteNumber: 60,
      velocity: 70,
    });

    access.emit(digitalPiano.id, [0x80, 60, 0], 102);
    access.emit(digitalPiano.id, [0x90, 60, 80], 103);
    access.emit(digitalPiano.id, [0x90, 64, 81], 104);
    access.emit(digitalPiano.id, [0x90, 67, 82], 105);
    frames.flush(106);
    expect(controller.getSnapshot().pressedNotes.map((note) => note.noteNumber)).toEqual([
      60, 64, 67,
    ]);

    access.emit(digitalPiano.id, [0xb0, 64, 127], 107);
    access.emit(digitalPiano.id, [0x80, 60, 0], 108);
    access.emit(digitalPiano.id, [0x80, 64, 0], 109);
    access.emit(digitalPiano.id, [0x80, 67, 0], 110);
    frames.flush(111);
    expect(controller.getSnapshot().pressedNotes).toEqual([]);
    expect(controller.getSnapshot().soundingNotes.map((note) => note.noteNumber)).toEqual([
      60, 64, 67,
    ]);

    access.emit(digitalPiano.id, [0xb0, 64, 0], 112);
    frames.flush(113);
    expect(controller.getSnapshot().soundingNotes).toEqual([]);
    expect(events).toHaveBeenCalledTimes(10);
  });

  it("forgets during pending open without allowing the stale promise to reconnect", async () => {
    const digitalPiano = new DeferredOpenMidiInput({
      id: "dream-forget-pending",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    const through = new FakeMidiInputHandle({ id: "through", name: "Midi Through Port-0" });
    const { controller, repository } = createHarness({ inputs: [through, digitalPiano] });
    const events = vi.fn();
    controller.subscribeToEvents(events);
    await controller.initialize();
    await controller.connect();

    const selecting = controller.selectInput(digitalPiano.id);
    await digitalPiano.openStarted;
    await controller.forgetInput();
    expect(controller.getSnapshot()).toMatchObject({
      status: "ready",
      activeInput: null,
      preferredInput: null,
      listenerActive: false,
    });

    digitalPiano.finishOpen();
    await selecting;
    await waitFor(() => expect(digitalPiano.descriptor.connection).toBe("closed"));

    expect(controller.getSnapshot()).toMatchObject({
      status: "ready",
      activeInput: null,
      preferredInput: null,
      listenerActive: false,
    });
    expect(digitalPiano.listenerCount).toBe(0);
    expect(digitalPiano.descriptor.connection).toBe("closed");
    digitalPiano.forceEmit([0x90, 60, 70], 100);
    expect(events).not.toHaveBeenCalled();
    await expect(repository.getMidiInputPreference()).resolves.toBeNull();
    await expect(repository.getMidiAutoSelectionSuppressed()).resolves.toBe(true);
  });

  it("closes and fully detaches an actively listening input when it is forgotten", async () => {
    const { access, controller, frames, repository } = createHarness();
    const input = access.getInput("nux-1");
    await controller.initialize();
    await controller.connect();

    access.emit("nux-1", [0x90, 60, 80], 100);
    access.emit("nux-1", [0xb0, 64, 127], 101);
    access.emit("nux-1", [0x80, 60, 0], 102);
    frames.flush(103);
    expect(controller.getSnapshot()).toMatchObject({
      eventCount: 3,
      pedal: { engaged: true },
      pressedNotes: [],
    });
    expect(controller.getSnapshot().soundingNotes).toHaveLength(1);

    await controller.forgetInput();

    expect(controller.getSnapshot()).toMatchObject({
      status: "ready",
      preferredInput: null,
      selectedInput: null,
      activeInput: null,
      listenerActive: false,
      lastNote: null,
      eventCount: 0,
      pedal: { engaged: false, value: 0, channel: null },
      pressedNotes: [],
      soundingNotes: [],
      inputs: [{ id: "nux-1", connection: "closed" }],
    });
    expect(input?.closeCount).toBe(1);
    expect(input?.unsubscribeCount).toBe(1);
    expect(input?.listenerCount).toBe(0);
    expect(controller.getPerformanceStateSnapshot().channels[0]).toMatchObject({
      sustainEngaged: false,
      pressedNotes: new Set(),
      soundingNotes: new Set(),
    });
    input?.forceEmit([0x90, 62, 99], 104);
    frames.flush(105);
    expect(controller.getSnapshot().eventCount).toBe(0);
    await expect(repository.getMidiInputPreference()).resolves.toBeNull();
    await expect(repository.getMidiAutoSelectionSuppressed()).resolves.toBe(true);
  });

  it("replaces a hot-plugged native instance even when the browser reuses its id", async () => {
    const firstInstance = new FakeMidiInputHandle({
      id: "stable-browser-id",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    const { access, controller, frames } = createHarness({ inputs: [firstInstance] });
    const events = vi.fn();
    controller.subscribeToEvents(events);
    await controller.initialize();
    await controller.connect();
    expect(firstInstance.listenerCount).toBe(1);

    access.disconnectInput(firstInstance.id);
    await waitFor(() => expect(controller.getSnapshot().status).toBe("disconnected"));
    expect(firstInstance.listenerCount).toBe(0);
    const secondInstance = new FakeMidiInputHandle({
      id: "stable-browser-id",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    access.connectInput(secondInstance);
    await waitFor(() => expect(controller.getSnapshot().status).toBe("connected"));

    await controller.selectInput(secondInstance.id);
    await controller.selectInput(secondInstance.id);
    await controller.refresh();

    expect(secondInstance.openCount).toBe(1);
    expect(secondInstance.subscribeCount).toBe(1);
    expect(secondInstance.listenerCount).toBe(1);
    firstInstance.forceEmit([0x90, 60, 60], 100);
    expect(events).not.toHaveBeenCalled();
    access.emit(secondInstance.id, [0x90, 64, 71], 101);
    expect(events).toHaveBeenCalledOnce();
    frames.flush(102);
    expect(controller.getSnapshot().lastNote?.noteName).toBe("E4");
  });

  it("switches to a same-id native replacement while the previous open is pending", async () => {
    const firstInstance = new DeferredOpenMidiInput({
      id: "reused-pending-id",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    const through = new FakeMidiInputHandle({
      id: "through-pending-replacement",
      name: "Midi Through Port-0",
    });
    const { access, controller, frames } = createHarness({
      inputs: [through, firstInstance],
    });
    const events = vi.fn();
    controller.subscribeToEvents(events);
    await controller.initialize();
    await controller.connect();

    const selectingFirst = controller.selectInput(firstInstance.id);
    await firstInstance.openStarted;
    const replacement = new FakeMidiInputHandle({
      id: firstInstance.id,
      name: firstInstance.name,
      manufacturer: firstInstance.manufacturer,
    });
    access.connectInput(replacement);

    await waitFor(() => expect(replacement.openCount).toBe(1));
    await waitFor(() => expect(controller.getSnapshot().status).toBe("connected"));
    firstInstance.finishOpen();
    await selectingFirst;
    await waitFor(() => expect(firstInstance.descriptor.connection).toBe("closed"));

    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      listenerActive: true,
      activeInput: { id: replacement.id, connection: "open" },
    });
    expect(firstInstance.listenerCount).toBe(0);
    expect(firstInstance.descriptor.connection).toBe("closed");
    expect(replacement.listenerCount).toBe(1);
    firstInstance.forceEmit([0x90, 60, 99], 100);
    expect(events).not.toHaveBeenCalled();
    access.emit(replacement.id, [0x90, 62, 72], 101);
    expect(events).toHaveBeenCalledOnce();
    frames.flush(102);
    expect(controller.getSnapshot().lastNote?.noteName).toBe("D4");
  });

  it("keeps B active when open A resolves after a later manual selection", async () => {
    const inputA = new DeferredOpenMidiInput({ id: "piano-a", name: "Piano A" });
    const inputB = new DeferredOpenMidiInput({ id: "piano-b", name: "Piano B" });
    const { controller } = createHarness({ inputs: [inputA, inputB] });
    await controller.initialize();
    await controller.connect();

    const selectingA = controller.selectInput(inputA.id);
    await inputA.openStarted;
    const selectingB = controller.selectInput(inputB.id);
    await inputB.openStarted;
    inputB.finishOpen();
    await selectingB;
    inputA.finishOpen();
    await selectingA;
    await waitFor(() => expect(inputA.descriptor.connection).toBe("closed"));

    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      listenerActive: true,
      activeInput: { id: "piano-b", connection: "open" },
    });
    expect(inputA.listenerCount).toBe(0);
    expect(inputA.descriptor.connection).toBe("closed");
    expect(inputB.listenerCount).toBe(1);
  });

  it("does not let an older selection regain priority after awaiting a previous close", async () => {
    const previous = new DeferredCloseMidiInput({
      id: "previous-nux",
      name: "NUX NPK-10",
      manufacturer: "Cherub Technology",
    });
    const inputA = new FakeMidiInputHandle({ id: "piano-a", name: "Piano A" });
    const inputB = new FakeMidiInputHandle({ id: "piano-b", name: "Piano B" });
    const { controller } = createHarness({ inputs: [previous, inputA, inputB] });
    await controller.initialize();
    await controller.connect();

    const selectingA = controller.selectInput(inputA.id);
    await previous.closeStarted;
    const selectingB = controller.selectInput(inputB.id);
    previous.finishClose();
    await Promise.all([selectingA, selectingB]);

    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      listenerActive: true,
      activeInput: { id: "piano-b" },
    });
    expect(inputA.openCount).toBe(0);
    expect(inputA.listenerCount).toBe(0);
    expect(inputB.listenerCount).toBe(1);
  });

  it("never listens when the USB disconnects while open is pending", async () => {
    const digitalPiano = new DeferredOpenMidiInput({
      id: "dream-unplug-opening",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    const through = new FakeMidiInputHandle({ id: "through", name: "Midi Through Port-0" });
    const { access, controller, repository } = createHarness({ inputs: [through, digitalPiano] });
    await controller.initialize();
    await controller.connect();

    const selecting = controller.selectInput(digitalPiano.id);
    await digitalPiano.openStarted;
    access.disconnectInput(digitalPiano.id);
    digitalPiano.finishOpen();
    await selecting;
    await waitFor(() => expect(controller.getSnapshot().status).not.toBe("opening"));

    expect(controller.getSnapshot().status).not.toBe("connected");
    expect(controller.getSnapshot()).toMatchObject({
      activeInput: null,
      listenerActive: false,
    });
    expect(digitalPiano.listenerCount).toBe(0);
    await expect(repository.getMidiInputPreference()).resolves.toBeNull();
  });

  it("gives a later manual selection priority over an auto-restore in flight", async () => {
    const inputA = new DeferredOpenMidiInput({
      id: "remembered-a",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    const inputB = new FakeMidiInputHandle({ id: "manual-b", name: "Piano B" });
    const repository = new MemorySettingsRepository({
      id: inputA.id,
      name: inputA.name,
      manufacturer: inputA.manufacturer,
      identityKey: getMidiDeviceIdentityKey(inputA.descriptor),
      lastSeenAt: 1,
    });
    const { controller } = createHarness({
      permission: "granted",
      inputs: [inputA, inputB],
      repository,
    });

    const initializing = controller.initialize();
    await inputA.openStarted;
    const selectingB = controller.selectInput(inputB.id);
    await selectingB;
    inputA.finishOpen();
    await initializing;

    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      listenerActive: true,
      activeInput: { id: "manual-b" },
    });
    expect(inputA.listenerCount).toBe(0);
    expect(inputB.listenerCount).toBe(1);
    await expect(repository.getMidiInputPreference()).resolves.toMatchObject({ id: "manual-b" });
  });

  it("does not let a never-settling auto-open block B or its later disconnect", async () => {
    const inputA = new DeferredOpenMidiInput({
      id: "remembered-never-opens",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    const inputB = new FakeMidiInputHandle({ id: "manual-operational", name: "Piano B" });
    const repository = new MemorySettingsRepository({
      id: inputA.id,
      name: inputA.name,
      manufacturer: inputA.manufacturer,
      identityKey: getMidiDeviceIdentityKey(inputA.descriptor),
      lastSeenAt: 1,
    });
    const { access, controller } = createHarness({
      permission: "granted",
      inputs: [inputA, inputB],
      repository,
    });

    const initializing = controller.initialize();
    await inputA.openStarted;
    await controller.selectInput(inputB.id);
    await initializing;

    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      listenerActive: true,
      activeInput: { id: inputB.id, connection: "open" },
    });
    expect(inputA.closeCount).toBe(1);
    expect(inputA.listenerCount).toBe(0);

    access.disconnectInput(inputB.id);
    await waitFor(() => expect(controller.getSnapshot().status).toBe("disconnected"));

    expect(controller.getSnapshot()).toMatchObject({
      activeInput: null,
      listenerActive: false,
    });
    expect(inputB.listenerCount).toBe(0);
  });

  it("cancels and closes every pending opening when forgetting A then B", async () => {
    const inputA = new DeferredOpenMidiInput({ id: "pending-a", name: "Piano A" });
    const inputB = new DeferredOpenMidiInput({ id: "pending-b", name: "Piano B" });
    const { controller, repository } = createHarness({ inputs: [inputA, inputB] });
    await controller.initialize();
    await controller.connect();

    const selectingA = controller.selectInput(inputA.id);
    await inputA.openStarted;
    const selectingB = controller.selectInput(inputB.id);
    await inputB.openStarted;
    const forgetting = controller.forgetInput();

    await Promise.all([selectingA, selectingB, forgetting]);

    expect(controller.getSnapshot()).toMatchObject({
      status: "ready",
      preferredInput: null,
      selectedInput: null,
      activeInput: null,
      listenerActive: false,
    });
    expect(inputA.closeCount).toBe(1);
    expect(inputB.closeCount).toBe(1);
    expect(inputA.listenerCount).toBe(0);
    expect(inputB.listenerCount).toBe(0);
    await expect(repository.getMidiInputPreference()).resolves.toBeNull();
    await expect(repository.getMidiAutoSelectionSuppressed()).resolves.toBe(true);
  });

  it("keeps the event stream synchronous while batching diagnostic renders", async () => {
    const { controller, access, clock, frames } = createHarness();
    await controller.initialize();
    await controller.connect();
    const events = vi.fn();
    controller.subscribeToEvents(events);

    clock.value = 105;
    access.emit("nux-1", [0x90, 60, 87], 100);

    expect(events).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().eventCount).toBe(0);
    const performanceState = controller.getPerformanceStateSnapshot();
    expect(performanceState.channels[0]?.pressedNotes).toEqual(new Set([60]));
    expect(performanceState.channels[0]?.soundingNotes).toEqual(new Set([60]));
    expect(controller.getPerformanceStateSnapshot()).not.toBe(performanceState);
    expect(controller.getPerformanceStateSnapshot().channels[0]?.pressedNotes).not.toBe(
      performanceState.channels[0]?.pressedNotes,
    );
    frames.flush(108);

    expect(controller.getSnapshot()).toMatchObject({
      eventCount: 1,
      lastNote: {
        noteName: "C4",
        noteNumber: 60,
        velocity: 87,
        channel: 1,
      },
      metrics: {
        deliveryMs: 5,
        averageDeliveryMs: 5,
        peakDeliveryMs: 5,
        visualResponseMs: 8,
      },
    });
  });

  it("isolates event subscribers so one failure cannot drop MIDI or diagnostics", async () => {
    const { controller, access, frames } = createHarness();
    await controller.initialize();
    await controller.connect();
    const failingSubscriber = vi.fn(() => {
      throw new Error("Consumer failure");
    });
    const healthySubscriber = vi.fn();
    controller.subscribeToEvents(failingSubscriber);
    controller.subscribeToEvents(healthySubscriber);

    access.emit("nux-1", [0x90, 60, 87], 100);
    frames.flush(101);

    expect(failingSubscriber).toHaveBeenCalledOnce();
    expect(healthySubscriber).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().lastNote?.noteName).toBe("C4");
  });

  it("tracks physical release separately from notes sustained by CC64", async () => {
    const { controller, access, clock, frames } = createHarness();
    await controller.initialize();
    await controller.connect();

    access.emit("nux-1", [0x90, 60, 87], 100);
    access.emit("nux-1", [0xb0, 64, 127], 101);
    access.emit("nux-1", [0x80, 60, 42], 102);
    clock.value = 104;
    frames.flush(105);

    expect(controller.getSnapshot().pedal).toMatchObject({ engaged: true, value: 127 });
    expect(controller.getSnapshot().pressedNotes).toHaveLength(0);
    expect(controller.getSnapshot().soundingNotes).toHaveLength(1);

    access.emit("nux-1", [0xb0, 64, 0], 106);
    frames.flush(107);

    expect(controller.getSnapshot().pedal.engaged).toBe(false);
    expect(controller.getSnapshot().soundingNotes).toHaveLength(0);
  });

  it("maps permission denial to an actionable state", async () => {
    const { controller, gateway } = createHarness();
    gateway.setRequestError(new DOMException("Denied", "NotAllowedError"));
    await controller.initialize();

    await controller.connect();

    expect(controller.getSnapshot().status).toBe("permission-denied");
    expect(controller.getSnapshot().error?.code).toBe("MIDI_PERMISSION_DENIED");
  });

  it("reports permission granted with no available inputs", async () => {
    const { controller } = createHarness({ permission: "granted", inputs: [] });

    await controller.initialize();

    expect(controller.getSnapshot().status).toBe("no-inputs");
    expect(controller.getSnapshot().inputs).toHaveLength(0);
  });

  it("restores a remembered input by identity when its browser id changes", async () => {
    const input = nuxInput("new-browser-id");
    const repository = new MemorySettingsRepository({
      id: "old-browser-id",
      name: input.name,
      manufacturer: input.manufacturer,
      identityKey: getMidiDeviceIdentityKey(input),
      lastSeenAt: 1,
    });
    const { controller } = createHarness({
      permission: "granted",
      inputs: [input],
      repository,
    });

    await controller.initialize();

    expect(controller.getSnapshot().status).toBe("connected");
    expect(controller.getSnapshot().activeInput?.id).toBe("new-browser-id");
    await expect(repository.getMidiInputPreference()).resolves.toMatchObject({
      id: "new-browser-id",
    });
  });

  it("does not choose silently when a remembered identity is ambiguous", async () => {
    const first = nuxInput("nux-a");
    const second = nuxInput("nux-b");
    const repository = new MemorySettingsRepository({
      id: "old-id",
      name: first.name,
      manufacturer: first.manufacturer,
      identityKey: getMidiDeviceIdentityKey(first),
      lastSeenAt: 1,
    });
    const { controller } = createHarness({
      permission: "granted",
      inputs: [first, second],
      repository,
    });

    await controller.initialize();

    expect(controller.getSnapshot().status).toBe("disconnected");
    expect(controller.getSnapshot().activeInput).toBeNull();
    expect(first.openCount).toBe(0);
    expect(second.openCount).toBe(0);
  });

  it("does not reconnect an anonymous input by an empty fallback identity", async () => {
    const anonymous = new FakeMidiInputHandle({ id: "new-anonymous" });
    const repository = new MemorySettingsRepository({
      id: "old-anonymous",
      name: "",
      manufacturer: "",
      identityKey: "::",
      lastSeenAt: 1,
    });
    const { controller } = createHarness({
      permission: "granted",
      inputs: [anonymous],
      repository,
    });

    await controller.initialize();

    expect(controller.getSnapshot().status).toBe("disconnected");
    expect(controller.getSnapshot().activeInput).toBeNull();
    expect(anonymous.openCount).toBe(0);
  });

  it("marks readings historical on unplug and reconnects the remembered identity", async () => {
    const { controller, access, frames } = createHarness();
    await controller.initialize();
    await controller.connect();
    access.emit("nux-1", [0x90, 64, 90], 100);
    frames.flush(101);

    access.disconnectInput("nux-1");
    await waitFor(() => expect(controller.getSnapshot().status).toBe("disconnected"));
    expect(controller.getSnapshot().readingIsHistorical).toBe(true);

    access.connectInput(nuxInput("nux-new"));
    await waitFor(() => expect(controller.getSnapshot().status).toBe("connected"));
    expect(controller.getSnapshot().activeInput?.id).toBe("nux-new");
    expect(controller.getSnapshot().readingIsHistorical).toBe(true);

    access.emit("nux-new", [0x90, 67, 80], 102);
    frames.flush(103);
    expect(controller.getSnapshot().readingIsHistorical).toBe(false);
  });

  it("does not immediately reselect the same input after it is forgotten", async () => {
    const { controller, access, repository } = createHarness();
    await controller.initialize();
    await controller.connect();
    const input = access.getInput("nux-1");

    await controller.forgetInput();
    expect(controller.getSnapshot()).toMatchObject({
      status: "ready",
      activeInput: null,
      listenerActive: false,
      inputs: [{ id: "nux-1", connection: "closed" }],
    });
    expect(input?.listenerCount).toBe(0);
    // Real browsers can announce the close() above as a MIDI statechange.
    access.emitStateChange();
    await waitFor(() => expect(controller.getSnapshot().status).toBe("ready"));

    expect(controller.getSnapshot().activeInput).toBeNull();
    expect(input?.openCount).toBe(1);
    await expect(repository.getMidiInputPreference()).resolves.toBeNull();

    await controller.selectInput("nux-1");
    expect(controller.getSnapshot().status).toBe("connected");
    expect(input?.openCount).toBe(2);
  });

  it("persists the decision not to auto-select after forgetting an input", async () => {
    const repository = new MemorySettingsRepository();
    const firstHarness = createHarness({ repository });
    await firstHarness.controller.initialize();
    await firstHarness.controller.connect();
    await firstHarness.controller.forgetInput();
    await firstHarness.controller.stop();

    const returnedInput = nuxInput("nux-returned");
    const secondHarness = createHarness({
      permission: "granted",
      inputs: [returnedInput],
      repository,
    });
    await secondHarness.controller.initialize();

    expect(secondHarness.controller.getSnapshot().status).toBe("ready");
    expect(returnedInput.openCount).toBe(0);

    await secondHarness.controller.selectInput(returnedInput.id);
    expect(secondHarness.controller.getSnapshot().status).toBe("connected");
    await expect(repository.getMidiAutoSelectionSuppressed()).resolves.toBe(false);
  });

  it("reopens an active port when a state change reports it physically closed", async () => {
    const { controller, access } = createHarness();
    await controller.initialize();
    await controller.connect();
    const input = access.getInput("nux-1");

    input?.setConnection("closed");
    access.emitStateChange();

    await waitFor(() => expect(input?.openCount).toBe(2));
    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      activeInput: { id: "nux-1", connection: "open" },
    });
  });

  it("keeps stale request failures from overwriting a restarted lifecycle", async () => {
    const access = new FakeMidiAccessHandle([nuxInput()]);
    const gateway = new DeferredRequestGateway(access);
    const controller = new MidiController(gateway, new MemorySettingsRepository());
    await controller.initialize();

    const staleConnect = controller.connect();
    await gateway.requestStarted;
    const stopping = controller.stop();
    const restarting = controller.initialize();

    await Promise.all([stopping, restarting]);
    expect(controller.getSnapshot().status).toBe("permission-required");
    expect(controller.getSnapshot().error).toBeNull();

    gateway.rejectFirst(new DOMException("Old rejection", "NotAllowedError"));
    await staleConnect;
    expect(controller.getSnapshot().status).toBe("permission-required");

    await Promise.all([controller.connect(), controller.connect()]);
    expect(gateway.requestCount).toBe(2);
    expect(controller.getSnapshot().status).toBe("connected");
  });

  it("finishes old teardown before opening access for a restarted lifecycle", async () => {
    const oldInput = new DeferredCloseMidiInput({
      id: "old-nux",
      name: "NUX NPK-10",
      manufacturer: "Cherub Technology",
    });
    const oldAccess = new FakeMidiAccessHandle([oldInput]);
    const gateway = new FakeMidiGateway({ access: oldAccess });
    const controller = new MidiController(gateway, new MemorySettingsRepository());
    await controller.initialize();
    await controller.connect();

    const stopping = controller.stop();
    await oldInput.closeStarted;
    const newInput = nuxInput("new-nux");
    gateway.setAccess(new FakeMidiAccessHandle([newInput]));
    gateway.setPermission({ state: "granted", querySupported: true });
    const restarting = controller.initialize();
    oldInput.finishClose();

    await Promise.all([stopping, restarting]);
    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      activeInput: { id: "new-nux" },
    });
    expect(newInput.closeCount).toBe(0);
  });

  it("does not let a late old wrapper close the shared native port after restart", async () => {
    const nativeInput = new SharedRestartNativeMidiInput();
    const nativeAccess = new SharedRestartNativeMidiAccess(nativeInput);
    const gateway = new WebMidiGateway(() => ({
      secureContext: true,
      navigator: {
        permissions: {
          query: async () => ({ state: "granted" }),
        },
        requestMIDIAccess: async () => nativeAccess,
      },
    }));
    const controller = new MidiController(gateway, new MemorySettingsRepository());

    const firstInitialization = controller.initialize();
    await nativeInput.firstOpenStarted;
    await controller.stop();
    await firstInitialization;

    await controller.initialize();
    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      listenerActive: true,
      activeInput: { id: nativeInput.id, connection: "open" },
    });
    expect(nativeInput.openCount).toBe(2);
    expect(nativeInput.listenerCount).toBe(1);
    const closeCountBeforeLateResolution = nativeInput.closeCount;

    nativeInput.finishFirstOpen();
    await nativeInput.firstOpenCompleted;
    await new Promise<void>((resolve) => {
      globalThis.setTimeout(resolve, 0);
    });

    expect(nativeInput.closeCount).toBe(closeCountBeforeLateResolution);
    expect(nativeInput.connection).toBe("open");
    expect(nativeInput.listenerCount).toBe(1);
    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      listenerActive: true,
      activeInput: { id: nativeInput.id, connection: "open" },
    });
  });

  it("waits for a pending preference mutation before a restarted lifecycle reads it", async () => {
    const repository = new DeferredClearRepository();
    const { controller, gateway } = createHarness({ repository });
    await controller.initialize();
    await controller.connect();

    const forgetting = controller.forgetInput();
    await repository.clearStarted;
    await controller.stop();
    gateway.setAccess(new FakeMidiAccessHandle([nuxInput("nux-after-clear")]));
    gateway.setPermission({ state: "granted", querySupported: true });
    const restarting = controller.initialize();
    expect(controller.getSnapshot().status).toBe("checking");

    repository.finishClear();
    await Promise.all([forgetting, restarting]);

    expect(controller.getSnapshot().status).toBe("ready");
    expect(controller.getSnapshot().activeInput).toBeNull();
  });

  it("clears diagnostics when the user switches to a different input", async () => {
    const first = new FakeMidiInputHandle({ id: "first", name: "Keyboard A" });
    const second = new FakeMidiInputHandle({ id: "second", name: "Keyboard B" });
    const { controller, access, frames } = createHarness({ inputs: [first, second] });
    await controller.initialize();
    await controller.connect();
    await controller.selectInput("first");
    access.emit("first", [0x90, 60, 90], 100);
    frames.flush(101);
    expect(controller.getSnapshot().lastNote?.noteName).toBe("C4");

    await controller.selectInput("second");

    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      activeInput: { id: "second" },
      lastNote: null,
      recentEvents: [],
      eventCount: 0,
      metrics: { deliveryMs: null, averageDeliveryMs: null },
    });
  });

  it("resets the visible sustain state on CC121 and System Reset", async () => {
    const { controller, access, frames } = createHarness();
    await controller.initialize();
    await controller.connect();

    access.emit("nux-1", [0xb0, 64, 127], 100);
    frames.flush(101);
    expect(controller.getSnapshot().pedal.engaged).toBe(true);
    access.emit("nux-1", [0xb0, 121, 0], 102);
    frames.flush(103);
    expect(controller.getSnapshot().pedal).toEqual({
      engaged: false,
      value: 0,
      channel: null,
    });

    access.emit("nux-1", [0xb0, 64, 127], 104);
    frames.flush(105);
    access.emit("nux-1", [0xff], 106);
    frames.flush(107);
    expect(controller.getSnapshot().pedal.engaged).toBe(false);
  });

  it("does not open another input when the previous connected port fails to close", async () => {
    const first = new FakeMidiInputHandle({ id: "first", name: "Keyboard A" });
    const second = new FakeMidiInputHandle({ id: "second", name: "Keyboard B" });
    const { controller } = createHarness({ inputs: [first, second] });
    await controller.initialize();
    await controller.connect();
    await controller.selectInput("first");
    first.setCloseError(new Error("Port busy"));

    await controller.selectInput("second");

    expect(controller.getSnapshot()).toMatchObject({
      status: "error",
      activeInput: null,
      error: { code: "MIDI_INPUT_CLOSE_FAILED" },
    });
    expect(second.openCount).toBe(0);
  });

  it("retries an orphaned pending port on reconnect while auto-selection is suppressed", async () => {
    const { controller, access } = createHarness();
    await controller.initialize();
    await controller.connect();
    const input = access.getInput("nux-1");
    input?.setCloseError(new Error("Disconnected port cannot close yet"));

    access.disconnectInput("nux-1");
    await waitFor(() => expect(controller.getSnapshot().status).toBe("disconnected"));
    await controller.forgetInput();
    input?.setCloseError();
    input?.setConnection("open");
    if (input !== null) {
      access.connectInput(input);
    }

    await waitFor(() => expect(controller.getSnapshot().status).toBe("ready"));
    expect(input?.descriptor.connection).toBe("closed");
    expect(controller.getSnapshot().activeInput).toBeNull();
  });

  it("detects permission revocation while access is active", async () => {
    const { controller, gateway } = createHarness();
    await controller.initialize();
    await controller.connect();
    gateway.setPermission({ state: "denied", querySupported: true });

    await controller.refresh();

    expect(controller.getSnapshot()).toMatchObject({
      status: "permission-denied",
      permission: { state: "denied" },
      activeInput: null,
      error: { code: "MIDI_PERMISSION_DENIED" },
    });
  });

  it("surfaces input-open errors without claiming a connection", async () => {
    const failingInput = nuxInput();
    failingInput.setOpenError(new DOMException("Busy", "InvalidAccessError"));
    const { controller } = createHarness({ inputs: [failingInput] });
    await controller.initialize();

    await controller.connect();

    expect(controller.getSnapshot().status).toBe("error");
    expect(controller.getSnapshot().activeInput).toBeNull();
    expect(controller.getSnapshot().error?.code).toBe("MIDI_INPUT_OPEN_FAILED");
  });

  it("maps permission revocation while opening an input to a repairable state", async () => {
    const input = nuxInput();
    input.setOpenError(new DOMException("Revoked", "NotAllowedError"));
    const { controller } = createHarness({ inputs: [input] });
    await controller.initialize();

    await controller.connect();

    expect(controller.getSnapshot()).toMatchObject({
      status: "permission-denied",
      permission: { state: "denied" },
      error: { code: "MIDI_PERMISSION_DENIED" },
    });
  });

  it("keeps MIDI usable when saving the selection fails", async () => {
    const repository: SettingsRepository = {
      getMidiInputPreference: async () => null,
      getMidiAutoSelectionSuppressed: async () => false,
      saveMidiInputPreference: async () => {
        throw new Error("IndexedDB unavailable");
      },
      clearMidiInputPreference: async () => undefined,
    };
    const { controller } = createHarness({ repository });
    await controller.initialize();

    await controller.connect();

    expect(controller.getSnapshot().status).toBe("connected");
    expect(controller.getSnapshot().storageWarning).toContain("no pudimos recordar");
  });

  it("warns when forgetting cannot be persisted instead of claiming durable success", async () => {
    const preference = {
      id: "nux-1",
      name: "NUX NPK-10",
      manufacturer: "Cherub Technology",
      identityKey: "cherub technology::nux npk 10",
      lastSeenAt: 1,
    };
    const repository: SettingsRepository = {
      getMidiInputPreference: async () => preference,
      getMidiAutoSelectionSuppressed: async () => false,
      saveMidiInputPreference: async () => undefined,
      clearMidiInputPreference: async () => {
        throw new Error("IndexedDB blocked");
      },
    };
    const { controller } = createHarness({ permission: "granted", repository });
    await controller.initialize();

    await controller.forgetInput();

    expect(controller.getSnapshot().activeInput).toBeNull();
    expect(controller.getSnapshot().storageWarning).toContain("puede reaparecer al recargar");
  });

  it("deduplicates concurrent permission requests", async () => {
    const { controller, gateway } = createHarness();
    await controller.initialize();

    await Promise.all([controller.connect(), controller.connect(), controller.connect()]);

    expect(gateway.requestCount).toBe(1);
  });

  it("removes message listeners when stopped", async () => {
    const { controller, access, frames } = createHarness();
    await controller.initialize();
    await controller.connect();
    access.emit("nux-1", [0x90, 60, 50], 100);
    frames.flush(101);
    expect(controller.getSnapshot().eventCount).toBe(1);
    const oldInput = access.getInput("nux-1");

    await controller.stop();
    oldInput?.forceEmit([0x90, 62, 50], 102);
    frames.flush(103);

    expect(controller.getSnapshot().eventCount).toBe(1);
    expect(oldInput?.listenerCount).toBe(0);
  });
});
