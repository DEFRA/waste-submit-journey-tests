import { test, expect } from '@playwright/test'

import {
  apiAuthorization,
  basicAuthorization,
  gatewayHeaders,
  KNOWN_SUBMITTER_VARIABLES,
  knownSubmitters,
  packagingYear
} from '#support/api.js'

// Sanity checks of the deployed API: every published endpoint answers, with the shape its OpenAPI contract promises.
// Nothing here asserts specific data, because the data differs by environment and the visible periods by date.
// Only published endpoints belong here; rules and validation in depth are tested in the API's own repository. For
// producer material totals this also covers every case in the API's Postman collection, which no pipeline runs: the
// kinds of submitter, empty answers and route 404s.
// Paths are relative ('health', not '/health'), so they keep the API_URL's own path, as the CDP gateway's has
// (apiBaseUrl in test/support/api.js).

const TILE_FIELDS = [
  'id',
  'name',
  'year',
  'openingDate',
  'deadlineDate',
  'isOpen',
  'dataCollectionPeriods'
]
const COMPLIANCE_SCHEME = { submitterType: 'ComplianceScheme' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const SUBMITTER_TYPES = ['DirectRegistrant', 'ComplianceScheme']
// A year no submitter has data for, and an ID no organisation has.
const YEAR_WITH_NO_DATA = 2099
const UNKNOWN_ORGANISATION = '99999999-9999-4999-8999-999999999999'

// The API reads producer material totals from epr-common-data-api, which can take tens of seconds for a whole year.
const MATERIAL_TOTALS_TIMEOUT = 70_000

const sameId = (a, b) => a.toLowerCase() === b.toLowerCase()
const forOneSubmitter = (submitterId, year = packagingYear) =>
  `packaging/${year}/submitter-organisation/${submitterId}/producer-material-totals`
const bySubmitterPath = (year = packagingYear) =>
  `packaging/${year}/producer-material-totals-by-submitter`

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
  const dates = producer.events.map((event) => event.date)
  expect(dates, 'events are oldest first').toEqual([...dates].sort())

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
    const response = await request.get(bySubmitterPath(), {
      timeout: MATERIAL_TOTALS_TIMEOUT
    })
    expect(response.status()).toBe(200)
    bySubmitterItems = (await response.json()).items
  }
  return bySubmitterItems
}

// How to find each kind of organisation in the by-submitter response, where the environment has no known one.
const FIND_SUBMITTER = {
  directRegistrant: (submitters) =>
    submitters.find(
      (s) =>
        s.submitterType === 'DirectRegistrant' &&
        s.producers.length === 1 &&
        sameId(s.producers[0].producerOrganisationId, s.submitterOrganisationId)
    )?.submitterOrganisationId,
  complianceScheme: (submitters) =>
    submitters.find(
      (s) => s.submitterType === 'ComplianceScheme' && s.producers.length > 1
    )?.submitterOrganisationId,
  holdingCompany: (submitters) =>
    submitters.find(
      (s) =>
        s.submitterType === 'DirectRegistrant' &&
        s.producers.length > 1 &&
        s.producers.some((p) =>
          sameId(p.producerOrganisationId, s.submitterOrganisationId)
        )
    )?.submitterOrganisationId,
  joinerLeaver: (submitters) =>
    submitters.find((s) => s.producers.some((p) => p.events.length > 0))
      ?.submitterOrganisationId,
  // A member of a scheme that isn't a submitter itself.
  schemeMember: (submitters) => {
    const submitterIds = new Set(
      submitters.map((s) => s.submitterOrganisationId.toLowerCase())
    )
    return submitters
      .filter((s) => s.submitterType === 'ComplianceScheme')
      .flatMap((s) => s.producers)
      .map((p) => p.producerOrganisationId)
      .find((id) => !submitterIds.has(id.toLowerCase()))
  }
}

// A real organisation of the kind (test/support/api.js), with approved data for the year where it is a submitter: the
// known one for the environment, otherwise the first the by-submitter endpoint shows.
async function submitterOf(request, kind) {
  const known = knownSubmitters()[kind]
  if (known) {
    return known
  }
  const found = FIND_SUBMITTER[kind](
    await producerMaterialTotalsBySubmitter(request)
  )
  if (!found) {
    throw new Error(
      `No ${kind} in the approved packaging data for ${packagingYear}: set ${KNOWN_SUBMITTER_VARIABLES[kind]}`
    )
  }
  return found
}

// A producer list in a form two answers can be compared in: whatever their order and case.
const comparable = (producers) =>
  producers
    .map((producer) => ({
      id: producer.producerOrganisationId.toLowerCase(),
      events: producer.events
        .map((event) => `${event.code}|${event.action}|${event.date}`)
        .sort(),
      materials: producer.materials
        .map((material) => `${material.materialCode}|${material.kilograms}`)
        .sort()
    }))
    .sort((a, b) => a.id.localeCompare(b.id))

// One submitter's answer matches what the by-submitter endpoint says for it: the same producers, events and totals.
async function expectMatchesBySubmitter(request, submitterId, items) {
  const producers = (await producerMaterialTotalsBySubmitter(request))
    .filter((submitter) =>
      sameId(submitter.submitterOrganisationId, submitterId)
    )
    .flatMap((submitter) => submitter.producers)
  expect(
    comparable(items),
    `${submitterId} matches its producers in producer-material-totals-by-submitter`
  ).toEqual(comparable(producers))
}

// An answer with no producers: 200 and an empty items list.
const NO_PRODUCERS = { status: 200, body: { items: [] } }

async function answer(request, path) {
  const response = await request.get(path, { timeout: MATERIAL_TOTALS_TIMEOUT })
  return { status: response.status(), body: await response.json() }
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

// The API refuses every published endpoint without a valid client: a 401. There is no fallback policy in the API, so
// each endpoint opts in to authorisation and each is checked here. Only the status is checked: the API also sends
// WWW-Authenticate: Basic, but the CDP gateway drops that header.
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
    [
      'finding a packaging submission',
      `packaging/submissions?organisationId=${UNKNOWN_ORGANISATION}&submissionPeriodId=1`
    ],
    [
      "a packaging submission's file",
      `packaging/submissions/${ANY_SUBMITTER}/files/${ANY_SUBMITTER}/content`
    ],
    ONE_SUBMITTER
  ]

  for (const [name, path] of PUBLISHED_ENDPOINTS) {
    test(`${name} is refused without credentials`, async ({ request }) => {
      const response = await request.get(path)

      expect(response.status()).toBe(401)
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

      expect(response.status()).toBe(401)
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

      expect(response.status()).toBe(401)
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

  test('packaging submission periods, with their data collection periods', async ({
    request
  }) => {
    const response = await request.get('submission-periods/packaging')

    expect(response.status()).toBe(200)
    const { items: periods } = await response.json()
    expect(periods.length).toBeGreaterThan(0)
    expect(Object.keys(periods[0])).toEqual(
      expect.arrayContaining([
        'id',
        'name',
        'year',
        'openingDate',
        'visibleFromDate',
        'deadlineDate',
        'registrationYear',
        'dataCollectionPeriods'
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

  // An organisation no one has uploaded for, so the answer is the same in every environment.
  test('finding a packaging submission for a period not started is not found', async ({
    request
  }) => {
    const periods = await request.get('submission-periods/packaging')
    const { items } = await periods.json()

    const response = await request.get('packaging/submissions', {
      params: {
        organisationId: UNKNOWN_ORGANISATION,
        submissionPeriodId: items[0].id
      },
      headers: {
        ...gatewayHeaders(),
        Accept: 'application/json',
        Authorization: apiAuthorization(),
        'X-User-Id': UNKNOWN_ORGANISATION,
        'X-User-Type': 'Producer',
        'X-Organisation-Id': UNKNOWN_ORGANISATION
      }
    })

    expect(response.status()).toBe(404)
    expect((await response.json()).errorCode).toBe('packaging.not_started')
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

    test('for one direct registrant: itself, with its material totals', async ({
      request
    }) => {
      const submitterId = await submitterOf(request, 'directRegistrant')

      const items = await getForOneSubmitter(request, submitterId)

      expect(
        items.map((item) => item.producerOrganisationId.toLowerCase()),
        `direct registrant ${submitterId} is its only producer in ${packagingYear}`
      ).toEqual([submitterId.toLowerCase()])
      items.forEach(expectProducerPackaging)
      await expectMatchesBySubmitter(request, submitterId, items)
    })

    test('for one compliance scheme: its members, with their material totals', async ({
      request
    }) => {
      const submitterId = await submitterOf(request, 'complianceScheme')

      const items = await getForOneSubmitter(request, submitterId)

      expect(
        items.length,
        `compliance scheme ${submitterId} has more than one member in ${packagingYear}`
      ).toBeGreaterThan(1)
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
      await expectMatchesBySubmitter(request, submitterId, items)
    })

    test('for one holding company: itself and its subsidiaries', async ({
      request
    }) => {
      const submitterId = await submitterOf(request, 'holdingCompany')

      const items = await getForOneSubmitter(request, submitterId)

      expect(
        items.length,
        `holding company ${submitterId} has at least one subsidiary in ${packagingYear}`
      ).toBeGreaterThan(1)
      expect(
        items.some((item) => sameId(item.producerOrganisationId, submitterId)),
        `holding company ${submitterId} is one of its own producers`
      ).toBe(true)
      items.forEach(expectProducerPackaging)
      await expectMatchesBySubmitter(request, submitterId, items)
    })

    test('for one submitter with a joiner or leaver: the events', async ({
      request
    }) => {
      const submitterId = await submitterOf(request, 'joinerLeaver')

      const items = await getForOneSubmitter(request, submitterId)

      expect(
        items.some((item) => item.events.length > 0),
        `a producer of ${submitterId} joined or left in ${packagingYear}`
      ).toBe(true)
      items.forEach(expectProducerPackaging)
      await expectMatchesBySubmitter(request, submitterId, items)
    })

    test('a scheme member by its own ID has no producers: it is not a submitter', async ({
      request
    }) => {
      const memberId = await submitterOf(request, 'schemeMember')

      expect(await answer(request, forOneSubmitter(memberId))).toEqual(
        NO_PRODUCERS
      )
    })

    // The OpenAPI contract says 404 here, but epr-common-data-api can't tell an unknown organisation from one with
    // nothing approved, so the API answers 200 with no items. This checks what it does; the Postman collection
    // records the same gap.
    test('an unknown organisation has no producers (200, not 404)', async ({
      request
    }) => {
      expect(
        await answer(request, forOneSubmitter(UNKNOWN_ORGANISATION))
      ).toEqual(NO_PRODUCERS)
    })

    test('a year with no data has no producers, for one submitter and by submitter', async ({
      request
    }) => {
      const submitterId = await submitterOf(request, 'directRegistrant')

      expect(
        await answer(request, forOneSubmitter(submitterId, YEAR_WITH_NO_DATA))
      ).toEqual(NO_PRODUCERS)
      expect(await answer(request, bySubmitterPath(YEAR_WITH_NO_DATA))).toEqual(
        NO_PRODUCERS
      )
    })
  })

  test.describe('producer material totals routes', () => {
    // The route doesn't match, so the API answers 404 without calling epr-common-data-api.
    for (const [name, path] of [
      ['an organisation ID that is not a GUID', forOneSubmitter('100123')],
      [
        'a year that is not a number, for one submitter',
        'packaging/latest/submitter-organisation/' +
          `${UNKNOWN_ORGANISATION}/producer-material-totals`
      ],
      [
        'a year that is not a number, by submitter',
        'packaging/latest/producer-material-totals-by-submitter'
      ]
    ]) {
      test(`${name} is not found`, async ({ request }) => {
        const response = await request.get(path)

        expect(response.status()).toBe(404)
      })
    }
  })
})
