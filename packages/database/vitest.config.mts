import { defineConfig } from 'vitest/config'

const isWinOrWsl =
  process.platform === 'win32' || Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP)

export default defineConfig({
  test: {
    maxWorkers: isWinOrWsl ? 2 : undefined,
    // ci:check 下 turbo 并行跑所有包测试，Windows 下 SQLite 句柄释放与临时目录清理可能超过默认 10s
    testTimeout: 30000,
    hookTimeout: 30000,
    globals: true,
    environment: 'node'
  }
})
