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
