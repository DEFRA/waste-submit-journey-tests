import { test, expect } from '@playwright/test'

import {
  apiAuthorization,
  basicAuthorization,
  gatewayHeaders,
  knownSubmitters,
  packagingYear
} from '#support/api.js'

// Sanity checks of the deployed API: every published endpoint answers, with the shape its OpenAPI contract promises.
// Nothing here asserts specific data, because the data differs by environment and the visible periods by date.
// Only published endpoints belong here; rules, validation and error codes are tested in the API's own repository.
// Paths are relative ('health', not '/health'), so they keep the API_URL's own path, as the CDP gateway's has
// (apiBaseUrl in test/support/api.js).

const TILE_FIELDS = [
  'name',
  'year',
  'openingDate',
  'deadlineDate',
  'isOpen',
  'dataPeriods'
]
const COMPLIANCE_SCHEME = { submitterType: 'ComplianceScheme' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const SUBMITTER_TYPES = ['DirectRegistrant', 'ComplianceScheme']
const ID_VARIABLE = {
  DirectRegistrant: 'DIRECT_REGISTRANT_ID',
  ComplianceScheme: 'COMPLIANCE_SCHEME_ID'
}

// The API reads producer material totals from epr-common-data-api, which can take tens of seconds for a whole year.
const MATERIAL_TOTALS_TIMEOUT = 70_000

const sameId = (a, b) => a.toLowerCase() === b.toLowerCase()
const forOneSubmitter = (submitterId) =>
  `packaging/${packagingYear}/submitter-organisation/${submitterId}/producer-material-totals`

// A ProducerPackaging, as the API's OpenAPI contract describes it: the producer, its joiner and leaver events, and one
// total per material.
function expectProducerPackaging(producer) {
  expect(Object.keys(producer).sort()).toEqual([
    'events',
    'materials',
    'producerOrganisationId'
  ])
  expect(producer.producerOrganisationId).toMatch(UUID)

  expect(Array.isArray(producer.events)).toBe(true)
  for (const event of producer.events) {
    expect(Object.keys(event).sort()).toEqual(['action', 'code', 'date'])
    expect(Number.isInteger(event.code)).toBe(true)
    expect(['Joined', 'Left']).toContain(event.action)
    expect(event.date).toMatch(ISO_DATE)
  }

  expect(producer.materials.length).toBeGreaterThan(0)
  for (const material of producer.materials) {
    expect(Object.keys(material).sort()).toEqual(['kilograms', 'materialCode'])
    expect(material.materialCode).toMatch(/^[A-Z]{2}$/)
    expect(Number.isInteger(material.kilograms)).toBe(true)
  }
  const codes = producer.materials.map((material) => material.materialCode)
  expect(new Set(codes).size, 'one total per material').toBe(codes.length)
}

// Every submitter's producer material totals for the year. Fetched once and shared: the call is slow, and the
// one-submitter checks use it when the environment has no known submitter.
let bySubmitterItems
async function producerMaterialTotalsBySubmitter(request) {
  if (!bySubmitterItems) {
    const response = await request.get(
      `packaging/${packagingYear}/producer-material-totals-by-submitter`,
      { timeout: MATERIAL_TOTALS_TIMEOUT }
    )
    expect(response.status()).toBe(200)
    bySubmitterItems = (await response.json()).items
  }
  return bySubmitterItems
}

// A real submitter of the type, with approved data for the year: the known one for the environment
// (test/support/api.js), otherwise the first of that type the by-submitter endpoint returns.
async function submitterOfType(request, submitterType) {
  const known = knownSubmitters()[submitterType]
  if (known) {
    return known
  }
  const found = (await producerMaterialTotalsBySubmitter(request)).find(
    (submitter) => submitter.submitterType === submitterType
  )
  if (!found) {
    throw new Error(
      `No ${submitterType} has approved packaging data for ${packagingYear}: set ${ID_VARIABLE[submitterType]}`
    )
  }
  return found.submitterOrganisationId
}

async function getForOneSubmitter(request, submitterId) {
  const response = await request.get(forOneSubmitter(submitterId), {
    timeout: MATERIAL_TOTALS_TIMEOUT
  })
  expect(response.status()).toBe(200)
  const body = await response.json()
  expect(Object.keys(body)).toEqual(['items'])
  return body.items
}

test.describe('waste-submit-reg-packaging-api is up', () => {
  test('the health check responds without credentials', async ({ request }) => {
    const response = await request.get('health')

    expect(response.status()).toBe(200)
  })

  test('an unpublished endpoint is not found', async ({ request }) => {
    // Unpublished endpoints are only switched on locally, so this is a deployed-environment check.
    // eslint-disable-next-line playwright/no-skipped-test -- a local API has them switched on
    test.skip(
      !process.env.ENVIRONMENT,
      'only checked in a CDP environment (ENVIRONMENT)'
    )

    const response = await request.get(
      'registrations/00000000-0000-4000-8000-000000000000'
    )

    expect(response.status()).toBe(404)
  })
})

// The API refuses every published endpoint without a valid client: a 401 that names the Basic scheme. There is no
// fallback policy in the API, so each endpoint opts in to authorisation and each is checked here.
test.describe('without valid credentials', () => {
  // Any well-formed ID: credentials are checked before the submitter is looked up.
  const ANY_SUBMITTER = '00000000-0000-4000-8000-000000000000'
  const DESCRIBE = ['describe', 'describe']
  const ONE_SUBMITTER = [
    'producer material totals for one submitter',
    forOneSubmitter(ANY_SUBMITTER)
  ]
  const PUBLISHED_ENDPOINTS = [
    DESCRIBE,
    ['packaging submission periods', 'submission-periods/packaging'],
    [
      'packaging submission period tiles',
      'submission-periods/packaging-tiles?submitterType=ComplianceScheme'
    ],
    [
      'producer material totals by submitter',
      `packaging/${packagingYear}/producer-material-totals-by-submitter`
    ],
    ONE_SUBMITTER
  ]

  // A refusal is a 401 that names the Basic scheme (WWW-Authenticate), so a caller knows how to sign in.
  const REFUSED = { status: 401, scheme: expect.stringMatching(/^Basic\b/i) }
  const refusal = (response) => ({
    status: response.status(),
    scheme: response.headers()['www-authenticate']
  })

  for (const [name, path] of PUBLISHED_ENDPOINTS) {
    test(`${name} is refused without credentials`, async ({ request }) => {
      const response = await request.get(path)

      expect(refusal(response)).toEqual(REFUSED)
    })
  }

  const BAD_CREDENTIALS = [
    [
      'an unknown client ID',
      () => basicAuthorization('no-such-client', 'any-secret')
    ],
    ['an empty secret', () => basicAuthorization('no-such-client', '')],
    ['credentials that are not base64', () => 'Basic not*base64!'],
    ['another scheme', () => 'Bearer not-a-basic-credential']
  ]

  for (const [name, authorization] of BAD_CREDENTIALS) {
    test(`a call with ${name} is refused`, async ({ request }) => {
      const response = await request.get('describe', {
        headers: { Authorization: authorization() }
      })

      expect(refusal(response)).toEqual(REFUSED)
    })
  }

  // The real client ID, so only the secret is wrong; on the endpoint SUB-390 added too.
  for (const [name, path] of [DESCRIBE, ONE_SUBMITTER]) {
    test(`${name} is refused with the right client ID and a wrong secret`, async ({
      request
    }) => {
      // eslint-disable-next-line playwright/no-skipped-test -- needs the real client ID, which a local run may not set
      test.skip(!process.env.API_CLIENT_ID, 'needs API_CLIENT_ID')

      const response = await request.get(path, {
        headers: {
          Authorization: basicAuthorization(
            process.env.API_CLIENT_ID,
            'not-the-secret'
          )
        }
      })

      expect(refusal(response)).toEqual(REFUSED)
    })
  }
})

test.describe('published endpoints', () => {
  // This replaces the project's extraHTTPHeaders rather than adding to them, so the gateway's key goes in again.
  test.use({
    extraHTTPHeaders: {
      ...gatewayHeaders(),
      Accept: 'application/json',
      Authorization: apiAuthorization()
    }
  })

  test('describe names the service', async ({ request }) => {
    const response = await request.get('describe')

    expect(response.status()).toBe(200)
    expect(await response.json()).toEqual({
      service: 'waste-submit-reg-packaging-api'
    })
  })

  test('packaging submission periods, with their data periods', async ({
    request
  }) => {
    const response = await request.get('submission-periods/packaging')

    expect(response.status()).toBe(200)
    const { items: periods } = await response.json()
    expect(periods.length).toBeGreaterThan(0)
    expect(Object.keys(periods[0])).toEqual(
      expect.arrayContaining([
        'name',
        'year',
        'openingDate',
        'visibleFromDate',
        'deadlineDate',
        'registrationYear',
        'dataPeriods'
      ])
    )
  })

  test('packaging submission period tiles for a submitter type, all and one by name', async ({
    request
  }) => {
    const all = await request.get('submission-periods/packaging-tiles', {
      params: COMPLIANCE_SCHEME
    })

    expect(all.status()).toBe(200)
    const { items: tiles } = await all.json()
    expect(tiles.length).toBeGreaterThan(0)
    expect(Object.keys(tiles[0])).toEqual(expect.arrayContaining(TILE_FIELDS))

    const one = await request.get('submission-periods/packaging-tiles', {
      params: { ...COMPLIANCE_SCHEME, name: tiles[0].name }
    })

    expect(one.status()).toBe(200)
    const { items } = await one.json()
    expect(items.map((tile) => tile.name)).toEqual([tiles[0].name])
  })

  test.describe('producer material totals', () => {
    // Each call can take over a minute, and a one-submitter check may also need the by-submitter call.
    test.describe.configure({ timeout: 150_000 })

    test('by submitter, each with its producers', async ({ request }) => {
      const items = await producerMaterialTotalsBySubmitter(request)

      expect(Array.isArray(items)).toBe(true)
      for (const submitter of items) {
        expect(Object.keys(submitter).sort()).toEqual([
          'producers',
          'submitterOrganisationId',
          'submitterType'
        ])
        expect(submitter.submitterOrganisationId).toMatch(UUID)
        expect(SUBMITTER_TYPES).toContain(submitter.submitterType)
        submitter.producers.forEach(expectProducerPackaging)
      }
    })

    test('for one direct registrant: its own packaging, with its material totals', async ({
      request
    }) => {
      const submitterId = await submitterOfType(request, 'DirectRegistrant')

      const items = await getForOneSubmitter(request, submitterId)

      expect(
        items.length,
        `direct registrant ${submitterId} has producers for ${packagingYear}`
      ).toBeGreaterThan(0)
      items.forEach(expectProducerPackaging)
      // Itself; a holding company also returns its subsidiaries.
      expect(
        items.some((item) => sameId(item.producerOrganisationId, submitterId)),
        `direct registrant ${submitterId} is one of its own producers`
      ).toBe(true)
    })

    test('for one compliance scheme: its members, with their material totals', async ({
      request
    }) => {
      const submitterId = await submitterOfType(request, 'ComplianceScheme')

      const items = await getForOneSubmitter(request, submitterId)

      expect(
        items.length,
        `compliance scheme ${submitterId} has members for ${packagingYear}`
      ).toBeGreaterThan(0)
      items.forEach(expectProducerPackaging)
      // A scheme's ID isn't an organisation ID, so it is never one of the producers.
      expect(
        items.some((item) => sameId(item.producerOrganisationId, submitterId)),
        `compliance scheme ${submitterId} isn't one of its own producers`
      ).toBe(false)
      const producerIds = items.map((item) =>
        item.producerOrganisationId.toLowerCase()
      )
      expect(new Set(producerIds).size, 'one item per member').toBe(
        producerIds.length
      )
    })
  })
})
