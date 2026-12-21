import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  assessApiCoverage,
  describeApiCoverageProblems,
  operationFor,
  operationsOf
} from '../support/zap-api.js'

const ORIGIN = 'http://waste-submit-reg-packaging-api:8085'

const DOCUMENT = {
  openapi: '3.1.1',
  paths: {
    '/describe': { get: { operationId: 'Describe' } },
    '/packaging/submissions': {
      get: { operationId: 'FindPackagingSubmission' }
    },
    '/packaging/submissions/{packagingSubmissionId}': {
      get: { operationId: 'GetPackagingSubmission' },
      parameters: [{ name: 'packagingSubmissionId', in: 'path' }]
    },
    '/packaging/submissions/file-uploads': {
      post: { operationId: 'StartPackagingFileUpload' }
    },
    '/packaging/file-uploads/{fileId}/scan-result/{token}': {
      post: { operationId: 'RecordPackagingFileScanResult' }
    }
  }
}

const OPERATIONS = operationsOf(DOCUMENT)

const request = (method, path, status) => ({
  method,
  url: `${ORIGIN}${path}`,
  status
})

const SUBMISSION = '3f1c2a5e-8f0b-4c7d-9a6e-1b2c3d4e5f60'
const FILE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'

// A run in which every operation was answered.
const EVERY_OPERATION = [
  request('GET', '/describe', 200),
  request('GET', '/packaging/submissions?organisationId=x', 200),
  request('GET', `/packaging/submissions/${SUBMISSION}`, 200),
  request('POST', '/packaging/submissions/file-uploads', 201),
  request('POST', `/packaging/file-uploads/${FILE}/scan-result/abc`, 204)
]

const assess = (requests) =>
  assessApiCoverage({ origin: ORIGIN, operations: OPERATIONS, requests })

describe('operationsOf', () => {
  it('lists each operation in the document with its method and path template', () => {
    assert.deepEqual(OPERATIONS, [
      { operationId: 'Describe', method: 'GET', path: '/describe' },
      {
        operationId: 'FindPackagingSubmission',
        method: 'GET',
        path: '/packaging/submissions'
      },
      {
        operationId: 'GetPackagingSubmission',
        method: 'GET',
        path: '/packaging/submissions/{packagingSubmissionId}'
      },
      {
        operationId: 'StartPackagingFileUpload',
        method: 'POST',
        path: '/packaging/submissions/file-uploads'
      },
      {
        operationId: 'RecordPackagingFileScanResult',
        method: 'POST',
        path: '/packaging/file-uploads/{fileId}/scan-result/{token}'
      }
    ])
  })

  it("doesn't take a path's shared parameters for an operation", () => {
    assert.equal(
      OPERATIONS.filter(({ path }) => path.endsWith('{packagingSubmissionId}'))
        .length,
      1
    )
  })
})

describe('operationFor', () => {
  const find = (method, path) =>
    operationFor(OPERATIONS, request(method, path), ORIGIN)?.operationId

  it('matches a request to the operation whose path template it fits', () => {
    assert.equal(
      find('GET', `/packaging/submissions/${SUBMISSION}`),
      'GetPackagingSubmission'
    )
    assert.equal(
      find('POST', `/packaging/file-uploads/${FILE}/scan-result/abc`),
      'RecordPackagingFileScanResult'
    )
  })

  it('ignores the query string and a trailing slash', () => {
    assert.equal(
      find('GET', '/packaging/submissions?organisationId=%27--'),
      'FindPackagingSubmission'
    )
    assert.equal(find('GET', '/describe/'), 'Describe')
  })

  it('needs the method to match as well as the path', () => {
    assert.equal(find('DELETE', '/describe'), undefined)
    assert.equal(
      find('GET', '/packaging/submissions/file-uploads'),
      'GetPackagingSubmission'
    )
    assert.equal(find('PUT', '/packaging/submissions/file-uploads'), undefined)
  })

  it('prefers the template with the most fixed segments', () => {
    const operations = operationsOf({
      paths: {
        '/a/{id}': { post: { operationId: 'ById' } },
        '/a/new': { post: { operationId: 'New' } }
      }
    })
    assert.equal(
      operationFor(operations, request('POST', '/a/new'), ORIGIN).operationId,
      'New'
    )
  })

  it("doesn't match a request to another host, or a path the scan made up", () => {
    assert.equal(
      operationFor(
        OPERATIONS,
        { method: 'GET', url: 'http://elsewhere:8085/describe', status: 200 },
        ORIGIN
      ),
      undefined
    )
    assert.equal(find('GET', '/describe/../../etc/passwd'), undefined)
    assert.equal(find('GET', '/openapi/v1.json'), undefined)
  })
})

describe('assessApiCoverage', () => {
  it('counts each operation’s requests and responses by status', () => {
    const coverage = assess([
      ...EVERY_OPERATION,
      request('GET', '/describe', 401),
      request('GET', '/describe', 200)
    ])

    assert.deepEqual(
      coverage.operations.find(({ operationId }) => operationId === 'Describe'),
      {
        operationId: 'Describe',
        method: 'GET',
        path: '/describe',
        requests: 3,
        statuses: { 200: 2, 401: 1 },
        answered: true
      }
    )
    assert.equal(coverage.successfulResponses, 6)
    assert.deepEqual(coverage.notCovered, [])
  })

  it('names an operation that got no request', () => {
    const coverage = assess(EVERY_OPERATION.slice(1))

    assert.deepEqual(coverage.notCovered, ['Describe'])
  })

  it('names an operation that only ever got 401', () => {
    const coverage = assess([
      ...EVERY_OPERATION.slice(1),
      request('GET', '/describe', 401),
      request('GET', '/describe', 401)
    ])

    assert.deepEqual(coverage.notCovered, ['Describe'])
    assert.equal(
      coverage.operations.find(({ operationId }) => operationId === 'Describe')
        .answered,
      false
    )
  })

  it('counts any response other than 401 as answered, errors included', () => {
    const coverage = assess([
      ...EVERY_OPERATION.slice(1),
      request('GET', '/describe', 400)
    ])

    assert.deepEqual(coverage.notCovered, [])
  })

  it('counts no 2xx at all, for a run that never authenticated', () => {
    const coverage = assess(
      EVERY_OPERATION.map((each) => ({ ...each, status: 401 }))
    )

    assert.equal(coverage.successfulResponses, 0)
  })

  it('leaves out requests that match no operation', () => {
    const coverage = assess([
      ...EVERY_OPERATION,
      request('GET', '/openapi/v1.json', 200),
      request('GET', '/health', 200)
    ])

    assert.equal(coverage.successfulResponses, 5)
    assert.equal(
      coverage.operations.reduce((total, { requests }) => total + requests, 0),
      5
    )
  })

  it('ignores a request with no response', () => {
    const coverage = assess([
      ...EVERY_OPERATION.slice(1),
      { method: 'GET', url: `${ORIGIN}/describe`, status: undefined }
    ])

    assert.deepEqual(coverage.notCovered, ['Describe'])
  })
})

describe('describeApiCoverageProblems', () => {
  it('has nothing to say about a run that answered every operation', () => {
    assert.deepEqual(describeApiCoverageProblems(assess(EVERY_OPERATION)), [])
  })

  it('names each operation not covered, with its method and path', () => {
    const problems = describeApiCoverageProblems(
      assess([...EVERY_OPERATION.slice(1), request('GET', '/describe', 401)])
    )

    assert.deepEqual(problems, [
      'GET /describe (Describe) got no response other than 401 (requests: 1; statuses: 401 ×1)'
    ])
  })

  it('says when an operation got no request at all', () => {
    const problems = describeApiCoverageProblems(
      assess(EVERY_OPERATION.slice(1))
    )

    assert.deepEqual(problems, ['GET /describe (Describe) got no request'])
  })

  it('says when no response was 2xx', () => {
    const problems = describeApiCoverageProblems(
      assess(EVERY_OPERATION.map((each) => ({ ...each, status: 403 })))
    )

    assert.deepEqual(problems, [
      'No request got a 2xx response from the API: the scan may not have authenticated, so it proves nothing'
    ])
  })

  it('says when the document had no operations', () => {
    const problems = describeApiCoverageProblems(
      assessApiCoverage({ origin: ORIGIN, operations: [], requests: [] })
    )

    assert.deepEqual(problems, [
      'The OpenAPI document listed no operations, so nothing was scanned',
      'No request got a 2xx response from the API: the scan may not have authenticated, so it proves nothing'
    ])
  })
})
