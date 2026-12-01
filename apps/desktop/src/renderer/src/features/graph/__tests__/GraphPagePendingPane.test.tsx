import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GraphPagePendingPane } from '../GraphPagePendingPane'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (
        key: string,
        fallback?: string | Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => {
        const text = typeof fallback === 'string' ? fallback : key
        const params = (typeof fallback === 'object' ? fallback : opts) ?? {}
        return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params[k] ?? ''))
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  Checkbox: ({
    checked,
    indeterminate,
    onChange
  }: {
    checked?: boolean
    indeterminate?: boolean
    onChange?: () => void
  }) => (
    <input
      type="checkbox"
      data-indeterminate={indeterminate ? 'true' : 'false'}
      checked={Boolean(checked)}
      onChange={() => onChange?.()}
    />
  )
}))

const sampleNodes = [
  { id: 'n1', name: 'Alice', nodeType: 'person', summary: '朋友' },
  { id: 'n2', name: 'Bob', nodeType: 'person', summary: '同事' }
]

const baseProps = {
  pendingCount: 2,
  pendingNodes: sampleNodes,
  pendingEdges: [],
  pendingSelected: new Set<string>(),
  pendingSelectedCount: 0,
  allPendingSelected: false,
  graphNodeNameById: new Map<string, string>(),
  busy: false,
  onToggleSelectAll: vi.fn(),
  onToggleItem: vi.fn(),
  onApplyReviews: vi.fn(),
  onReviewNode: vi.fn(),
  onReviewEdge: vi.fn(),
  onLocateNode: vi.fn(),
  onLocateEdge: vi.fn(),
  onOpenSource: vi.fn()
}

describe('GraphPagePendingPane smart dual-state batch actions', () => {
  it('shows approve_all / reject_all and hides selected count & selected actions when nothing is selected', () => {
    const onApplyReviews = vi.fn()
    render(<GraphPagePendingPane {...baseProps} onApplyReviews={onApplyReviews} />)

    expect(screen.getByText('全选')).toBeTruthy()
    expect(screen.queryByText(/已选/)).toBeNull()
    expect(screen.getByRole('button', { name: '全部通过' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '全部拒绝' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '通过所选' })).toBeNull()
    expect(screen.queryByRole('button', { name: '拒绝所选' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '全部通过' }))
    expect(onApplyReviews).toHaveBeenCalledWith({ reviewStatus: 'approved', allPending: true })

    fireEvent.click(screen.getByRole('button', { name: '全部拒绝' }))
    expect(onApplyReviews).toHaveBeenCalledWith({ reviewStatus: 'rejected', allPending: true })
  })

  it('switches to selected count and approve_selected / reject_selected when at least 1 item is selected', () => {
    const onApplyReviews = vi.fn()
    render(
      <GraphPagePendingPane
        {...baseProps}
        pendingSelected={new Set(['node:n1'])}
        pendingSelectedCount={1}
        allPendingSelected={false}
        onApplyReviews={onApplyReviews}
      />
    )

    expect(screen.getByText('全选')).toBeTruthy()
    expect(screen.getByText('已选 1 项')).toBeTruthy()
    expect(screen.getByRole('button', { name: '通过所选' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '拒绝所选' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '全部通过' })).toBeNull()
    expect(screen.queryByRole('button', { name: '全部拒绝' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '通过所选' }))
    expect(onApplyReviews).toHaveBeenCalledWith({ reviewStatus: 'approved' })

    fireEvent.click(screen.getByRole('button', { name: '拒绝所选' }))
    expect(onApplyReviews).toHaveBeenCalledWith({ reviewStatus: 'rejected' })
  })

  it('shows deselect_all label when all pending items are selected', () => {
    render(
      <GraphPagePendingPane
        {...baseProps}
        pendingSelected={new Set(['node:n1', 'node:n2'])}
        pendingSelectedCount={2}
        allPendingSelected={true}
      />
    )

    expect(screen.getByText('取消全选')).toBeTruthy()
    expect(screen.getByText('已选 2 项')).toBeTruthy()
    expect(screen.getByRole('button', { name: '通过所选' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '全部通过' })).toBeNull()
  })
})
