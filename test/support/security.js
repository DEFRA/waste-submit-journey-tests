// Helpers for the targeted security checks (test/specs/security.spec.js). They check what OWASP ZAP's passive scan
// can't: how sign-in is set up, where redirects can go, and the session's lifecycle.

import { knownGaps } from './security-known-gaps.js'

// The frontend's cookies, by name, and what each must be set with.
export const COOKIES = {
  session: { name: 'session', sameSite: ['Lax', 'Strict'] },
  oauthState: {
    name: 'waste-submit-reg-packaging-oauth-state',
    sameSite: ['Lax']
  },
  crumb: { name: 'crumb', sameSite: ['Strict'] },
  consent: {
    name: 'waste-submit-reg-packaging-fe_policy',
    sameSite: ['Lax', 'Strict']
  }
}

// Referrer-Policy values that don't send the full URL to other sites.
export const SAFE_REFERRER_POLICIES = [
  'no-referrer',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin'
]

export const ONE_YEAR_SECONDS = 31_536_000

// Whether a redirect's Location takes the browser to another site. Resolved as a browser does (the WHATWG URL
// parser), so /\evil.example and a Location with a tab in it count as off-site, as they are in Chrome, Firefox and
// Safari.
export function isOffSite(location, baseURL) {
  return new URL(location, baseURL).origin !== new URL(baseURL).origin
}

// The Set-Cookie headers of a response (APIResponse.headersArray()), by cookie name, with the attributes parsed.
// Attribute names are lower case; flags (HttpOnly, Secure) are true.
export function setCookies(headersArray) {
  const cookies = {}
  for (const { name, value } of headersArray) {
    if (name.toLowerCase() !== 'set-cookie') {
      continue
    }
    const [pair, ...attributes] = value.split(';').map((part) => part.trim())
    const cookieName = pair.slice(0, pair.indexOf('='))
    const parsed = { value: pair.slice(pair.indexOf('=') + 1) }
    for (const attribute of attributes) {
      const separator = attribute.indexOf('=')
      if (separator === -1) {
        parsed[attribute.toLowerCase()] = true
      } else {
        parsed[attribute.slice(0, separator).toLowerCase()] = attribute.slice(
          separator + 1
        )
      }
    }
    cookies[cookieName] = parsed
  }
  return cookies
}

// The anti-CSRF token from a page's form (@hapi/crumb's hidden field).
export function crumbFrom(html) {
  const match = /name="crumb" value="([^"]+)"/.exec(html)
  if (!match) {
    throw new Error('No crumb field on the page')
  }
  return match[1]
}

// The test user's email address, tagged with a B2C stub scenario: tester@example.com becomes
// tester+id-token-expired@example.com, which the waste-submit-stubs B2C stub answers with that scenario.
export function withScenario(email, scenario) {
  const at = email.lastIndexOf('@')
  return `${email.slice(0, at)}+${scenario}${email.slice(at)}`
}

// The known gap a check names, from security-known-gaps.js, or undefined.
export function knownGap(id, gaps = knownGaps) {
  return gaps.find((gap) => gap.id === id)
}

// Marks the running test as expected to fail when its check is a known gap, with the gap's reason and ticket in the
// report. Called first in the test. An id that isn't listed, or none, leaves the test as it is.
export function expectKnownGap(test, id) {
  const gap = knownGap(id)
  test.fail(
    Boolean(gap),
    gap && `Known gap "${id}" (${gap.ticket}): ${gap.reason}`
  )
}
