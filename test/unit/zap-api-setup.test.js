import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  bucketConfiguration,
  scanFile,
  callbackToken,
  prepareScanDocument,
  scanValues,
  waitForFileCheck
} from '../support/zap-api-setup.js'

const DOCUMENT = {
  openapi: '3.1.1',
  servers: [{ url: 'http://localhost:8085' }],
  paths: {
    '/packaging/submissions/{packagingSubmissionId}': {
      get: {
        operationId: 'GetPackagingSubmission',
        parameters: [
          {
            name: 'packagingSubmissionId',
            in: 'path',
            schema: { type: 'string' }
          },
          {
            name: 'X-User-Id',
            in: 'header',
            schema: { type: 'string' },
            example: '22222222-2222-2222-2222-222222222222'
          }
        ]
      }
    },
    '/packaging/submissions': {
      get: {
        operationId: 'FindPackagingSubmission',
        parameters: [
          {
            name: 'organisationId',
            in: 'query',
            schema: { type: 'string' },
            examples: { one: { value: 'x' } }
          },
          {
            name: 'complianceSchemeId',
            in: 'query',
            schema: { type: 'string' }
          }
        ]
      }
    },
    '/packaging/submissions/file-uploads': {
      post: {
        operationId: 'StartPackagingFileUpload',
        requestBody: {
          content: { 'application/json': { schema: { type: 'object' } } }
        }
      }
    }
  }
}

describe('callbackToken', () => {
  it('takes the token from the callback path the API gave', () => {
    assert.equal(
      callbackToken('/packaging/file-uploads/01a2/scan-result/f42b11606a5a'),
      'f42b11606a5a'
    )
  })

  it("says so when the path isn't a callback path", () => {
    assert.throws(() => callbackToken('/somewhere/else'), /callback path/)
  })
})

describe('prepareScanDocument', () => {
  const prepared = prepareScanDocument(DOCUMENT, {
    parameters: {
      packagingSubmissionId: 'sub-1',
      organisationId: 'org-1'
    },
    bodies: { StartPackagingFileUpload: { organisationId: 'org-1' } }
  })
  const parameter = (path, method, name) =>
    prepared.paths[path][method].parameters.find((each) => each.name === name)

  it('gives each named parameter the value as its example, wherever it is', () => {
    assert.equal(
      parameter(
        '/packaging/submissions/{packagingSubmissionId}',
        'get',
        'packagingSubmissionId'
      ).example,
      'sub-1'
    )
    assert.equal(
      parameter('/packaging/submissions', 'get', 'organisationId').example,
      'org-1'
    )
  })

  it("replaces a parameter's named examples, which ZAP would use first", () => {
    assert.equal(
      'examples' in
        parameter('/packaging/submissions', 'get', 'organisationId'),
      false
    )
  })

  it('leaves the examples the document already has for parameters not named', () => {
    assert.equal(
      parameter(
        '/packaging/submissions/{packagingSubmissionId}',
        'get',
        'X-User-Id'
      ).example,
      '22222222-2222-2222-2222-222222222222'
    )
    assert.equal(
      'example' in
        parameter('/packaging/submissions', 'get', 'complianceSchemeId'),
      false
    )
  })

  it("gives an operation's JSON body the example named for its operationId", () => {
    assert.deepEqual(
      prepared.paths['/packaging/submissions/file-uploads'].post.requestBody
        .content['application/json'].example,
      { organisationId: 'org-1' }
    )
  })

  it('leaves out the servers, so ZAP sends every request to the target it is given', () => {
    assert.equal('servers' in prepared, false)
  })

  it("doesn't change the document it was given", () => {
    assert.equal(
      'example' in
        DOCUMENT.paths['/packaging/submissions/{packagingSubmissionId}'].get
          .parameters[0],
      false
    )
    assert.ok(DOCUMENT.servers)
  })
})

describe('scanValues', () => {
  const values = scanValues({
    user: {
      userId: 'user-1',
      organisationId: 'org-1'
    },
    submissionPeriodId: 1,
    packagingYear: 2023,
    submitterOrganisationId: 'submitter-1',
    upload: {
      packagingSubmissionId: 'sub-1',
      fileId: 'file-1',
      token: 'token-1'
    },
    file: { s3Bucket: 'bucket', s3Key: 'key.csv', filename: 'packaging.csv' }
  })

  it("names the submission, file and token the setup made, and a submitter with the year's data", () => {
    assert.deepEqual(values.parameters, {
      packagingSubmissionId: 'sub-1',
      fileId: 'file-1',
      token: 'token-1',
      organisationId: 'org-1',
      complianceSchemeId: '33333333-3333-3333-3333-333333333333',
      submissionPeriodId: 1,
      packagingYear: 2023,
      submitterOrganisationId: 'submitter-1',
      'X-User-Id': 'user-1',
      'X-User-Type': 'Producer',
      'X-Organisation-Id': 'org-1'
    })
  })

  it('gives each published POST a body that reaches its handler', () => {
    assert.deepEqual(values.bodies, {
      StartPackagingFileUpload: {
        organisationId: 'org-1',
        submissionPeriodId: 1
      },
      RecordPackagingFileSent: { fileId: 'file-1' },
      SubmitPackagingSubmission: { fileId: 'file-1', submittedBy: 'ZAP scan' },
      RecordPackagingFileScanResult: {
        form: {
          file: {
            fileStatus: 'complete',
            filename: 'packaging.csv',
            contentType: 'text/csv',
            s3Bucket: 'bucket',
            s3Key: 'key.csv'
          }
        },
        metadata: { uploadReference: 'zap-scan' }
      }
    })
  })
})

describe('bucketConfiguration', () => {
  it('names the region, as S3 needs for a bucket outside us-east-1', () => {
    assert.equal(
      bucketConfiguration('eu-west-2'),
      '<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>eu-west-2</LocationConstraint></CreateBucketConfiguration>'
    )
  })

  it('refuses a value that is not a region', () => {
    assert.throws(
      () => bucketConfiguration('eu-west-2</LocationConstraint>'),
      /not an AWS region/
    )
  })
})

describe('scanFile', () => {
  it("is a file the API accepts: EPR's 15 columns, in order, and a row of data", () => {
    const [header, row] = scanFile.content.split(/\r?\n/)
    assert.deepEqual(header.split(','), [
      'organisation_id',
      'subsidiary_id',
      'organisation_size',
      'submission_period',
      'packaging_activity',
      'packaging_type',
      'packaging_class',
      'packaging_material',
      'packaging_material_subtype',
      'from_country',
      'to_country',
      'packaging_material_weight',
      'packaging_material_units',
      'transitional_packaging_units',
      'ram_rag_rating'
    ])
    assert.ok(row, 'a row of data')
  })
})

describe('waitForFileCheck', () => {
  // A clock that moves only when the wait sleeps, and a reader that gives each step in turn.
  function fakes(steps) {
    let time = 0
    const sleeps = []
    return {
      readNextStep: async () => steps.shift(),
      clock: {
        now: () => time,
        sleep: async (ms) => {
          sleeps.push(ms)
          time += ms
        }
      },
      sleeps
    }
  }

  it('goes on at once when the file has already been checked, as when the API checks it in the callback', async () => {
    const { readNextStep, clock, sleeps } = fakes(['SubmitToRegulator'])
    await waitForFileCheck(readNextStep, clock)
    assert.deepEqual(sleeps, [])
  })

  it('waits while the file is being checked, as when a background worker checks it', async () => {
    const { readNextStep, clock, sleeps } = fakes([
      'AwaitFileCheck',
      'AwaitFileCheck',
      'SubmitToRegulator'
    ])
    await waitForFileCheck(readNextStep, clock)
    assert.equal(sleeps.length, 2)
  })

  it('fails when the checked file cannot be submitted, naming the step', async () => {
    const { readNextStep, clock } = fakes(['AwaitFileCheck', 'FixErrors'])
    await assert.rejects(
      waitForFileCheck(readNextStep, clock),
      /next step is FixErrors, not SubmitToRegulator/
    )
  })

  it('fails when the file is still being checked once the time is up', async () => {
    const { readNextStep, clock } = fakes(Array(1000).fill('AwaitFileCheck'))
    await assert.rejects(
      waitForFileCheck(readNextStep, { ...clock, timeoutMs: 30_000 }),
      /hadn't checked the scan's file after 30 seconds/
    )
  })
})
