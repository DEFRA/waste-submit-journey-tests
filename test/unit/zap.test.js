import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { Zap, assessAlerts, describeFinding } from '../support/zap.js'

const alert = (overrides) => ({
  pluginId: '10038',
  name: 'Content Security Policy (CSP) Header Not Set',
  risk: 'Medium',
  confidence: 'High',
  url: 'http://frontend/one',
  ...overrides
})

describe('assessAlerts', () => {
  it('fails on High and Medium alerts, one finding per rule with each URL once', () => {
    const { failing, other } = assessAlerts([
      alert({ url: 'http://frontend/two' }),
      alert({ url: 'http://frontend/one' }),
      alert({ url: 'http://frontend/one' }),
      alert({ pluginId: '40012', name: 'XSS', risk: 'High' })
    ])

    assert.deepEqual(
      failing.map(({ pluginId, urls }) => ({ pluginId, urls })),
      [
        {
          pluginId: '10038',
          urls: ['http://frontend/one', 'http://frontend/two']
        },
        { pluginId: '40012', urls: ['http://frontend/one'] }
      ]
    )
    assert.deepEqual(other, [])
  })

  it("doesn't fail on Low or Informational alerts", () => {
    const { failing, other } = assessAlerts([
      alert({ risk: 'Low' }),
      alert({ pluginId: '10112', risk: 'Informational' })
    ])

    assert.deepEqual(failing, [])
    assert.equal(other.length, 2)
  })

  it('leaves out alerts marked as false positives in ZAP', () => {
    const { failing, accepted, other } = assessAlerts([
      alert({ confidence: 'False Positive' })
    ])

    assert.deepEqual([failing, accepted, other], [[], [], []])
  })

  it('accepts a rule listed with no URLs everywhere it fires', () => {
    const acceptance = { pluginId: 10038, reason: 'r', ticket: 'SUB-1' }
    const { failing, accepted } = assessAlerts(
      [alert({}), alert({ url: 'http://frontend/two' })],
      [acceptance]
    )

    assert.deepEqual(failing, [])
    assert.equal(accepted[0].acceptance, acceptance)
  })

  it('accepts a rule listed with URLs only when every URL it fires on matches', () => {
    const acceptedAlerts = [
      { pluginId: '10038', urls: /\/one$/, reason: 'r', ticket: 'SUB-1' }
    ]

    assert.equal(assessAlerts([alert({})], acceptedAlerts).accepted.length, 1)
    assert.equal(
      assessAlerts(
        [alert({}), alert({ url: 'http://frontend/two' })],
        acceptedAlerts
      ).failing.length,
      1
    )
  })

  it("doesn't let an acceptance for one rule cover another", () => {
    const { failing } = assessAlerts(
      [alert({})],
      [{ pluginId: '10202', reason: 'r', ticket: 'SUB-1' }]
    )

    assert.equal(failing.length, 1)
  })
})

describe('describeFinding', () => {
  it('names the risk, the rule and the URLs', () => {
    const [finding] = assessAlerts([alert({})]).failing

    assert.equal(
      describeFinding(finding),
      '[Medium] Content Security Policy (CSP) Header Not Set (ZAP rule 10038) on http://frontend/one'
    )
  })
})

// A ZAP whose active scan reports each progress value in turn, and records the API calls made to it.
function fakeZap(progressValues) {
  const zap = new Zap('http://zap')
  const calls = []
  let next = 0
  zap.json = async (path, params) => {
    calls.push({ path, params })
    if (path === '/JSON/ascan/view/status/') {
      const status = progressValues[Math.min(next, progressValues.length - 1)]
      next += 1
      return { status: String(status) }
    }
    return { Result: 'OK' }
  }
  return { zap, calls }
}

describe('Zap.waitForActiveScan', () => {
  it('waits until the scan reaches 100%', async () => {
    const { zap, calls } = fakeZap([10, 60, 100])

    const result = await zap.waitForActiveScan('1', {
      timeout: 1_000,
      interval: 1
    })

    assert.deepEqual(result, { completed: true, progress: 100 })
    assert.equal(
      calls.some(({ path }) => path === '/JSON/ascan/action/stop/'),
      false
    )
  })

  it('stops a scan still running at the deadline and says it did not finish', async () => {
    const { zap, calls } = fakeZap([40])

    const result = await zap.waitForActiveScan('7', {
      timeout: 20,
      interval: 5
    })

    assert.deepEqual(result, { completed: false, progress: 40 })
    assert.deepEqual(
      calls.filter(({ path }) => path === '/JSON/ascan/action/stop/'),
      [{ path: '/JSON/ascan/action/stop/', params: { scanId: '7' } }]
    )
  })
})

describe('Zap.activeScanMessages', () => {
  it("reads every message the scan sent, a batch at a time, keeping the headers and a POST's body", async () => {
    const zap = new Zap('http://zap')
    const asked = []
    zap.json = async (path, params) => {
      if (path === '/JSON/ascan/view/messagesIds/') {
        return { messagesIds: ['1', '2', '3'] }
      }
      asked.push(params.ids)
      // As ZAP 2.17 answers core/view/messagesById.
      return {
        messagesById: params.ids.split(',').map((id) => ({
          id,
          requestHeader: `${id === '2' ? 'POST' : 'GET'} https://localhost:3000/${id} HTTP/1.1`,
          requestBody: id === '2' ? 'crumb=abc' : '',
          responseHeader: 'HTTP/1.1 200 OK',
          responseBody: '<html>…</html>'
        }))
      }
    }

    const messages = await zap.activeScanMessages('0', { batch: 2 })

    assert.deepEqual(asked, ['1,2', '3'])
    assert.deepEqual(messages[1], {
      requestHeader: 'POST https://localhost:3000/2 HTTP/1.1',
      requestBody: 'crumb=abc',
      responseHeader: 'HTTP/1.1 200 OK'
    })
    assert.deepEqual(messages[2], {
      requestHeader: 'GET https://localhost:3000/3 HTTP/1.1',
      responseHeader: 'HTTP/1.1 200 OK'
    })
  })
})

describe('Zap.startActiveScan', () => {
  it('sets how many requests the scan sends at once before starting it', async () => {
    const { zap, calls } = fakeZap([0])

    await zap.startActiveScan({
      url: 'https://frontend',
      contextId: '1',
      threadsPerHost: 8
    })

    assert.deepEqual(
      calls.map(({ path }) => path),
      ['/JSON/ascan/action/setOptionThreadPerHost/', '/JSON/ascan/action/scan/']
    )
    assert.deepEqual(calls[0].params, { Integer: '8' })
  })

  it("leaves ZAP's thread count alone when none is given", async () => {
    const { zap, calls } = fakeZap([0])

    await zap.startActiveScan({ url: 'https://frontend', contextId: '1' })

    assert.deepEqual(
      calls.map(({ path }) => path),
      ['/JSON/ascan/action/scan/']
    )
  })
})

// A ZAP that answers each API path from answers (a value, or a function of the params), and records the calls made.
function scriptedZap(answers = {}) {
  const zap = new Zap('http://zap')
  const calls = []
  zap.json = async (path, params) => {
    calls.push({ path, params })
    const answer = answers[path]
    if (typeof answer === 'function') {
      return answer(params)
    }
    return answer ?? { Result: 'OK' }
  }
  return { zap, calls }
}

describe('Zap.startActiveScan with a scan policy', () => {
  it('scans with the policy named', async () => {
    const { zap, calls } = scriptedZap({
      '/JSON/ascan/action/scan/': { scan: '3' }
    })

    const scanId = await zap.startActiveScan({
      url: 'http://api:8085',
      scanPolicyName: 'API-Minimal'
    })

    assert.equal(scanId, '3')
    assert.equal(calls[0].params.scanPolicyName, 'API-Minimal')
    assert.equal(calls[0].params.url, 'http://api:8085')
  })

  it("leaves the policy to ZAP when none is named, as the frontend's scan does", async () => {
    const { zap, calls } = scriptedZap({
      '/JSON/ascan/action/scan/': { scan: '1' }
    })

    await zap.startActiveScan({ url: 'https://frontend', contextId: '1' })

    assert.equal('scanPolicyName' in calls[0].params, false)
    assert.equal(calls[0].params.contextId, '1')
  })
})

describe('Zap.replaceRequestHeader', () => {
  it('sends the header with that value on every request to the URLs, replacing an earlier rule of the same name', async () => {
    const { zap, calls } = scriptedZap({
      '/JSON/replacer/view/rules/': { rules: [{ description: 'API key' }] }
    })

    await zap.replaceRequestHeader({
      description: 'API key',
      urlRegex: '^http://api:8085(?:/.*)?$',
      header: 'Authorization',
      value: 'Basic abc'
    })

    assert.deepEqual(
      calls.map(({ path }) => path),
      [
        '/JSON/replacer/view/rules/',
        '/JSON/replacer/action/removeRule/',
        '/JSON/replacer/action/addRule/'
      ]
    )
    assert.deepEqual(calls[2].params, {
      description: 'API key',
      enabled: 'true',
      matchType: 'REQ_HEADER',
      matchRegex: 'false',
      matchString: 'Authorization',
      replacement: 'Basic abc',
      initiators: '',
      url: '^http://api:8085(?:/.*)?$'
    })
  })

  it('still sets the Cookie header for the frontend scan', async () => {
    const { zap, calls } = scriptedZap({
      '/JSON/replacer/view/rules/': { rules: [] }
    })

    await zap.replaceCookieHeader({
      description: 'session',
      urlRegex: '.*',
      cookieHeader: 'session=1'
    })

    const added = calls.find(
      ({ path }) => path === '/JSON/replacer/action/addRule/'
    )
    assert.equal(added.params.matchString, 'Cookie')
    assert.equal(added.params.replacement, 'session=1')
  })
})

describe('Zap.setConnectionTimeout', () => {
  it("sets how long ZAP waits for a response, in seconds (ZAP's default is 20)", async () => {
    const { zap, calls } = scriptedZap()

    await zap.setConnectionTimeout(120)

    assert.deepEqual(calls, [
      {
        path: '/JSON/network/action/setConnectionTimeout/',
        params: { timeout: '120' }
      }
    ])
  })
})

describe('Zap.loadHttpSenderScripts', () => {
  it('loads and enables each script with a JavaScript engine ZAP has', async () => {
    const { zap, calls } = scriptedZap({
      // As ZAP 2.17 answers.
      '/JSON/script/view/listEngines/': {
        listEngines: ['ECMAScript : Graal.js', 'Zest : Mozilla Zest']
      }
    })

    await zap.loadHttpSenderScripts(['/scripts/One.js'])

    assert.deepEqual(
      calls.filter(({ path }) => path.includes('/action/')),
      [
        {
          path: '/JSON/script/action/load/',
          params: {
            scriptName: 'One.js',
            scriptType: 'httpsender',
            scriptEngine: 'Graal.js',
            fileName: '/scripts/One.js'
          }
        },
        {
          path: '/JSON/script/action/enable/',
          params: { scriptName: 'One.js' }
        }
      ]
    )
  })

  it('says so when ZAP has no JavaScript engine', async () => {
    const { zap } = scriptedZap({
      '/JSON/script/view/listEngines/': { listEngines: ['Zest : Mozilla Zest'] }
    })

    await assert.rejects(
      zap.loadHttpSenderScripts(['/scripts/One.js']),
      /JavaScript engine/
    )
  })

  it('skips a script already loaded, so a rerun against the same ZAP works', async () => {
    const { zap, calls } = scriptedZap({
      '/JSON/script/view/listEngines/': {
        listEngines: ['ECMAScript : Graal.js']
      },
      '/JSON/script/view/listScripts/': { listScripts: [{ name: 'One.js' }] }
    })

    await zap.loadHttpSenderScripts(['/scripts/One.js'])

    assert.deepEqual(
      calls.map(({ path }) => path).filter((path) => path.includes('/action/')),
      ['/JSON/script/action/enable/']
    )
  })
})

describe('Zap.importOpenApiFile', () => {
  it('imports the document from a file ZAP can read, sending its requests to the target, and gives its warnings', async () => {
    const { zap, calls } = scriptedZap({
      '/JSON/openapi/action/importFile/': { importFile: ['No example for x'] }
    })

    const warnings = await zap.importOpenApiFile({
      file: '/zap/wrk/openapi.json',
      target: 'http://api:8085'
    })

    assert.deepEqual(warnings, ['No example for x'])
    assert.deepEqual(calls[0].params, {
      file: '/zap/wrk/openapi.json',
      target: 'http://api:8085'
    })
  })
})

describe('Zap.messages', () => {
  it('reads every message under the URL a page at a time, keeping only the headers', async () => {
    const all = [1, 2, 3, 4, 5].map((id) => ({
      id: String(id),
      requestHeader: `GET http://api:8085/${id} HTTP/1.1`,
      requestBody: 'x',
      responseHeader: 'HTTP/1.1 200 OK',
      responseBody: '{}'
    }))
    const { zap, calls } = scriptedZap({
      // ZAP's start is 1-based.
      '/JSON/core/view/messages/': ({ start, count }) => ({
        messages: all.slice(
          Number(start) - 1,
          Number(start) - 1 + Number(count)
        )
      })
    })

    const messages = await zap.messages('http://api:8085', { batch: 2 })

    assert.deepEqual(
      calls.map(({ params }) => params),
      [
        { baseurl: 'http://api:8085', start: '1', count: '2' },
        { baseurl: 'http://api:8085', start: '3', count: '2' },
        { baseurl: 'http://api:8085', start: '5', count: '2' }
      ]
    )
    assert.equal(messages.length, 5)
    assert.deepEqual(messages[4], {
      requestHeader: 'GET http://api:8085/5 HTTP/1.1',
      responseHeader: 'HTTP/1.1 200 OK'
    })
  })
})
