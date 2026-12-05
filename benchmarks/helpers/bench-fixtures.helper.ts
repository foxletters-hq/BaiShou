import type { Client } from '@libsql/client'
import type { UpsertShadowIndexPayload } from '@baishou/database'
import { embeddingVectorToBytes } from '@baishou/shared'

/** 生成确定性伪随机单位向量，便于稳定复现余弦相似度分布 */
export function makeDeterministicVector(seed: number, dimension: number): number[] {
  const vec = new Array<number>(dimension)
  let state = (seed * 2654435761 + 1013904223) >>> 0
  let normSq = 0
  for (let i = 0; i < dimension; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    const val = (state / 0xffffffff) * 2 - 1
    vec[i] = val
    normSq += val * val
  }
  const invNorm = normSq > 0 ? 1 / Math.sqrt(normSq) : 1
  for (let i = 0; i < dimension; i += 1) {
    vec[i] = vec[i]! * invNorm
  }
  return vec
}

/** 批量灌入 memory_embeddings 测试向量（默认 1500 条 × 1536 维） */
export async function seedMemoryEmbeddings(params: {
  client: Client
  vaultId: string
  count: number
  dimension: number
}): Promise<{ queryVector: number[]; targetIds: string[] }> {
  const { client, vaultId, count, dimension } = params
  const queryVector = makeDeterministicVector(99991, dimension)
  const targetIds: string[] = []
  const nowSec = Math.floor(Date.parse('2026-06-15T08:00:00.000Z') / 1000)

  const BATCH = 50
  for (let offset = 0; offset < count; offset += BATCH) {
    const end = Math.min(count, offset + BATCH)
    const placeholders: string[] = []
    const args: Array<string | number | Uint8Array> = []

    for (let idx = offset; idx < end; idx += 1) {
      const isHotMatch = idx % 100 === 7
      const sourceType = idx % 3 === 0 ? 'memory' : 'diary'
      const embeddingId = `bench-emb-${String(idx).padStart(4, '0')}`
      const sourceId = `${vaultId}#${idx + 1}`
      const groupId = sourceType === 'memory' ? `sess-${idx % 20}` : `diary-${idx}`

      // 构造 15 条高相似度 + 含关键词的真实目标块，其余为普通背景块
      const rawVec = isHotMatch
        ? queryVector.map((v, d) => v * 0.92 + (((idx + d) % 7) - 3) * 0.01)
        : makeDeterministicVector(idx + 1, dimension)
      if (isHotMatch) {
        targetIds.push(embeddingId)
      }
      const chunkText = isHotMatch
        ? `[2026-06-${String((idx % 28) + 1).padStart(2, '0')} 日记:] Alice 和 Bob 在河畔公园讨论周末徒步路线规划与阅读清单 #${idx}，确认携带地图和便携水壶。`
        : `[2026-05-${String((idx % 28) + 1).padStart(2, '0')} 记录:] 例行整理读书笔记、日常复盘与项目里程碑追踪，编号 ${idx}，记录常规待办事项。`

      placeholders.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      args.push(
        embeddingId,
        sourceType,
        sourceId,
        groupId,
        vaultId,
        0,
        chunkText,
        '{}',
        embeddingVectorToBytes(rawVec),
        dimension,
        'demo-embed-v1',
        nowSec - idx * 60,
        nowSec - idx * 3600
      )
    }

    await client.execute({
      sql: `INSERT INTO memory_embeddings
        (embedding_id, source_type, source_id, group_id, vault_id, chunk_index, chunk_text,
         metadata_json, embedding, dimension, model_id, created_at, source_created_at)
        VALUES ${placeholders.join(', ')}`,
      args
    })
  }

  return { queryVector, targetIds }
}

/** 构造 1000 篇脱敏日记影子索引写入载荷 */
export function buildDiaryShadowPayloads(count: number): UpsertShadowIndexPayload[] {
  const weathers = ['sunny', 'cloudy', 'rainy', 'windy']
  const moods = ['happy', 'calm', 'focused', 'tired']
  const filler =
    'Alice recorded notes about reading, morning jog at GreenPark, cooking dinner, and organizing study tasks. '.repeat(
      12
    )

  return Array.from({ length: count }, (_, idx) => {
    const year = 2024 + Math.floor(idx / 365)
    const dayOfYear = idx % 365
    const dateObj = new Date(Date.UTC(year, 0, 1 + dayOfYear, 9, 0, 0))
    const iso = dateObj.toISOString()
    const dayStr = iso.slice(0, 10)
    const special =
      idx % 125 === 11
        ? ' 河畔露营计划与星光观测记录，和 Bob 一起整理了徒步装备清单。'
        : ' 普通日常记录与读书随笔。'

    return {
      date: iso,
      createdAt: iso,
      updatedAt: iso,
      contentHash: `diary-hash-${idx}`,
      weather: weathers[idx % weathers.length]!,
      mood: moods[idx % moods.length]!,
      location: idx % 3 === 0 ? 'GreenPark' : 'NorthLibrary',
      isFavorite: idx % 10 === 0,
      hasMedia: idx % 6 === 0,
      rawContent: `# ${dayStr} 日志\n\n第 ${idx} 篇：${special}\n\n${filler}`,
      tags: idx % 5 === 0 ? 'reading,hiking,notes' : 'daily,reflection',
      tagColors: idx % 8 === 0 ? JSON.stringify({ reading: 1, hiking: 2 }) : null,
      filePath: `Journals/${dayStr.slice(0, 4)}/${dayStr.slice(5, 7)}/${dayStr}.md`
    }
  })
}

/** 构造带 frontmatter、多行 tags、内联 #标签 与多张图片附件的虚构日记 Markdown */
export function buildDemoJournalMarkdownDocs(count: number): Array<{ date: string; raw: string }> {
  return Array.from({ length: count }, (_, idx) => {
    const dayStr = `2026-${String((idx % 12) + 1).padStart(2, '0')}-${String((idx % 28) + 1).padStart(2, '0')}`
    const bodyParagraph =
      `Today Alice visited Riverside and discussed #reading #hiking milestone ${idx}. ` +
      `We reviewed notes, sketched diagrams, and summarized the weekly plan.\n\n`
    const raw = [
      '---',
      `id: ${10000 + idx}`,
      `date: ${dayStr}`,
      `created_at: "${dayStr}T08:30:00.000Z"`,
      `updated_at: "${dayStr}T21:15:00.000Z"`,
      'weather: sunny',
      'mood: happy',
      'location: GreenPark',
      'is_favorite: true',
      'tag_colors: \'{"reading":1,"hiking":3}\'',
      'tags:',
      '  - "daily"',
      '  - "reflection"',
      '  - "notes"',
      '---',
      '',
      `# ${dayStr} Daily Notes`,
      '',
      bodyParagraph.repeat(6),
      `![scenery-${idx}](attachment/images/2026/photo-${idx}-a.jpg =480x)`,
      `![sketch-${idx}](<attachment/images/2026/diagram ${idx}.png>)`,
      `![receipt-${idx}](./attachment/docs/scan-${idx}.webp)`,
      '',
      '### 21:10',
      'Wrapped up evening journal and queued tomorrow agenda #planning.'
    ].join('\n')
    return { date: dayStr, raw }
  })
}

/** 批量灌入 600 节点 + 2400 边的图谱基准测试数据 */
export async function seedGraphDataset(params: {
  client: Client
  vaultId: string
  nodeCount: number
  edgeCount: number
  vectorDim: number
}): Promise<{
  centerNodeId: string
  aliceId: string
  bobId: string
  queryVector: number[]
}> {
  const { client, vaultId, nodeCount, edgeCount, vectorDim } = params
  const baseMs = Date.parse('2026-01-01T00:00:00.000Z')
  const nodeTypes = ['person', 'place', 'project', 'topic', 'event']
  const edgeTypes = ['knows', 'worked_on', 'visited', 'related_to', 'discussed']
  const queryVector = makeDeterministicVector(77777, vectorDim)

  const NODE_BATCH = 60
  for (let offset = 0; offset < nodeCount; offset += NODE_BATCH) {
    const end = Math.min(nodeCount, offset + NODE_BATCH)
    const placeholders: string[] = []
    const args: Array<string | number | Uint8Array | null> = []

    for (let i = offset; i < end; i += 1) {
      const id = `gnode-${String(i).padStart(4, '0')}`
      const name =
        i === 0
          ? 'Alice'
          : i === 1
            ? 'Bob'
            : i === 2
              ? 'Carol'
              : `Entity-${nodeTypes[i % nodeTypes.length]}-${i}`
      const nameNorm = name.toLowerCase()
      const shardMonth = `2026-${String((i % 12) + 1).padStart(2, '0')}`
      const vec =
        i < 10
          ? queryVector.map((v, d) => v * 0.9 + (((i + d) % 5) - 2) * 0.02)
          : makeDeterministicVector(i + 500, vectorDim)

      placeholders.push('(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      args.push(
        id,
        vaultId,
        nodeTypes[i % nodeTypes.length]!,
        name,
        nameNorm,
        '',
        JSON.stringify(i === 0 ? ['Ally'] : i === 1 ? ['Bobby'] : [`Alias${i}`]),
        `Summary description for ${name} covering shared memories and milestones.`,
        '{}',
        embeddingVectorToBytes(vec),
        vectorDim,
        'demo-graph-embed',
        100 - (i % 80),
        baseMs + i * 3600_000,
        baseMs + (i + 30) * 3600_000,
        'ai',
        shardMonth,
        'approved',
        baseMs + i * 1000,
        baseMs + i * 2000,
        null
      )
    }

    await client.execute({
      sql: `INSERT INTO graph_nodes
        (id, vault_id, node_type, name, name_normalized, discriminator, aliases, summary,
         props_json, embedding, dimension, model_id, mention_count, first_seen_at, last_seen_at,
         origin, shard_month, review_status, created_at, updated_at, deleted_at)
        VALUES ${placeholders.join(', ')}`,
      args
    })
  }

  // 写入别名表
  const aliasStmts: Array<{ sql: string; args: string[] }> = []
  for (let i = 0; i < Math.min(nodeCount, 200); i += 1) {
    const nodeId = `gnode-${String(i).padStart(4, '0')}`
    const aliasNorm = i === 0 ? 'ally' : i === 1 ? 'bobby' : `alias${i}`
    aliasStmts.push({
      sql: `INSERT INTO graph_node_aliases (id, vault_id, node_id, alias_normalized) VALUES (?, ?, ?, ?)`,
      args: [`galias-${i}`, vaultId, nodeId, aliasNorm]
    })
  }
  await client.batch(aliasStmts, 'write')

  // 写入 2400 条边，确保 Alice -> Carol -> Bob 有清晰 2 跳路径，中心节点有 18 条活跃边
  const EDGE_BATCH = 80
  for (let offset = 0; offset < edgeCount; offset += EDGE_BATCH) {
    const end = Math.min(edgeCount, offset + EDGE_BATCH)
    const placeholders: string[] = []
    const args: Array<string | number | null> = []

    for (let e = offset; e < end; e += 1) {
      let fromIdx: number
      let toIdx: number
      let isCurrent = 1
      if (e === 0) {
        fromIdx = 0
        toIdx = 2
      } else if (e === 1) {
        fromIdx = 2
        toIdx = 1
      } else if (e < 18) {
        fromIdx = 0
        toIdx = 3 + e
      } else if (e < 26) {
        fromIdx = 0
        toIdx = 3 + e
        isCurrent = 0
      } else {
        fromIdx = (e * 17) % nodeCount
        toIdx = (fromIdx + 1 + ((e * 13) % 23)) % nodeCount
        if (fromIdx === 0 || toIdx === 0) {
          fromIdx = (fromIdx + 31) % nodeCount
          toIdx = (toIdx + 47) % nodeCount
        }
        isCurrent = e % 9 === 0 ? 0 : 1
      }

      const shardMonth = `2026-${String((e % 12) + 1).padStart(2, '0')}`
      const validFrom = baseMs + e * 86_400_000

      placeholders.push('(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      args.push(
        `gedge-${String(e).padStart(5, '0')}`,
        vaultId,
        `gnode-${String(fromIdx).padStart(4, '0')}`,
        `gnode-${String(toIdx).padStart(4, '0')}`,
        edgeTypes[e % edgeTypes.length]!,
        '{}',
        validFrom,
        isCurrent === 1 ? null : validFrom + 86_400_000,
        isCurrent,
        'diary',
        `Journals/2026/01/2026-01-${String((e % 28) + 1).padStart(2, '0')}.md`,
        `Excerpt for relation #${e} connecting entities in benchmark dataset.`,
        `hash-${e}`,
        90,
        'ai',
        'approved',
        shardMonth,
        validFrom,
        validFrom,
        null
      )
    }

    await client.execute({
      sql: `INSERT INTO graph_edges
        (id, vault_id, from_id, to_id, edge_type, props_json, valid_from, valid_to, is_current,
         source_kind, source_ref, source_excerpt, source_content_hash, confidence, origin,
         review_status, shard_month, created_at, updated_at, deleted_at)
        VALUES ${placeholders.join(', ')}`,
      args
    })
  }

  return {
    centerNodeId: 'gnode-0000',
    aliceId: 'gnode-0000',
    bobId: 'gnode-0001',
    queryVector
  }
}
