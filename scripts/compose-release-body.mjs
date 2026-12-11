#!/usr/bin/env node
/**
 * CI / 本地预览：拼装 GitHub Release 自定义正文（下载入口 + 双端中文更新说明 + 产物表）。
 *
 * 支持幂等合并：双端先后写入同一 Release 时，通过 `--existing-body` 保留已发布端的产物表，
 * 并在「本版本更新」中自动聚合两端更新说明，避免后完成的一端被吞掉或重复追加。
 *
 *   node scripts/compose-release-body.mjs --scope mobile --version 2.0.16 \
 *     --display-version 2.0.16 --repo org/repo --existing-body existing.md --output body.md
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RELEASE_ARTIFACTS_VERSIONED, maxSemver } from './release-constants.mjs'
import { renderReleaseDownloadsMarkdown } from './render-release-downloads.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs() {
  const args = process.argv.slice(2)
  const get = (flag) => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : undefined
  }
  const scope = get('--scope')
  const version = get('--version')
  const displayVersion = get('--display-version')
  const repo = get('--repo') || 'foxletters-hq/BaiShou'
  const append = get('--append') === 'true'
  const existingBodyPath = get('--existing-body')
  const output = get('--output')
  if (!scope || !version) {
    console.error(
      '用法: compose-release-body.mjs --scope mobile|desktop --version 1.2.9 [--display-version 1.2.12] [--repo org/repo] [--existing-body existing.md] [--append true|false] [--output body.md]'
    )
    process.exit(1)
  }
  return { scope, version, displayVersion, repo, append, existingBodyPath, output }
}

function readDraftNotes(scope, version, repoRoot = root) {
  if (!version) return ''
  const path = join(repoRoot, 'releases', 'notes', `${scope}-${version}.md`)
  if (!existsSync(path)) return ''
  return readFileSync(path, 'utf8').trim()
}

function readAppVersion(app, repoRoot = root) {
  const path = join(repoRoot, 'apps', app, 'src/version.json')
  if (!existsSync(path)) return ''
  return JSON.parse(readFileSync(path, 'utf8')).version || ''
}

function platformSection(scope, version) {
  const isMobile = scope === 'mobile'
  const title = isMobile ? 'Android' : 'Windows'
  const versioned = isMobile
    ? RELEASE_ARTIFACTS_VERSIONED.android(version)
    : RELEASE_ARTIFACTS_VERSIONED.windows(version)
  const alias = isMobile ? 'BaiShou-Android.apk' : 'BaiShou-Windows-Setup.exe'

  return [
    `### ${title}`,
    '',
    '| 文件 | 说明 |',
    '|------|------|',
    `| \`${versioned}\` | 带版本号归档 |`,
    `| \`${alias}\` | 固定文件名 |`,
    ''
  ].join('\n')
}

export function extractExistingPlatformVersions(existingBody = '') {
  if (!existingBody) return { desktop: null, mobile: null }
  const desktopMatch = existingBody.match(
    /`BaiShou-v([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)-Windows-Setup\.exe`/
  )
  const mobileMatch = existingBody.match(
    /`BaiShou-v([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)-Android\.apk`/
  )
  return {
    desktop: desktopMatch ? desktopMatch[1] : null,
    mobile: mobileMatch ? mobileMatch[1] : null
  }
}

function sanitizeDraftNotes(text) {
  if (!text) return ''
  return text
    .replace(/^##\s*贡献者[\s\S]*?(?=^##\s|\z)/gm, '')
    .replace(/^感谢\s+@.+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function formatPlatformNotesHeading(scope, noteVersion, displayVersion) {
  const label = scope === 'mobile' ? 'Android 移动端' : 'Windows 桌面端'
  if (noteVersion && displayVersion && noteVersion !== displayVersion) {
    return `### ${label}（v${noteVersion}）`
  }
  return `### ${label}`
}

function renderCombinedNotesSection({
  desktopNotes,
  mobileNotes,
  desktopNoteVersion,
  mobileNoteVersion,
  displayVersion
}) {
  if (!desktopNotes && !mobileNotes) return []
  if (desktopNotes && mobileNotes) {
    if (desktopNotes === mobileNotes) {
      return ['## 本版本更新', '', desktopNotes, '']
    }
    return [
      '## 本版本更新',
      '',
      formatPlatformNotesHeading('desktop', desktopNoteVersion, displayVersion),
      '',
      desktopNotes,
      '',
      formatPlatformNotesHeading('mobile', mobileNoteVersion, displayVersion),
      '',
      mobileNotes,
      ''
    ]
  }
  const single = desktopNotes || mobileNotes
  return ['## 本版本更新', '', single, '']
}

export function composeReleaseBody({
  scope,
  version,
  displayVersion,
  repo,
  append = false,
  existingBody = '',
  repoRoot = root,
  mobileAppVersion = readAppVersion('mobile', repoRoot),
  desktopAppVersion = readAppVersion('desktop', repoRoot),
  draftNotes,
  desktopDraftNotes,
  mobileDraftNotes,
  downloadsMarkdown
}) {
  const shown = displayVersion || version

  // 兼容旧版 `--append true` 无 existingBody 调用：附加本端更新说明 + 产物表，避免吞掉后发端日志
  if (append && !existingBody) {
    const scopeNotes = sanitizeDraftNotes(
      draftNotes !== undefined ? draftNotes : readDraftNotes(scope, version, repoRoot)
    )
    const parts = []
    if (scopeNotes) {
      parts.push(formatPlatformNotesHeading(scope, version, shown), '', scopeNotes, '')
    }
    parts.push(platformSection(scope, version))
    return parts.join('\n').trimEnd() + '\n'
  }

  const existingVersions = extractExistingPlatformVersions(existingBody)
  const windowsArtifactVersion = scope === 'desktop' ? version : existingVersions.desktop
  const androidArtifactVersion = scope === 'mobile' ? version : existingVersions.mobile

  const desktopNoteVersion =
    scope === 'desktop'
      ? version
      : windowsArtifactVersion || (desktopAppVersion === shown ? shown : null)
  const mobileNoteVersion =
    scope === 'mobile'
      ? version
      : androidArtifactVersion || (mobileAppVersion === shown ? shown : null)

  const resolvedDesktopNotes = sanitizeDraftNotes(
    desktopDraftNotes !== undefined
      ? desktopDraftNotes
      : scope === 'desktop' && draftNotes !== undefined
        ? draftNotes
        : readDraftNotes('desktop', desktopNoteVersion, repoRoot)
  )
  const resolvedMobileNotes = sanitizeDraftNotes(
    mobileDraftNotes !== undefined
      ? mobileDraftNotes
      : scope === 'mobile' && draftNotes !== undefined
        ? draftNotes
        : readDraftNotes('mobile', mobileNoteVersion, repoRoot)
  )

  const parts = []
  parts.push(`## 白守 v${shown}`, '')
  parts.push(
    downloadsMarkdown !== undefined
      ? downloadsMarkdown
      : renderReleaseDownloadsMarkdown({
          repo,
          mobileVersion: mobileAppVersion || version,
          desktopVersion: desktopAppVersion || version,
          displayVersion: shown
        })
  )
  parts.push(
    ...renderCombinedNotesSection({
      desktopNotes: resolvedDesktopNotes,
      mobileNotes: resolvedMobileNotes,
      desktopNoteVersion,
      mobileNoteVersion,
      displayVersion: shown
    })
  )

  if (windowsArtifactVersion) {
    parts.push(platformSection('desktop', windowsArtifactVersion))
  }
  if (androidArtifactVersion) {
    parts.push(platformSection('mobile', androidArtifactVersion))
  }

  return parts.join('\n').trimEnd() + '\n'
}

function main() {
  const { scope, version, displayVersion, repo, append, existingBodyPath, output } = parseArgs()
  const mobileAppVersion = readAppVersion('mobile')
  const desktopAppVersion = readAppVersion('desktop')
  const resolvedDisplay = displayVersion || maxSemver(mobileAppVersion, desktopAppVersion)
  const existingBody =
    existingBodyPath && existsSync(existingBodyPath) ? readFileSync(existingBodyPath, 'utf8') : ''
  const body = composeReleaseBody({
    scope,
    version,
    displayVersion: resolvedDisplay,
    repo,
    append,
    existingBody,
    mobileAppVersion,
    desktopAppVersion
  })
  if (output) {
    writeFileSync(output, body)
  } else {
    process.stdout.write(body)
  }
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main()
}
