import { test as setup, expect } from '@playwright/test'

import { apiAuthorization } from '#support/api.js'
import { deleteSubmissions, testOrganisation } from '#support/clean-up.js'

// Runs before sign-in and the journey tests, where they use a real API (test/support/clean-up.js). If it fails they
// don't run: their results would depend on what an earlier run left behind.
setup("delete the test organisation's submissions", async ({ request }) => {
  // Two tries at the delete, each with its own time limit.
  setup.setTimeout(90_000)
  const organisation = testOrganisation()
  const headers = { Authorization: apiAuthorization() }

  const deleted = await deleteSubmissions(
    (path) => request.delete(path, { headers, timeout: 40_000 }),
    organisation
  )

  expect(deleted).toBeGreaterThanOrEqual(0)
  setup.info().annotations.push({
    type: 'clean-up',
    description: `Deleted ${deleted} submission(s) of organisation ${organisation}`
  })
})
