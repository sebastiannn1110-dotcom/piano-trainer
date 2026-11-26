import { type Page } from "@playwright/test";

export async function midi(page: Page) {
  await page.addInitScript(() => {
    class Input extends EventTarget {
      id = "audio-test-nux"; name = "Digital Piano"; manufacturer = "DREAM S.A.S.";
      state = "connected"; connection = "closed";
      async open() { this.connection = "open"; }
      async close() { this.connection = "closed"; }
    }
    const input = new Input(); const access = Object.assign(new EventTarget(), { inputs: new Map([[input.id, input]]) });
    Object.defineProperty(navigator, "requestMIDIAccess", { configurable: true, value: async () => access });
    Object.defineProperty(navigator.permissions, "query", { configurable: true, value: async () => ({ state: "prompt", addEventListener() {}, removeEventListener() {} }) });
    Object.assign(window, { audioMidi: (pitch: number) => {
      if (input.connection !== "open") throw new Error("MIDI port not opened");
      for (const data of [[144, pitch, 90], [128, pitch, 0]]) { const event = new Event("midimessage"); Object.defineProperty(event, "data", { value: Uint8Array.from(data) }); input.dispatchEvent(event); }
    } });
  });
}
export async function emit(page: Page, pitch: number) { await page.evaluate(p => (window as unknown as { audioMidi(p: number): void }).audioMidi(p), pitch); }
