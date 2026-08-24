import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

interface BrowserMidiTestApi {
  emit(data: readonly number[]): void;
  disconnect(): void;
  reconnect(): void;
  getRequestCount(): number;
}

async function installMidiMock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    class FakeMidiInput extends EventTarget {
      readonly id = "nux-e2e-1";
      readonly name = "NUX NPK-10";
      readonly manufacturer = "Cherub Technology";
      state: "connected" | "disconnected" = "connected";
      connection: "open" | "closed" | "pending" = "closed";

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

      constructor(readonly input: FakeMidiInput) {
        super();
        this.inputs = new Map([[input.id, input]]);
      }

      notifyStateChange(): void {
        this.dispatchEvent(new Event("statechange"));
      }
    }

    const input = new FakeMidiInput();
    const access = new FakeMidiAccess(input);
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
  });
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

async function waitForSavedInput(page: Page): Promise<void> {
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
        const getRequest = transaction.objectStore("settings").get("midi.input.preference");
        getRequest.onerror = () => resolve(false);
        getRequest.onsuccess = () => {
          const inputId = (getRequest.result as { value?: { id?: string } } | undefined)?.value?.id;
          database.close();
          resolve(inputId === "nux-e2e-1");
        };
      };
    });
  });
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

test("connects, diagnoses, reconnects and restores a NUX MIDI input", async ({ page }) => {
  await installMidiMock(page);
  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Escucha cada nota.");
  await expect(page.getByText("Conecta tu piano")).toBeVisible();
  await page.getByRole("button", { name: "Permitir acceso MIDI" }).click();

  await expect(page.getByText("Piano conectado")).toBeVisible();
  await expect(page.getByLabel("Entrada MIDI")).toHaveValue("nux-e2e-1");
  await expect(page.getByText("NUX NPK-10 identificado")).toBeVisible();

  await callMidiTestApi(page, "emit", [0x90, 60, 87]);
  await expect(page.getByTestId("note-name")).toHaveText("C4");
  await expect(page.getByTestId("midi-number")).toHaveText("60");
  await expect(page.getByTestId("midi-velocity")).toHaveText("87");
  await expect(page.getByRole("cell", { name: "90 3C 57" })).toBeVisible();

  await callMidiTestApi(page, "emit", [0xb0, 64, 127]);
  await expect(page.getByTestId("sustain-state")).toHaveText("Presionado");
  await callMidiTestApi(page, "emit", [0x80, 60, 30]);
  await expect(page.getByText("1 sonando ahora")).toBeVisible();
  await callMidiTestApi(page, "emit", [0xb0, 64, 0]);
  await expect(page.getByTestId("sustain-state")).toHaveText("Liberado");
  await expect(page.getByText("0 sonando ahora")).toBeVisible();

  await callMidiTestApi(page, "disconnect");
  await expect(page.getByText("Piano desconectado")).toBeVisible();
  await expect(page.getByText(/Última lectura conservada/)).toBeVisible();

  await callMidiTestApi(page, "reconnect");
  await expect(page.getByText("Piano conectado")).toBeVisible();

  await page.setViewportSize({ width: 320, height: 800 });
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

  await waitForSavedInput(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await expect(page.getByText("Piano conectado")).toBeVisible();
  await expect(page.getByLabel("Entrada MIDI")).toHaveValue("nux-e2e-1");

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
  await page.getByLabel("Entrada MIDI").selectOption("nux-e2e-1");
  await expect(page.getByText("Piano conectado")).toBeVisible();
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
