import { test as setup, expect } from '@playwright/test'

import { runsActiveScan, selectedProfile } from '#support/profile.js'
import { COOKIE_RULE, scanExclusions } from '#support/zap-active.js'
import { Zap } from '#support/zap.js'

// Runs before the journey tests when ZAP_URL is set: fails fast if ZAP isn't there (rather than every test failing
// on a proxy error), starts a clean ZAP session for this run (with no signed-in session left over from an
// active scan that was cut short) and tells ZAP the frontend's anti-CSRF field. In the
// security profile, keeps the pages the active scan must never request out of ZAP's history (test/support/zap-active.js).
// What ZAP leaves out of its history: in the security profile, the pages the active scan must never request.
const profile = selectedProfile()
const historyExclusions = runsActiveScan(profile)
  ? (origin) => scanExclusions(origin, profile)
  : () => []

setup('ZAP is running, with a new session', async ({ baseURL }) => {
  const zap = new Zap(process.env.ZAP_URL)

  const version = await zap.version()
  await zap.newSession()
  await zap.removeReplacerRule(COOKIE_RULE)
  await zap.addAntiCsrfToken('crumb')
  await zap.excludeFromProxy(historyExclusions(new URL(baseURL).origin))

  expect(version, `ZAP at ${process.env.ZAP_URL}`).toBeTruthy()
  setup.info().annotations.push({ type: 'ZAP version', description: version })
})
