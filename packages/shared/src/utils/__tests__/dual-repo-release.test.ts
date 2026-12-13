import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'

interface PublishPublicModule {
  normalizeGitHubRepoSlug: (remoteUrl: string | null | undefined) => string | null
  resolveReleaseRemotes: (opts: { cwd: string; env?: Record<string, string | undefined> }) => {
    devRemote: string
    devUrl: string
    publicRemote: string
    publicUrl: string
  }
  buildPublicCommitMessage: (displayVersion: string) => string
  mergeChannelManifestForPublic: (
    devRaw: string | null,
    publicRaw: string | null
  ) => {
    content: string | null
    preservedPlatforms: string[]
    changedFromDev: boolean
  }
  verifyOrphanCommitSafety: (opts: { cwd: string; commitSha: string }) => {
    tree: string
    author: string
    committer: string
    parents: string[]
  }
}

interface ReleaseTagModule {
  parseReleaseTagArgs: (argv?: string[]) => {
    platformArg: string
    push: boolean
    devOnly: boolean
  }
  runReleaseTag: (opts: {
    cwd: string
    argv: string[]
    env?: Record<string, string | undefined>
    logger?: { log: (...args: unknown[]) => void }
    skipRepoGates?: boolean
  }) => {
    mode: string
    devHeadSha: string
    tags: string[]
    publicResult: {
      commitSha: string
      treeSha: string
      commitMessage: string
      preservedPlatforms: string[]
      pushedTags: string[]
    } | null
  }
}

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../..')
const publishPublicPath = join(repoRoot, 'scripts', 'publish-public.mjs')
const releaseTagPath = join(repoRoot, 'scripts', 'release-tag.mjs')

let publishPublic: PublishPublicModule
let releaseTag: ReleaseTagModule

function gitExec(cwd: string, args: string[], extraEnv?: Record<string, string>): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
}

function writeJsonFile(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

function writeTextFile(filePath: string, text: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, text, 'utf8')
}

function createDualRepoFixture() {
  const baseDir = mkdtempSync(join(tmpdir(), 'baishou-dual-release-'))
  const devBare = join(baseDir, 'dev.git')
  const pubBare = join(baseDir, 'public.git')
  const workDir = join(baseDir, 'work')

  mkdirSync(devBare, { recursive: true })
  mkdirSync(pubBare, { recursive: true })
  mkdirSync(workDir, { recursive: true })

  gitExec(devBare, ['init', '--bare', '-b', 'main'])
  gitExec(pubBare, ['init', '--bare', '-b', 'main'])
  gitExec(workDir, ['init', '-b', 'main'])
  gitExec(workDir, ['config', 'user.name', 'Local Dev'])
  gitExec(workDir, ['config', 'user.email', 'dev@example.com'])
  gitExec(workDir, ['remote', 'add', 'origin', devBare])

  // 提交 1：基线 v2.0.14
  writeJsonFile(join(workDir, 'apps/desktop/src/version.json'), { version: '2.0.14' })
  writeJsonFile(join(workDir, 'apps/mobile/src/version.json'), {
    version: '2.0.14',
    versionCode: 214
  })
  writeJsonFile(join(workDir, 'releases/channel.json'), {
    android: {
      version: '2.0.14',
      versionCode: 214,
      tag: 'v2.0.14',
      artifact: 'BaiShou-Android.apk',
      downloadUrl: 'https://sync.foxletters.com/v1/releases/download/android?tag=v2.0.14',
      githubDownloadUrl:
        'https://github.com/foxletters-hq/BaiShou/releases/download/v2.0.14/BaiShou-Android.apk'
    },
    windows: {
      version: '2.0.14',
      tag: 'v2.0.14',
      artifact: 'BaiShou-Windows-Setup.exe',
      downloadUrl: 'https://sync.foxletters.com/v1/releases/download/windows?tag=v2.0.14',
      githubDownloadUrl:
        'https://github.com/foxletters-hq/BaiShou/releases/download/v2.0.14/BaiShou-Windows-Setup.exe'
    },
    updatedAt: '2026-12-06T16:24:27.055Z'
  })
  writeTextFile(join(workDir, 'releases/notes/desktop-2.0.14.md'), '- 基线桌面更新\n')
  writeTextFile(join(workDir, 'releases/notes/mobile-2.0.14.md'), '- 基线移动更新\n')
  gitExec(workDir, ['add', '.'])
  gitExec(workDir, ['commit', '-m', 'chore(release): 基线 v2.0.14'])
  gitExec(workDir, ['tag', 'desktop/v2.0.14'])
  gitExec(workDir, ['tag', 'mobile/v2.0.14'])
  gitExec(workDir, ['push', '-u', 'origin', 'main', '--tags'])

  // 提交 2：私有迭代记录
  writeTextFile(join(workDir, 'feature.txt'), 'internal iteration\n')
  gitExec(workDir, ['add', '.'])
  gitExec(workDir, ['commit', '-m', 'fix(core): 修复同步过滤逻辑'])

  // 提交 3：升级 v2.0.15
  writeJsonFile(join(workDir, 'apps/desktop/src/version.json'), { version: '2.0.15' })
  writeJsonFile(join(workDir, 'apps/mobile/src/version.json'), {
    version: '2.0.15',
    versionCode: 215
  })
  writeTextFile(join(workDir, 'releases/notes/desktop-2.0.15.md'), '- 修复桌面端模型过滤问题\n')
  writeTextFile(join(workDir, 'releases/notes/mobile-2.0.15.md'), '- 修复移动端流式切换问题\n')
  gitExec(workDir, ['add', '.'])
  gitExec(workDir, ['commit', '-m', 'chore(release): 升级至 v2.0.15'])

  return {
    baseDir,
    devBare,
    pubBare,
    workDir,
    cleanup: () => rmSync(baseDir, { recursive: true, force: true })
  }
}

describe('双仓发版脚本与公开仓无历史快照门禁单元测试', () => {
  beforeAll(async () => {
    publishPublic = (await import(pathToFileURL(publishPublicPath).href)) as PublishPublicModule
    releaseTag = (await import(pathToFileURL(releaseTagPath).href)) as ReleaseTagModule
  })

  it('双仓发版脚本单文件物理行数应均严格 <= 350 行', () => {
    for (const p of [publishPublicPath, releaseTagPath]) {
      const lines = readFileSync(p, 'utf8').split(/\r?\n/).length
      expect(lines).toBeLessThanOrEqual(350)
    }
  })

  it('normalizeGitHubRepoSlug 与参数解析应正确识别规范仓库名并拦截未知参数', () => {
    expect(
      publishPublic.normalizeGitHubRepoSlug('https://github.com/foxletters-hq/BaiShou.git')
    ).toBe('foxletters-hq/baishou')
    expect(
      publishPublic.normalizeGitHubRepoSlug('git@github.com:foxletters-hq/BaiShou-Dev.git')
    ).toBe('foxletters-hq/baishou-dev')
    expect(publishPublic.normalizeGitHubRepoSlug('https://example.com/custom/repo.git')).toBeNull()

    expect(releaseTag.parseReleaseTagArgs(['all', '--push'])).toEqual({
      platformArg: 'all',
      push: true,
      devOnly: false
    })
    expect(() => releaseTag.parseReleaseTagArgs(['all', '--unknown-flag'])).toThrow(/未知参数/)
    expect(() => releaseTag.parseReleaseTagArgs(['ios'])).toThrow(/未知平台/)
  })

  it('mergeChannelManifestForPublic 应防单端发版回退，同时保留开发仓同版本协议更新', () => {
    const devChannelV14New = JSON.stringify(
      {
        android: {
          version: '2.0.14',
          versionCode: 214,
          tag: 'v2.0.14',
          downloadUrl: 'https://sync.foxletters.com/v1/releases/download/android?tag=v2.0.14'
        },
        windows: {
          version: '2.0.14',
          tag: 'v2.0.14',
          downloadUrl: 'https://sync.foxletters.com/v1/releases/download/windows?tag=v2.0.14'
        },
        updatedAt: '2026-12-06T16:24:27.055Z'
      },
      null,
      2
    )
    const pubChannelV14Old = JSON.stringify(
      {
        android: {
          version: '2.0.14',
          versionCode: 214,
          tag: 'v2.0.14',
          downloadUrl: 'https://dl.foxletters.com/releases/download/v2.0.14/BaiShou-Android.apk'
        },
        windows: {
          version: '2.0.14',
          tag: 'v2.0.14',
          downloadUrl:
            'https://dl.foxletters.com/releases/download/v2.0.14/BaiShou-Windows-Setup.exe'
        },
        updatedAt: '2026-12-06T03:58:30.418Z'
      },
      null,
      2
    )

    // 同版本但开发仓 updatedAt 更新 → 保留开发仓（动态签发网关协议更新）
    const sameVer = publishPublic.mergeChannelManifestForPublic(devChannelV14New, pubChannelV14Old)
    expect(sameVer.changedFromDev).toBe(false)
    expect(sameVer.preservedPlatforms).toEqual([])

    // 公开仓 windows 已由 CI 升到 2.0.16，开发仓停留在 2.0.14 → 保留公开仓 windows
    const pubChannelWinAhead = JSON.stringify(
      {
        android: {
          version: '2.0.14',
          versionCode: 214,
          tag: 'v2.0.14',
          downloadUrl: 'https://sync.foxletters.com/v1/releases/download/android?tag=v2.0.14'
        },
        windows: {
          version: '2.0.16',
          tag: 'v2.0.16',
          downloadUrl: 'https://sync.foxletters.com/v1/releases/download/windows?tag=v2.0.16'
        },
        updatedAt: '2026-12-09T02:00:00.000Z'
      },
      null,
      2
    )
    const winAhead = publishPublic.mergeChannelManifestForPublic(
      devChannelV14New,
      pubChannelWinAhead
    )
    expect(winAhead.changedFromDev).toBe(true)
    expect(winAhead.preservedPlatforms).toEqual(['windows'])
    const parsed = JSON.parse(winAhead.content!)
    expect(parsed.windows.version).toBe('2.0.16')
    expect(parsed.android.version).toBe('2.0.14')
    expect(parsed.updatedAt).toBe('2026-12-09T02:00:00.000Z')
  })

  it('端到端双仓发布应生成 parents=[] 官方身份公开快照、同步双仓 tag，且单端发版不回退 channel.json', () => {
    const fixture = createDualRepoFixture()
    const logs: string[] = []
    const logger = {
      log: (...args: unknown[]) => logs.push(args.map(String).join(' '))
    }

    try {
      const env = {
        ...process.env,
        BAISHOU_PUBLIC_REMOTE: fixture.pubBare
      }

      // 1. 验证开发仓带 parent 的真实提交会被安全断言直接拦截
      const devHead = gitExec(fixture.workDir, ['rev-parse', 'HEAD'])
      expect(() =>
        publishPublic.verifyOrphanCommitSafety({ cwd: fixture.workDir, commitSha: devHead })
      ).toThrow(/包含父提交/)

      // 2. Dry-run：不推送远端、不创建 v2.0.15 本地 tag、输出新增提交审计列表
      const dryResult = releaseTag.runReleaseTag({
        cwd: fixture.workDir,
        argv: ['all'],
        env,
        logger,
        skipRepoGates: true
      })
      expect(dryResult.mode).toBe('dry-run')
      expect(dryResult.publicResult).toBeNull()
      expect(logs.join('\n')).toContain('fix(core): 修复同步过滤逻辑')
      expect(gitExec(fixture.pubBare, ['branch', '--list'])).toBe('')
      expect(gitExec(fixture.workDir, ['tag', '-l', 'desktop/v2.0.15'])).toBe('')

      // 3. 正式双仓推送：all --push
      const pushResult = releaseTag.runReleaseTag({
        cwd: fixture.workDir,
        argv: ['all', '--push'],
        env,
        logger,
        skipRepoGates: true
      })
      expect(pushResult.mode).toBe('dual-push')
      expect(pushResult.publicResult).not.toBeNull()
      const pubSha = pushResult.publicResult!.commitSha

      // 开发仓验证：main 与分端 tag 指向开发仓真实 HEAD（完整 3 条历史链）
      expect(gitExec(fixture.devBare, ['rev-parse', 'refs/heads/main'])).toBe(devHead)
      expect(gitExec(fixture.devBare, ['rev-parse', 'refs/tags/desktop/v2.0.15'])).toBe(devHead)
      expect(gitExec(fixture.devBare, ['rev-parse', 'refs/tags/mobile/v2.0.15'])).toBe(devHead)
      expect(Number(gitExec(fixture.devBare, ['rev-list', '--count', 'refs/heads/main']))).toBe(3)

      // 公开仓验证：parents=[] 单快照、作者/提交者强制官方身份、lightweight tag 指向 orphan commit
      expect(gitExec(fixture.pubBare, ['rev-parse', 'refs/heads/main'])).toBe(pubSha)
      expect(Number(gitExec(fixture.pubBare, ['rev-list', '--count', 'refs/heads/main']))).toBe(1)
      expect(gitExec(fixture.pubBare, ['cat-file', '-t', 'refs/tags/desktop/v2.0.15'])).toBe(
        'commit'
      )
      expect(gitExec(fixture.pubBare, ['rev-parse', 'refs/tags/desktop/v2.0.15'])).toBe(pubSha)
      expect(gitExec(fixture.pubBare, ['rev-parse', 'refs/tags/mobile/v2.0.15'])).toBe(pubSha)

      const pubCommitRaw = gitExec(fixture.pubBare, ['cat-file', '-p', pubSha])
      expect(pubCommitRaw).not.toMatch(/^parent /m)
      expect(pubCommitRaw).toContain('author Foxletters <noreply@foxletters.com> ')
      expect(pubCommitRaw).toContain('committer Foxletters <noreply@foxletters.com> ')
      expect(pubCommitRaw).not.toContain('dev@example.com')
      expect(pubCommitRaw).toContain('feat: 白守 (BaiShou) v2.0.15 正式发布')

      // 本地工作区零污染：无 .git/shallow，工作区干净
      expect(existsSync(join(fixture.workDir, '.git', 'shallow'))).toBe(false)
      expect(gitExec(fixture.workDir, ['status', '--porcelain'])).toBe('')

      // 4. 模拟公开仓 CI 已将 channel.json 升级到 windows 2.0.16，随后开发仓仅单端发 mobile 2.0.16
      const pubClone = join(fixture.baseDir, 'pub-ci-clone')
      gitExec(fixture.baseDir, ['clone', fixture.pubBare, pubClone])
      gitExec(pubClone, ['config', 'user.name', 'github-actions[bot]'])
      gitExec(pubClone, [
        'config',
        'user.email',
        '41898282+github-actions[bot]@users.noreply.github.com'
      ])
      writeJsonFile(join(pubClone, 'releases/channel.json'), {
        android: {
          version: '2.0.15',
          versionCode: 215,
          tag: 'v2.0.15',
          artifact: 'BaiShou-Android.apk',
          downloadUrl: 'https://sync.foxletters.com/v1/releases/download/android?tag=v2.0.15',
          githubDownloadUrl:
            'https://github.com/foxletters-hq/BaiShou/releases/download/v2.0.15/BaiShou-Android.apk'
        },
        windows: {
          version: '2.0.16',
          tag: 'v2.0.16',
          artifact: 'BaiShou-Windows-Setup.exe',
          downloadUrl: 'https://sync.foxletters.com/v1/releases/download/windows?tag=v2.0.16',
          githubDownloadUrl:
            'https://github.com/foxletters-hq/BaiShou/releases/download/v2.0.16/BaiShou-Windows-Setup.exe'
        },
        updatedAt: '2026-12-09T01:00:00.000Z'
      })
      gitExec(pubClone, ['add', 'releases/channel.json'])
      gitExec(pubClone, ['commit', '-m', 'chore(release): 更新 releases/channel.json [skip ci]'])
      gitExec(pubClone, ['push', 'origin', 'main'])

      // 开发仓仅升级 mobile 到 2.0.16（开发仓 channel.json 仍停留在 2.0.14）
      writeJsonFile(join(fixture.workDir, 'apps/mobile/src/version.json'), {
        version: '2.0.16',
        versionCode: 216
      })
      writeTextFile(join(fixture.workDir, 'releases/notes/mobile-2.0.16.md'), '- 仅移动端热修复\n')
      gitExec(fixture.workDir, ['add', '.'])
      gitExec(fixture.workDir, ['commit', '-m', 'chore(release): 升级 mobile 至 v2.0.16'])

      const mobileOnly = releaseTag.runReleaseTag({
        cwd: fixture.workDir,
        argv: ['mobile', '--push'],
        env,
        logger,
        skipRepoGates: true
      })
      expect(mobileOnly.publicResult!.preservedPlatforms).toEqual(['android', 'windows'])
      const pubChannelAfter = JSON.parse(
        gitExec(fixture.pubBare, ['show', 'refs/heads/main:releases/channel.json'])
      )
      expect(pubChannelAfter.windows.version).toBe('2.0.16')
      expect(pubChannelAfter.android.version).toBe('2.0.15')
      expect(Number(gitExec(fixture.pubBare, ['rev-list', '--count', 'refs/heads/main']))).toBe(1)

      // 5. --dev-only 仅同步开发仓，不触碰公开仓
      const pubShaBeforeDevOnly = gitExec(fixture.pubBare, ['rev-parse', 'refs/heads/main'])
      writeTextFile(join(fixture.workDir, 'feature.txt'), 'dev only backup\n')
      gitExec(fixture.workDir, ['add', '.'])
      gitExec(fixture.workDir, ['commit', '-m', 'chore: 开发仓内部验证'])

      const devOnlyResult = releaseTag.runReleaseTag({
        cwd: fixture.workDir,
        argv: ['mobile', '--push', '--dev-only'],
        env,
        logger,
        skipRepoGates: true
      })
      expect(devOnlyResult.mode).toBe('dev-only')
      expect(devOnlyResult.publicResult).toBeNull()
      expect(gitExec(fixture.pubBare, ['rev-parse', 'refs/heads/main'])).toBe(pubShaBeforeDevOnly)
    } finally {
      fixture.cleanup()
    }
  }, 60_000)

  it('开发仓存在未提交文件、非 main 分支或缺失发版日志时应直接阻断', () => {
    const fixture = createDualRepoFixture()
    const env = { ...process.env, BAISHOU_PUBLIC_REMOTE: fixture.pubBare }
    const silent = { log: () => {} }

    try {
      // 缺发版日志阻断
      rmSync(join(fixture.workDir, 'releases/notes/desktop-2.0.15.md'))
      gitExec(fixture.workDir, ['add', '-A'])
      gitExec(fixture.workDir, ['commit', '-m', 'test: remove desktop notes'])
      expect(() =>
        releaseTag.runReleaseTag({
          cwd: fixture.workDir,
          argv: ['desktop'],
          env,
          logger: silent,
          skipRepoGates: true
        })
      ).toThrow(/缺少发版说明文件/)

      // 工作区脏阻断
      writeTextFile(join(fixture.workDir, 'releases/notes/desktop-2.0.15.md'), '- 恢复日志\n')
      expect(() =>
        releaseTag.runReleaseTag({
          cwd: fixture.workDir,
          argv: ['desktop'],
          env,
          logger: silent,
          skipRepoGates: true
        })
      ).toThrow(/工作区必须保持干净/)

      // 非 main 分支阻断
      gitExec(fixture.workDir, ['add', '.'])
      gitExec(fixture.workDir, ['commit', '-m', 'test: restore desktop notes'])
      gitExec(fixture.workDir, ['checkout', '-b', 'feat/not-main'])
      expect(() =>
        releaseTag.runReleaseTag({
          cwd: fixture.workDir,
          argv: ['desktop'],
          env,
          logger: silent,
          skipRepoGates: true
        })
      ).toThrow(/必须在 main 分支执行/)
    } finally {
      fixture.cleanup()
    }
  }, 60_000)
})
