// The tests that submit packaging data. Submitting can't be undone: with a real API the period is then with the
// regulator, and nothing more can be uploaded for it, so every later upload test would fail. So these tests run only
// where the submission can be deleted afterwards, or where nothing is kept:
//   - a real API: the test organisation's submissions are deleted before and after each of these tests
//   - the frontend in compose.yml, whose API is a stub that remembers nothing
import { test as base } from '@playwright/test'

import { apiRequestOptions } from './api.js'
import { cleanUpApiUrl, deleteTestSubmissions } from './clean-up.js'
import { COMPOSE_FRONTEND_URL } from './frontend-url.js'
import { selectedProfile } from './profile.js'

export const SUBMITTING_IS_NOT_SAFE =
  "submitting can't be undone, and this run can't delete what it submits (the README, Clean-up)"

export const NEEDS_A_REAL_API =
  'the stub API remembers nothing, so a period never shows as submitted'

export function submittingIsSafe(baseURL, env = process.env) {
  return new URL(baseURL).origin === COMPOSE_FRONTEND_URL || hasARealApi(env)
}

// Whether the run has a real API that it may delete submissions through.
export function hasARealApi(env = process.env) {
  return cleanUpApiUrl(selectedProfile(env), env) !== undefined
}

// `test`, for a test that submits. It starts with no submissions and leaves none, pass or fail.
export const submittingTest = base.extend({
  noSubmissions: [
    async ({ playwright, baseURL }, use, testInfo) => {
      testInfo.skip(!submittingIsSafe(baseURL), SUBMITTING_IS_NOT_SAFE)
      if (!hasARealApi()) {
        await use()
        return
      }

      const request = await playwright.request.newContext(
        apiRequestOptions(cleanUpApiUrl(selectedProfile()))
      )
      try {
        await deleteTestSubmissions(request)
        await use()
        await deleteTestSubmissions(request)
      } finally {
        await request.dispose()
      }
    },
    // Its own time limit, so a test that times out is still cleaned up after.
    { auto: true, timeout: 180_000 }
  ]
})
