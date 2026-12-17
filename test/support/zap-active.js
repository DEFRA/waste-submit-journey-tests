// The checks on ZAP's active scan (test/security/zap-active-scan.teardown.js). Unlike the passive scan, the active scan
// sends requests of its own: it replays the requests the journeys made with attack values in their parameters, to show
// whether a page can be exploited (cross-site scripting, injection, open redirects, path traversal). It runs in the
// security profile, against the frontend in compose.yml, and in security-cdp, against perf-test only
// (test/support/profile.js).

// The ZAP replacer rule that gives the active scan's requests the signed-in session. The teardown removes it when the
// scan ends, but ZAP keeps replacer rules across sessions and restarts: if ZAP stopped before the teardown could remove
// it, every request through ZAP would still carry that session, and the next run's sign-in would never reach B2C. The
// setup removes any left over.
export const COOKIE_RULE = 'Active scan: the signed-in session'

// The frontend's sign-in path: require-auth.js sends a request without a signed-in session there.
const SIGN_IN_PATH = '/signin-oidc'

// The pages the journeys reach that the scan must attack, each one.
const REPORT_PAGES = '/report-packaging-data'

// Paths on the frontend's origin the scan never requests. Sign-out would end the scan's session, and /signin-oidc
// both starts sign-in and receives B2C's callback, so it would replace it. /demo/ is the CDP template's demo pages, out
// of scope. /upload-and-scan/ is the CDP uploader's address, which compose.yml's https-proxy sends to the stub of it in
// waste-submit-stubs: the real uploader isn't here to test. The folders themselves too: ZAP attacks them as nodes.
//
// zap-setup also keeps them out of ZAP's history in the security profile (excludeFromProxy): ZAP still passes them on
// but doesn't record them. Excluding them from the scan isn't enough on its own. Before each attack ZAP fetches a
// fresh anti-CSRF token (crumb) from the page it last saw that token on, whatever the scan excludes, and the journeys
// see the crumb last on the sign-in error page, which gives no usable one: the form attacks were refused (403) instead
// of reaching the form.
const EXCLUDED_PATHS = [
  'sign-out(?:\\?.*)?',
  'signin-oidc(?:\\?.*)?',
  'demo(?:\\/.*)?',
  'upload-and-scan(?:\\/.*)?'
]

// Left out on perf-test as well (security-cdp), where the API is real. "Check your upload" submits the period's data:
// that can't be undone, and nothing more can be uploaded for the period after it. The submit needs the confirmation
// ticked, and on perf-test the journeys only post the form without it, so ZAP has no request that submits to replay;
// this makes sure of it. The scan in compose.yml, whose API is a stub, still attacks the page, submit included.
const PERF_TEST_EXCLUDED_PATHS = [
  'report-packaging-data\\/check-your-answers(?:[\\/?].*)?'
]

const excludedPaths = (profile) =>
  profile === 'security-cdp'
    ? [...EXCLUDED_PATHS, ...PERF_TEST_EXCLUDED_PATHS]
    : EXCLUDED_PATHS

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

// Every URL on the frontend's origin, as a regular expression for ZAP: what the active scan may attack.
function originRegex(origin) {
  return `^${escapeRegex(origin)}(?:\\/.*)?$`
}

// As regular expressions for ZAP, matched against the whole URL. Written so Java (ZAP) and JavaScript read them alike.
function scanExclusions(origin, profile) {
  return excludedPaths(profile).map(
    (path) => `^${escapeRegex(origin)}\\/${path}$`
  )
}

function isExcludedFromScan(url, origin, profile) {
  return scanExclusions(origin, profile).some((pattern) =>
    new RegExp(pattern).test(url)
  )
}

// The frontend's anti-CSRF token (@hapi/crumb): 43 random base64url characters, sent as the crumb field of a POST.
const CRUMB = /^[A-Za-z0-9_-]{43}$/

// The crumb field of a POST body, form-encoded or JSON; undefined when there is none.
function crumbIn(body = '') {
  if (body.trimStart().startsWith('{')) {
    try {
      const { crumb } = JSON.parse(body)
      return typeof crumb === 'string' ? crumb : undefined
    } catch {
      return undefined
    }
  }
  return new URLSearchParams(body).get('crumb') ?? undefined
}

// A ZAP message (core/view/messagesById) as what the checks need: its request line, status and Location header, and
// for a POST its crumb.
function toRequest({ requestHeader = '', requestBody, responseHeader = '' }) {
  const [method, url] = requestHeader.split('\r\n')[0].split(' ')
  const [statusLine, ...headers] = responseHeader.split('\r\n')
  const status = Number(statusLine.split(' ')[1]) || undefined
  const location = headers
    .find((header) => /^location:/i.test(header))
    ?.replace(/^location:\s*/i, '')

  return {
    method,
    url,
    status,
    location,
    ...(method === 'POST' && { crumb: crumbIn(requestBody) })
  }
}

// A 403 the scan can't have meant to cause. The frontend refuses a POST whose crumb ZAP attacked, as it should, and
// that is the only 403 the frontend gives. A 403 to a GET, or to a POST that still carries a well-formed crumb, came
// from something else: the anti-CSRF token ZAP fetched was wrong, the session had gone, or a firewall in front of the
// frontend (CDP's WAF, on perf-test) refused the payload. Those requests never reached the page.
const attacksTheCrumb = ({ method, crumb }) =>
  method === 'POST' && !CRUMB.test(crumb ?? '')

function isRefused(request) {
  return request.status === 403 && !attacksTheCrumb(request)
}

// The frontend's static files. It answers a request for one of their folders with a 403 whoever asks, so a 403 there
// says nothing about the scan.
const isStatic = (path) => path === '/public' || path.startsWith('/public/')

// Above this share of a path's attack requests refused, the scan tested whatever refused them, not the page. The share
// is of the requests that could have reached the page: not the attacks on the crumb, which the frontend must refuse. A
// path needs this many of them before it counts, so one stray 403 doesn't fail the run.
const MOST_REFUSED = 0.5
const FEWEST_REQUESTS_TO_JUDGE = 10

function refusalsOf(path, requests) {
  const crumbAttacks = requests.filter(attacksTheCrumb).length
  const couldReachPage = requests.length - crumbAttacks
  const refused = requests.filter(isRefused).length
  return {
    path,
    requests: requests.length,
    crumbAttacks,
    forbidden: requests.filter(({ status }) => status === 403).length,
    refused,
    refusedShare: couldReachPage
      ? Math.round((refused / couldReachPage) * 100) / 100
      : 0
  }
}

function isSignInRedirect({ url, status, location }) {
  if (!location || status < 300 || status >= 400) {
    return false
  }
  return new URL(location, url).pathname === SIGN_IN_PATH
}

const pathOf = (url) => new URL(url).pathname
const onOrigin = (origin) => (url) => new URL(url).origin === origin
const isReportPage = (path) =>
  path === REPORT_PAGES || path.startsWith(`${REPORT_PAGES}/`)

// What the scan did, from the URLs the journeys reached (ZAP's history) and the requests the scan sent:
// - each report page the journeys reached, and how many attack requests it got
// - attack requests to an excluded page, which there must never be
// - attack requests answered with the sign-in redirect: any at all means the scan wasn't signed in for some of its
//   requests, so it can't have tested what a signed-in user can reach
// - per report page, the 403s, and how many of them were refused before reaching the page (isRefused); and every
//   other path the scan attacked that had any refused, such as the cookie banner's POST /cookies
function assessActiveScan({
  origin,
  profile,
  journeyUrls,
  scanRequests,
  completed,
  progress,
  timeLimitMinutes
}) {
  const reportPages = [
    ...new Set(
      journeyUrls
        .filter(onOrigin(origin))
        .filter((url) => !isExcludedFromScan(url, origin, profile))
        .map(pathOf)
        .filter(isReportPage)
    )
  ].sort()

  const ours = scanRequests.filter(({ url }) => onOrigin(origin)(url))
  const requestsTo = (path) => ours.filter(({ url }) => pathOf(url) === path)
  const pagesAttacked = reportPages.map((path) =>
    refusalsOf(path, requestsTo(path))
  )
  const refusedPaths = [...new Set(ours.map(({ url }) => pathOf(url)))]
    .filter((path) => !isStatic(path))
    .sort()
    .map((path) => refusalsOf(path, requestsTo(path)))
    .filter(({ refused }) => refused > 0)
  const signInRedirects = ours.filter(isSignInRedirect).map(({ url }) => url)

  return {
    completed,
    progress,
    timeLimitMinutes,
    requestsSent: scanRequests.length,
    pagesAttacked,
    refusedPaths,
    pagesNotAttacked: pagesAttacked
      .filter(({ requests }) => requests === 0)
      .map(({ path }) => path),
    excludedRequests: [
      ...new Set(
        ours
          .map(({ url }) => url)
          .filter((url) => isExcludedFromScan(url, origin, profile))
      )
    ].sort(),
    signInRedirects: {
      count: signInRedirects.length,
      // Enough to see which pages; the count says how many.
      urls: [...new Set(signInRedirects)].slice(0, 20)
    }
  }
}

// Why the scan proves nothing, or broke a rule, one line each. Empty when it did what it should.
function describeActiveScanProblems(result) {
  const problems = []
  if (!result.completed) {
    problems.push(
      `The active scan didn't finish within ${result.timeLimitMinutes} minutes: it reached ${result.progress}%, so it didn't attack every page`
    )
  }
  if (result.requestsSent === 0) {
    problems.push(
      'The active scan sent no requests, so it attacked nothing: did the journeys go through ZAP?'
    )
  }
  if (result.pagesNotAttacked.length) {
    problems.push(
      `The active scan never attacked these pages the journeys reached: ${result.pagesNotAttacked.join(', ')}`
    )
  }
  if (result.excludedRequests.length) {
    problems.push(
      `The active scan requested pages it should have excluded: ${result.excludedRequests.join(', ')}`
    )
  }
  const mostlyRefused = result.refusedPaths.filter(
    ({ requests, crumbAttacks, refusedShare }) =>
      requests - crumbAttacks >= FEWEST_REQUESTS_TO_JUDGE &&
      refusedShare > MOST_REFUSED
  )
  if (mostlyRefused.length) {
    problems.push(
      `Most attack requests to these pages were refused with a 403 before they reached the page (a wrong anti-CSRF token, a lost session or a firewall), so the scan didn't test them: ${mostlyRefused
        .map(
          ({ path, refused, requests }) => `${path} (${refused} of ${requests})`
        )
        .join(', ')}`
    )
  }
  if (result.signInRedirects.count) {
    problems.push(
      `${result.signInRedirects.count} attack request(s) were answered with the sign-in redirect, so the scan wasn't signed in for them: ${result.signInRedirects.urls.join(', ')}`
    )
  }
  return problems
}

export {
  assessActiveScan,
  describeActiveScanProblems,
  isExcludedFromScan,
  isRefused,
  isSignInRedirect,
  originRegex,
  scanExclusions,
  toRequest
}
