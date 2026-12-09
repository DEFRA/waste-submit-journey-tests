// The CDP uploader the frontend under test posts packaging files to.
//
// compose.yml, which the pull request checks run and which serves the frontend at https://localhost:3000, has the
// CDP uploader stub in waste-submit-stubs. The stub keeps no file and always says one arrived, so what only the real
// uploader can say, such as that the form was sent with no file, can't be tested there. A CDP environment and
// epr-local-environment (submit-data profile) run the real uploader.

// Where compose.yml serves the frontend (docker/https-proxy).
export const COMPOSE_FRONTEND_URL = 'https://localhost:3000'

// Whether the frontend at baseURL posts files to the real CDP uploader, not compose.yml's stub of it.
export function hasRealUploader(baseURL) {
  return new URL(baseURL).origin !== new URL(COMPOSE_FRONTEND_URL).origin
}

// Why a test that needs the real uploader is skipped, for the report.
export const NEEDS_REAL_UPLOADER =
  "needs the real CDP uploader: compose.yml's stub keeps no file and always says one arrived"
