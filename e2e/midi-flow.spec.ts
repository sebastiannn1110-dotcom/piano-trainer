import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

interface BrowserMidiTestApi {
  emit(data: readonly number[]): void;
  disconnect(): void;
  reconnect(): void;
  getRequestCount(): number;
}

interface MidiMockDevice {
  readonly id: string;
  readonly name: string;
  readonly manufacturer: string;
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
): Promise<void> {
  await page.addInitScript(({ inputDescriptors, activeInputId }) => {
    class FakeMidiInput extends EventTarget {
      state: "connected" | "disconnected" = "connected";
      connection: "open" | "closed" | "pending" = "closed";

      constructor(
        readonly id: string,
        readonly name: string,
        readonly manufacturer: string,
      ) {
        super();
      }

      async open(): Promise<void> {
        if (this.state === "disconnected") {
          throw new DOMException("Disconnected", "InvalidStateError");
        }
        this.connection = "open";
      }

      async close(): Promise<void> {
        this.connection = "closed";
      }

      emit(data: readonly number[]): void {
        const event = new Event("midimessage");
        Object.defineProperty(event, "data", {
          configurable: false,
          enumerable: true,
          value: Uint8Array.from(data),
        });
        this.dispatchEvent(event);
      }
    }

    class FakeMidiAccess extends EventTarget {
      readonly inputs: Map<string, FakeMidiInput>;

      constructor(inputs: readonly FakeMidiInput[]) {
        super();
        this.inputs = new Map(inputs.map((input) => [input.id, input]));
      }

      notifyStateChange(): void {
        this.dispatchEvent(new Event("statechange"));
      }
    }

    const inputs = inputDescriptors.map(
      (descriptor) =>
        new FakeMidiInput(descriptor.id, descriptor.name, descriptor.manufacturer),
    );
    const input = inputs.find((candidate) => candidate.id === activeInputId);
    if (input === undefined) {
      throw new Error(`Missing target MIDI input ${activeInputId}`);
    }
    const access = new FakeMidiAccess(inputs);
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
        input.state = "connected";
        input.connection = "closed";
        access.notifyStateChange();
      },
      getRequestCount() {
        return requestCount;
      },
    };
    Object.defineProperty(window, "__midiTest", {
      configurable: true,
      value: api,
    });
  }, { inputDescriptors: devices, activeInputId: targetInputId });
}

async function callMidiTestApi(
  page: Page,
  action: "disconnect" | "reconnect" | "emit",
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
  await installMidiMock(page);
  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Conecta tu piano")).toBeVisible();
  await page.getByRole("button", { name: "Permitir acceso MIDI" }).click();

  await expect(page.getByText("Elige una entrada MIDI")).toBeVisible();
  await page.getByLabel("Entrada MIDI").selectOption(REAL_PIANO_DEVICE.id);
  await expect(page.getByText("Piano conectado")).toBeVisible();
  await expect(page.getByLabel("Entrada MIDI")).toHaveValue(REAL_PIANO_DEVICE.id);
  await expect(page.getByText(/DREAM S\.A\.S\./)).toBeVisible();
  await expect(page.getByText("NUX NPK-10 identificado")).toHaveCount(0);

  await expect(pianoKey(page, 21)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "idle");
  await expect(pianoKey(page, 108)).toHaveAttribute("data-physical", "idle");

  await callMidiTestApi(page, "emit", [0x90, 60, 87]);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "pressed");
  await expect(page.getByTestId("note-name")).toHaveText("C4");
  await expect(page.getByTestId("midi-number")).toHaveText("60");
  await expect(page.getByTestId("midi-velocity")).toHaveText("87");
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

  await callMidiTestApi(page, "reconnect");
  await expect(page.getByText("Piano conectado")).toBeVisible();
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
  await expect(page.getByText("Piano conectado")).toBeVisible();
  await expect(page.getByLabel("Entrada MIDI")).toHaveValue(REAL_PIANO_DEVICE.id);

  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);

  await page.getByRole("button", { name: "Desconectar y olvidar" }).click();
  await expect(page.getByText("Elige una entrada MIDI")).toBeVisible();
  await waitForAutoSelectionSuppressed(page);
  await page.reload();
  await expect(page.getByText("Elige una entrada MIDI")).toBeVisible();
  await expect(page.getByText("Piano conectado")).toHaveCount(0);
  await page.getByLabel("Entrada MIDI").selectOption(REAL_PIANO_DEVICE.id);
  await expect(page.getByText("Piano conectado")).toBeVisible();
  await waitForSavedInput(page, REAL_PIANO_DEVICE.id);
  await page.reload();
  await expect(page.getByText("Piano conectado")).toBeVisible();
  await expect(page.getByLabel("Entrada MIDI")).toHaveValue(REAL_PIANO_DEVICE.id);
});

test("still recognizes the explicit NUX NPK-10 browser alias", async ({ page }) => {
  await installMidiMock(page, [NUX_ALIAS_DEVICE], NUX_ALIAS_DEVICE.id);
  await page.goto("/");

  await page.getByRole("button", { name: "Permitir acceso MIDI" }).click();
  await expect(page.getByText("Piano conectado")).toBeVisible();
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

  await expect(page.getByText("Web MIDI no está disponible")).toBeVisible();
  await expect(page.getByRole("button", { name: "Permitir acceso MIDI" })).toHaveCount(0);
  const hasPageOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  expect(hasPageOverflow).toBe(false);
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});
