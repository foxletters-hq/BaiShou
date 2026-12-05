import { existsSync, readdirSync, readFileSync } from 'node:fs'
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
  'coverage'
])

function collectFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(ent.name)) continue
    const full = join(dir, ent.name)
    if (ent.isDirectory()) {
      collectFiles(full, out)
    } else if (/\.(?:css|tsx?)$/.test(ent.name)) {
      out.push(full)
    }
  }
  return out
}

describe('CSS custom properties integrity', () => {
  it('ensures every var(--token) without fallback in CSS files is defined in theme or runtime', () => {
    const files = [
      ...collectFiles(join(REPO_ROOT, 'packages')),
      ...collectFiles(join(REPO_ROOT, 'apps'))
    ]
    const definedVars = new Set<string>()
    const cssFiles: string[] = []

    for (const file of files) {
      const src = readFileSync(file, 'utf8')
      for (const m of src.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
        definedVars.add(m[1]!)
      }
      for (const m of src.matchAll(/setProperty\(\s*['"](--[a-zA-Z0-9_-]+)['"]/g)) {
        definedVars.add(m[1]!)
      }
      if (file.endsWith('.css')) {
        cssFiles.push(file)
      }
    }

    const undefinedUsages: string[] = []
    for (const cssFile of cssFiles) {
      const cleanCss = readFileSync(cssFile, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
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
  }, 60_000)
})
