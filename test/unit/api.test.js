import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  KNOWN_SUBMITTERS,
  KNOWN_SUBMITTER_VARIABLES,
  apiBaseUrl,
  basicAuthorization,
  gatewayHeaders,
  knownSubmitters
} from '../support/api.js'

const GATEWAY =
  'https://ephemeral-protected.api.dev.cdp-int.defra.cloud/waste-submit-reg-packaging-api'

describe('apiBaseUrl', () => {
  it('is API_URL with one trailing slash', () => {
    assert.equal(apiBaseUrl({ API_URL: GATEWAY }), `${GATEWAY}/`)
    assert.equal(apiBaseUrl({ API_URL: `${GATEWAY}//` }), `${GATEWAY}/`)
    assert.equal(
      apiBaseUrl({ API_URL: 'http://localhost:8085', ENVIRONMENT: 'dev' }),
      'http://localhost:8085/'
    )
  })

  it('is the service in the CDP environment without API_URL, and undefined with neither', () => {
    assert.equal(
      apiBaseUrl({ ENVIRONMENT: 'test' }),
      'https://waste-submit-reg-packaging-api.test.cdp-int.defra.cloud/'
    )
    assert.equal(apiBaseUrl({}), undefined)
  })

  it('keeps the gateway path for the relative paths the checks ask for', () => {
    const base = apiBaseUrl({ API_URL: GATEWAY })
    assert.equal(new URL('health', base).href, `${GATEWAY}/health`)
    assert.equal(
      new URL('packaging/2025/producer-material-totals-by-submitter', base)
        .href,
      `${GATEWAY}/packaging/2025/producer-material-totals-by-submitter`
    )
  })

  it('the API checks ask for no path starting with /, which would drop the gateway path', () => {
    const spec = readFileSync(
      new URL('../api/packaging-api.spec.js', import.meta.url),
      'utf8'
    )
    assert.doesNotMatch(spec, /request\.get\(\s*['`]\//)
    assert.doesNotMatch(spec, /=>\s*`\//)
  })
})

describe('gatewayHeaders', () => {
  it('sends CDP_API_KEY as the x-api-key header', () => {
    assert.deepEqual(gatewayHeaders({ CDP_API_KEY: 'a-key' }), {
      'x-api-key': 'a-key'
    })
  })

  it('sends nothing when CDP_API_KEY is not set or empty, as on CDP', () => {
    assert.deepEqual(gatewayHeaders({}), {})
    assert.deepEqual(gatewayHeaders({ CDP_API_KEY: '' }), {})
  })
})

describe('knownSubmitters', () => {
  const KINDS = [
    'directRegistrant',
    'complianceScheme',
    'holdingCompany',
    'joinerLeaver',
    'schemeMember'
  ]

  it('is the known organisation of each kind for the environment and year', () => {
    for (const environment of ['dev', 'test']) {
      const { year, ...known } = KNOWN_SUBMITTERS[environment]
      assert.deepEqual(
        knownSubmitters({ ENVIRONMENT: environment }, year),
        known
      )
    }
  })

  it('has none for another year, an environment it has none for, or no environment', () => {
    const none = Object.fromEntries(KINDS.map((kind) => [kind, undefined]))
    assert.deepEqual(knownSubmitters({ ENVIRONMENT: 'test' }, 2024), none)
    assert.deepEqual(knownSubmitters({ ENVIRONMENT: 'perf-test' }, 2025), none)
    assert.deepEqual(knownSubmitters({}, 2025), none)
  })

  it('takes each kind’s variable over the known one, in any environment', () => {
    const env = Object.fromEntries(
      Object.values(KNOWN_SUBMITTER_VARIABLES).map((variable, index) => [
        variable,
        `${index}0000000-0000-4000-8000-000000000000`
      ])
    )
    const expected = Object.fromEntries(
      Object.entries(KNOWN_SUBMITTER_VARIABLES).map(([kind, variable]) => [
        kind,
        env[variable]
      ])
    )
    assert.deepEqual(
      knownSubmitters({ ...env, ENVIRONMENT: 'test' }, 2025),
      expected
    )
    assert.deepEqual(knownSubmitters(env, 2099), expected)
  })

  it('has a variable for every kind', () => {
    assert.deepEqual(Object.keys(KNOWN_SUBMITTER_VARIABLES), KINDS)
  })

  it('knows each environment’s organisations by their real, distinct IDs', () => {
    const uuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    for (const { year, ...known } of Object.values(KNOWN_SUBMITTERS)) {
      assert.equal(year, 2025)
      assert.deepEqual(Object.keys(known), KINDS)
      for (const id of Object.values(known)) {
        assert.match(id, uuid)
      }
      assert.equal(new Set(Object.values(known)).size, KINDS.length)
    }
  })
})

describe('basicAuthorization', () => {
  it('sends the client ID and secret as Basic base64(id:secret)', () => {
    const value = basicAuthorization('client', 'se:cret')

    assert.match(value, /^Basic /)
    assert.equal(
      Buffer.from(value.slice('Basic '.length), 'base64').toString(),
      'client:se:cret'
    )
  })
})
