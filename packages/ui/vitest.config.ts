import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import {
  classifyPackageTests,
  compactVitestProjects,
  resolveVitestMaxWorkers
} from '../../scripts/vitest-workspace.util.mjs'

const BASE_EXCLUDES = ['**/dist/**', '**/node_modules/**']
const SHARED_CLEANUP = path.resolve(__dirname, '../../scripts/vitest-shared-cleanup.mjs')

const buckets = classifyPackageTests({
  rootDir: __dirname,
  scanDirs: ['src'],
  hasJsdom: true
})

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      {
        find: 'react-native',
        replacement: path.resolve(__dirname, 'src/test-utils/react-native-vitest-mock.ts')
      },
      {
        find: '@baishou/store',
        replacement: path.resolve(__dirname, '../store/src/index.ts')
      },
      {
        // @ant-design/icons 的 node CJS 入口在 lib/colorUtils.js 里 require 了 ESM 路径，vmThreads 下改走纯 ESM 入口
        find: /^@ant-design\/icons$/,
        replacement: path.resolve(__dirname, '../../node_modules/@ant-design/icons/es/index.js')
      }
    ]
  },
  test: {
    pool: 'threads',
    maxWorkers: resolveVitestMaxWorkers({ kind: 'default' }),
    globals: true,
    exclude: BASE_EXCLUDES,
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
          name: 'node',
          environment: 'node',
          isolate: false,
          setupFiles: ['./vitest.setup.node.ts', SHARED_CLEANUP],
          include: buckets.nodeShared,
          exclude: BASE_EXCLUDES
        }
      },
      {
        extends: true,
        test: {
          name: 'node-isolated',
          environment: 'node',
          isolate: true,
          setupFiles: ['./vitest.setup.node.ts'],
          include: buckets.nodeIsolated,
          exclude: BASE_EXCLUDES
        }
      },
      {
        extends: true,
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          isolate: false,
          setupFiles: ['./vitest.setup.ts'],
          include: buckets.jsdomShared,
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
          include: buckets.jsdomIsolated,
          exclude: BASE_EXCLUDES
        }
      }
    ])
  }
})
