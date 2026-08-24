import { describe, expect, it } from "vitest";
import {
  getMidiDeviceIdentityKey,
  hasSameMidiDeviceIdentity,
  isNuxNpk10,
  normalizeMidiDeviceText,
  preferNuxNpk10,
} from "@/features/midi/infrastructure/midi-device-identification";

describe("MIDI device identification", () => {
  it("normalizes casing, accents, separators and whitespace", () => {
    expect(normalizeMidiDeviceText("  Chérub—Technology / NPK-10  ")).toBe(
      "cherub technology npk 10",
    );
  });

  it.each([
    "NUX NPK-10",
    "NPK10 MIDI",
    "NPK 10 USB MIDI",
    "nux-npk_10",
    "NUXNPK10USB",
  ])("recognizes a NUX NPK-10 exposed as %s", (name) => {
    expect(isNuxNpk10({ name })).toBe(true);
  });

  it("does not identify another NUX model or a generic Cherub device", () => {
    expect(isNuxNpk10({ name: "NUX NPK-20" })).toBe(false);
    expect(isNuxNpk10({ name: "NUX NPK-100" })).toBe(false);
    expect(
      isNuxNpk10({ name: "Digital Piano", manufacturer: "Cherub Technology" }),
    ).toBe(false);
  });

  it("builds an id-independent identity from normalized labels", () => {
    expect(
      getMidiDeviceIdentityKey({
        name: " NPK-10 ",
        manufacturer: "NUX",
      }),
    ).toBe("nux::npk 10");
    expect(
      hasSameMidiDeviceIdentity(
        { name: "NPK-10", manufacturer: "NUX" },
        { name: "npk 10", manufacturer: "nux" },
      ),
    ).toBe(true);
    expect(hasSameMidiDeviceIdentity({}, {})).toBe(false);
  });

  it("prefers the first detected NPK-10 without hiding other inputs", () => {
    const descriptors = [
      {
        id: "other",
        name: "Other",
        manufacturer: "Acme",
        state: "connected" as const,
        connection: "closed" as const,
        isNuxNpk10: false,
      },
      {
        id: "nux",
        name: "NUX NPK-10",
        manufacturer: "Cherub",
        state: "connected" as const,
        connection: "closed" as const,
        isNuxNpk10: true,
      },
    ];

    expect(preferNuxNpk10(descriptors)?.id).toBe("nux");
  });
});
