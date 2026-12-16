// The checks on ZAP's active scan (test/security/zap-active-scan.teardown.js). Unlike the passive scan, the active scan
// sends requests of its own: it replays the requests the journeys made with attack values in their parameters, to show
// whether a page can be exploited (cross-site scripting, injection, open redirects, path traversal). It runs only in
// the security profile, against the frontend in compose.yml, never against a CDP environment.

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

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

// Every URL on the frontend's origin, as a regular expression for ZAP: what the active scan may attack.
function originRegex(origin) {
  return `^${escapeRegex(origin)}(?:\\/.*)?$`
}

// As regular expressions for ZAP, matched against the whole URL. Written so Java (ZAP) and JavaScript read them alike.
function scanExclusions(origin) {
  return EXCLUDED_PATHS.map((path) => `^${escapeRegex(origin)}\\/${path}$`)
}

function isExcludedFromScan(url, origin) {
  return scanExclusions(origin).some((pattern) => new RegExp(pattern).test(url))
}

// A ZAP message (core/view/messagesById) as what the checks need: its request line, status and Location header.
function toRequest({ requestHeader = '', responseHeader = '' }) {
  const [method, url] = requestHeader.split('\r\n')[0].split(' ')
  const [statusLine, ...headers] = responseHeader.split('\r\n')
  const status = Number(statusLine.split(' ')[1]) || undefined
  const location = headers
    .find((header) => /^location:/i.test(header))
    ?.replace(/^location:\s*/i, '')

  return { method, url, status, location }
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
function assessActiveScan({
  origin,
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
        .filter((url) => !isExcludedFromScan(url, origin))
        .map(pathOf)
        .filter(isReportPage)
    )
  ].sort()

  const ours = scanRequests.filter(({ url }) => onOrigin(origin)(url))
  const pagesAttacked = reportPages.map((path) => ({
    path,
    requests: ours.filter(({ url }) => pathOf(url) === path).length
  }))
  const signInRedirects = ours.filter(isSignInRedirect).map(({ url }) => url)

  return {
    completed,
    progress,
    timeLimitMinutes,
    requestsSent: scanRequests.length,
    pagesAttacked,
    pagesNotAttacked: pagesAttacked
      .filter(({ requests }) => requests === 0)
      .map(({ path }) => path),
    excludedRequests: [
      ...new Set(
        ours
          .map(({ url }) => url)
          .filter((url) => isExcludedFromScan(url, origin))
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
  isSignInRedirect,
  originRegex,
  scanExclusions,
  toRequest
}
