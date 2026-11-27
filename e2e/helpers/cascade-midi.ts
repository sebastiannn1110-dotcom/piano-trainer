import { expect, type Page } from "@playwright/test";

interface SimulatedMidi {
  emit(data: readonly number[]): void;
  status(): { connection: string; listeners: number; opens: number };
}
type MidiWindow = typeof window & { __cascadeMidi: SimulatedMidi };

/** Physical USB is not claimed: only MIDI packets are simulated. */
export async function installCascadeMidi(page: Page, theme: "light" | "dark" = "light") {
  await page.addInitScript(selectedTheme => {
    localStorage.setItem("piano-trainer.theme", selectedTheme);
    class Input extends EventTarget {
      readonly id = "cascade-nux";
      readonly name = "Digital Piano";
      readonly manufacturer = "DREAM S.A.S.";
      readonly type = "input";
      state = "connected";
      connection = "closed";
      opens = 0;
      readonly listeners = new Set<EventListenerOrEventListenerObject>();
      override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
        if (type === "midimessage" && listener) this.listeners.add(listener);
        super.addEventListener(type, listener, options);
      }
      override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
        if (type === "midimessage" && listener) this.listeners.delete(listener);
        super.removeEventListener(type, listener, options);
      }
      async open() { this.opens++; this.connection = "open"; }
      async close() { this.connection = "closed"; }
      emit(data: readonly number[]) {
        if (this.connection !== "open") return;
        const event = new Event("midimessage");
        Object.defineProperty(event, "data", { value: Uint8Array.from(data) });
        this.dispatchEvent(event);
      }
    }
    class Access extends EventTarget {
      readonly inputs: Map<string, Input>;
      constructor(input: Input) { super(); this.inputs = new Map([[input.id, input]]); }
    }
    const input = new Input();
    const access = new Access(input);
    Object.defineProperty(navigator, "requestMIDIAccess", { configurable: true, value: async (options: { sysex?: boolean }) => {
      if (options.sysex !== false) throw new Error("SysEx no autorizado en la prueba.");
      return access;
    } });
    const query = navigator.permissions.query.bind(navigator.permissions);
    Object.defineProperty(navigator.permissions, "query", { configurable: true, value: async (descriptor: PermissionDescriptor) => descriptor.name === ("midi" as PermissionName) ? { state: "granted" } : query(descriptor) });
    const api: SimulatedMidi = { emit: data => input.emit(data), status: () => ({ connection: input.connection, listeners: input.listeners.size, opens: input.opens }) };
    Object.defineProperty(window, "__cascadeMidi", { value: api });
  }, theme);
}

export async function cascadeMidiStatus(page: Page) {
  return page.evaluate(() => (window as MidiWindow).__cascadeMidi.status());
}
export async function emitCascadeMidi(page: Page, packets: readonly (readonly number[])[]) {
  await page.evaluate(data => { for (const packet of data) (window as MidiWindow).__cascadeMidi.emit(packet); }, packets);
}
export async function bootCascade(page: Page, theme: "light" | "dark" = "light") {
  await installCascadeMidi(page, theme);
  await page.goto("/");
  await expect(page.getByTestId("learning-song-card")).toHaveCount(20);
  await expect(page.getByText("100 de 100 piezas de la ruta", { exact: true })).toBeVisible();
  await expect.poll(async () => (await cascadeMidiStatus(page)).listeners).toBe(1);
}
export async function expectedCascadeNotes(page: Page): Promise<number[]> {
  return page.locator('[data-midi-note][data-expected="true"]').evaluateAll(keys => [...new Set(keys.map(key => Number(key.getAttribute("data-midi-note"))))].sort((a, b) => a - b));
}
