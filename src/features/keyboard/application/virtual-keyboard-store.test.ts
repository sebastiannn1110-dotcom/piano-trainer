import { waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemorySettingsRepository } from "@/core/storage/settings-repository";
import {
  type FrameScheduler,
  MidiController,
} from "@/features/midi/application/midi-controller";
import {
  FakeMidiAccessHandle,
  FakeMidiGateway,
  FakeMidiInputHandle,
} from "@/features/midi/infrastructure";
import {
  VirtualKeyboardStore,
  type VirtualKeyboardFrameScheduler,
} from "./virtual-keyboard-store";

class ManualKeyboardFrameScheduler implements VirtualKeyboardFrameScheduler {
  private readonly callbacks = new Set<() => void>();
  requestCount = 0;

  request(callback: () => void): () => void {
    this.requestCount += 1;
    this.callbacks.add(callback);
    return () => this.callbacks.delete(callback);
  }

  flush(): void {
    const callbacks = [...this.callbacks];
    this.callbacks.clear();
    for (const callback of callbacks) {
      callback();
    }
  }

  get pendingCount(): number {
    return this.callbacks.size;
  }
}

class ManualControllerFrameScheduler implements FrameScheduler {
  private readonly callbacks = new Set<(frameTime: number) => void>();

  request(callback: (frameTime: number) => void): () => void {
    this.callbacks.add(callback);
    return () => this.callbacks.delete(callback);
  }

  flush(frameTime = 101): void {
    const callbacks = [...this.callbacks];
    this.callbacks.clear();
    for (const callback of callbacks) {
      callback(frameTime);
    }
  }
}

function digitalPiano(id = "dream-piano"): FakeMidiInputHandle {
  return new FakeMidiInputHandle({
    id,
    name: "Digital Piano",
    manufacturer: "DREAM S.A.S.",
  });
}

async function createHarness(
  inputs: readonly FakeMidiInputHandle[] = [digitalPiano()],
) {
  const access = new FakeMidiAccessHandle(inputs);
  const gateway = new FakeMidiGateway({
    access,
    permission: { state: "granted", querySupported: true },
  });
  const controllerFrames = new ManualControllerFrameScheduler();
  const controller = new MidiController(
    gateway,
    new MemorySettingsRepository(),
    { now: () => 100 },
    controllerFrames,
  );
  await controller.initialize();
  const keyboardFrames = new ManualKeyboardFrameScheduler();
  const store = new VirtualKeyboardStore(controller, keyboardFrames);
  store.start();
  keyboardFrames.flush();

  return {
    access,
    controller,
    controllerFrames,
    keyboardFrames,
    store,
  };
}

describe("VirtualKeyboardStore", () => {
  it("keeps estimated acoustic notes separate from physical keys and pedal without rebuilding unrelated keys", async () => {
    const {store,keyboardFrames,access,controller}=await createHarness();
    access.emit("dream-piano",[0x90,60,80],100);keyboardFrames.flush();
    store.setInputSource("microphone");keyboardFrames.flush();
    const unrelated=vi.fn();store.subscribeKey(70,unrelated);
    store.setDetectedNotes([60,64,67]);keyboardFrames.flush();
    expect(store.getKeySnapshot(60)).toMatchObject({detected:true,physical:"idle",isPressed:false,isSustained:false});
    expect(store.getSummarySnapshot().detectedNotes).toEqual([60,64,67]);expect(unrelated).not.toHaveBeenCalled();
    store.setEvaluationFeedback([],[61]);store.setDetectedNotes([]);keyboardFrames.flush();
    expect(store.getKeySnapshot(61).feedback).toBe("incorrect");
    access.emit("dream-piano",[0xb0,64,127],110);keyboardFrames.flush();expect(store.getSummarySnapshot().sustainChannels).toEqual([]);
    store.setInputSource("midi");keyboardFrames.flush();expect(store.getKeySnapshot(60).isPressed).toBe(true);expect(store.getSummarySnapshot().sustainChannels).toEqual([1]);
    expect(controller.getSnapshot().activeInput?.connection).toBe("open");store.stop();await controller.stop();
  });

  it("publishes Note On and velocity-zero Note Off without waiting for diagnostics", async () => {
    const { access, controller, controllerFrames, keyboardFrames, store } =
      await createHarness();
    const listener = vi.fn();
    store.subscribeKey(60, listener);

    access.emit("dream-piano", [0x90, 60, 87], 100);

    expect(controller.getSnapshot().pressedNotes).toEqual([]);
    expect(store.getKeySnapshot(60).physical).toBe("idle");
    expect(keyboardFrames.pendingCount).toBe(1);
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60)).toMatchObject({
      noteName: "C4",
      physical: "pressed",
      isPressed: true,
      isSustained: false,
      isSounding: true,
      pressedChannels: [1],
      soundingChannels: [1],
    });
    expect(listener).toHaveBeenCalledTimes(1);

    access.emit("dream-piano", [0x90, 60, 0], 101);
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "idle",
      isPressed: false,
      isSounding: false,
    });
    expect(listener).toHaveBeenCalledTimes(2);

    controllerFrames.flush();
    expect(controller.getSnapshot().eventCount).toBe(2);
  });

  it("coalesces a chord into one frame and notifies only its three keys", async () => {
    const { access, keyboardFrames, store } = await createHarness();
    const c4 = vi.fn();
    const e4 = vi.fn();
    const g4 = vi.fn();
    const unrelated = vi.fn();
    const summary = vi.fn();
    store.subscribeKey(60, c4);
    store.subscribeKey(64, e4);
    store.subscribeKey(67, g4);
    store.subscribeKey(61, unrelated);
    store.subscribeSummary(summary);
    const requestsBeforeChord = keyboardFrames.requestCount;

    access.emit("dream-piano", [0x90, 60, 91], 100);
    access.emit("dream-piano", [0x90, 64, 82], 100);
    access.emit("dream-piano", [0x90, 67, 78], 100);

    expect(keyboardFrames.requestCount).toBe(requestsBeforeChord + 1);
    expect(keyboardFrames.pendingCount).toBe(1);
    keyboardFrames.flush();

    expect(c4).toHaveBeenCalledOnce();
    expect(e4).toHaveBeenCalledOnce();
    expect(g4).toHaveBeenCalledOnce();
    expect(unrelated).not.toHaveBeenCalled();
    expect(summary).toHaveBeenCalledOnce();
    expect(store.getSummarySnapshot()).toMatchObject({
      pressedNotes: [60, 64, 67],
      pressedNoteNames: ["C4", "E4", "G4"],
      soundingNotes: [60, 64, 67],
      lastActiveNote: 67,
      lastActiveNoteName: "G4",
    });
  });

  it("publishes only the symmetric difference of normalized expected notes", async () => {
    const { keyboardFrames, store } = await createHarness();
    const c4 = vi.fn();
    const d4 = vi.fn();
    const e4 = vi.fn();
    const g4 = vi.fn();
    const unrelated = vi.fn();
    const summary = vi.fn();
    store.subscribeKey(60, c4);
    store.subscribeKey(62, d4);
    store.subscribeKey(64, e4);
    store.subscribeKey(67, g4);
    store.subscribeKey(61, unrelated);
    store.subscribeSummary(summary);
    const requestsBeforeExpected = keyboardFrames.requestCount;

    store.setExpectedNotes([67, 60, 64, 60, 20, 109, 60.5]);

    expect(keyboardFrames.requestCount).toBe(requestsBeforeExpected + 1);
    expect(keyboardFrames.pendingCount).toBe(1);
    keyboardFrames.flush();

    expect(store.getSummarySnapshot()).toMatchObject({
      expectedNotes: [60, 64, 67],
      expectedNoteNames: ["C4", "E4", "G4"],
    });
    for (const note of [60, 64, 67]) {
      expect(store.getKeySnapshot(note)).toMatchObject({
        expected: true,
        feedback: "none",
      });
    }
    expect(c4).toHaveBeenCalledOnce();
    expect(e4).toHaveBeenCalledOnce();
    expect(g4).toHaveBeenCalledOnce();
    expect(d4).not.toHaveBeenCalled();
    expect(unrelated).not.toHaveBeenCalled();
    expect(summary).toHaveBeenCalledOnce();

    const requestsBeforeEquivalentSet = keyboardFrames.requestCount;
    store.setExpectedNotes([64, 67, 60, 64]);
    expect(keyboardFrames.requestCount).toBe(requestsBeforeEquivalentSet);
    expect(keyboardFrames.pendingCount).toBe(0);

    store.setExpectedNotes([62, 62, 20, 109]);
    expect(keyboardFrames.pendingCount).toBe(1);
    keyboardFrames.flush();

    expect(store.getSummarySnapshot()).toMatchObject({
      expectedNotes: [62],
      expectedNoteNames: ["D4"],
    });
    expect(store.getKeySnapshot(60).expected).toBe(false);
    expect(store.getKeySnapshot(62)).toMatchObject({
      expected: true,
      feedback: "none",
    });
    expect(c4).toHaveBeenCalledTimes(2);
    expect(e4).toHaveBeenCalledTimes(2);
    expect(g4).toHaveBeenCalledTimes(2);
    expect(d4).toHaveBeenCalledOnce();
    expect(unrelated).not.toHaveBeenCalled();

    store.setExpectedNotes([]);
    keyboardFrames.flush();
    expect(store.getKeySnapshot(62)).toMatchObject({
      expected: false,
      feedback: "none",
    });
    expect(store.getSummarySnapshot()).toMatchObject({
      expectedNotes: [],
      expectedNoteNames: [],
    });
    expect(d4).toHaveBeenCalledTimes(2);
  });

  it("keeps expected independent from presses, sustain and MIDI lifecycle", async () => {
    const { access, controller, keyboardFrames, store } = await createHarness();

    store.setExpectedNotes([60]);
    keyboardFrames.flush();
    access.emit("dream-piano", [0x90, 60, 90], 100);
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "pressed",
      expected: true,
      feedback: "none",
      isPressed: true,
      isSustained: false,
    });

    access.emit("dream-piano", [0xb0, 64, 127], 101);
    access.emit("dream-piano", [0x80, 60, 0], 102);
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "sustained",
      expected: true,
      feedback: "none",
      isPressed: false,
      isSustained: true,
    });

    access.disconnectInput("dream-piano");
    await waitFor(() => expect(controller.getSnapshot().status).toBe("disconnected"));
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "idle",
      expected: true,
      feedback: "none",
      isSounding: false,
    });
    expect(store.getSummarySnapshot()).toMatchObject({
      connected: false,
      expectedNotes: [60],
      soundingNotes: [],
    });

    const reconnected = digitalPiano("dream-piano-reconnected");
    access.connectInput(reconnected);
    await waitFor(() => expect(controller.getSnapshot().status).toBe("connected"));
    keyboardFrames.flush();
    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "idle",
      expected: true,
      feedback: "none",
    });

    await controller.forgetInput();
    keyboardFrames.flush();
    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "idle",
      expected: true,
      feedback: "none",
    });
    expect(store.getSummarySnapshot()).toMatchObject({
      connected: false,
      expectedNotes: [60],
    });
  });

  it("publishes evaluation feedback by key without replacing expected or physical layers", async () => {
    const { access, keyboardFrames, store } = await createHarness();
    const c4 = vi.fn();
    const d4 = vi.fn();
    const e4 = vi.fn();
    const summary = vi.fn();
    store.subscribeKey(60, c4);
    store.subscribeKey(62, d4);
    store.subscribeKey(64, e4);
    store.subscribeSummary(summary);

    store.setExpectedNotes([60]);
    access.emit("dream-piano", [0x90, 60, 90], 100);
    store.setEvaluationFeedback([60], [62]);
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "pressed",
      expected: true,
      feedback: "correct",
    });
    expect(store.getKeySnapshot(62)).toMatchObject({
      physical: "idle",
      expected: false,
      feedback: "incorrect",
    });
    expect(store.getSummarySnapshot()).toMatchObject({
      expectedNotes: [60],
      correctNotes: [60],
      correctNoteNames: ["C4"],
      incorrectNotes: [62],
      incorrectNoteNames: ["D4"],
      pressedNotes: [60],
    });
    expect(c4).toHaveBeenCalledOnce();
    expect(d4).toHaveBeenCalledOnce();
    expect(e4).not.toHaveBeenCalled();
    expect(summary).toHaveBeenCalledOnce();

    const requestsBeforeEquivalent = keyboardFrames.requestCount;
    store.setEvaluationFeedback([60, 60, 20, 109], [62, 62]);
    expect(keyboardFrames.requestCount).toBe(requestsBeforeEquivalent);

    store.setEvaluationFeedback([60], [64]);
    keyboardFrames.flush();
    expect(store.getKeySnapshot(60).feedback).toBe("correct");
    expect(store.getKeySnapshot(62).feedback).toBe("none");
    expect(store.getKeySnapshot(64).feedback).toBe("incorrect");
    expect(c4).toHaveBeenCalledOnce();
    expect(d4).toHaveBeenCalledTimes(2);
    expect(e4).toHaveBeenCalledOnce();

    store.setEvaluationFeedback([], []);
    keyboardFrames.flush();
    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "pressed",
      expected: true,
      feedback: "none",
    });
    expect(store.getKeySnapshot(64).feedback).toBe("none");
  });

  it("separates a physically released key from a note held by sustain", async () => {
    const { access, keyboardFrames, store } = await createHarness();

    access.emit("dream-piano", [0x90, 60, 90], 100);
    access.emit("dream-piano", [0xb0, 64, 127], 100);
    access.emit("dream-piano", [0x80, 60, 32], 100);
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "sustained",
      isPressed: false,
      isSustained: true,
      isSounding: true,
      pressedChannels: [],
      sustainedChannels: [1],
      soundingChannels: [1],
      expected: false,
      feedback: "none",
    });
    expect(store.getSummarySnapshot()).toMatchObject({
      pressedNotes: [],
      sustainedNotes: [60],
      soundingNotes: [60],
      sustainChannels: [1],
    });

    access.emit("dream-piano", [0xb0, 64, 0], 101);
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60).physical).toBe("idle");
    expect(store.getSummarySnapshot()).toMatchObject({
      sustainedNotes: [],
      soundingNotes: [],
      sustainChannels: [],
    });
  });

  it("aggregates the same pitch independently across MIDI channels", async () => {
    const { access, keyboardFrames, store } = await createHarness();

    access.emit("dream-piano", [0x90, 60, 90], 100);
    access.emit("dream-piano", [0x91, 60, 80], 100);
    access.emit("dream-piano", [0xb0, 64, 127], 100);
    access.emit("dream-piano", [0x80, 60, 0], 100);
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "pressed",
      pressedChannels: [2],
      sustainedChannels: [1],
      soundingChannels: [1, 2],
    });

    access.emit("dream-piano", [0x81, 60, 0], 101);
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "sustained",
      pressedChannels: [],
      sustainedChannels: [1],
      soundingChannels: [1],
    });

    access.emit("dream-piano", [0xb0, 64, 0], 102);
    keyboardFrames.flush();
    expect(store.getKeySnapshot(60).physical).toBe("idle");
  });

  it("keeps rapid changes frame-bounded without rerendering transient keys", async () => {
    const { access, keyboardFrames, store } = await createHarness();
    const c4 = vi.fn();
    const cSharp4 = vi.fn();
    const d4 = vi.fn();
    store.subscribeKey(60, c4);
    store.subscribeKey(61, cSharp4);
    store.subscribeKey(62, d4);
    const requestsBeforeRun = keyboardFrames.requestCount;

    access.emit("dream-piano", [0x90, 60, 90], 100);
    access.emit("dream-piano", [0x80, 60, 0], 100);
    access.emit("dream-piano", [0x90, 61, 90], 100);
    access.emit("dream-piano", [0x90, 61, 0], 100);
    access.emit("dream-piano", [0x90, 62, 90], 100);

    expect(keyboardFrames.requestCount).toBe(requestsBeforeRun + 1);
    keyboardFrames.flush();

    expect(c4).not.toHaveBeenCalled();
    expect(cSharp4).not.toHaveBeenCalled();
    expect(d4).toHaveBeenCalledOnce();
    expect(store.getSummarySnapshot()).toMatchObject({
      pressedNotes: [62],
      lastActiveNote: 62,
    });
  });

  it("covers A0 through C8 and excludes events outside the 88-key range", async () => {
    const { access, keyboardFrames, store } = await createHarness();

    access.emit("dream-piano", [0x90, 20, 90], 100);
    access.emit("dream-piano", [0x90, 21, 90], 100);
    access.emit("dream-piano", [0x90, 108, 90], 100);
    access.emit("dream-piano", [0x90, 109, 90], 100);
    keyboardFrames.flush();

    expect(store.getKeySnapshot(21)).toMatchObject({
      noteName: "A0",
      physical: "pressed",
    });
    expect(store.getKeySnapshot(108)).toMatchObject({
      noteName: "C8",
      physical: "pressed",
    });
    expect(store.getSummarySnapshot()).toMatchObject({
      pressedNotes: [21, 108],
      pressedNoteNames: ["A0", "C8"],
    });
    expect(() => store.getKeySnapshot(20)).toThrow(RangeError);
    expect(() => store.getKeySnapshot(109)).toThrow(RangeError);
  });

  it("clears active keys on disconnect and stays clean after reconnection", async () => {
    const { access, controller, keyboardFrames, store } = await createHarness();

    access.emit("dream-piano", [0x90, 60, 90], 100);
    keyboardFrames.flush();
    expect(store.getKeySnapshot(60).physical).toBe("pressed");

    access.disconnectInput("dream-piano");
    await waitFor(() => expect(controller.getSnapshot().status).toBe("disconnected"));
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60).physical).toBe("idle");
    expect(store.getSummarySnapshot()).toMatchObject({
      connected: false,
      inputId: null,
      pressedNotes: [],
      soundingNotes: [],
      lastActiveNote: null,
    });

    const reconnected = digitalPiano("dream-piano-new-id");
    access.connectInput(reconnected);
    await waitFor(() => expect(controller.getSnapshot().status).toBe("connected"));
    keyboardFrames.flush();

    expect(store.getSummarySnapshot()).toMatchObject({
      connected: true,
      inputId: "dream-piano-new-id",
      pressedNotes: [],
      soundingNotes: [],
    });
    access.emit("dream-piano-new-id", [0x90, 64, 75], 102);
    keyboardFrames.flush();
    expect(store.getKeySnapshot(64).physical).toBe("pressed");
  });

  it("clears the previous keyboard state when the selected input changes", async () => {
    const first = digitalPiano("first-piano");
    const second = new FakeMidiInputHandle({
      id: "second-piano",
      name: "Studio Keyboard",
      manufacturer: "Acme",
    });
    const { access, controller, keyboardFrames, store } = await createHarness([
      first,
      second,
    ]);

    expect(controller.getSnapshot().status).toBe("ready");
    await controller.selectInput("first-piano");
    keyboardFrames.flush();
    access.emit("first-piano", [0x90, 60, 90], 100);
    keyboardFrames.flush();
    expect(store.getKeySnapshot(60).physical).toBe("pressed");

    await controller.selectInput("second-piano");
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60).physical).toBe("idle");
    expect(store.getSummarySnapshot()).toMatchObject({
      connected: true,
      inputId: "second-piano",
      pressedNotes: [],
      soundingNotes: [],
      lastActiveNote: null,
    });
  });

  it("starts and stops idempotently without duplicate or stale subscriptions", async () => {
    const { access, keyboardFrames, store } = await createHarness();
    const keyListener = vi.fn();
    const summaryListener = vi.fn();
    store.subscribeKey(60, keyListener);
    store.subscribeSummary(summaryListener);

    store.start();
    access.emit("dream-piano", [0x90, 60, 90], 100);
    keyboardFrames.flush();
    expect(keyListener).toHaveBeenCalledOnce();

    store.stop();
    store.stop();
    expect(store.getKeySnapshot(60).physical).toBe("idle");
    expect(keyListener).toHaveBeenCalledTimes(2);

    access.emit("dream-piano", [0x90, 60, 90], 101);
    keyboardFrames.flush();
    expect(keyListener).toHaveBeenCalledTimes(2);

    store.start();
    store.start();
    keyboardFrames.flush();
    expect(keyListener).toHaveBeenCalledTimes(3);
    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "pressed",
      pressedChannels: [1],
      soundingChannels: [1],
    });
    expect(summaryListener.mock.calls.length).toBeGreaterThan(0);
  });

  it("cancels a pending frame on stop and never publishes stale key state", async () => {
    const { access, keyboardFrames, store } = await createHarness();
    const keyListener = vi.fn();
    store.subscribeKey(60, keyListener);

    access.emit("dream-piano", [0x90, 60, 90], 100);
    expect(keyboardFrames.pendingCount).toBe(1);

    store.stop();

    expect(keyboardFrames.pendingCount).toBe(0);
    expect(store.getKeySnapshot(60).physical).toBe("idle");
    keyboardFrames.flush();
    expect(store.getKeySnapshot(60).physical).toBe("idle");
    expect(keyListener).not.toHaveBeenCalled();
  });

  it("reconstructs every channel and sustain state when joining mid-session", async () => {
    const { access, keyboardFrames, store } = await createHarness();

    store.stop();
    access.emit("dream-piano", [0x90, 60, 90], 100);
    access.emit("dream-piano", [0xb0, 64, 127], 100);
    access.emit("dream-piano", [0x80, 60, 0], 100);
    access.emit("dream-piano", [0x91, 64, 80], 100);
    access.emit("dream-piano", [0xb1, 64, 127], 100);

    store.start();
    keyboardFrames.flush();

    expect(store.getKeySnapshot(60)).toMatchObject({
      physical: "sustained",
      pressedChannels: [],
      sustainedChannels: [1],
      soundingChannels: [1],
    });
    expect(store.getKeySnapshot(64)).toMatchObject({
      physical: "pressed",
      pressedChannels: [2],
      sustainedChannels: [],
      soundingChannels: [2],
    });
    expect(store.getSummarySnapshot()).toMatchObject({
      sustainChannels: [1, 2],
      pressedNotes: [64],
      sustainedNotes: [60],
      soundingNotes: [60, 64],
    });
  });

  it("provides stable idle server snapshots for React hydration", async () => {
    const { store } = await createHarness();

    expect(store.getServerKeySnapshot(60)).toBe(store.getServerKeySnapshot(60));
    expect(store.getServerKeySnapshot(60)).toMatchObject({
      noteName: "C4",
      physical: "idle",
      expected: false,
      feedback: "none",
    });
    expect(store.getServerSummarySnapshot()).toBe(store.getServerSummarySnapshot());
    expect(store.getServerSummarySnapshot()).toMatchObject({
      connected: false,
      expectedNotes: [],
      pressedNotes: [],
      soundingNotes: [],
    });
  });
});
