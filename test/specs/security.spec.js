import { test, expect } from '@playwright/test'

import { AboutPage } from '#page-objects/about.page.js'
import {
  COOKIES,
  ONE_YEAR_SECONDS,
  SAFE_REFERRER_POLICIES,
  crumbFrom,
  expectKnownGap,
  isOffSite,
  setCookies,
  withScenario
} from '#support/security.js'
import { signInThroughB2C, testUser } from '#support/sign-in.js'

// Targeted security checks of the frontend: what OWASP ZAP's passive scan can't see, because it needs a request built
// for it or a look at how sign-in is set up. They run with the journey tests, so through ZAP where there is one. They
// send nothing that changes shared data: the redirect checks only change the test's own cookie consent.
//
// A check the frontend fails today is listed in test/support/security-known-gaps.js with the reason, and is expected
// to fail until it's fixed (see the README, Targeted security checks).

const SIGNED_OUT = { storageState: { cookies: [], origins: [] } }
const SIGN_IN_FAILED = 'Sorry, there is a problem signing you in'

// The pages a signed-in user can reach, and the status each answers with. The report packaging data start, upload,
// checking and check your upload pages aren't here: what they answer depends on the API (a stub in compose.yml) and
// on what the shared session has uploaded, and showing the upload page starts an upload.
const PAGES = [
  { path: '/', status: 200 },
  { path: '/about', status: 200 },
  { path: '/cookies', status: 200 },
  { path: '/report-packaging-data', status: 200 },
  { path: '/this-page-does-not-exist', status: 404 }
]

// Every page that needs sign-in, for the signed-out checks. Add each new page here. The frontend's own unit test
// (src/server/plugins/require-auth.test.js) checks every route it has; this checks the deployed build.
const SIGNED_IN_PAGES = [
  '/',
  '/about',
  '/report-packaging-data',
  '/report-packaging-data/start?period=2026-H1',
  '/report-packaging-data/packaging-report-upload?period=2026-H1',
  '/report-packaging-data/checking-packaging-data-file',
  '/report-packaging-data/check-packaging-data-error',
  '/report-packaging-data/check-and-submit',
  '/report-packaging-data/uploaded-file',
  '/report-packaging-data/upload-success'
]

// Over HTTPS, as on CDP, every cookie must be Secure too.
const expectedCookieFlags = (baseURL) =>
  new URL(baseURL).protocol === 'https:'
    ? { httponly: true, secure: true }
    : { httponly: true }

// Requests a page as the signed-in test user, without following redirects, so a lost session fails clearly instead
// of checking B2C's sign-in page.
async function signedInResponses(context) {
  const responses = []
  for (const { path, status } of PAGES) {
    const response = await context.request.get(path, { maxRedirects: 0 })
    expect(response.status(), `${path} as the signed-in test user`).toBe(status)
    responses.push({ path, status, headers: response.headers() })
  }
  return responses
}

async function startSignIn(request) {
  const response = await request.get('/signin-oidc', { maxRedirects: 0 })
  expect(response.status(), 'GET /signin-oidc starts sign-in').toBe(302)
  return { response, authorize: new URL(response.headers().location) }
}

test.describe('security headers', { tag: '@security' }, () => {
  test('every page sends HSTS, X-Frame-Options and X-Content-Type-Options', async ({
    context
  }) => {
    for (const { path, headers } of await signedInResponses(context)) {
      const maxAge = Number(
        /max-age=(\d+)/.exec(headers['strict-transport-security'] ?? '')?.[1]
      )
      expect
        .soft(maxAge, `${path}: Strict-Transport-Security max-age`)
        .toBeGreaterThanOrEqual(ONE_YEAR_SECONDS)
      expect
        .soft(headers['x-frame-options'], `${path}: X-Frame-Options`)
        .toBe('DENY')
      expect
        .soft(
          headers['x-content-type-options'],
          `${path}: X-Content-Type-Options`
        )
        .toBe('nosniff')
    }
  })

  test("pages with the user's content aren't stored by the browser or a proxy", async ({
    context
  }) => {
    const pages = (await signedInResponses(context)).filter(
      ({ status }) => status === 200
    )

    for (const { path, headers } of pages) {
      expect
        .soft(headers['cache-control'], `${path}: Cache-Control`)
        .toContain('no-store')
    }
  })

  test('every page sends a Content Security Policy that blocks framing, plugins and inline script', async ({
    context,
    request
  }) => {
    // A form may post to this site, and the browser may then be redirected to B2C and nowhere else. The packaging
    // file upload form is the reason: if the session has ended when it is sent, the user is sent on to sign in, and
    // Chrome applies form-action to every redirect that follows a form (SUB-432).
    const { authorize } = await startSignIn(request)

    for (const { path, headers } of await signedInResponses(context)) {
      const policy = headers['content-security-policy'] ?? ''
      const directive = (name) =>
        policy
          .split(';')
          .map((part) => part.trim())
          .find((part) => part.startsWith(`${name} `)) ?? ''

      expect.soft(directive('default-src'), `${path}: default-src`).toBeTruthy()
      expect
        .soft(directive('frame-ancestors'), `${path}: frame-ancestors`)
        .toBe("frame-ancestors 'none'")
      expect
        .soft(directive('object-src'), `${path}: object-src`)
        .toBe("object-src 'none'")
      expect
        .soft(directive('script-src'), `${path}: script-src`)
        .not.toMatch(/'unsafe-inline'|'unsafe-eval'/)
      expect
        .soft(directive('form-action'), `${path}: form-action`)
        .toBe(`form-action 'self' ${authorize.origin}`)
    }
  })

  test('every page sends a Referrer-Policy that keeps the URL on the site', async ({
    context
  }) => {
    for (const { path, headers } of await signedInResponses(context)) {
      expect
        .soft(SAFE_REFERRER_POLICIES, `${path}: Referrer-Policy`)
        .toContain(headers['referrer-policy'])
    }
  })

  test('every page sends a Permissions-Policy', async ({ context }) => {
    expectKnownGap(test, 'permissions-policy')

    for (const { path, headers } of await signedInResponses(context)) {
      expect
        .soft(headers['permissions-policy'], `${path}: Permissions-Policy`)
        .toBeTruthy()
    }
  })

  test('no page turns on the deprecated X-XSS-Protection filter', async ({
    context
  }) => {
    for (const { path, headers } of await signedInResponses(context)) {
      expect
        .soft([undefined, '0'], `${path}: X-XSS-Protection`)
        .toContain(headers['x-xss-protection'])
    }
  })
})

test.describe('signed out', { tag: '@security' }, () => {
  test.use(SIGNED_OUT)

  test('every page sends a signed-out user to sign in', async ({ request }) => {
    // Playwright tidies a path before sending it (dot segments, for one), so these check the routes, not the
    // frontend's path parsing. A missing or unknown period must still go to sign in, not answer "Page not found":
    // the frontend checks sign-in before it asks the API about the period.
    for (const path of [
      ...SIGNED_IN_PAGES,
      '/about/',
      '/about?next=1',
      '/report-packaging-data/start',
      '/report-packaging-data/start?period=2099-H1'
    ]) {
      const response = await request.get(path, { maxRedirects: 0 })

      expect.soft(response.status(), `${path}: status`).toBe(302)
      expect
        .soft(
          new URL(response.headers().location ?? '', 'http://frontend')
            .pathname,
          `${path}: where it redirects`
        )
        .toBe('/signin-oidc')
    }
  })

  test('the cookies are HttpOnly, SameSite, and Secure over HTTPS', async ({
    request,
    baseURL
  }) => {
    const seen = {
      ...setCookies((await request.get('/cookies')).headersArray()),
      ...setCookies(
        (await request.get('/about', { maxRedirects: 0 })).headersArray()
      ),
      ...setCookies((await startSignIn(request)).response.headersArray())
    }

    for (const { name, sameSite } of Object.values(COOKIES)) {
      expect
        .soft(seen[name], `the ${name} cookie: HttpOnly, and Secure over HTTPS`)
        .toMatchObject(expectedCookieFlags(baseURL))
      expect
        .soft(sameSite, `the ${name} cookie: SameSite`)
        .toContain(seen[name]?.samesite)
    }
  })
})

test.describe('starting sign-in', { tag: '@security' }, () => {
  test.use(SIGNED_OUT)

  test('sends the user to B2C for an authorisation code, with state, back to this site', async ({
    request,
    baseURL
  }) => {
    const { authorize } = await startSignIn(request)
    const params = authorize.searchParams
    const redirectUri = new URL(params.get('redirect_uri'))

    expect(authorize.pathname).toMatch(/\/oauth2\/v2\.0\/authorize$/)
    expect(params.get('response_type')).toBe('code')
    expect(params.get('scope')?.split(' ')).toContain('openid')
    expect(params.get('client_id')).toBeTruthy()
    expect(params.get('state')?.length).toBeGreaterThanOrEqual(16)
    expect(redirectUri.origin).toBe(new URL(baseURL).origin)
    expect(redirectUri.pathname).toBe('/signin-oidc')
  })

  test('uses PKCE (S256)', async ({ request }) => {
    const params = (await startSignIn(request)).authorize.searchParams

    expect(params.get('code_challenge_method')).toBe('S256')
    expect(params.get('code_challenge')).toMatch(/^[\w-]{43}$/)
  })

  test('sends a nonce', async ({ request }) => {
    expectKnownGap(test, 'nonce')

    const params = (await startSignIn(request)).authorize.searchParams

    expect(params.get('nonce')?.length).toBeGreaterThanOrEqual(16)
  })

  // B2C's errors come back on the redirect URI. Bell restarts sign-in for any error but access_denied, so before the
  // fix a persistent B2C error redirected for ever.
  for (const error of [
    'access_denied',
    'server_error',
    'temporarily_unavailable'
  ]) {
    test(`shows the error page, not a new sign-in, when B2C returns ${error}`, async ({
      request
    }) => {
      const response = await request.get(
        `/signin-oidc?error=${error}&error_description=AADB2C00000%3A+from+the+security+checks&state=x`,
        { maxRedirects: 0 }
      )

      expect(response.status()).toBe(401)
      expect(await response.text()).toContain(SIGN_IN_FAILED)
    })
  }
})

test.describe('redirects stay on the site', { tag: '@security' }, () => {
  test.use(SIGNED_OUT)

  // The cookie banner's form posts a returnUrl to come back to after the user answers. Each is a way to point it at
  // another site; evil.example is a reserved name, so nothing is ever sent there.
  const RETURN_URLS = [
    { name: 'an absolute URL', returnUrl: 'https://evil.example/' },
    { name: 'a protocol-relative URL', returnUrl: '//evil.example/' },
    { name: 'an encoded backslash', returnUrl: '/%5Cevil.example/' },
    { name: 'a backslash', returnUrl: '/\\evil.example/' },
    { name: 'a tab', returnUrl: '/\t/evil.example/' }
  ]

  for (const { name, returnUrl, gap } of RETURN_URLS) {
    test(`the cookie banner's returnUrl refuses ${name}`, async ({
      request,
      baseURL
    }) => {
      expectKnownGap(test, gap)

      const crumb = crumbFrom(await (await request.get('/cookies')).text())
      const response = await request.post('/cookies', {
        form: { crumb, async: 'false', analytics: 'false', returnUrl },
        maxRedirects: 0
      })

      expect(response.status()).toBe(302)
      expect(
        isOffSite(response.headers().location, baseURL),
        `Location: ${response.headers().location}`
      ).toBe(false)
    })
  }

  // Behind the shared packaging waste proxy the frontend lives under a path prefix, which the proxy sends in
  // X-Forwarded-Prefix. The frontend adds it to every redirect's Location and to the sign-in redirect_uri it sends B2C
  // (src/server/common/helpers/proxy/forwarded-prefix.js). Each value here is a way to point those at another site, if
  // a client's own header ever reached the frontend: it must ignore them all. ZAP's active scan doesn't attack headers.
  const FORWARDED_PREFIXES = [
    { name: 'a protocol-relative URL', prefix: '//evil.example' },
    { name: 'an absolute URL', prefix: 'https://evil.example' },
    { name: 'a backslash', prefix: '/\\evil.example' },
    { name: 'a tab', prefix: '/\t/evil.example' },
    { name: 'a leading space', prefix: ' //evil.example' },
    { name: 'two values', prefix: '/report,//evil.example' }
  ]

  for (const { name, prefix } of FORWARDED_PREFIXES) {
    test(`a redirect ignores an X-Forwarded-Prefix with ${name}`, async ({
      request,
      baseURL
    }) => {
      // Signed out, a page that needs sign-in redirects to /signin-oidc, with the prefix added.
      const response = await request.get('/about', {
        headers: { 'X-Forwarded-Prefix': prefix },
        maxRedirects: 0
      })
      const { location } = response.headers()

      expect(response.status()).toBe(302)
      expect(isOffSite(location, baseURL), `Location: ${location}`).toBe(false)
      expect(location, 'the prefix was used').not.toContain('evil.example')
    })

    test(`the sign-in redirect_uri ignores an X-Forwarded-Prefix with ${name}`, async ({
      request,
      baseURL
    }) => {
      // /signin-oidc starts sign-in: it redirects to B2C with the address B2C is to send the user back to.
      const response = await request.get('/signin-oidc', {
        headers: { 'X-Forwarded-Prefix': prefix },
        maxRedirects: 0
      })
      const redirectUri = new URL(response.headers().location).searchParams.get(
        'redirect_uri'
      )

      expect(response.status()).toBe(302)
      expect(new URL(redirectUri).origin, `redirect_uri: ${redirectUri}`).toBe(
        new URL(baseURL).origin
      )
      expect(redirectUri, 'the prefix was used').not.toContain('evil.example')
    })
  }

  // Shows the checks above reach the frontend with their header: a valid prefix is used. On CDP the platform's proxy
  // may set the header itself, so this runs only against compose.yml or epr-local-environment; the checks above still
  // run there, and pass either way when the frontend never sees a client's header.
  test('a redirect uses a valid X-Forwarded-Prefix', async ({ request }) => {
    // eslint-disable-next-line playwright/no-skipped-test -- on CDP the platform's proxy may replace the header
    test.skip(!!process.env.ENVIRONMENT, 'on CDP the proxy may set the header')

    const response = await request.get('/about', {
      headers: { 'X-Forwarded-Prefix': '/journey-test-prefix' },
      maxRedirects: 0
    })

    expect(response.headers().location).toBe('/journey-test-prefix/signin-oidc')
  })

  test('the cookie banner refuses a post without the anti-CSRF token', async ({
    request
  }) => {
    await request.get('/cookies')
    const response = await request.post('/cookies', {
      form: { async: 'false', analytics: 'false', returnUrl: '/' },
      maxRedirects: 0
    })

    expect(response.status()).toBe(403)
  })

  test('signing out takes a POST, so another site cannot sign the user out', async ({
    request
  }) => {
    expectKnownGap(test, 'sign-out-get')

    const response = await request.get('/sign-out', { maxRedirects: 0 })

    expect(
      response.status(),
      `GET /sign-out answered ${response.status()}, Location: ${response.headers().location}`
    ).toBeLessThan(300)
  })
})

test.describe('the session', { tag: '@security' }, () => {
  test.use(SIGNED_OUT)

  test('gets a new ID on sign-in, and neither ID works after sign-out', async ({
    page,
    context,
    baseURL
  }) => {
    // Its own sign-in through B2C, so signing out doesn't end the session the other tests share.
    test.setTimeout(180_000)
    const sessionCookie = async () =>
      (await context.cookies(baseURL)).find(
        ({ name }) => name === COOKIES.session.name
      )

    await page.goto('/about', { timeout: 60_000 })
    const beforeSignIn = await sessionCookie()
    expect(
      beforeSignIn,
      'a session cookie before sign-in (it remembers the page asked for)'
    ).toBeTruthy()

    await signInThroughB2C(page, baseURL)
    await expect(new AboutPage(page).pageHeading).toContainText('About')
    const signedIn = await sessionCookie()
    expect(signedIn.value, 'the session ID changes on sign-in').not.toBe(
      beforeSignIn.value
    )

    await page.goto('/sign-out', { timeout: 60_000 })

    for (const [when, cookie] of [
      ['from before sign-in', beforeSignIn],
      ['from while signed in', signedIn]
    ]) {
      await context.clearCookies()
      await context.addCookies([cookie])
      const response = await context.request.get('/about', {
        maxRedirects: 0
      })
      expect
        .soft(response.status(), `the session cookie ${when}, after sign-out`)
        .toBe(302)
    }
  })
})

// The report packaging data pages act for the user's organisation, so a user without one can't use them. Only the stub
// has a user known to have none: any address that isn't one of its test organisations'.
const USERS_WITHOUT_AN_ORGANISATION =
  process.env.B2C_STUB === 'true' ? ['tester@example.com'] : []

test.describe('organisations (B2C stub only)', { tag: '@security' }, () => {
  test.use(SIGNED_OUT)

  for (const email of USERS_WITHOUT_AN_ORGANISATION) {
    test('a user with no organisation cannot report packaging data', async ({
      page,
      baseURL
    }) => {
      test.setTimeout(120_000)

      await page.goto('/about', { timeout: 60_000 })
      await signInThroughB2C(page, baseURL, { ...testUser(), email })

      for (const path of [
        '/report-packaging-data',
        '/report-packaging-data/start?period=2026-H1',
        '/report-packaging-data/packaging-report-upload?period=2026-H1'
      ]) {
        const response = await page.goto(path)

        expect(response.status(), path).toBe(403)
        await expect(page.getByText('Forbidden')).toBeVisible()
      }
    })
  }
})

// These need B2C to return a bad ID token, which only the waste-submit-stubs B2C stub can do, so they're only added to
// the run when B2C_STUB=true says the frontend signs in through it. A real B2C tenant only issues good tokens.
// Each B2C stub scenario that returns a bad ID token, with the known gap it is, if any.
const ID_TOKEN_SCENARIOS =
  process.env.B2C_STUB === 'true'
    ? [
        { scenario: 'id-token-expired' },
        { scenario: 'id-token-wrong-audience' },
        { scenario: 'id-token-wrong-issuer' },
        { scenario: 'id-token-bad-signature', gap: 'id-token-signature' }
      ]
    : []

test.describe('ID tokens (B2C stub only)', { tag: '@security' }, () => {
  test.use(SIGNED_OUT)

  for (const { scenario, gap } of ID_TOKEN_SCENARIOS) {
    test(`sign-in fails when B2C returns a token from ${scenario}`, async ({
      page,
      baseURL
    }) => {
      expectKnownGap(test, gap)
      test.setTimeout(120_000)

      const user = testUser()
      await page.goto('/', { timeout: 60_000 })
      await signInThroughB2C(page, baseURL, {
        ...user,
        email: withScenario(user.email, scenario)
      })

      await expect(page.locator('h1')).toHaveText(SIGN_IN_FAILED)
    })
  }
})
