import { defineConfig, devices } from "@playwright/test";

/**
 * Browser-Tests (tests/e2e). Ohne weitere Angaben startet Playwright selbst einen
 * Entwicklungsserver mit einer frischen, leeren Datenbank:
 *
 *   npm run test:e2e
 *
 * Gegen einen schon laufenden Server testen (dann wird keiner gestartet):
 *
 *   E2E_BASE_URL=http://127.0.0.1:3000 E2E_DATA_DIR=./data npm run test:e2e
 *
 * Geprüft wird in Chromium, einmal als iPhone und einmal als Desktop. Safari selbst lässt sich
 * hier nicht automatisieren – was auf einem echten iPhone zu prüfen ist, steht in der README.
 */
const PORT = 4500;
const externalUrl = process.env.E2E_BASE_URL;
const baseURL = externalUrl ?? `http://127.0.0.1:${PORT}`;
const dataDir = process.env.E2E_DATA_DIR ?? ".e2e-data";

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    trace: "off",
    screenshot: "only-on-failure",
    // Für Aufnahmen im Test: Chromium liefert ein künstliches Mikrofon- und Kamerabild und fragt nicht nach.
    launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
  },
  projects: [
    { name: "iphone", use: { ...devices["iPhone 15 Pro"], browserName: "chromium" } },
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: externalUrl
    ? undefined
    : {
        command: `rm -rf ${dataDir} && npx next dev -H 127.0.0.1 -p ${PORT}`,
        url: `${baseURL}/api/health`,
        reuseExistingServer: false,
        timeout: 180_000,
        env: {
          NEXT_DIST_DIR: ".next-e2e",
          DATA_DIR: dataDir,
          APP_ORIGIN: baseURL,
          AI_PROVIDER: "mock",
          ADMIN_EMAILS: "chefin@example.org",
        },
      },
});
