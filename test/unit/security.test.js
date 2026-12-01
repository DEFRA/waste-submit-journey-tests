import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  crumbFrom,
  isOffSite,
  knownGap,
  setCookies,
  withScenario
} from '../support/security.js'
import { knownGaps } from '../support/security-known-gaps.js'

const BASE_URL = 'https://frontend.example'

describe('isOffSite', () => {
  it('keeps paths on the site', () => {
    assert.equal(isOffSite('/', BASE_URL), false)
    assert.equal(isOffSite('/cookies?updated=true', BASE_URL), false)
    assert.equal(isOffSite('/%5Cevil.example/', BASE_URL), false)
    assert.equal(isOffSite(`${BASE_URL}/about`, BASE_URL), false)
  })

  it('reads the addresses a browser treats as another site as off-site', () => {
    assert.equal(isOffSite('https://evil.example/', BASE_URL), true)
    assert.equal(isOffSite('//evil.example/', BASE_URL), true)
    assert.equal(isOffSite('/\\evil.example/', BASE_URL), true)
    assert.equal(isOffSite('/\t/evil.example/', BASE_URL), true)
    assert.equal(isOffSite('http://frontend.example/', BASE_URL), true)
  })
})

describe('setCookies', () => {
  it('parses each Set-Cookie header by name, with its attributes and flags', () => {
    const cookies = setCookies([
      { name: 'content-type', value: 'text/html' },
      {
        name: 'set-cookie',
        value: 'crumb=abc=; HttpOnly; SameSite=Strict; Path=/'
      },
      {
        name: 'Set-Cookie',
        value:
          'session=Fe26.2**x; Max-Age=14400; HttpOnly; Secure; SameSite=Lax'
      }
    ])

    assert.deepEqual(cookies, {
      crumb: { value: 'abc=', httponly: true, samesite: 'Strict', path: '/' },
      session: {
        value: 'Fe26.2**x',
        'max-age': '14400',
        httponly: true,
        secure: true,
        samesite: 'Lax'
      }
    })
  })
})

describe('crumbFrom', () => {
  it("reads the form's crumb field", () => {
    assert.equal(
      crumbFrom('<input type="hidden" name="crumb" value="a-b_c">'),
      'a-b_c'
    )
  })

  it('fails when the page has no crumb', () => {
    assert.throws(() => crumbFrom('<form></form>'), /No crumb field/)
  })
})

describe('withScenario', () => {
  it("tags the address's local part with the B2C stub scenario", () => {
    assert.equal(
      withScenario('tester@example.com', 'id-token-expired'),
      'tester+id-token-expired@example.com'
    )
  })
})

describe('the known security gaps', () => {
  it('finds a gap by id, and nothing for an id not listed', () => {
    const gaps = [{ id: 'pkce', reason: 'r' }]

    assert.equal(knownGap('pkce', gaps).reason, 'r')
    assert.equal(knownGap('nonce', gaps), undefined)
  })

  it('each has a unique id and a reason, and nothing else', () => {
    const ids = knownGaps.map(({ id }) => id)

    assert.equal(new Set(ids).size, ids.length)
    for (const gap of knownGaps) {
      assert.ok(gap.reason, `${gap.id} has a reason`)
      assert.deepEqual(
        Object.keys(gap),
        ['id', 'reason'],
        `${gap.id} has only an id and a reason`
      )
    }
  })
})

describe('the security checks and the known gaps', () => {
  const spec = readFileSync(
    new URL('../specs/security.spec.js', import.meta.url),
    'utf8'
  )
  const named = new Set(
    [...spec.matchAll(/(?:expectKnownGap\(test, |gap: )'([\w-]+)'/g)].map(
      ([, id]) => id
    )
  )

  it('every gap a check names is listed', () => {
    for (const id of named) {
      assert.ok(knownGap(id), `${id} is in security-known-gaps.js`)
    }
  })

  it('every listed gap is named by a check, so none is left behind', () => {
    for (const { id } of knownGaps) {
      assert.ok(named.has(id), `a check in security.spec.js names ${id}`)
    }
  })
})
