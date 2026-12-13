import { extractSessionIdFromSessionJsonFileName } from '../types/session-archive.types'

/**
 * 非日记目录段黑名单（大小写不敏感）：
 * - .baishou / .agents : 系统配置与技能
 * - Sessions           : 伙伴对话 JSON
 * - Memory             : 长期记忆 JSONL 分片
 * - Graph              : 知识图谱 JSONL 分片
 * - Notebooks          : 笔记本知识库（含 extracted/*.md 提取文本，绝非日记）
 * - Assistants         : 伙伴配置 JSON
 * - Attachments / attachment : 会话附件、日记图片附件、头像、表情包
 * - Archives / Summaries     : 周期总结
 */
const NON_DIARY_PATH_SEGMENT_RE =
  /(?:^|\/)(?:\.baishou|\.agents|Sessions|Memory|Graph|Notebooks|Assistants|Attachments|attachment|Archives|Summaries)(?:\/|$)/i

/**
 * 标准小窝日记目录段（Journals / Diary / X.日记 / 日记）或 YYYY-MM-DD.md 标准日记文件名
 */
const DIARY_PATH_MATCH_RE =
  /(?:^|\/)(?:Journals|Diary|(?:\d+\.)?日记)(?:\/|$)|(?:^|\/)\d{4}-\d{2}-\d{2}\.md$/i

/**
 * 判断指定同步虚拟路径是否为需要保留历史版本（时光机快照）的日记文件。
 *
 * 业务规范（与 BaiShou-Cloud 后端 100% 对齐）：历史版本只对日记（.md）做！
 * 伙伴对话（Sessions/*.json）、记忆（Memory/**）、图谱（Graph/**）、笔记本（Notebooks/**）、
 * 助手（Assistants/**）、设置（.baishou/**）及所有附件均正常同步最新状态，但不产生历史版本快照。
 */
export function isDiaryHistoryEligiblePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').trim()
  if (!normalized || normalized.startsWith('.') || normalized.includes('/.')) {
    return false
  }
  if (!/\.md$/i.test(normalized)) {
    return false
  }
  if (NON_DIARY_PATH_SEGMENT_RE.test(normalized)) {
    return false
  }
  return DIARY_PATH_MATCH_RE.test(normalized)
}

/** 将同步相对路径分类，供 post-sync 按需索引（桌面/移动共用） */
export function classifyIncrementalSyncPaths(paths: readonly string[]): {
  journals: boolean
  sessions: boolean
  summaries: boolean
  settings: boolean
  assistants: boolean
  /** Memory/ JSONL shards — pending-index → memory_embeddings */
  memory: boolean
  /** Graph/ nodes|edges JSONL — pending-index → graph_* tables */
  graph: boolean
  /** Notebooks/ 结构层 + extracted + 原文 — 差集排 knowledge embed job */
  notebooks: boolean
  /** 命中 Notebooks/<id>/graph/ 的笔记本 id，只对这些本做图谱 pending-index */
  notebookGraphIds: string[]
  sessionRefs: Array<{ vaultName: string; sessionId: string }>
} {
  let journals = false
  let sessions = false
  let summaries = false
  let settings = false
  let assistants = false
  let memory = false
  let graph = false
  let notebooks = false
  const notebookGraphIds: string[] = []
  const seenNotebookGraph = new Set<string>()
  const sessionRefs: Array<{ vaultName: string; sessionId: string }> = []
  const seenSession = new Set<string>()

  for (const raw of paths) {
    const p = raw.replace(/\\/g, '/')
    if (/(^|\/)Journals\//.test(p) || /(^|\/)Diary\//.test(p)) journals = true
    if (/(^|\/)Summaries\//.test(p) || /(^|\/)Archives\//.test(p)) summaries = true
    if (p.includes('.baishou/settings') || /(^|\/)settings\//.test(p)) settings = true
    if (/(^|\/)Assistants\//.test(p)) assistants = true
    if (/(^|\/)Memory\//.test(p)) memory = true
    if (/(^|\/)Graph\//.test(p)) graph = true
    if (/(^|\/)Notebooks\//.test(p)) notebooks = true
    const nbGraph = p.match(/(?:^|\/)Notebooks\/([^/]+)\/graph\//)
    const nbGraphId = nbGraph?.[1]?.trim()
    if (nbGraphId && !seenNotebookGraph.has(nbGraphId)) {
      seenNotebookGraph.add(nbGraphId)
      notebookGraphIds.push(nbGraphId)
    }

    const sessionMatch = p.match(/(?:^|\/)([^/]+)\/Sessions\/([^/]+\.json)$/i)
    const vaultName = sessionMatch?.[1]
    const rawSessionFile = sessionMatch?.[2]
    const sessionId = rawSessionFile
      ? extractSessionIdFromSessionJsonFileName(rawSessionFile)
      : null
    if (vaultName && sessionId) {
      sessions = true
      const key = `${vaultName}/${sessionId}`
      if (!seenSession.has(key)) {
        seenSession.add(key)
        sessionRefs.push({ vaultName, sessionId })
      }
    }
  }

  return {
    journals,
    sessions,
    summaries,
    settings,
    assistants,
    memory,
    graph,
    notebooks,
    notebookGraphIds,
    sessionRefs
  }
}
