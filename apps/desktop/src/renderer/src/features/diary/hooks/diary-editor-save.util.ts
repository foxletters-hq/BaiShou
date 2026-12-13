import {
  didDiarySaveMergeExistingContent,
  prepareDiaryFocusFragmentBody,
  resolveDiaryAppendSafeMetadata,
  type DiaryAppendExistingMetaLike,
  type DiaryTemplateConfig
} from '@baishou/shared'
import {
  buildDiarySavePayload,
  normalizeLoadedDiaryEntry,
  type DiaryEditorLiveSnapshot,
  type NormalizedLoadedDiary
} from '@baishou/ui'

export interface DesktopRawDiaryRecord {
  id?: number | null
  date?: Date | string
  title?: string | null
  content?: string | null
  tags?: unknown
  weather?: string | null
  mood?: string | null
  isFavorite?: boolean | null
  mediaPaths?: string[] | null
}

export interface DesktopDiarySavePayload {
  date: string
  content: string
  title: string
  weather?: string
  mood?: string
  isFavorite: boolean
  mediaPaths: string[]
}

export interface DesktopDiaryIpcApi {
  findByDate?: (dateStr: string) => Promise<DesktopRawDiaryRecord | null>
  save?: (
    id: number | null,
    payload: DesktopDiarySavePayload
  ) => Promise<DesktopRawDiaryRecord | null | undefined>
  getAttachmentDir?: (dateStr: string) => Promise<{ success?: boolean; path?: string } | null>
  generateTitle?: (args: {
    content: string
    dateStr?: string
  }) => Promise<{ ok: boolean; title?: string; code?: string; error?: string }>
}

export function getDesktopDiaryApi(): DesktopDiaryIpcApi | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as { api?: { diary?: DesktopDiaryIpcApi } }).api?.diary
}

export function getDesktopSettingsTemplateApi():
  | { getDiaryTemplateConfig?: () => Promise<DiaryTemplateConfig | null> }
  | undefined {
  if (typeof window === 'undefined') return undefined
  return (
    window as {
      api?: {
        settings?: { getDiaryTemplateConfig?: () => Promise<DiaryTemplateConfig | null> }
      }
    }
  ).api?.settings
}

export interface PreparedDesktopDiarySave {
  selectedDateStr: string
  payload: DesktopDiarySavePayload
  submittedBody: string
  emptyFocusFragment: boolean
  skippedBlankNew: boolean
}

/**
 * 构造桌面端保存负荷：
 * - 新建 / 专注片段合并（`currentId === null`）时保护目标日期磁盘已有日记的天气、心情、收藏与附件列表；
 * - 专注空白片段模式下，自动保障标准时间戳头并拦截纯空白误保存；
 * - 编辑已有全文（`currentId !== null`）时完整保留用户编辑内容与元数据。
 */
export function prepareDesktopDiarySavePayload(params: {
  snapshot: DiaryEditorLiveSnapshot
  currentId: number | null
  isFocusFragmentMode: boolean
  existingOnDisk?: (DiaryAppendExistingMetaLike & { content?: string | null }) | null
  templateConfig?: DiaryTemplateConfig | null
  now?: Date
}): PreparedDesktopDiarySave {
  const { snapshot, currentId, isFocusFragmentMode, existingOnDisk, templateConfig, now } = params
  const base = buildDiarySavePayload(snapshot)
  const isAppendSave = currentId === null

  if (isAppendSave && isFocusFragmentMode) {
    const preparedBody = prepareDiaryFocusFragmentBody(base.payload.content, templateConfig, now)
    if (!preparedBody) {
      return {
        selectedDateStr: base.selectedDateStr,
        payload: { ...base.payload, content: '' },
        submittedBody: '',
        emptyFocusFragment: true,
        skippedBlankNew: false
      }
    }
    const safeMeta = resolveDiaryAppendSafeMetadata({
      title: snapshot.title,
      weather: snapshot.weather,
      mood: snapshot.mood,
      isFavorite: snapshot.isFavorite,
      mediaPaths: snapshot.mediaPaths,
      existing: existingOnDisk
    })
    return {
      selectedDateStr: base.selectedDateStr,
      submittedBody: preparedBody,
      emptyFocusFragment: false,
      skippedBlankNew: false,
      payload: {
        date: base.selectedDateStr,
        content: preparedBody,
        title: safeMeta.title ?? '',
        weather: safeMeta.weather,
        mood: safeMeta.mood,
        isFavorite: safeMeta.isFavorite,
        mediaPaths: safeMeta.mediaPaths
      }
    }
  }

  if (isAppendSave && !/\S/.test(snapshot.content)) {
    return {
      selectedDateStr: base.selectedDateStr,
      payload: base.payload,
      submittedBody: base.payload.content,
      emptyFocusFragment: false,
      skippedBlankNew: true
    }
  }

  if (isAppendSave) {
    const safeMeta = resolveDiaryAppendSafeMetadata({
      title: snapshot.title,
      weather: snapshot.weather,
      mood: snapshot.mood,
      isFavorite: snapshot.isFavorite,
      mediaPaths: snapshot.mediaPaths,
      existing: existingOnDisk
    })
    return {
      selectedDateStr: base.selectedDateStr,
      submittedBody: base.payload.content,
      emptyFocusFragment: false,
      skippedBlankNew: false,
      payload: {
        ...base.payload,
        title: safeMeta.title ?? '',
        weather: safeMeta.weather,
        mood: safeMeta.mood,
        isFavorite: safeMeta.isFavorite,
        mediaPaths: safeMeta.mediaPaths
      }
    }
  }

  return {
    selectedDateStr: base.selectedDateStr,
    submittedBody: base.payload.content,
    emptyFocusFragment: false,
    skippedBlankNew: false,
    payload: base.payload
  }
}

/**
 * 原地保存后判断是否需要用磁盘返回的合并实体无损刷新编辑器正文与元数据：
 * 只要本次是 `currentId === null` 合并写入，或落盘正文与提交正文不同（如合入前文/日期跳变合并），
 * 就必须同步编辑器为合并后的完整全文，杜绝第二次点击保存时用单片段覆写整篇日记。
 */
export function resolveMergedDiaryToSyncBack(params: {
  currentId: number | null
  submittedBody: string
  saved: DesktopRawDiaryRecord | null | undefined
}): NormalizedLoadedDiary | null {
  const { currentId, submittedBody, saved } = params
  if (!saved || typeof saved.content !== 'string') return null
  const merged =
    currentId === null || didDiarySaveMergeExistingContent(submittedBody, saved.content)
  if (!merged) return null
  return normalizeLoadedDiaryEntry(saved)
}
