import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import {
  classifyPackageTests,
  compactVitestProjects,
  resolveVitestMaxWorkers,
  usesNativeSqliteAddon
} from '../../scripts/vitest-workspace.util.mjs'

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const sharedCleanup = path.resolve(rootDir, '../../scripts/vitest-shared-cleanup.mjs')

const buckets = classifyPackageTests({
  rootDir,
  scanDirs: ['src'],
  hasJsdom: false
})

const isNativeSqlite = (relPath: string): boolean => usesNativeSqliteAddon(rootDir, relPath)
const sqliteShared = buckets.nodeShared.filter(isNativeSqlite)
const sqliteIsolated = buckets.nodeIsolated.filter(isNativeSqlite)
const pureShared = buckets.nodeShared.filter((p) => !isNativeSqlite(p))
const pureIsolated = buckets.nodeIsolated.filter((p) => !isNativeSqlite(p))

export default defineConfig({
  test: {
    pool: 'threads',
    maxWorkers: resolveVitestMaxWorkers({ kind: 'default' }),
    environment: 'node',
    globals: true,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'scripts/**' // E2E 测试需要真实 API Key，不在单元测试中执行
    ],
    projects: compactVitestProjects([
      {
        extends: true,
        test: {
          name: 'node',
          pool: 'threads',
          isolate: false,
          setupFiles: [sharedCleanup],
          include: pureShared
        }
      },
      {
        extends: true,
        test: {
          name: 'node-isolated',
          pool: 'threads',
          isolate: true,
          include: pureIsolated
        }
      },
      {
        extends: true,
        test: {
          name: 'sqlite-forks',
          pool: 'forks',
          isolate: false,
          setupFiles: [sharedCleanup],
          include: sqliteShared
        }
      },
      {
        extends: true,
        test: {
          name: 'sqlite-forks-isolated',
          pool: 'forks',
          isolate: true,
          include: sqliteIsolated
        }
      }
    ])
  }
})
