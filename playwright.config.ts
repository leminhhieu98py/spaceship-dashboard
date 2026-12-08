import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3216);

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["iPhone 14"], defaultBrowserType: "chromium" } },
  ],
  webServer: {
    command: `npm run ${process.env.E2E_PRODUCTION === "1" ? "start" : "dev"} -- --hostname 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: { DATA_MODE: "demo", AI_PROVIDER: "demo", SESSION_SIGNING_SECRET: "playwright-only-local-secret-32-characters" },
  },
});
