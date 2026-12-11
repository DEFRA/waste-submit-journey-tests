import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { KNOWN_SUBMITTERS, knownSubmitters } from '../support/api.js'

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
