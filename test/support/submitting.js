// Submitting packaging data can't be undone. With the real API the period is then with the regulator, and nothing more
// can be uploaded for it: every later run's upload tests would fail. So the tests that submit only run against the
// frontend in compose.yml, whose API is a stub that remembers nothing.
const COMPOSE_FRONTEND_URL = 'https://localhost:3000'

export const SUBMITTING_IS_NOT_SAFE =
  "submitting can't be undone, so it is only tested against compose.yml's stub API"

export function submittingIsSafe(baseURL) {
  return new URL(baseURL).origin === COMPOSE_FRONTEND_URL
}
