import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);

/**
 * End-to-end tests against the PRODUCTION build (`next build` + `next start`).
 * WebGL runs in software (SwiftShader) so the map and the 3D layer work headless.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    // HTTP/2 is off because headless Chrome on the test machine stalled on HTTP/2 tile requests to
    // tiles.openfreemap.org (they never completed), while curl over HTTP/2 and Chrome over HTTP/1.1 got them in seconds.
    launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-http2", "--disable-quic"] },
  },
  projects: [
    {
      name: "chrome",
      // Installed Google Chrome by default (no browser download needed); set E2E_CHANNEL=chromium after
      // `pnpm exec playwright install chromium` to use Playwright's own build instead.
      use: { ...devices["Desktop Chrome"], channel: process.env.E2E_CHANNEL ?? "chrome", viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: `pnpm start --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
