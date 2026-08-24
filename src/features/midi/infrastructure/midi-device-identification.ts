import type { MidiInputDescriptor } from "@/features/midi/infrastructure/midi-gateway";

/**
 * Produces a stable comparison value for browser-provided MIDI labels.
 * USB drivers vary in casing, punctuation and accent composition.
 */
export function normalizeMidiDeviceText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export interface MidiDeviceIdentity {
  readonly name?: string | null;
  readonly manufacturer?: string | null;
}

/**
 * The Windows driver can expose labels such as "NUX NPK-10", "NPK10 MIDI"
 * or just "NPK-10". The model token is more reliable than the manufacturer,
 * which is sometimes blank or reported as Cherub Technology.
 */
export function isNuxNpk10(device: MidiDeviceIdentity): boolean {
  const compactName = normalizeMidiDeviceText(device.name).replace(/\s+/g, "");
  return /npk10(?!\d)/.test(compactName);
}

/** A conservative fallback identity for reconnecting when a port id changes. */
export function getMidiDeviceIdentityKey(device: MidiDeviceIdentity): string {
  const manufacturer = normalizeMidiDeviceText(device.manufacturer);
  const name = normalizeMidiDeviceText(device.name);
  return `${manufacturer}::${name}`;
}

export function hasSameMidiDeviceIdentity(
  left: MidiDeviceIdentity,
  right: MidiDeviceIdentity,
): boolean {
  const identity = getMidiDeviceIdentityKey(left);
  return identity !== "::" && identity === getMidiDeviceIdentityKey(right);
}

export function preferNuxNpk10(
  inputs: readonly MidiInputDescriptor[],
): MidiInputDescriptor | null {
  return inputs.find((input) => input.isNuxNpk10) ?? null;
}
