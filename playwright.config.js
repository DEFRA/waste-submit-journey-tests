import { defineConfig, devices } from '@playwright/test'

import { apiBaseUrl, gatewayHeaders } from './test/support/api.js'
import { cleanUpApiUrl } from './test/support/clean-up.js'
import {
  checkActiveScanTarget,
  runsActiveScan,
  runsApi,
  runsApiScan,
  runsFrontend,
  scanTimeLimitMinutes,
  selectedProfile
} from './test/support/profile.js'
import {
  COMPOSE_FRONTEND_URL,
  cdpFrontendUrl
} from './test/support/frontend-url.js'
import { SIGNED_IN_STATE } from './test/support/sign-in.js'

// PROFILE chooses what runs: everything, the frontend journeys only, or the API checks only (test/support/profile.js).
const profile = selectedProfile()
const frontend = runsFrontend(profile)

// When ZAP_URL is set, every request the tests make goes through OWASP ZAP, which scans it for security issues
// (test/support/zap.js). entrypoint.sh sets it on CDP and the run-journey-tests action on GitHub. The scan is of the
// frontend, so a run without the frontend journeys doesn't use it.
const zapUrl = frontend ? process.env.ZAP_URL : undefined

// The security profiles add ZAP's active scan (test/support/zap-active.js), which only ZAP can run: security against
// compose.yml, security-cdp against perf-test (test/support/profile.js).
const activeScan = runsActiveScan(profile)
if (activeScan && !zapUrl) {
  throw new Error(
    `PROFILE=${profile} runs ZAP's active scan: set ZAP_URL (npm run test:security:active, or the README, Active scan)`
  )
}

// On CDP the Portal sets ENVIRONMENT (dev, test, perf-test). Locally the frontend runs in epr-local-environment
// (submit-data profile) on port 8019; FRONTEND_URL overrides either. Scanning locally, ZAP and the frontend both run in
// this repo's compose.yml, where the frontend is https://localhost:3000 (https-proxy; see the comments there).
const baseURL =
  process.env.FRONTEND_URL ||
  (process.env.ENVIRONMENT
    ? cdpFrontendUrl(process.env.ENVIRONMENT)
    : zapUrl
      ? COMPOSE_FRONTEND_URL
      : 'http://localhost:8019')

// The active scan attacks whatever baseURL is, so only the one site its profile allows.
checkActiveScanTarget(profile, baseURL)

// The browser hands every URL to ZAP. ZAP in Docker takes localhost to mean its own container's network, which it
// shares with compose.yml's https-proxy: so localhost:3000 reaches the frontend there, and any other localhost address
// would fail on every page instead of scanning the frontend.
const { host } = new URL(baseURL)
if (
  zapUrl &&
  /^(localhost|127\.|\[::1\])/.test(host) &&
  host !== new URL(COMPOSE_FRONTEND_URL).host
) {
  throw new Error(
    `ZAP can't reach ${baseURL}: to ZAP, localhost is its own container. Leave FRONTEND_URL unset to scan the frontend in compose.yml (${COMPOSE_FRONTEND_URL}).`
  )
}

// On CDP every outbound request goes through the platform proxy (HTTP_PROXY, localhost:3128). ZAP takes its place
// when scanning, and passes the traffic on to the platform proxy itself (entrypoint.sh).
const proxyServer = zapUrl || process.env.HTTP_PROXY
const proxy = proxyServer ? { server: proxyServer } : undefined

// With ZAP: zap-setup checks ZAP is up and starts a new session before the tests, and zap-alerts reads what it found
// once they've all finished, pass or fail. Neither needs a browser. In the security profile zap-active-scan takes
// zap-alerts' place (and in security-cdp): it signs in again in a browser, runs the active scan, then reads the alerts of
// both scans.
const zapAlertsProject = activeScan
  ? {
      name: 'zap-active-scan',
      testDir: './test/security',
      testMatch: 'zap-active-scan.teardown.js',
      use: { ...devices['Desktop Chrome'] },
      // The scan's time limit, plus signing in, reading what it sent and waiting for the passive scan.
      timeout: (scanTimeLimitMinutes(profile) + 15) * 60_000
    }
  : {
      name: 'zap-alerts',
      testDir: './test/security',
      testMatch: 'zap-alerts.teardown.js',
      // Waiting for the passive scan to finish can take up to two minutes (test/support/zap.js).
      timeout: 180_000
    }
const zapProjects = zapUrl
  ? [
      {
        name: 'zap-setup',
        testDir: './test/security',
        testMatch: 'zap.setup.js',
        teardown: zapAlertsProject.name
      },
      zapAlertsProject
    ]
  : []

// Sanity checks of the backend API (test/api), run where there is an API to call: a CDP environment, or API_URL.
// No browser and no sign-in. They call the API directly, as other CDP services do, so not through ZAP: the security
// scan is of the frontend, and ZAP gives up on a response after 20 seconds, which a whole year's producer material
// totals can take longer than.
const apiUrl = runsApi(profile) ? apiBaseUrl() : undefined

// The API's own proxy. A project's `proxy: undefined` doesn't turn the top-level one off: Playwright ignores an
// undefined option and uses the top-level `use`, which is ZAP when scanning. So it's named: on CDP the platform proxy,
// as every outbound call there needs; elsewhere, the top-level proxy if there is one, with the API's host bypassing it.
const apiProxyFor = (url) =>
  process.env.HTTP_PROXY
    ? { server: process.env.HTTP_PROXY }
    : proxy
      ? { ...proxy, bypass: new URL(url).hostname }
      : undefined

// gatewayHeaders: the CDP gateway's API key, when the checks run from a machine (test/support/api.js).
const apiUse = (url) => ({
  baseURL: url,
  proxy: apiProxyFor(url),
  extraHTTPHeaders: gatewayHeaders()
})

// A run asked for the API checks alone must not pass with none.
if (profile === 'api' && !apiUrl) {
  throw new Error(
    'PROFILE=api needs an API to call: set ENVIRONMENT (a CDP environment) or API_URL'
  )
}

const apiProjects = apiUrl
  ? [
      {
        name: 'api',
        testDir: './test/api',
        use: apiUse(apiUrl)
      }
    ]
  : []

// The API scan profiles (api-security, api-security-passive): ZAP's scan of the API in its own compose stack
// (test/security/zap-api-scan.spec.js), and nothing else. No browser: the run-api-scan action sets the addresses.
const apiScan = runsApiScan(profile)
if (apiScan) {
  const missing = ['ZAP_URL', 'ZAP_API_TARGET', 'API_URL'].filter(
    (name) => !process.env[name]
  )
  if (missing.length) {
    throw new Error(
      `PROFILE=${profile} scans the API in its compose stack: set ${missing.join(', ')} (npm run test:security:api, or the README, API scan)`
    )
  }
}
const apiScanProjects = apiScan
  ? [
      {
        name: 'zap-api-scan',
        testDir: './test/security',
        testMatch: 'zap-api-scan.spec.js'
      }
    ]
  : []

// B2C stub mode (compose.b2c-stub.yml): the frontend sends the browser to the stub by its compose service name. Through
// ZAP, ZAP resolves it in compose's network; without ZAP, the browser on this machine maps it to 127.0.0.1, where the
// stub's port is published. A real tenant needs neither.
const B2C_STUB_HOST = 'waste-submit-stubs'
const launchOptions =
  process.env.B2C_STUB === 'true'
    ? { args: [`--host-resolver-rules=MAP ${B2C_STUB_HOST} 127.0.0.1`] }
    : {}

// clean-up deletes the test organisation's submissions before the journeys, so they start with none. Only where there is
// a real API: compose.yml's is a stub that keeps nothing (test/support/clean-up.js).
const cleanUpUrl = cleanUpApiUrl(profile)
const cleanUpProjects = cleanUpUrl
  ? [
      {
        name: 'clean-up',
        testDir: './test/clean-up',
        testMatch: 'submissions.setup.js',
        use: apiUse(cleanUpUrl)
      }
    ]
  : []

// sign-in signs the test user in through Azure AD B2C once and saves the browser's cookies; the journey tests start
// from them (test/auth/sign-in.setup.js). With ZAP, sign-in runs after zap-setup, so the new ZAP session sees it.
const frontendProjects = frontend
  ? [
      ...zapProjects,
      ...cleanUpProjects,
      {
        name: 'sign-in',
        testDir: './test/auth',
        testMatch: 'sign-in.setup.js',
        use: { ...devices['Desktop Chrome'], launchOptions },
        dependencies: [
          ...(zapUrl ? ['zap-setup'] : []),
          ...cleanUpProjects.map(({ name }) => name)
        ]
      },
      {
        name: 'chromium',
        use: {
          ...devices['Desktop Chrome'],
          launchOptions,
          storageState: SIGNED_IN_STATE
        },
        dependencies: ['sign-in']
      }
    ]
  : []

export default defineConfig({
  testDir: './test/specs',
  forbidOnly: !!process.env.CI,
  workers: 1,
  timeout: 60_000,
  reporter: [['list'], ['allure-playwright', { resultsDir: 'allure-results' }]],
  use: {
    baseURL,
    proxy,
    ignoreHTTPSErrors: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  // The device settings live on the project, not the top-level `use`: the BrowserStack run
  // (playwright.compatibility.config.js) keeps `use` but replaces the projects with its real browsers.
  projects: [...frontendProjects, ...apiProjects, ...apiScanProjects]
})
