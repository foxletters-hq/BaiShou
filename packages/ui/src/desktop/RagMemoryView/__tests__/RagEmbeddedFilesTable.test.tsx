import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { RagEntry } from '../rag-memory.types'
import { RagEmbeddedFilesTable } from '../RagEmbeddedFilesTable'

const diaryEntry: RagEntry = {
  embeddingId: 'diary-1',
  text: '[2026-01-15日记:]\n#####09:30:00\n\n今天整理了桌面书架，顺便测试了全文检索功能。',
  modelId: 'Qwen/Qwen3-Embedding-4B',
  createdAt: Date.parse('2026-01-15T09:30:00'),
  sourceType: 'diary'
}

describe('RagEmbeddedFilesTable empty copy', () => {
  it('should explain embedding instead of AI reading when the list is empty', () => {
    render(
      <RagEmbeddedFilesTable
        entries={[]}
        searchQuery=""
        activeMenuId={null}
        setActiveMenuId={vi.fn()}
        formatDate={() => ''}
      />
    )

    expect(screen.getByText('暂无内容')).toBeInTheDocument()
    expect(
      screen.getByText(
        '写下日记、添加手动片段，或完成伙伴与节点的嵌入后，可检索的记忆会出现在这里。'
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/当 AI 阅读日记/)).not.toBeInTheDocument()
  })

  it('should hint to change the query when search has no matches', () => {
    render(
      <RagEmbeddedFilesTable
        entries={[]}
        searchQuery="没有这条"
        activeMenuId={null}
        setActiveMenuId={vi.fn()}
        formatDate={() => ''}
      />
    )

    expect(screen.getByText('没有找到相关结果')).toBeInTheDocument()
    expect(screen.getByText('换个关键词试试，也可以切换语义搜索和文本搜索。')).toBeInTheDocument()
  })
})

describe('RagEmbeddedFilesTable graph node card', () => {
  it('should label the node name and summary', () => {
    render(
      <RagEmbeddedFilesTable
        entries={[
          {
            embeddingId: 'node-news',
            text: '新闻\n与助手聊的新闻。',
            modelId: 'Qwen/Qwen3-Embedding-4B',
            createdAt: Date.parse('2026-09-21T00:06:00'),
            sourceType: 'graph_node'
          }
        ]}
        searchQuery=""
        activeMenuId={null}
        setActiveMenuId={vi.fn()}
        formatDate={() => '09/21 00:06'}
      />
    )

    expect(screen.getByText('节点名称')).toBeInTheDocument()
    expect(screen.getByText('新闻')).toBeInTheDocument()
    expect(screen.getByText('摘要')).toBeInTheDocument()
    expect(screen.getByText('与助手聊的新闻。')).toBeInTheDocument()
  })

  it('should show an empty summary when a same-day entry anchor has only a date name', () => {
    render(
      <RagEmbeddedFilesTable
        entries={[
          {
            embeddingId: 'node-date',
            text: '2025-11-20',
            modelId: 'Qwen/Qwen3-Embedding-4B',
            createdAt: Date.parse('2026-09-20T23:59:00'),
            sourceType: 'graph_node'
          }
        ]}
        searchQuery=""
        activeMenuId={null}
        setActiveMenuId={vi.fn()}
        formatDate={() => '09/20 23:59'}
      />
    )

    expect(screen.getByText('节点名称')).toBeInTheDocument()
    expect(screen.getByText('2025-11-20')).toBeInTheDocument()
    expect(screen.getByText('摘要')).toBeInTheDocument()
    expect(screen.getByText('无')).toBeInTheDocument()
  })
})

describe('RagEmbeddedFilesTable fragment preview', () => {
  it('shows the matching diary body without an inline view-full button on the card face', () => {
    render(
      <RagEmbeddedFilesTable
        entries={[diaryEntry]}
        searchQuery="检索"
        activeMenuId={null}
        setActiveMenuId={vi.fn()}
        formatDate={() => '01/15'}
      />
    )

    expect(screen.getAllByText('检索').length).toBeGreaterThan(0)
    expect(screen.queryByText('查看完整片段')).not.toBeInTheDocument()
  })

  it('opens the full fragment dialog when clicking anywhere on the card (including footer/blank area)', async () => {
    const user = userEvent.setup()
    render(
      <RagEmbeddedFilesTable
        entries={[diaryEntry]}
        searchQuery="检索"
        activeMenuId={null}
        setActiveMenuId={vi.fn()}
        formatDate={() => '01/15'}
      />
    )

    await user.click(screen.getByText('01/15'))
    expect(screen.getByText('记忆片段')).toBeInTheDocument()
    expect(screen.getByText('来源日期')).toBeInTheDocument()
    expect(screen.getAllByText('2026-01-15').length).toBeGreaterThan(0)
    expect(screen.getByText('嵌入模型')).toBeInTheDocument()
    expect(screen.getAllByText('Qwen/Qwen3-Embedding-4B').length).toBeGreaterThan(0)
    expect(screen.getByText(/\d+ 字符/)).toBeInTheDocument()
    expect(document.querySelector('.entryPreviewBody')?.textContent).toBe(diaryEntry.text)
    expect(screen.getAllByLabelText('关闭').length).toBeGreaterThan(0)
    expect(screen.getByText('关闭')).toBeInTheDocument()
  })

  it('supports keyboard Enter and Space on the card role=button while isolating the more menu', async () => {
    const user = userEvent.setup()
    const setActiveMenuId = vi.fn()
    const onDeleteEntry = vi.fn()

    const { rerender } = render(
      <RagEmbeddedFilesTable
        entries={[diaryEntry]}
        searchQuery=""
        activeMenuId={null}
        setActiveMenuId={setActiveMenuId}
        onDeleteEntry={onDeleteEntry}
        formatDate={() => '01/15'}
      />
    )

    const moreBtn = screen.getByRole('button', { name: '更多' })
    await user.click(moreBtn)
    expect(setActiveMenuId).toHaveBeenCalledWith('diary-1')
    expect(screen.queryByText('记忆片段')).not.toBeInTheDocument()

    moreBtn.focus()
    await user.keyboard('{Enter}')
    expect(screen.queryByText('记忆片段')).not.toBeInTheDocument()

    rerender(
      <RagEmbeddedFilesTable
        entries={[diaryEntry]}
        searchQuery=""
        activeMenuId="diary-1"
        setActiveMenuId={setActiveMenuId}
        onDeleteEntry={onDeleteEntry}
        formatDate={() => '01/15'}
      />
    )

    await user.click(screen.getByRole('menuitem', { name: '删除' }))
    expect(onDeleteEntry).toHaveBeenCalledWith('diary-1')
    expect(screen.queryByText('记忆片段')).not.toBeInTheDocument()

    const cardBtn = screen.getByRole('button', { name: /查看完整片段/ })
    expect(cardBtn).toHaveAttribute('tabIndex', '0')
    cardBtn.focus()
    await user.keyboard('{Enter}')
    expect(screen.getByText('记忆片段')).toBeInTheDocument()

    await user.click(screen.getByText('关闭'))
    expect(screen.queryByText('记忆片段')).not.toBeInTheDocument()

    cardBtn.focus()
    await user.keyboard(' ')
    expect(screen.getByText('记忆片段')).toBeInTheDocument()
  })

  it('enriches graph node preview modal when clicking the node card directly', async () => {
    const user = userEvent.setup()
    const prevApi = (window as unknown as { api?: unknown }).api
    ;(window as unknown as { api?: unknown }).api = {
      graph: {
        getNode: vi.fn().mockResolvedValue({
          id: 'node-meeting-1',
          name: '线上公开课',
          nodeType: 'event',
          mentionCount: 6,
          aliases: ['公开课分享']
        })
      }
    }

    try {
      const graphEntry: RagEntry = {
        embeddingId: 'graph-node:node-meeting-1',
        sourceId: 'node-meeting-1',
        text: '线上公开课\n探讨如何让AI模型同时具备直觉反应与深度推理。',
        modelId: 'Qwen/Qwen3-Embedding-8B',
        createdAt: Date.parse('2026-04-12T06:51:00'),
        sourceType: 'graph_node',
        similarity: 0.91
      }

      render(
        <RagEmbeddedFilesTable
          entries={[graphEntry]}
          searchQuery="推理"
          activeMenuId={null}
          setActiveMenuId={vi.fn()}
          formatDate={() => '04/12 06:51'}
        />
      )

      expect(screen.queryByText('查看完整片段')).not.toBeInTheDocument()
      await user.click(screen.getByText('线上公开课'))

      expect(await screen.findByText('节点分类')).toBeInTheDocument()
      expect(screen.getByText('提及权重')).toBeInTheDocument()
      expect(screen.getByText('6 次')).toBeInTheDocument()
      expect(screen.getByText(/公开课分享/)).toBeInTheDocument()
      expect(screen.getAllByText('Qwen/Qwen3-Embedding-8B').length).toBeGreaterThan(0)
      expect(screen.getAllByText(/91%/).length).toBeGreaterThan(0)
      expect(document.querySelector('.entryPreviewBody')?.textContent).toBe(graphEntry.text)
    } finally {
      ;(window as unknown as { api?: unknown }).api = prevApi
    }
  })
})
