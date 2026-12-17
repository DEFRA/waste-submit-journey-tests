import { test as teardown, expect } from '@playwright/test'

import { ReportPackagingDataUploadPage } from '#page-objects/report-packaging-data-upload.page.js'
import {
  activeScanThreads,
  checkActiveScanTarget,
  scanTimeLimitMinutes,
  selectedProfile
} from '#support/profile.js'
import { signInThroughB2C } from '#support/sign-in.js'
import { acceptedAlerts } from '#support/zap-accepted-alerts.js'
import {
  assessActiveScan,
  COOKIE_RULE,
  describeActiveScanProblems,
  originRegex,
  scanExclusions,
  toRequest
} from '#support/zap-active.js'
import { Zap, assessAlerts, describeFinding } from '#support/zap.js'

import { saveZapReport } from './zap-report.js'

const CONTEXT = 'waste-submit-reg-packaging-fe'
// 30 minutes in compose.yml (security), 60 on perf-test (security-cdp).
const profile = selectedProfile()
const timeLimitMinutes = scanTimeLimitMinutes(profile)
const CHECK_YOUR_UPLOAD_URL =
  /\/report-packaging-data\/check-your-answers\?submission=[0-9a-f-]{36}$/

// A session of its own for the scan. A journey may have ended the one the tests share (signing out, or clearing
// cookies to test an ended session), and the scan would then replay a dead cookie on every request. Signed in again
// through ZAP, with a file uploaded, so the pages that need an upload in the session have one. Gives the cookies the
// scan sends on each of its requests, whatever cookies the request it replays had.
async function signInForTheScan(page, baseURL, origin) {
  await page.goto('/', { timeout: 60_000 })
  await signInThroughB2C(page, baseURL)
  await page.goto('/cookies')
  const uploadPage = new ReportPackagingDataUploadPage(page)
  await uploadPage.open()
  await uploadPage.upload()
  await expect(page).toHaveURL(CHECK_YOUR_UPLOAD_URL, { timeout: 60_000 })
  return (await page.context().cookies(origin))
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ')
}

// Runs the active scan with that session and says what it did (test/support/zap-active.js). However it ends, the scan
// is stopped and the cookie rule removed: left running, the scan would go on attacking after the run has failed, on
// perf-test with no one watching.
async function runActiveScan(zap, origin, cookieHeader) {
  let scanId
  let scanEnded = false
  try {
    await zap.replaceCookieHeader({
      description: COOKIE_RULE,
      urlRegex: originRegex(origin),
      cookieHeader
    })
    const contextId = await zap.newContext(CONTEXT, {
      include: originRegex(origin),
      exclude: scanExclusions(origin, profile)
    })

    scanId = await zap.startActiveScan({
      url: origin,
      contextId,
      threadsPerHost: activeScanThreads()
    })
    let logged = Date.now()
    // At its time limit this stops the scan itself, and says it didn't finish.
    const finished = await zap.waitForActiveScan(scanId, {
      timeout: timeLimitMinutes * 60_000,
      onProgress: (progress) => {
        if (Date.now() - logged >= 60_000) {
          // eslint-disable-next-line no-console -- the run log's only sign of a 30-minute scan moving
          console.log(`ZAP active scan: ${progress}%`)
          logged = Date.now()
        }
      }
    })
    scanEnded = true

    return assessActiveScan({
      origin,
      profile,
      ...finished,
      timeLimitMinutes,
      journeyUrls: await zap.urls(origin),
      scanRequests: (await zap.activeScanMessages(scanId)).map(toRequest)
    })
  } finally {
    if (scanId !== undefined && !scanEnded) {
      await zap.stopActiveScan(scanId).catch(() => {})
    }
    // Not there if the run failed before adding it; ZAP's error for that would hide the one that matters.
    await zap.removeReplacerRule(COOKIE_RULE).catch(() => {})
  }
}

// Saves the ZAP report and zap-alerts.json whatever happened to the scan: the passive scan's alerts from the journeys
// at least, and what the scan did if it got that far. When the scan failed, the run then fails with its error. If ZAP
// itself has gone there is no report to save, and the scan's error says more than the report's would.
async function saveReportWhateverHappened(zap, origin, { scan, failure }) {
  try {
    await zap.waitForPassiveScan()
    const { failing, accepted, other } = assessAlerts(
      await zap.alerts(origin),
      acceptedAlerts
    )
    const problems = scan
      ? describeActiveScanProblems(scan)
      : [`The active scan didn't run to the end: ${failure.message}`]

    await saveZapReport(
      zap,
      {
        zapVersion: await zap.version(),
        target: origin,
        activeScan: scan ? { ...scan, problems } : { notRun: true, problems },
        failing,
        accepted,
        other
      },
      teardown.info()
    )
    if (failure) {
      throw failure
    }
    return { failing, problems }
  } catch (error) {
    throw failure ?? error
  }
}

// The security and security-cdp profiles' teardown, in place of zap-alerts: runs after the journey tests, pass or
// fail, with ZAP_URL set. The journeys have gone through ZAP, so it holds every page and request they made. ZAP's
// active scan replays those requests with attack values in them, signed in, then the run fails on what it found: the
// same High and Medium rule, and the same accepted alerts, as the passive scan.
teardown(
  'ZAP active scan: no High or Medium risk alerts',
  async ({ page, baseURL }) => {
    const zap = new Zap(process.env.ZAP_URL)
    // Checked again here, just before the attack, in case the config ever builds baseURL another way.
    checkActiveScanTarget(profile, baseURL)
    const origin = new URL(baseURL).origin

    const outcome = await signInForTheScan(page, baseURL, origin)
      .then((cookieHeader) => runActiveScan(zap, origin, cookieHeader))
      .then(
        (scan) => ({ scan }),
        (failure) => ({ failure })
      )
    const { failing, problems } = await saveReportWhateverHappened(
      zap,
      origin,
      outcome
    )

    expect
      .soft(
        problems,
        `What the active scan of ${origin} did (see zap-alerts.json, activeScan)`
      )
      .toEqual([])
    expect(
      failing.map(describeFinding),
      `High and Medium ZAP alerts on ${origin} (see the ZAP report attached, and test/support/zap-accepted-alerts.js)`
    ).toEqual([])
  }
)
