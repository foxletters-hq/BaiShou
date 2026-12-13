import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'

type PrivacySeverity = 'error' | 'warn'

interface PrivacyLeakIssue {
  location: string
  rule: string
  severity: PrivacySeverity
  detail: string
}

interface ScannerModule {
  checkForbiddenFilePath: (relPath: string) => string | null
  loadLocalBlocklist: (repoRoot: string) => string[]
  scanContentForPrivacyLeaks: (
    label: string,
    content: string,
    localTerms?: string[]
  ) => PrivacyLeakIssue[]
}

interface CliModule extends ScannerModule {
  getGitRoot: (cwd?: string) => string
  resolveCommitScanRange: (repoRoot: string) => string | null
  listRecentCommitMessages: (repoRoot: string) => Array<{ hash: string; body: string }>
  evaluatePrivacyViolations: (
    violations: PrivacyLeakIssue[],
    options?: { strict?: boolean }
  ) => {
    errors: PrivacyLeakIssue[]
    warnings: PrivacyLeakIssue[]
    blocking: PrivacyLeakIssue[]
    shouldFail: boolean
  }
}

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../../..')
const rulesScriptPath = join(repoRoot, 'scripts', 'privacy-leak-rules.mjs')
const scannerScriptPath = join(repoRoot, 'scripts', 'privacy-leak-scanner.mjs')
const cliScriptPath = join(repoRoot, 'scripts', 'check-privacy-leak.mjs')

let scanner: ScannerModule
let cli: CliModule

describe('白守主仓隐私防泄露扫描器与门禁 CLI 单元测试', () => {
  beforeAll(async () => {
    scanner = (await import(pathToFileURL(scannerScriptPath).href)) as ScannerModule
    cli = (await import(pathToFileURL(cliScriptPath).href)) as CliModule
  })

  it('拆分后的规则字典、扫描核心与 CLI 入口物理行数均严格 <= 350 行', () => {
    for (const scriptPath of [rulesScriptPath, scannerScriptPath, cliScriptPath]) {
      const lineCount = readFileSync(scriptPath, 'utf8').split(/\r?\n/).length
      expect(lineCount).toBeLessThanOrEqual(350)
    }
  })

  it('应准确拦截高危禁入文件路径，并豁免 __tests__ / __fixtures__ 下的测试假 .pem/.key 路径检查', () => {
    expect(scanner.checkForbiddenFilePath('baishou-data/Personal/note.md')).not.toBeNull()
    expect(scanner.checkForbiddenFilePath('apps/desktop/baishou_agent.db')).not.toBeNull()
    expect(scanner.checkForbiddenFilePath('vault_registry.json')).not.toBeNull()
    expect(scanner.checkForbiddenFilePath('.env')).not.toBeNull()
    expect(scanner.checkForbiddenFilePath('.env.production')).not.toBeNull()
    expect(scanner.checkForbiddenFilePath('.privacy-blocklist.local')).not.toBeNull()
    expect(scanner.checkForbiddenFilePath('certs/server.pem')).not.toBeNull()
    expect(scanner.checkForbiddenFilePath('certs/server.key')).not.toBeNull()
    expect(scanner.checkForbiddenFilePath('apps/mobile/android/key.properties')).not.toBeNull()
    expect(scanner.checkForbiddenFilePath('src/__tests__/upload.keystore')).not.toBeNull()

    expect(scanner.checkForbiddenFilePath('.env.example')).toBeNull()
    expect(scanner.checkForbiddenFilePath('.privacy-blocklist.example')).toBeNull()
    expect(scanner.checkForbiddenFilePath('packages/shared/src/index.ts')).toBeNull()
    expect(scanner.checkForbiddenFilePath('packages/core/src/__tests__/mock-cert.pem')).toBeNull()
    expect(scanner.checkForbiddenFilePath('apps/desktop/__fixtures__/dummy.key')).toBeNull()
  })

  it('应正确按 error 与 warn 双档分级识别各类命中，并区分个人邮箱与第三方机构邮箱', () => {
    const winSingle = ['C:', 'Users', 'PrivateOwner99', 'Desktop'].join('\\')
    const winDouble = ['C:', 'Users', 'PrivateOwner99', 'Desktop'].join('\\\\')
    const winSlash = ['C:', 'Users', 'PrivateOwner99', 'Desktop'].join('/')
    const winFileUri = `file:///${winSlash}`
    const devDouble = ['D:', 'Code-Dev', 'BaiShou-Dev'].join('\\\\')
    const devSlash = ['D:', 'Code-Dev', 'BaiShou-Dev'].join('/')
    const linuxHome = ['', 'home', 'privateowner99', 'vault'].join('/')

    const privIp = ['192', '168', '99', '18'].join('.')
    const priv10 = ['10', '20', '30', '40'].join('.')
    const priv172 = ['172', '20', '5', '9'].join('.')
    const pubIp = ['47', '92', '10', '20'].join('.')

    const fakeGmail = ['realperson99', 'gmail.com'].join('@')
    const fakeVipQq = ['realperson99', 'vip.qq.com'].join('@')
    const fakeVip163 = ['realperson99', 'vip.163.com'].join('@')
    const fakeEdu = ['student2026', 'fzu.edu.cn'].join('@')
    const appleSupport = ['support', 'apple.com'].join('@')
    const tencentPay = ['pay', 'tencent.com'].join('@')
    const fakePem = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ')
    const fakeCloudKey = ['AKID', 'Q7mK9pL2vR8nW4tY6uJ3hB5cG1zF0xD2'].join('')
    const fakePhone = ['139', '4567', '8912'].join('')

    for (const p of [winSingle, winDouble, winSlash, winFileUri, linuxHome]) {
      const hits = scanner.scanContentForPrivacyLeaks('src/sample.ts', p)
      expect(hits.some((h) => h.rule === 'local-user-path' && h.severity === 'error')).toBe(true)
    }
    for (const p of [devDouble, devSlash]) {
      const hits = scanner.scanContentForPrivacyLeaks('src/sample.ts', p)
      expect(hits.some((h) => h.rule === 'local-dev-path' && h.severity === 'error')).toBe(true)
    }

    const combined = [
      `const lan = "http://${privIp}:3100";`,
      `const vpc = "http://${priv10}:3100";`,
      `const docker = "http://${priv172}:3100";`,
      `const server = "${pubIp}";`,
      `const m1 = "${fakeGmail}";`,
      `const m2 = "${fakeVipQq}";`,
      `const m3 = "${fakeVip163}";`,
      `const m4 = "${fakeEdu}";`,
      `const org1 = "${appleSupport}";`,
      `const org2 = "${tencentPay}";`,
      fakePem,
      `const key = "${fakeCloudKey}";`,
      `const tel = "${fakePhone}";`,
      'mentions CustomPrivateDeviceName inside comment'
    ].join('\n')

    const issues = scanner.scanContentForPrivacyLeaks('src/leak.ts', combined, [
      'CustomPrivateDeviceName'
    ])

    const byRule = (rule: string) => issues.filter((i) => i.rule === rule)
    expect(byRule('personal-email')).toHaveLength(4)
    expect(byRule('personal-email').every((i) => i.severity === 'error')).toBe(true)
    expect(byRule('unlisted-domain-email')).toHaveLength(2)
    expect(byRule('unlisted-domain-email').every((i) => i.severity === 'warn')).toBe(true)

    expect(byRule('private-key')[0]?.severity).toBe('error')
    expect(byRule('cloud-secret')[0]?.severity).toBe('error')
    expect(byRule('local-blocklist')[0]?.severity).toBe('error')

    expect(byRule('private-ipv4').every((i) => i.severity === 'warn')).toBe(true)
    expect(byRule('public-ipv4')[0]?.severity).toBe('warn')
    expect(byRule('cn-mobile-phone')[0]?.severity).toBe('warn')

    const warnOnly = issues.filter((i) => i.severity === 'warn')
    expect(cli.evaluatePrivacyViolations(warnOnly, { strict: false }).shouldFail).toBe(false)
    expect(cli.evaluatePrivacyViolations(warnOnly, { strict: true }).shouldFail).toBe(true)
    expect(cli.evaluatePrivacyViolations(issues, { strict: false }).shouldFail).toBe(true)
  })

  it('应零误报放行云元数据/模拟器/组播/公共 DNS IP、systemd 服务单元名、容器用户路径与四段版本号', () => {
    const publicContact = ['ansontrio1004', 'gmail.com'].join('@')
    const fakeLeak = ['realperson99', 'gmail.com'].join('@')

    const clean = [
      `const official = "${publicContact}";`,
      'const docEmail = "user@example.com";',
      'const brandEmail = "support@foxletters.com";',
      'const testEmail = "demo@vip.qq.com";',
      'const systemdUnit = "syncthing@server.service";',
      'const systemdSocket = "worker@queue.socket";',
      'const sqlMigration = "init@v2.sql";',
      'const winSafe = "C:\\\\Users\\\\alice\\\\notes";',
      'const winDefault = "C:\\\\Users\\\\defaultuser0\\\\AppData";',
      'const linuxSafe = "/home/runner/work/baishou";',
      'const appSafe = "/home/app/index.js";',
      'const appUserSafe = "/home/appuser/dist/main.js";',
      'const wwwDataSafe = "/home/www-data/public/index.html";',
      'const semverTag = "v1.5.18.0";',
      'const plainQuadVer = "1.5.18.0";',
      'const plainQuadVer2 = "2.1.0.3";',
      'const oid = "1.2.840.113549.1.1.1";',
      'const ua = "Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36";',
      'const docIp1 = "192.0.2.10";',
      'const docIp2 = "198.51.100.2";',
      'const docIp3 = "203.0.113.42";',
      'const linkLocalMeta = "http://169.254.169.254/latest/meta-data";',
      'const ipv6MappedMeta = "http://[::ffff:169.254.169.254]/meta";',
      'const androidEmu = "http://10.0.2.2:8080";',
      'const genymotionEmu = "http://10.0.3.2:8080";',
      'const defaultGw1 = "http://192.168.1.1/";',
      'const defaultGw2 = "http://192.168.0.1/";',
      'const tailscaleIp = "100.100.100.100";',
      'const benchmarkIp = "198.18.0.1";',
      'const mdnsMulticast = "224.0.0.251";',
      'const subnetMask = "255.255.255.0";',
      'const aliDns = "223.5.5.5";',
      'const dnspodDns = "119.29.29.29";',
      'const quad9Dns = "9.9.9.9";',
      'const googleDns = "8.8.8.8";',
      'const loopback = "127.0.0.1";',
      'const dummyTel = "13800138000";',
      `${fakeLeak} // privacy-allow: synthetic test`
    ].join('\n')

    expect(scanner.scanContentForPrivacyLeaks('src/clean.ts', clean, ['SecretHost'])).toEqual([])
  })

  it('CLI 在仅含 warn 项时默认模式应 EXIT 0 提示放行，传入 --strict 时应 EXIT 1 硬阻断', () => {
    const tempRepo = mkdtempSync(join(tmpdir(), 'baishou-privacy-cli-strict-'))
    const git = (args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=Test Bot', '-c', 'user.email=bot@example.com', ...args],
        { cwd: tempRepo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      )

    try {
      git(['init'])
      const thirdPartyMail = ['support', 'apple.com'].join('@')
      writeFileSync(join(tempRepo, 'notice.ts'), `export const mail = "${thirdPartyMail}"\n`)
      git(['add', 'notice.ts'])
      git(['commit', '-m', 'chore: add third-party contact'])

      const normalRun = spawnSync(process.execPath, [cliScriptPath, '--repo', tempRepo, '--all'], {
        cwd: tempRepo,
        encoding: 'utf8'
      })
      expect(normalRun.status).toBe(0)
      expect(normalRun.stderr).toContain('[隐私门禁提示]')

      const strictRun = spawnSync(
        process.execPath,
        [cliScriptPath, '--repo', tempRepo, '--all', '--strict'],
        { cwd: tempRepo, encoding: 'utf8' }
      )
      expect(strictRun.status).toBe(1)
      expect(strictRun.stderr).toContain('WARN→STRICT:unlisted-domain-email')
    } finally {
      rmSync(tempRepo, { recursive: true, force: true })
    }
  }, 60_000)

  it('应支持跨目录稳定定位仓库根目录，并在 Tag 指向 HEAD 时向 HEAD^ 回溯前序 Tag 而不退化为 0 条提交', () => {
    expect(resolve(cli.getGitRoot())).toBe(resolve(repoRoot))

    const tempRepo = mkdtempSync(join(tmpdir(), 'baishou-dev-tag-range-'))
    const git = (args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=Test Bot', '-c', 'user.email=bot@example.com', ...args],
        { cwd: tempRepo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      )

    try {
      git(['init'])
      git(['commit', '--allow-empty', '-m', 'chore: init'])
      git(['tag', 'desktop/v1.0.0'])

      expect(cli.resolveCommitScanRange(tempRepo)).toBe('HEAD')
      expect(cli.listRecentCommitMessages(tempRepo)).toHaveLength(1)

      git(['commit', '--allow-empty', '-m', 'feat: add feature'])
      expect(cli.resolveCommitScanRange(tempRepo)).toBe('desktop/v1.0.0..HEAD')
      expect(cli.listRecentCommitMessages(tempRepo)).toHaveLength(1)

      git(['tag', 'desktop/v1.1.0'])
      expect(cli.resolveCommitScanRange(tempRepo)).toBe('desktop/v1.0.0..HEAD')
      expect(cli.listRecentCommitMessages(tempRepo)).toHaveLength(1)
    } finally {
      rmSync(tempRepo, { recursive: true, force: true })
    }
  }, 60_000)
})
