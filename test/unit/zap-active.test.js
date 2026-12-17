import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  assessActiveScan,
  describeActiveScanProblems,
  isExcludedFromScan,
  isRefused,
  isSignInRedirect,
  originRegex,
  scanExclusions,
  toRequest
} from '../support/zap-active.js'

const ORIGIN = 'https://localhost:3000'
// A well-formed anti-CSRF token: 43 base64url characters, as @hapi/crumb makes them.
const TOKEN = 'aB3_-xYz0123456789aB3_-xYz0123456789aB3_-xY'

const request = (path, overrides = {}) => ({
  method: 'GET',
  url: `${ORIGIN}${path}`,
  status: 200,
  location: undefined,
  ...overrides
})

const SCAN = [
  request('/'),
  request('/report-packaging-data?x=1'),
  request('/report-packaging-data/start?period=%3Cscript%3E')
]

const assess = (overrides = {}) =>
  assessActiveScan({
    origin: ORIGIN,
    completed: true,
    progress: 100,
    timeLimitMinutes: 30,
    journeyUrls: [
      `${ORIGIN}/`,
      `${ORIGIN}/report-packaging-data`,
      `${ORIGIN}/report-packaging-data/start?period=2026-H1`
    ],
    scanRequests: SCAN,
    ...overrides
  })

describe('scanExclusions', () => {
  it('leaves out sign-out, sign-in, the demo pages and the uploader stub', () => {
    for (const path of [
      '/sign-out',
      '/sign-out?x=1',
      '/signin-oidc',
      '/signin-oidc?code=abc&state=def',
      '/demo/example-home-page',
      '/demo/',
      '/demo',
      '/upload-and-scan/abc-123',
      '/upload-and-scan',
      '/upload-and-scan/'
    ]) {
      assert.equal(isExcludedFromScan(`${ORIGIN}${path}`, ORIGIN), true, path)
    }
  })

  it('scans every other page, including ones whose names start the same way', () => {
    for (const path of [
      '/',
      '/report-packaging-data',
      '/report-packaging-data/start?period=2026-H1',
      '/cookies',
      '/sign-outside',
      '/signin-oidc-other',
      '/demonstration',
      '/upload-and-scanned',
      '/report-packaging-data?next=/sign-out'
    ]) {
      assert.equal(isExcludedFromScan(`${ORIGIN}${path}`, ORIGIN), false, path)
    }
  })

  it('only leaves out those paths on the frontend', () => {
    assert.equal(
      isExcludedFromScan('https://elsewhere:3000/sign-out', ORIGIN),
      false
    )
  })

  it('are regular expressions ZAP can use, anchored to the whole URL', () => {
    for (const pattern of scanExclusions(ORIGIN)) {
      assert.match(pattern, /^\^https:\\\/\\\/localhost:3000\\\//)
      assert.match(pattern, /\$$/)
    }
  })
})

describe('originRegex', () => {
  it('matches the frontend and every path on it, not another host or port', () => {
    const pattern = new RegExp(originRegex(ORIGIN))

    assert.equal(pattern.test(ORIGIN), true)
    assert.equal(pattern.test(`${ORIGIN}/report-packaging-data?x=1`), true)
    assert.equal(pattern.test('https://localhost:30001/'), false)
    assert.equal(pattern.test('http://waste-submit-stubs:8085/'), false)
  })
})

describe('toRequest', () => {
  it('reads the method, URL, status and Location from a ZAP message', () => {
    assert.deepEqual(
      toRequest({
        requestHeader: `GET ${ORIGIN}/report-packaging-data HTTP/1.1\r\nhost: localhost:3000\r\n\r\n`,
        responseHeader:
          'HTTP/1.1 302 Found\r\nlocation: /signin-oidc\r\ncontent-length: 0\r\n\r\n'
      }),
      {
        method: 'GET',
        url: `${ORIGIN}/report-packaging-data`,
        status: 302,
        location: '/signin-oidc'
      }
    )
  })

  it("reads a POST's crumb, form-encoded or JSON, and gives a GET none", () => {
    const post = (requestBody) =>
      toRequest({
        requestHeader: `POST ${ORIGIN}/report-packaging-data HTTP/1.1\r\n\r\n`,
        requestBody,
        responseHeader: 'HTTP/1.1 403 Forbidden\r\n\r\n'
      }).crumb

    assert.equal(post(`period=2026-H1&crumb=${TOKEN}`), TOKEN)
    assert.equal(post(`{"confirm":true,"crumb":"${TOKEN}"}`), TOKEN)
    assert.equal(post('period=2026-H1'), undefined)
    assert.equal(post('{"crumb":'), undefined)
    assert.equal(post(undefined), undefined)
    assert.equal(
      'crumb' in
        toRequest({
          requestHeader: `GET ${ORIGIN}/ HTTP/1.1\r\n\r\n`,
          responseHeader: 'HTTP/1.1 403 Forbidden\r\n\r\n'
        }),
      false
    )
  })

  it('has no status for a request that got no response', () => {
    assert.equal(
      toRequest({
        requestHeader: `POST ${ORIGIN}/cookies HTTP/1.1\r\n\r\n`,
        responseHeader: ''
      }).status,
      undefined
    )
  })
})

describe('isSignInRedirect', () => {
  it('is a redirect to the sign-in path, relative or absolute', () => {
    assert.equal(
      isSignInRedirect(
        request('/a', { status: 302, location: '/signin-oidc' })
      ),
      true
    )
    assert.equal(
      isSignInRedirect(
        request('/a', { status: 302, location: `${ORIGIN}/signin-oidc` })
      ),
      true
    )
  })

  it('is not any other redirect or response', () => {
    assert.equal(
      isSignInRedirect(
        request('/a', { status: 302, location: '/report-packaging-data' })
      ),
      false
    )
    assert.equal(
      isSignInRedirect(request('/a', { status: 200, location: undefined })),
      false
    )
    assert.equal(
      isSignInRedirect(
        request('/a', { status: 200, location: '/signin-oidc' })
      ),
      false
    )
  })
})

describe('assessActiveScan', () => {
  it('passes a finished scan that attacked each report page the journeys reached', () => {
    const result = assess()

    assert.deepEqual(result.pagesNotAttacked, [])
    assert.deepEqual(result.pagesAttacked, [
      {
        path: '/report-packaging-data',
        requests: 1,
        crumbAttacks: 0,
        forbidden: 0,
        refused: 0,
        refusedShare: 0
      },
      {
        path: '/report-packaging-data/start',
        requests: 1,
        crumbAttacks: 0,
        forbidden: 0,
        refused: 0,
        refusedShare: 0
      }
    ])
    assert.equal(result.requestsSent, 3)
    assert.deepEqual(describeActiveScanProblems(result), [])
  })

  it('fails when a report page the journeys reached got no attack request', () => {
    const result = assess({
      scanRequests: [request('/'), request('/report-packaging-data')]
    })

    assert.deepEqual(result.pagesNotAttacked, ['/report-packaging-data/start'])
    assert.match(
      describeActiveScanProblems(result).join('\n'),
      /never attacked.*\/report-packaging-data\/start/
    )
  })

  it("doesn't count requests to another host towards a page", () => {
    const result = assess({
      scanRequests: [
        request('/report-packaging-data'),
        {
          ...request('/report-packaging-data/start'),
          url: 'https://elsewhere/report-packaging-data/start'
        }
      ]
    })

    assert.deepEqual(result.pagesNotAttacked, ['/report-packaging-data/start'])
  })

  it('fails when any attack request was answered with the sign-in redirect, so a scan that lost its session never passes', () => {
    const result = assess({
      scanRequests: [
        ...SCAN,
        request('/report-packaging-data/start?period=1', {
          status: 302,
          location: '/signin-oidc'
        })
      ]
    })

    assert.equal(result.signInRedirects.count, 1)
    assert.match(
      describeActiveScanProblems(result).join('\n'),
      /1 attack request.*sign-in.*\/report-packaging-data\/start\?period=1/
    )
  })

  it('fails when the scan sent a request to an excluded page', () => {
    const result = assess({
      scanRequests: [...SCAN, request('/sign-out')]
    })

    assert.deepEqual(result.excludedRequests, [`${ORIGIN}/sign-out`])
    assert.match(
      describeActiveScanProblems(result).join('\n'),
      /excluded.*\/sign-out/
    )
  })

  it('fails when the scan did not finish in time, naming its limit and how far it got', () => {
    const result = assess({
      completed: false,
      progress: 64,
      timeLimitMinutes: 60
    })

    assert.match(
      describeActiveScanProblems(result).join('\n'),
      /didn't finish within 60 minutes.*64%/
    )
  })

  it('fails when the scan sent nothing', () => {
    const result = assess({ scanRequests: [] })

    assert.match(
      describeActiveScanProblems(result).join('\n'),
      /sent no requests/
    )
  })

  it('leaves excluded report pages out of the pages it must attack', () => {
    const result = assess({
      journeyUrls: [`${ORIGIN}/report-packaging-data`, `${ORIGIN}/sign-out`],
      scanRequests: [request('/report-packaging-data')]
    })

    assert.deepEqual(result.pagesNotAttacked, [])
  })
})

describe('isRefused', () => {
  const post = (crumb, status = 403) =>
    request('/report-packaging-data', { method: 'POST', status, crumb })

  it('is a 403 to a POST that still carries a well-formed crumb: something other than the crumb check refused it', () => {
    assert.equal(TOKEN.length, 43)
    assert.equal(isRefused(post(TOKEN)), true)
  })

  it('is any 403 to a GET, which the crumb check never sees', () => {
    assert.equal(
      isRefused(request('/report-packaging-data', { status: 403 })),
      true
    )
  })

  it('is not the crumb check refusing a crumb ZAP attacked, removed or replaced', () => {
    for (const crumb of [
      `${TOKEN}'`,
      `${TOKEN}<script>alert(1)</script>`,
      "' OR '1'='1",
      '',
      undefined,
      TOKEN.slice(1)
    ]) {
      assert.equal(isRefused(post(crumb)), false, String(crumb))
    }
  })

  it('is not any other status', () => {
    for (const status of [200, 302, 400, 401, 500, undefined]) {
      assert.equal(
        isRefused(
          request('/report-packaging-data', {
            method: 'POST',
            status,
            crumb: TOKEN
          })
        ),
        false,
        String(status)
      )
    }
  })
})

describe('assessActiveScan: refused requests', () => {
  const page = '/report-packaging-data'
  const post = (crumb, status) =>
    request(page, { method: 'POST', status, crumb })
  const scanOf = (...requests) =>
    assess({
      scanRequests: [request('/report-packaging-data/start'), ...requests]
    })

  it('counts the 403s per page, and the share refused of the requests that could have reached it (not the crumb attacks)', () => {
    const result = scanOf(
      post(TOKEN, 200),
      post(`${TOKEN}'`, 403),
      post(TOKEN, 403),
      request(page, { status: 403 })
    )

    assert.deepEqual(result.pagesAttacked[0], {
      path: page,
      requests: 4,
      crumbAttacks: 1,
      forbidden: 3,
      refused: 2,
      refusedShare: 0.67
    })
    assert.deepEqual(describeActiveScanProblems(result), [])
  })

  it('passes when the crumb check refuses every attack on the crumb, as it should', () => {
    const result = scanOf(
      post(`${TOKEN}'`, 403),
      post('<script>', 403),
      post(undefined, 403)
    )

    assert.equal(result.pagesAttacked[0].refused, 0)
    assert.deepEqual(describeActiveScanProblems(result), [])
  })

  const times = (n, make) => Array.from({ length: n }, make)

  it("fails when most of a page's attack requests were refused, naming the page and the counts", () => {
    const result = scanOf(
      ...times(6, () => post(TOKEN, 403)),
      ...times(4, () => post(TOKEN, 200))
    )

    const [problem] = describeActiveScanProblems(result)
    assert.match(problem, /refused with a 403 before they reached the page/)
    assert.match(problem, /\/report-packaging-data \(6 of 10\)/)
  })

  it('looks at every path the scan attacked, not only the report pages: the cookie banner posts to /cookies', () => {
    const cookies = (status) =>
      request('/cookies', { method: 'POST', status, crumb: TOKEN })
    const result = scanOf(...times(9, () => cookies(403)), cookies(302))

    assert.deepEqual(result.refusedPaths, [
      {
        path: '/cookies',
        requests: 10,
        crumbAttacks: 0,
        forbidden: 9,
        refused: 9,
        refusedShare: 0.9
      }
    ])
    assert.ok(
      describeActiveScanProblems(result).some((problem) =>
        /\/cookies \(9 of 10\)/.test(problem)
      )
    )
  })

  it('leaves a path with too few requests to judge, so one stray 403 does not fail the run', () => {
    const result = scanOf(...times(9, () => post(TOKEN, 403)))

    assert.equal(result.refusedPaths[0].refusedShare, 1)
    assert.deepEqual(describeActiveScanProblems(result), [])
  })

  it('judges the share without the crumb attacks, so a page with several form fields can still fail', () => {
    const result = scanOf(
      ...times(10, () => post(`${TOKEN}'`, 403)),
      ...times(8, () => post(TOKEN, 403)),
      ...times(2, () => post(TOKEN, 200))
    )

    assert.equal(result.pagesAttacked[0].refusedShare, 0.8)
    assert.match(
      describeActiveScanProblems(result).join('\n'),
      /\/report-packaging-data \(8 of 20\)/
    )
  })

  it('leaves out the static files, whose folders are a 403 to anyone', () => {
    const result = scanOf(
      ...times(20, () => request('/public/assets', { status: 403 }))
    )

    assert.deepEqual(result.refusedPaths, [])
    assert.ok(
      !describeActiveScanProblems(result).some((problem) =>
        /refused/.test(problem)
      )
    )
  })
})

describe('the exclusions on perf-test (security-cdp)', () => {
  const CHECK_YOUR_UPLOAD = '/report-packaging-data/check-your-answers'

  it('leave out "Check your upload", whose form submits the data for good', () => {
    for (const path of [
      CHECK_YOUR_UPLOAD,
      `${CHECK_YOUR_UPLOAD}?submission=0f8fad5b-d9cb-469f-a165-70867728950e`,
      `${CHECK_YOUR_UPLOAD}/`
    ]) {
      assert.equal(
        isExcludedFromScan(`${ORIGIN}${path}`, ORIGIN, 'security-cdp'),
        true,
        path
      )
    }
  })

  it('keep the other exclusions, and the pages whose names start the same way', () => {
    assert.equal(
      isExcludedFromScan(`${ORIGIN}/sign-out`, ORIGIN, 'security-cdp'),
      true
    )
    assert.equal(
      isExcludedFromScan(
        `${ORIGIN}${CHECK_YOUR_UPLOAD}-again`,
        ORIGIN,
        'security-cdp'
      ),
      false
    )
  })

  it('leave "Check your upload" in the scan of compose.yml, whose API is a stub', () => {
    assert.equal(
      isExcludedFromScan(`${ORIGIN}${CHECK_YOUR_UPLOAD}`, ORIGIN, 'security'),
      false
    )
    assert.equal(
      scanExclusions(ORIGIN, 'security-cdp').length,
      scanExclusions(ORIGIN, 'security').length + 1
    )
  })

  it("don't count the page as one the scan had to attack, or as an excluded request it sent", () => {
    const result = assess({
      profile: 'security-cdp',
      journeyUrls: [
        `${ORIGIN}/report-packaging-data/start?period=2026-H1`,
        `${ORIGIN}${CHECK_YOUR_UPLOAD}?submission=x`
      ],
      scanRequests: [request('/report-packaging-data/start')]
    })

    assert.deepEqual(result.pagesNotAttacked, [])
    assert.deepEqual(
      result.pagesAttacked.map(({ path }) => path),
      ['/report-packaging-data/start']
    )
  })
})
