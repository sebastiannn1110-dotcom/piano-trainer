import { describe, expect, it, vi } from "vitest";
import {
  FakeMidiAccessHandle,
  FakeMidiGateway,
  FakeMidiInputHandle,
} from "@/features/midi/infrastructure/fake-midi-gateway";

describe("FakeMidiGateway", () => {
  it("exposes inputs, state changes and deterministic packets", async () => {
    const nux = new FakeMidiInputHandle({
      id: "nux-1",
      name: "NUX NPK-10",
      manufacturer: "Cherub Technology",
    });
    const access = new FakeMidiAccessHandle([nux]);
    const gateway = new FakeMidiGateway({ access });
    const onStateChange = vi.fn();
    const onMessage = vi.fn();

    access.subscribeToStateChanges(onStateChange);
    nux.subscribeToMessages(onMessage);
    await nux.open();
    access.emit("nux-1", [0x90, 60, 87], 123.5);
    access.disconnectInput("nux-1");

    expect(nux.descriptor.isNuxNpk10).toBe(true);
    expect(onMessage).toHaveBeenCalledWith({
      data: new Uint8Array([0x90, 60, 87]),
      timestamp: 123.5,
    });
    expect(onStateChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: "nux-1", state: "disconnected" }),
    ]);
    await expect(gateway.requestAccess()).resolves.toBe(access);
    expect(gateway.requestCount).toBe(1);
  });

  it("supports late connection, removal and configurable failures", async () => {
    const access = new FakeMidiAccessHandle();
    const gateway = new FakeMidiGateway({ access });
    const input = access.connectInput({ id: "late", name: "Late keyboard" });

    expect(access.getInput("late")).toBe(input);
    expect(access.removeInput("late")).toBe(input);
    expect(access.inputs).toEqual([]);

    const failure = new Error("permission denied");
    gateway.setRequestError(failure);
    await expect(gateway.requestAccess()).rejects.toBe(failure);
  });

  it("tracks open and close operations and can fail them", async () => {
    const input = new FakeMidiInputHandle({ id: "keyboard" });
    await input.open();
    expect(input.descriptor.connection).toBe("open");

    const closeFailure = new Error("close failed");
    input.setCloseError(closeFailure);
    await expect(input.close()).rejects.toBe(closeFailure);
    expect(input.openCount).toBe(1);
    expect(input.closeCount).toBe(1);
  });
});
