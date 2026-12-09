#!/usr/bin/env node
/**
 * 双仓分端发版打 tag（合并到 main 并确认更新日志后执行）：
 *
 *   pnpm release:tag mobile                 # 预演（dry-run）：全量前置校验 + 展示自上次公开版以来的新增提交
 *   pnpm release:tag desktop                # 预演 Windows 发版
 *   pnpm release:tag all                    # 预演双端同版本齐发
 *   pnpm release:tag all --push             # 正式双仓发版：同步开发仓 main+tag + 公开仓无历史快照 main+tag（触发 CI）
 *   pnpm release:tag all --push --dev-only  # 仅同步开发仓 main+tag（不推公开仓、不触发公开发版 CI）
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import {
  PUBLIC_RELEASE_AUTHOR_EMAIL,
  PUBLIC_RELEASE_AUTHOR_NAME,
  PUBLIC_REPO_SLUG,
  maxSemver
} from './release-constants.mjs'
import {
  buildPublicCommitMessage,
  listPublicPlatformTags,
  publishPublicSnapshot,
  resolveReleaseRemotes
} from './publish-public.mjs'
import { resolvePreviousPlatformTag } from './release-tags.mjs'

const defaultRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

const PLATFORMS = {
  mobile: { app: 'mobile', tagPrefix: 'mobile/v', label: 'Android' },
  desktop: { app: 'desktop', tagPrefix: 'desktop/v', label: 'Windows' }
}

const KNOWN_FLAGS = new Set(['--push', '--dev-only'])

export function parseReleaseTagArgs(argv = process.argv.slice(2)) {
  const unknownFlags = argv.filter((arg) => arg.startsWith('-') && !KNOWN_FLAGS.has(arg))
  if (unknownFlags.length > 0) {
    throw new Error(
      `未知参数：${unknownFlags.join(', ')}。支持参数：mobile | desktop | all [--push] [--dev-only]`
    )
  }
  const push = argv.includes('--push')
  const devOnly = argv.includes('--dev-only')
  const positional = argv.filter((arg) => !arg.startsWith('-'))
  if (positional.length > 1) {
    throw new Error(`一次只接受一个平台参数，收到：${positional.join(', ')}`)
  }
  const platformArg = positional[0] || 'mobile'
  if (platformArg !== 'all' && !PLATFORMS[platformArg]) {
    throw new Error(`未知平台 "${platformArg}"，请使用 mobile | desktop | all`)
  }
  return { platformArg, push, devOnly }
}

function readVersion(repoRoot, app) {
  const path = join(repoRoot, 'apps', app, 'src/version.json')
  return JSON.parse(readFileSync(path, 'utf8'))
}

function runInherit(cwd, cmd, cmdArgs) {
  const result = spawnSync(cmd, cmdArgs, { cwd, stdio: 'inherit', shell: false })
  if (result.status !== 0) {
    throw new Error(`命令执行失败：${cmd} ${cmdArgs.join(' ')}（exit ${result.status ?? 1}）`)
  }
}

function gitCapture(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) return ''
  return (result.stdout || '').trim()
}

export function validateReleaseNotesFile(repoRoot, platform, version) {
  const relPath = `releases/notes/${platform}-${version}.md`
  const absPath = join(repoRoot, relPath)
  if (!existsSync(absPath)) {
    throw new Error(`缺少发版说明文件：${relPath}，请先撰写中文更新日志并提交后再发版。`)
  }
  const content = readFileSync(absPath, 'utf8').trim()
  if (!content) {
    throw new Error(`发版说明文件为空：${relPath}，请填写面向用户的中文更新亮点。`)
  }
  return { relPath, content }
}

function hasLocalRef(cwd, ref) {
  const res = spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], {
    cwd,
    stdio: 'ignore'
  })
  return res.status === 0
}

/**
 * 解析用于审计“自上一公开版本以来新增 commit”的基线 tag：
 * 1. 优先查询公开仓当前已发布的最新非当前版本分端 tag，并在本地开发仓查找同名 tag；
 * 2. 若离线或本地无对应 tag，则回退到本地开发仓上一分端 tag。
 */
export function resolveAuditBaselineTag({ cwd, publicRemote, platform, version }) {
  const currentTag = `${platform}/v${version}`
  const publicTags = listPublicPlatformTags({ cwd, publicRemote, platform })
  for (const tag of publicTags) {
    if (tag === currentTag) continue
    if (hasLocalRef(cwd, `refs/tags/${tag}`)) {
      return { tag, source: 'public' }
    }
  }
  const localPrev = resolvePreviousPlatformTag(platform, version, cwd)
  if (localPrev && hasLocalRef(cwd, `refs/tags/${localPrev}`)) {
    return { tag: localPrev, source: 'local' }
  }
  return { tag: null, source: 'none' }
}

export function collectCommitsSinceTag(cwd, baseTag) {
  const range = baseTag ? `${baseTag}..HEAD` : 'HEAD'
  const out = gitCapture(cwd, ['log', range, '--no-merges', '--oneline'])
  return out ? out.split(/\r?\n/).filter(Boolean) : []
}

function resolveTargets(platformArg) {
  if (platformArg === 'all') {
    return [PLATFORMS.mobile, PLATFORMS.desktop]
  }
  return [PLATFORMS[platformArg]]
}

export function runReleaseTag({
  cwd = defaultRoot,
  argv = process.argv.slice(2),
  env = process.env,
  logger = console,
  skipRepoGates = false
} = {}) {
  const { platformArg, push, devOnly } = parseReleaseTagArgs(argv)
  const targets = resolveTargets(platformArg)

  if (platformArg === 'all') {
    const mobileVer = readVersion(cwd, 'mobile').version
    const desktopVer = readVersion(cwd, 'desktop').version
    if (mobileVer !== desktopVer) {
      throw new Error(
        `两端版本不同（mobile ${mobileVer} / desktop ${desktopVer}），请分别执行：pnpm release:tag mobile --push 或 pnpm release:tag desktop --push`
      )
    }
  }

  const currentBranch = gitCapture(cwd, ['symbolic-ref', '--short', 'HEAD'])
  if (currentBranch !== 'main') {
    throw new Error(
      `发版必须在 main 分支执行（当前分支：${currentBranch || '(detached HEAD)'}），请先切换并同步至 main。`
    )
  }

  const dirtyStatus = gitCapture(cwd, ['status', '--porcelain'])
  if (dirtyStatus) {
    throw new Error(`发版打 tag 前工作区必须保持干净，检测到未提交或未忽略文件：\n${dirtyStatus}`)
  }

  if (!skipRepoGates) {
    logger.log('\n🔄 执行生成物与版本号一致性校验（pnpm sync:check）…')
    runInherit(cwd, process.execPath, [join(cwd, 'scripts/sync-all.mjs'), '--check'])

    logger.log('\n🛡️  执行发版前隐私、用户数据与密钥防泄露门禁（含提交说明扫描，严格模式）…')
    runInherit(cwd, process.execPath, [
      join(cwd, 'scripts/check-privacy-leak.mjs'),
      '--all',
      '--check-commits',
      '--strict'
    ])
  }

  const remotes = resolveReleaseRemotes({ cwd, env })

  const tags = targets.map((t) => {
    const manifest = readVersion(cwd, t.app)
    const notes = validateReleaseNotesFile(cwd, t.app, manifest.version)
    return {
      ...t,
      version: manifest.version,
      tag: `${t.tagPrefix}${manifest.version}`,
      notesPath: notes.relPath,
      notesContent: notes.content
    }
  })

  const displayVersion = maxSemver(...tags.map((item) => item.version))
  const headSha = gitCapture(cwd, ['rev-parse', 'HEAD'])
  const publicCommitMsg = buildPublicCommitMessage(displayVersion)

  logger.log('\n✅ 发版前置校验全部通过，待发布清单：')
  for (const item of tags) {
    logger.log(`   - ${item.label}: v${item.version} → ${item.tag}（日志：${item.notesPath}）`)
  }
  logger.log(`   - 开发仓目标：${remotes.devRemote}（${remotes.devUrl}）@ ${headSha.slice(0, 8)}`)
  if (devOnly) {
    logger.log('   - 公开仓目标：已通过 --dev-only 跳过（仅推送开发仓，不触发公开发版 CI）')
  } else {
    logger.log(`   - 公开仓目标：${remotes.publicUrl}`)
    logger.log(
      `   - 公开仓快照：parents=[] | ${PUBLIC_RELEASE_AUTHOR_NAME} <${PUBLIC_RELEASE_AUTHOR_EMAIL}> | ${publicCommitMsg}`
    )
  }

  logger.log('\n📝 本次对外发布的 Release Notes 复核：')
  for (const item of tags) {
    logger.log(`\n  [${item.notesPath}]`)
    for (const line of item.notesContent.split(/\r?\n/)) {
      logger.log(`    ${line}`)
    }
  }

  const seenAuditRanges = new Set()
  logger.log('\n🔍 自上一公开版本以来开发仓新增提交（请确认无未打算公开的半成品特性）：')
  for (const item of tags) {
    const baseline = resolveAuditBaselineTag({
      cwd,
      publicRemote: remotes.publicRemote,
      platform: item.app,
      version: item.version
    })
    const key = baseline.tag || '__root__'
    if (seenAuditRanges.has(key)) continue
    seenAuditRanges.add(key)

    const commits = collectCommitsSinceTag(cwd, baseline.tag)
    const sourceLabel =
      baseline.source === 'public'
        ? '公开仓上一版'
        : baseline.source === 'local'
          ? '本地上一版'
          : '仓库起点'
    logger.log(
      `   基线 ${baseline.tag || '(初始提交)'}（${sourceLabel}）..HEAD，共 ${commits.length} 条非合并提交：`
    )
    for (const line of commits.slice(0, 30)) {
      logger.log(`     ${line}`)
    }
    if (commits.length > 30) {
      logger.log(`     ... 其余 ${commits.length - 30} 条已省略`)
    }
  }

  if (!push) {
    logger.log('\nℹ️  当前为预演模式（dry-run），未创建 tag 也未推送任何仓库。')
    logger.log('   核对无误后执行：')
    logger.log(
      `     pnpm release:tag ${platformArg} --push            # 正式双仓发版并触发公开仓 CI`
    )
    logger.log(`     pnpm release:tag ${platformArg} --push --dev-only # 仅同步开发仓备份\n`)
    return {
      mode: 'dry-run',
      devHeadSha: headSha,
      tags: tags.map((item) => item.tag),
      publicResult: null
    }
  }

  logger.log('\n🚀 [1/2] 同步开发仓 main 与开发仓分端 tag…')
  runInherit(cwd, 'git', ['push', remotes.devRemote, 'HEAD:refs/heads/main'])
  for (const item of tags) {
    runInherit(cwd, 'git', ['tag', '-f', item.tag, 'HEAD'])
    runInherit(cwd, 'git', ['push', '-f', remotes.devRemote, `refs/tags/${item.tag}`])
    logger.log(`   ✓ 开发仓 ${item.tag} -> ${headSha.slice(0, 8)}`)
  }

  let publicResult = null
  if (devOnly) {
    logger.log('\n✅ 已完成开发仓同步（--dev-only，未推送公开仓，未触发 Build & Release）。\n')
  } else {
    logger.log('\n🌐 [2/2] 同步公开仓无历史 orphan 快照与公开仓分端 tag…')
    publicResult = publishPublicSnapshot({
      cwd,
      publicRemote: remotes.publicRemote,
      tags,
      displayVersion,
      headRef: 'HEAD',
      logger
    })
    for (const tag of publicResult.pushedTags) {
      logger.log(`   ✓ 公开仓 ${tag} -> ${publicResult.commitSha.slice(0, 8)} (parents=[])`)
    }
    logger.log(
      `\n✅ 双仓同步与发版触发完成！请查看公开仓 Actions：https://github.com/${PUBLIC_REPO_SLUG}/actions\n`
    )
  }

  return {
    mode: devOnly ? 'dev-only' : 'dual-push',
    devHeadSha: headSha,
    tags: tags.map((item) => item.tag),
    publicResult
  }
}

const isEntry =
  process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])
if (isEntry) {
  try {
    runReleaseTag()
  } catch (error) {
    console.error(`\n❌ ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
