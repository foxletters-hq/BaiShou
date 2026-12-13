import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileStat, IFileSystem } from '@baishou/core-mobile'
import {
  autoHealMobileDerivativeVaults,
  resetAutoHealMemoryStateForTest
} from '../mobile-vault-auto-heal.service'
import {
  parseSessionMetaFromHead,
  patchLargeSessionJsonHeader,
  sanitizeSessionJsonContent
} from '../mobile-vault-auto-heal.helpers'

class StreamingMockFileSystem implements IFileSystem {
  files = new Map<string, string>()
  sizeOverrides = new Map<string, number>()
  dirs = new Set<string>(['/root'])
  events: string[] = []
  rewriteSessionJsonMetaImpl?: (
    filePath: string,
    targetVaultName: string,
    targetVaultId: string
  ) => Promise<boolean>

  async exists(p: string): Promise<boolean> {
    const norm = p.replace(/\/+$/, '')
    return this.files.has(norm) || this.dirs.has(norm)
  }

  async mkdir(p: string): Promise<void> {
    const parts = p.split('/').filter(Boolean)
    let cur = ''
    for (const part of parts) {
      cur += `/${part}`
      this.dirs.add(cur)
    }
  }

  async readFile(p: string): Promise<string> {
    const norm = p.replace(/\/+$/, '')
    this.events.push(`readFile:${norm}`)
    const content = this.files.get(norm)
    if (content === undefined) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' })
    return content
  }

  async readFileHead(p: string, maxBytes: number): Promise<string> {
    const norm = p.replace(/\/+$/, '')
    this.events.push(`readFileHead:${norm}`)
    const content = this.files.get(norm)
    if (content === undefined) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' })
    return content.slice(0, maxBytes)
  }

  async writeFile(p: string, data: string): Promise<void> {
    const norm = p.replace(/\/+$/, '')
    this.events.push(`writeFile:${norm}`)
    this.files.set(norm, data)
    const parent = norm.slice(0, norm.lastIndexOf('/'))
    if (parent) await this.mkdir(parent)
  }

  async appendFile(p: string, data: string): Promise<void> {
    const cur = (await this.exists(p)) ? await this.readFile(p) : ''
    await this.writeFile(p, cur + data)
  }

  async copyFile(src: string, dest: string): Promise<void> {
    await this.writeFile(dest, await this.readFile(src))
  }

  async unlink(p: string): Promise<void> {
    this.files.delete(p.replace(/\/+$/, ''))
  }

  async readdir(p: string): Promise<string[]> {
    const dir = p.replace(/\/+$/, '')
    const prefix = dir === '' ? '/' : `${dir}/`
    const entries = new Set<string>()
    for (const f of this.files.keys()) {
      if (f.startsWith(prefix)) {
        const seg = f.slice(prefix.length).split('/')[0]
        if (seg) entries.add(seg)
      }
    }
    for (const d of this.dirs) {
      if (d !== dir && d.startsWith(prefix)) {
        const seg = d.slice(prefix.length).split('/')[0]
        if (seg) entries.add(seg)
      }
    }
    return Array.from(entries)
  }

  async stat(p: string): Promise<FileStat> {
    const norm = p.replace(/\/+$/, '')
    if (this.files.has(norm)) {
      return {
        isFile: true,
        isDirectory: false,
        size: this.sizeOverrides.get(norm) ?? this.files.get(norm)!.length,
        mtimeMs: 1000
      }
    }
    if (this.dirs.has(norm)) {
      return { isFile: false, isDirectory: true }
    }
    throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' })
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    await this.writeFile(newPath, await this.readFile(oldPath))
    await this.unlink(oldPath)
  }

  async rm(p: string): Promise<void> {
    const norm = p.replace(/\/+$/, '')
    const prefix = `${norm}/`
    for (const f of Array.from(this.files.keys())) {
      if (f === norm || f.startsWith(prefix)) this.files.delete(f)
    }
    for (const d of Array.from(this.dirs)) {
      if (d === norm || d.startsWith(prefix)) this.dirs.delete(d)
    }
  }

  async rewriteSessionJsonMeta(
    p: string,
    targetVaultName: string,
    targetVaultId: string
  ): Promise<boolean> {
    const norm = p.replace(/\/+$/, '')
    this.events.push(`rewriteSessionJsonMeta:${norm}`)
    if (this.rewriteSessionJsonMetaImpl) {
      return this.rewriteSessionJsonMetaImpl(norm, targetVaultName, targetVaultId)
    }
    return false
  }
}

describe('mobile-vault-auto-heal zero-retention & head parsing', () => {
  beforeEach(() => {
    resetAutoHealMemoryStateForTest()
  })

  it('extracts nested and flat session metadata from truncated 32KB heads without being fooled by message body text', () => {
    const truncatedNested =
      '{"session":{"id":"sess_head_1","title":"标题\\"含引号\\"","vaultName":"Personal","vaultId":"vlt_old_1111"},"messages":[{"id":"m1","text":"{\\"vaultName\\":\\"Personal99\\",\\"vaultId\\":\\"vlt_fake\\"}"'
    const nestedMeta = parseSessionMetaFromHead(truncatedNested)
    expect(nestedMeta).toEqual({
      id: 'sess_head_1',
      vaultName: 'Personal',
      vaultId: 'vlt_old_1111',
      complete: true
    })

    const truncatedFlat =
      '{"id":"sess_flat_1","vaultName":"Personal88","vaultId":"vlt_flat_2222","messages":[{"id":"m1","text":"truncated...'
    const flatMeta = parseSessionMetaFromHead(truncatedFlat)
    expect(flatMeta).toEqual({
      id: 'sess_flat_1',
      vaultName: 'Personal88',
      vaultId: 'vlt_flat_2222',
      complete: true
    })

    // messages 排在最前面导致 32KB 截断时，不会把消息正文里的伪造字段当成会话元数据
    const bodyOnlyHead =
      '{"messages":[{"id":"m1","text":"\\"vaultName\\": \\"Personal99\\", \\"vaultId\\": \\"vlt_fake\\""}],"extra":"cut...'
    const bodyOnlyMeta = parseSessionMetaFromHead(bodyOnlyHead)
    expect(bodyOnlyMeta.vaultName).toBeUndefined()
    expect(bodyOnlyMeta.vaultId).toBeUndefined()
    expect(bodyOnlyMeta.complete).toBe(false)
  })

  it('scans clean sessions with readFileHead only and repairs multiple stale sessions strictly serially without retaining raw strings', async () => {
    const fs = new StreamingMockFileSystem()
    await fs.writeFile(
      '/root/vault_registry.json',
      JSON.stringify([{ id: 'vlt_new_personal', name: 'Personal', path: '/root/Personal' }])
    )
    await fs.writeFile(
      '/root/Personal/Sessions/clean.json',
      JSON.stringify({
        session: { id: 'clean', vaultName: 'Personal', vaultId: 'vlt_new_personal' },
        messages: [{ id: 'm0', content: 'ok' }]
      })
    )
    await fs.writeFile(
      '/root/Personal/Sessions/stale_1.json',
      JSON.stringify({
        session: {
          id: 'stale_1',
          vaultName: 'Personal',
          vaultId: 'vlt_old_11111111',
          assistantId: 'default'
        },
        messages: [{ id: 'm1', content: 'hello 1' }]
      })
    )
    await fs.writeFile(
      '/root/Personal/Sessions/stale_2.json',
      JSON.stringify({
        session: {
          id: 'stale_2',
          vaultName: 'Personal',
          vaultId: 'vlt_old_22222222',
          assistantId: 'custom_bot'
        },
        messages: [{ id: 'm2', content: 'hello 2' }]
      })
    )
    fs.events = []

    const sqlExecutor = vi.fn().mockResolvedValue({ rows: [] })
    await autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/root',
      sqlExecutor
    })

    // 干净会话绝不触发整文件 readFile
    expect(fs.events).not.toContain('readFile:/root/Personal/Sessions/clean.json')
    expect(fs.events).toContain('readFileHead:/root/Personal/Sessions/clean.json')

    // 多个待修复会话必须严格串行 read(f1) -> write(f1) -> read(f2) -> write(f2)，绝不在第一阶段驻留所有 raw
    const sessionFullIoEvents = fs.events.filter(
      (e) =>
        (e.startsWith('readFile:') || e.startsWith('writeFile:')) &&
        e.includes('/Personal/Sessions/')
    )
    expect(sessionFullIoEvents).toEqual([
      'readFile:/root/Personal/Sessions/stale_1.json',
      'writeFile:/root/Personal/Sessions/stale_1.json',
      'readFile:/root/Personal/Sessions/stale_2.json',
      'writeFile:/root/Personal/Sessions/stale_2.json'
    ])

    const repaired1 = JSON.parse(fs.files.get('/root/Personal/Sessions/stale_1.json')!)
    expect(repaired1.session.vaultId).toBe('vlt_new_personal')
    expect(repaired1.session.assistantId).toBe('latte')
    const repaired2 = JSON.parse(fs.files.get('/root/Personal/Sessions/stale_2.json')!)
    expect(repaired2.session.vaultId).toBe('vlt_new_personal')
    expect(repaired2.session.assistantId).toBe('custom_bot')
  })

  it('uses native streaming rewrite for 112MB huge sessions without reading whole file into JS heap, and skips JS rewrite safely if native unavailable', async () => {
    const fs = new StreamingMockFileSystem()
    await fs.writeFile(
      '/root/vault_registry.json',
      JSON.stringify([{ id: 'vlt_new_personal', name: 'Personal', path: '/root/Personal' }])
    )
    const hugePath = '/root/Personal/Sessions/sess_112mb.json'
    await fs.writeFile(
      hugePath,
      JSON.stringify({
        session: { id: 'sess_112mb', vaultName: 'Personal', vaultId: 'vlt_old_99999999' },
        messages: [{ id: 'm1', content: 'huge base64 placeholder' }]
      })
    )
    fs.sizeOverrides.set(hugePath, 112 * 1024 * 1024)
    fs.rewriteSessionJsonMetaImpl = async () => true
    fs.events = []

    await autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/root'
    })

    expect(fs.events).toContain(`readFileHead:${hugePath}`)
    expect(fs.events).toContain(`rewriteSessionJsonMeta:${hugePath}`)
    expect(fs.events).not.toContain(`readFile:${hugePath}`)

    // 原生流式重写返回 false 时，对 >8MB 文件绝不调用 JS readFile 撑爆堆
    resetAutoHealMemoryStateForTest()
    fs.rewriteSessionJsonMetaImpl = async () => false
    fs.events = []
    await autoHealMobileDerivativeVaults({
      fileSystem: fs,
      storageRoot: '/root'
    })
    expect(fs.events).not.toContain(`readFile:${hugePath}`)
  })

  it('patches large session headers in place without full AST parse while keeping JSON valid and messages intact', () => {
    const original = JSON.stringify({
      session: {
        id: 'sess_patch',
        title: '长对话',
        vaultName: 'Personal82',
        vaultId: 'vlt_old_abc',
        assistantId: 'default'
      },
      messages: [
        { id: 'm1', role: 'user', text: '包含 "vaultName": "Personal82" 的普通正文' },
        { id: 'm2', role: 'assistant', text: '第二条回复' }
      ]
    })

    const patched = patchLargeSessionJsonHeader(original, 'Personal', 'vlt_target_123')
    expect(patched).not.toBeNull()
    const parsed = JSON.parse(patched!)
    expect(parsed.session.vaultName).toBe('Personal')
    expect(parsed.session.vaultId).toBe('vlt_target_123')
    expect(parsed.session.assistantId).toBe('latte')
    expect(parsed.vaultName).toBe('Personal')
    expect(parsed.vaultId).toBe('vlt_target_123')
    expect(parsed.assistantId).toBe('latte')
    expect(parsed.messages).toHaveLength(2)
    expect(parsed.messages[0].text).toBe('包含 "vaultName": "Personal82" 的普通正文')

    // 通过 sanitizeSessionJsonContent preferInPlacePatch 选项获得一致结果
    const viaSanitize = sanitizeSessionJsonContent(original, 'Personal', 'vlt_target_123', {
      preferInPlacePatch: true
    })
    expect(JSON.parse(viaSanitize)).toEqual(parsed)
  })
})
