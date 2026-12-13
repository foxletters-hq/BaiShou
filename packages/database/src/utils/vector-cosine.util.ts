/**
 * 向量余弦相似度计算、Top-K 选择与 SQLite 物理快照版本戳工具。
 * 供 HybridSearchVectorQuery 与 GraphEmbedOps 共用。
 */

export {
  VECTOR_CACHE_VERSIONS_TABLE,
  buildVectorCacheVersionDdlStatements,
  ensureVectorCacheVersionTriggers,
  getVectorCacheTriggerNames,
  readSqliteSnapshotStamp,
  type VectorCacheSnapshotStampOptions,
  type VectorCacheTrackedTable
} from './vector-cache-version.util'

/** 将源向量归一化为单位 L2 向量写入目标缓冲区；若零向量或含非有限数返回 false */
export function normalizeToUnitFloat32(
  src: ArrayLike<number>,
  dst: Float32Array,
  dstOffset: number,
  dimension: number
): boolean {
  let normSq = 0
  let i = 0
  const unrollEnd = dimension - 3
  for (; i < unrollEnd; i += 4) {
    const v0 = src[i]!
    const v1 = src[i + 1]!
    const v2 = src[i + 2]!
    const v3 = src[i + 3]!
    normSq += v0 * v0 + v1 * v1 + v2 * v2 + v3 * v3
  }
  for (; i < dimension; i += 1) {
    const v = src[i]!
    normSq += v * v
  }
  if (!(normSq > 0) || !Number.isFinite(normSq)) return false
  const invNorm = 1 / Math.sqrt(normSq)
  i = 0
  for (; i < unrollEnd; i += 4) {
    dst[dstOffset + i] = src[i]! * invNorm
    dst[dstOffset + i + 1] = src[i + 1]! * invNorm
    dst[dstOffset + i + 2] = src[i + 2]! * invNorm
    dst[dstOffset + i + 3] = src[i + 3]! * invNorm
  }
  for (; i < dimension; i += 1) {
    dst[dstOffset + i] = src[i]! * invNorm
  }
  return true
}

/** 4 路展开点积：用于两个已归一化单位向量的余弦相似度计算 */
export function dotProduct4x(
  queryUnit: Float32Array,
  matrix: Float32Array,
  matrixOffset: number,
  dimension: number
): number {
  let dot0 = 0
  let dot1 = 0
  let dot2 = 0
  let dot3 = 0
  let i = 0
  const unrollEnd = dimension - 3
  for (; i < unrollEnd; i += 4) {
    dot0 += queryUnit[i]! * matrix[matrixOffset + i]!
    dot1 += queryUnit[i + 1]! * matrix[matrixOffset + i + 1]!
    dot2 += queryUnit[i + 2]! * matrix[matrixOffset + i + 2]!
    dot3 += queryUnit[i + 3]! * matrix[matrixOffset + i + 3]!
  }
  let dot = dot0 + dot1 + dot2 + dot3
  for (; i < dimension; i += 1) {
    dot += queryUnit[i]! * matrix[matrixOffset + i]!
  }
  return dot
}

/** 4 路展开余弦相似度：queryUnit 已归一化，目标向量实时求模（省去每行重复算 query 模长） */
export function cosineScoreAgainstUnitQuery4x(
  queryUnit: Float32Array,
  target: Float32Array,
  dimension: number
): number {
  let dot0 = 0
  let dot1 = 0
  let dot2 = 0
  let dot3 = 0
  let nb0 = 0
  let nb1 = 0
  let nb2 = 0
  let nb3 = 0
  let i = 0
  const unrollEnd = dimension - 3
  for (; i < unrollEnd; i += 4) {
    const e0 = target[i]!
    const e1 = target[i + 1]!
    const e2 = target[i + 2]!
    const e3 = target[i + 3]!
    dot0 += queryUnit[i]! * e0
    dot1 += queryUnit[i + 1]! * e1
    dot2 += queryUnit[i + 2]! * e2
    dot3 += queryUnit[i + 3]! * e3
    nb0 += e0 * e0
    nb1 += e1 * e1
    nb2 += e2 * e2
    nb3 += e3 * e3
  }
  let dot = dot0 + dot1 + dot2 + dot3
  let normB = nb0 + nb1 + nb2 + nb3
  for (; i < dimension; i += 1) {
    const ev = target[i]!
    dot += queryUnit[i]! * ev
    normB += ev * ev
  }
  return normB > 0 && Number.isFinite(normB) ? dot / Math.sqrt(normB) : 0
}

/** 维护按 dist 升序排列的固定长度 Top-K 数组，避免构造并排序全部 N 个候选对象 */
export function insertTopKByDistance<T extends { dist: number }>(
  topK: T[],
  candidate: T,
  limit: number
): void {
  let pos = topK.length
  if (pos >= limit && candidate.dist >= topK[limit - 1]!.dist) {
    return
  }
  if (pos < limit) {
    topK.push(candidate)
  } else {
    pos = limit - 1
    topK[pos] = candidate
  }
  while (pos > 0 && topK[pos - 1]!.dist > candidate.dist) {
    topK[pos] = topK[pos - 1]!
    pos -= 1
  }
  topK[pos] = candidate
}

/** 向量矩阵行标志：0 = 损坏/不可解码（跳过），1 = 已归一化单位向量，2 = 可解码但全零向量（score=0） */
export const VECTOR_FLAG_CORRUPT = 0
export const VECTOR_FLAG_UNIT = 1
export const VECTOR_FLAG_ZERO = 2
