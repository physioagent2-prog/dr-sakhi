import { defineConfig, devices } from "@playwright/test";

// Starts the backend (in-memory database, demo data) and the Vite dev server, then runs the tests.
// Python must be on PATH with backend/requirements-dev.txt installed (set PYTHON to override).
const python = process.env.PYTHON ?? "python";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  // Tests share one backend and its data, so run them one at a time.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:5173",
    trace: "off",
    // Optional: point at an already-installed Chromium instead of `npx playwright install`
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      command: `${python} -m uvicorn app.main:app --port 8000`,
      cwd: "../backend",
      url: "http://127.0.0.1:8000/api/health",
      env: { APP_ENV: "local", USE_IN_MEMORY_DB: "true", SEED_DEMO_DATA: "true", SERVE_WEB: "false" },
      reuseExistingServer: !process.env.CI,
    },
    {
      // The clinic app's tests (billing, register, schedule, assess) change clinic settings and sign in often, so they have a backend of their own.
      // Emails are on, but the in-memory SES has never verified this sender: sending must fail visibly, never pretend.
      command: `${python} -m uvicorn app.main:app --port 8001`,
      cwd: "../backend",
      url: "http://127.0.0.1:8001/api/health",
      env: { APP_ENV: "local", USE_IN_MEMORY_DB: "true", SEED_DEMO_DATA: "true", SERVE_WEB: "false", SES_FROM_EMAIL: "billing@sender.example", AI_MOCK: "true", EMAIL_DNS_CHECK: "false" },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: "npm run dev -- --host 127.0.0.1",
      url: "http://127.0.0.1:5173",
      reuseExistingServer: !process.env.CI,
    },
  ],
});
