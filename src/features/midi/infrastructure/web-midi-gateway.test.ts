import { describe, expect, it, vi } from "vitest";
import { WebMidiGateway } from "@/features/midi/infrastructure/web-midi-gateway";

class BrowserInputStub extends EventTarget {
  state = "connected";
  connection = "closed";
  readonly open = vi.fn(async () => {
    this.connection = "open";
  });
  readonly close = vi.fn(async () => {
    this.connection = "closed";
  });

  constructor(
    readonly id: string,
    readonly name: string | null,
    readonly manufacturer: string | null,
  ) {
    super();
  }

  emit(data: readonly number[], timestamp: number): void {
    const event = new Event("midimessage");
    Object.defineProperties(event, {
      data: { value: new Uint8Array(data) },
      timeStamp: { value: timestamp },
    });
    this.dispatchEvent(event);
  }
}

class BrowserAccessStub extends EventTarget {
  readonly inputs = new Map<string, BrowserInputStub>();

  emitStateChange(): void {
    this.dispatchEvent(new Event("statechange"));
  }
}

function availableRuntime(
  requestMIDIAccess: () => Promise<BrowserAccessStub>,
  query?: (descriptor: {
    readonly name: "midi";
    readonly sysex: false;
  }) => Promise<{ readonly state: string }>,
) {
  return () => ({
    secureContext: true,
    navigator: {
      requestMIDIAccess,
      ...(query === undefined ? {} : { permissions: { query } }),
    },
  });
}

describe("WebMidiGateway", () => {
  it("is safe when no browser navigator exists", async () => {
    const gateway = new WebMidiGateway(() => ({
      navigator: null,
      secureContext: false,
    }));

    expect(gateway.inspectCapability()).toEqual({
      status: "unsupported",
      supported: false,
      secureContext: false,
    });
    await expect(gateway.queryPermission()).resolves.toEqual({
      state: "unsupported",
      querySupported: false,
    });
  });

  it("distinguishes an insecure context from a missing API", () => {
    const insecure = new WebMidiGateway(() => ({
      navigator: { requestMIDIAccess: async () => new BrowserAccessStub() },
      secureContext: false,
    }));
    const unsupported = new WebMidiGateway(() => ({
      navigator: {},
      secureContext: true,
    }));

    expect(insecure.inspectCapability().status).toBe("insecure-context");
    expect(unsupported.inspectCapability().status).toBe("unsupported");
  });

  it("queries MIDI permission without SysEx and tolerates query failures", async () => {
    const descriptorSpy = vi.fn(async () => ({ state: "granted" }));
    const access = new BrowserAccessStub();
    const supported = new WebMidiGateway(
      availableRuntime(async () => access, descriptorSpy),
    );
    const queryFailure = new WebMidiGateway(
      availableRuntime(async () => access, async () => {
        throw new TypeError("Unknown permission name");
      }),
    );

    await expect(supported.queryPermission()).resolves.toEqual({
      state: "granted",
      querySupported: true,
    });
    expect(descriptorSpy).toHaveBeenCalledWith({ name: "midi", sysex: false });
    await expect(queryFailure.queryPermission()).resolves.toEqual({
      state: "unknown",
      querySupported: false,
    });
  });

  it("requests access without SysEx and enumerates input descriptors", async () => {
    const nux = new BrowserInputStub(
      "nux-1",
      "NUX NPK-10 MIDI",
      "Cherub Technology",
    );
    const other = new BrowserInputStub("other", null, null);
    const nativeAccess = new BrowserAccessStub();
    nativeAccess.inputs.set(nux.id, nux);
    nativeAccess.inputs.set(other.id, other);
    const request = vi.fn(async () => nativeAccess);
    const gateway = new WebMidiGateway(availableRuntime(request));

    const access = await gateway.requestAccess();

    expect(request).toHaveBeenCalledWith({ sysex: false });
    expect(access.inputs).toEqual([
      {
        id: "nux-1",
        name: "NUX NPK-10 MIDI",
        manufacturer: "Cherub Technology",
        state: "connected",
        connection: "closed",
        isNuxNpk10: true,
      },
      {
        id: "other",
        name: "",
        manufacturer: "",
        state: "connected",
        connection: "closed",
        isNuxNpk10: false,
      },
    ]);
  });

  it("opens, closes and forwards message bytes with event.timeStamp", async () => {
    const nativeInput = new BrowserInputStub("nux", "NPK-10", "NUX");
    const nativeAccess = new BrowserAccessStub();
    nativeAccess.inputs.set(nativeInput.id, nativeInput);
    const gateway = new WebMidiGateway(
      availableRuntime(async () => nativeAccess),
    );
    const access = await gateway.requestAccess();
    const input = access.getInput("nux");
    const listener = vi.fn();

    expect(input).not.toBeNull();
    expect(input?.descriptor).toMatchObject({
      state: "connected",
      connection: "closed",
    });
    await input?.open();
    expect(input?.descriptor).toMatchObject({
      state: "connected",
      connection: "open",
    });
    const unsubscribe = input?.subscribeToMessages(listener);
    nativeInput.emit([0x90, 60, 87], 42.25);
    unsubscribe?.();
    nativeInput.emit([0x80, 60, 0], 43);
    await input?.close();

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith({
      data: new Uint8Array([0x90, 60, 87]),
      timestamp: 42.25,
    });
    expect(nativeInput.open).toHaveBeenCalledOnce();
    expect(nativeInput.close).toHaveBeenCalledOnce();
  });

  it("rejects an open() that resolves without opening the native port", async () => {
    const nativeInput = new BrowserInputStub(
      "still-closed",
      "Digital Piano",
      "DREAM S.A.S.",
    );
    nativeInput.open.mockImplementationOnce(async () => undefined);
    const nativeAccess = new BrowserAccessStub();
    nativeAccess.inputs.set(nativeInput.id, nativeInput);
    const gateway = new WebMidiGateway(
      availableRuntime(async () => nativeAccess),
    );
    const access = await gateway.requestAccess();
    const input = access.getInput(nativeInput.id);

    await expect(input?.open()).rejects.toMatchObject({
      code: "MIDI_INPUT_OPEN_FAILED",
      message: expect.stringContaining("state=connected, connection=closed"),
    });
    expect(input?.descriptor.connection).toBe("closed");
  });

  it("does not return a cached handle after its native port disappears", async () => {
    const nativeInput = new BrowserInputStub("gone", "Digital Piano", "DREAM S.A.S.");
    const nativeAccess = new BrowserAccessStub();
    nativeAccess.inputs.set(nativeInput.id, nativeInput);
    const gateway = new WebMidiGateway(
      availableRuntime(async () => nativeAccess),
    );
    const access = await gateway.requestAccess();
    const staleHandle = access.getInput(nativeInput.id);
    const staleListener = vi.fn();
    staleHandle?.subscribeToMessages(staleListener);

    nativeAccess.inputs.delete(nativeInput.id);

    expect(access.getInput(nativeInput.id)).toBeNull();
    nativeInput.emit([0x90, 60, 70], 20);
    expect(staleListener).not.toHaveBeenCalled();
    expect(access.getInput("never-present")).toBeNull();
  });

  it("replaces a same-id handle with the current native port and detaches the old listener", async () => {
    const oldNativeInput = new BrowserInputStub(
      "stable-id",
      "Digital Piano",
      "DREAM S.A.S.",
    );
    const nativeAccess = new BrowserAccessStub();
    nativeAccess.inputs.set(oldNativeInput.id, oldNativeInput);
    const gateway = new WebMidiGateway(
      availableRuntime(async () => nativeAccess),
    );
    const access = await gateway.requestAccess();
    const oldHandle = access.getInput(oldNativeInput.id);
    const oldListener = vi.fn();
    oldHandle?.subscribeToMessages(oldListener);

    const currentNativeInput = new BrowserInputStub(
      "stable-id",
      "Digital Piano",
      "DREAM S.A.S.",
    );
    nativeAccess.inputs.set(currentNativeInput.id, currentNativeInput);
    const currentHandle = access.getInput(currentNativeInput.id);
    const currentListener = vi.fn();

    expect(currentHandle).not.toBeNull();
    expect(currentHandle).not.toBe(oldHandle);
    oldNativeInput.emit([0x90, 60, 70], 20);
    expect(oldListener).not.toHaveBeenCalled();

    await currentHandle?.open();
    currentHandle?.subscribeToMessages(currentListener);
    currentNativeInput.emit([0x90, 64, 71], 21);

    expect(currentListener).toHaveBeenCalledOnce();
    expect(currentListener).toHaveBeenCalledWith({
      data: new Uint8Array([0x90, 64, 71]),
      timestamp: 21,
    });
  });

  it("notifies state changes with a fresh input snapshot", async () => {
    const nativeAccess = new BrowserAccessStub();
    const gateway = new WebMidiGateway(
      availableRuntime(async () => nativeAccess),
    );
    const access = await gateway.requestAccess();
    const listener = vi.fn();
    const unsubscribe = access.subscribeToStateChanges(listener);

    nativeAccess.inputs.set(
      "late",
      new BrowserInputStub("late", "Late keyboard", "Acme"),
    );
    nativeAccess.emitStateChange();
    unsubscribe();
    nativeAccess.emitStateChange();

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith([
      expect.objectContaining({ id: "late", state: "connected" }),
    ]);
  });

  it("maps permission and port failures to actionable AppErrors", async () => {
    const denied = new WebMidiGateway(
      availableRuntime(async () => {
        throw new DOMException("Denied", "NotAllowedError");
      }),
    );
    const nativeInput = new BrowserInputStub("broken", "Broken", "Acme");
    nativeInput.open.mockRejectedValueOnce(new Error("open failed"));
    const nativeAccess = new BrowserAccessStub();
    nativeAccess.inputs.set(nativeInput.id, nativeInput);
    const revokedInput = new BrowserInputStub("revoked", "Revoked", "Acme");
    revokedInput.open.mockRejectedValueOnce(
      new DOMException("Permission revoked", "NotAllowedError"),
    );
    nativeAccess.inputs.set(revokedInput.id, revokedInput);
    const gateway = new WebMidiGateway(
      availableRuntime(async () => nativeAccess),
    );

    await expect(denied.requestAccess()).rejects.toMatchObject({
      code: "MIDI_PERMISSION_DENIED",
    });
    const access = await gateway.requestAccess();
    await expect(access.getInput("broken")?.open()).rejects.toMatchObject(
      { code: "MIDI_INPUT_OPEN_FAILED" },
    );
    await expect(access.getInput("revoked")?.open()).rejects.toMatchObject({
      code: "MIDI_PERMISSION_DENIED",
    });
  });

  it("detaches native listeners and closes opened handles on access cleanup", async () => {
    const nativeInput = new BrowserInputStub("input", "Keyboard", "Acme");
    const nativeAccess = new BrowserAccessStub();
    nativeAccess.inputs.set(nativeInput.id, nativeInput);
    const gateway = new WebMidiGateway(
      availableRuntime(async () => nativeAccess),
    );
    const access = await gateway.requestAccess();
    const input = access.getInput("input");
    const messageListener = vi.fn();
    const stateListener = vi.fn();
    input?.subscribeToMessages(messageListener);
    access.subscribeToStateChanges(stateListener);

    await access.close();
    nativeInput.emit([0x90, 60, 1], 1);
    nativeAccess.emitStateChange();

    expect(messageListener).not.toHaveBeenCalled();
    expect(stateListener).not.toHaveBeenCalled();
    expect(nativeInput.close).toHaveBeenCalledOnce();
    expect(access.inputs).toEqual([]);
  });
});
