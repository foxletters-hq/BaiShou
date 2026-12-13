import { describe, expect, it } from 'vitest'
import {
  BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN,
  BAISHOU_CLIENT_PRIVACY_POLICY_VERSION,
  BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN,
  BAISHOU_CLOUD_USER_AGREEMENT_VERSION,
  getBaiShouCloudEmailSuggestions,
  normalizeBaiShouCloudEmailInput,
  parseAgreementInlineRuns,
  parseAgreementMarkdownBlocks,
  splitAgreementLinkTitle
} from '../baishou-cloud-legal.constants'
import {
  canonicalizeBaiShouCloudScopeUrl,
  createMasterKeyEnvelope,
  resolvePersistedDekForUser
} from '../baishou-cloud-e2ee.util'
import {
  buildCloudHeadVersionId,
  mergeCurrentCloudFileIntoVersions,
  parseCloudHeadVersionId
} from '../baishou-cloud-head-version.util'

describe('baishou-cloud-legal markdown parser, authoritative 8-chapter agreement & client privacy policy', () => {
  it('exports synchronized 2026-12-01 versions and complete 8-chapter cloud agreement without prohibited clauses', () => {
    expect(BAISHOU_CLOUD_USER_AGREEMENT_VERSION).toBe('2026-12-01')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_VERSION).toBe('2026-12-01')

    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('2026年12月1日')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('ansontrio1004@gmail.com')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('234030411')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('618635637')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('人生关系图谱数据（JSON）')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain(
      '亦不包含官方云专属的客户端端到端加密封装'
    )
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).not.toContain('baishou@' + 'mail.foxletters.com')

    for (const chapter of [
      '## 第一条',
      '## 第二条',
      '## 第三条',
      '## 第四条',
      '## 第五条',
      '## 第六条',
      '## 第七条',
      '## 第八条'
    ]) {
      expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain(chapter)
    }

    // Accurate technical metadata, cooling-off deletion, statutory retention, and compliant refund rules
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('公网 IP')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('User-Agent')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).not.toContain('网络地址摘要')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('HMAC-SHA256')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('15 天')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('365 天')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('不少于 3 年')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('user_id')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('GET /v1/billing/orders')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('5 次及以上购买并退款')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('1～100 份')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('64 位应急恢复密钥')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('消费者权益保护法')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('14 周岁')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).not.toContain('概不退款')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).not.toContain('最终解释权')
  })

  it('exports independent client privacy policy covering local-first, Exa MCP, LAN HTTP/mDNS, update/models.dev gating & Android permissions', () => {
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('# 白守客户端隐私政策')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('ansontrio1004@gmail.com')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('234030411')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('618635637')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('Exa MCP')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('已下架 DuckDuckGo')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('mDNS')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('明文 HTTP')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('models.dev')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('MANAGE_EXTERNAL_STORAGE')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('maxSdkVersion="32"')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('RECORD_AUDIO')
    expect(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN).toContain('<queries>')
  })

  it('splits surrounding CJK brackets from agreement link label so underline stays inside', () => {
    expect(splitAgreementLinkTitle(' 《白守云同步用户服务协议与隐私保护声明》 ')).toEqual({
      prefix: '《',
      core: '白守云同步用户服务协议与隐私保护声明',
      suffix: '》'
    })
    expect(splitAgreementLinkTitle(' 《狐信科技用户协议》 ')).toEqual({
      prefix: '《',
      core: '狐信科技用户协议',
      suffix: '》'
    })
    expect(splitAgreementLinkTitle('User Agreement')).toEqual({
      prefix: '',
      core: 'User Agreement',
      suffix: ''
    })
  })

  it('parses inline bold and code spans without leaving raw ** or backticks', () => {
    const runs = parseAgreementInlineRuns(
      '联系邮箱：`ansontrio1004@gmail.com`，请遵守**零知识加密规范**。'
    )
    expect(runs).toEqual([
      { type: 'text', text: '联系邮箱：' },
      { type: 'code', text: 'ansontrio1004@gmail.com' },
      { type: 'text', text: '，请遵守' },
      { type: 'strong', text: '零知识加密规范' },
      { type: 'text', text: '。' }
    ])
  })

  it('omits leading H1 both in Simplified Chinese and when modalTitle is localized (en/ja/zh-TW)', () => {
    for (const localizedTitle of [
      '白守云同步用户服务协议与隐私保护声明',
      'BaiShou Cloud Terms of Service & Privacy Statement',
      '白守雲端同步使用者服務條款與隱私權保護聲明',
      '白守クラウド利用規約・プライバシー保護声明'
    ]) {
      const blocks = parseAgreementMarkdownBlocks(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN, {
        omitDuplicateH1Title: localizedTitle
      })
      expect(blocks.length).toBeGreaterThan(20)
      expect(blocks[0]?.type).not.toBe('heading')
      expect(blocks.some((b) => b.type === 'heading' && b.level === 1)).toBe(false)
    }

    const privacyBlocksEn = parseAgreementMarkdownBlocks(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN, {
      omitDuplicateH1Title: 'BaiShou Client Privacy Policy'
    })
    expect(privacyBlocksEn[0]?.type).not.toBe('heading')
    expect(privacyBlocksEn.some((b) => b.type === 'heading' && b.level === 1)).toBe(false)

    // Preserves H1 when omitDuplicateH1Title is not provided
    const withH1 = parseAgreementMarkdownBlocks(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN)
    expect(withH1[0]?.type).toBe('heading')
    if (withH1[0]?.type === 'heading') {
      expect(withH1[0].level).toBe(1)
      expect(withH1[0].rawText).toBe('白守客户端隐私政策')
    }

    // Ensure no raw markdown tokens remain in any rendered run text
    for (const docBlocks of [privacyBlocksEn, withH1]) {
      for (const block of docBlocks) {
        if ('runs' in block) {
          for (const run of block.runs) {
            expect(run.text).not.toContain('**')
            expect(run.text).not.toContain('`')
            expect(run.text.startsWith('# ')).toBe(false)
            expect(run.text.startsWith('## ')).toBe(false)
          }
        }
      }
    }
  })

  it('#4 canonicalizes loopback scope URLs and resolves persisted DEK cryptographically across scope aliases', async () => {
    expect(canonicalizeBaiShouCloudScopeUrl('http://LOCALHOST:3100///')).toBe(
      'http://127.0.0.1:3100'
    )
    expect(canonicalizeBaiShouCloudScopeUrl('http://[::1]:3100')).toBe('http://127.0.0.1:3100')

    const created = await createMasterKeyEnvelope({
      masterPassword: 'MyZeroKnowledgePassword!2026'
    })
    const envelopeDto = {
      ...created.request,
      keyVersion: 1,
      updatedAt: '2026-11-14T00:00:00.000Z'
    }

    const resolved = resolvePersistedDekForUser(
      {
        'http://localhost:3100::user-42': created.dekHex,
        'https://sync.foxletters.com::other-user': 'f'.repeat(64)
      },
      'http://127.0.0.1:3100',
      'user-42',
      envelopeDto
    )
    expect(resolved).toBe(created.dekHex)

    // Cross-endpoint cryptographic self-healing for the same user when envelope matches
    const healed = resolvePersistedDekForUser(
      {
        'http://127.0.0.1:3100::user-42': created.dekHex
      },
      'https://sync.foxletters.com',
      'user-42',
      envelopeDto
    )
    expect(healed).toBe(created.dekHex)
  })

  it('#7 builds/parses head~r<rev>~<path> versionId without :: collision and merges sync_files head revision ahead of archived versions', () => {
    const filePath = 'default/生活记录/2.日记/2026/11月/2026-11-14.md'
    const headId = buildCloudHeadVersionId(filePath, 2)
    expect(headId).not.toContain('::')
    expect(parseCloudHeadVersionId(headId)).toEqual({
      revision: 2,
      filePath
    })
    expect(parseCloudHeadVersionId('ver-uuid-1234')).toBeNull()

    const merged = mergeCurrentCloudFileIntoVersions(
      {
        filePath,
        filename: '2026-11-14.md',
        revision: 2,
        changedAtHeadRevision: 2,
        size: 1024,
        contentSha256: 'b'.repeat(64),
        encryptionIvHex: '1'.repeat(24),
        clientContentHash: 'c'.repeat(64),
        clientMtimeMs: 1794605000000,
        isDeleted: false,
        lastModified: '2026-11-14T00:03:20.000Z'
      },
      [
        {
          versionId: 'archived-v1',
          revision: 1,
          sizeBytes: 900,
          contentSha256: 'a'.repeat(64),
          encryptionIvHex: '2'.repeat(24),
          clientContentHash: null,
          clientMtimeMs: 1794604000000,
          modifiedByDevice: null,
          isLatestGuaranteed: false,
          expiresAt: null,
          createdAt: '2026-11-14T00:00:00.000Z'
        }
      ]
    )

    expect(merged.map((v) => v.revision)).toEqual([2, 1])
    expect(merged[0]?.versionId).toBe(headId)
    expect(merged[0]?.isLatestGuaranteed).toBe(true)
  })

  it('normalizes full-width @ / dots / IME spaces and returns email suffix suggestions cleanly', () => {
    expect(normalizeBaiShouCloudEmailInput('  alice＠qq。com  ')).toBe('alice@qq.com')
    expect(normalizeBaiShouCloudEmailInput('alice @gmail．com')).toBe('alice@gmail.com')
    expect(normalizeBaiShouCloudEmailInput('alice\u200B@ 163.com')).toBe('alice@163.com')
    expect(normalizeBaiShouCloudEmailInput('   ')).toBe('')

    expect(getBaiShouCloudEmailSuggestions('alice')).toEqual([])
    expect(getBaiShouCloudEmailSuggestions('@')).toEqual([])
    expect(getBaiShouCloudEmailSuggestions('＠')).toEqual([])
    expect(getBaiShouCloudEmailSuggestions('foo bar@')).toEqual([])
    expect(getBaiShouCloudEmailSuggestions('alice@a b')).toEqual([])
    expect(getBaiShouCloudEmailSuggestions('alice@@')).toEqual([])

    const expectedAll = [
      'alice@qq.com',
      'alice@gmail.com',
      'alice@163.com',
      'alice@126.com',
      'alice@outlook.com',
      'alice@icloud.com',
      'alice@foxmail.com',
      'alice@yeah.net'
    ]
    expect(getBaiShouCloudEmailSuggestions('alice@')).toEqual(expectedAll)
    expect(getBaiShouCloudEmailSuggestions('alice＠')).toEqual(expectedAll)
    expect(getBaiShouCloudEmailSuggestions('alice @')).toEqual(expectedAll)
    expect(getBaiShouCloudEmailSuggestions('alice ＠ ')).toEqual(expectedAll)
    expect(getBaiShouCloudEmailSuggestions('alice\u200B@')).toEqual(expectedAll)

    expect(getBaiShouCloudEmailSuggestions('alice＠g')).toEqual(['alice@gmail.com'])
    expect(getBaiShouCloudEmailSuggestions('alice@ g')).toEqual(['alice@gmail.com'])
    expect(getBaiShouCloudEmailSuggestions('alice＠qq。')).toEqual(['alice@qq.com'])
    expect(getBaiShouCloudEmailSuggestions('alice@gmail．c')).toEqual(['alice@gmail.com'])

    // Exact ASCII match auto-collapses, while full-width / spaced form still offers ASCII fix candidate
    expect(getBaiShouCloudEmailSuggestions('alice@gmail.com')).toEqual([])
    expect(getBaiShouCloudEmailSuggestions('alice＠gmail.com')).toEqual(['alice@gmail.com'])
    expect(getBaiShouCloudEmailSuggestions('alice @gmail.com')).toEqual(['alice@gmail.com'])
  })
})
