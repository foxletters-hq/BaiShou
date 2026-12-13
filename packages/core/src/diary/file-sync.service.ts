import {
  CreateDiaryInput,
  Diary,
  formatLocalDate,
  normalizeDiaryTitle,
  parseDateStr,
  persistDiaryTagsInBody
} from '@baishou/shared'
import type { IFileSystem } from '../fs/file-system.types'
import * as path from '../fs/path.util'
import { IStoragePathService } from '../vault/storage-path.types'
import { parseJournalMarkdown, normalizeJournalBody } from './journal-markdown.parser'
import {
  resolveJournalFilePath,
  resolveShadowJournalAbsolutePath
} from '../journal/journal-files.util'

export type WrittenJournalSnapshot = {
  filePath: string
  rawContent: string
}

export interface FileSyncService {
  /** @param shadowFilePath 影子索引中的相对路径，用于非标准嵌套布局 */
  writeJournal(diary: CreateDiaryInput | Diary, shadowFilePath?: string): Promise<void>
  /** 取出最近一次 writeJournal 生成的内存快照（阅后即焚，避免同一次保存二次读盘） */
  takeWrittenSnapshot?(dateStr: string): WrittenJournalSnapshot | null
  /** @param shadowFilePath 影子索引中的相对路径，用于非标准嵌套布局 */
  readJournal(date: Date, shadowFilePath?: string): Promise<Diary | null>
  deleteJournalFile(date: Date, shadowFilePath?: string): Promise<void>
  fullScanVault(): Promise<void>
}

const YAML_UNSAFE_SCALAR_RE = /[:#[\]{},&*!|>'"%@`?\\]|^(?:[-?]\s|true$|false$|null$|~$)/i

/** 对可能含 YAML 特殊字符的单行字符串使用合法 YAML 双引号转义，纯文本保持简洁 */
export function formatYamlFrontmatterScalar(value: string): string {
  return YAML_UNSAFE_SCALAR_RE.test(value) ? JSON.stringify(value) : value
}

export class FileSyncServiceImpl implements FileSyncService {
  private readonly _recentWrittenSnapshots = new Map<string, WrittenJournalSnapshot>()
  private static readonly MAX_RECENT_SNAPSHOTS = 16

  constructor(
    private readonly pathService: IStoragePathService,
    private readonly fileSystem: IFileSystem,
    private readonly rawDataSourceManager?: import('../raw-data/raw-data-source.manager').RawDataSourceManager
  ) {}

  takeWrittenSnapshot(dateStr: string): WrittenJournalSnapshot | null {
    const snap = this._recentWrittenSnapshots.get(dateStr) ?? null
    if (snap) {
      this._recentWrittenSnapshots.delete(dateStr)
    }
    return snap
  }

  private async ensureDir(dirPath: string): Promise<void> {
    if (!(await this.fileSystem.exists(dirPath))) {
      await this.fileSystem.mkdir(dirPath, { recursive: true })
    }
  }

  private buildFilePath(rootPath: string, date: Date): string {
    const year = String(date.getFullYear())
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const dateStr = formatLocalDate(date)
    return path.join(rootPath, year, month, `${dateStr}.md`)
  }

  private async resolveWriteFilePath(
    rootPath: string,
    date: Date,
    shadowFilePath?: string
  ): Promise<string> {
    const dateStr = formatLocalDate(date)
    const hintPath = shadowFilePath
      ? resolveShadowJournalAbsolutePath(rootPath, shadowFilePath)
      : undefined
    const existingPath = await resolveJournalFilePath(this.fileSystem, rootPath, dateStr, hintPath)
    return existingPath ?? this.buildFilePath(rootPath, date)
  }

  async writeJournal(diary: CreateDiaryInput | Diary, shadowFilePath?: string): Promise<void> {
    const rootPath = await this.pathService.getJournalsBaseDirectory()
    const filePath = await this.resolveWriteFilePath(rootPath, diary.date, shadowFilePath)

    await this.ensureDir(path.dirname(filePath))

    const lines: string[] = ['---']
    if ('id' in diary && diary.id) lines.push(`id: ${diary.id}`)
    lines.push(`date: ${formatLocalDate(diary.date)}`)
    const normalizedTitle = 'title' in diary ? normalizeDiaryTitle(diary.title) : undefined
    if (normalizedTitle) {
      lines.push(`title: ${formatYamlFrontmatterScalar(normalizedTitle)}`)
    }

    if ('tagColors' in diary && diary.tagColors) {
      const colorMap =
        typeof diary.tagColors === 'string' ? diary.tagColors : JSON.stringify(diary.tagColors)
      if (colorMap && colorMap !== '{}') {
        lines.push(`tag_colors: ${colorMap}`)
      }
    }

    if ('weather' in diary && diary.weather) lines.push(`weather: ${diary.weather}`)
    if ('mood' in diary && diary.mood) lines.push(`mood: ${diary.mood}`)
    if ('location' in diary && diary.location) lines.push(`location: ${diary.location}`)
    if ('locationDetail' in diary && diary.locationDetail)
      lines.push(`location_detail: ${diary.locationDetail}`)
    if ('isFavorite' in diary && diary.isFavorite) lines.push(`is_favorite: true`)

    if ('updatedAt' in diary && diary.updatedAt) {
      lines.push(`updated_at: ${diary.updatedAt.toISOString()}`)
    }

    const body = persistDiaryTagsInBody(
      diary.content ?? '',
      'tags' in diary ? diary.tags : undefined
    )

    lines.push('---', '', body)

    const content = lines.join('\n')
    const dateKey = formatLocalDate(diary.date)
    if (this._recentWrittenSnapshots.size >= FileSyncServiceImpl.MAX_RECENT_SNAPSHOTS) {
      const oldest = this._recentWrittenSnapshots.keys().next().value
      if (oldest !== undefined) this._recentWrittenSnapshots.delete(oldest)
    }
    if (this.rawDataSourceManager) {
      const relativePath = path.relative(rootPath, filePath)
      await this.rawDataSourceManager.writeFile('journal', relativePath, content)
      this._recentWrittenSnapshots.set(dateKey, { filePath, rawContent: content })
      return
    }
    await this.fileSystem.writeFile(filePath, content, 'utf8')
    this._recentWrittenSnapshots.set(dateKey, { filePath, rawContent: content })
  }

  async readJournal(date: Date, shadowFilePath?: string): Promise<Diary | null> {
    const rootPath = await this.pathService.getJournalsBaseDirectory()
    const dateStr = formatLocalDate(date)
    const hintPath = shadowFilePath
      ? resolveShadowJournalAbsolutePath(rootPath, shadowFilePath)
      : undefined
    const filePath = await resolveJournalFilePath(this.fileSystem, rootPath, dateStr, hintPath)
    if (!filePath) return null

    const raw = await this.fileSystem.readFile(filePath, 'utf8')
    return this._parseMarkdown(raw, date)
  }

  async deleteJournalFile(date: Date, shadowFilePath?: string): Promise<void> {
    const rootPath = await this.pathService.getJournalsBaseDirectory()
    const dateStr = formatLocalDate(date)
    const hintPath = shadowFilePath
      ? resolveShadowJournalAbsolutePath(rootPath, shadowFilePath)
      : undefined
    const filePath = await resolveJournalFilePath(this.fileSystem, rootPath, dateStr, hintPath)
    if (filePath && (await this.fileSystem.exists(filePath))) {
      await this.fileSystem.unlink(filePath)
    }
  }

  async fullScanVault(): Promise<void> {}

  private _parseMarkdown(raw: string, fallbackDate: Date): Diary | null {
    const parsed = parseJournalMarkdown(raw, formatLocalDate(fallbackDate))
    if (!parsed) {
      return { date: fallbackDate, content: normalizeJournalBody(raw) } as Diary
    }

    return {
      id: parsed.id || undefined,
      date: parseDateStr(parsed.date) ?? fallbackDate,
      title: parsed.title,
      content: parsed.content,
      tags: parsed.tags.length > 0 ? parsed.tags.join(',') : undefined,
      tagColors:
        Object.keys(parsed.tagColors).length > 0 ? JSON.stringify(parsed.tagColors) : undefined,
      createdAt: parsed.createdAt,
      updatedAt: parsed.updatedAt,
      weather: parsed.weather,
      mood: parsed.mood,
      location: parsed.location,
      locationDetail: parsed.locationDetail,
      isFavorite: parsed.isFavorite,
      mediaPaths: parsed.mediaPaths
    } as Diary
  }
}
