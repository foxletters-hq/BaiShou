import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'out',
  'build',
  'coverage',
  '.turbo',
  '.git',
  '__mocks__'
])

const TEST_FILE_RE = /\.(?:test|spec)\.(?:ts|tsx)$/
const VITEST_ENV_DIRECTIVE_RE = /@vitest-environment\s+(node|jsdom|happy-dom)\b/

/**
 * 静态识别需要 DOM/浏览器环境的 .test.ts 测试文件。
 * 若某 .test.ts 未直接引用下列标识符但间接依赖 DOM，可在文件顶部写 `// @vitest-environment jsdom`
 * 或通过 `forceJsdom` 显式归类。
 */
const DOM_USAGE_RE =
  /\b(?:window|document|HTMLElement|SVGElement|Element|Node|MutationObserver|ResizeObserver|IntersectionObserver|localStorage|sessionStorage|navigator|getComputedStyle|matchMedia|requestAnimationFrame|cancelAnimationFrame|CustomEvent|MouseEvent|KeyboardEvent|PointerEvent|FocusEvent|InputEvent|ClipboardEvent|DragEvent|TouchEvent|EventTarget|DOMParser|createElement|@testing-library\/react|@testing-library\/user-event|react-dom|renderHook|act\(|jsdom|Range|Selection|DOMRect|CSSStyleDeclaration)\b/

/**
 * 静态识别存在模块级 mock / 全局状态改写的测试文件：
 * 此类文件自动归入 `isolate: true` 独立 project，杜绝跨文件污染或调度顺序敏感；
 * 其余纯测试文件归入 `isolate: false` 共享 worker project，复用模块图与 jsdom 实例。
 */
const ISOLATION_REQUIRED_RE =
  /\bvi\.(?:mock|doMock|hoisted|stubGlobal|stubEnv|resetModules|unmock|importActual|importMock)\b|jest\.mock|\bi18n\.init\(|Object\.defineProperty\(\s*(?:window|global|globalThis|document|navigator|process)\b|process\.env\.[A-Za-z0-9_]+\s*=|delete\s+process\.env\.|globalThis\.[A-Za-z0-9_$]+\s*=|\(globalThis\s+as\b/

/**
 * 按当前 CPU 并发数动态计算单包 Vitest worker 上限：
 * 既避免此前 Windows 写死 2 个 worker 浪费多核，也避免 Turborepo 全仓并发时过度争抢内存。
 * 支持通过 `VITEST_MAX_WORKERS` 环境变量手工覆盖。
 *
 * @param {{ kind?: 'default' | 'sqlite' | 'small', cap?: number }} [options]
 */
export function resolveVitestMaxWorkers({ kind = 'default', cap } = {}) {
  const override = Number(process.env.VITEST_MAX_WORKERS)
  if (Number.isInteger(override) && override >= 1) {
    return override
  }
  const cpus = Math.max(2, os.availableParallelism())
  if (kind === 'small') {
    return Math.min(cap ?? 2, cpus)
  }
  if (kind === 'sqlite') {
    return Math.min(cap ?? 4, Math.max(2, Math.floor(cpus / 4)))
  }
  return Math.min(cap ?? 6, Math.max(2, Math.floor(cpus / 3)))
}

function toPosixRelative(rootDir, fullPath) {
  return path.relative(rootDir, fullPath).split(path.sep).join('/')
}

function matchesAny(relPath, patterns) {
  for (const pattern of patterns) {
    if (typeof pattern === 'string') {
      if (relPath === pattern || relPath.startsWith(pattern)) return true
    } else if (pattern instanceof RegExp) {
      if (pattern.test(relPath)) return true
    }
  }
  return false
}

function collectTestFiles(rootDir, dir, out) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collectTestFiles(rootDir, fullPath, out)
    } else if (TEST_FILE_RE.test(entry.name)) {
      out.push(toPosixRelative(rootDir, fullPath))
    }
  }
}

/**
 * 自动扫描包内所有测试文件并划分为 node/jsdom × shared/isolated 四个桶。
 * 在配置加载期仅耗时 ~5-20ms，无需手工维护冗长白名单；新增测试文件自动归入最合适环境。
 *
 * @param {{
 *   rootDir: string
 *   scanDirs?: string[]
 *   hasJsdom?: boolean
 *   forceNode?: Array<string | RegExp>
 *   forceJsdom?: Array<string | RegExp>
 *   forceIsolated?: Array<string | RegExp>
 *   extraExcludes?: Array<string | RegExp>
 * }} options
 */
export function classifyPackageTests({
  rootDir,
  scanDirs = ['src'],
  hasJsdom = false,
  forceNode = [],
  forceJsdom = [],
  forceIsolated = [],
  extraExcludes = []
}) {
  const discovered = []
  for (const scanDir of scanDirs) {
    collectTestFiles(rootDir, path.join(rootDir, scanDir), discovered)
  }
  discovered.sort()

  const nodeShared = []
  const nodeIsolated = []
  const jsdomShared = []
  const jsdomIsolated = []

  for (const relPath of discovered) {
    if (matchesAny(relPath, extraExcludes)) continue
    const content = fs.readFileSync(path.join(rootDir, relPath), 'utf8')

    let useJsdom = false
    if (hasJsdom) {
      const directive = content.match(VITEST_ENV_DIRECTIVE_RE)?.[1]
      if (directive === 'node') {
        useJsdom = false
      } else if (directive === 'jsdom' || directive === 'happy-dom') {
        useJsdom = true
      } else if (matchesAny(relPath, forceNode)) {
        useJsdom = false
      } else if (matchesAny(relPath, forceJsdom)) {
        useJsdom = true
      } else if (relPath.endsWith('.tsx')) {
        useJsdom = true
      } else {
        useJsdom = DOM_USAGE_RE.test(content)
      }
    }

    const needsIsolation = matchesAny(relPath, forceIsolated) || ISOLATION_REQUIRED_RE.test(content)

    if (useJsdom) {
      if (needsIsolation) jsdomIsolated.push(relPath)
      else jsdomShared.push(relPath)
    } else {
      if (needsIsolation) nodeIsolated.push(relPath)
      else nodeShared.push(relPath)
    }
  }

  return {
    nodeShared,
    nodeIsolated,
    jsdomShared,
    jsdomIsolated
  }
}

const NATIVE_SQLITE_USAGE_RE = /@libsql\/client|better-sqlite3|sqlite-vec/
const NATIVE_SQLITE_MOCKED_RE =
  /vi\.mock\([^)]*(?:@libsql\/client|better-sqlite3|@baishou\/database)/

/**
 * 判断测试文件是否加载原生 SQLite / libSQL C++ 扩展（未 mock）。
 * Windows 下此类扩展在 worker_threads 线程退出卸载时易触发 0xC0000005，必须归入 forks 池。
 *
 * @param {string} rootDir
 * @param {string} relPath
 * @param {RegExp} [extraUsageRe]
 */
export function usesNativeSqliteAddon(rootDir, relPath, extraUsageRe) {
  const src = fs.readFileSync(path.join(rootDir, relPath), 'utf8')
  const matched =
    NATIVE_SQLITE_USAGE_RE.test(src) || (extraUsageRe ? extraUsageRe.test(src) : false)
  return matched && !NATIVE_SQLITE_MOCKED_RE.test(src)
}

/**
 * 过滤掉 `include` 为空的 project，避免 Vitest 为空桶启动多余 worker 或发出告警。
 *
 * @template T
 * @param {Array<{ test: { include?: string[] } } & T>} projects
 */
export function compactVitestProjects(projects) {
  return projects.filter(
    (project) => Array.isArray(project.test.include) && project.test.include.length > 0
  )
}
