import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VaultDiaryHistoryGroup } from '@baishou/shared'

const toastSpies = vi.hoisted(() => ({
  showSuccess: vi.fn(),
  showError: vi.fn(),
  showInfo: vi.fn()
}))

const confirmSpy = vi.hoisted(() => vi.fn().mockResolvedValue(true))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (
        key: string,
        defaultValue?: string | Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => {
        if (key === 'common.weekdays') {
          return ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']
        }
        const base = typeof defaultValue === 'string' ? defaultValue : key
        const params =
          typeof defaultValue === 'object' && defaultValue !== null ? defaultValue : opts
        if (!params) return base
        return base.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params[k] ?? ''))
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => toastSpies,
  useDialog: () => ({ confirm: confirmSpy }),
  HelpTooltip: ({
    content,
    ...rest
  }: React.HTMLAttributes<HTMLSpanElement> & { content?: React.ReactNode }) => (
    <span data-testid="tm-help-tooltip" {...rest}>
      {content}
    </span>
  ),
  computeDiaryLineDiff: (cur: string, target: string) => [
    { type: 'remove' as const, text: cur },
    { type: 'add' as const, text: target }
  ],
  formatHistoryByteSize: (bytes: number) => `${bytes} B`,
  formatHistoryTimestamp: (iso: string) => iso.slice(0, 16),
  hasDiaryHistoryLocalSource: (item?: { sources?: string[]; source?: string }) =>
    Boolean(item?.sources?.includes('local') || item?.source === 'local'),
  resolveDiaryHistorySources: (item?: {
    sources?: Array<'local' | 'cloud'>
    source?: 'local' | 'cloud'
  }) => item?.sources ?? (item?.source ? [item.source] : []),
  Button: ({
    children,
    isLoading,
    disabled,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { isLoading?: boolean }) => (
    <button {...rest} disabled={Boolean(disabled || isLoading)}>
      {children}
    </button>
  ),
  Input: React.forwardRef<
    HTMLInputElement,
    React.InputHTMLAttributes<HTMLInputElement> & {
      leading?: React.ReactNode
      trailing?: React.ReactNode
      fieldSize?: string
    }
  >(function MockInput({ leading, trailing, fieldSize: _fieldSize, ...rest }, ref) {
    return (
      <div>
        {leading}
        <input ref={ref} {...rest} />
        {trailing}
      </div>
    )
  }),
  Pagination: ({
    current,
    total,
    onChange
  }: {
    current: number
    total: number
    onChange: (page: number) => void
  }) => (
    <nav aria-label="pagination">
      <button type="button" disabled={current <= 1} onClick={() => onChange(current - 1)}>
        上一页
      </button>
      <span>{`${current}/${total}`}</span>
      <button type="button" disabled={current >= total} onClick={() => onChange(current + 1)}>
        下一页
      </button>
    </nav>
  ),
  Modal: ({
    isOpen,
    title,
    children
  }: {
    isOpen: boolean
    title?: React.ReactNode
    children: React.ReactNode
  }) =>
    isOpen ? (
      <div role="dialog">
        <div data-testid="modal-header">{title}</div>
        <div>{children}</div>
      </div>
    ) : null,
  SegmentedControl: ({
    value,
    onChange,
    options
  }: {
    value: string
    onChange: (val: string) => void
    options: Array<{ value: string; label: React.ReactNode }>
  }) => (
    <div>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={value === opt.value}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}))

import { OfficialCloudVersionsModal } from '../official-cloud/OfficialCloudVersionsModal'

function makeEntry(
  vaultName: string,
  vaultKey: string,
  dateKey: string,
  isDeleted: boolean,
  hasCloud = true,
  hasLocal = false
) {
  const [y, m] = dateKey.split('-')
  return {
    id: `${vaultKey}::${dateKey}`,
    vaultName,
    vaultDirName: vaultName,
    vaultKey,
    relPath: `${vaultName}/Journals/${y}/${m}/${dateKey}.md`,
    dateKey,
    displayName: dateKey,
    isDeleted,
    hasCloud,
    hasLocal,
    lastModified: `${dateKey}T10:00:00.000Z`
  }
}

const MOCK_GROUPS: VaultDiaryHistoryGroup[] = [
  {
    vaultName: 'Personal',
    vaultDirName: 'Personal',
    vaultKey: 'vault-personal',
    totalCount: 2,
    deletedCount: 1,
    entries: [
      makeEntry('Personal', 'vault-personal', '2026-11-16', false, true, true),
      makeEntry('Personal', 'vault-personal', '2026-10-05', true, true, false)
    ]
  },
  {
    vaultName: 'Work',
    vaultDirName: 'Work',
    vaultKey: 'vault-work',
    totalCount: 1,
    deletedCount: 1,
    entries: [makeEntry('Work', 'vault-work', '2026-09-12', true, false, true)]
  }
]

describe('OfficialCloudVersionsModal calendar time machine & detail interactions', () => {
  const getTimeMachineIndexMock = vi.fn()
  const listTimeMachineVersionsMock = vi.fn()
  const previewTimeMachineVersionMock = vi.fn()
  const restoreTimeMachineVersionMock = vi.fn()
  const deleteTimeMachineVersionMock = vi.fn()
  const purgeTimeMachineHistoryMock = vi.fn()

  beforeEach(() => {
    toastSpies.showSuccess.mockReset()
    toastSpies.showError.mockReset()
    toastSpies.showInfo.mockReset()
    confirmSpy.mockReset().mockResolvedValue(true)

    getTimeMachineIndexMock.mockReset().mockResolvedValue({
      groups: MOCK_GROUPS,
      cloudAccessible: true,
      cloudError: null
    })
    listTimeMachineVersionsMock.mockReset()
    previewTimeMachineVersionMock.mockReset()
    restoreTimeMachineVersionMock.mockReset()
    deleteTimeMachineVersionMock.mockReset()
    purgeTimeMachineHistoryMock.mockReset()

    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          getTimeMachineIndex: getTimeMachineIndexMock,
          listTimeMachineVersions: listTimeMachineVersionsMock,
          previewTimeMachineVersion: previewTimeMachineVersionMock,
          restoreTimeMachineVersion: restoreTimeMachineVersionMock,
          deleteTimeMachineVersion: deleteTimeMachineVersionMock,
          purgeTimeMachineHistory: purgeTimeMachineHistoryMock
        }
      }
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('renders clean title without "30 天", "?" help tooltip, calendar-only view in "all" mode, and cross-month deleted list', async () => {
    render(<OfficialCloudVersionsModal isOpen onClose={vi.fn()} />)

    const header = await screen.findByTestId('modal-header')
    expect(screen.getByText('历史版本时光机')).toBeTruthy()
    expect(header.textContent).not.toContain('30 天日记历史版本时光机')

    const tooltip = screen.getByTestId('tm-help-tooltip')
    expect(tooltip.textContent).toContain('双重守护来源')
    expect(tooltip.textContent).toContain('已删除（红点）')

    expect(await screen.findByText('2026 年 11 月')).toBeTruthy()
    expect(screen.getByRole('button', { name: '2026-11-16' })).toBeTruthy()
    // 全部日记模式下：仅展示 7 列月历网格，不再渲染月度列表或「其他未注明日期的日记」冗余区块
    expect(screen.queryByText('2026 年 11 月记录')).toBeNull()
    expect(screen.queryByText('其他未注明日期的日记')).toBeNull()

    // 切换到无记录的 12 月，展示一键跳回最新有记录月份按钮
    fireEvent.click(screen.getByRole('button', { name: '下一个月' }))
    expect(screen.getByText('2026 年 12 月')).toBeTruthy()
    const jumpBtn = screen.getByRole('button', { name: '跳至 2026-11' })
    fireEvent.click(jumpBtn)
    expect(screen.getByText('2026 年 11 月')).toBeTruthy()

    // 切换到「已删除」：隐藏日历，直接跨月展示已删除日记汇总列表
    fireEvent.click(screen.getByRole('button', { name: /已删除 \(1\)/ }))
    expect(screen.queryByText('2026 年 11 月')).toBeNull()
    expect(screen.getByText('已删除日记（可找回 / 彻底清除）')).toBeTruthy()
    expect(screen.getByText(/2026-10-05/)).toBeTruthy()
  })

  it('opens searchable paginated vault picker (.baishou-menu-popup), filters/paginates vaults, and closes only dropdown on Escape', async () => {
    const eightGroups: VaultDiaryHistoryGroup[] = Array.from({ length: 8 }, (_, i) => {
      const idx = i + 1
      const name = idx === 7 ? 'ArchiveVault' : `Space_${idx}`
      const month = String((idx % 9) + 1).padStart(2, '0')
      const dateKey = `2026-${month}-10`
      return {
        vaultName: name,
        vaultDirName: name,
        vaultKey: `vault-${idx}`,
        totalCount: idx,
        deletedCount: idx % 2 === 0 ? 1 : 0,
        entries: [makeEntry(name, `vault-${idx}`, dateKey, idx % 2 === 0)]
      }
    })
    getTimeMachineIndexMock.mockResolvedValueOnce({
      groups: eightGroups,
      cloudAccessible: true,
      cloudError: null
    })

    const onCloseModal = vi.fn()
    render(<OfficialCloudVersionsModal isOpen onClose={onCloseModal} />)

    const pickerTrigger = await screen.findByRole('button', { name: '选择小窝: Space_1' })
    expect(screen.getByText('共 8 个小窝')).toBeTruthy()
    fireEvent.click(pickerTrigger)

    const popupRegion = screen.getByRole('region', { name: '选择小窝' })
    expect(popupRegion.className).toContain('baishou-menu-popup')
    expect(screen.getByText('第 1 / 2 页（共 8 个小窝）')).toBeTruthy()
    expect(within(popupRegion).getAllByRole('option')).toHaveLength(6)
    expect(within(popupRegion).queryByText('ArchiveVault')).toBeNull()

    // 切换到第 2 页，展示第 7、8 个小窝
    fireEvent.click(within(popupRegion).getByRole('button', { name: '下一页' }))
    expect(screen.getByText('第 2 / 2 页（共 8 个小窝）')).toBeTruthy()
    expect(within(popupRegion).getAllByRole('option')).toHaveLength(2)
    expect(within(popupRegion).getByText('ArchiveVault')).toBeTruthy()

    // 在第 2 页输入搜索词：自动重置到第 1 页并按名称大小写不敏感过滤
    const searchInput = screen.getByPlaceholderText('搜索小窝名称…')
    fireEvent.change(searchInput, { target: { value: 'archive' } })
    expect(screen.getByText('第 1 / 1 页（共 1 个小窝）')).toBeTruthy()
    expect(within(popupRegion).getAllByRole('option')).toHaveLength(1)

    // 无匹配结果时显示空提示
    fireEvent.change(searchInput, { target: { value: 'non-existent-vault' } })
    expect(screen.getByText('未找到匹配的小窝')).toBeTruthy()

    // 按 Escape 仅关闭小窝下拉框，绝不误关外层时光机主弹窗
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: '选择小窝' })).toBeNull()
    expect(onCloseModal).not.toHaveBeenCalled()

    // 重新打开并选中 ArchiveVault，验证切换生效
    fireEvent.click(pickerTrigger)
    const reopenedRegion = screen.getByRole('region', { name: '选择小窝' })
    fireEvent.click(within(reopenedRegion).getByRole('button', { name: '下一页' }))
    fireEvent.click(within(reopenedRegion).getByRole('option', { name: /ArchiveVault/ }))
    expect(screen.queryByRole('region', { name: '选择小窝' })).toBeNull()
    expect(await screen.findByRole('button', { name: '2026-08-10' })).toBeTruthy()
  })

  it('shows "已删除 · 无留存快照" instead of "可找回" when a deleted entry has 0 snapshots, and supports returning to calendar', async () => {
    listTimeMachineVersionsMock.mockResolvedValue({
      versions: [],
      isDeletedEntry: true,
      currentDiskContent: null,
      resolvedLocalVaultKey: 'vault-work',
      cloudError: null
    })

    render(<OfficialCloudVersionsModal isOpen onClose={vi.fn()} />)

    // 通过小窝选择器切换到 Work 小窝并进入已删除日记详情
    const pickerTrigger = await screen.findByRole('button', { name: '选择小窝: Personal' })
    fireEvent.click(pickerTrigger)
    const popupRegion = screen.getByRole('region', { name: '选择小窝' })
    fireEvent.click(within(popupRegion).getByRole('option', { name: /Work/ }))

    const dayBtn = await screen.findByRole('button', { name: '2026-09-12' })
    fireEvent.click(dayBtn)

    expect(await screen.findByText('已删除 · 无留存快照')).toBeTruthy()
    expect(screen.queryByText('已删除 · 可找回')).toBeNull()
    expect(screen.getByText('该文件暂无历史版本记录')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /返回日历/ }))
    expect(await screen.findByText('2026 年 9 月')).toBeTruthy()
  })

  it('keeps purge/delete/restore buttons persistently mounted with disabled state + protected hint, and enables actions on archived snapshot', async () => {
    listTimeMachineVersionsMock.mockResolvedValue({
      versions: [
        {
          id: 'local:current',
          source: 'local',
          sources: ['local', 'cloud'],
          localVersionId: 'local:current',
          cloudVersionId: 'cloud:Personal%2FJournals%2F2026%2F11%2F2026-11-16.md::head~r2~sha',
          createdAt: '2026-11-16T10:00:00.000Z',
          sizeBytes: 240,
          isLatest: true,
          isCloudHead: true
        },
        {
          id: 'local:old-1',
          source: 'local',
          sources: ['local', 'cloud'],
          localVersionId: 'local:old-1',
          cloudVersionId: 'cloud:Personal%2FJournals%2F2026%2F11%2F2026-11-16.md::ver-old-1',
          createdAt: '2026-11-16T08:30:00.000Z',
          sizeBytes: 180,
          summaryLabel: '修改前快照 · r1',
          isLatest: false
        }
      ],
      isDeletedEntry: false,
      currentDiskContent: '当前最新日记内容',
      resolvedLocalVaultKey: 'vault-personal',
      cloudError: null
    })

    previewTimeMachineVersionMock.mockImplementation(async (args: { versionId: string }) => ({
      id: args.versionId,
      source: 'local',
      createdAt: '2026-11-16T08:30:00.000Z',
      editorContent:
        args.versionId === 'local:old-1' ? '早晨写下的旧版日记内容' : '当前最新日记内容',
      charCount: 11
    }))
    restoreTimeMachineVersionMock.mockResolvedValue({
      restoredRelPath: 'Personal/Journals/2026/11/2026-11-16.md',
      localFilePath: '/tmp/Personal/Journals/2026/11/2026-11-16.md',
      sizeBytes: 180
    })
    deleteTimeMachineVersionMock.mockResolvedValue({
      deletedLocal: true,
      deletedCloud: true,
      prunedCount: 1,
      freedBytes: 180
    })
    purgeTimeMachineHistoryMock.mockResolvedValue({
      prunedCount: 1,
      freedBytes: 180,
      localClearedCount: 1
    })

    const onClose = vi.fn()
    const onVersionRestored = vi.fn()
    render(
      <OfficialCloudVersionsModal isOpen onClose={onClose} onVersionRestored={onVersionRestored} />
    )

    fireEvent.click(await screen.findByRole('button', { name: '2026-11-16' }))

    expect(await screen.findByText('正常存在')).toBeTruthy()
    expect(await screen.findByText('当前最新日记内容')).toBeTruthy()

    // 第 0 条受保护且存在旧快照：三个按钮常驻，删除/恢复置灰禁用，彻底清除历史可用，展示受保护提示
    const purgeBtnInitial = screen.getByRole('button', {
      name: /彻底清除历史/
    }) as HTMLButtonElement
    const deleteBtnInitial = screen.getByRole('button', { name: '删除此版本' }) as HTMLButtonElement
    const restoreBtnInitial = screen.getByRole('button', {
      name: /恢复此版本/
    }) as HTMLButtonElement
    expect(purgeBtnInitial.disabled).toBe(false)
    expect(deleteBtnInitial.disabled).toBe(true)
    expect(restoreBtnInitial.disabled).toBe(true)
    expect(screen.getByText(/当前选中的是正在使用的最新正文（受保护不可删除）/)).toBeTruthy()

    // 选中第 2 条旧版快照：保护提示消失，删除与恢复按钮激活可用
    const versionOptions = screen.getAllByRole('option')
    fireEvent.click(versionOptions[1]!)
    expect(await screen.findByText('早晨写下的旧版日记内容')).toBeTruthy()
    expect(screen.queryByText(/当前选中的是正在使用的最新正文（受保护不可删除）/)).toBeNull()
    expect((screen.getByRole('button', { name: '删除此版本' }) as HTMLButtonElement).disabled).toBe(
      false
    )
    expect((screen.getByRole('button', { name: /恢复此版本/ }) as HTMLButtonElement).disabled).toBe(
      false
    )

    // 切换差异对比
    fireEvent.click(screen.getByRole('button', { name: '差异对比' }))
    expect(screen.getByText('当前最新日记内容')).toBeTruthy()
    expect(screen.getByText('早晨写下的旧版日记内容')).toBeTruthy()

    // 二级确认弹窗打开期间按 Escape 不应误关时光机主弹窗
    let resolveConfirm!: (ok: boolean) => void
    confirmSpy.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveConfirm = resolve
        })
    )
    fireEvent.click(screen.getByRole('button', { name: /恢复此版本/ }))
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    resolveConfirm(true)

    await waitFor(() => {
      expect(restoreTimeMachineVersionMock).toHaveBeenCalledTimes(1)
      expect(onVersionRestored).toHaveBeenCalledTimes(1)
    })

    // 重新选中旧版并测试删除单版本与彻底清除历史
    fireEvent.click(screen.getAllByRole('option')[1]!)
    fireEvent.click(await screen.findByRole('button', { name: '删除此版本' }))
    await waitFor(() => {
      expect(deleteTimeMachineVersionMock).toHaveBeenCalledTimes(1)
    })

    fireEvent.click(screen.getByRole('button', { name: /彻底清除历史/ }))
    await waitFor(() => {
      expect(purgeTimeMachineHistoryMock).toHaveBeenCalledWith(
        expect.objectContaining({
          relPath: 'Personal/Journals/2026/11/2026-11-16.md',
          archivedCloudVersionIds: ['ver-old-1']
        })
      )
    })
  })

  it('shows "正常存在" (never mislabeled deleted), single-latest protected hint, enabled restore for unsynced remote vault, and clear stale-main preview hint', async () => {
    // 模拟跨端小窝云端正常存在、仅 1 份最新正文、本机尚未同步落盘，且热更新未重启主进程导致无 previewTimeMachineVersion
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          getTimeMachineIndex: getTimeMachineIndexMock,
          listTimeMachineVersions: vi.fn().mockResolvedValue({
            versions: [
              {
                id: 'cloud:Personal%2FJournals%2F2026%2F11%2F2026-11-16.md::head~r1~sha',
                source: 'cloud',
                sources: ['cloud'],
                cloudVersionId:
                  'cloud:Personal%2FJournals%2F2026%2F11%2F2026-11-16.md::head~r1~sha',
                createdAt: '2026-11-16T10:00:00.000Z',
                sizeBytes: 256,
                isLatest: true,
                isCloudHead: true
              }
            ],
            isDeletedEntry: false,
            currentDiskContent: null,
            resolvedLocalVaultKey: 'vault-personal',
            cloudError: null
          })
        }
      }
    })

    render(<OfficialCloudVersionsModal isOpen onClose={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: '2026-11-16' }))

    expect(await screen.findByText('正常存在')).toBeTruthy()
    expect(screen.queryByText('已删除 · 可找回')).toBeNull()
    expect(await screen.findByText('主进程接口已更新，请重启桌面端应用以加载完整预览')).toBeTruthy()
    expect(screen.getByText(/当前仅存正在使用的最新日记正文（受保护不可在此删除）/)).toBeTruthy()

    const purgeBtn = screen.getByRole('button', { name: /彻底清除历史/ }) as HTMLButtonElement
    const deleteBtn = screen.getByRole('button', { name: '删除此版本' }) as HTMLButtonElement
    const restoreBtn = screen.getByRole('button', { name: /恢复此版本/ }) as HTMLButtonElement
    expect(purgeBtn.disabled).toBe(true)
    expect(deleteBtn.disabled).toBe(true)
    // 本机尚未落盘时允许点击「恢复此版本」将其解密落盘
    expect(restoreBtn.disabled).toBe(false)
  })
})
