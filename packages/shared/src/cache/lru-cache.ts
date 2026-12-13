/** 通用轻量 Map-based LRU 缓存（O(1) 读写与容量上限淘汰） */
export class LruCache<K, V> {
  private readonly map = new Map<K, V>()

  constructor(private readonly maxEntries: number) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError(`LruCache maxEntries must be a positive integer, got ${maxEntries}`)
    }
  }

  get size(): number {
    return this.map.size
  }

  has(key: K): boolean {
    return this.map.has(key)
  }

  /** 读取但不刷新 LRU 顺序 */
  peek(key: K): V | undefined {
    return this.map.get(key)
  }

  /** 读取并提升为最近使用 */
  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined
    const entry = this.map.get(key) as V
    this.map.delete(key)
    this.map.set(key, entry)
    return entry
  }

  /** 写入或更新条目，超限时淘汰最久未使用项；返回被淘汰的 key 列表 */
  set(key: K, value: V): K[] {
    if (this.map.has(key)) {
      this.map.delete(key)
    }
    this.map.set(key, value)
    const evicted: K[] = []
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value
      if (oldest === undefined) break
      this.map.delete(oldest)
      evicted.push(oldest)
    }
    return evicted
  }

  delete(key: K): boolean {
    return this.map.delete(key)
  }

  clear(): void {
    this.map.clear()
  }

  keys(): IterableIterator<K> {
    return this.map.keys()
  }

  entries(): IterableIterator<[K, V]> {
    return this.map.entries()
  }
}
