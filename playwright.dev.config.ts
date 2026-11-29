import { defineConfig, devices } from "@playwright/test";

const DEV_BASE_URL = "http://127.0.0.1:3200";

export default defineConfig({
  testDir: "./e2e-dev",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: "list",
  timeout: 60_000,
  expect: {
    timeout: 20_000,
  },
  use: {
    baseURL: DEV_BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium-dev-strict-mode",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command:
      "npm run dev -- --hostname 127.0.0.1 --port 3200",
    env:{PIANO_E2E_DIST_DIR:".next-e2e-dev",PIANO_LOCAL_ONLY:"1"},
    url: DEV_BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
