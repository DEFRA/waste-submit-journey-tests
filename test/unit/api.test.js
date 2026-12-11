import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  KNOWN_SUBMITTERS,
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
  it('is the known direct registrant and compliance scheme for the environment and year', () => {
    assert.deepEqual(knownSubmitters({ ENVIRONMENT: 'test' }, 2025), {
      DirectRegistrant: KNOWN_SUBMITTERS.test.directRegistrant,
      ComplianceScheme: KNOWN_SUBMITTERS.test.complianceScheme
    })
    assert.deepEqual(knownSubmitters({ ENVIRONMENT: 'dev' }, 2025), {
      DirectRegistrant: KNOWN_SUBMITTERS.dev.directRegistrant,
      ComplianceScheme: KNOWN_SUBMITTERS.dev.complianceScheme
    })
  })

  it('has none for another year, an environment it has none for, or no environment', () => {
    const none = { DirectRegistrant: undefined, ComplianceScheme: undefined }
    assert.deepEqual(knownSubmitters({ ENVIRONMENT: 'test' }, 2024), none)
    assert.deepEqual(knownSubmitters({ ENVIRONMENT: 'perf-test' }, 2025), none)
    assert.deepEqual(knownSubmitters({}, 2025), none)
  })

  it('takes DIRECT_REGISTRANT_ID and COMPLIANCE_SCHEME_ID over the known ones, in any environment', () => {
    const env = {
      ENVIRONMENT: 'test',
      DIRECT_REGISTRANT_ID: '11111111-1111-4111-8111-111111111111',
      COMPLIANCE_SCHEME_ID: '22222222-2222-4222-8222-222222222222'
    }
    assert.deepEqual(knownSubmitters(env, 2025), {
      DirectRegistrant: env.DIRECT_REGISTRANT_ID,
      ComplianceScheme: env.COMPLIANCE_SCHEME_ID
    })
    assert.deepEqual(
      knownSubmitters({ ...env, ENVIRONMENT: undefined }, 2099),
      {
        DirectRegistrant: env.DIRECT_REGISTRANT_ID,
        ComplianceScheme: env.COMPLIANCE_SCHEME_ID
      }
    )
  })

  it('knows each environment’s submitters by their real IDs', () => {
    const uuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    for (const known of Object.values(KNOWN_SUBMITTERS)) {
      assert.match(known.directRegistrant, uuid)
      assert.match(known.complianceScheme, uuid)
      assert.notEqual(known.directRegistrant, known.complianceScheme)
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
