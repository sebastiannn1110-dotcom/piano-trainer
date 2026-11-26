import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
const dev = process.env.PIANO_AUDIO_DEV === "1";
const realProvider = process.env.PIANO_TEST_AUDIO_REMOTE === "1" || process.env.PIANO_TEST_AUDIO_YOUTUBE === "1";
const env = { PIANO_LOCAL_ONLY: "1", PIANO_AUDIO_PORT: "8767", PIANO_AUDIO_DATA: process.env.PIANO_AUDIO_E2E_DATA ?? path.join(process.cwd(), ".local/audio-e2e", String(Date.now())), ...(dev ? { PIANO_E2E_DIST_DIR: ".next-audio-e2e" } : {}) };
export default defineConfig({
  testDir: "./e2e-audio", workers: 1, fullyParallel: false, timeout: 90_000,
  testIgnore: [...(process.env.PIANO_TEST_AUDIO_REMOTE === "1" ? [] : ["**/remote-source.spec.ts"]), ...(process.env.PIANO_TEST_AUDIO_YOUTUBE === "1" ? [] : ["**/youtube-source.spec.ts", "**/youtube-source-control.spec.ts"])],
  outputDir: "test-results-audio",
  expect: { timeout: 25_000 }, reporter: "list",
  use: { baseURL: "http://127.0.0.1:3300", trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: dev ? "audio-strict" : "audio-production", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    { command: realProvider ? "npm run audio:service" : "npm run audio:service -- --e2e-fixture", url: "http://127.0.0.1:8767/health", env, reuseExistingServer: false, timeout: 60_000 },
    { command: `npm run ${dev ? "dev" : "start"} -- --hostname 127.0.0.1 --port 3300`, url: "http://127.0.0.1:3300", env, reuseExistingServer: false, timeout: 120_000 },
  ],
});
