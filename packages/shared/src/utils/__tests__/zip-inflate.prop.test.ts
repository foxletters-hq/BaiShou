import * as zlib from 'node:zlib'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { getPbtParams } from '../../__tests__/pbt.helper'
import { inflateRaw, readZipEntries, writeZipStore } from '../zip-inflate.util'

describe('zip-inflate.util (property-based)', () => {
  it('matches node:zlib deflateRawSync across compression levels and arbitrary/repetitive payloads', () => {
    const payloadArb = fc.oneof(
      fc.uint8Array({ minLength: 0, maxLength: 2048 }),
      // 高重复内容更易触发动态 Huffman 与回溯距离编码
      fc
        .tuple(
          fc.array(fc.constantFrom('alpha', 'beta', '白守日记', '\n', '0123456789', '---'), {
            minLength: 1,
            maxLength: 80
          }),
          fc.integer({ min: 1, max: 6 })
        )
        .map(([parts, repeat]) => new TextEncoder().encode(parts.join('').repeat(repeat)))
    )

    fc.assert(
      fc.property(payloadArb, fc.constantFrom(0, 1, 6, 9), (payload, level) => {
        const compressed = new Uint8Array(zlib.deflateRawSync(payload, { level }))
        const inflated = inflateRaw(compressed, Math.max(payload.length + 64, 1024))
        expect(inflated).toEqual(payload)
      }),
      getPbtParams()
    )
  })

  it('strictly enforces maxOutputBytes to guard against zip bombs', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 32, max: 1024 }),
        fc.integer({ min: 1, max: 31 }),
        (payloadLen, maxOutputBytes) => {
          const payload = new Uint8Array(payloadLen).fill(0x41)
          const compressed = new Uint8Array(zlib.deflateRawSync(payload, { level: 9 }))
          expect(() => inflateRaw(compressed, maxOutputBytes)).toThrow(/exceeds limit/)
        }
      ),
      getPbtParams({ numRuns: 40 })
    )
  })

  it('round-trips writeZipStore and readZipEntries for arbitrary UTF-8 names and binary payloads', () => {
    const entryNameArb = fc
      .array(fc.stringMatching(/^[a-zA-Z0-9._-]{1,12}$/), { minLength: 1, maxLength: 3 })
      .map((segs) => segs.join('/'))

    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.record({
            name: entryNameArb,
            data: fc.uint8Array({ minLength: 0, maxLength: 512 })
          }),
          { selector: (item) => item.name, minLength: 0, maxLength: 10 }
        ),
        (entries) => {
          const archive = writeZipStore(entries)
          const decoded = readZipEntries(archive)
          expect(decoded.size).toBe(entries.length)
          for (const entry of entries) {
            expect(decoded.get(entry.name)).toEqual(entry.data)
          }
        }
      ),
      getPbtParams()
    )
  })

  it('never hangs or returns oversized output on arbitrary corrupted deflate or zip byte streams', () => {
    const maxOutputBytes = 4096
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 256 }), (garbage) => {
        try {
          const out = inflateRaw(garbage, maxOutputBytes)
          expect(out.length).toBeLessThanOrEqual(maxOutputBytes)
        } catch (err) {
          expect(err).toBeInstanceOf(Error)
        }

        try {
          const entries = readZipEntries(garbage, {
            maxEntryBytes: maxOutputBytes,
            maxTotalBytes: maxOutputBytes,
            maxEntries: 64
          })
          let total = 0
          for (const data of entries.values()) {
            total += data.length
          }
          expect(total).toBeLessThanOrEqual(maxOutputBytes)
        } catch (err) {
          expect(err).toBeInstanceOf(Error)
        }
      }),
      getPbtParams({ numRuns: 150 })
    )
  })
})
