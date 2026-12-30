import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  cleanUpApiUrl,
  deleteSubmissions,
  testOrganisation
} from '../support/clean-up.js'

const DEV_API =
  'https://waste-submit-reg-packaging-api.dev.cdp-int.defra.cloud/'

// Answers each call with the next of these, and remembers the paths asked for.
function api(...answers) {
  const asked = []
  const send = async (path) => {
    asked.push(path)
    const { status, body = '' } = answers[asked.length - 1]
    return { status: () => status, text: async () => body }
  }
  return { asked, send }
}

const deleted = (count) => ({
  status: 200,
  body: JSON.stringify({ deletedSubmissions: count })
})

describe('cleanUpApiUrl', () => {
  it('is the API of the CDP environment, for every profile that runs the frontend journeys', () => {
    for (const profile of ['default', 'frontend', 'accessibility']) {
      assert.equal(cleanUpApiUrl(profile, { ENVIRONMENT: 'dev' }), DEV_API)
    }
    assert.equal(
      cleanUpApiUrl('security-cdp', { ENVIRONMENT: 'perf-test' }),
      'https://waste-submit-reg-packaging-api.perf-test.cdp-int.defra.cloud/'
    )
  })

  it('is nothing for the API checks, which upload nothing', () => {
    assert.equal(cleanUpApiUrl('api', { ENVIRONMENT: 'dev' }), undefined)
  })

  it('is nothing where the API is a stub, as on GitHub: neither ENVIRONMENT nor API_URL is set', () => {
    assert.equal(cleanUpApiUrl('frontend', {}), undefined)
    assert.equal(
      cleanUpApiUrl('frontend', { FRONTEND_URL: 'https://localhost:3000' }),
      undefined
    )
  })

  it('is API_URL when set, with FRONTEND_URL or without', () => {
    const env = { API_URL: 'http://localhost:8019' }
    assert.equal(cleanUpApiUrl('frontend', env), 'http://localhost:8019/')
    assert.equal(
      cleanUpApiUrl('frontend', {
        ...env,
        FRONTEND_URL: 'http://localhost:8020'
      }),
      'http://localhost:8019/'
    )
  })

  it("is nothing for another frontend than the environment's, whose submissions those aren't", () => {
    assert.equal(
      cleanUpApiUrl('frontend', {
        ENVIRONMENT: 'dev',
        FRONTEND_URL: 'http://localhost:3000'
      }),
      undefined
    )
  })

  it('is nothing with KEEP_SUBMISSIONS=true, and any other value is refused', () => {
    const env = { ENVIRONMENT: 'dev' }
    assert.equal(
      cleanUpApiUrl('frontend', { ...env, KEEP_SUBMISSIONS: 'true' }),
      undefined
    )
    for (const off of ['', 'false']) {
      assert.equal(
        cleanUpApiUrl('frontend', { ...env, KEEP_SUBMISSIONS: off }),
        DEV_API
      )
    }
    assert.throws(
      () => cleanUpApiUrl('frontend', { ...env, KEEP_SUBMISSIONS: 'yes' }),
      /KEEP_SUBMISSIONS/
    )
  })
})

describe('testOrganisation', () => {
  it("is the test user's organisation, unless EPR_USER_ORGANISATION names another", () => {
    assert.equal(testOrganisation({}), '165282')
    assert.equal(
      testOrganisation({ EPR_USER_ORGANISATION: '110002' }),
      '110002'
    )
  })

  it('refuses anything but 6 digits', () => {
    for (const wrong of ['16528', '1652820', '../110002', 'POP QUEST']) {
      assert.throws(
        () => testOrganisation({ EPR_USER_ORGANISATION: wrong }),
        /6-digit/
      )
    }
  })
})

describe('deleteSubmissions', () => {
  it('deletes by reference number, with a path that keeps the gateway path, and says how many went', async () => {
    const { asked, send } = api(deleted(2))
    assert.equal(await deleteSubmissions(send, '165282'), 2)
    assert.deepEqual(asked, ['admin/packaging/submissions/165282'])
  })

  it('having none to delete is fine', async () => {
    assert.equal(await deleteSubmissions(api(deleted(0)).send, '165282'), 0)
  })

  it('tries once more after a server error: a submission started meanwhile stops a delete', async () => {
    const { asked, send } = api({ status: 500 }, deleted(1))
    assert.equal(await deleteSubmissions(send, '165282'), 1)
    assert.equal(asked.length, 2)
  })

  it('fails after a second server error', async () => {
    const { asked, send } = api({ status: 500 }, { status: 504 })
    await assert.rejects(deleteSubmissions(send, '165282'), /504/)
    assert.equal(asked.length, 2)
  })

  it('says what to fix for an answer that trying again would not change, and does not try again', async () => {
    const notFound = JSON.stringify({
      errorCode: 'packaging.organisation_not_found'
    })
    for (const [answer, message] of [
      [{ status: 401 }, /API_CLIENT_ID/],
      [{ status: 403 }, /write scope/],
      [{ status: 404 }, /isn't turned on/],
      [{ status: 404, body: notFound }, /waste-submit-stubs/]
    ]) {
      const { asked, send } = api(answer)
      await assert.rejects(deleteSubmissions(send, '165282'), message)
      assert.equal(asked.length, 1)
    }
  })

  it('fails on a 200 that does not say how many went: something other than the API answered', async () => {
    for (const body of ['<html></html>', '{}']) {
      await assert.rejects(
        deleteSubmissions(api({ status: 200, body }).send, '165282'),
        /deletedSubmissions/
      )
    }
  })
})
