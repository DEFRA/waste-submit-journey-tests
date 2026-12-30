// Deletes the test user's organisation's packaging submissions: before the frontend journeys (test/clean-up), so every
// run starts with none, whatever an earlier run or a tester left behind, and around each test that submits
// (test/support/submitting.js).
import { apiAuthorization, apiBaseUrl } from './api.js'
import { runsFrontend } from './profile.js'

// POP QUEST LTD, a direct producer: the organisation of the test user on CDP, and of the B2C stub's
// test+directproducer@ee.com. waste-submit-stubs has it, which is where the API looks a reference number up.
const DEFAULT_ORGANISATION = '165282'

// The API to clean up through, or undefined for a run that has nothing to clean up:
//   - one without the frontend journeys, as nothing else uploads
//   - one whose API is a stub, which remembers nothing: compose.yml's, on GitHub. Neither variable is set there
//   - one against another frontend than the CDP environment's (FRONTEND_URL). Its submissions aren't that
//     environment's, so API_URL has to say where they are
//   - one asked to leave them alone (KEEP_SUBMISSIONS)
export function cleanUpApiUrl(profile, env = process.env) {
  if (keepsSubmissions(env) || !runsFrontend(profile)) {
    return undefined
  }
  return env.FRONTEND_URL && !env.API_URL ? undefined : apiBaseUrl(env)
}

function keepsSubmissions({ KEEP_SUBMISSIONS: keep }) {
  if (keep && !['true', 'false'].includes(keep)) {
    throw new Error(`KEEP_SUBMISSIONS is true or false, not "${keep}"`)
  }
  return keep === 'true'
}

// The 6-digit reference number of the test user's organisation.
export function testOrganisation(env = process.env) {
  const referenceNumber = env.EPR_USER_ORGANISATION || DEFAULT_ORGANISATION
  if (!/^\d{6}$/.test(referenceNumber)) {
    throw new Error(
      `EPR_USER_ORGANISATION is the 6-digit reference number of the test user's organisation, not "${referenceNumber}"`
    )
  }
  return referenceNumber
}

// Deletes the test organisation's submissions with a Playwright request context for the API, and returns how many there
// were.
export function deleteTestSubmissions(request) {
  const headers = { Authorization: apiAuthorization() }
  return deleteSubmissions(
    (path) => request.delete(path, { headers, timeout: 40_000 }),
    testOrganisation()
  )
}

// Deletes the organisation's submissions, for every period, and returns how many there were. `send` makes the DELETE
// request for a path and returns Playwright's response.
//
// A server error gets one more try. That's safe: the API deletes everything or nothing.
export async function deleteSubmissions(send, referenceNumber) {
  const path = `admin/packaging/submissions/${referenceNumber}`

  let response = await send(path)
  if (response.status() >= 500) {
    response = await send(path)
  }

  const status = response.status()
  const answer = json(await response.text())

  if (status !== 200) {
    throw new Error(
      `Couldn't delete organisation ${referenceNumber}'s submissions: ${reason(status, answer)}`
    )
  }
  if (!Number.isInteger(answer?.deletedSubmissions)) {
    throw new Error(
      'The delete answered 200 without deletedSubmissions, so it was not the API that answered'
    )
  }
  return answer.deletedSubmissions
}

function reason(status, answer) {
  if (status === 401) {
    return 'the API rejected API_CLIENT_ID and API_CLIENT_SECRET (401)'
  }
  if (status === 403) {
    return "403. Either the API client doesn't have the write scope, or the CDP gateway rejected CDP_API_KEY"
  }
  if (answer?.errorCode === 'packaging.organisation_not_found') {
    return "waste-submit-stubs doesn't have that reference number (404)"
  }
  if (status === 404) {
    return "the endpoint isn't turned on in this environment, or its API is too old to have it (404)"
  }
  return `the API answered ${status}`
}

function json(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
