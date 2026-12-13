import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

interface ComposeReleaseBodyModule {
  extractExistingPlatformVersions: (existingBody?: string) => {
    desktop: string | null
    mobile: string | null
  }
  composeReleaseBody: (opts: {
    scope: 'mobile' | 'desktop'
    version: string
    displayVersion?: string
    repo?: string
    append?: boolean
    existingBody?: string
    repoRoot?: string
    mobileAppVersion?: string
    desktopAppVersion?: string
    draftNotes?: string
    desktopDraftNotes?: string
    mobileDraftNotes?: string
    downloadsMarkdown?: string
  }) => string
}

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../..')
let mod: ComposeReleaseBodyModule
const tempDirs: string[] = []

function makeTempRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'baishou-compose-body-'))
  tempDirs.push(dir)
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content, 'utf8')
  }
  return dir
}

beforeAll(async () => {
  const url = pathToFileURL(join(repoRoot, 'scripts/compose-release-body.mjs')).href
  mod = (await import(url)) as ComposeReleaseBodyModule
})

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('compose-release-body dual-platform merge & idempotency', () => {
  const stubDownloads = '## 各平台最新下载\n\n[下载入口]\n'

  it('includes both Windows and Android notes regardless of which platform finishes first, and stays idempotent on retry', () => {
    const dir = makeTempRepo({
      'apps/desktop/src/version.json': JSON.stringify({ version: '2.0.16' }),
      'apps/mobile/src/version.json': JSON.stringify({ version: '2.0.16', versionCode: 216 }),
      'releases/notes/desktop-2.0.16.md': '- 桌面端字体 8 档与气泡字号统一\n',
      'releases/notes/mobile-2.0.16.md':
        '- 移动端修复云同步后新增自定义供应商清空旧配置\n- 移动端修复流式结束后气泡悬顶留白\n'
    })

    // 路径 A：Windows 先编完创建 Release，Android 后编完携带 existingBody 合并更新
    const winFirst = mod.composeReleaseBody({
      scope: 'desktop',
      version: '2.0.16',
      displayVersion: '2.0.16',
      repoRoot: dir,
      downloadsMarkdown: stubDownloads
    })
    expect(winFirst).toContain('### Windows 桌面端')
    expect(winFirst).toContain('桌面端字体 8 档与气泡字号统一')
    expect(winFirst).toContain('### Android 移动端')
    expect(winFirst).toContain('移动端修复云同步后新增自定义供应商清空旧配置')
    expect(winFirst).toContain('### Windows')
    expect(winFirst).not.toContain('### Android\n')

    const afterAndroid = mod.composeReleaseBody({
      scope: 'mobile',
      version: '2.0.16',
      displayVersion: '2.0.16',
      existingBody: winFirst,
      repoRoot: dir,
      downloadsMarkdown: stubDownloads
    })
    expect(afterAndroid).toContain('### Windows 桌面端')
    expect(afterAndroid).toContain('### Android 移动端')
    expect(afterAndroid).toContain('`BaiShou-v2.0.16-Windows-Setup.exe`')
    expect(afterAndroid).toContain('`BaiShou-v2.0.16-Android.apk`')

    // 路径 B：Android 先编完，Windows 后编完，最终产物正文完全一致
    const androidFirst = mod.composeReleaseBody({
      scope: 'mobile',
      version: '2.0.16',
      displayVersion: '2.0.16',
      repoRoot: dir,
      downloadsMarkdown: stubDownloads
    })
    const afterWin = mod.composeReleaseBody({
      scope: 'desktop',
      version: '2.0.16',
      displayVersion: '2.0.16',
      existingBody: androidFirst,
      repoRoot: dir,
      downloadsMarkdown: stubDownloads
    })
    expect(afterWin).toBe(afterAndroid)

    // 重跑任意一端 Job 必须 100% 幂等，不重复追加产物表或更新说明
    const retriedAndroid = mod.composeReleaseBody({
      scope: 'mobile',
      version: '2.0.16',
      displayVersion: '2.0.16',
      existingBody: afterAndroid,
      repoRoot: dir,
      downloadsMarkdown: stubDownloads
    })
    expect(retriedAndroid).toBe(afterAndroid)
  })

  it('renders single-platform notes cleanly without redundant platform subheadings', () => {
    const dir = makeTempRepo({
      'apps/desktop/src/version.json': JSON.stringify({ version: '2.0.15' }),
      'apps/mobile/src/version.json': JSON.stringify({ version: '2.0.16', versionCode: 216 }),
      'releases/notes/desktop-2.0.15.md': '- 上一版桌面更新\n',
      'releases/notes/mobile-2.0.16.md': '- 仅移动端热修复\n'
    })

    const body = mod.composeReleaseBody({
      scope: 'mobile',
      version: '2.0.16',
      displayVersion: '2.0.16',
      repoRoot: dir,
      downloadsMarkdown: stubDownloads
    })

    expect(body).toContain('## 本版本更新\n\n- 仅移动端热修复')
    expect(body).not.toContain('### Windows 桌面端')
    expect(body).not.toContain('### Android 移动端')
    expect(body).not.toContain('上一版桌面更新')
    expect(body).toContain('`BaiShou-v2.0.16-Android.apk`')
    expect(body).not.toContain('Windows-Setup.exe')
  })

  it('merges staggered same-version release and lower-version mobile hotfix onto a higher-version Release', () => {
    const dirDay1 = makeTempRepo({
      'apps/desktop/src/version.json': JSON.stringify({ version: '2.0.17' }),
      'apps/mobile/src/version.json': JSON.stringify({ version: '2.0.15', versionCode: 215 }),
      'releases/notes/desktop-2.0.17.md': '- 桌面端 2.0.17 新特性\n'
    })
    const day1Body = mod.composeReleaseBody({
      scope: 'desktop',
      version: '2.0.17',
      displayVersion: '2.0.17',
      repoRoot: dirDay1,
      downloadsMarkdown: stubDownloads
    })
    expect(day1Body).toContain('- 桌面端 2.0.17 新特性')
    expect(day1Body).not.toContain('### Android')

    const dirDay2 = makeTempRepo({
      'apps/desktop/src/version.json': JSON.stringify({ version: '2.0.17' }),
      'apps/mobile/src/version.json': JSON.stringify({ version: '2.0.16', versionCode: 216 }),
      'releases/notes/desktop-2.0.17.md': '- 桌面端 2.0.17 新特性\n',
      'releases/notes/mobile-2.0.16.md': '- 移动端 2.0.16 专项修复\n'
    })
    const day2Body = mod.composeReleaseBody({
      scope: 'mobile',
      version: '2.0.16',
      displayVersion: '2.0.17',
      existingBody: day1Body,
      repoRoot: dirDay2,
      downloadsMarkdown: stubDownloads
    })

    expect(day2Body).toContain('## 白守 v2.0.17')
    expect(day2Body).toContain('### Windows 桌面端\n\n- 桌面端 2.0.17 新特性')
    expect(day2Body).toContain('### Android 移动端（v2.0.16）\n\n- 移动端 2.0.16 专项修复')
    expect(day2Body).toContain('`BaiShou-v2.0.17-Windows-Setup.exe`')
    expect(day2Body).toContain('`BaiShou-v2.0.16-Android.apk`')
  })

  it('collapses identical dual-platform notes and keeps notes in legacy append mode without existingBody', () => {
    const dir = makeTempRepo({
      'apps/desktop/src/version.json': JSON.stringify({ version: '2.0.16' }),
      'apps/mobile/src/version.json': JSON.stringify({ version: '2.0.16', versionCode: 216 }),
      'releases/notes/desktop-2.0.16.md': '- 双端通用修复\n',
      'releases/notes/mobile-2.0.16.md': '- 双端通用修复\n'
    })

    const collapsed = mod.composeReleaseBody({
      scope: 'desktop',
      version: '2.0.16',
      displayVersion: '2.0.16',
      repoRoot: dir,
      downloadsMarkdown: stubDownloads
    })
    expect(collapsed).toContain('## 本版本更新\n\n- 双端通用修复')
    expect(collapsed).not.toContain('### Windows 桌面端')

    const legacyAppend = mod.composeReleaseBody({
      scope: 'mobile',
      version: '2.0.16',
      displayVersion: '2.0.16',
      append: true,
      repoRoot: dir
    })
    expect(legacyAppend).toContain('### Android 移动端')
    expect(legacyAppend).toContain('- 双端通用修复')
    expect(legacyAppend).toContain('`BaiShou-v2.0.16-Android.apk`')
  })
})
