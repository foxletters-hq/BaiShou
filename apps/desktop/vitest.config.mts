import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import {
  classifyPackageTests,
  compactVitestProjects,
  resolveVitestMaxWorkers
} from '../../scripts/vitest-workspace.util.mjs'

const configDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(configDir, '../..')
const sharedCleanup = resolve(repoRoot, 'scripts/vitest-shared-cleanup.mjs')

const workspaceAliases = [
  { find: '@baishou/ai', replacement: resolve(repoRoot, 'packages/ai') },
  {
    find: '@baishou/core/shared',
    replacement: resolve(repoRoot, 'packages/core/src/index.shared.ts')
  },
  { find: '@baishou/core-desktop', replacement: resolve(repoRoot, 'packages/core-desktop') },
  {
    find: '@baishou/database-desktop',
    replacement: resolve(repoRoot, 'packages/database-desktop')
  },
  {
    find: '@baishou/shared/cache',
    replacement: resolve(repoRoot, 'packages/shared/src/cache/index.ts')
  },
  {
    find: '@baishou/shared/testing',
    replacement: resolve(repoRoot, 'packages/shared/src/i18n/locales/testing.ts')
  },
  { find: '@baishou/shared', replacement: resolve(repoRoot, 'packages/shared') },
  { find: '@baishou/store', replacement: resolve(repoRoot, 'packages/store') },
  { find: '@baishou/ui', replacement: resolve(repoRoot, 'packages/ui/src') },
  {
    // @ant-design/icons 的 node CJS 入口在 lib/colorUtils.js 里 require 了 ESM 路径，vmThreads 下改走纯 ESM 入口
    find: /^@ant-design\/icons$/,
    replacement: resolve(repoRoot, 'node_modules/@ant-design/icons/es/index.js')
  }
]

const BASE_EXCLUDES = ['**/node_modules/**', '**/dist/**', '**/out/**']

/** 主进程单测可能直接或间接加载 better-sqlite3 / sqlite-vec / @libsql/client 原生扩展，全量走 forks 池彻底杜绝 Windows worker_threads 退出 0xC0000005 */
const mainBuckets = classifyPackageTests({
  rootDir: configDir,
  scanDirs: ['src/main'],
  hasJsdom: false
})

/** 渲染层与 preload 单测按是否依赖 DOM 及是否含 vi.mock 自动分桶 */
const rendererBuckets = classifyPackageTests({
  rootDir: configDir,
  scanDirs: ['src/renderer', 'src/preload'],
  hasJsdom: true,
  // 纯源码守卫 + 手动改写 globalThis.window 的测试，在 Node 环境执行避免只读 jsdom Window getter 冲突
  forceNode: [
    'src/renderer/src/features/settings/official-cloud/official-cloud-acceptance-fixes.test.ts'
  ]
})

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: workspaceAliases
  },
  test: {
    pool: 'threads',
    maxWorkers: resolveVitestMaxWorkers({ kind: 'default' }),
    fileParallelism: true,
    // ci:check 下 turbo 并行跑所有包测试，冷启动动态 import 在高负载时可能超过默认 5s
    testTimeout: 30000,
    hookTimeout: 30000,
    globals: true,
    css: {
      modules: {
        classNameStrategy: 'non-scoped'
      }
    },
    deps: {
      web: {
        transformGlobPattern: [/@ant-design\/(?:icons|colors)\/es\//]
      }
    },
    server: {
      deps: {
        inline: ['codemirror-markdown-tables', '@mobily/ts-belt', '@floating-ui/dom']
      }
    },
    projects: compactVitestProjects([
      {
        extends: true,
        test: {
          name: 'main',
          pool: 'forks',
          environment: 'node',
          isolate: false,
          setupFiles: [sharedCleanup],
          include: mainBuckets.nodeShared,
          exclude: BASE_EXCLUDES
        }
      },
      {
        extends: true,
        test: {
          name: 'main-isolated',
          pool: 'forks',
          environment: 'node',
          isolate: true,
          setupFiles: [],
          include: mainBuckets.nodeIsolated,
          exclude: BASE_EXCLUDES
        }
      },
      {
        extends: true,
        test: {
          name: 'node',
          pool: 'threads',
          environment: 'node',
          isolate: false,
          setupFiles: ['./vitest.setup.node.ts', sharedCleanup],
          include: rendererBuckets.nodeShared,
          exclude: BASE_EXCLUDES
        }
      },
      {
        extends: true,
        test: {
          name: 'node-isolated',
          pool: 'threads',
          environment: 'node',
          isolate: true,
          setupFiles: ['./vitest.setup.node.ts'],
          include: rendererBuckets.nodeIsolated,
          exclude: BASE_EXCLUDES
        }
      },
      {
        extends: true,
        test: {
          name: 'jsdom',
          pool: 'threads',
          environment: 'jsdom',
          isolate: false,
          setupFiles: ['./vitest.setup.ts'],
          include: rendererBuckets.jsdomShared,
          exclude: BASE_EXCLUDES
        }
      },
      {
        extends: true,
        test: {
          name: 'jsdom-isolated',
          pool: 'vmThreads',
          environment: 'jsdom',
          isolate: true,
          setupFiles: ['./vitest.setup.ts'],
          include: rendererBuckets.jsdomIsolated,
          exclude: BASE_EXCLUDES
        }
      }
    ])
  }
})
