import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  runsActiveScan,
  runsApi,
  runsFrontend,
  scanTimeLimitMinutes,
  selectedProfile
} from '../support/profile.js'

describe('selectedProfile', () => {
  it('is the default profile when PROFILE is not set or empty', () => {
    assert.equal(selectedProfile({}), 'default')
    assert.equal(selectedProfile({ PROFILE: '' }), 'default')
  })

  it('accepts each profile', () => {
    for (const profile of [
      'frontend',
      'api',
      'accessibility',
      'compatibility',
      'security'
    ]) {
      assert.equal(selectedProfile({ PROFILE: profile }), profile)
    }
  })

  it('refuses the security profile against a CDP environment: the active scan attacks what it scans', () => {
    assert.throws(
      () => selectedProfile({ PROFILE: 'security', ENVIRONMENT: 'test' }),
      /security profile.*never.*CDP environment/
    )
  })

  it('accepts the security-cdp profile against perf-test', () => {
    assert.equal(
      selectedProfile({ PROFILE: 'security-cdp', ENVIRONMENT: 'perf-test' }),
      'security-cdp'
    )
  })

  it('refuses the security-cdp profile against any other environment, prod included', () => {
    for (const environment of [
      'dev',
      'test',
      'prod',
      'ext-test',
      'PERF-TEST'
    ]) {
      assert.throws(
        () =>
          selectedProfile({
            PROFILE: 'security-cdp',
            ENVIRONMENT: environment
          }),
        /security-cdp.*only.*perf-test/,
        environment
      )
    }
  })

  it('refuses the security-cdp profile with no CDP environment: compose.yml has the security profile', () => {
    assert.throws(
      () => selectedProfile({ PROFILE: 'security-cdp' }),
      /security-cdp.*only.*perf-test.*PROFILE=security/
    )
  })

  it('refuses a profile it does not know, naming the ones it does', () => {
    assert.throws(
      () => selectedProfile({ PROFILE: 'API' }),
      /Unknown PROFILE "API".*frontend, api, accessibility, compatibility, security, security-cdp/
    )
  })
})

describe('what a profile runs', () => {
  it('the default profile runs the frontend journeys and the API checks', () => {
    assert.equal(runsFrontend('default'), true)
    assert.equal(runsApi('default'), true)
  })

  it('the api profile runs only the API checks', () => {
    assert.equal(runsFrontend('api'), false)
    assert.equal(runsApi('api'), true)
  })

  it('the frontend, accessibility and compatibility profiles leave the API checks out', () => {
    for (const profile of ['frontend', 'accessibility', 'compatibility']) {
      assert.equal(runsFrontend(profile), true)
      assert.equal(runsApi(profile), false)
    }
  })
})

describe('the security profiles', () => {
  it('run the frontend journeys and the active scan, not the API checks', () => {
    for (const profile of ['security', 'security-cdp']) {
      assert.equal(runsFrontend(profile), true, profile)
      assert.equal(runsApi(profile), false, profile)
      assert.equal(runsActiveScan(profile), true, profile)
    }
  })

  it('give the scan 30 minutes in compose.yml and 60 on perf-test, where every request goes through the platform proxy', () => {
    assert.equal(scanTimeLimitMinutes('security'), 30)
    assert.equal(scanTimeLimitMinutes('security-cdp'), 60)
  })

  it('are the only profiles that run the active scan', () => {
    for (const profile of [
      'default',
      'frontend',
      'api',
      'accessibility',
      'compatibility'
    ]) {
      assert.equal(runsActiveScan(profile), false, profile)
    }
  })
})
