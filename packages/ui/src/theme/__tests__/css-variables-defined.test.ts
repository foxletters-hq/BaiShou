import { existsSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = resolve(__dirname, '../../../../..')
const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'out',
  'build',
  '.git',
  '.expo',
  '.turbo',
  '.gradle',
  '.cxx',
  'coverage',
  'android',
  'ios',
  'native',
  'resources',
  'assets',
  'scripts',
  '__tests__'
])

const SCAN_ROOTS = [
  join(REPO_ROOT, 'packages', 'ui', 'src'),
  join(REPO_ROOT, 'apps', 'desktop', 'src', 'renderer'),
  join(REPO_ROOT, 'apps', 'mobile', 'src'),
  join(REPO_ROOT, 'apps', 'mobile', 'styles'),
  join(REPO_ROOT, 'apps', 'mobile', 'diary-editor-web', 'src')
]

const EXTRA_CSS_FILES = [join(REPO_ROOT, 'apps', 'mobile', 'global.css')]

function collectFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(ent.name)) continue
    const full = join(dir, ent.name)
    if (ent.isDirectory()) {
      collectFiles(full, out)
    } else if (/\.(?:css|tsx?)$/.test(ent.name) && !/\.(?:test|spec|d)\.tsx?$/.test(ent.name)) {
      out.push(full)
    }
  }
  return out
}

describe('CSS custom properties integrity', () => {
  it('ensures every var(--token) without fallback in CSS files is defined in theme or runtime', async () => {
    const files: string[] = []
    for (const root of SCAN_ROOTS) {
      collectFiles(root, files)
    }
    for (const extra of EXTRA_CSS_FILES) {
      if (existsSync(extra)) files.push(extra)
    }
    const definedVars = new Set<string>()
    const cssSources: Array<{ file: string; src: string }> = []

    const contents = await Promise.all(files.map((file) => readFile(file, 'utf8')))
    for (let i = 0; i < files.length; i++) {
      const file = files[i]!
      const src = contents[i]!
      const isCss = file.endsWith('.css')
      if (isCss) {
        cssSources.push({ file, src })
      }
      if (!src.includes('--')) continue
      for (const m of src.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
        definedVars.add(m[1]!)
      }
      if (!isCss && src.includes('setProperty')) {
        for (const m of src.matchAll(/setProperty\(\s*['"](--[a-zA-Z0-9_-]+)['"]/g)) {
          definedVars.add(m[1]!)
        }
      }
    }

    const undefinedUsages: string[] = []
    for (const { file: cssFile, src } of cssSources) {
      if (!src.includes('var(')) continue
      const cleanCss = src.replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of cleanCss.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)(\s*,)?/g)) {
        const varName = m[1]!
        const hasFallback = Boolean(m[2])
        if (!hasFallback && !definedVars.has(varName)) {
          const relPath = relative(REPO_ROOT, cssFile).replace(/\\/g, '/')
          undefinedUsages.push(`${relPath}: ${varName}`)
        }
      }
    }

    expect(undefinedUsages).toEqual([])
  }, 30_000)
})
