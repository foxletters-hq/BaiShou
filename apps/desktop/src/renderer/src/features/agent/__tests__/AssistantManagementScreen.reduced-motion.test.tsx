// @vitest-environment jsdom
import React from 'react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MotionConfig } from 'framer-motion'

vi.mock('@baishou/ui', () => ({
  AssistantManagementPage: ({
    assistants,
    onCreate,
    onEdit
  }: {
    assistants: Array<{ id: string; name: string }>
    onCreate: () => void
    onEdit: (a: { id: string; name: string }) => void
  }) => (
    <div>
      <button type="button" onClick={onCreate}>
        新增伙伴
      </button>
      {assistants.map((a) => (
        <button key={a.id} type="button" onClick={() => onEdit(a)}>
          编辑-{a.name}
        </button>
      ))}
    </div>
  ),
  AssistantEditPage: ({
    assistant,
    onBack
  }: {
    assistant: { id: string; name: string } | null
    onBack: () => void
  }) => (
    <div data-testid="assistant-edit-view">
      <span>{assistant ? `正在编辑:${assistant.name}` : '创建并保存'}</span>
      <button type="button" onClick={onBack}>
        返回列表
      </button>
    </div>
  ),
  useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() })
}))

vi.mock('@baishou/store', () => ({
  useAssistantStore: {
    getState: () => ({ fetchAssistants: vi.fn(async () => {}) })
  }
}))

import { AssistantManagementScreen } from '../AssistantManagementScreen'

describe('AssistantManagementScreen under Settings reducedMotion="always"', () => {
  beforeEach(() => {
    ;(window as any).electron = {
      ipcRenderer: {
        invoke: vi.fn(async (channel: string) => {
          if (channel === 'agent:get-assistants') {
            return [{ id: 'ast-custom-1', name: '骑行伙伴' }]
          }
          return undefined
        }),
        on: vi.fn(() => () => {})
      }
    }
  })

  it('switches immediately to create and edit views without hanging on AnimatePresence exit', async () => {
    render(
      <MotionConfig reducedMotion="always">
        <AssistantManagementScreen />
      </MotionConfig>
    )

    fireEvent.click(await screen.findByText('新增伙伴'))
    expect(screen.getByTestId('assistant-edit-view').textContent).toContain('创建并保存')

    fireEvent.click(screen.getByText('返回列表'))
    fireEvent.click(await screen.findByText('编辑-骑行伙伴'))
    expect(screen.getByTestId('assistant-edit-view').textContent).toContain('正在编辑:骑行伙伴')
  })
})
