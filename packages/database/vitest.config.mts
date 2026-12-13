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
    // 数据库单测普遍加载 better-sqlite3 / sqlite-vec 原生扩展，须保持 forks 池防 Windows 线程卸载崩溃
    pool: 'forks',
    maxWorkers: resolveVitestMaxWorkers({ kind: 'sqlite' }),
    // ci:check 下 turbo 并行跑所有包测试，Windows 下 SQLite 句柄释放与临时目录清理可能超过默认 10s
    testTimeout: 30000,
    hookTimeout: 30000,
    globals: true,
    environment: 'node',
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
