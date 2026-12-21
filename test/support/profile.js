// PROFILE chooses what a run does. The CDP Portal sets it from the Run form's Profile field, the run-journey-tests
// action from its `profile` input, and anyone can set it by hand. Not set, the run does everything.
//
//   frontend       the frontend journeys only, through ZAP where there is one
//   api            the API checks only (test/api): no browser, no sign-in, no ZAP
//   accessibility  the @accessibility tests only (entrypoint.sh)
//   compatibility  the @compat tests on BrowserStack (entrypoint.sh)
//   security       the frontend journeys through ZAP, then ZAP's active scan of the frontend (test/support/zap-active.js),
//                  signed in. Only against the frontend in compose.yml, never a CDP environment
//   security-cdp   the same, from the CDP Portal, against perf-test only
//   api-security   ZAP's scan of waste-submit-reg-packaging-api's v1 OpenAPI document, passive and active
//                  (test/security/zap-api-scan.spec.js). Only against the API in its own Docker Compose stack, never
//                  a CDP environment: the run-api-scan action, from the API repository's workflow
//   api-security-passive  the same, passive only, for the API's pull requests

import { COMPOSE_FRONTEND_URL, cdpFrontendUrl } from './frontend-url.js'

export const DEFAULT_PROFILE = 'default'

const PROFILES = [
  DEFAULT_PROFILE,
  'frontend',
  'api',
  'accessibility',
  'compatibility',
  'security',
  'security-cdp',
  'api-security',
  'api-security-passive'
]

const API_SCAN_PROFILES = ['api-security', 'api-security-passive']

// The one CDP environment the active scan may attack (security-cdp). It sends thousands of requests and leaves what
// they submit behind, so never dev or test, which other teams test in, and never prod.
const ACTIVE_SCAN_ENVIRONMENT = 'perf-test'

// The Portal's Profile field is free text, so a typo fails the run instead of quietly running everything.
export function selectedProfile(env = process.env) {
  const profile = env.PROFILE || DEFAULT_PROFILE
  if (!PROFILES.includes(profile)) {
    throw new Error(
      `Unknown PROFILE "${profile}". Leave it unset to run everything, or use one of: ${PROFILES.slice(1).join(', ')}`
    )
  }
  // The active scan sends thousands of attack requests and leaves what they submit behind. CDP runs set ENVIRONMENT.
  if (profile === 'security' && env.ENVIRONMENT) {
    throw new Error(
      `The security profile runs ZAP's active scan against compose.yml, never a CDP environment (ENVIRONMENT=${env.ENVIRONMENT}). Run it on GitHub (the security-scan workflow), or use PROFILE=security-cdp against ${ACTIVE_SCAN_ENVIRONMENT}`
    )
  }
  // The API scan creates submissions and, in the full scan, sends thousands of attack requests that write to the API.
  if (API_SCAN_PROFILES.includes(profile) && env.ENVIRONMENT) {
    throw new Error(
      `The ${profile} profile scans the API in its own Docker Compose stack, never a CDP environment (ENVIRONMENT=${env.ENVIRONMENT}). Run it from the API repository's ZAP API scan workflow, or locally (the README, API scan)`
    )
  }
  if (
    profile === 'security-cdp' &&
    env.ENVIRONMENT !== ACTIVE_SCAN_ENVIRONMENT
  ) {
    throw new Error(
      `The security-cdp profile runs ZAP's active scan only against ${ACTIVE_SCAN_ENVIRONMENT} (ENVIRONMENT=${env.ENVIRONMENT || 'not set'}). Against compose.yml, use PROFILE=security`
    )
  }
  return profile
}

export const runsApiScan = (profile) => API_SCAN_PROFILES.includes(profile)

export const runsApiActiveScan = (profile) => profile === 'api-security'

export const runsFrontend = (profile) =>
  profile !== 'api' && !runsApiScan(profile)

export const runsApi = (profile) =>
  profile === DEFAULT_PROFILE || profile === 'api'

export const runsActiveScan = (profile) =>
  profile === 'security' || profile === 'security-cdp'

// The only site each security profile may attack. selectedProfile checks ENVIRONMENT, but FRONTEND_URL overrides it
// (playwright.config.js), so this checks the address the run will really use: exact origins, so a new environment or
// a typo is refused rather than scanned.
const ACTIVE_SCAN_TARGETS = {
  security: COMPOSE_FRONTEND_URL,
  'security-cdp': cdpFrontendUrl(ACTIVE_SCAN_ENVIRONMENT)
}

export function checkActiveScanTarget(profile, baseURL) {
  const allowed = ACTIVE_SCAN_TARGETS[profile]
  if (allowed && new URL(baseURL).origin !== allowed) {
    throw new Error(
      `PROFILE=${profile} runs ZAP's active scan only against ${allowed}, not ${baseURL}. Leave FRONTEND_URL unset`
    )
  }
}

// The API scan, and the setup that writes its data, may only reach the API's Docker Compose stack: a compose service name
// (no dots) or this machine, over https (the TLS proxy in front of the API, as CDP serves it) or http. Anything with a dot
// in its host is somewhere else (a CDP environment, the internet), so it's refused. addresses names each one the run
// uses: ZAP_API_TARGET (how ZAP reaches the API), API_URL and S3_URL (how the setup does).
export function checkApiScanAddresses(addresses) {
  for (const [name, url] of Object.entries(addresses)) {
    if (!url) {
      throw new Error(
        `Set ${name} to its address in the API's compose stack (the README, API scan)`
      )
    }
    const { protocol, hostname } = new URL(url)
    const local =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      !hostname.includes('.')
    if (!['https:', 'http:'].includes(protocol) || !local) {
      throw new Error(
        `The API scan only reaches the API's compose stack (a service name such as https://api-tls:8443, or localhost), but ${name} is ${url}`
      )
    }
  }
}

// How long the active scan may take before the run fails (test/support/zap-active.js). On CDP every request goes through
// the platform proxy, so it's slower; 60 minutes keeps the whole run, journeys included, inside the Portal's limit.
export const scanTimeLimitMinutes = (profile) =>
  profile === 'security-cdp' ? 60 : 30

// How many requests ZAP's active scan sends at once. Left to ZAP it's twice the machine's cores (24 on a 12-core laptop,
// 8 on a 4-core GitHub runner), and the DOM-based cross-site scripting rule (40026) drives a headless Firefox in each of
// them, about 0.4 GiB apiece: 24 of them filled a 12 GiB Docker VM and ZAP was killed. A fixed count keeps ZAP's memory
// the same everywhere, under the limit compose.yml gives it. ZAP_ACTIVE_SCAN_THREADS changes it, from 1 to 24.
export const DEFAULT_ACTIVE_SCAN_THREADS = 8

export function activeScanThreads(env = process.env) {
  const value = env.ZAP_ACTIVE_SCAN_THREADS
  if (value === undefined || value === '') {
    return DEFAULT_ACTIVE_SCAN_THREADS
  }
  const threads = Number(value)
  if (!Number.isInteger(threads) || threads < 1 || threads > 24) {
    throw new Error(
      `ZAP_ACTIVE_SCAN_THREADS must be a whole number from 1 to 24, not ${value}`
    )
  }
  return threads
}
