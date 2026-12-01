import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UI_LOCALE_CATALOGS, type UiLocaleCode } from '../locales/all-locales'

const LOCALES_ROOT = join(__dirname, '../locales')
const REPO_ROOT = resolve(__dirname, '../../../../..')
const EXPECTED_LOCALES: UiLocaleCode[] = ['zh', 'en', 'ja', 'zh-TW']
const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'out',
  'build',
  '.git',
  '.expo',
  '.turbo',
  'coverage'
])

function flattenCatalog(
  node: Record<string, unknown>,
  prefix = '',
  out: Record<string, string> = {}
): Record<string, string> {
  for (const [k, v] of Object.entries(node)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flattenCatalog(v as Record<string, unknown>, key, out)
    } else if (typeof v === 'string') {
      out[key] = v
    }
  }
  return out
}

function extractMustacheVars(value: string): string[] {
  return [
    ...new Set([...value.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1]!))
  ].sort()
}

function extractDollarVars(value: string): string[] {
  return [
    ...new Set(
      [...value.matchAll(/\$(?:\{([a-zA-Z0-9_]+)\}|([a-zA-Z_][a-zA-Z0-9_]*))/g)].map(
        (m) => (m[1] || m[2])!
      )
    )
  ].sort()
}

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(ent.name)) continue
    const full = join(dir, ent.name)
    if (ent.isDirectory()) {
      collectSourceFiles(full, out)
    } else if (
      /\.(ts|tsx)$/.test(ent.name) &&
      !ent.name.endsWith('.test.ts') &&
      !ent.name.endsWith('.test.tsx') &&
      !full.includes('__tests__')
    ) {
      out.push(full)
    }
  }
  return out
}

describe('i18n locales integrity, placeholder consistency, and max-lines boundary', () => {
  it('should ensure all four locale directories have the exact same list of JSON fragments', () => {
    const fileLists: Record<string, string[]> = {}
    for (const locale of EXPECTED_LOCALES) {
      const files = readdirSync(join(LOCALES_ROOT, locale))
        .filter((f) => f.endsWith('.json'))
        .sort()
      fileLists[locale] = files
    }

    const baseline = fileLists['zh']!
    expect(baseline.length).toBeGreaterThanOrEqual(15)

    for (const locale of EXPECTED_LOCALES) {
      expect(fileLists[locale], `${locale} fragment list does not match zh`).toEqual(baseline)
    }
  })

  it('should strictly enforce that every single i18n file (JSON and TS) is <= 500 lines', () => {
    for (const locale of EXPECTED_LOCALES) {
      const dir = join(LOCALES_ROOT, locale)
      const allFiles = readdirSync(dir)
      for (const file of allFiles) {
        const fullPath = join(dir, file)
        const content = readFileSync(fullPath, 'utf8')
        const lineCount = content.split('\n').length
        expect(
          lineCount,
          `File ${locale}/${file} exceeds 500 lines limit: actual ${lineCount}`
        ).toBeLessThanOrEqual(500)
      }
    }
  })

  it('should build all four locale catalogs with zero backticks and consistent placeholder styles', () => {
    const flatByLocale: Record<UiLocaleCode, Record<string, string>> = {
      zh: flattenCatalog(UI_LOCALE_CATALOGS.zh as unknown as Record<string, unknown>),
      en: flattenCatalog(UI_LOCALE_CATALOGS.en as unknown as Record<string, unknown>),
      ja: flattenCatalog(UI_LOCALE_CATALOGS.ja as unknown as Record<string, unknown>),
      'zh-TW': flattenCatalog(UI_LOCALE_CATALOGS['zh-TW'] as unknown as Record<string, unknown>)
    }

    for (const locale of EXPECTED_LOCALES) {
      const flat = flatByLocale[locale]
      expect(Object.keys(flat).length).toBeGreaterThanOrEqual(500)
      for (const [key, val] of Object.entries(flat)) {
        expect(val.includes('`'), `Backtick forbidden in ${locale}:${key}`).toBe(false)
      }
    }

    const requiredHistoryKeys = [
      'diary.history_retention_label',
      'diary.history_retention_value',
      'diary.history_retention_saved',
      'diary.history_retention_saved_pending',
      'diary.history_delete_action',
      'diary.history_delete_confirm',
      'diary.history_deleting',
      'diary.history_delete_success',
      'diary.history_delete_failed',
      'diary.history_clear_local_action',
      'diary.history_clear_local_confirm',
      'diary.history_clear_local_success',
      'diary.history_cloud_head_badge',
      'diary.history_cloud_head_protected',
      'diary.history_latest_badge',
      'diary.history_clear_local_modal_title',
      'diary.history_clear_local_modal_desc',
      'diary.history_clear_local_modal_confirm',
      'diary.history_err_latest_protected',
      'official_cloud.versions_modal_title',
      'official_cloud.versions_page_title',
      'official_cloud.versions_help_label',
      'official_cloud.versions_help_content',
      'official_cloud.versions_state_deleted_empty',
      'official_cloud.versions_undated_list_title',
      'official_cloud.versions_back_to_calendar',
      'official_cloud.quota_addon_suffix',
      'official_cloud.quota_download_help_title',
      'official_cloud.quota_download_base_line',
      'official_cloud.quota_download_reset_line',
      'official_cloud.quota_download_addon_independent_detail',
      'official_cloud.quota_download_addon_legacy_detail',
      'official_cloud.quota_download_addon_none',
      'official_cloud.quota_download_rule_hint',
      'official_cloud.plans_page_title',
      'official_cloud.plan_price_unit_monthly',
      'official_cloud.plan_price_unit_quarterly',
      'official_cloud.plan_price_unit_yearly',
      'official_cloud.plan_yearly_save_badge',
      'official_cloud.plan_metric_storage_label',
      'official_cloud.plan_metric_download_label',
      'official_cloud.plan_metric_devices_label',
      'official_cloud.plan_metric_devices_value',
      'official_cloud.redeem_card_title',
      'official_cloud.redeem_card_desc',
      'official_cloud.plans_e2ee_storage_note',
      'official_cloud.plans_why_price_trigger',
      'official_cloud.plans_why_price_title',
      'official_cloud.plans_why_price_content',
      'official_cloud.versions_undated_list_title',
      'official_cloud.versions_latest_only_protected_hint',
      'official_cloud.versions_latest_selected_protected_hint',
      'official_cloud.versions_vault_picker_title',
      'official_cloud.versions_vault_search_placeholder',
      'official_cloud.versions_vault_search_empty',
      'official_cloud.versions_vault_page_info',
      'official_cloud.addon_grace_remaining_minutes',
      'official_cloud.addon_grace_remaining_hours',
      'official_cloud.addon_grace_remaining_hours_minutes',
      'official_cloud.checkout_addon_grace_critical_alert',
      'official_cloud.checkout_addon_grace_warning_alert',
      'official_cloud.addon_card_desc_readonly',
      'official_cloud.celebrate_addon_readonly_desc',
      'official_cloud.celebrate_addon_readonly_pill',
      'official_cloud.celebrate_addon_readonly_hint',
      'official_cloud.quota_download_addon_readonly_detail',
      'official_cloud.quota_download_addon_readonly_inline',
      'official_cloud.quota_download_addon_frozen_paused',
      'data_sync.error_cloud_download_traffic_exceeded_readonly',
      'data_sync.error_cloud_download_traffic_exceeded_readonly_until'
    ]
    for (const locale of EXPECTED_LOCALES) {
      for (const key of requiredHistoryKeys) {
        expect(flatByLocale[locale][key], `Missing ${key} in ${locale}`).toBeTruthy()
      }
      for (const val of Object.values(flatByLocale[locale])) {
        expect(val).not.toContain('7 天内进入自动清理队列')
        expect(val).not.toContain('7 天內進入自動清理佇列')
        expect(val).not.toContain('7-day deletion queue')
        expect(val).not.toContain('7 日以内に自動削除キューへ移行')
      }
      expect(flatByLocale[locale]['official_cloud.versions_modal_title']).toBe(
        flatByLocale[locale]['official_cloud.versions_page_title']
      )
      expect(
        extractMustacheVars(flatByLocale[locale]['diary.history_clear_local_modal_desc']!)
      ).toEqual(['count'])
      expect(
        extractMustacheVars(flatByLocale[locale]['official_cloud.quota_download_base_line']!)
      ).toEqual(['total', 'used'])
      expect(
        extractMustacheVars(flatByLocale[locale]['official_cloud.quota_download_reset_line']!)
      ).toEqual(['date'])
      expect(
        extractMustacheVars(
          flatByLocale[locale]['official_cloud.quota_download_addon_independent_detail']!
        )
      ).toEqual(['date', 'remaining', 'total', 'used'])
      expect(
        extractMustacheVars(
          flatByLocale[locale]['official_cloud.quota_download_addon_legacy_detail']!
        )
      ).toEqual(['size'])
      expect(
        extractMustacheVars(flatByLocale[locale]['official_cloud.plan_metric_devices_value']!)
      ).toEqual(['count'])
      expect(
        extractMustacheVars(flatByLocale[locale]['official_cloud.plan_yearly_save_badge']!)
      ).toEqual(['percent'])
      expect(
        extractMustacheVars(flatByLocale[locale]['official_cloud.versions_vault_page_info']!)
      ).toEqual(['page', 'total', 'totalPages'])
      expect(
        extractMustacheVars(
          flatByLocale[locale]['official_cloud.checkout_addon_grace_critical_alert']!
        )
      ).toEqual(['deadline', 'remaining'])
      expect(
        extractMustacheVars(
          flatByLocale[locale]['official_cloud.checkout_addon_grace_warning_alert']!
        )
      ).toEqual(['days', 'deadline'])
      expect(
        extractMustacheVars(
          flatByLocale[locale]['official_cloud.quota_download_addon_readonly_detail']!
        )
      ).toEqual(['addonExpiresAt', 'readonlyDeadline', 'remaining', 'total', 'used'])
      expect(
        extractMustacheVars(
          flatByLocale[locale]['official_cloud.quota_download_addon_frozen_paused']!
        )
      ).toEqual(['addonExpiresAt', 'remaining'])
      expect(flatByLocale[locale]['official_cloud.plan_human_sakura']).toContain('100')
      expect(flatByLocale[locale]['official_cloud.plan_human_breeze']).toContain('2,000')
      expect(flatByLocale[locale]['official_cloud.plan_human_amber']).toContain('6,000')
      expect(flatByLocale[locale]['official_cloud.plan_human_serene']).toContain('20,000')
    }

    // Forbid mixing $var vs {{var}} placeholder styles across locales for the same key
    const styleMismatches: string[] = []
    for (const [key, zhVal] of Object.entries(flatByLocale.zh)) {
      const zhHasMustache = extractMustacheVars(zhVal).length > 0
      const zhHasDollar = extractDollarVars(zhVal).length > 0
      for (const locale of ['en', 'ja', 'zh-TW'] as const) {
        const locVal = flatByLocale[locale][key]
        if (locVal === undefined) continue
        const locHasMustache = extractMustacheVars(locVal).length > 0
        const locHasDollar = extractDollarVars(locVal).length > 0
        if ((zhHasMustache && locHasDollar) || (zhHasDollar && locHasMustache)) {
          styleMismatches.push(
            `${key}: zh=${JSON.stringify(zhVal)} vs ${locale}=${JSON.stringify(locVal)}`
          )
        }
      }
    }
    expect(styleMismatches).toEqual([])
  })

  it('should verify parity of top-level namespaces between zh and other locales', () => {
    const zhKeys = Object.keys(UI_LOCALE_CATALOGS.zh).sort()
    for (const locale of EXPECTED_LOCALES) {
      const keys = Object.keys(UI_LOCALE_CATALOGS[locale]).sort()
      expect(keys, `${locale} top-level namespaces differ from zh`).toEqual(zhKeys)
    }
  })

  it('should ensure no {{var}} locale key is called via legacy .replace($var) without interpolation options', () => {
    const zhFlat = flattenCatalog(UI_LOCALE_CATALOGS.zh as unknown as Record<string, unknown>)
    const files = [
      ...collectSourceFiles(join(REPO_ROOT, 'apps')),
      ...collectSourceFiles(join(REPO_ROOT, 'packages'))
    ]
    const violations: string[] = []
    const headRegex = /\b(?:i18n\.)?t\(\s*(['"])([a-zA-Z0-9_.-]+)\1/g

    for (const file of files) {
      const src = readFileSync(file, 'utf8')
      let headMatch: RegExpExecArray | null
      headRegex.lastIndex = 0
      while ((headMatch = headRegex.exec(src)) !== null) {
        const key = headMatch[2]!
        const zhVal = zhFlat[key]
        if (!zhVal) continue

        const mustacheVars = extractMustacheVars(zhVal)
        const dollarVars = extractDollarVars(zhVal)
        if (mustacheVars.length === 0 && dollarVars.length === 0) continue

        const openParenIdx = src.indexOf('(', headMatch.index)
        let depth = 1
        let cursor = openParenIdx + 1
        let quote: string | null = null
        while (cursor < src.length && depth > 0) {
          const ch = src[cursor]!
          if (quote) {
            if (ch === '\\') cursor += 1
            else if (ch === quote) quote = null
          } else if (ch === "'" || ch === '"' || ch === '`') {
            quote = ch
          } else if (ch === '(') {
            depth += 1
          } else if (ch === ')') {
            depth -= 1
          }
          cursor += 1
        }
        if (depth !== 0) continue

        const callBody = src.slice(headMatch.index + headMatch[0].length, cursor - 1)
        const trailing = src.slice(cursor, Math.min(src.length, cursor + 240))
        const replaceChainMatch = /^(?:\s*\.replace\([\s\S]{0,160}?\))+/.exec(trailing)
        const replaceChain = replaceChainMatch?.[0] ?? ''

        const relFile = file.slice(REPO_ROOT.length + 1).replace(/\\/g, '/')
        const lineNo = src.slice(0, headMatch.index).split('\n').length

        if (mustacheVars.length > 0 && replaceChain.includes('$') && !callBody.includes('{')) {
          violations.push(
            `${relFile}:${lineNo} calls ${key} (${JSON.stringify(zhVal)}) with .replace($...) and no interpolation object`
          )
        } else if (
          mustacheVars.length > 0 &&
          !callBody.includes('{') &&
          !replaceChain.includes('{{')
        ) {
          violations.push(
            `${relFile}:${lineNo} calls ${key} (${JSON.stringify(zhVal)}) without passing interpolation object`
          )
        }
        if (
          dollarVars.length > 0 &&
          mustacheVars.length === 0 &&
          !replaceChain.includes('.replace(') &&
          /,\s*\{/.test(callBody)
        ) {
          violations.push(
            `${relFile}:${lineNo} calls ${key} (${JSON.stringify(zhVal)}) with {options} instead of .replace($...)`
          )
        }
      }
    }

    expect(violations).toEqual([])
  }, 30_000)
})
