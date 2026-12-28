import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:1442";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.ui.ts",
  workers: 2,
  fullyParallel: true,
  use: {
    baseURL,
    browserName: "chromium",
    locale: "zh-CN",
    colorScheme: "dark",
    viewport: { width: 1200, height: 800 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run preview -- --host 127.0.0.1 --port 1442 --strictPort",
    url: baseURL,
    reuseExistingServer: false,
  },
});
