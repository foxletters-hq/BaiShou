// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StorageSettingsCard } from '../index'

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: vi.fn() },
  useTranslation: () => ({
    t: (
      key: string,
      defaultVal?: string | Record<string, unknown>,
      opts?: Record<string, unknown>
    ) => {
      const vars = (typeof defaultVal === 'object' && defaultVal !== null ? defaultVal : opts) ?? {}
      const template =
        typeof defaultVal === 'string'
          ? defaultVal
          : typeof vars.defaultValue === 'string'
            ? vars.defaultValue
            : key
      return template.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? `{{${k}}}`))
    }
  })
}))

describe('StorageSettingsCard', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders 3 horizontal storage rows with inline right-aligned action buttons and compact badges', () => {
    const onMigrateDirectory = vi.fn()
    const onChangeDirectory = vi.fn()
    const onChangeExternalJournalsDirectory = vi.fn()
    const onClearExternalJournalsDirectory = vi.fn()
    const onChangeExternalSummariesDirectory = vi.fn()
    const onClearExternalSummariesDirectory = vi.fn()

    const { container } = render(
      <StorageSettingsCard
        embedded
        isLast
        storageRootPath={'D:\\Data\\BaiShou_Root'}
        externalJournalsPath={'D:\\Notes\\Journals'}
        externalJournalsFileCount={67}
        externalJournalsPathAvailable={false}
        externalSummariesPath={null}
        externalSummariesDefaultPath={'D:\\Data\\BaiShou_Root\\Personal\\Archives'}
        externalSummariesFileCount={12}
        externalSummariesFileCounts={{ weekly: 8, monthly: 3, quarterly: 1, yearly: 0 }}
        onMigrateDirectory={onMigrateDirectory}
        onChangeDirectory={onChangeDirectory}
        onChangeExternalJournalsDirectory={onChangeExternalJournalsDirectory}
        onClearExternalJournalsDirectory={onClearExternalJournalsDirectory}
        onChangeExternalSummariesDirectory={onChangeExternalSummariesDirectory}
        onClearExternalSummariesDirectory={onClearExternalSummariesDirectory}
      />
    )

    fireEvent.click(screen.getByText('存储管理'))

    const rows = container.querySelectorAll('.storage-settings-row')
    expect(rows).toHaveLength(3)

    // Each row contains both .storage-settings-main (left) and .storage-settings-actions (right) inline
    rows.forEach((row) => {
      expect(row.querySelector('.storage-settings-main')).toBeTruthy()
      expect(row.querySelector('.storage-settings-actions')).toBeTruthy()
    })

    expect(screen.getByText('数据根目录')).toBeTruthy()
    expect(screen.getByText('D:\\Data\\BaiShou_Root').getAttribute('title')).toBe(
      'D:\\Data\\BaiShou_Root'
    )

    expect(screen.getByText('外部日记目录')).toBeTruthy()
    expect(screen.getByText('自定义')).toBeTruthy()
    expect(screen.getByText('已识别 67 篇日记 Markdown')).toBeTruthy()
    expect(screen.getByText('该路径在本机不可访问（可能来自其他设备的同步配置）')).toBeTruthy()

    expect(screen.getByText('外部总结目录')).toBeTruthy()
    expect(screen.getByText('默认')).toBeTruthy()
    const summaryCountBadge = screen.getByText('已识别 12 篇总结 Markdown')
    expect(summaryCountBadge.getAttribute('title')).toBe('其中周记 8 · 月记 3 · 季报 1 · 年记 0')

    fireEvent.click(screen.getByRole('button', { name: '迁移数据目录' }))
    expect(onMigrateDirectory).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '更换目录' }))
    expect(onChangeDirectory).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '恢复默认目录' }))
    expect(onClearExternalJournalsDirectory).toHaveBeenCalledTimes(1)
  })

  it('renders attachment management as a structured 4th horizontal row when onNavigateToAttachments is provided', () => {
    const onNavigateToAttachments = vi.fn()

    const { container } = render(
      <StorageSettingsCard
        storageRootPath="/data/root"
        onChangeDirectory={vi.fn()}
        onChangeExternalJournalsDirectory={vi.fn()}
        onChangeExternalSummariesDirectory={vi.fn()}
        onNavigateToAttachments={onNavigateToAttachments}
      />
    )

    fireEvent.click(screen.getByText('存储管理'))

    const rows = container.querySelectorAll('.storage-settings-row')
    expect(rows).toHaveLength(4)

    expect(screen.getByText('附件管理')).toBeTruthy()
    expect(screen.getByText('管理所有对话附件，支持批量删除')).toBeTruthy()

    const manageBtn = screen.getByRole('button', { name: '管理附件' })
    expect(manageBtn.closest('.storage-settings-actions')).toBeTruthy()
    fireEvent.click(manageBtn)
    expect(onNavigateToAttachments).toHaveBeenCalledTimes(1)
  })
})
