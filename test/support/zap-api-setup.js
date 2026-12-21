import { PACKAGING_DATA_CSV } from './packaging-data-file.js'

// Before ZAP scans waste-submit-reg-packaging-api (the api-security profile), the data its operations need, so ZAP's
// requests reach the code behind each one rather than a 404: a packaging submission with a file uploaded and checked,
// the file itself in the stack's S3 emulator, and a submitter with producer material totals for the year. Made through
// the API, as the frontend and the CDP uploader would, so nothing depends on how the API stores it.
//
// ZAP's OpenAPI import fills in each parameter and body from the document's examples, so the scan reads a copy of the
// API's document with these values as the examples (prepareScanDocument). The values are synthetic: the user and
// organisation are the document's own examples, and the stack is thrown away after the scan.

// A producer user and their organisation: the examples the API's document gives its X-User-* headers.
const USER = {
  userId: '22222222-2222-2222-2222-222222222222',
  organisationId: '11111111-1111-1111-1111-111111111111'
}

// For FindPackagingSubmission's optional complianceSchemeId, which ZAP would otherwise fill with its own name and get
// a 400 that never reaches the handler. Well-formed, and no scheme's: the API looks for it and finds nothing.
const COMPLIANCE_SCHEME_ID = '33333333-3333-3333-3333-333333333333'

// The year whose totals the scan asks for: waste-submit-stubs' small fixture set (its README, CommonDataApi). The
// generated years are about 11 MB each, which the active scan would ask for thousands of times.
const PACKAGING_YEAR = 2023

// The uploaded file, as the CDP uploader would have stored it: a bucket and key in the S3 emulator, which the API reads
// to check the file and give the producer it back. A file the API accepts, so the submit reaches its success path.
const scanFile = {
  s3Bucket: 'zap-scan-packaging-files',
  filename: 'packaging.csv',
  content: PACKAGING_DATA_CSV
}

const CALLBACK_PATH = /\/scan-result\/([^/?#]+)$/

// The callback path StartPackagingFileUpload gives ends in the token that is the callback's only protection.
function callbackToken(callbackPath) {
  const token = CALLBACK_PATH.exec(callbackPath)?.[1]
  if (!token) {
    throw new Error(`Not a callback path: ${callbackPath}`)
  }
  return token
}

// The examples the scan's copy of the document gets: each parameter by name, wherever it appears, and each published
// POST's body by operationId.
function scanValues({
  user,
  submissionPeriodId,
  packagingYear,
  submitterOrganisationId,
  upload,
  file
}) {
  return {
    parameters: {
      packagingSubmissionId: upload.packagingSubmissionId,
      fileId: upload.fileId,
      token: upload.token,
      organisationId: user.organisationId,
      complianceSchemeId: COMPLIANCE_SCHEME_ID,
      submissionPeriodId,
      packagingYear,
      submitterOrganisationId,
      'X-User-Id': user.userId,
      'X-User-Type': 'Producer',
      'X-Organisation-Id': user.organisationId
    },
    bodies: {
      StartPackagingFileUpload: {
        organisationId: user.organisationId,
        submissionPeriodId
      },
      RecordPackagingFileSent: { fileId: upload.fileId },
      SubmitPackagingSubmission: {
        fileId: upload.fileId,
        submittedBy: 'ZAP scan'
      },
      RecordPackagingFileScanResult: uploaderReport(file)
    }
  }
}

// What the CDP uploader reports for a clean file it stored.
function uploaderReport({ filename, s3Bucket, s3Key }) {
  return {
    form: {
      file: {
        fileStatus: 'complete',
        filename,
        contentType: 'text/csv',
        s3Bucket,
        s3Key
      }
    },
    metadata: { uploadReference: 'zap-scan' }
  }
}

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options']

// A copy of the document with the values as examples. A parameter's named examples go, as ZAP would use them before
// its example. The servers go too: ZAP sends every request to the target it's given, and a server URL would only
// mislead a reader of the copy.
function prepareScanDocument(document, { parameters = {}, bodies = {} }) {
  const copy = structuredClone(document)
  delete copy.servers

  for (const item of Object.values(copy.paths ?? {})) {
    const operations = METHODS.map((method) => item[method]).filter(Boolean)
    for (const parameter of [
      ...(item.parameters ?? []),
      ...operations.flatMap((operation) => operation.parameters ?? [])
    ]) {
      if (Object.hasOwn(parameters, parameter.name)) {
        parameter.example = parameters[parameter.name]
        delete parameter.examples
      }
    }
    for (const operation of operations) {
      const json = operation.requestBody?.content?.['application/json']
      if (json && Object.hasOwn(bodies, operation.operationId)) {
        json.example = bodies[operation.operationId]
        delete json.examples
      }
    }
  }
  return copy
}

async function call(
  step,
  url,
  { method = 'GET', headers = {}, body, alsoOk = [] } = {}
) {
  const response = await fetch(url, {
    method,
    headers: {
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...headers
    },
    body:
      body === undefined || typeof body === 'string'
        ? body
        : JSON.stringify(body),
    signal: AbortSignal.timeout(60_000)
  })
  if (!response.ok && !alsoOk.includes(response.status)) {
    throw new Error(
      `ZAP scan setup, ${step}: ${method} ${url} answered ${response.status}: ${await response.text()}`
    )
  }
  return response
}

// The body of S3's CreateBucket. Outside us-east-1, S3 (and the emulator, as AWS does) refuses a bucket that doesn't
// name its region.
function bucketConfiguration(region) {
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(region)) {
    throw new Error(`${region} is not an AWS region`)
  }
  return `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${region}</LocationConstraint></CreateBucketConfiguration>`
}

// Waits until the API has checked the scan's file, and fails unless the submission can then be submitted, so the scan's
// submit reaches its success path rather than a 409 the coverage check would let through. readNextStep reads the
// submission's nextStep. The API may check the file in the uploader's callback or later, in a background worker: until
// it has, the next step is AwaitFileCheck. The worker gives a file up after a few seconds, so 30 is plenty.
async function waitForFileCheck(
  readNextStep,
  {
    timeoutMs = 30_000,
    intervalMs = 500,
    now = Date.now,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  } = {}
) {
  const deadline = now() + timeoutMs
  let nextStep = await readNextStep()
  while (nextStep === 'AwaitFileCheck' && now() < deadline) {
    await sleep(intervalMs)
    nextStep = await readNextStep()
  }
  if (nextStep === 'AwaitFileCheck') {
    throw new Error(
      `ZAP scan setup: the API hadn't checked the scan's file after ${timeoutMs / 1000} seconds (next step still AwaitFileCheck)`
    )
  }
  if (nextStep !== 'SubmitToRegulator') {
    throw new Error(
      `ZAP scan setup: the API checked the scan's file and the next step is ${nextStep}, not SubmitToRegulator, so the scan couldn't reach the submit's success path`
    )
  }
}

// Makes the data and gives the values for prepareScanDocument. apiUrl and s3Url are as the runner reaches them (the
// ports compose.yml publishes), not as ZAP does on the compose network. s3Region is the emulator's (FLOCI_DEFAULT_REGION
// in the API's compose.yml).
async function setUpScanData({ apiUrl, s3Url, s3Region, authorization }) {
  const api = (path) => new URL(path.replace(/^\//, ''), apiUrl)
  const producer = {
    Authorization: authorization,
    'X-User-Id': USER.userId,
    'X-User-Type': 'Producer',
    'X-Organisation-Id': USER.organisationId
  }

  const { items: totals } = await (
    await call(
      'a submitter with producer material totals',
      api(`/packaging/${PACKAGING_YEAR}/producer-material-totals-by-submitter`),
      { headers: { Authorization: authorization } }
    )
  ).json()
  const submitterOrganisationId = totals[0]?.submitterOrganisationId
  if (!submitterOrganisationId) {
    throw new Error(
      `ZAP scan setup: waste-submit-stubs has no producer material totals for ${PACKAGING_YEAR}, so the scan can't reach those endpoints' data`
    )
  }

  const { items: periods } = await (
    await call('a submission period', api('/submission-periods/packaging'), {
      headers: { Authorization: authorization }
    })
  ).json()
  if (periods.length === 0) {
    throw new Error(
      'ZAP scan setup: the API has no packaging submission periods'
    )
  }

  // The first period that takes an upload. ZAP's import submits the setup's submission, after which that period takes
  // no more (409), so a second run against the same stack moves on to the next period.
  let started
  let submissionPeriodId
  for (const period of periods) {
    const response = await call(
      'start a file upload',
      api('/packaging/submissions/file-uploads'),
      {
        method: 'POST',
        headers: producer,
        body: {
          organisationId: USER.organisationId,
          submissionPeriodId: period.id
        },
        alsoOk: [409]
      }
    )
    if (response.status !== 409) {
      started = await response.json()
      submissionPeriodId = period.id
      break
    }
  }
  if (!started) {
    throw new Error(
      `ZAP scan setup: every submission period refused a new upload (409), so the stack has been scanned ${periods.length} times: start it again (docker compose down -v)`
    )
  }
  const upload = {
    packagingSubmissionId: started.packagingSubmissionId,
    fileId: started.fileId,
    token: callbackToken(started.callbackPath)
  }

  const file = { ...scanFile, s3Key: `zap-scan/${upload.fileId}.csv` }
  const bucket = new URL(`${file.s3Bucket}`, `${s3Url.replace(/\/+$/, '')}/`)
  // 409: the bucket is there from an earlier run against the same stack.
  await call('create the S3 bucket', bucket, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/xml' },
    body: bucketConfiguration(s3Region),
    alsoOk: [409]
  })
  await call(
    'put the file in S3',
    new URL(`${file.s3Bucket}/${file.s3Key}`, bucket),
    {
      method: 'PUT',
      headers: { 'Content-Type': 'text/csv' },
      body: file.content
    }
  )

  await call(
    'say the file was sent',
    api(`/packaging/submissions/${upload.packagingSubmissionId}/file-sent`),
    { method: 'POST', headers: producer, body: { fileId: upload.fileId } }
  )
  await call(
    'report the file stored, as the uploader',
    api(started.callbackPath),
    {
      method: 'POST',
      body: uploaderReport(file)
    }
  )
  await waitForFileCheck(async () => {
    const submission = await (
      await call(
        'read the submission',
        api(`/packaging/submissions/${upload.packagingSubmissionId}`),
        { headers: producer }
      )
    ).json()
    return submission.nextStep
  })

  return scanValues({
    user: USER,
    submissionPeriodId,
    packagingYear: PACKAGING_YEAR,
    submitterOrganisationId,
    upload,
    file
  })
}

export {
  bucketConfiguration,
  callbackToken,
  prepareScanDocument,
  scanFile,
  scanValues,
  setUpScanData,
  waitForFileCheck
}
