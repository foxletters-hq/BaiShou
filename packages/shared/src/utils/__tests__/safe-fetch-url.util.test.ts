import { describe, expect, it } from 'vitest'
import {
  assertSafeHttpUrl,
  assertSafePublicHttpUrl,
  normalizeHttpUrl
} from '../safe-fetch-url.util'

const LAN_WIKI_URL = 'http://192.168.1.8/wiki' // privacy-allow: RFC 1918 SSRF allow test
const LAN_DOCS_URL = 'http://10.0.0.2/docs' // privacy-allow: RFC 1918 SSRF allow test
const LAN_GATEWAY_URL = 'http://192.168.1.1/' // privacy-allow: RFC 1918 SSRF block test

describe('normalizeHttpUrl', () => {
  it('should prepend https when the host has no scheme', () => {
    expect(normalizeHttpUrl('foxletters.com')).toBe('https://foxletters.com')
    expect(normalizeHttpUrl('  foxletters.com/path?q=1  ')).toBe('https://foxletters.com/path?q=1')
    expect(normalizeHttpUrl('//cdn.example/a')).toBe('https://cdn.example/a')
  })

  it('should keep an existing http(s) scheme', () => {
    expect(normalizeHttpUrl('https://foxletters.com')).toBe('https://foxletters.com')
    expect(normalizeHttpUrl(LAN_WIKI_URL)).toBe(LAN_WIKI_URL)
  })
})

describe('assertSafeHttpUrl', () => {
  it('允许内网与本机 http(s)', () => {
    expect(() => assertSafeHttpUrl(LAN_WIKI_URL)).not.toThrow()
    expect(() => assertSafeHttpUrl(LAN_DOCS_URL)).not.toThrow()
    expect(() => assertSafeHttpUrl('http://localhost:8080/page')).not.toThrow()
    expect(() => assertSafeHttpUrl('https://nas.local/share')).not.toThrow()
    expect(() => assertSafeHttpUrl('foxletters.com')).not.toThrow()
  })

  it('拒绝非 http(s)', () => {
    expect(() => assertSafeHttpUrl('file:///tmp/a')).toThrow(/http\/https/i)
    expect(() => assertSafeHttpUrl('javascript:alert(1)')).toThrow(/http\/https/i)
  })
})

describe('assertSafePublicHttpUrl', () => {
  it('拦截私网', () => {
    expect(() => assertSafePublicHttpUrl('http://127.0.0.1/secret')).toThrow(/private|local/i)
    expect(() => assertSafePublicHttpUrl(LAN_GATEWAY_URL)).toThrow(/private|local/i)
    expect(() => assertSafePublicHttpUrl('http://[::]/')).toThrow(/private|local/i)
    expect(() => assertSafePublicHttpUrl('http://[::ffff:127.0.0.1]/secret')).toThrow(
      /private|local/i
    )
    expect(() => assertSafePublicHttpUrl('http://[::ffff:169.254.169.254]/meta')).toThrow(
      /private|local/i
    )
    expect(() => assertSafePublicHttpUrl('http://[febf::1]/')).toThrow(/private|local/i)
  })

  it('允许公网', () => {
    expect(() => assertSafePublicHttpUrl('https://example.com/page')).not.toThrow()
    expect(() => assertSafePublicHttpUrl('http://[::ffff:198.51.100.1]/page')).not.toThrow()
  })
})
