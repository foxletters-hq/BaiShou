import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styles from './DiaryTimelineOutline.module.css'

export interface DiaryTimelineItem {
  id: string
  level: number
  isTimestamp: boolean
  label: string
  preview: string
  lineNumber: number
  from: number
}

export interface DiaryTimelineOutlineProps {
  content: string
  activeLine: number
  visible: boolean
  onSelectPos: (pos: number) => void
}

const HEADING_RE = /^(#{1,5})\s+(.+?)\s*#*$/
const FENCE_RE = /^\s*(`{3,}|~{3,})/
const LARGE_OUTLINE_DEBOUNCE_THRESHOLD = 4096

function cleanPreviewSnippet(raw: string): string {
  const cleaned = raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, '')
    .replace(/^\s*>\s?/, '')
    .replace(/[*_~`]+/g, '')
    .trim()
  if (!cleaned) return ''
  return cleaned.length > 20 ? `${cleaned.slice(0, 20)}…` : cleaned
}

export function parseDiaryTimelineItems(content: string): DiaryTimelineItem[] {
  if (!content) return []
  const lines = content.split('\n')
  const lineOffsets: number[] = new Array(lines.length)
  let offset = 0
  for (let i = 0; i < lines.length; i += 1) {
    lineOffsets[i] = offset
    offset += lines[i]!.length + 1
  }

  const rawHeadings: Array<{
    lineIdx: number
    level: number
    title: string
  }> = []

  let inFence = false
  let fenceMarker = ''

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const fenceMatch = FENCE_RE.exec(line)
    if (fenceMatch) {
      const markerChar = fenceMatch[1]![0]!
      if (!inFence) {
        inFence = true
        fenceMarker = markerChar
      } else if (markerChar === fenceMarker) {
        inFence = false
        fenceMarker = ''
      }
      continue
    }
    if (inFence) continue

    const match = HEADING_RE.exec(line)
    if (!match) continue
    const level = match[1]!.length
    const title = match[2]!.trim()
    if (!title) continue
    rawHeadings.push({ lineIdx: i, level, title })
  }

  return rawHeadings.map((h, idx) => {
    const nextHeadingLine =
      idx + 1 < rawHeadings.length ? rawHeadings[idx + 1]!.lineIdx : lines.length
    const isTimestamp = h.level === 5 || /^\d{1,2}:\d{2}\b/.test(h.title)

    let preview = ''
    if (isTimestamp) {
      let localFence = false
      for (let j = h.lineIdx + 1; j < nextHeadingLine; j += 1) {
        const candidate = lines[j]!
        if (FENCE_RE.test(candidate)) {
          localFence = !localFence
          continue
        }
        if (localFence) continue
        if (!candidate.trim() || /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(candidate)) continue
        // 跳过纯标签行（如 #日常 #随笔）
        if (/^(?:#[^\s#]+\s*)+$/.test(candidate.trim())) continue
        const snippet = cleanPreviewSnippet(candidate)
        if (snippet) {
          preview = snippet
          break
        }
      }
    }

    return {
      id: `${h.lineIdx}-${h.level}`,
      level: h.level,
      isTimestamp,
      label: h.title,
      preview,
      lineNumber: h.lineIdx + 1,
      from: lineOffsets[h.lineIdx]!
    }
  })
}

export const DiaryTimelineOutline: React.FC<DiaryTimelineOutlineProps> = React.memo(
  function DiaryTimelineOutline({ content, activeLine, visible, onSelectPos }) {
    const { t } = useTranslation()
    const [debouncedContent, setDebouncedContent] = useState(content)

    useEffect(() => {
      if (!visible) return
      if (content.length <= LARGE_OUTLINE_DEBOUNCE_THRESHOLD) {
        setDebouncedContent(content)
        return
      }
      const timer = setTimeout(() => setDebouncedContent(content), 160)
      return () => clearTimeout(timer)
    }, [content, visible])

    const items = useMemo(
      () => (visible ? parseDiaryTimelineItems(debouncedContent) : []),
      [debouncedContent, visible]
    )

    const activeIndex = useMemo(() => {
      if (items.length === 0) return -1
      let idx = 0
      for (let i = 0; i < items.length; i += 1) {
        if (items[i]!.lineNumber <= activeLine) {
          idx = i
        } else {
          break
        }
      }
      return idx
    }, [items, activeLine])

    if (!visible || items.length < 2) return null

    return (
      <nav
        className={styles.rail}
        aria-label={t('diary.timeline_outline_label', '时间段大纲')}
        data-diary-timeline-outline
      >
        <div className={styles.header}>{t('diary.timeline_outline_title', '时间轴')}</div>
        <div className={styles.list}>
          {items.map((item, idx) => {
            const isActive = idx === activeIndex
            const titleText = item.preview ? `${item.label} · ${item.preview}` : item.label
            return (
              <button
                key={item.id}
                type="button"
                className={`${styles.item}${isActive ? ` ${styles.itemActive}` : ''}`}
                onClick={() => onSelectPos(item.from)}
                title={titleText}
              >
                <span
                  className={`${styles.dot}${item.isTimestamp ? ` ${styles.dotTimestamp}` : ''}`}
                  aria-hidden="true"
                />
                <span className={styles.textCol}>
                  <span
                    className={[
                      styles.title,
                      item.isTimestamp ? styles.titleTimestamp : '',
                      !item.isTimestamp && item.level >= 3 ? styles.titleSub : ''
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    {item.label}
                  </span>
                  {item.preview ? <span className={styles.preview}>{item.preview}</span> : null}
                </span>
              </button>
            )
          })}
        </div>
      </nav>
    )
  },
  (prev, next) => {
    if (!prev.visible && !next.visible) return true
    return (
      prev.visible === next.visible &&
      prev.content === next.content &&
      prev.activeLine === next.activeLine &&
      prev.onSelectPos === next.onSelectPos
    )
  }
)
