// The backend, waste-submit-reg-packaging-api, for the API checks in test/api. They ask one question: does the deployed
// API answer? Its business rules are tested in its own repository, on every pull request.

const SERVICE = 'waste-submit-reg-packaging-api'

// API_URL overrides; otherwise the service's address in the CDP environment the Portal names. Neither set means the
// API checks don't run (playwright.config.js): locally, set API_URL=http://localhost:8085 to run them.
//
// Always ends with one /, and the checks ask for relative paths ('health', not '/health'). The CDP gateway serves the API
// under a path (…/waste-submit-reg-packaging-api), and a path starting with / would replace it, asking the gateway for
// an address it doesn't have (404).
export function apiBaseUrl(env = process.env) {
  if (env.API_URL) {
    return `${env.API_URL.replace(/\/+$/, '')}/`
  }
  return env.ENVIRONMENT
    ? `https://${SERVICE}.${env.ENVIRONMENT}.cdp-int.defra.cloud/`
    : undefined
}

// The API takes its key as HTTP Basic credentials for a client in its Acl:Clients list. The names are the same as
// waste-submit-performance-tests uses. On CDP both are secrets on this test suite.
export function apiAuthorization() {
  const missing = ['API_CLIENT_ID', 'API_CLIENT_SECRET'].filter(
    (name) => !process.env[name]
  )
  if (missing.length) {
    throw new Error(
      `Set ${missing.join(' and ')} to an API key client of ${SERVICE} with the read scope (see the README, API checks)`
    )
  }

  return basicAuthorization(
    process.env.API_CLIENT_ID,
    process.env.API_CLIENT_SECRET
  )
}

// An Authorization header value for HTTP Basic credentials: Basic base64(clientId:secret).
export function basicAuthorization(clientId, secret) {
  return `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`
}

// From a machine, a deployed API is only reachable through the CDP gateway
// (https://ephemeral-protected.api.<env>.cdp-int.defra.cloud/waste-submit-reg-packaging-api, on the AWS OpenVPN), which
// wants a CDP Developer API key in an x-api-key header. CDP_API_KEY sends it; on CDP the suite calls the API directly
// and needs none. The key is the caller's own, from their CDP Portal profile: never put it in a file here.
export function gatewayHeaders(env = process.env) {
  return env.CDP_API_KEY ? { 'x-api-key': env.CDP_API_KEY } : {}
}

export const packagingYear = Number(process.env.PACKAGING_YEAR || 2025)

// Real submitters with approved packaging data, one of each type, per CDP environment: the same IDs as the API's Postman
// collection (waste-submit-reg-packaging-api, postman/). They're test organisations, and they only have data for the year
// named here.
export const KNOWN_SUBMITTERS = {
  dev: {
    year: 2025,
    directRegistrant: '1e62e8a8-9818-4680-b229-89ecb721e997',
    complianceScheme: 'b9e6fe13-e2cc-4bdb-aa41-e2059ca1bac2'
  },
  test: {
    year: 2025,
    directRegistrant: '016380dc-aa9d-4ca8-a6b2-26106cc45722',
    complianceScheme: 'f086c0dc-8e1e-465b-b1e4-28c1c7178927'
  }
}

// The submitter of each type to ask for: DIRECT_REGISTRANT_ID or COMPLIANCE_SCHEME_ID when set, otherwise the known one
// for the environment and year. Undefined when there's neither (perf-test, a local API, another year): the checks then
// take the first submitter of that type from the by-submitter endpoint.
export function knownSubmitters(env = process.env, year = packagingYear) {
  const known = KNOWN_SUBMITTERS[env.ENVIRONMENT]
  const forYear = known?.year === year ? known : {}
  return {
    DirectRegistrant: env.DIRECT_REGISTRANT_ID || forYear.directRegistrant,
    ComplianceScheme: env.COMPLIANCE_SCHEME_ID || forYear.complianceScheme
  }
}
