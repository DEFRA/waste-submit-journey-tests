import fs from 'node:fs/promises'
import path from 'node:path'

import { test, expect } from '@playwright/test'

import { apiAuthorization, apiBaseUrl } from '#support/api.js'
import {
  activeScanThreads,
  checkApiScanAddresses,
  runsApiActiveScan,
  selectedProfile
} from '#support/profile.js'
import { acceptedApiAlerts } from '#support/zap-api-accepted-alerts.js'
import { prepareScanDocument, setUpScanData } from '#support/zap-api-setup.js'
import {
  assessApiCoverage,
  describeApiCoverageProblems,
  operationsOf
} from '#support/zap-api.js'
import { toRequest } from '#support/zap-active.js'
import { Zap, assessAlerts, describeFinding } from '#support/zap.js'

import { saveZapReport } from './zap-report.js'

// ZAP's scan of waste-submit-reg-packaging-api (the api-security and api-security-passive profiles), against the API in
// its own Docker Compose stack, started by the API repository's workflow (the run-api-scan action). ZAP reads the API's
// v1 OpenAPI document and sends a request to each operation, its passive scan checks every answer, and in api-security
// its active scan then attacks each operation with the API-Minimal policy, as ZAP's packaged API scan does. Fails on any
// High or Medium alert not in zap-api-accepted-alerts.js, on an operation that got no response other than 401, and on
// a run with no 2xx at all (test/support/zap-api.js).
//
// Two addresses for the API: API_URL is how this machine reaches it (the port compose.yml publishes), for the setup;
// ZAP_API_TARGET is how ZAP reaches it on the compose network, through the stack's TLS proxy (https://api-tls:8443), as
// CDP serves the API over HTTPS. Every URL in ZAP's report uses it.

const profile = selectedProfile()
const activeScan = runsApiActiveScan(profile)

// As the run-api-scan action and compose.api-scan.yml set them up.
const target = process.env.ZAP_API_TARGET
const zapWorkDir = process.env.ZAP_WORK_DIR ?? 'zap-api-work'
const S3_URL = process.env.S3_URL ?? 'http://localhost:4566'
// The emulator's region, FLOCI_DEFAULT_REGION in the API's compose.yml.
const S3_REGION = process.env.S3_REGION ?? 'eu-west-2'

// ZAP's packaged API scan: its active scan rules, and its two HTTP sender scripts, which raise an alert on a 5xx
// response and on a content type an API shouldn't answer with. All in ZAP's image.
const SCAN_POLICY = 'API-Minimal'
const SCRIPTS_DIR = '/home/zap/.ZAP_D/scripts/scripts/httpsender'
const SCRIPTS = [
  `${SCRIPTS_DIR}/AlertOnHttpResponseCodeErrors.js`,
  `${SCRIPTS_DIR}/AlertOnUnexpectedContentTypes.js`
]

// The API's key on every request ZAP sends it, the active scan's included. ZAP keeps replacer rules across sessions,
// so it's removed at the end and any left over removed at the start.
const API_KEY_RULE = 'API scan: the API key'

// ZAP gives up on a response after 20 seconds unless told otherwise; a year's producer material totals can take longer.
const RESPONSE_TIMEOUT_SECONDS = 120
const ACTIVE_SCAN_TIME_LIMIT_MINUTES = 30

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

// The scan's copy of the document, where ZAP can read it: compose.api-scan.yml mounts zapWorkDir at /zap/wrk. The folder
// must be the one ZAP mounted when it started, so it's written into, never removed and made again (npm run clean
// leaves it alone).
async function writeScanDocument(document) {
  await fs.mkdir(zapWorkDir, { recursive: true })
  await fs.writeFile(
    path.join(zapWorkDir, 'openapi.json'),
    JSON.stringify(document, null, 2)
  )
  return '/zap/wrk/openapi.json'
}

async function fetchDocument(apiUrl) {
  const url = new URL('openapi/v1.json', apiUrl)
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) {
    throw new Error(
      `The API's v1 OpenAPI document (${url}) answered ${response.status}: is Swagger on in the stack (compose.zap.yml)?`
    )
  }
  return response.json()
}

// The active scan, stopped however it ends: left running, it would go on attacking after the run has failed.
async function runActiveScan(zap) {
  const scanId = await zap.startActiveScan({
    url: target,
    scanPolicyName: SCAN_POLICY,
    threadsPerHost: activeScanThreads()
  })
  let ended = false
  try {
    let logged = Date.now()
    const finished = await zap.waitForActiveScan(scanId, {
      timeout: ACTIVE_SCAN_TIME_LIMIT_MINUTES * 60_000,
      onProgress: (progress) => {
        if (Date.now() - logged >= 60_000) {
          // eslint-disable-next-line no-console -- the run log's only sign of the scan moving
          console.log(`ZAP active scan of the API: ${progress}%`)
          logged = Date.now()
        }
      }
    })
    ended = true
    return {
      ...finished,
      timeLimitMinutes: ACTIVE_SCAN_TIME_LIMIT_MINUTES,
      problems: finished.completed
        ? []
        : [
            `The active scan stopped at ${finished.progress}% after its ${ACTIVE_SCAN_TIME_LIMIT_MINUTES}-minute limit, so it didn't attack every operation`
          ]
    }
  } finally {
    if (!ended) {
      await zap.stopActiveScan(scanId).catch(() => {})
    }
  }
}

// Setup, import and (in api-security) the active scan. Whatever goes wrong, the API key rule is removed and what got
// that far is given back with the error, so the report can still be saved.
async function scanTheApi(zap, { apiUrl, authorization }) {
  const outcome = {
    scan: activeScan ? { notRun: true, problems: [] } : { notRun: true },
    importWarnings: [],
    values: undefined,
    failure: undefined
  }
  try {
    await zap.setConnectionTimeout(RESPONSE_TIMEOUT_SECONDS)
    await zap.loadHttpSenderScripts(SCRIPTS)
    await zap.replaceRequestHeader({
      description: API_KEY_RULE,
      urlRegex: `^${escapeRegex(new URL(target).origin)}(?:/.*)?$`,
      header: 'Authorization',
      value: authorization
    })

    const document = await fetchDocument(apiUrl)
    outcome.values = await setUpScanData({
      apiUrl,
      s3Url: S3_URL,
      s3Region: S3_REGION,
      authorization
    })
    const file = await writeScanDocument(
      prepareScanDocument(document, outcome.values)
    )

    outcome.importWarnings = await zap.importOpenApiFile({ file, target })
    await zap.waitForPassiveScan()
    if (activeScan) {
      outcome.scan = await runActiveScan(zap)
    }
  } catch (error) {
    outcome.failure = error
  } finally {
    await zap.removeReplacerRule(API_KEY_RULE).catch(() => {})
  }
  return outcome
}

// The report, pass or fail: the alerts and coverage of whatever ran, in zap-report/. Then, if the setup or the scan
// failed, the run fails with its error. If ZAP itself has gone there is no report to save, and that error says more.
async function judgeAndSaveReport(zap, apiUrl, zapVersion, outcome) {
  const { scan, importWarnings, values, failure } = outcome
  try {
    const document = await fetchDocument(apiUrl).catch(() => ({ paths: {} }))
    await zap.waitForPassiveScan()
    const { failing, accepted, other } = assessAlerts(
      await zap.alerts(target),
      acceptedApiAlerts
    )
    const coverage = assessApiCoverage({
      origin: target,
      operations: operationsOf(document),
      requests: (await zap.messages(target)).map(toRequest)
    })
    const coverageProblems = describeApiCoverageProblems(coverage)
    await saveZapReport(
      zap,
      {
        zapVersion,
        target,
        profile,
        modes: activeScan ? ['passive', 'active'] : ['passive'],
        scanPolicy: activeScan ? SCAN_POLICY : undefined,
        importWarnings,
        // What the setup made, as the examples ZAP's import was given (synthetic): to tell, if an operation wasn't
        // reached, whether the import used them.
        scanValues: values,
        activeScan: scan,
        coverage: { ...coverage, problems: coverageProblems },
        failing,
        accepted,
        other
      },
      test.info()
    )
    if (failure) {
      throw failure
    }
    return {
      failing,
      coverageProblems,
      scanProblems: scan.problems ?? []
    }
  } catch (error) {
    throw failure ?? error
  }
}

test(`ZAP ${activeScan ? 'passive and active' : 'passive'} scan of the API: no High or Medium risk alerts`, async () => {
  const apiUrl = apiBaseUrl()
  checkApiScanAddresses({
    ZAP_API_TARGET: target,
    API_URL: apiUrl,
    S3_URL
  })
  test.setTimeout((ACTIVE_SCAN_TIME_LIMIT_MINUTES + 15) * 60_000)

  const zap = new Zap(process.env.ZAP_URL)
  const authorization = apiAuthorization()

  const zapVersion = await zap.version()
  await zap.newSession()
  const outcome = await scanTheApi(zap, { apiUrl, authorization })
  const { failing, coverageProblems, scanProblems } = await judgeAndSaveReport(
    zap,
    apiUrl,
    zapVersion,
    outcome
  )

  expect
    .soft(
      coverageProblems,
      `What the scan reached of the API's v1 operations (see zap-alerts.json, coverage)`
    )
    .toEqual([])
  expect
    .soft(scanProblems, 'The active scan (see zap-alerts.json, activeScan)')
    .toEqual([])
  expect(
    failing.map(describeFinding),
    `High and Medium ZAP alerts on the API (see the ZAP report, and test/support/zap-api-accepted-alerts.js)`
  ).toEqual([])
})
