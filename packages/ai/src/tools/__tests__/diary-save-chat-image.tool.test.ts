import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { DiarySaveChatImageTool } from '../diary-save-chat-image.tool'
import type { ToolContext } from '../agent.tool'

const toolsDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const aiSrcDir = join(toolsDir, '..')

function collectNativeFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__') continue
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectNativeFiles(fullPath))
    } else if (entry.isFile() && /\.native\.tsx?$/.test(entry.name)) {
      results.push(fullPath)
    }
  }
  return results
}

function makeBaseCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    sessionId: 'sess-123',
    vaultId: 'vlt_test',
    vaultName: 'Personal',
    ...overrides
  }
}

describe('DiarySaveChatImageTool', () => {
  const tool = new DiarySaveChatImageTool()

  it('rejects invalid date format before calling searcher', async () => {
    const saveChatImageToDiary = vi.fn()
    const output = await tool.execute(
      { date: '2026/11/12', imageFileName: 'photo_1.jpg' },
      makeBaseCtx({
        diarySearcher: {
          searchFTS: vi.fn(),
          saveChatImageToDiary
        }
      })
    )

    expect(output).toContain('Error:')
    expect(output).toContain('YYYY-MM-DD')
    expect(saveChatImageToDiary).not.toHaveBeenCalled()
  })

  it('returns markdown snippet and passes sessionId to diarySearcher.saveChatImageToDiary', async () => {
    const saveChatImageToDiary = vi.fn().mockResolvedValue({
      ok: true,
      fileName: 'sunset_1760000000000.jpg',
      markdown: '![海边日落](attachment/sunset_1760000000000.jpg)',
      relativeMediaPath: 'attachment/sunset_1760000000000.jpg'
    })

    const output = await tool.execute(
      {
        date: '2026-11-12',
        imageFileName: 'sunset_1760000000000.jpg',
        alt: '海边日落'
      },
      makeBaseCtx({
        sessionId: 'sess-abc',
        diarySearcher: {
          searchFTS: vi.fn(),
          saveChatImageToDiary
        }
      })
    )

    expect(saveChatImageToDiary).toHaveBeenCalledWith({
      sessionId: 'sess-abc',
      date: '2026-11-12',
      imageFileName: 'sunset_1760000000000.jpg',
      alt: '海边日落'
    })
    expect(output).toContain('![海边日落](attachment/sunset_1760000000000.jpg)')
    expect(output).toContain('diary_edit')
  })

  it('propagates failure message when image lookup fails', async () => {
    const saveChatImageToDiary = vi.fn().mockResolvedValue({
      ok: false,
      message: 'Error: 未找到会话图片 missing.png'
    })

    const output = await tool.execute(
      { date: '2026-11-12', imageFileName: 'missing.png' },
      makeBaseCtx({
        diarySearcher: {
          searchFTS: vi.fn(),
          saveChatImageToDiary
        }
      })
    )

    expect(output).toContain('未找到会话图片 missing.png')
  })

  it('does not keep a self-reexporting .native.ts wrapper that triggers Metro require cycles', () => {
    expect(existsSync(join(toolsDir, 'diary-save-chat-image.tool.native.ts'))).toBe(false)

    const offenders: string[] = []
    for (const filePath of collectNativeFiles(aiSrcDir)) {
      const fileName = filePath.split(/[/\\]/).pop() ?? ''
      const stem = fileName.replace(/\.native\.tsx?$/, '')
      const escapedStem = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const stripped = readFileSync(filePath, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
      const runtimeSelfRef = new RegExp(
        `(?:^|\\n)\\s*(?:import|export)\\s+(?!type\\b)(?:[^;\\n{}]+|\\{[^}]*\\})\\s+from\\s*['"]\\.\\/${escapedStem}['"]|\\brequire\\(\\s*['"]\\.\\/${escapedStem}['"]\\s*\\)`
      )
      if (runtimeSelfRef.test(stripped)) {
        offenders.push(relative(aiSrcDir, filePath))
      }
    }

    expect(offenders).toEqual([])
  })
})
