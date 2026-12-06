#!/usr/bin/env node
/**
 * 白守（BaiShou）隐私、用户数据与密钥防泄露门禁 CLI 入口（零外部依赖，跨平台）。
 *
 * 用法：
 *   node scripts/check-privacy-leak.mjs --all                           # 日常扫描（error 阻断，warn 仅提示放行）
 *   node scripts/check-privacy-leak.mjs --all --check-commits --strict  # 发版严格模式（error + warn 均硬阻断）
 *   node scripts/check-privacy-leak.mjs --staged                        # 扫描 Git 暂存区（pre-commit 钩子）
 *   node scripts/check-privacy-leak.mjs --commit-msg <file>             # 校验本次提交说明（commit-msg 钩子）
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SKIP_CONTENT_PATHS } from './privacy-leak-rules.mjs'
import {
  checkForbiddenFilePath,
  loadLocalBlocklist,
  scanContentForPrivacyLeaks
} from './privacy-leak-scanner.mjs'

export { checkForbiddenFilePath, loadLocalBlocklist, scanContentForPrivacyLeaks }

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))

const BINARY_EXTENSIONS = new Set(
  [
    '.png,.jpg,.jpeg,.gif,.webp,.bmp,.ico,.icns,.svgz',
    '.woff,.woff2,.ttf,.otf,.eot',
    '.mp3,.wav,.ogg,.m4a,.mp4,.webm',
    '.pdf,.zip,.gz,.tar,.tgz,.7z,.rar',
    '.node,.dll,.so,.dylib,.exe,.msi,.dmg,.apk,.aab,.ipa,.jar,.aar,.class,.wasm,.bin'
  ]
    .join(',')
    .split(',')
)

export function getGitRoot(cwd = SCRIPT_DIR) {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd,
    encoding: 'utf8'
  }).trim()
}

function listFilesToScan(repoRoot, mode) {
  if (mode === 'staged') {
    const out = execFileSync(
      'git',
      ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'],
      { cwd: repoRoot, encoding: 'utf8' }
    )
    return out.split('\0').filter(Boolean)
  }
  const out = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  })
  return out.split('\0').filter(Boolean)
}

/**
 * 解析近期提交扫描区间：
 * - 若最新 Tag 未指向 HEAD，扫描 `<tag>..HEAD`；
 * - 若最新 Tag 恰好指向 HEAD（如刚打发版 Tag 触发 release.yml），向 `HEAD^` 回溯前序 Tag；
 * - 若无前序 Tag，兜底扫描 `HEAD~20..HEAD`（总提交不足 20 条时扫 `HEAD`），绝不退化为 0 条提交。
 * @param {string} repoRoot
 * @returns {string | null}
 */
export function resolveCommitScanRange(repoRoot) {
  const runGit = (args) =>
    execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()

  let headSha = ''
  try {
    headSha = runGit(['rev-parse', 'HEAD'])
  } catch {
    return null
  }

  let baseTag = ''
  try {
    const latestTag = runGit(['describe', '--tags', '--abbrev=0'])
    if (latestTag) {
      const tagCommit = runGit(['rev-parse', `${latestTag}^{commit}`])
      if (tagCommit === headSha) {
        try {
          const prevTag = runGit(['describe', '--tags', '--abbrev=0', 'HEAD^'])
          if (prevTag) {
            const prevTagCommit = runGit(['rev-parse', `${prevTag}^{commit}`])
            if (prevTagCommit && prevTagCommit !== headSha) {
              baseTag = prevTag
            }
          }
        } catch {
          // 无前序 Tag 或单提交仓库，走下方兜底逻辑
        }
      } else {
        baseTag = latestTag
      }
    }
  } catch {
    // 仓库尚未打过任何 Tag，走下方兜底逻辑
  }

  if (baseTag) return `${baseTag}..HEAD`

  try {
    const count = Number(runGit(['rev-list', '--count', 'HEAD']))
    return Number.isFinite(count) && count > 20 ? 'HEAD~20..HEAD' : 'HEAD'
  } catch {
    return null
  }
}

export function listRecentCommitMessages(repoRoot) {
  const range = resolveCommitScanRange(repoRoot)
  if (!range) return []

  try {
    const raw = execFileSync('git', ['log', range, '--format=%h%x1f%B%x1e'], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024
    })
    return raw
      .split('\x1e')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const [hash, body = ''] = entry.split('\x1f')
        return { hash: hash || 'HEAD', body }
      })
  } catch {
    return []
  }
}

/**
 * 按双档严重级别与 `--strict` 参数汇总阻断与告警结果。
 * @param {Array<{ location: string, rule: string, severity?: 'error' | 'warn', detail: string }>} violations
 * @param {{ strict?: boolean }} [options]
 */
export function evaluatePrivacyViolations(violations, options = {}) {
  const strict = Boolean(options.strict)
  const errors = violations.filter((v) => v.severity !== 'warn')
  const warnings = violations.filter((v) => v.severity === 'warn')
  const blocking = strict ? violations : errors
  return {
    errors,
    warnings,
    blocking,
    shouldFail: blocking.length > 0
  }
}

function printWarningSummary(warnings) {
  if (warnings.length === 0) return
  console.warn(
    `\n⚠️ [隐私门禁提示] 共检测到 ${warnings.length} 处低风险提示项（日常模式已放行，公开发版 --strict 将拦截）：\n`
  )
  for (const w of warnings.slice(0, 20)) {
    console.warn(`  - [WARN:${w.rule}] ${w.location}\n      ↳ ${w.detail}`)
  }
  if (warnings.length > 20) {
    console.warn(`  ... 其余 ${warnings.length - 20} 项提示已省略`)
  }
}

function main() {
  const args = process.argv.slice(2)
  const strict = args.includes('--strict')
  const repoIdx = args.indexOf('--repo')
  const repoRoot =
    repoIdx >= 0 && args[repoIdx + 1] ? getGitRoot(resolve(args[repoIdx + 1])) : getGitRoot()
  const localTerms = loadLocalBlocklist(repoRoot)

  const commitMsgIdx = args.indexOf('--commit-msg')
  if (commitMsgIdx >= 0) {
    const msgFile = args[commitMsgIdx + 1]
    if (!msgFile) return
    const resolvedMsgFile = existsSync(msgFile) ? msgFile : join(repoRoot, msgFile)
    if (!existsSync(resolvedMsgFile)) return
    const text = readFileSync(resolvedMsgFile, 'utf8')
    const issues = scanContentForPrivacyLeaks('COMMIT_MSG', text, localTerms)
    const { blocking, warnings, shouldFail } = evaluatePrivacyViolations(issues, { strict })
    if (shouldFail) {
      console.error('\n❌ [隐私防泄露门禁拦截] 提交说明存在敏感信息：\n')
      for (const issue of blocking) {
        const tag = issue.severity === 'warn' ? 'WARN→STRICT' : 'ERROR'
        console.error(`  - [${tag}:${issue.rule}] ${issue.location}: ${issue.detail}`)
      }
      console.error('\n请清理提交说明中的真实个人信息/路径/密钥后再提交。\n')
      process.exit(1)
    }
    printWarningSummary(warnings)
    return
  }

  const mode = args.includes('--staged') ? 'staged' : 'all'
  const checkCommits = args.includes('--check-commits')
  const files = listFilesToScan(repoRoot, mode)
  const violations = []

  for (const relPath of files) {
    const forbiddenReason = checkForbiddenFilePath(relPath)
    if (forbiddenReason) {
      violations.push({
        location: relPath,
        rule: 'forbidden-file',
        severity: 'error',
        detail: forbiddenReason
      })
      continue
    }

    const ext = extname(relPath).toLowerCase()
    if (BINARY_EXTENSIONS.has(ext) || SKIP_CONTENT_PATHS.has(relPath)) continue

    const fullPath = join(repoRoot, relPath)
    if (!existsSync(fullPath)) continue
    let stat
    try {
      stat = statSync(fullPath)
    } catch {
      continue
    }
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue

    let content
    try {
      content = readFileSync(fullPath, 'utf8')
    } catch {
      continue
    }
    if (content.includes('\0')) continue

    violations.push(...scanContentForPrivacyLeaks(relPath, content, localTerms))
  }

  let scannedCommits = 0
  if (checkCommits) {
    const commits = listRecentCommitMessages(repoRoot)
    scannedCommits = commits.length
    for (const c of commits) {
      violations.push(...scanContentForPrivacyLeaks(`commit:${c.hash}`, c.body, localTerms))
    }
  }

  const { blocking, warnings, shouldFail } = evaluatePrivacyViolations(violations, { strict })

  if (shouldFail) {
    const modeLabel = strict ? '（--strict 严格模式）' : ''
    console.error(`\n❌ [隐私防泄露门禁失败]${modeLabel} 共检测到 ${blocking.length} 处阻断项：\n`)
    for (const v of blocking.slice(0, 50)) {
      const level = v.severity === 'warn' ? 'WARN→STRICT' : 'ERROR'
      console.error(`  - [${level}:${v.rule}] ${v.location}\n      ↳ ${v.detail}`)
    }
    if (blocking.length > 50) {
      console.error(`  ... 其余 ${blocking.length - 50} 项已省略`)
    }
    console.error(
      '\n若确认某行仅为脱敏测试样例且不含任何真实隐私，可在该行末尾追加注释 `privacy-allow: <原因>`。\n'
    )
    process.exit(1)
  }

  printWarningSummary(warnings)

  const blocklistNote =
    localTerms.length > 0
      ? `（含本机私有黑名单 ${localTerms.length} 条）`
      : '（提示：可参考 .privacy-blocklist.example 在本机创建 .privacy-blocklist.local 增强个人隐私防护）'
  const commitNote = checkCommits ? `及 ${scannedCommits} 条近期提交说明` : ''
  const strictNote = strict ? ' [strict]' : ''
  console.log(
    `✅ [隐私防泄露门禁通过]${strictNote} 已扫描 ${files.length} 个${mode === 'staged' ? '暂存' : '跟踪'}文件${commitNote}${blocklistNote}。`
  )
}

const isEntry =
  process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])
if (isEntry) {
  main()
}
