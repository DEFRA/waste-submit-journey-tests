import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  activeScanThreads,
  checkActiveScanTarget,
  checkApiScanAddresses,
  DEFAULT_ACTIVE_SCAN_THREADS,
  runsActiveScan,
  runsApi,
  runsApiActiveScan,
  runsApiScan,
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

describe('checkActiveScanTarget', () => {
  const PERF_TEST =
    'https://waste-submit-reg-packaging-fe.perf-test.cdp-int.defra.cloud'

  it('lets each security profile attack its one site, with any path', () => {
    assert.doesNotThrow(() =>
      checkActiveScanTarget('security', 'https://localhost:3000')
    )
    assert.doesNotThrow(() =>
      checkActiveScanTarget('security-cdp', `${PERF_TEST}/start`)
    )
  })

  it('refuses the security profile a FRONTEND_URL anywhere else, a CDP environment or prod included', () => {
    for (const baseURL of [
      PERF_TEST,
      'https://waste-submit-reg-packaging-fe.prod.cdp-int.defra.cloud',
      'https://www.example.gov.uk',
      'http://localhost:3000',
      'https://localhost:30001',
      'https://localhost.example.com:3000'
    ]) {
      assert.throws(
        () => checkActiveScanTarget('security', baseURL),
        /only against https:\/\/localhost:3000/,
        baseURL
      )
    }
  })

  it('refuses security-cdp a FRONTEND_URL other than perf-test, even with ENVIRONMENT=perf-test', () => {
    for (const baseURL of [
      'https://waste-submit-reg-packaging-fe.prod.cdp-int.defra.cloud',
      'https://waste-submit-reg-packaging-fe.test.cdp-int.defra.cloud',
      'https://waste-submit-reg-packaging-fe.perf-test.cdp-int.defra.cloud.example.com',
      'http://waste-submit-reg-packaging-fe.perf-test.cdp-int.defra.cloud',
      'https://localhost:3000'
    ]) {
      assert.throws(
        () => checkActiveScanTarget('security-cdp', baseURL),
        /only against https:\/\/waste-submit-reg-packaging-fe\.perf-test/,
        baseURL
      )
    }
  })

  it('leaves the profiles without an active scan alone', () => {
    for (const profile of ['default', 'frontend', 'api', 'accessibility']) {
      assert.doesNotThrow(() =>
        checkActiveScanTarget(
          profile,
          'https://waste-submit-reg-packaging-fe.prod.cdp-int.defra.cloud'
        )
      )
    }
  })
})

describe('activeScanThreads', () => {
  it('is 8 unless ZAP_ACTIVE_SCAN_THREADS says otherwise', () => {
    assert.equal(DEFAULT_ACTIVE_SCAN_THREADS, 8)
    assert.equal(activeScanThreads({}), 8)
    assert.equal(activeScanThreads({ ZAP_ACTIVE_SCAN_THREADS: '' }), 8)
    assert.equal(activeScanThreads({ ZAP_ACTIVE_SCAN_THREADS: '4' }), 4)
    assert.equal(activeScanThreads({ ZAP_ACTIVE_SCAN_THREADS: '24' }), 24)
  })

  it('refuses a count that is not a whole number from 1 to 24', () => {
    for (const value of ['0', '25', '2.5', 'many', '-1']) {
      assert.throws(
        () => activeScanThreads({ ZAP_ACTIVE_SCAN_THREADS: value }),
        /ZAP_ACTIVE_SCAN_THREADS must be a whole number from 1 to 24/
      )
    }
  })
})

describe('the API scan profiles', () => {
  it('are accepted', () => {
    for (const profile of ['api-security', 'api-security-passive']) {
      assert.equal(selectedProfile({ PROFILE: profile }), profile)
    }
  })

  it('are refused against a CDP environment: the scan writes to what it scans', () => {
    for (const profile of ['api-security', 'api-security-passive']) {
      assert.throws(
        () => selectedProfile({ PROFILE: profile, ENVIRONMENT: 'perf-test' }),
        /never a CDP environment/,
        profile
      )
    }
  })

  it('run only the API scan: no frontend journeys, no API checks, no active scan of the frontend', () => {
    for (const profile of ['api-security', 'api-security-passive']) {
      assert.equal(runsApiScan(profile), true, profile)
      assert.equal(runsFrontend(profile), false, profile)
      assert.equal(runsApi(profile), false, profile)
      assert.equal(runsActiveScan(profile), false, profile)
    }
  })

  it('run the active scan in api-security only; api-security-passive is the passive scan alone', () => {
    assert.equal(runsApiActiveScan('api-security'), true)
    assert.equal(runsApiActiveScan('api-security-passive'), false)
  })

  it('are the only profiles that run the API scan', () => {
    for (const profile of [
      'default',
      'frontend',
      'api',
      'accessibility',
      'compatibility',
      'security',
      'security-cdp'
    ]) {
      assert.equal(runsApiScan(profile), false, profile)
      assert.equal(runsApiActiveScan(profile), false, profile)
    }
  })
})

describe('checkApiScanAddresses', () => {
  const compose = {
    ZAP_API_TARGET: 'https://api-tls:8443',
    API_URL: 'http://localhost:8085/',
    S3_URL: 'http://localhost:4566'
  }

  it('lets the scan and its setup reach the API stack on a compose network or this machine, over HTTPS or HTTP', () => {
    for (const url of [
      'https://api-tls:8443',
      'http://your-backend:8085',
      'http://waste-submit-reg-packaging-api:8085/',
      'http://localhost:8085',
      'http://127.0.0.1:4566'
    ]) {
      assert.doesNotThrow(
        () => checkApiScanAddresses({ ...compose, ZAP_API_TARGET: url }),
        url
      )
    }
    assert.doesNotThrow(() => checkApiScanAddresses(compose))
  })

  it('refuses any CDP address, prod included, and anything that is not http or https', () => {
    for (const url of [
      'https://waste-submit-reg-packaging-api.perf-test.cdp-int.defra.cloud',
      'https://waste-submit-reg-packaging-api.prod.cdp-int.defra.cloud',
      'https://something.defra.cloud',
      'https://www.gov.uk',
      'ftp://your-backend',
      'ws://api-tls:8443'
    ]) {
      assert.throws(
        () => checkApiScanAddresses({ ...compose, ZAP_API_TARGET: url }),
        /API scan/,
        url
      )
    }
  })

  it('checks the addresses the setup writes through, not only the one ZAP scans', () => {
    const cdp =
      'https://ephemeral-protected.api.perf-test.cdp-int.defra.cloud/waste-submit-reg-packaging-api'
    assert.throws(
      () => checkApiScanAddresses({ ...compose, API_URL: cdp }),
      /API_URL is https:\/\/ephemeral-protected/
    )
    assert.throws(
      () =>
        checkApiScanAddresses({
          ...compose,
          S3_URL: 'https://s3.eu-west-2.amazonaws.com'
        }),
      /S3_URL is https:\/\/s3\.eu-west-2/
    )
  })

  it('refuses an address that is not set, naming it', () => {
    assert.throws(
      () => checkApiScanAddresses({ ...compose, ZAP_API_TARGET: undefined }),
      /Set ZAP_API_TARGET/
    )
    assert.throws(
      () => checkApiScanAddresses({ ...compose, API_URL: '' }),
      /Set API_URL/
    )
  })
})
