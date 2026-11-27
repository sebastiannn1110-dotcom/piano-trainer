import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync } from "node:fs";
import path from "node:path";
function run(args, env = process.env) {
  const result = spawnSync(process.execPath, args, { stdio: "inherit", env, shell: false });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
run(["scripts/audio-quality.mjs", "--fixtures-only"]);
run(["scripts/media-fixtures.mjs"]);
const remote = process.argv.includes("--remote");
const saved = process.argv.includes("--youtube-saved");
const control = process.argv.includes("--youtube-control");
const youtube = process.argv.includes("--youtube") || saved || control;
if (remote && youtube) throw new Error("Elige --remote o --youtube para ejecutar una adquisición real a la vez.");
const savedEnv = {};
if (saved) {
  // Copy real persisted records; never replace acquisition with fixture responses.
  const directory = mkdtempSync(path.resolve(".local/audio-youtube-reopen-"));
  cpSync(".local/audio-youtube-validation", directory, { recursive: true });
  Object.assign(savedEnv, { PIANO_TEST_AUDIO_SAVED: "1", PIANO_AUDIO_E2E_DATA: directory });
}
run(["node_modules/@playwright/test/cli.js", "test", "--config=playwright.audio.config.ts", ...(remote ? ["remote-source.spec.ts"] : youtube ? [control ? "youtube-source-control.spec.ts" : "youtube-source.spec.ts"] : [])], { ...process.env, ...(process.argv.includes("--dev") ? { PIANO_AUDIO_DEV: "1" } : {}), ...(remote ? { PIANO_TEST_AUDIO_REMOTE: "1" } : {}), ...(youtube ? { PIANO_TEST_AUDIO_YOUTUBE: "1" } : {}), ...savedEnv });
