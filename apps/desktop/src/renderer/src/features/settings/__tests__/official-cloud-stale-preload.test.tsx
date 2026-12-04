import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
    <span {...rest}>{content}</span>
  ),
  computeDiaryLineDiff: () => [],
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
        <div>{title}</div>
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

import {
  BaiShouCloudStaleMainBridgeError,
  invokeBaiShouCloudIpc,
  isBaiShouCloudStaleMainBridgeError
} from '../official-cloud/official-cloud-ipc.util'
import { OfficialCloudVersionsModal } from '../official-cloud/OfficialCloudVersionsModal'

const SAMPLE_GROUPS: VaultDiaryHistoryGroup[] = [
  {
    vaultName: 'Personal',
    vaultDirName: 'Personal',
    vaultKey: 'vault-personal',
    totalCount: 1,
    deletedCount: 0,
    entries: [
      {
        id: 'vault-personal::2026-11-16',
        vaultName: 'Personal',
        vaultDirName: 'Personal',
        vaultKey: 'vault-personal',
        relPath: 'Personal/Journals/2026/11/2026-11-16.md',
        dateKey: '2026-11-16',
        displayName: '2026-11-16',
        isDeleted: false,
        hasCloud: true,
        hasLocal: true,
        lastModified: '2026-11-16T10:00:00.000Z'
      }
    ]
  }
]

const SAMPLE_DETAIL = {
  versions: [
    {
      id: 'local:current',
      source: 'local' as const,
      sources: ['local' as const, 'cloud' as const],
      localVersionId: 'local:current',
      cloudVersionId: 'cloud:Personal%2FJournals%2F2026%2F11%2F2026-11-16.md::head~r2~sha',
      createdAt: '2026-11-16T10:00:00.000Z',
      sizeBytes: 240,
      isLatest: true,
      isCloudHead: true
    },
    {
      id: 'local:old-1',
      source: 'local' as const,
      sources: ['local' as const, 'cloud' as const],
      localVersionId: 'local:old-1',
      cloudVersionId: 'cloud:Personal%2FJournals%2F2026%2F11%2F2026-11-16.md::ver-old-1',
      createdAt: '2026-11-16T08:30:00.000Z',
      sizeBytes: 180,
      summaryLabel: 'r1',
      isLatest: false
    }
  ],
  isDeletedEntry: false,
  currentDiskContent: '当前最新日记内容',
  resolvedLocalVaultKey: 'vault-personal',
  cloudError: null
}

describe('official-cloud stale preload IPC bridge fallback', () => {
  beforeEach(() => {
    toastSpies.showSuccess.mockReset()
    toastSpies.showError.mockReset()
    toastSpies.showInfo.mockReset()
    confirmSpy.mockReset().mockResolvedValue(true)

    Object.defineProperty(window, 'electron', {
      configurable: true,
      writable: true,
      value: undefined
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('falls back to window.electron.ipcRenderer.invoke when preload method is missing and normalizes remote errors', async () => {
    const ipcInvokeMock = vi
      .fn()
      .mockResolvedValueOnce({ prunedCount: 2, freedBytes: 512, localClearedCount: 1 })
      .mockRejectedValueOnce(
        new Error(
          "Error invoking remote method 'baishouCloud:purgeTimeMachineHistory': Error: No handler registered for 'baishouCloud:purgeTimeMachineHistory'"
        )
      )
      .mockRejectedValueOnce(
        new Error(
          "Error invoking remote method 'baishouCloud:purgeTimeMachineHistory': Error: [BaiShouCloud] DELETE /v1/sync/versions failed (403 SUBSCRIPTION_REQUIRED): 尚未开通会员"
        )
      )

    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: { baishouCloud: {} }
    })
    Object.defineProperty(window, 'electron', {
      configurable: true,
      writable: true,
      value: { ipcRenderer: { invoke: ipcInvokeMock } }
    })

    const ok = await invokeBaiShouCloudIpc<{
      prunedCount: number
      freedBytes: number
      localClearedCount: number
    }>('purgeTimeMachineHistory', 'baishouCloud:purgeTimeMachineHistory', {
      vaultKey: 'vault-personal',
      relPath: 'Personal/Journals/2026/11/2026-11-16.md'
    })
    expect(ok).toEqual({ prunedCount: 2, freedBytes: 512, localClearedCount: 1 })
    expect(ipcInvokeMock).toHaveBeenCalledWith('baishouCloud:purgeTimeMachineHistory', {
      vaultKey: 'vault-personal',
      relPath: 'Personal/Journals/2026/11/2026-11-16.md'
    })

    await expect(
      invokeBaiShouCloudIpc('purgeTimeMachineHistory', 'baishouCloud:purgeTimeMachineHistory', {
        vaultKey: 'vault-personal',
        relPath: 'Personal/Journals/2026/11/2026-11-16.md'
      })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof BaiShouCloudStaleMainBridgeError && isBaiShouCloudStaleMainBridgeError(err)
    )

    await expect(
      invokeBaiShouCloudIpc('purgeTimeMachineHistory', 'baishouCloud:purgeTimeMachineHistory', {
        vaultKey: 'vault-personal',
        relPath: 'Personal/Journals/2026/11/2026-11-16.md'
      })
    ).rejects.toThrow(/SUBSCRIPTION_REQUIRED/)
  })

  it('completes purgeTimeMachineHistory and deleteTimeMachineVersion via ipcRenderer fallback when preload is stale', async () => {
    const ipcInvokeMock = vi.fn().mockImplementation(async (channel: string) => {
      if (channel === 'baishouCloud:purgeTimeMachineHistory') {
        return { prunedCount: 1, freedBytes: 180, localClearedCount: 1 }
      }
      if (channel === 'baishouCloud:deleteTimeMachineVersion') {
        return { deletedLocal: true, deletedCloud: true, prunedCount: 1, freedBytes: 180 }
      }
      throw new Error(`Unexpected channel: ${channel}`)
    })

    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          getTimeMachineIndex: vi.fn().mockResolvedValue({
            groups: SAMPLE_GROUPS,
            cloudAccessible: true,
            cloudError: null
          }),
          listTimeMachineVersions: vi.fn().mockResolvedValue(SAMPLE_DETAIL),
          previewTimeMachineVersion: vi.fn().mockResolvedValue({
            id: 'local:current',
            source: 'local',
            createdAt: '2026-11-16T10:00:00.000Z',
            editorContent: '当前最新日记内容',
            charCount: 8
          })
          // 刻意省略 deleteTimeMachineVersion 与 purgeTimeMachineHistory，模拟旧 preload
        }
      }
    })
    Object.defineProperty(window, 'electron', {
      configurable: true,
      writable: true,
      value: { ipcRenderer: { invoke: ipcInvokeMock } }
    })

    render(<OfficialCloudVersionsModal isOpen onClose={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: '2026-11-16' }))
    expect(await screen.findByText('当前最新日记内容')).toBeTruthy()

    // 选中旧版本并删除
    fireEvent.click(screen.getAllByRole('option')[1]!)
    fireEvent.click(screen.getByRole('button', { name: '删除此版本' }))
    await waitFor(() => {
      expect(ipcInvokeMock).toHaveBeenCalledWith(
        'baishouCloud:deleteTimeMachineVersion',
        expect.objectContaining({
          relPath: 'Personal/Journals/2026/11/2026-11-16.md',
          versionId: 'local:old-1'
        })
      )
    })

    // 彻底清除历史
    fireEvent.click(screen.getByRole('button', { name: /彻底清除历史/ }))
    await waitFor(() => {
      expect(ipcInvokeMock).toHaveBeenCalledWith(
        'baishouCloud:purgeTimeMachineHistory',
        expect.objectContaining({
          relPath: 'Personal/Journals/2026/11/2026-11-16.md',
          archivedCloudVersionIds: ['ver-old-1']
        })
      )
    })
    expect(toastSpies.showError).not.toHaveBeenCalled()
    expect(toastSpies.showSuccess).toHaveBeenCalledWith('已彻底清除该日记的历史版本')
  })

  it('shows friendly restart message instead of "is not a function" when both preload and main lack purgeTimeMachineHistory', async () => {
    const ipcInvokeMock = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Error invoking remote method 'baishouCloud:purgeTimeMachineHistory': Error: No handler registered for 'baishouCloud:purgeTimeMachineHistory'"
        )
      )

    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          getTimeMachineIndex: vi.fn().mockResolvedValue({
            groups: SAMPLE_GROUPS,
            cloudAccessible: true,
            cloudError: null
          }),
          listTimeMachineVersions: vi.fn().mockResolvedValue(SAMPLE_DETAIL),
          previewTimeMachineVersion: vi.fn().mockResolvedValue({
            id: 'local:current',
            source: 'local',
            createdAt: '2026-11-16T10:00:00.000Z',
            editorContent: '当前最新日记内容',
            charCount: 8
          })
        }
      }
    })
    Object.defineProperty(window, 'electron', {
      configurable: true,
      writable: true,
      value: { ipcRenderer: { invoke: ipcInvokeMock } }
    })

    render(<OfficialCloudVersionsModal isOpen onClose={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: '2026-11-16' }))
    expect(await screen.findByText('当前最新日记内容')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /彻底清除历史/ }))
    await waitFor(() => {
      expect(toastSpies.showError).toHaveBeenCalledWith('主进程接口已更新，请重启桌面端应用后再试')
    })
  })
})
