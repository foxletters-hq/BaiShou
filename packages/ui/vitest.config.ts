import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'

const isWinOrWsl =
  process.platform === 'win32' || Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP)

const BASE_EXCLUDES = ['**/dist/**', '**/node_modules/**']

/** 无需 DOM 的纯逻辑与静态守卫测试，直接运行在轻量 Node 环境，避免白白初始化 jsdom */
const NODE_TEST_INCLUDES = [
  'src/**/*.prop.test.ts',
  'src/utils/**/*.test.ts',
  'src/theme/__tests__/*.test.ts',
  'src/shared/__tests__/*.test.ts',
  'src/shared/file-change/__tests__/*.test.ts',
  'src/shared/editor-menus/__tests__/command-registry.test.ts',
  'src/shared/editor-menus/__tests__/menu-registry.test.ts',
  'src/desktop/__tests__/*.test.ts',
  'src/desktop/**/no-native-html-*.test.ts',
  'src/native/**/__tests__/*.util.test.ts',
  'src/native/**/__tests__/*.utils.test.ts',
  'src/shared/diary-codemirror/__tests__/table.ops.test.ts',
  'src/shared/diary-codemirror/__tests__/tableCellText.test.ts',
  'src/shared/diary-codemirror/__tests__/tableKeyResolver.test.ts',
  'src/shared/diary-codemirror/__tests__/tablePostGap.test.ts',
  'src/shared/diary-codemirror/__tests__/diary-cm-bridge-messages.test.ts',
  'src/shared/diary-codemirror/__tests__/bridge-protocol.test.ts'
]

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      'react-native': path.resolve(__dirname, 'src/test-utils/react-native-vitest-mock.ts'),
      '@baishou/store': path.resolve(__dirname, '../store/src/index.ts')
    }
  },
  test: {
    maxWorkers: isWinOrWsl ? 2 : undefined,
    globals: true,
    exclude: BASE_EXCLUDES,
    css: {
      modules: {
        classNameStrategy: 'non-scoped'
      }
    },
    server: {
      deps: {
        inline: ['codemirror-markdown-tables', '@mobily/ts-belt', '@floating-ui/dom']
      }
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          setupFiles: ['./vitest.setup.node.ts'],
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
