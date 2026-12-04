import {defineConfig, devices} from '@playwright/test';

// PW_CHROMIUM lets environments with a preinstalled Chromium skip the download.
const executablePath = process.env.PW_CHROMIUM || undefined;
// PW_PORT lets several runs (e.g. in separate worktrees) share a machine.
const port = Number(process.env.PW_PORT || 4173);

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: {width: 1440, height: 900},
    launchOptions: {executablePath},
  },
  projects: [{name: 'chromium', use: {...devices['Desktop Chrome'], viewport: {width: 1440, height: 900}}}],
  webServer: {
    command: `npm run build:app && npx vite preview --port ${port} --strictPort`,
    port,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
