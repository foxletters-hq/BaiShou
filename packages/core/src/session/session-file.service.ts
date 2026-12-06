import type { SessionRepository } from '@baishou/database'
import type { IFileSystem } from '../fs/file-system.types'
import { md5Hex } from '../fs/md5'
import * as path from '../fs/path.util'
import { IStoragePathService } from '../vault/storage-path.types'
import {
  formatSessionColdShardFileName,
  isSessionColdShardFileName,
  mergeColdShardsWithHotMessages,
  normalizeSessionColdShards,
  parseSessionColdShardFileName,
  planSessionColdShards,
  type SessionColdShardMeta,
  type SessionColdShardOptions
} from './session-cold-shard.helper'
import {
  canRepoReceiveStreamingAggregate,
  isFileSystemStreamingSupported,
  streamSessionFileIntoRepo,
  type StreamSessionImportResult
} from './session-stream-import.helper'

/** 超过此字节阈值的较大会话首次落盘跳过全文件回读与二次 JSON.parse 比对，避免内存峰值与主线程卡顿 */
const SKIP_READ_BEFORE_WRITE_MIN_CHARS = 256 * 1024

export interface WriteSessionInternalOptions {
  /**
   * 增量落盘快路径：调用方已确认磁盘上这些冷分片与 SQLite 前缀一致，
   * `sessionData.messages` 仅包含 `lastShard.maxOrderIndex` 之后的未封存尾部消息。
   */
  preservedColdShards?: readonly SessionColdShardMeta[]
}

export class SessionFileService {
  /** 内存缓存每个路径最近一次落盘的文本指纹（长度 + FNV-1a），避免每次写盘都读盘并二次 JSON.parse */
  private readonly lastWrittenFingerprintByPath = new Map<string, string>()
  /** 已封存冷分片路径 → MD5 缓存，保证日常对话轮次对已有 .part-XXXX.json 零重复写盘 */
  private readonly sealedShardMd5ByPath = new Map<string, string>()
  /** `${dir}::${sessionId}` → 当前磁盘已确认存在的冷分片元数据列表 */
  private readonly sealedShardsBySessionDirKey = new Map<string, SessionColdShardMeta[]>()

  constructor(
    private readonly pathProvider: IStoragePathService,
    private readonly fileSystem: IFileSystem,
    private readonly rawDataSourceManager?: import('../raw-data/raw-data-source.manager').RawDataSourceManager,
    private readonly shardOptions?: SessionColdShardOptions
  ) {}

  private computeFastFingerprint(content: string): string {
    let hash = 2166136261
    for (let i = 0; i < content.length; i++) {
      hash ^= content.charCodeAt(i)
      hash = Math.imul(hash, 16777619)
    }
    return `${content.length}:${hash >>> 0}`
  }

  private buildSessionDirKey(dir: string, sessionId: string): string {
    return `${dir}::${sessionId}`
  }

  /** 返回当前进程内已缓存的该会话冷分片文件名集合（供 watcher 写后同步记录 mtime，零磁盘扫描） */
  getCachedColdShardFileNames(sessionId: string): string[] {
    if (!sessionId) return []
    const suffix = `::${sessionId}`
    const names = new Set<string>()
    for (const [key, shards] of this.sealedShardsBySessionDirKey) {
      if (!key.endsWith(suffix)) continue
      for (const shard of shards) {
        if (shard.fileName) names.add(shard.fileName)
      }
    }
    return [...names]
  }

  private async getDirectory(vaultName?: string | null): Promise<string> {
    if (vaultName?.trim()) {
      const vaultDir = await this.pathProvider.getVaultDirectory(vaultName.trim())
      const targetDir = path.join(vaultDir, 'Sessions')
      await this.fileSystem.mkdir(targetDir, { recursive: true })
      return targetDir
    }
    const targetDir = await this.pathProvider.getSessionsBaseDirectory()
    await this.fileSystem.mkdir(targetDir, { recursive: true })
    return targetDir
  }

  /** 只读场景解析 Sessions 目录，不执行冗余 mkdir 减少移动端外部存储 FUSE 往返 */
  private async resolveDirectoryReadOnly(vaultName?: string | null): Promise<string> {
    if (vaultName?.trim()) {
      const vaultDir = await this.pathProvider.getVaultDirectory(vaultName.trim())
      return path.join(vaultDir, 'Sessions')
    }
    return this.pathProvider.getSessionsBaseDirectory()
  }

  /**
   * 获取指定会话当前在磁盘上已存在且全部通过存在性校验的冷分片元数据。
   * 若任意分片文件缺失则返回 null，触发上层回退全量聚合修复。
   */
  async getVerifiedColdShards(
    sessionId: string,
    vaultName?: string | null
  ): Promise<SessionColdShardMeta[] | null> {
    const dir = await this.getDirectory(vaultName)
    const cacheKey = this.buildSessionDirKey(dir, sessionId)
    let shards = this.sealedShardsBySessionDirKey.get(cacheKey)

    if (!shards) {
      const mainPath = path.join(dir, `${sessionId}.json`)
      try {
        const raw = await this.fileSystem.readFile(mainPath, 'utf8')
        const parsed = JSON.parse(raw)
        shards = normalizeSessionColdShards(parsed)
      } catch (e: any) {
        if (e?.code === 'ENOENT') {
          this.sealedShardsBySessionDirKey.set(cacheKey, [])
          return []
        }
        return null
      }
    }

    for (const shard of shards) {
      const shardPath = path.join(dir, shard.fileName)
      const exists = await this.fileSystem.exists(shardPath)
      if (!exists) {
        this.sealedShardsBySessionDirKey.delete(cacheKey)
        this.sealedShardMd5ByPath.delete(shardPath)
        return null
      }
      if (shard.md5 && !this.sealedShardMd5ByPath.has(shardPath)) {
        this.sealedShardMd5ByPath.set(shardPath, shard.md5)
      }
    }

    this.sealedShardsBySessionDirKey.set(cacheKey, shards)
    return shards
  }

  private async ensureColdShardWrittenOnce(
    dir: string,
    fileName: string,
    json: string,
    md5: string,
    vaultName?: string | null
  ): Promise<void> {
    const shardPath = path.join(dir, fileName)
    if (this.sealedShardMd5ByPath.get(shardPath) === md5) {
      if (await this.fileSystem.exists(shardPath)) {
        return
      }
    }

    try {
      const prevRaw = await this.fileSystem.readFile(shardPath, 'utf8')
      if (prevRaw === json || md5Hex(prevRaw) === md5) {
        this.sealedShardMd5ByPath.set(shardPath, md5)
        return
      }
    } catch {
      // 分片文件尚不存在或不可读时继续创建落盘
    }

    if (this.rawDataSourceManager && !vaultName?.trim()) {
      await this.rawDataSourceManager.writeFile('session', fileName, json, { skipVersion: true })
    } else {
      await this.fileSystem.writeFile(shardPath, json, 'utf8')
    }
    this.sealedShardMd5ByPath.set(shardPath, md5)
  }

  private async pruneStaleColdShardFiles(
    dir: string,
    sessionId: string,
    activeShards: readonly SessionColdShardMeta[],
    previousCachedShards: readonly SessionColdShardMeta[] | undefined
  ): Promise<void> {
    const keepFiles = new Set(activeShards.map((s) => s.fileName))

    if (previousCachedShards !== undefined) {
      for (const prev of previousCachedShards) {
        if (!keepFiles.has(prev.fileName)) {
          await this.unlinkShardFileQuiet(path.join(dir, prev.fileName))
        }
      }
      return
    }

    // 进程启动后首次写入该会话：扫一次目录清理可能因回滚残留的孤儿 .part-XXXX.json
    let files: string[] = []
    try {
      files = await this.fileSystem.readdir(dir)
    } catch {
      return
    }
    for (const f of files) {
      const parsed = parseSessionColdShardFileName(f)
      if (!parsed || parsed.sessionId !== sessionId) continue
      if (!keepFiles.has(parsed.fileName)) {
        await this.unlinkShardFileQuiet(path.join(dir, f))
      }
    }
  }

  private async unlinkShardFileQuiet(shardFullPath: string): Promise<void> {
    this.sealedShardMd5ByPath.delete(shardFullPath)
    this.lastWrittenFingerprintByPath.delete(shardFullPath)
    try {
      await this.fileSystem.unlink(shardFullPath)
    } catch (e: any) {
      if (e?.code !== 'ENOENT') throw e
    }
  }

  async writeSession(
    sessionId: string,
    sessionData: any,
    vaultName?: string | null,
    internalOptions?: WriteSessionInternalOptions
  ): Promise<string> {
    const dir = await this.getDirectory(vaultName)
    const fullPath = path.join(dir, `${sessionId}.json`)
    const cacheKey = this.buildSessionDirKey(dir, sessionId)

    let mainPayload = sessionData
    if (sessionData && typeof sessionData === 'object' && Array.isArray(sessionData.messages)) {
      const planned = planSessionColdShards({
        sessionId,
        messages: sessionData.messages,
        snapshots: sessionData.snapshots,
        options: this.shardOptions,
        preservedColdShards: internalOptions?.preservedColdShards
      })

      for (const artifact of planned.artifactsToPersist) {
        await this.ensureColdShardWrittenOnce(
          dir,
          artifact.meta.fileName,
          artifact.json,
          artifact.meta.md5,
          vaultName
        )
      }

      const prevShards = this.sealedShardsBySessionDirKey.get(cacheKey)
      await this.pruneStaleColdShardFiles(dir, sessionId, planned.coldShards, prevShards)
      this.sealedShardsBySessionDirKey.set(cacheKey, planned.coldShards)

      const {
        coldShards: _oldColdShards,
        missingColdShards: _missing,
        ...restSessionData
      } = sessionData as Record<string, unknown>

      mainPayload =
        planned.coldShards.length > 0
          ? {
              ...restSessionData,
              messages: planned.hotMessages,
              coldShards: planned.coldShards
            }
          : {
              ...restSessionData,
              messages: planned.hotMessages
            }
    }

    const next = JSON.stringify(mainPayload)
    const nextFp = this.computeFastFingerprint(next)
    if (this.lastWrittenFingerprintByPath.get(fullPath) === nextFp) {
      return fullPath
    }
    if (next.length <= SKIP_READ_BEFORE_WRITE_MIN_CHARS) {
      try {
        const prevRaw = await this.fileSystem.readFile(fullPath, 'utf8')
        // 内容语义相同则跳过写盘，避免 mtime/hash 抖动导致下次又被判定 upload
        if (
          prevRaw === next ||
          (prevRaw.includes('\n') && JSON.stringify(JSON.parse(prevRaw)) === next)
        ) {
          this.lastWrittenFingerprintByPath.set(fullPath, nextFp)
          return fullPath
        }
      } catch {
        // 文件不存在或损坏时继续写入
      }
    }
    if (this.rawDataSourceManager && !vaultName?.trim()) {
      // 会话主文件每次对话都会高频落盘，跳过冗余历史版本复制与全文件双 MD5，对齐冷分片写入策略
      await this.rawDataSourceManager.writeFile('session', `${sessionId}.json`, next, {
        skipVersion: true
      })
      this.lastWrittenFingerprintByPath.set(fullPath, nextFp)
      return fullPath
    }
    await this.fileSystem.writeFile(fullPath, next, 'utf8')
    this.lastWrittenFingerprintByPath.set(fullPath, nextFp)
    return fullPath
  }

  async readSession(sessionId: string, vaultName?: string | null): Promise<any | null> {
    const dir = await this.resolveDirectoryReadOnly(vaultName)
    const fullPath = path.join(dir, `${sessionId}.json`)
    let parsed: any
    try {
      const content = await this.fileSystem.readFile(fullPath, 'utf8')
      parsed = JSON.parse(content)
    } catch (e: any) {
      if (e.code === 'ENOENT') return null
      throw e
    }

    if (!parsed || typeof parsed !== 'object') {
      return parsed
    }

    const coldShards = normalizeSessionColdShards(parsed)
    if (coldShards.length === 0) {
      return parsed
    }

    const coldBatches: any[][] = []
    const missingColdShards: SessionColdShardMeta[] = []

    for (const shard of coldShards) {
      const shardPath = path.join(dir, shard.fileName)
      try {
        const shardContent = await this.fileSystem.readFile(shardPath, 'utf8')
        const shardParsed = JSON.parse(shardContent)
        const shardMessages = Array.isArray(shardParsed?.messages)
          ? shardParsed.messages
          : Array.isArray(shardParsed)
            ? shardParsed
            : []
        coldBatches.push(shardMessages)
        if (shard.md5) {
          this.sealedShardMd5ByPath.set(shardPath, shard.md5)
        }
      } catch (e: any) {
        if (e?.code === 'ENOENT') {
          missingColdShards.push(shard)
          console.warn('[SessionFileService] cold shard missing on disk during readSession', {
            sessionId,
            shardFile: shard.fileName,
            minOrderIndex: shard.minOrderIndex,
            maxOrderIndex: shard.maxOrderIndex
          })
          continue
        }
        throw e
      }
    }

    if (missingColdShards.length === 0) {
      this.sealedShardsBySessionDirKey.set(this.buildSessionDirKey(dir, sessionId), coldShards)
    }

    const hotMessages = Array.isArray(parsed.messages) ? parsed.messages : []
    const mergedMessages = mergeColdShardsWithHotMessages(coldBatches, hotMessages)

    return {
      ...parsed,
      messages: mergedMessages,
      coldShards,
      ...(missingColdShards.length > 0 ? { missingColdShards } : {})
    }
  }

  /** `readSession` 的语义化别名，供归档/恢复场景调用 */
  async readSessionArchive(sessionId: string, vaultName?: string | null): Promise<any | null> {
    return this.readSession(sessionId, vaultName)
  }

  /** 当前文件系统适配器是否支持原生流式分批读取超大会话 JSON */
  supportsStreamingSessionRead(): boolean {
    return isFileSystemStreamingSupported(this.fileSystem)
  }

  /** 将超大会话 JSON 通过原生流式分批通道直接写入 SQLite，不把整文件装入 JS 堆 */
  async streamSessionIntoRepo(params: {
    sessionId: string
    vaultName?: string | null
    fallbackVaultId?: string | null
    repo: SessionRepository
    shouldAbort?: () => boolean
    checkShouldSkip?: (actualSessionId: string) => boolean | Promise<boolean>
    batchMaxMessages?: number
    batchMaxChars?: number
  }): Promise<StreamSessionImportResult | null> {
    if (
      !isFileSystemStreamingSupported(this.fileSystem) ||
      !canRepoReceiveStreamingAggregate(params.repo)
    ) {
      return null
    }
    const dir = await this.resolveDirectoryReadOnly(params.vaultName)
    const fullPath = path.join(dir, `${params.sessionId}.json`)
    return streamSessionFileIntoRepo({
      fileSystem: this.fileSystem,
      fullPath,
      dir,
      fallbackVaultName: params.vaultName,
      fallbackVaultId: params.fallbackVaultId,
      repo: params.repo,
      shouldAbort: params.shouldAbort,
      checkShouldSkip: params.checkShouldSkip,
      batchMaxMessages: params.batchMaxMessages,
      batchMaxChars: params.batchMaxChars
    })
  }

  /**
   * 一次 stat 同时取回主文件大小与最新 mtime（含关联冷分片），避免对慢速外部存储重复 stat。
   * 当调用方从 listAllSessions 传入 fullPath 与 coldShardFileNames 时，可彻底省去目录 mkdir 与无冷分片时的 .part-0001.json 探测。
   */
  async getSessionFileStat(
    sessionId: string,
    vaultName?: string | null,
    options?: {
      fullPath?: string
      coldShardFileNames?: readonly string[]
    }
  ): Promise<{ size?: number; mtimeMs?: number } | undefined> {
    const fullPath = options?.fullPath
      ? options.fullPath
      : path.join(await this.resolveDirectoryReadOnly(vaultName), `${sessionId}.json`)
    const dir = path.dirname(fullPath)
    let size: number | undefined
    let latestMtime: number | undefined
    try {
      const stat = await this.fileSystem.stat(fullPath)
      if (!stat.isFile) return undefined
      size = stat.size
      latestMtime = stat.mtimeMs
    } catch {
      return undefined
    }

    if (latestMtime != null) {
      if (options?.coldShardFileNames !== undefined) {
        for (const shardFileName of options.coldShardFileNames) {
          const shardPath = path.join(dir, shardFileName)
          try {
            const shardStat = await this.fileSystem.stat(shardPath)
            if (shardStat.isFile && shardStat.mtimeMs != null && shardStat.mtimeMs > latestMtime) {
              latestMtime = shardStat.mtimeMs
            }
          } catch {
            // ignore unreadable cold shard stat
          }
        }
      } else {
        for (let part = 1; part <= 10_000; part++) {
          const shardPath = path.join(dir, formatSessionColdShardFileName(sessionId, part))
          try {
            const shardStat = await this.fileSystem.stat(shardPath)
            if (!shardStat.isFile) break
            if (shardStat.mtimeMs != null && shardStat.mtimeMs > latestMtime) {
              latestMtime = shardStat.mtimeMs
            }
          } catch {
            break
          }
        }
      }
    }

    return { size, mtimeMs: latestMtime }
  }

  async getSessionFileByteSize(
    sessionId: string,
    vaultName?: string | null
  ): Promise<number | undefined> {
    const dir = await this.resolveDirectoryReadOnly(vaultName)
    const fullPath = path.join(dir, `${sessionId}.json`)
    try {
      const stat = await this.fileSystem.stat(fullPath)
      if (!stat.isFile) return undefined
      return stat.size
    } catch {
      return undefined
    }
  }

  /**
   * 会话 JSON（及关联冷分片文件）的最新磁盘 mtime（ms）；
   * 若主文件先落定、冷分片稍后同步到达，返回较新的 mtime 以确保 reconcile 不会漏补冷分片。
   */
  async getSessionFileMtimeMs(
    sessionId: string,
    vaultName?: string | null
  ): Promise<number | undefined> {
    const stat = await this.getSessionFileStat(sessionId, vaultName)
    return stat?.mtimeMs
  }

  async deleteSession(sessionId: string, vaultName?: string | null): Promise<void> {
    const dir = await this.getDirectory(vaultName)
    const fullPath = path.join(dir, `${sessionId}.json`)
    const cacheKey = this.buildSessionDirKey(dir, sessionId)
    const cachedShards = this.sealedShardsBySessionDirKey.get(cacheKey) ?? []

    this.lastWrittenFingerprintByPath.delete(fullPath)
    this.sealedShardsBySessionDirKey.delete(cacheKey)

    try {
      await this.fileSystem.unlink(fullPath)
    } catch (e: any) {
      if (e.code !== 'ENOENT') throw e
    }

    const shardNamesToDelete = new Set<string>(cachedShards.map((s) => s.fileName))
    try {
      const files = await this.fileSystem.readdir(dir)
      for (const f of files) {
        const parsed = parseSessionColdShardFileName(f)
        if (parsed && parsed.sessionId === sessionId) {
          shardNamesToDelete.add(f)
        }
      }
    } catch (e: any) {
      if (e?.code !== 'ENOENT') throw e
    }

    for (const shardFile of shardNamesToDelete) {
      await this.unlinkShardFileQuiet(path.join(dir, shardFile))
    }
  }

  async listAllSessions(vaultName?: string | null): Promise<
    {
      id: string
      fullPath: string
      vaultName?: string
      coldShardFileNames?: string[]
    }[]
  > {
    const dir = await this.resolveDirectoryReadOnly(vaultName)
    let files: string[] = []
    try {
      files = await this.fileSystem.readdir(dir)
    } catch (e: any) {
      if (e.code === 'ENOENT') return []
      throw e
    }

    // 同一轮 readdir 顺带归组冷分片文件名，后续 stat 无需再逐一探测不存在的 .part-0001.json
    const coldShardsBySessionId = new Map<string, string[]>()
    const mainIds: string[] = []
    for (const f of files) {
      if (!f.endsWith('.json')) continue
      if (isSessionColdShardFileName(f)) {
        const parsedShard = parseSessionColdShardFileName(f)
        if (parsedShard) {
          let list = coldShardsBySessionId.get(parsedShard.sessionId)
          if (!list) {
            list = []
            coldShardsBySessionId.set(parsedShard.sessionId, list)
          }
          list.push(f)
        }
        continue
      }
      const id = f.slice(0, -5)
      if (!id || id.startsWith('.')) continue
      mainIds.push(id)
    }

    const trimmedVault = vaultName?.trim()
    return mainIds.map((id) => ({
      id,
      fullPath: path.join(dir, `${id}.json`),
      ...(trimmedVault ? { vaultName: trimmedVault } : {}),
      coldShardFileNames: coldShardsBySessionId.get(id) ?? []
    }))
  }

  /** 列出多个工作区 Sessions 目录中的全部会话文件（自动过滤 .part-XXXX.json 冷分片，并采用有界并发） */
  async listSessionsAcrossVaults(vaultNames: string[]): Promise<
    {
      id: string
      fullPath: string
      vaultName: string
      coldShardFileNames?: string[]
    }[]
  > {
    const unique = [...new Set(vaultNames.map((n) => n.trim()).filter(Boolean))]
    if (unique.length === 0) return []
    const perVaultResults = new Array<
      { id: string; fullPath: string; vaultName: string; coldShardFileNames?: string[] }[]
    >(unique.length)
    let cursor = 0
    const workerCount = Math.min(4, unique.length)
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < unique.length) {
          const idx = cursor++
          const vaultName = unique[idx]!
          const listed = await this.listAllSessions(vaultName)
          perVaultResults[idx] = listed.map((item) => ({
            id: item.id,
            fullPath: item.fullPath,
            vaultName,
            ...(item.coldShardFileNames !== undefined
              ? { coldShardFileNames: item.coldShardFileNames }
              : {})
          }))
        }
      })
    )
    return perVaultResults.flat()
  }
}
