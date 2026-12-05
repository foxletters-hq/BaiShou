export interface BenchmarkMetric {
  id: string
  group: string
  label: string
  iterations: number
  warmup: number
  minMs: number
  meanMs: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  maxMs: number
  opsPerSec: number
  budgetMaxP95Ms: number
  note?: string
}

export interface BenchmarkReport {
  schemaVersion: 1
  generatedAt: string
  runtime: {
    node: string
    platform: string
    arch: string
  }
  metrics: BenchmarkMetric[]
}

function roundMs(value: number): number {
  return Math.round(value * 1000) / 1000
}

export function computePercentile(sortedSamples: readonly number[], percentile: number): number {
  if (sortedSamples.length === 0) return 0
  if (sortedSamples.length === 1) return sortedSamples[0]!
  const rank = (percentile / 100) * (sortedSamples.length - 1)
  const lower = Math.floor(rank)
  const upper = Math.ceil(rank)
  if (lower === upper) return sortedSamples[lower]!
  const weight = rank - lower
  return sortedSamples[lower]! + (sortedSamples[upper]! - sortedSamples[lower]!) * weight
}

export function summarizeSamples(params: {
  id: string
  group: string
  label: string
  samplesMs: readonly number[]
  warmup: number
  budgetMaxP95Ms: number
  note?: string
}): BenchmarkMetric {
  const sorted = [...params.samplesMs].sort((a, b) => a - b)
  const sum = sorted.reduce((acc, n) => acc + n, 0)
  const meanMs = sorted.length > 0 ? sum / sorted.length : 0
  const opsPerSec = meanMs > 0 ? Math.round((1000 / meanMs) * 100) / 100 : 0

  return {
    id: params.id,
    group: params.group,
    label: params.label,
    iterations: sorted.length,
    warmup: params.warmup,
    minMs: roundMs(sorted[0] ?? 0),
    meanMs: roundMs(meanMs),
    p50Ms: roundMs(computePercentile(sorted, 50)),
    p95Ms: roundMs(computePercentile(sorted, 95)),
    p99Ms: roundMs(computePercentile(sorted, 99)),
    maxMs: roundMs(sorted[sorted.length - 1] ?? 0),
    opsPerSec,
    budgetMaxP95Ms: params.budgetMaxP95Ms,
    ...(params.note ? { note: params.note } : {})
  }
}

export function measureSync(params: {
  id: string
  group: string
  label: string
  warmup: number
  iterations: number
  budgetMaxP95Ms: number
  note?: string
  fn: (iter: number) => void
}): BenchmarkMetric {
  for (let i = 0; i < params.warmup; i += 1) {
    params.fn(-1 - i)
  }
  const samplesMs: number[] = new Array(params.iterations)
  for (let i = 0; i < params.iterations; i += 1) {
    const start = performance.now()
    params.fn(i)
    samplesMs[i] = performance.now() - start
  }
  return summarizeSamples({
    id: params.id,
    group: params.group,
    label: params.label,
    samplesMs,
    warmup: params.warmup,
    budgetMaxP95Ms: params.budgetMaxP95Ms,
    note: params.note
  })
}

export async function measureAsync(params: {
  id: string
  group: string
  label: string
  warmup: number
  iterations: number
  budgetMaxP95Ms: number
  note?: string
  beforeEach?: (iter: number) => Promise<void> | void
  fn: (iter: number) => Promise<void>
  afterEach?: (iter: number) => Promise<void> | void
}): Promise<BenchmarkMetric> {
  for (let i = 0; i < params.warmup; i += 1) {
    await params.beforeEach?.(-1 - i)
    await params.fn(-1 - i)
    await params.afterEach?.(-1 - i)
  }
  const samplesMs: number[] = new Array(params.iterations)
  for (let i = 0; i < params.iterations; i += 1) {
    await params.beforeEach?.(i)
    const start = performance.now()
    await params.fn(i)
    samplesMs[i] = performance.now() - start
    await params.afterEach?.(i)
  }
  return summarizeSamples({
    id: params.id,
    group: params.group,
    label: params.label,
    samplesMs,
    warmup: params.warmup,
    budgetMaxP95Ms: params.budgetMaxP95Ms,
    note: params.note
  })
}
