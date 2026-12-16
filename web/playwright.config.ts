import { defineConfig } from '@playwright/test'

const preview = process.env.OPENLIFE_UI_PREVIEW === '1'
const port = 4175
const url = `http://127.0.0.1:${port}`
if (preview) process.env.OPENLIFE_E2E_URL = url

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  use: { browserName: 'chromium' },
  ...(preview && {
    testMatch: ['**/cabinet.spec.ts', '**/entry-workspace.spec.ts', '**/meeting-wizard.spec.ts', '**/record.spec.ts'],
  }),
  webServer: [
    ...(preview ? [{command:`npm exec --offline -- vite preview --host 127.0.0.1 --port ${port} --strictPort`, url}] : []),
    {command:'npm run demo -- --port 4176 --strictPort', url:'http://127.0.0.1:4176'},
  ],
})
