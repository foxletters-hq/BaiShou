import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const benchDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(benchDir, '..')
const mobileDir = path.resolve(repoRoot, 'apps/mobile')

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@baishou\/shared\/cache$/,
        replacement: path.resolve(repoRoot, 'packages/shared/src/cache/index.ts')
      },
      {
        find: /^@baishou\/shared\/testing$/,
        replacement: path.resolve(repoRoot, 'packages/shared/src/i18n/locales/testing.ts')
      },
      {
        find: /^@baishou\/shared$/,
        replacement: path.resolve(repoRoot, 'packages/shared/src/index.ts')
      },
      {
        find: /^@baishou\/store$/,
        replacement: path.resolve(repoRoot, 'packages/store/src/index.ts')
      },
      {
        find: /^@baishou\/ai$/,
        replacement: path.resolve(repoRoot, 'packages/ai/src/index.ts')
      },
      {
        find: /^@baishou\/database\/shared$/,
        replacement: path.resolve(repoRoot, 'packages/database/src/index.shared.ts')
      },
      {
        find: /^@baishou\/database\/desktop$/,
        replacement: path.resolve(repoRoot, 'packages/database/src/index.desktop.ts')
      },
      {
        find: /^@baishou\/database$/,
        replacement: path.resolve(repoRoot, 'packages/database/src/index.ts')
      },
      {
        find: /^@baishou\/core\/shared$/,
        replacement: path.resolve(repoRoot, 'packages/core/src/index.shared.ts')
      },
      {
        find: /^@baishou\/core\/sync\/three-way-merge$/,
        replacement: path.resolve(repoRoot, 'packages/core/src/sync/three-way-merge.ts')
      },
      {
        find: /^@baishou\/core-mobile$/,
        replacement: path.resolve(repoRoot, 'packages/core/src/index.native.ts')
      },
      {
        find: /^@baishou\/core$/,
        replacement: path.resolve(repoRoot, 'packages/core/src/index.ts')
      },
      { find: /^expo$/, replacement: path.resolve(mobileDir, 'src/test-stubs/expo.ts') },
      {
        find: /^expo-modules-core$/,
        replacement: path.resolve(mobileDir, 'src/test-stubs/expo-modules-core.ts')
      },
      {
        find: /^expo-sqlite$/,
        replacement: path.resolve(mobileDir, 'src/test-stubs/expo-sqlite.ts')
      },
      {
        find: /^expo-crypto$/,
        replacement: path.resolve(mobileDir, 'src/test-stubs/expo-crypto.ts')
      },
      {
        find: /^react-native$/,
        replacement: path.resolve(mobileDir, 'src/test-stubs/react-native.ts')
      }
    ]
  },
  test: {
    globals: true,
    environment: 'node',
    pool: 'forks',
    maxWorkers: 1,
    fileParallelism: false,
    include: ['benchmarks/**/*.bench.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000
  }
})
