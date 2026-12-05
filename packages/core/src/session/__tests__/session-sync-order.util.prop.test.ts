import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { getPbtParams } from '../../__tests__/pbt.helper'
import type { SessionFileService } from '../session-file.service'
import {
  partitionSessionFilesByActiveVault,
  statAndSortSessionFilesNewestFirst,
  type SessionDiskFileRef
} from '../session-sync-order.util'

interface TestSessionFileRef extends SessionDiskFileRef {
  seq: number
  fakeMtimeMs?: number
  fakeColdShardMtimeMs?: number
  fakeSize?: number
  delayMs?: number
}

const vaultPoolArb = fc.constantFrom(
  'Personal',
  ' Personal ',
  'Work',
  'Work ',
  'Archive',
  '',
  undefined
)

const fileRefArb = fc.record({
  id: fc.stringMatching(/^[a-z0-9_-]{3,16}$/),
  vaultName: vaultPoolArb,
  coldShardCount: fc.integer({ min: 0, max: 2 }),
  fakeMtimeMs: fc.option(
    fc.oneof(
      fc.constant(1_700_000_000_000),
      fc.constant(1_700_000_000_000.5),
      fc.integer({ min: 1_700_000_000_000, max: 1_700_000_000_010 }),
      fc.integer({ min: 1_700_000_000_000, max: 1_700_010_000_000 })
    ),
    { nil: undefined }
  ),
  fakeColdShardMtimeMs: fc.option(fc.integer({ min: 1_700_000_000_000, max: 1_700_020_000_000 }), {
    nil: undefined
  }),
  fakeSize: fc.option(
    fc.oneof(
      fc.constant(0),
      fc.integer({ min: -512, max: -1 }),
      fc.integer({ min: 1, max: 8 * 1024 * 1024 }),
      fc.constant(Number.MAX_SAFE_INTEGER)
    ),
    { nil: undefined }
  ),
  delayMs: fc.integer({ min: 0, max: 2 })
})

function buildIndexedFiles(
  raw: Array<
    fc.Arbitrary<unknown> extends never
      ? never
      : typeof fileRefArb extends fc.Arbitrary<infer T>
        ? T
        : never
  >
): TestSessionFileRef[] {
  return raw.map((item, idx) => {
    const id = `${item.id}_${idx}`
    const coldShardFileNames = Array.from(
      { length: item.coldShardCount },
      (_, shardIdx) => `${id}.part-${String(shardIdx + 1).padStart(4, '0')}.json`
    )
    return {
      id,
      seq: idx,
      vaultName: item.vaultName,
      fullPath: `/vaults/${item.vaultName?.trim() || 'default'}/Sessions/${id}.json`,
      coldShardFileNames,
      fakeMtimeMs: item.fakeMtimeMs,
      fakeColdShardMtimeMs: item.fakeColdShardMtimeMs,
      fakeSize: item.fakeSize,
      delayMs: item.delayMs
    }
  })
}

function effectiveMtimeOf(file: TestSessionFileRef): number | undefined {
  if (file.fakeMtimeMs == null) return undefined
  if (
    file.coldShardFileNames &&
    file.coldShardFileNames.length > 0 &&
    file.fakeColdShardMtimeMs != null &&
    file.fakeColdShardMtimeMs > file.fakeMtimeMs
  ) {
    return file.fakeColdShardMtimeMs
  }
  return file.fakeMtimeMs
}

function createFakeFileService(
  files: readonly TestSessionFileRef[],
  mode: 'combined' | 'fallback' = 'combined'
): SessionFileService {
  const byId = new Map(files.map((f) => [f.id, f]))
  if (mode === 'combined') {
    return {
      getSessionFileStat: async (
        sessionId: string,
        _vaultName?: string | null,
        options?: { fullPath?: string; coldShardFileNames?: readonly string[] }
      ) => {
        const target = byId.get(sessionId)
        if (!target) return undefined
        if (target.delayMs && target.delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, target.delayMs))
        }
        const mtime =
          target.fakeMtimeMs != null &&
          options?.coldShardFileNames &&
          options.coldShardFileNames.length > 0 &&
          target.fakeColdShardMtimeMs != null &&
          target.fakeColdShardMtimeMs > target.fakeMtimeMs
            ? target.fakeColdShardMtimeMs
            : target.fakeMtimeMs
        return { size: target.fakeSize, mtimeMs: mtime }
      }
    } as unknown as SessionFileService
  }

  return {
    getSessionFileByteSize: async (sessionId: string) => byId.get(sessionId)?.fakeSize,
    getSessionFileMtimeMs: async (sessionId: string) => {
      const target = byId.get(sessionId)
      return target ? effectiveMtimeOf(target) : undefined
    }
  } as unknown as SessionFileService
}

describe('session-sync-order.util (property-based)', () => {
  it('partitions duplicate/whitespace-padded active vault names first while preserving relative order and element conservation', () => {
    fc.assert(
      fc.property(
        fc.array(fileRefArb, { minLength: 0, maxLength: 30 }),
        fc.constantFrom(
          'Personal',
          ' Personal ',
          'Work',
          'Archive',
          'MissingVault',
          '',
          null,
          undefined
        ),
        (rawFiles, activeVaultName) => {
          const files = buildIndexedFiles(rawFiles)
          const partitions = partitionSessionFilesByActiveVault(files, activeVaultName)

          if (files.length === 0) {
            expect(partitions).toEqual([])
            return
          }

          const flattened = partitions.flat()
          expect(flattened).toHaveLength(files.length)
          expect(new Set(flattened.map((f) => f.seq))).toEqual(new Set(files.map((f) => f.seq)))

          const trimmedActive = activeVaultName?.trim()
          if (!trimmedActive || files.length <= 1) {
            expect(partitions).toHaveLength(1)
            expect(partitions[0]).toEqual(files)
            return
          }

          const activeItems = files.filter((f) => f.vaultName?.trim() === trimmedActive)
          const otherItems = files.filter((f) => f.vaultName?.trim() !== trimmedActive)

          if (activeItems.length > 0 && otherItems.length > 0) {
            expect(partitions).toHaveLength(2)
            expect(partitions[0]).toEqual(activeItems)
            expect(partitions[1]).toEqual(otherItems)
          } else {
            expect(partitions).toHaveLength(1)
            expect(partitions[0]).toEqual(activeItems.length > 0 ? activeItems : otherItems)
          }

          // 再次分区满足幂等性
          expect(partitionSessionFilesByActiveVault(flattened, activeVaultName)).toEqual(partitions)
        }
      ),
      getPbtParams({ numRuns: 120 })
    )
  })

  it('sorts newest-first stably across concurrent stat delays, late cold shards, abnormal sizes, and >16 macrotask yield batches', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fileRefArb, { minLength: 0, maxLength: 28 }),
        fc.boolean(),
        async (rawFiles, needSize) => {
          const files = buildIndexedFiles(rawFiles)
          const fileService = createFakeFileService(files, 'combined')

          const sorted = await statAndSortSessionFilesNewestFirst(files, fileService, { needSize })

          // 元素守恒：长度与唯一集合完全一致
          expect(sorted).toHaveLength(files.length)
          expect(new Set(sorted.map((s) => s.file.seq))).toEqual(new Set(files.map((f) => f.seq)))

          // 单调降序 + 相等 mtime 严格稳定（保留原索引顺序）+ 异常字节大小原样透传
          for (let i = 0; i < sorted.length; i += 1) {
            const current = sorted[i]!
            expect(current.mtimeMs).toBe(effectiveMtimeOf(current.file))
            expect(current.size).toBe(current.file.fakeSize)

            if (i > 0) {
              const prev = sorted[i - 1]!
              const prevKey = prev.mtimeMs ?? -1
              const currKey = current.mtimeMs ?? -1
              expect(prevKey).toBeGreaterThanOrEqual(currKey)
              if (prevKey === currKey) {
                expect(prev.file.seq).toBeLessThan(current.file.seq)
              }
            }
          }

          // 幂等性：对已排序结果再次排序得到完全一致的序列
          const reSorted = await statAndSortSessionFilesNewestFirst(
            sorted.map((s) => s.file),
            fileService,
            { needSize }
          )
          expect(reSorted.map((s) => s.file.id)).toEqual(sorted.map((s) => s.file.id))
        }
      ),
      getPbtParams({ numRuns: 45 })
    )
  })

  it('produces identical ordering on fallback stat path and respects needSize and shouldAbort', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fileRefArb, { minLength: 1, maxLength: 18 }),
        fc.boolean(),
        async (rawFiles, needSize) => {
          const files = buildIndexedFiles(rawFiles)
          const combinedService = createFakeFileService(files, 'combined')
          const fallbackService = createFakeFileService(files, 'fallback')

          const combined = await statAndSortSessionFilesNewestFirst(files, combinedService, {
            needSize
          })
          const fallback = await statAndSortSessionFilesNewestFirst(files, fallbackService, {
            needSize
          })

          expect(fallback.map((s) => s.file.id)).toEqual(combined.map((s) => s.file.id))
          if (!needSize) {
            expect(fallback.every((s) => s.size === undefined)).toBe(true)
          }

          // 中止信号立即返回空列表
          const aborted = await statAndSortSessionFilesNewestFirst(files, combinedService, {
            needSize,
            shouldAbort: () => true
          })
          expect(aborted).toEqual([])
        }
      ),
      getPbtParams({ numRuns: 40 })
    )
  })
})
