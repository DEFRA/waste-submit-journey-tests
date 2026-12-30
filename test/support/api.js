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
      `Set ${missing.join(' and ')} to an API key client of ${SERVICE} with the read scope, and write for the clean-up (see the README, API checks)`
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

// Playwright's options for requests to the API at url. The proxy is named because `proxy: undefined` doesn't turn the
// top-level one off: Playwright ignores an undefined option and uses the top-level `use`, which is ZAP when scanning. On
// CDP it's the platform proxy, as every outbound call there needs; elsewhere ZAP if there is one, with the API's host
// bypassing it.
export function apiRequestOptions(url, env = process.env) {
  return {
    baseURL: url,
    proxy: apiProxy(url, env),
    extraHTTPHeaders: gatewayHeaders(env)
  }
}

function apiProxy(url, env) {
  if (env.HTTP_PROXY) {
    return { server: env.HTTP_PROXY }
  }
  return env.ZAP_URL
    ? { server: env.ZAP_URL, bypass: new URL(url).hostname }
    : undefined
}

export const packagingYear = Number(process.env.PACKAGING_YEAR || 2025)

// Real organisations with approved packaging data, per CDP environment: the same IDs as the API's Postman collection
// (waste-submit-reg-packaging-api, postman/). They're test organisations, and they only have data for the year named
// here.
//   directRegistrant  a direct registrant: itself among its producers
//   complianceScheme  a compliance scheme: its members, never itself
//   holdingCompany    a direct registrant with subsidiaries: itself and at least one subsidiary
//   joinerLeaver      a submitter with at least one producer that joined or left in the year
//   schemeMember      a compliance scheme's member, which isn't a submitter itself: nothing by its own ID
export const KNOWN_SUBMITTERS = {
  dev: {
    year: 2025,
    directRegistrant: '1e62e8a8-9818-4680-b229-89ecb721e997',
    complianceScheme: 'b9e6fe13-e2cc-4bdb-aa41-e2059ca1bac2',
    holdingCompany: '223d0ce7-f366-4f7e-992b-5a9a00e01a50',
    joinerLeaver: '9837abc5-87d5-483f-aef7-946325cc8587',
    schemeMember: 'abeb6bad-7e78-4bac-a99f-a41bca251eba'
  },
  test: {
    year: 2025,
    directRegistrant: '016380dc-aa9d-4ca8-a6b2-26106cc45722',
    complianceScheme: 'f086c0dc-8e1e-465b-b1e4-28c1c7178927',
    holdingCompany: '75f90c83-c11d-4f49-905d-0dfc754404e5',
    joinerLeaver: 'affb3e5e-8bea-44a4-a855-cf4ac16a031e',
    schemeMember: 'a7624e97-c8ec-4016-9499-b4c852099d8d'
  }
}

// The variable that overrides each known organisation, in any environment.
export const KNOWN_SUBMITTER_VARIABLES = {
  directRegistrant: 'DIRECT_REGISTRANT_ID',
  complianceScheme: 'COMPLIANCE_SCHEME_ID',
  holdingCompany: 'HOLDING_COMPANY_ID',
  joinerLeaver: 'JOINER_LEAVER_ID',
  schemeMember: 'SCHEME_MEMBER_ID'
}

// The organisation of each kind to ask for: its variable when set, otherwise the known one for the environment and
// year. Undefined when there's neither (perf-test, a local API, another year): the checks then find one in the
// by-submitter response.
export function knownSubmitters(env = process.env, year = packagingYear) {
  const known = KNOWN_SUBMITTERS[env.ENVIRONMENT]
  const forYear = known?.year === year ? known : {}
  return Object.fromEntries(
    Object.entries(KNOWN_SUBMITTER_VARIABLES).map(([kind, variable]) => [
      kind,
      env[variable] || forYear[kind]
    ])
  )
}
