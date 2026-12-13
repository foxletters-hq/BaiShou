import { afterAll, vi } from 'vitest'

/**
 * 共享 worker（isolate: false）文件级收尾清理：
 * 避免某一测试文件遗留 spyOn 或 fake timers 泄漏到同一 worker 中的下一个测试文件。
 */
afterAll(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})
