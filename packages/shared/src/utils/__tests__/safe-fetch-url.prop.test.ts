import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { getPbtParams } from '../../__tests__/pbt.helper'
import {
  assertSafeHttpUrl,
  assertSafePublicHttpUrl,
  normalizeHttpUrl
} from '../safe-fetch-url.util'

describe('safe-fetch-url.util (property-based)', () => {
  it('makes normalizeHttpUrl idempotent for any string', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 120 }), (raw) => {
        const once = normalizeHttpUrl(raw)
        expect(normalizeHttpUrl(once)).toBe(once)
      }),
      getPbtParams()
    )
  })

  it('rejects all non-http/https URL schemes in assertSafeHttpUrl', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('file', 'ftp', 'javascript', 'data', 'ws', 'wss', 'gopher', 'ssh'),
        fc.stringMatching(/^[a-z0-9/_-]{1,20}$/),
        (scheme, rest) => {
          expect(() => assertSafeHttpUrl(`${scheme}://${rest}`)).toThrow()
        }
      ),
      getPbtParams()
    )
  })

  it('blocks private, loopback, CGNAT, link-local IPv4 and local hostnames in assertSafePublicHttpUrl', () => {
    const octet = fc.integer({ min: 0, max: 255 })
    const privateIpv4Arb = fc.oneof(
      fc.tuple(fc.constant(10), octet, octet, octet),
      fc.tuple(fc.constant(127), octet, octet, octet),
      fc.tuple(fc.constant(0), octet, octet, octet),
      fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), octet, octet),
      fc.tuple(fc.constant(192), fc.constant(168), octet, octet),
      fc.tuple(fc.constant(169), fc.constant(254), octet, octet),
      fc.tuple(fc.constant(100), fc.integer({ min: 64, max: 127 }), octet, octet)
    )

    const blockedHostArb = fc.oneof(
      privateIpv4Arb.map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`),
      fc.constantFrom(
        'localhost',
        'LOCALHOST',
        '[::]',
        '[::1]',
        '[fe80::1]',
        '[febf::1]',
        '[fc00::1]',
        '[fd12:3456::1]'
      ),
      fc
        .stringMatching(/^[a-z0-9-]{1,12}$/)
        .filter((s) => !s.startsWith('-') && !s.endsWith('-'))
        .chain((sub) => fc.constantFrom(`${sub}.localhost`, `${sub}.local`)),
      // IPv4-mapped IPv6（如 [::ffff:127.0.0.1]）
      privateIpv4Arb.map(([a, b, c, d]) => `[::ffff:${a}.${b}.${c}.${d}]`)
    )

    fc.assert(
      fc.property(
        fc.constantFrom('http', 'https'),
        blockedHostArb,
        fc.option(fc.integer({ min: 1, max: 65535 }), { nil: null }),
        fc.stringMatching(/^\/[a-zA-Z0-9/_-]{0,20}$/),
        (scheme, host, port, path) => {
          const url = `${scheme}://${host}${port ? `:${port}` : ''}${path}`
          expect(() => assertSafePublicHttpUrl(url)).toThrow(/private|local/i)
        }
      ),
      getPbtParams({ numRuns: 150 })
    )
  })

  it('allows public example domains with http/https', () => {
    const labelArb = fc
      .stringMatching(/^[a-z][a-z0-9]{0,10}$/)
      .filter((label) => label !== 'localhost' && label !== 'local')

    fc.assert(
      fc.property(
        fc.constantFrom('http', 'https'),
        labelArb,
        fc.constantFrom('com', 'org', 'net', 'io'),
        fc.stringMatching(/^\/[a-zA-Z0-9/_-]{0,20}$/),
        (scheme, name, tld, path) => {
          const url = `${scheme}://${name}.${tld}${path}`
          expect(() => assertSafePublicHttpUrl(url)).not.toThrow()
        }
      ),
      getPbtParams()
    )
  })
})
