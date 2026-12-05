const listeners = new Set<() => void>()
let graphTabRequested = false

const organizePanelListeners = new Set<() => void>()
let organizePanelRequested = false

function emitGraphTab(): void {
  for (const listener of listeners) listener()
}

function emitOrganizePanel(): void {
  for (const listener of organizePanelListeners) listener()
}

/** 向量页「去检查」：切到记忆中心的关系图谱页签 */
export function requestMemoryGraphTab(): void {
  graphTabRequested = true
  emitGraphTab()
}

export function consumeMemoryGraphTab(): boolean {
  if (!graphTabRequested) return false
  graphTabRequested = false
  return true
}

export function subscribeMemoryGraphTab(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 关系图谱空状态「查看整理详情」：打开记忆中心顶部的统一整理进度面板 */
export function requestMemoryOrganizePanel(): void {
  organizePanelRequested = true
  emitOrganizePanel()
}

export function consumeMemoryOrganizePanel(): boolean {
  if (!organizePanelRequested) return false
  organizePanelRequested = false
  return true
}

export function subscribeMemoryOrganizePanel(listener: () => void): () => void {
  organizePanelListeners.add(listener)
  return () => {
    organizePanelListeners.delete(listener)
  }
}
