import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  assessActiveScan,
  describeActiveScanProblems,
  isExcludedFromScan,
  isSignInRedirect,
  originRegex,
  scanExclusions,
  toRequest
} from '../support/zap-active.js'

const ORIGIN = 'https://localhost:3000'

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
      { path: '/report-packaging-data', requests: 1 },
      { path: '/report-packaging-data/start', requests: 1 }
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
