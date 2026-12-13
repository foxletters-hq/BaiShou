#!/usr/bin/env node
/**
 * 把方案片段注入白守主题外壳，生成可直接在浏览器打开的单文件 HTML。
 * 主题变量实时读取仓库内 packages/ui/src/theme/css-variables.css，保证原型与真实主题一致。
 *
 *   node build-mockup.mjs --body <片段.html> --out <输出.html> [--title "方案标题"]
 *
 * 需在白守仓库内（任意子目录）执行；输出文件请放在仓库外（会话 artifact 目录或系统临时目录）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const TOKENS_REL = 'packages/ui/src/theme/css-variables.css'
const here = dirname(fileURLToPath(import.meta.url))

function readArg(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function findRepoRoot(start) {
  let dir = resolve(start)
  for (;;) {
    if (existsSync(join(dir, TOKENS_REL))) return dir
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function escapeHtml(text) {
  return text.replace(
    /[&<>"]/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]
  )
}

const bodyPath = readArg('--body')
const outPath = readArg('--out')
const title = readArg('--title') || '白守 UI 方案对比'

if (!bodyPath || !outPath) {
  console.error(
    '用法: node build-mockup.mjs --body <片段.html> --out <输出.html> [--title "方案标题"]'
  )
  process.exit(1)
}

const repoRoot = findRepoRoot(process.cwd()) ?? findRepoRoot(here)
if (!repoRoot) {
  console.error(`未找到 ${TOKENS_REL}，请在白守仓库目录内执行。`)
  process.exit(1)
}

const outAbs = resolve(outPath)
if (outAbs.startsWith(repoRoot + '/') || outAbs.startsWith(repoRoot + '\\')) {
  console.error(
    '输出路径位于仓库内，请改为会话 artifact 目录或系统临时目录，避免原型文件混入提交。'
  )
  process.exit(1)
}

// 去掉相对路径 @import（单文件 HTML 中无法解析），只保留变量与基础样式
const tokens = readFileSync(join(repoRoot, TOKENS_REL), 'utf8').replace(/^@import[^\n]*\n/gm, '')
const body = readFileSync(resolve(bodyPath), 'utf8')
const shell = readFileSync(join(here, '..', 'template.html'), 'utf8')

const html = shell
  .replaceAll('__TITLE__', () => escapeHtml(title))
  .replace('/*__THEME_TOKENS__*/', () => tokens)
  .replace('<!--__BODY__-->', () => body)

mkdirSync(dirname(outAbs), { recursive: true })
writeFileSync(outAbs, html)
console.log(`已生成：${outAbs}`)
