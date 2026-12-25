import {defineConfig, devices} from '@playwright/test';

const E2E_PORT = Number(process.env.E2E_PORT || '3100');
const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: process.env.CI ? [['list'], ['html', {open: 'never'}]] : [['list']],
  use: {
    baseURL: E2E_BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {...devices['Desktop Chrome']},
    },
    {
      name: 'webkit',
      use: {...devices['Desktop Safari']},
    },
  ],
  webServer: {
    command: 'node build/server.cjs',
    url: `${E2E_BASE_URL}/api/ready`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(E2E_PORT),
      HOST: '127.0.0.1',
      APP_URL: E2E_BASE_URL,
      FIREBASE_PROJECT_ID: 'demo-shelfspace',
      FIRESTORE_DATABASE_ID: '(default)',
      FIRESTORE_EMULATOR_HOST:
        process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085',
      FIREBASE_AUTH_EMULATOR_HOST:
        process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099',
      FIREBASE_SERVICE_ACCOUNT_KEY: '',
      GEMINI_API_KEY: '',
      GOOGLE_MAPS_API_KEY: '',
      VITE_GOOGLE_MAPS_API_KEY: '',
      RATE_LIMIT_STORE: 'memory',
      LOG_LEVEL: 'warn',
      LOG_FORMAT: 'json',
    },
  },
});
