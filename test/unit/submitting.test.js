import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { apiRequestOptions } from '../support/api.js'
import { hasARealApi, submittingIsSafe } from '../support/submitting.js'

const DEV = 'https://waste-submit-reg-packaging-fe.dev.cdp-int.defra.cloud'
const LOCAL = 'http://localhost:8020'
const COMPOSE = 'https://localhost:3000'

describe('submittingIsSafe', () => {
  it('is safe on CDP and against a local API, where the submissions can be deleted', () => {
    assert.equal(submittingIsSafe(DEV, { ENVIRONMENT: 'dev' }), true)
    assert.equal(
      submittingIsSafe(LOCAL, {
        FRONTEND_URL: LOCAL,
        API_URL: 'http://localhost:8019'
      }),
      true
    )
  })

  it("is safe in compose.yml, whose API is a stub, which isn't a real API", () => {
    assert.equal(submittingIsSafe(COMPOSE, {}), true)
    assert.equal(hasARealApi({}), false)
  })

  it("isn't safe where the submissions stay", () => {
    assert.equal(
      submittingIsSafe(DEV, { ENVIRONMENT: 'dev', KEEP_SUBMISSIONS: 'true' }),
      false
    )
    assert.equal(submittingIsSafe(LOCAL, { FRONTEND_URL: LOCAL }), false)
  })
})

describe('apiRequestOptions', () => {
  const url = 'http://localhost:8019/'

  it('goes direct with no proxy set', () => {
    assert.deepEqual(apiRequestOptions(url, {}), {
      baseURL: url,
      proxy: undefined,
      extraHTTPHeaders: {}
    })
  })

  it('goes round ZAP, and through the platform proxy on CDP even when scanning', () => {
    const ZAP_URL = 'http://localhost:8080'
    assert.deepEqual(apiRequestOptions(url, { ZAP_URL }).proxy, {
      server: ZAP_URL,
      bypass: 'localhost'
    })
    assert.deepEqual(
      apiRequestOptions(url, { ZAP_URL, HTTP_PROXY: 'http://localhost:3128' })
        .proxy,
      { server: 'http://localhost:3128' }
    )
  })

  it("sends the gateway's key when there is one", () => {
    assert.deepEqual(
      apiRequestOptions(url, { CDP_API_KEY: 'a-key' }).extraHTTPHeaders,
      { 'x-api-key': 'a-key' }
    )
  })
})
