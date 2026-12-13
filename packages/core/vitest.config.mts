import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import {
  classifyPackageTests,
  compactVitestProjects,
  resolveVitestMaxWorkers
} from '../../scripts/vitest-workspace.util.mjs'

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const sharedCleanup = path.resolve(rootDir, '../../scripts/vitest-shared-cleanup.mjs')

const buckets = classifyPackageTests({
  rootDir,
  scanDirs: ['src'],
  hasJsdom: false
})

export default defineConfig({
  test: {
    // core 大量单测直接或间接加载 better-sqlite3 / @libsql/client 原生扩展，全量走 forks 池（共享进程仅启动一次）彻底杜绝 Windows worker_threads 退出 0xC0000005
    pool: 'forks',
    maxWorkers: resolveVitestMaxWorkers({ kind: 'default' }),
    globals: true,
    environment: 'node',
    testTimeout: 15000,
    projects: compactVitestProjects([
      {
        extends: true,
        test: {
          name: 'node',
          isolate: false,
          setupFiles: [sharedCleanup],
          include: buckets.nodeShared
        }
      },
      {
        extends: true,
        test: {
          name: 'node-isolated',
          isolate: true,
          include: buckets.nodeIsolated
        }
      }
    ])
  }
})
