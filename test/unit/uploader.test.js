import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { COMPOSE_FRONTEND_URL, hasRealUploader } from '../support/uploader.js'

describe('hasRealUploader', () => {
  it("is false for compose.yml's frontend, which has the uploader stub", () => {
    assert.equal(hasRealUploader(COMPOSE_FRONTEND_URL), false)
    assert.equal(hasRealUploader(`${COMPOSE_FRONTEND_URL}/`), false)
  })

  it('is true for a CDP environment', () => {
    assert.equal(
      hasRealUploader(
        'https://waste-submit-reg-packaging-fe.test.cdp-int.defra.cloud'
      ),
      true
    )
  })

  it("is true for epr-local-environment's frontend", () => {
    assert.equal(hasRealUploader('http://localhost:8020'), true)
  })
})
