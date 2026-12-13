import type { Text } from '@codemirror/state'
import { Decoration, type DecorationSet } from '@codemirror/view'

export type DecorationMark = { from: number; to: number; value: Decoration }

interface ReplaceInterval {
  from: number
  to: number
}

interface IntervalTracker {
  items: ReplaceInterval[]
  maxTo: number
  lastFrom: number
  monotonicNonOverlapping: boolean
}

interface MarkCollectionIndex {
  syncedLength: number
  lineFromSet: Set<number>
  allReplaces: IntervalTracker
  widgetReplaces: IntervalTracker
}

const markCollectionIndexMap = new WeakMap<DecorationMark[], MarkCollectionIndex>()

function createIntervalTracker(): IntervalTracker {
  return {
    items: [],
    maxTo: -Infinity,
    lastFrom: -Infinity,
    monotonicNonOverlapping: true
  }
}

function recordInterval(tracker: IntervalTracker, from: number, to: number): void {
  if (from < tracker.maxTo || from < tracker.lastFrom) {
    tracker.monotonicNonOverlapping = false
  }
  if (to > tracker.maxTo) tracker.maxTo = to
  tracker.lastFrom = from
  tracker.items.push({ from, to })
}

function hasIntervalOverlap(tracker: IntervalTracker, from: number, to: number): boolean {
  const { items, maxTo, monotonicNonOverlapping } = tracker
  if (items.length === 0 || from >= maxTo) return false

  if (monotonicNonOverlapping) {
    // 二分查找最后一个 item.from < to；由于区间单调不重叠，若重叠必发生在该区间上
    let lo = 0
    let hi = items.length - 1
    let candidate = -1
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      if (items[mid]!.from < to) {
        candidate = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    return candidate >= 0 && items[candidate]!.to > from
  }

  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]!
    if (item.from < to && from < item.to) return true
  }
  return false
}

function getSyncedMarkIndex(marks: DecorationMark[]): MarkCollectionIndex {
  let idx = markCollectionIndexMap.get(marks)
  if (!idx || idx.syncedLength > marks.length) {
    idx = {
      syncedLength: 0,
      lineFromSet: new Set<number>(),
      allReplaces: createIntervalTracker(),
      widgetReplaces: createIntervalTracker()
    }
    markCollectionIndexMap.set(marks, idx)
  }
  while (idx.syncedLength < marks.length) {
    const entry = marks[idx.syncedLength]!
    idx.syncedLength += 1
    if (isLineDecoration(entry.value)) {
      idx.lineFromSet.add(entry.from)
    } else if (isReplaceDecoration(entry.value)) {
      recordInterval(idx.allReplaces, entry.from, entry.to)
      if (isWidgetReplaceDecoration(entry.value)) {
        recordInterval(idx.widgetReplaces, entry.from, entry.to)
      }
    }
  }
  return idx
}

export function isWidgetReplaceDecoration(deco: Decoration): boolean {
  return Boolean(deco.spec.widget)
}

export function isLineDecoration(deco: Decoration): boolean {
  return Boolean(deco.spec.line)
}

/** 含空 replace（无 widget）在内的 replace 装饰 */
export function isReplaceDecoration(deco: Decoration): boolean {
  if (isLineDecoration(deco)) return false
  if (isWidgetReplaceDecoration(deco)) return true
  const spec = deco.spec as Record<string, unknown>
  if (spec.block === true) return true
  if (typeof spec.class === 'string') return false
  if (spec.attributes) return false
  if ('inclusive' in spec) return false
  return true
}

export function rangesOverlap(aFrom: number, aTo: number, bFrom: number, bTo: number): boolean {
  return aFrom < bTo && bFrom < aTo
}

function canPushReplaceWithIndex(
  idx: MarkCollectionIndex,
  from: number,
  to: number,
  deco: Decoration
): boolean {
  if (isWidgetReplaceDecoration(deco)) {
    return !hasIntervalOverlap(idx.widgetReplaces, from, to)
  }
  return !hasIntervalOverlap(idx.allReplaces, from, to)
}

/**
 * 对齐 atomic-editor：replace 不得跨行；多行 token 按行切段，widget 仅挂在第一段。
 */
export function pushReplaceDecoration(
  marks: DecorationMark[],
  doc: Text,
  from: number,
  to: number,
  spec: Parameters<typeof Decoration.replace>[0] = {}
): void {
  if (from >= to) return
  const idx = getSyncedMarkIndex(marks)

  const emit = (
    segFrom: number,
    segTo: number,
    segSpec: Parameters<typeof Decoration.replace>[0]
  ) => {
    if (segFrom >= segTo) return
    const deco = Decoration.replace(segSpec)
    if (!canPushReplaceWithIndex(idx, segFrom, segTo, deco)) return
    marks.push(deco.range(segFrom, segTo))
    idx.syncedLength = marks.length
    recordInterval(idx.allReplaces, segFrom, segTo)
    if (isWidgetReplaceDecoration(deco)) {
      recordInterval(idx.widgetReplaces, segFrom, segTo)
    }
  }

  const startLine = doc.lineAt(from)
  if (to <= startLine.to) {
    emit(from, to, spec)
    return
  }

  let cursor = from
  let firstSegment = true
  while (cursor < to) {
    const line = doc.lineAt(cursor)
    const segEnd = Math.min(to, line.to)
    emit(cursor, segEnd, firstSegment ? spec : {})
    firstSegment = false
    cursor = line.to + 1
  }
}

export function pushLineDecoration(
  marks: DecorationMark[],
  value: Decoration,
  lineFrom: number
): void {
  const idx = getSyncedMarkIndex(marks)
  if (idx.lineFromSet.has(lineFrom)) return
  marks.push(value.range(lineFrom))
  idx.syncedLength = marks.length
  idx.lineFromSet.add(lineFrom)
}

/** @deprecated 使用 pushReplaceDecoration */
export function pushWidgetReplace(
  marks: DecorationMark[],
  value: Decoration,
  from: number,
  to: number
): void {
  if (from >= to) return
  const idx = getSyncedMarkIndex(marks)
  if (hasIntervalOverlap(idx.widgetReplaces, from, to)) {
    return
  }
  marks.push(value.range(from, to))
  idx.syncedLength = marks.length
  recordInterval(idx.allReplaces, from, to)
  recordInterval(idx.widgetReplaces, from, to)
}

export function buildSafeDecorationSet(marks: DecorationMark[]): DecorationSet {
  const lineMarks: DecorationMark[] = []
  const markDecorations: DecorationMark[] = []
  const replaceMarks: DecorationMark[] = []

  for (const entry of marks) {
    if (isLineDecoration(entry.value)) {
      lineMarks.push(entry)
      continue
    }
    if (isReplaceDecoration(entry.value)) {
      replaceMarks.push(entry)
      continue
    }
    markDecorations.push(entry)
  }

  const keptLines: DecorationMark[] = []
  const lineFromSeen = new Set<number>()
  for (const entry of lineMarks) {
    if (lineFromSeen.has(entry.from)) continue
    lineFromSeen.add(entry.from)
    keptLines.push(entry)
  }

  const sortedReplaces = [...replaceMarks].sort((a, b) => a.from - b.from || a.to - b.to)
  const keptReplaces: DecorationMark[] = []
  let maxKeptTo = -Infinity
  for (const entry of sortedReplaces) {
    if (entry.from < maxKeptTo) {
      continue
    }
    keptReplaces.push(entry)
    if (entry.to > maxKeptTo) {
      maxKeptTo = entry.to
    }
  }

  return Decoration.set([...keptLines, ...markDecorations, ...keptReplaces], true)
}
