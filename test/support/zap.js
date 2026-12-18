// Talks to OWASP ZAP's API. When ZAP_URL is set, the browser's traffic goes through ZAP (playwright.config.js) and
// ZAP's passive scanner checks every request and response for security issues: headers, cookies, information leaks.
// The passive scan only reads the traffic; it doesn't send anything of its own to the service.

// The alerts that fail the run. ZAP has no Critical; High and Medium both fail, the same policy as the other EPR
// journey-test suites (waste-packaging-regulator-tests). Low and Informational go on the report.
const FAILING_RISKS = ['High', 'Medium']

// The engines ZAP's packaged scans run their scripts with, in the order they try them.
const JAVASCRIPT_ENGINES = ['Oracle Nashorn', 'Graal.js']

class Zap {
  constructor(zapUrl) {
    this.zapUrl = zapUrl
  }

  async call(path, params = {}) {
    const url = new URL(path, this.zapUrl)
    for (const [name, value] of Object.entries(params)) {
      url.searchParams.set(name, value)
    }

    let response
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    } catch (error) {
      throw new Error(
        `Can't reach ZAP at ${this.zapUrl}: is it running? (docker compose up -d --wait zap)`,
        { cause: error }
      )
    }
    if (!response.ok) {
      throw new Error(
        `ZAP API ${path} answered ${response.status}: ${await response.text()}`
      )
    }
    return response
  }

  async json(path, params) {
    return (await this.call(path, params)).json()
  }

  async version() {
    const { version } = await this.json('/JSON/core/view/version/')
    return version
  }

  // Clears what ZAP has recorded, so alerts from an earlier run against a long-running ZAP don't fail this one.
  newSession() {
    return this.json('/JSON/core/action/newSession/', { overwrite: 'true' })
  }

  // ZAP's "Absence of Anti-CSRF Tokens" rule looks for the form fields it knows. Naming the frontend's field (the
  // crumb @hapi/crumb adds to each form) keeps the rule on: a form without one still fails.
  async addAntiCsrfToken(name) {
    const { optionTokensNames } = await this.json(
      '/JSON/acsrf/view/optionTokensNames/'
    )
    if (!optionTokensNames.includes(name)) {
      await this.json('/JSON/acsrf/action/addOptionToken/', {
        String: name
      })
    }
  }

  async numberOfMessages(baseUrl) {
    const { numberOfMessages } = await this.json(
      '/JSON/core/view/numberOfMessages/',
      { baseurl: baseUrl }
    )
    return Number(numberOfMessages)
  }

  // The passive scanner works through a queue after the traffic has passed. Reading the alerts before the queue is
  // empty under-counts them, so a run that should fail could pass.
  async waitForPassiveScan({ timeout = 120_000, interval = 1_000 } = {}) {
    const deadline = Date.now() + timeout
    let remaining
    do {
      const { recordsToScan } = await this.json(
        '/JSON/pscan/view/recordsToScan/'
      )
      remaining = Number(recordsToScan)
      if (remaining === 0) {
        return
      }
      await new Promise((resolve) => setTimeout(resolve, interval))
    } while (Date.now() < deadline)

    throw new Error(
      `ZAP's passive scan still had ${remaining} records to scan after ${timeout / 1000}s, so its alerts are incomplete`
    )
  }

  // Every URL ZAP has seen under baseUrl: the pages the journeys reached.
  async urls(baseUrl) {
    const { urls } = await this.json('/JSON/core/view/urls/', {
      baseurl: baseUrl
    })
    return urls
  }

  // ZAP still passes on a request matching one of these, but doesn't record it: it isn't scanned, passively or
  // actively, and ZAP never fetches it again.
  async excludeFromProxy(regexes) {
    for (const regex of regexes) {
      await this.json('/JSON/core/action/excludeFromProxy/', { regex })
    }
  }

  // The active scan (test/support/zap-active.js). A context holds what it may attack: without one, inScopeOnly means
  // nothing to ZAP. Contexts and scan exclusions belong to the session, so newSession clears them.
  async newContext(name, { include, exclude = [] }) {
    const { contextId } = await this.json('/JSON/context/action/newContext/', {
      contextName: name
    })
    await this.json('/JSON/context/action/includeInContext/', {
      contextName: name,
      regex: include
    })
    for (const regex of exclude) {
      await this.json('/JSON/context/action/excludeFromContext/', {
        contextName: name,
        regex
      })
      await this.json('/JSON/ascan/action/excludeFromScan/', { regex })
    }
    return contextId
  }

  // Sends cookieHeader as the Cookie header of every request ZAP sends to urlRegex, the active scan's included. ZAP
  // keeps replacer rules across sessions, so remove it when done.
  replaceCookieHeader({ description, urlRegex, cookieHeader }) {
    return this.replaceRequestHeader({
      description,
      urlRegex,
      header: 'Cookie',
      value: cookieHeader
    })
  }

  // Sends the header with that value on every request ZAP sends to urlRegex, adding it where a request has none. Its
  // own requests and the active scan's alike, so the scan can't attack the header: use it for what must stay fixed,
  // such as the API key. A rule of the same name is replaced.
  async replaceRequestHeader({ description, urlRegex, header, value }) {
    await this.removeReplacerRule(description)
    await this.json('/JSON/replacer/action/addRule/', {
      description,
      enabled: 'true',
      matchType: 'REQ_HEADER',
      matchRegex: 'false',
      matchString: header,
      replacement: value,
      initiators: '',
      url: urlRegex
    })
  }

  // How long ZAP waits for a response before giving up on it, in seconds: 20 unless set. The API's producer material
  // totals can take longer.
  async setConnectionTimeout(seconds) {
    await this.json('/JSON/network/action/setConnectionTimeout/', {
      timeout: String(seconds)
    })
  }

  // Loads and enables HTTP sender scripts from files in ZAP's container, as ZAP's packaged API scan does with its two
  // (raise an alert on a 5xx response, and on an unexpected content type). Named after the file; one already loaded
  // (a rerun against the same ZAP) is only enabled again.
  async loadHttpSenderScripts(fileNames) {
    const { listEngines } = await this.json('/JSON/script/view/listEngines/')
    const engine = JAVASCRIPT_ENGINES.find((wanted) =>
      listEngines.some((each) => each.endsWith(` : ${wanted}`))
    )
    if (!engine) {
      throw new Error(
        `ZAP has no JavaScript engine for its scripts (${JAVASCRIPT_ENGINES.join(' or ')}); it has: ${listEngines.join(', ')}`
      )
    }
    const { listScripts = [] } = await this.json(
      '/JSON/script/view/listScripts/'
    )
    for (const fileName of fileNames) {
      const scriptName = fileName.split('/').pop()
      if (!listScripts.some(({ name }) => name === scriptName)) {
        await this.json('/JSON/script/action/load/', {
          scriptName,
          scriptType: 'httpsender',
          scriptEngine: engine,
          fileName
        })
      }
      await this.json('/JSON/script/action/enable/', { scriptName })
    }
  }

  // ZAP reads the OpenAPI document from file, a path in its own container, and sends a request to each operation at
  // target, filling in each parameter from its example or default. Gives ZAP's warnings about the import (an operation
  // it couldn't build a request for, for one), which are empty when all went well.
  async importOpenApiFile({ file, target }) {
    const { importFile } = await this.json('/JSON/openapi/action/importFile/', {
      file,
      target
    })
    return importFile
  }

  async removeReplacerRule(description) {
    const { rules } = await this.json('/JSON/replacer/view/rules/')
    if (rules.some((rule) => rule.description === description)) {
      await this.json('/JSON/replacer/action/removeRule/', { description })
    }
  }

  async disableScanners(ids) {
    await this.json('/JSON/ascan/action/disableScanners/', {
      ids: ids.join(',')
    })
  }

  // threadsPerHost: how many requests the scan sends at once (activeScanThreads in profile.js). ZAP keeps the option
  // across sessions, so it's set on every scan.
  // scanPolicyName: the scan rules to run, such as API-Minimal (the API scan); ZAP's default policy when not given.
  async startActiveScan({ url, contextId, threadsPerHost, scanPolicyName }) {
    if (threadsPerHost !== undefined) {
      await this.json('/JSON/ascan/action/setOptionThreadPerHost/', {
        Integer: String(threadsPerHost)
      })
    }
    const { scan } = await this.json('/JSON/ascan/action/scan/', {
      url,
      recurse: 'true',
      inScopeOnly: 'false',
      ...(contextId !== undefined && { contextId }),
      ...(scanPolicyName !== undefined && { scanPolicyName })
    })
    return scan
  }

  async activeScanProgress(scanId) {
    const { status } = await this.json('/JSON/ascan/view/status/', { scanId })
    return Number(status)
  }

  stopActiveScan(scanId) {
    return this.json('/JSON/ascan/action/stop/', { scanId })
  }

  // Waits for the active scan to reach 100%, or stops it at the deadline. A scan stopped early hasn't attacked every
  // page, so the caller fails the run on completed: false.
  async waitForActiveScan(
    scanId,
    { timeout, interval = 5_000, onProgress = () => {} }
  ) {
    const deadline = Date.now() + timeout
    let progress = await this.activeScanProgress(scanId)
    while (progress < 100 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, interval))
      progress = await this.activeScanProgress(scanId)
      onProgress(progress)
    }
    if (progress < 100) {
      await this.stopActiveScan(scanId)
      return { completed: false, progress }
    }
    return { completed: true, progress }
  }

  // Each request the active scan sent, with the response's status and Location (test/support/zap-active.js). Read
  // a batch at a time: a scan sends thousands, each with its response body.
  async activeScanMessages(scanId, { batch = 100 } = {}) {
    const { messagesIds } = await this.json('/JSON/ascan/view/messagesIds/', {
      scanId
    })
    const messages = []
    for (let start = 0; start < messagesIds.length; start += batch) {
      const ids = messagesIds.slice(start, start + batch).join(',')
      const { messagesById } = await this.json(
        '/JSON/core/view/messagesById/',
        { ids }
      )
      messages.push(
        ...messagesById.map(
          ({ requestHeader, requestBody, responseHeader }) => ({
            requestHeader,
            // Only a POST's body says anything the checks use (its anti-CSRF token); the rest would only take memory.
            ...(requestHeader.startsWith('POST ') && { requestBody }),
            responseHeader
          })
        )
      )
    }
    return messages
  }

  // Every request ZAP sent or saw under baseUrl, its own and the active scan's, as their request and response headers
  // (the coverage check needs only the request line and the status). A page at a time: ZAP's start counts from 1.
  async messages(baseUrl, { batch = 500 } = {}) {
    const all = []
    for (let start = 1; ; start += batch) {
      const { messages } = await this.json('/JSON/core/view/messages/', {
        baseurl: baseUrl,
        start: String(start),
        count: String(batch)
      })
      all.push(
        ...messages.map(({ requestHeader, responseHeader }) => ({
          requestHeader,
          responseHeader
        }))
      )
      if (messages.length < batch) {
        return all
      }
    }
  }

  async alerts(baseUrl) {
    const { alerts } = await this.json('/JSON/alert/view/alerts/', {
      baseurl: baseUrl
    })
    return alerts
  }

  async htmlReport() {
    return (await this.call('/OTHER/core/other/htmlreport/')).text()
  }
}

// Groups ZAP's alerts (one per URL) by scan rule and sorts them into those that fail the run, those accepted in
// zap-accepted-alerts.js, and the rest (Low, Informational, or marked as false positives in ZAP).
function assessAlerts(alerts, acceptedAlerts = []) {
  const byRule = new Map()
  for (const alert of alerts) {
    if (alert.confidence === 'False Positive') {
      continue
    }
    const key = `${alert.pluginId}|${alert.risk}`
    if (!byRule.has(key)) {
      byRule.set(key, {
        pluginId: alert.pluginId,
        name: alert.name,
        risk: alert.risk,
        urls: new Set()
      })
    }
    byRule.get(key).urls.add(alert.url)
  }

  const failing = []
  const accepted = []
  const other = []
  for (const rule of byRule.values()) {
    const finding = { ...rule, urls: [...rule.urls].sort() }
    const acceptance = acceptedAlerts.find((entry) =>
      acceptanceCovers(entry, finding)
    )
    if (!FAILING_RISKS.includes(finding.risk)) {
      other.push(finding)
    } else if (acceptance) {
      accepted.push({ ...finding, acceptance })
    } else {
      failing.push(finding)
    }
  }

  return { failing, accepted, other }
}

// An acceptance covers a finding when it names the rule and, if it limits itself to some URLs, every URL the rule
// fired on matches. A new page with the same problem then fails the run until someone looks at it.
function acceptanceCovers(entry, finding) {
  if (String(entry.pluginId) !== String(finding.pluginId)) {
    return false
  }
  return !entry.urls || finding.urls.every((url) => entry.urls.test(url))
}

function describeFinding(finding) {
  return `[${finding.risk}] ${finding.name} (ZAP rule ${finding.pluginId}) on ${finding.urls.join(', ')}`
}

export { Zap, assessAlerts, describeFinding, FAILING_RISKS }
