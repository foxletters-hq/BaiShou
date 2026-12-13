import { useSyncExternalStore } from 'react'

export interface ActiveDiaryEditorRegistration {
  isDirty: boolean
  flushSave: () => Promise<boolean>
}

let currentRegistration: ActiveDiaryEditorRegistration | null = null
const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      // ignore subscriber errors
    }
  }
}

export function registerActiveDiaryEditorSyncBridge(
  registration: ActiveDiaryEditorRegistration | null
): void {
  const prevDirty = Boolean(currentRegistration?.isDirty)
  currentRegistration = registration
  const nextDirty = Boolean(currentRegistration?.isDirty)
  if (prevDirty !== nextDirty) {
    emitChange()
  }
}

export function isActiveDiaryEditorDirty(): boolean {
  return Boolean(currentRegistration?.isDirty)
}

/**
 * 若当前日记编辑页存在未保存草稿，在用户主动点击顶栏同步时先自动原地落盘保存。
 * 返回：
 * - `'clean'`：无未保存草稿，无需额外保存
 * - `'saved'`：已成功自动落盘保存
 * - `'failed'`：保存失败，调用方应中止本次同步以免误判「本地与云端已一致」
 */
export async function flushActiveDiaryEditorBeforeSync(): Promise<'clean' | 'saved' | 'failed'> {
  const reg = currentRegistration
  if (!reg || !reg.isDirty) return 'clean'
  try {
    const ok = await reg.flushSave()
    return ok ? 'saved' : 'failed'
  } catch {
    return 'failed'
  }
}

export function useActiveDiaryEditorDirty(): boolean {
  return useSyncExternalStore(
    (onStoreChange) => {
      listeners.add(onStoreChange)
      return () => {
        listeners.delete(onStoreChange)
      }
    },
    isActiveDiaryEditorDirty,
    () => false
  )
}
