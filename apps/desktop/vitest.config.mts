import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'

const configDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(configDir, '../..')
const isWinOrWsl =
  process.platform === 'win32' || Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP)

const workspaceAliases = {
  '@baishou/ai': resolve(repoRoot, 'packages/ai'),
  '@baishou/core/shared': resolve(repoRoot, 'packages/core/src/index.shared.ts'),
  '@baishou/core-desktop': resolve(repoRoot, 'packages/core-desktop'),
  '@baishou/database-desktop': resolve(repoRoot, 'packages/database-desktop'),
  '@baishou/shared/cache': resolve(repoRoot, 'packages/shared/src/cache/index.ts'),
  '@baishou/shared/testing': resolve(repoRoot, 'packages/shared/src/i18n/locales/testing.ts'),
  '@baishou/shared': resolve(repoRoot, 'packages/shared'),
  '@baishou/store': resolve(repoRoot, 'packages/store'),
  '@baishou/ui': resolve(repoRoot, 'packages/ui/src')
}

const BASE_EXCLUDES = ['**/node_modules/**', '**/dist/**', '**/out/**']

/** Electron 主进程与纯静态守卫测试运行在 Node 环境（Vitest 4 使用 projects 替代已移除的 environmentMatchGlobs） */
const NODE_TEST_INCLUDES = [
  'src/main/**/*.{test,spec}.{ts,tsx}',
  'src/renderer/**/__tests__/no-native-html-*.test.ts',
  'src/renderer/**/__tests__/settings-button-variant.test.ts'
]

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: workspaceAliases
  },
  test: {
    pool: 'threads',
    maxWorkers: isWinOrWsl ? 2 : undefined,
    fileParallelism: !isWinOrWsl,
    // ci:check 下 turbo 并行跑所有包测试，冷启动动态 import 在高负载时可能超过默认 5s
    testTimeout: 30000,
    hookTimeout: 30000,
    globals: true,
    css: {
      modules: {
        classNameStrategy: 'non-scoped'
      }
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          // 主进程单测加载 better-sqlite3 / sqlite-vec 原生扩展，Windows worker_threads 退出卸载时易触发 0xC0000005
          pool: 'forks',
          environment: 'node',
          setupFiles: [],
          include: NODE_TEST_INCLUDES,
          exclude: BASE_EXCLUDES
        }
      },
      {
        extends: true,
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          setupFiles: ['./vitest.setup.ts'],
          include: ['src/**/*.{test,spec}.{ts,tsx}'],
          exclude: [...BASE_EXCLUDES, ...NODE_TEST_INCLUDES]
        }
      }
    ]
  }
})
