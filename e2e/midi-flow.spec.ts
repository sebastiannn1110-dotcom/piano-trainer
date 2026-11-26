import { navigateArea } from "./helpers/navigation";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

interface BrowserMidiTestApi {
  emit(data: readonly number[]): void;
  disconnect(): void;
  reconnect(): void;
  resolveOpen(): void;
  getRequestCount(): number;
  getStatus(): {
    readonly state: "connected" | "disconnected";
    readonly connection: "open" | "closed" | "pending";
    readonly openCount: number;
    readonly totalOpenCount: number;
    readonly listenerCount: number;
    readonly retiredListenerCount: number;
    readonly instance: number;
  };
}

interface MidiMockDevice {
  readonly id: string;
  readonly name: string;
  readonly manufacturer: string;
}

interface MidiMockOptions {
  readonly deferFirstOpen?: boolean;
  readonly failFirstOpen?: boolean;
}

const REAL_PIANO_DEVICE: MidiMockDevice = {
  id: "digital-piano-e2e",
  name: "Digital Piano",
  manufacturer: "DREAM S.A.S.",
};

const SECOND_GENERIC_INPUT: MidiMockDevice = {
  id: "midi-through-e2e",
  name: "MIDI Through Port",
  manufacturer: "ALSA",
};

const NUX_ALIAS_DEVICE: MidiMockDevice = {
  id: "nux-e2e-1",
  name: "NUX NPK-10",
  manufacturer: "Cherub Technology",
};

async function installMidiMock(
  page: Page,
  devices: readonly MidiMockDevice[] = [REAL_PIANO_DEVICE, SECOND_GENERIC_INPUT],
  targetInputId = REAL_PIANO_DEVICE.id,
  options: MidiMockOptions = {},
): Promise<void> {
  await page.addInitScript(({ inputDescriptors, activeInputId, mockOptions }) => {
    type ConnectionState = "open" | "closed" | "pending";

    class FakeMidiInput extends EventTarget {
      state: "connected" | "disconnected" = "connected";
      connection: ConnectionState = "closed";
      openCount = 0;
      private readonly messageListeners = new Set<EventListenerOrEventListenerObject>();
      private finishPendingOpen: (() => void) | null = null;

      constructor(
        readonly id: string,
        readonly name: string,
        readonly manufacturer: string,
        readonly instance: number,
        private readonly notifyStateChange: () => void,
        private readonly target: boolean,
      ) {
        super();
      }

      override addEventListener(
        type: string,
        callback: EventListenerOrEventListenerObject | null,
        listenerOptions?: boolean | AddEventListenerOptions,
      ): void {
        if (type === "midimessage" && callback !== null) {
          this.messageListeners.add(callback);
        }
        super.addEventListener(type, callback, listenerOptions);
      }

      override removeEventListener(
        type: string,
        callback: EventListenerOrEventListenerObject | null,
        listenerOptions?: boolean | EventListenerOptions,
      ): void {
        if (type === "midimessage" && callback !== null) {
          this.messageListeners.delete(callback);
        }
        super.removeEventListener(type, callback, listenerOptions);
      }

      get listenerCount(): number {
        return this.messageListeners.size;
      }

      private isDisconnected(): boolean {
        return this.state === "disconnected";
      }

      async open(): Promise<void> {
        this.openCount += 1;
        totalOpenCount += 1;
        if (this.isDisconnected()) {
          throw new DOMException("Disconnected", "InvalidStateError");
        }
        this.connection = "pending";
        this.notifyStateChange();

        const firstAttemptKey = "piano-trainer-midi-mock-first-open-used";
        const firstTargetAttempt =
          this.target && window.sessionStorage.getItem(firstAttemptKey) !== "true";
        if (firstTargetAttempt) {
          window.sessionStorage.setItem(firstAttemptKey, "true");
        }
        if (firstTargetAttempt && mockOptions.failFirstOpen === true) {
          this.connection = "closed";
          this.notifyStateChange();
          throw new DOMException("Mock port busy", "InvalidAccessError");
        }
        if (firstTargetAttempt && mockOptions.deferFirstOpen === true) {
          await new Promise<void>((resolve) => {
            this.finishPendingOpen = resolve;
          });
          this.finishPendingOpen = null;
        }
        if (this.isDisconnected()) {
          this.connection = "closed";
          this.notifyStateChange();
          throw new DOMException("Disconnected", "InvalidStateError");
        }
        this.connection = "open";
        this.notifyStateChange();
      }

      async close(): Promise<void> {
        if (this.connection === "closed") {
          return;
        }
        this.connection = "closed";
        this.notifyStateChange();
      }

      emit(data: readonly number[]): void {
        if (this.state !== "connected" || this.connection !== "open") {
          return;
        }
        const event = new Event("midimessage");
        Object.defineProperty(event, "data", {
          configurable: false,
          enumerable: true,
          value: Uint8Array.from(data),
        });
        this.dispatchEvent(event);
      }

      resolveOpen(): void {
        this.finishPendingOpen?.();
      }
    }

    class FakeMidiAccess extends EventTarget {
      readonly inputs: Map<string, FakeMidiInput>;

      constructor() {
        super();
        this.inputs = new Map();
      }

      notifyStateChange(): void {
        this.dispatchEvent(new Event("statechange"));
      }
    }

    const access = new FakeMidiAccess();
    let instanceSequence = 0;
    let totalOpenCount = 0;
    const retiredInputs: FakeMidiInput[] = [];
    const createInput = (descriptor: MidiMockDevice): FakeMidiInput =>
      new FakeMidiInput(
        descriptor.id,
        descriptor.name,
        descriptor.manufacturer,
        ++instanceSequence,
        () => access.notifyStateChange(),
        descriptor.id === activeInputId,
      );
    for (const descriptor of inputDescriptors) {
      const candidate = createInput(descriptor);
      access.inputs.set(candidate.id, candidate);
    }
    const targetDescriptor = inputDescriptors.find(
      (descriptor) => descriptor.id === activeInputId,
    );
    const initialInput = access.inputs.get(activeInputId);
    if (initialInput === undefined || targetDescriptor === undefined) {
      throw new Error(`Missing target MIDI input ${activeInputId}`);
    }
    let input: FakeMidiInput = initialInput;
    let requestCount = 0;

    Object.defineProperty(globalThis, "isSecureContext", {
      configurable: true,
      value: true,
    });
    Object.defineProperty(navigator, "requestMIDIAccess", {
      configurable: true,
      value: async (options: { readonly sysex?: boolean }) => {
        if (options.sysex !== false) {
          throw new DOMException("SysEx must remain disabled", "SecurityError");
        }
        requestCount += 1;
        window.sessionStorage.setItem("piano-trainer-midi-permission", "granted");
        return access;
      },
    });

    if (navigator.permissions !== undefined) {
      const originalQuery = navigator.permissions.query.bind(navigator.permissions);
      Object.defineProperty(navigator.permissions, "query", {
        configurable: true,
        value: async (descriptor: PermissionDescriptor & { readonly sysex?: boolean }) => {
          if (descriptor.name === ("midi" as PermissionName)) {
            return {
              state:
                window.sessionStorage.getItem("piano-trainer-midi-permission") === "granted"
                  ? "granted"
                  : "prompt",
            };
          }
          return originalQuery(descriptor);
        },
      });
    }

    const api: BrowserMidiTestApi = {
      emit(data) {
        input.emit(data);
      },
      disconnect() {
        input.state = "disconnected";
        input.connection = "closed";
        access.notifyStateChange();
      },
      reconnect() {
        retiredInputs.push(input);
        input = createInput(targetDescriptor);
        access.inputs.set(input.id, input);
        access.notifyStateChange();
      },
      resolveOpen() {
        input.resolveOpen();
      },
      getRequestCount() {
        return requestCount;
      },
      getStatus() {
        return {
          state: input.state,
          connection: input.connection,
          openCount: input.openCount,
          totalOpenCount,
          listenerCount: input.listenerCount,
          retiredListenerCount: retiredInputs.reduce(
            (count, retired) => count + retired.listenerCount,
            0,
          ),
          instance: input.instance,
        };
      },
    };
    Object.defineProperty(window, "__midiTest", {
      configurable: true,
      value: api,
    });
  }, { inputDescriptors: devices, activeInputId: targetInputId, mockOptions: options });
}

async function callMidiTestApi(
  page: Page,
  action: "disconnect" | "reconnect" | "resolveOpen" | "emit",
  data?: readonly number[],
): Promise<void> {
  await page.evaluate(
    ({ actionName, bytes }) => {
      const api = (window as unknown as { __midiTest: BrowserMidiTestApi }).__midiTest;
      if (actionName === "emit") {
        api.emit(bytes ?? []);
      } else {
        api[actionName]();
      }
    },
    { actionName: action, bytes: data },
  );
}

async function getMidiTestStatus(
  page: Page,
): Promise<ReturnType<BrowserMidiTestApi["getStatus"]>> {
  return page.evaluate(() => {
    const api = (window as unknown as { __midiTest: BrowserMidiTestApi }).__midiTest;
    return api.getStatus();
  });
}

async function emitMidiPackets(page: Page, packets: readonly (readonly number[])[]): Promise<void> {
  await page.evaluate((messages) => {
    const api = (window as unknown as { __midiTest: BrowserMidiTestApi }).__midiTest;
    for (const message of messages) {
      api.emit(message);
    }
  }, packets);
}

function pianoKey(page: Page, noteNumber: number) {
  return page.locator(`[data-midi-note='${noteNumber}']`);
}

async function waitForSavedInput(page: Page, expectedInputId: string): Promise<void> {
  await page.waitForFunction(async (inputIdToFind) => {
    return new Promise<boolean>((resolve) => {
      const request = indexedDB.open("piano-trainer");
      request.onerror = () => resolve(false);
      request.onsuccess = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("settings")) {
          database.close();
          resolve(false);
          return;
        }
        const transaction = database.transaction("settings", "readonly");
        const getRequest = transaction.objectStore("settings").get("midi.input.preference");
        getRequest.onerror = () => resolve(false);
        getRequest.onsuccess = () => {
          const inputId = (getRequest.result as { value?: { id?: string } } | undefined)?.value?.id;
          database.close();
          resolve(inputId === inputIdToFind);
        };
      };
    });
  }, expectedInputId);
}

async function waitForAutoSelectionSuppressed(page: Page): Promise<void> {
  await page.waitForFunction(async () => {
    return new Promise<boolean>((resolve) => {
      const request = indexedDB.open("piano-trainer");
      request.onerror = () => resolve(false);
      request.onsuccess = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("settings")) {
          database.close();
          resolve(false);
          return;
        }
        const transaction = database.transaction("settings", "readonly");
        const getRequest = transaction
          .objectStore("settings")
          .get("midi.input.auto-selection-suppressed");
        getRequest.onerror = () => resolve(false);
        getRequest.onsuccess = () => {
          const suppressed =
            (getRequest.result as { value?: unknown } | undefined)?.value === true;
          database.close();
          resolve(suppressed);
        };
      };
    });
  });
}

test("selects and restores the real generic piano identity and drives the virtual keyboard", async ({ page }) => {
  test.slow();
  await installMidiMock(
    page,
    [REAL_PIANO_DEVICE, SECOND_GENERIC_INPUT],
    REAL_PIANO_DEVICE.id,
    { deferFirstOpen: true },
  );
  await page.goto("/");
  await navigateArea(page, "Ajustes");

  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Conecta tu piano", {exact:true})).toBeVisible();
  await page.getByRole("button", { name: "Permitir acceso MIDI" }).click();

  await expect(page.getByText("Elige una entrada MIDI")).toBeVisible();
  await expect(page.getByTestId("midi-listener-state")).toHaveText("inactivo");
  await expect.poll(() => getMidiTestStatus(page)).toMatchObject({
    state: "connected",
    connection: "closed",
    openCount: 0,
    listenerCount: 0,
  });
  await page.getByLabel("Entrada MIDI").selectOption(REAL_PIANO_DEVICE.id);
  await expect(page.getByText("Abriendo entrada MIDI…")).toBeVisible();
  await expect(page.getByText("Escuchando", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("midi-listener-state")).toHaveText("inactivo");
  await expect.poll(() => getMidiTestStatus(page)).toMatchObject({
    state: "connected",
    connection: "pending",
    openCount: 1,
    listenerCount: 0,
  });

  // A permissive mock used to dispatch here and hid the physical bug. A real
  // closed/pending port must not feed the application before open() completes.
  await callMidiTestApi(page, "emit", [0x90, 60, 127]);
  await expect(page.getByTestId("midi-event-count")).toHaveText("0");
  await callMidiTestApi(page, "resolveOpen");
  await expect(page.getByRole("region", {name:"Conexión"}).getByText("Piano conectado", {exact:true})).toBeVisible();
  await expect(page.getByText("Escuchando", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Entrada MIDI")).toHaveValue(REAL_PIANO_DEVICE.id);
  await expect(page.getByTestId("midi-manufacturer")).toHaveText("DREAM S.A.S.");
  await expect(page.getByText("NUX NPK-10 identificado")).toHaveCount(0);
  await expect(page.getByTestId("midi-physical-state")).toHaveText("connected");
  await expect(page.getByTestId("midi-port-connection")).toHaveText("open");
  await expect(page.getByTestId("midi-listener-state")).toHaveText("activo");
  await expect.poll(() => getMidiTestStatus(page)).toMatchObject({
    connection: "open",
    openCount: 1,
    listenerCount: 1,
  });

  await expect(pianoKey(page, 21)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 108)).toHaveAttribute("data-physical", "idle");

  await callMidiTestApi(page, "emit", [0x90, 60, 87]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "pressed");
  await expect(page.getByTestId("note-name")).toHaveText("C4");
  await expect(page.getByTestId("midi-number")).toHaveText("60");
  await expect(page.getByTestId("midi-velocity")).toHaveText("87");
  await expect(page.getByTestId("midi-event-count")).toHaveText("1");
  await expect(page.getByRole("cell", { name: "90 3C 57" })).toBeVisible();

  await callMidiTestApi(page, "emit", [0x80, 60, 30]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "idle");

  await callMidiTestApi(page, "emit", [0x90, 60, 72]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "pressed");
  await callMidiTestApi(page, "emit", [0x90, 60, 0]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "idle");

  await emitMidiPackets(page, [
    [0x90, 60, 90],
    [0x90, 64, 91],
    [0x90, 67, 92],
  ]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "pressed");
  await expect(pianoKey(page, 64)).toHaveAttribute("data-physical", "pressed");
  await expect(pianoKey(page, 67)).toHaveAttribute("data-physical", "pressed");

  await callMidiTestApi(page, "emit", [0xb0, 64, 127]);
  await expect(page.getByTestId("sustain-state")).toHaveText("Presionado");
  await emitMidiPackets(page, [
    [0x80, 60, 30],
    [0x80, 64, 31],
    [0x80, 67, 32],
  ]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "sustained");
  await expect(pianoKey(page, 64)).toHaveAttribute("data-physical", "sustained");
  await expect(pianoKey(page, 67)).toHaveAttribute("data-physical", "sustained");
  await expect(page.getByText("3 sonando ahora")).toBeVisible();
  await callMidiTestApi(page, "emit", [0xb0, 64, 0]);
  await expect(page.getByTestId("sustain-state")).toHaveText("Liberado");
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 64)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 67)).toHaveAttribute("data-physical", "idle");
  await expect(page.getByText("0 sonando ahora")).toBeVisible();

  await emitMidiPackets(page, [
    [0x90, 21, 40],
    [0x90, 108, 100],
  ]);
  await expect(pianoKey(page, 21)).toHaveAttribute("data-physical", "pressed");
  await expect(pianoKey(page, 108)).toHaveAttribute("data-physical", "pressed");
  await emitMidiPackets(page, [
    [0x80, 21, 0],
    [0x90, 108, 0],
  ]);
  await expect(pianoKey(page, 21)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 108)).toHaveAttribute("data-physical", "idle");

  await emitMidiPackets(page, [
    [0x90, 60, 70],
    [0x90, 61, 71],
    [0x80, 60, 0],
    [0x90, 62, 72],
    [0x90, 64, 73],
    [0x90, 61, 0],
    [0x80, 62, 0],
    [0x90, 67, 74],
    [0x90, 64, 0],
  ]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 61)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 62)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 64)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 67)).toHaveAttribute("data-physical", "pressed");
  await callMidiTestApi(page, "emit", [0x80, 67, 0]);

  await emitMidiPackets(page, [
    [0x90, 60, 80],
    [0x90, 64, 81],
    [0x90, 67, 82],
  ]);
  await callMidiTestApi(page, "disconnect");
  await expect(page.getByText("Piano desconectado")).toBeVisible();
  await expect(page.getByText(/Última lectura conservada/)).toBeVisible();
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 64)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 67)).toHaveAttribute("data-physical", "idle");
  await expect.poll(() => getMidiTestStatus(page)).toMatchObject({
    state: "disconnected",
    connection: "closed",
    listenerCount: 0,
  });

  await callMidiTestApi(page, "reconnect");
  await expect(page.getByRole("region", {name:"Conexión"}).getByText("Piano conectado", {exact:true})).toBeVisible();
  await expect(page.getByTestId("midi-port-connection")).toHaveText("open");
  await expect(page.getByTestId("midi-listener-state")).toHaveText("activo");
  await expect.poll(() => getMidiTestStatus(page)).toMatchObject({
    state: "connected",
    connection: "open",
    totalOpenCount: 2,
    openCount: 1,
    listenerCount: 1,
    retiredListenerCount: 0,
    instance: 3,
  });
  await callMidiTestApi(page, "emit", [0x90, 60, 96]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "pressed");
  await callMidiTestApi(page, "emit", [0xb0, 64, 127]);
  await callMidiTestApi(page, "emit", [0x80, 60, 0]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "sustained");

  await page.setViewportSize({ width: 320, height: 800 });
  const keyboardScroll = page.getByTestId("virtual-keyboard-scroll");
  await expect(keyboardScroll).toBeVisible();
  const keyboardScrollMetrics = await keyboardScroll.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(keyboardScrollMetrics.clientWidth).toBeGreaterThan(0);
  expect(keyboardScrollMetrics.scrollWidth).toBeGreaterThan(keyboardScrollMetrics.clientWidth);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const scroll = document.querySelector<HTMLElement>(
          '[data-testid="virtual-keyboard-scroll"]',
        );
        const activeKey = document.querySelector<HTMLElement>('[data-midi-note="60"]');
        if (scroll === null || activeKey === null) {
          return false;
        }
        const scrollBounds = scroll.getBoundingClientRect();
        const keyBounds = activeKey.getBoundingClientRect();
        return keyBounds.left >= scrollBounds.left && keyBounds.right <= scrollBounds.right;
      }),
    )
    .toBe(true);
  const stackingOrder = await page.evaluate(() => {
    const whiteKey = document.querySelector<HTMLElement>('[data-midi-note="60"]');
    const adjacentBlackKey = document.querySelector<HTMLElement>('[data-midi-note="61"]');
    return {
      white: Number(whiteKey === null ? 0 : getComputedStyle(whiteKey).zIndex),
      black: Number(adjacentBlackKey === null ? 0 : getComputedStyle(adjacentBlackKey).zIndex),
    };
  });
  expect(stackingOrder.black).toBeGreaterThan(stackingOrder.white);
  const populatedMobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > innerWidth,
  );
  expect(populatedMobileOverflow).toBe(false);
  const populatedMobileAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(populatedMobileAccessibility.violations).toEqual([]);

  await page.getByRole("button", { name: "Activar modo oscuro" }).click();
  const darkMobileAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(darkMobileAccessibility.violations).toEqual([]);
  await callMidiTestApi(page, "emit", [0xb0, 64, 0]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "idle");

  await waitForSavedInput(page, REAL_PIANO_DEVICE.id);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await navigateArea(page, "Ajustes");
  await expect(page.getByRole("region", {name:"Conexión"}).getByText("Piano conectado", {exact:true})).toBeVisible();
  await expect(page.getByLabel("Entrada MIDI")).toHaveValue(REAL_PIANO_DEVICE.id);

  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);

  await page.getByRole("button", { name: "Desconectar y olvidar" }).click();
  await expect(page.getByText("Elige una entrada MIDI")).toBeVisible();
  await expect(page.getByTestId("midi-device")).toHaveText("—");
  await expect(page.getByTestId("midi-port-connection")).toHaveText("—");
  await expect(page.getByTestId("midi-listener-state")).toHaveText("inactivo");
  await expect.poll(() => getMidiTestStatus(page)).toMatchObject({
    connection: "closed",
    listenerCount: 0,
  });
  await waitForAutoSelectionSuppressed(page);
  await page.reload();
  await navigateArea(page, "Ajustes");
  await expect(page.getByText("Elige una entrada MIDI")).toBeVisible();
  await expect(page.getByRole("region", {name:"Conexión"}).getByText("Piano conectado", {exact:true})).toHaveCount(0);
  await page.getByLabel("Entrada MIDI").selectOption(REAL_PIANO_DEVICE.id);
  await expect(page.getByRole("region", {name:"Conexión"}).getByText("Piano conectado", {exact:true})).toBeVisible();
  await waitForSavedInput(page, REAL_PIANO_DEVICE.id);
  await page.reload();
  await navigateArea(page, "Ajustes");
  await expect(page.getByRole("region", {name:"Conexión"}).getByText("Piano conectado", {exact:true})).toBeVisible();
  await expect(page.getByLabel("Entrada MIDI")).toHaveValue(REAL_PIANO_DEVICE.id);
});

test("does not claim listening when native open fails and supports an explicit retry", async ({
  page,
}) => {
  await installMidiMock(
    page,
    [REAL_PIANO_DEVICE, SECOND_GENERIC_INPUT],
    REAL_PIANO_DEVICE.id,
    { failFirstOpen: true },
  );
  await page.goto("/");
  await navigateArea(page, "Ajustes");

  await page.getByRole("button", { name: "Permitir acceso MIDI" }).click();
  await page.getByLabel("Entrada MIDI").selectOption(REAL_PIANO_DEVICE.id);

  await expect(
    page.getByRole("region", { name: "Conexión" }).getByRole("alert"),
  ).toContainText("MIDI_INPUT_OPEN_FAILED");
  await expect(page.getByRole("region", {name:"Conexión"}).getByText("Piano conectado", {exact:true})).toHaveCount(0);
  await expect(page.getByText("Escuchando", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("midi-port-connection")).toHaveText("closed");
  await expect(page.getByTestId("midi-listener-state")).toHaveText("inactivo");
  await expect.poll(() => getMidiTestStatus(page)).toMatchObject({
    openCount: 1,
    connection: "closed",
    listenerCount: 0,
  });

  await page.getByRole("button", { name: "Reintentar apertura" }).click();
  await expect(page.getByRole("region", {name:"Conexión"}).getByText("Piano conectado", {exact:true})).toBeVisible();
  await expect(page.getByText("Escuchando", { exact: true })).toBeVisible();
  await expect(page.getByTestId("midi-port-connection")).toHaveText("open");
  await expect(page.getByTestId("midi-listener-state")).toHaveText("activo");
  await expect.poll(() => getMidiTestStatus(page)).toMatchObject({
    openCount: 2,
    connection: "open",
    listenerCount: 1,
  });

  await callMidiTestApi(page, "emit", [0x90, 60, 70]);
  await expect(page.getByTestId("note-name")).toHaveText("C4");
  await expect(page.getByTestId("midi-velocity")).toHaveText("70");
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "pressed");
});

test("still recognizes the explicit NUX NPK-10 browser alias", async ({ page }) => {
  await installMidiMock(page, [NUX_ALIAS_DEVICE], NUX_ALIAS_DEVICE.id);
  await page.goto("/");
  await navigateArea(page, "Ajustes");

  await page.getByRole("button", { name: "Permitir acceso MIDI" }).click();
  await expect(page.getByRole("region", {name:"Conexión"}).getByText("Piano conectado", {exact:true})).toBeVisible();
  await expect(page.getByLabel("Entrada MIDI")).toHaveValue(NUX_ALIAS_DEVICE.id);
  await expect(page.getByText("NUX NPK-10 identificado")).toBeVisible();
});

test("shows an honest unsupported state and remains usable at 320px", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "isSecureContext", {
      configurable: true,
      value: true,
    });
    Object.defineProperty(navigator, "requestMIDIAccess", {
      configurable: true,
      value: undefined,
    });
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/");
  await navigateArea(page, "Ajustes");

  await expect(page.getByText("Web MIDI no está disponible")).toBeVisible();
  await expect(page.getByRole("button", { name: "Permitir acceso MIDI" })).toHaveCount(0);
  const hasPageOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  expect(hasPageOverflow).toBe(false);
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});
