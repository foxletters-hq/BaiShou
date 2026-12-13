import { describe, expect, it } from 'vitest'
import { LruCache } from '../lru-cache'

describe('LruCache', () => {
  it('evicts least recently used keys when exceeding capacity', () => {
    const cache = new LruCache<string, number>(2)
    expect(cache.set('a', 1)).toEqual([])
    expect(cache.set('b', 2)).toEqual([])
    expect(cache.get('a')).toBe(1)
    expect(cache.set('c', 3)).toEqual(['b'])
    expect(cache.has('b')).toBe(false)
    expect(cache.peek('a')).toBe(1)
    expect(cache.peek('c')).toBe(3)
  })

  it('throws on non-positive or non-integer maxEntries', () => {
    expect(() => new LruCache<string, number>(0)).toThrow(RangeError)
    expect(() => new LruCache<string, number>(-1)).toThrow(RangeError)
    expect(() => new LruCache<string, number>(1.5)).toThrow(RangeError)
  })
})
