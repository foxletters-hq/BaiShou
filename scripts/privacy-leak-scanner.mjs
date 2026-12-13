/**
 * 白守（BaiShou）隐私、用户数据与密钥防泄露规则扫描核心模块（零外部依赖，跨平台）。
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ALLOW_MARKER,
  ALLOWED_PUBLIC_CONTACT_EMAIL_HASHES,
  DUMMY_CN_PHONES,
  GIT_HOST_DOMAINS,
  NON_EMAIL_FILE_TLDS,
  SAFE_PATH_USERNAMES,
  SAFE_PLACEHOLDER_EMAIL_LOCAL_RE,
  SKIP_CONTENT_PATHS,
  SKIP_CONTENT_PREFIXES,
  classifyIpv4Leak,
  isPersonalOrEduEmailDomain,
  isSafeEmailDomain,
  isSyntheticSecretToken
} from './privacy-leak-rules.mjs'

const TEST_FIXTURE_DIR_RE = /(^|\/)(__tests__|__fixtures__)(\/|$)/i

/**
 * 校验相对路径是否属于严禁入库的本地数据、数据库、环境密钥或证书文件。
 * 位于 `__tests__/` 或 `__fixtures__/` 下的测试假 `.pem`/`.key` 放行路径检查（正文私钥头扫描仍生效）。
 * @param {string} relPath
 * @returns {string | null}
 */
export function checkForbiddenFilePath(relPath) {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\.\//, '')
  const lower = normalized.toLowerCase()
  const baseName = lower.split('/').pop() || ''

  if (/(^|\/)(baishou-data|稿纸|纯白信纸|草稿纸)(\/|$)/i.test(normalized)) {
    return '禁止将本地用户数据/草稿目录入库'
  }
  if (baseName === '.privacy-blocklist.local') return '本地私有敏感词清单禁止入库'
  if (baseName === 'vault_registry.json' || /^baishou_agent\.db/.test(baseName)) {
    return '禁止将本地 Vault 注册表或 Agent SQLite 数据库入库'
  }
  if (/\.(db|db-shm|db-wal|sqlite|sqlite3)$/.test(baseName)) return '禁止将 SQLite 数据库文件入库'
  if (
    (baseName === '.env' || baseName.startsWith('.env.')) &&
    baseName !== '.env.example' &&
    baseName !== '.env.sample' &&
    baseName !== '.env.template'
  ) {
    return '禁止将真实 .env 环境配置文件入库（仅允许 .env.example）'
  }
  if (/\.(p12|pfx|keystore|jks)$/.test(baseName)) {
    return '禁止将私钥、证书或签名库文件入库'
  }
  if (/\.(pem|key)$/.test(baseName) && !TEST_FIXTURE_DIR_RE.test(normalized)) {
    return '禁止将私钥、证书或签名库文件入库'
  }
  if (baseName === 'key.properties' || baseName === 'local.properties') {
    return '禁止将移动端签名配置或本机路径配置入库'
  }
  return null
}

/**
 * 读取仓库根目录 `.privacy-blocklist.local` 中的个人敏感词清单（存在则生效，不存在静默跳过）。
 * @param {string} repoRoot
 * @returns {string[]}
 */
export function loadLocalBlocklist(repoRoot) {
  const filePath = join(repoRoot, '.privacy-blocklist.local')
  if (!existsSync(filePath)) return []
  const terms = []
  for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.length >= 2 && !trimmed.startsWith('#')) terms.push(trimmed)
  }
  return terms
}

/**
 * 扫描单份文本内容（文件或提交说明）中的隐私、本机路径、敏感 IPv4、私钥与个人黑名单命中。
 * 返回结果带双档严重级别：`severity: 'error' | 'warn'`。
 * @param {string} label
 * @param {string} content
 * @param {string[]} localTerms
 * @returns {Array<{ location: string, rule: string, severity: 'error' | 'warn', detail: string }>}
 */
export function scanContentForPrivacyLeaks(label, content, localTerms = []) {
  const normalizedLabel = label.replace(/\\/g, '/')
  if (
    SKIP_CONTENT_PATHS.has(normalizedLabel) ||
    SKIP_CONTENT_PREFIXES.some((prefix) => normalizedLabel.startsWith(prefix))
  ) {
    return []
  }

  const issues = []
  const lines = content.split(/\r?\n/)
  const lowerTerms = localTerms.map((term) => ({ raw: term, lower: term.toLowerCase() }))

  const winUserRe =
    /(?:file:\/\/\/)?[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)([A-Za-z0-9._\u4e00-\u9fa5 -]+)/gi
  const macUserRe = /\/Users\/([A-Za-z0-9._-]+)\//g
  const linuxHomeRe = /\/home\/([A-Za-z0-9_][A-Za-z0-9._-]*)\//g
  const devCodePathRe = /(?:file:\/\/\/)?[A-Za-z]:(?:\\\\|\\|\/)Code-Dev(?:\\\\|\\|\/|\b)/gi
  const privKeyRe = /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/
  const emailRe = /\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,12})\b/g
  const ipv4Re =
    /(?<![0-9A-Za-z_.-])((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})(?!(?:\.\d|[0-9A-Za-z_]))/g
  const cloudSecretRe =
    /\b(ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKID[A-Za-z0-9]{30,}|LTAI[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{32,})\b/g
  const cnPhoneRe =
    /(?<![0-9A-Za-z_./-])(1(?:3\d|4[5-9]|5[0-35-9]|6[2567]|7[0-8]|8\d|9[0-35-9])\d{8})(?![0-9A-Za-z_./-])/g

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line || line.includes(ALLOW_MARKER)) continue
    const loc = `${normalizedLabel}:${i + 1}`

    if (privKeyRe.test(line)) {
      issues.push({
        location: loc,
        rule: 'private-key',
        severity: 'error',
        detail: '检测到疑似真实私钥 PEM 头（禁止硬编码私钥）'
      })
    }

    for (const [re, desc] of [
      [winUserRe, '检测到本机 Windows 用户路径（请改用占位路径）'],
      [macUserRe, '检测到本机 macOS 用户路径（请改用占位路径）'],
      [linuxHomeRe, '检测到本机 Linux 用户主目录路径（请改用占位路径）']
    ]) {
      for (const m of line.matchAll(re)) {
        const user = (m[1] || '').trim().toLowerCase()
        if (user && !SAFE_PATH_USERNAMES.has(user)) {
          issues.push({
            location: loc,
            rule: 'local-user-path',
            severity: 'error',
            detail: desc
          })
          break
        }
      }
    }

    if (devCodePathRe.test(line)) {
      issues.push({
        location: loc,
        rule: 'local-dev-path',
        severity: 'error',
        detail: '检测到本机开发目录绝对路径'
      })
    }
    devCodePathRe.lastIndex = 0

    for (const m of line.matchAll(emailRe)) {
      const matchIdx = m.index ?? 0
      const rawDomain = m[2] || ''
      const localPart = (m[1] || '').toLowerCase()
      const domain = rawDomain.toLowerCase()
      const tld = domain.slice(domain.lastIndexOf('.') + 1)
      const before = line.slice(0, matchIdx)

      if (/[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s/]*$/.test(before)) continue
      if ((localPart === 'this' || localPart === 'super') && /^[A-Z]/.test(rawDomain)) continue
      if (/^\d+\.\d+/.test(domain) || NON_EMAIL_FILE_TLDS.has(tld)) continue
      if (localPart === 'git' && GIT_HOST_DOMAINS.has(domain)) continue
      if (isSafeEmailDomain(domain) || SAFE_PLACEHOLDER_EMAIL_LOCAL_RE.test(localPart)) continue

      const hash16 = createHash('sha256')
        .update(`${localPart}@${domain}`)
        .digest('hex')
        .slice(0, 16)
      if (ALLOWED_PUBLIC_CONTACT_EMAIL_HASHES.has(hash16)) continue

      if (isPersonalOrEduEmailDomain(domain)) {
        issues.push({
          location: loc,
          rule: 'personal-email',
          severity: 'error',
          detail: `检测到个人/高校邮箱域名 @${domain}（测试/示例请统一使用 user@example.com）`
        })
      } else {
        issues.push({
          location: loc,
          rule: 'unlisted-domain-email',
          severity: 'warn',
          detail: `检测到第三方机构/企业域名邮箱 @${domain}（公开联系邮箱外，测试/示例建议使用 user@example.com）`
        })
      }
    }

    for (const m of line.matchAll(ipv4Re)) {
      const ip = m[1] || ''
      const kind = classifyIpv4Leak(ip, line, m.index ?? 0)
      if (!kind) continue
      const parts = ip.split('.')
      const masked = `${parts[0]}.*.*.${parts[3]}`
      issues.push({
        location: loc,
        rule: kind,
        severity: 'warn',
        detail:
          kind === 'private-ipv4'
            ? `检测到非常规内网 IPv4（${masked}，示例建议改用 RFC 5737 网段 192.0.2.x / 198.51.100.x）`
            : `检测到非白名单硬编码公网 IPv4（${masked}，示例建议改用 RFC 5737 网段 192.0.2.x / 203.0.113.x）`
      })
    }

    for (const m of line.matchAll(cloudSecretRe)) {
      const token = m[1] || ''
      if (!isSyntheticSecretToken(token)) {
        issues.push({
          location: loc,
          rule: 'cloud-secret',
          severity: 'error',
          detail: `检测到高危云厂商/API 密钥特征（前缀 ${token.slice(0, 6)}…）`
        })
      }
    }

    for (const m of line.matchAll(cnPhoneRe)) {
      const phone = m[1] || ''
      if (
        !DUMMY_CN_PHONES.has(phone) &&
        !/^1[3-9](\d)\1{8}$/.test(phone) &&
        Number(phone) % 1048576 !== 0
      ) {
        issues.push({
          location: loc,
          rule: 'cn-mobile-phone',
          severity: 'warn',
          detail: `检测到疑似真实手机号（${phone.slice(0, 3)}****${phone.slice(-2)}，测试建议改用占位符）`
        })
      }
    }

    if (lowerTerms.length > 0) {
      const lineLower = line.toLowerCase()
      for (const term of lowerTerms) {
        if (lineLower.includes(term.lower)) {
          issues.push({
            location: loc,
            rule: 'local-blocklist',
            severity: 'error',
            detail: `命中本地私有黑名单敏感词（已脱敏，长度 ${term.raw.length}）`
          })
          break
        }
      }
    }
  }

  return issues
}
