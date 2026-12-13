import { isValidGraphMonth } from '@baishou/shared'

export type GraphAbsentSweepMode = 'shard-present' | 'when-pending' | 'off'

export type GraphShardCollection = 'nodes' | 'edges'

export type GraphLiveRef = {
  id: string
  shardMonth: string
}

export type ParsedGraphShardPath = {
  collection: GraphShardCollection
  shardMonth: string
}

const MONTH_JSONL_RE = /(\d{4}-\d{2})\.jsonl$/i

/** Parse Graph/ jsonl paths from incremental sync deletes. */
export function parseGraphDeletedShardPath(relativePath: string): ParsedGraphShardPath | null {
  const p = relativePath.replace(/\\/g, '/')
  if (/(?:^|\/)Notebooks\//i.test(p)) return null

  const month = p.match(MONTH_JSONL_RE)?.[1]
  if (!month || !isValidGraphMonth(month)) return null

  const diary = p.match(/(?:^|\/)Graph\/(nodes|edges)\//i)
  if (diary?.[1]) {
    return {
      collection: diary[1].toLowerCase() as GraphShardCollection,
      shardMonth: month
    }
  }

  return null
}

export function collectPresentMonths(opts: {
  shardMonths: readonly string[]
  deletedPaths?: readonly string[]
  collection: GraphShardCollection
}): Set<string> {
  const out = new Set<string>()
  for (const month of opts.shardMonths) {
    const trimmed = month.trim()
    if (isValidGraphMonth(trimmed)) out.add(trimmed)
  }
  for (const raw of opts.deletedPaths ?? []) {
    const parsed = parseGraphDeletedShardPath(raw)
    if (!parsed || parsed.collection !== opts.collection) continue
    out.add(parsed.shardMonth)
  }
  return out
}

/** Absence-delete only when the row's shard file is present locally (or deleted by sync). */
export function shouldAbsentDelete(opts: {
  id: string
  shardMonth: string
  liveIds: ReadonlySet<string>
  presentMonths: ReadonlySet<string>
}): boolean {
  if (opts.liveIds.has(opts.id)) return false
  const key = opts.shardMonth.trim()
  if (!isValidGraphMonth(key)) return false
  return opts.presentMonths.has(key)
}

export function collectAbsentDeleteIds(
  refs: readonly GraphLiveRef[],
  liveIds: ReadonlySet<string>,
  presentMonths: ReadonlySet<string>
): string[] {
  const out: string[] = []
  for (const ref of refs) {
    if (shouldAbsentDelete({ id: ref.id, shardMonth: ref.shardMonth, liveIds, presentMonths })) {
      out.push(ref.id)
    }
  }
  return out
}
