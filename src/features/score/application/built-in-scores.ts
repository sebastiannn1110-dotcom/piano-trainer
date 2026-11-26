import { LEARNING_SONGS } from "@/features/learning/domain/learning-songs";
export interface BuiltInScoreDefinition {
  readonly id: string;
  readonly title: string;
  readonly path: string;
}

export const BUILT_IN_SCORES: readonly BuiltInScoreDefinition[] = Object.freeze([
  ...LEARNING_SONGS,
  Object.freeze({
    id: "do-re-mi",
    title: "Ejercicio de prueba — Do Re Mi",
    path: "/scores/do-re-mi.musicxml",
  }),
  Object.freeze({
    id: "do-mi-sol",
    title: "Ejercicio de prueba — Do Mi Sol",
    path: "/scores/do-mi-sol.musicxml",
  }),
]);

export const DEFAULT_BUILT_IN_SCORE_ID: BuiltInScoreDefinition["id"] =
  "do-re-mi";

export function getBuiltInScore(
  id: string,
): BuiltInScoreDefinition | null {
  return BUILT_IN_SCORES.find((score) => score.id === id) ?? null;
}

export async function fetchBuiltInScore(
  definition: BuiltInScoreDefinition,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(definition.path, {
    credentials: "same-origin",
    headers: { Accept: "application/vnd.recordare.musicxml+xml, application/xml, text/xml" },
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) {
    throw new Error(
      `Could not load built-in score ${definition.id}: HTTP ${response.status}`,
    );
  }
  return response.text();
}
