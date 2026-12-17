// The checks on ZAP's scan of waste-submit-reg-packaging-api (the api-security profile, test/security/zap-api-*.js).
// ZAP sends a request to each operation in the API's v1 OpenAPI document, passively scans the answers, and in the full
// scan attacks each one. A scan that never got past authentication, or never reached an operation, would raise no
// alerts and pass, so these say what it reached:
// - each operation must get at least one response other than 401: a 401 is the API refusing the scan's credentials,
//   so the scan learned nothing about the operation
// - the run must get at least one 2xx: none at all means the scan didn't authenticate, or the stack wasn't working

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options']

const UNAUTHORISED = 401

// Each operation in an OpenAPI document: its operationId, method and path template. A path's own keys that aren't
// methods (parameters, summary) aren't operations.
function operationsOf(document) {
  return Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
    METHODS.filter((method) => item[method]).map((method) => ({
      operationId:
        item[method].operationId ?? `${method.toUpperCase()} ${path}`,
      method: method.toUpperCase(),
      path
    }))
  )
}

const segmentsOf = (path) => path.split('/').filter(Boolean)
const isParameter = (segment) => /^\{[^}]+\}$/.test(segment)

function fits(template, segments) {
  const templateSegments = segmentsOf(template)
  return (
    templateSegments.length === segments.length &&
    templateSegments.every(
      (segment, index) => isParameter(segment) || segment === segments[index]
    )
  )
}

const fixedSegments = (template) =>
  segmentsOf(template).filter((segment) => !isParameter(segment)).length

// The operation a request was for: same method, on the API's origin, and the path fits the operation's template, where
// a {parameter} is any one segment. Where two templates fit (/a/new and /a/{id}), the one with more fixed segments, as
// ASP.NET Core routes it. Undefined for anything else: the OpenAPI document itself, health, and the paths the active
// scan makes up (path traversal) that fit no template.
function operationFor(operations, { method, url }, origin) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (parsed.origin !== new URL(origin).origin) {
    return undefined
  }

  const segments = segmentsOf(parsed.pathname)
  return operations
    .filter((operation) => operation.method === method)
    .filter((operation) => fits(operation.path, segments))
    .sort((a, b) => fixedSegments(b.path) - fixedSegments(a.path))[0]
}

const isSuccess = (status) => status >= 200 && status < 300

// What the scan reached, from every request ZAP sent to the API (its history, passive and active): per operation, the
// requests and their responses by status, and whether any was other than 401. Requests with no response (ZAP gave up
// on them) count for nothing.
function assessApiCoverage({ origin, operations, requests }) {
  const byOperation = new Map(
    operations.map((operation) => [
      operation,
      { ...operation, requests: 0, statuses: {}, answered: false }
    ])
  )
  let successfulResponses = 0

  for (const request of requests) {
    if (!request.status) {
      continue
    }
    const operation = operationFor(operations, request, origin)
    if (!operation) {
      continue
    }
    const entry = byOperation.get(operation)
    entry.requests += 1
    entry.statuses[request.status] = (entry.statuses[request.status] ?? 0) + 1
    entry.answered ||= request.status !== UNAUTHORISED
    if (isSuccess(request.status)) {
      successfulResponses += 1
    }
  }

  const covered = [...byOperation.values()]
  return {
    operations: covered,
    successfulResponses,
    notCovered: covered
      .filter(({ answered }) => !answered)
      .map(({ operationId }) => operationId)
  }
}

const describeStatuses = (statuses) =>
  Object.entries(statuses)
    .map(([status, count]) => `${status} ×${count}`)
    .join(', ')

// What's wrong with the scan's coverage, as messages for the failure; empty when every operation was answered and at
// least one response was 2xx.
function describeApiCoverageProblems({ operations, successfulResponses }) {
  const problems = []
  if (operations.length === 0) {
    problems.push(
      'The OpenAPI document listed no operations, so nothing was scanned'
    )
  }
  for (const {
    operationId,
    method,
    path,
    requests,
    statuses,
    answered
  } of operations) {
    if (answered) {
      continue
    }
    const name = `${method} ${path} (${operationId})`
    problems.push(
      requests === 0
        ? `${name} got no request`
        : `${name} got no response other than 401 (requests: ${requests}; statuses: ${describeStatuses(statuses)})`
    )
  }
  if (successfulResponses === 0) {
    problems.push(
      'No request got a 2xx response from the API: the scan may not have authenticated, so it proves nothing'
    )
  }
  return problems
}

export {
  assessApiCoverage,
  describeApiCoverageProblems,
  operationFor,
  operationsOf
}
