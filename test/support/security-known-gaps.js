// Security checks (test/specs/security.spec.js) that fail today because the frontend doesn't do it yet, each with
// what's missing. A check listed here is marked as expected to fail (Playwright's test.fail), so the run stays
// green while the gap is known. Once the frontend is fixed, the check passes, Playwright reports it as "expected to
// fail, but passed", and the run fails until the entry is removed here: the check then guards the fix.
//
//   {
//     id: 'pkce',                       // the id the check names, in security.spec.js
//     reason: 'What is missing and why it matters'
//   }
//
// Each entry comes from the security review of waste-submit-reg-packaging-fe (2026-12-01, at 69f69c0), updated for
// 6b493b0, which checks the ID token's sub, expiry and audience, and 6b39681, which checks its issuer.
const knownGaps = [
  {
    id: 'pkce',
    reason:
      "The authorize request has no PKCE code_challenge, so a stolen authorisation code can be redeemed in another session. Bell supports it: provider.pkce: 'S256'"
  },
  {
    id: 'nonce',
    reason:
      'The authorize request has no nonce, so the ID token cannot be tied to this sign-in'
  },
  {
    id: 'id-token-signature',
    reason:
      "The ID token's signature isn't verified against B2C's signing keys. OpenID Connect allows relying on TLS for a token from the token endpoint, so this is defence in depth"
  },
  {
    id: 'redirect-backslash',
    reason:
      'isSafeRedirect allows /\\ and control characters, which browsers read as a link to another site'
  },
  {
    id: 'sign-out-get',
    reason:
      'Sign-out is a GET, so any site can sign a user out (logout CSRF). It should be a POST with the crumb'
  },
  {
    id: 'referrer-policy',
    reason: 'No Referrer-Policy header'
  },
  {
    id: 'permissions-policy',
    reason: 'No Permissions-Policy header'
  },
  {
    id: 'x-xss-protection',
    reason:
      'X-XSS-Protection: 1; mode=block is deprecated and can introduce issues in old browsers; send 0 or leave it out'
  }
]

export { knownGaps }
