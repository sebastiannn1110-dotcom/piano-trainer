/** Runtime-only capabilities: selecting a web image never changes access control. */
export type ServerProfile = "full" | "web-only";

export function serverProfile(): ServerProfile {
  const profile = process.env.PIANO_SERVER_PROFILE ?? "full";
  if (profile !== "full" && profile !== "web-only") {
    throw new Error("PIANO_SERVER_PROFILE debe ser full o web-only.");
  }
  return profile;
}

export function serverFeatures(): { audio: boolean; omr: boolean } {
  const full = serverProfile() === "full";
  return { audio: full, omr: full };
}
