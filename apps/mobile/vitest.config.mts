import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import {
  classifyPackageTests,
  compactVitestProjects,
  resolveVitestMaxWorkers
} from '../../scripts/vitest-workspace.util.mjs'

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(rootDir, '../..')
const sharedCleanup = path.resolve(repoRoot, 'scripts/vitest-shared-cleanup.mjs')

const buckets = classifyPackageTests({
  rootDir,
  scanDirs: ['src', 'scripts', 'diary-editor-web/src'],
  hasJsdom: false
})

export default defineConfig({
  resolve: {
    alias: {
      '@baishou/core/shared': path.resolve(repoRoot, 'packages/core/src/index.shared.ts'),
      expo: path.resolve(rootDir, 'src/test-stubs/expo.ts'),
      'expo-modules-core': path.resolve(rootDir, 'src/test-stubs/expo-modules-core.ts'),
      'expo-sqlite': path.resolve(rootDir, 'src/test-stubs/expo-sqlite.ts'),
      'expo-crypto': path.resolve(rootDir, 'src/test-stubs/expo-crypto.ts'),
      'react-native': path.resolve(rootDir, 'src/test-stubs/react-native.ts')
    }
  },
  test: {
    pool: 'threads',
    maxWorkers: resolveVitestMaxWorkers({ kind: 'default' }),
    globals: true,
    environment: 'node',
    testTimeout: 30_000,
    projects: compactVitestProjects([
      {
        extends: true,
        test: {
          name: 'node',
          isolate: false,
          setupFiles: ['./vitest.setup.ts', sharedCleanup],
          include: buckets.nodeShared
        }
      },
      {
        extends: true,
        test: {
          name: 'node-isolated',
          isolate: true,
          setupFiles: ['./vitest.setup.ts'],
          include: buckets.nodeIsolated
        }
      }
    ])
  }
})
