#!/usr/bin/env node
/**
 * 公开仓（foxletters-hq/BaiShou）无历史 orphan 单快照构建与推送模块。
 *
 * 安全铁律：
 * 1. 公开仓 main 始终是 parents=[] 的单提交快照，绝不携带私有开发仓的父提交历史；
 * 2. Author / Committer 强制覆写为 Foxletters <noreply@foxletters.com>，隔绝本机私人 Git 配置；
 * 3. 公开仓分端 tag（mobile/v*、desktop/v*）一律以 lightweight tag 直接指向该 orphan 快照；
 * 4. 若公开仓当前 main 的 releases/channel.json 中某端版本高于开发仓，自动保留该端条目防止回退。
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  PUBLIC_RELEASE_AUTHOR_EMAIL,
  PUBLIC_RELEASE_AUTHOR_NAME,
  PUBLIC_REPO_SLUG,
  PUBLIC_REPO_URL,
  compareSemver
} from './release-constants.mjs'

function runGit(cwd, args, options = {}) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    input: options.input,
    env: options.env ?? process.env
  })
  if (result.status !== 0) {
    if (options.allowFail) return null
    const detail = (result.stderr || result.stdout || '').trim()
    throw new Error(`git ${args.join(' ')} 失败：${detail || `exit ${result.status}`}`)
  }
  return (result.stdout || '').trim()
}

function runGitInherit(cwd, args, options = {}) {
  const result = spawnSync('git', args, { cwd, stdio: 'inherit', env: options.env ?? process.env })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} 失败（exit ${result.status ?? 1}）`)
  }
}

/** 从 HTTPS / SSH GitHub URL 提取规范化小写 owner/repo，非 GitHub URL 返回 null */
export function normalizeGitHubRepoSlug(remoteUrl) {
  if (!remoteUrl) return null
  const trimmed = String(remoteUrl).trim().replace(/\/+$/, '')
  const match = trimmed.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/i)
  return match ? match[1].toLowerCase() : null
}

/**
 * 解析开发仓与公开仓远端地址（零本机 remote 配置依赖，支持环境变量覆盖）。
 * - BAISHOU_DEV_REMOTE：默认 origin（私有开发仓）
 * - BAISHOU_PUBLIC_REMOTE：默认 https://github.com/foxletters-hq/BaiShou.git
 */
export function resolveReleaseRemotes({ cwd, env = process.env }) {
  const originUrl = runGit(cwd, ['remote', 'get-url', 'origin'], { allowFail: true })
  const devRemote = env.BAISHOU_DEV_REMOTE?.trim() || 'origin'
  const publicRemote = env.BAISHOU_PUBLIC_REMOTE?.trim() || PUBLIC_REPO_URL

  const resolvedDevUrl =
    devRemote === 'origin'
      ? originUrl
      : runGit(cwd, ['remote', 'get-url', devRemote], { allowFail: true }) || devRemote
  const resolvedPublicUrl =
    runGit(cwd, ['remote', 'get-url', publicRemote], { allowFail: true }) || publicRemote

  const devSlug = normalizeGitHubRepoSlug(resolvedDevUrl)
  const pubSlug = normalizeGitHubRepoSlug(resolvedPublicUrl)

  if (!env.BAISHOU_DEV_REMOTE && devSlug === PUBLIC_REPO_SLUG.toLowerCase()) {
    throw new Error(
      `当前仓库 origin 指向公开仓（${resolvedDevUrl}），请在私有开发仓执行双仓发版，或显式设置 BAISHOU_DEV_REMOTE / BAISHOU_PUBLIC_REMOTE。`
    )
  }

  if (resolvedDevUrl && resolvedPublicUrl) {
    const sameSlug = devSlug && pubSlug && devSlug === pubSlug
    const sameRaw = resolvedDevUrl.trim().toLowerCase() === resolvedPublicUrl.trim().toLowerCase()
    if (sameSlug || sameRaw) {
      throw new Error(
        `开发仓与公开仓指向同一目标（${resolvedPublicUrl}），已中止以防止私有历史泄露。`
      )
    }
  }

  return {
    devRemote,
    devUrl: resolvedDevUrl || devRemote,
    publicRemote,
    publicUrl: resolvedPublicUrl
  }
}

export function buildPublicCommitMessage(displayVersion) {
  return `feat: 白守 (BaiShou) v${displayVersion} 正式发布`
}

function parseTimestampMs(raw) {
  if (!raw || typeof raw !== 'string') return 0
  const ms = Date.parse(raw)
  return Number.isFinite(ms) ? ms : 0
}

function pickNewerPlatformEntry(platform, devEntry, pubEntry, devTimeMs, pubTimeMs) {
  const devVer = typeof devEntry?.version === 'string' ? devEntry.version.trim() : ''
  const pubVer = typeof pubEntry?.version === 'string' ? pubEntry.version.trim() : ''
  if (!pubVer) return 'dev'
  if (!devVer) return 'public'

  const cmp = compareSemver(pubVer, devVer)
  if (cmp > 0) return 'public'
  if (cmp < 0) return 'dev'

  if (platform === 'android') {
    const devCode = Number(devEntry?.versionCode || 0)
    const pubCode = Number(pubEntry?.versionCode || 0)
    if (Number.isFinite(devCode) && Number.isFinite(pubCode) && devCode > 0 && pubCode > 0) {
      if (pubCode > devCode) return 'public'
      if (devCode > pubCode) return 'dev'
    }
  }

  return pubTimeMs > devTimeMs ? 'public' : 'dev'
}

/**
 * 合并公开仓当前 main 的 releases/channel.json 与开发仓 HEAD 的 releases/channel.json。
 * 目的：单端发版或 CI 完成前的空窗期内，不因开发仓 channel.json 滞后而回退另一端版本；
 * 同时保留开发仓对同版本下载协议/网关地址的主动更新（以 updatedAt 较新为准）。
 */
export function mergeChannelManifestForPublic(devRaw, publicRaw) {
  if (!devRaw?.trim()) return { content: null, preservedPlatforms: [], changedFromDev: false }
  if (!publicRaw?.trim()) return { content: devRaw, preservedPlatforms: [], changedFromDev: false }

  let devObj
  let pubObj
  try {
    devObj = JSON.parse(devRaw)
    pubObj = JSON.parse(publicRaw)
  } catch {
    return { content: devRaw, preservedPlatforms: [], changedFromDev: false }
  }

  const devTimeMs = parseTimestampMs(devObj.updatedAt)
  const pubTimeMs = parseTimestampMs(pubObj.updatedAt)
  const merged = { ...devObj }
  const preservedPlatforms = []

  for (const platform of ['android', 'windows']) {
    if (JSON.stringify(devObj[platform]) === JSON.stringify(pubObj[platform])) continue
    const choice = pickNewerPlatformEntry(
      platform,
      devObj[platform],
      pubObj[platform],
      devTimeMs,
      pubTimeMs
    )
    if (choice === 'public' && pubObj[platform]) {
      merged[platform] = pubObj[platform]
      preservedPlatforms.push(platform)
    }
  }

  if (preservedPlatforms.length === 0) {
    return { content: devRaw, preservedPlatforms: [], changedFromDev: false }
  }
  if (pubTimeMs > devTimeMs && typeof pubObj.updatedAt === 'string') {
    merged.updatedAt = pubObj.updatedAt
  }
  const content = `${JSON.stringify(merged, null, 2)}\n`
  return { content, preservedPlatforms, changedFromDev: content !== devRaw }
}

/** 从公开仓拉取当前 main 的 releases/channel.json（仅用 --no-tags，不加 --depth 以免污染本地 .git/shallow） */
export function fetchPublicChannelJson({ cwd, publicRemote }) {
  const fetched = runGit(cwd, ['fetch', '--no-tags', publicRemote, 'refs/heads/main'], {
    allowFail: true
  })
  if (fetched === null) return null
  return runGit(cwd, ['show', 'FETCH_HEAD:releases/channel.json'], { allowFail: true })
}

/** 查询公开仓已有的分端 tag（按 semver 降序），离线或公开仓为空时返回 [] */
export function listPublicPlatformTags({ cwd, publicRemote, platform }) {
  const out = runGit(cwd, ['ls-remote', '--tags', publicRemote, `refs/tags/${platform}/v*`], {
    allowFail: true
  })
  if (!out) return []

  const prefix = `refs/tags/${platform}/v`
  const tags = []
  for (const line of out.split(/\r?\n/)) {
    const ref = line.trim().split(/\s+/)[1]
    if (!ref || ref.endsWith('^{}') || !ref.startsWith(prefix)) continue
    tags.push(ref.slice('refs/tags/'.length))
  }

  return [...new Set(tags)].sort((a, b) =>
    compareSemver(b.slice(`${platform}/v`.length), a.slice(`${platform}/v`.length))
  )
}

/**
 * 基于开发仓 HEAD^{tree} 构造公开仓快照树对象：
 * - 若 channel.json 无需覆盖，直接复用 HEAD^{tree}；
 * - 若需保留公开仓更新的 channel.json，使用独立临时 GIT_INDEX_FILE 替换单个 blob，零污染本地工作区。
 */
export function buildPublicTreeSha({
  cwd,
  headRef = 'HEAD',
  mergedChannelContent,
  changedFromDev
}) {
  const headTreeSha = runGit(cwd, ['rev-parse', `${headRef}^{tree}`])
  if (!changedFromDev || !mergedChannelContent) return headTreeSha

  const tmpDir = mkdtempSync(join(tmpdir(), 'baishou-public-tree-'))
  const env = { ...process.env, GIT_INDEX_FILE: join(tmpDir, 'index') }
  try {
    runGit(cwd, ['read-tree', headTreeSha], { env })
    const blobSha = runGit(cwd, ['hash-object', '-w', '--stdin'], {
      env,
      input: mergedChannelContent
    })
    runGit(cwd, ['update-index', '--cacheinfo', `100644,${blobSha},releases/channel.json`], { env })
    return runGit(cwd, ['write-tree'], { env })
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

/** 创建无父提交（parents=[]）且强制覆写官方作者/提交者身份的公开仓快照 commit */
export function createOrphanPublicCommit({ cwd, treeSha, displayVersion, timestampIso }) {
  const message = buildPublicCommitMessage(displayVersion)
  const dateStr = timestampIso || new Date().toISOString()
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: PUBLIC_RELEASE_AUTHOR_NAME,
    GIT_AUTHOR_EMAIL: PUBLIC_RELEASE_AUTHOR_EMAIL,
    GIT_COMMITTER_NAME: PUBLIC_RELEASE_AUTHOR_NAME,
    GIT_COMMITTER_EMAIL: PUBLIC_RELEASE_AUTHOR_EMAIL,
    GIT_AUTHOR_DATE: dateStr,
    GIT_COMMITTER_DATE: dateStr
  }
  const commitSha = runGit(cwd, ['commit-tree', treeSha, '-m', message], { env })
  return { commitSha, commitMessage: message }
}

/** 推送前本地二次硬断言：确认 commit 严格无 parent 且 Author/Committer 均为官方身份 */
export function verifyOrphanCommitSafety({ cwd, commitSha }) {
  const raw = runGit(cwd, ['cat-file', '-p', commitSha])
  const headerBlock = raw.split(/\r?\n\r?\n/, 1)[0] || ''
  const headers = headerBlock.split(/\r?\n/)

  const parents = headers.filter((line) => line.startsWith('parent '))
  if (parents.length > 0) {
    throw new Error(
      `安全拦截：公开仓快照 ${commitSha} 包含父提交（${parents.join(', ')}），已中止推送！`
    )
  }

  const expectedIdentity = `${PUBLIC_RELEASE_AUTHOR_NAME} <${PUBLIC_RELEASE_AUTHOR_EMAIL}> `
  const authorLine = headers.find((line) => line.startsWith('author ')) || ''
  const committerLine = headers.find((line) => line.startsWith('committer ')) || ''
  if (!authorLine.startsWith(`author ${expectedIdentity}`)) {
    throw new Error(`安全拦截：公开仓快照 Author 异常（${authorLine}），已中止推送！`)
  }
  if (!committerLine.startsWith(`committer ${expectedIdentity}`)) {
    throw new Error(`安全拦截：公开仓快照 Committer 异常（${committerLine}），已中止推送！`)
  }

  const treeLine = headers.find((line) => line.startsWith('tree ')) || ''
  return {
    tree: treeLine.slice('tree '.length).trim(),
    author: authorLine.slice('author '.length).trim(),
    committer: committerLine.slice('committer '.length).trim(),
    parents: []
  }
}

/**
 * 构建并推送公开仓无历史 orphan 快照与分端 lightweight tags：
 * 1. 先强制更新公开仓 refs/heads/main（确保 CI 校验 tag commit 位于 origin/main 必过）；
 * 2. 再推送指向该 orphan commit 的分端 lightweight tags（触发 Build & Release）。
 */
export function publishPublicSnapshot({
  cwd,
  publicRemote,
  tags,
  displayVersion,
  headRef = 'HEAD',
  timestampIso,
  logger = console
}) {
  const devChannelRaw = runGit(cwd, ['show', `${headRef}:releases/channel.json`], {
    allowFail: true
  })
  const pubChannelRaw = fetchPublicChannelJson({ cwd, publicRemote })
  const mergedChannel = mergeChannelManifestForPublic(devChannelRaw, pubChannelRaw)

  if (mergedChannel.preservedPlatforms.length > 0) {
    logger.log(
      `   ↳ 已保留公开仓较新的 releases/channel.json 平台条目：${mergedChannel.preservedPlatforms.join(', ')}`
    )
  }

  const treeSha = buildPublicTreeSha({
    cwd,
    headRef,
    mergedChannelContent: mergedChannel.content,
    changedFromDev: mergedChannel.changedFromDev
  })
  const { commitSha, commitMessage } = createOrphanPublicCommit({
    cwd,
    treeSha,
    displayVersion,
    timestampIso
  })
  verifyOrphanCommitSafety({ cwd, commitSha })
  logger.log(`   ↳ 已生成无历史快照 ${commitSha.slice(0, 8)}（parents=[]，身份校验通过）`)

  runGitInherit(cwd, ['push', '--force', publicRemote, `${commitSha}:refs/heads/main`])
  for (const item of tags) {
    runGitInherit(cwd, ['push', '--force', publicRemote, `${commitSha}:refs/tags/${item.tag}`])
  }

  return {
    commitSha,
    treeSha,
    commitMessage,
    preservedPlatforms: mergedChannel.preservedPlatforms,
    pushedTags: tags.map((item) => item.tag)
  }
}
