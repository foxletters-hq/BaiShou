import type * as fc from 'fast-check'

/** 默认固定种子：保证日常单测与 CI 100% 可复现；需要随机探索时通过 `FC_RANDOM=1` 开启 */
export const DEFAULT_PBT_SEED = 20261121
export const DEFAULT_PBT_NUM_RUNS = 80

function parseOptionalInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function getPbtParams<T>(overrides: fc.Parameters<T> = {}): fc.Parameters<T> {
  const envSeed = parseOptionalInt(process.env.FC_SEED)
  const envNumRuns = parseOptionalInt(process.env.FC_NUM_RUNS)
  const useRandomSeed = process.env.FC_RANDOM === '1' && envSeed === undefined

  const params: fc.Parameters<T> = {
    numRuns: envNumRuns ?? overrides.numRuns ?? DEFAULT_PBT_NUM_RUNS,
    ...overrides
  }

  if (envNumRuns !== undefined) {
    params.numRuns = envNumRuns
  }

  if (envSeed !== undefined) {
    params.seed = envSeed
  } else if (!useRandomSeed && params.seed === undefined) {
    params.seed = DEFAULT_PBT_SEED
  }

  return params
}
