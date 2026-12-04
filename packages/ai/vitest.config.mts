import { defineConfig } from 'vitest/config'

const isWinOrWsl =
  process.platform === 'win32' || Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP)

export default defineConfig({
  test: {
    maxWorkers: isWinOrWsl ? 2 : undefined,
    environment: 'node',
    globals: true,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'scripts/**' // E2E 测试需要真实 API Key，不在单元测试中执行
    ]
  }
})
