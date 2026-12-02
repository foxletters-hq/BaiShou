import { bytesToFloat32Array } from '@baishou/shared'
import { resolveSqlExecutorRawClient } from '../sql-executor.factory'
import type { AppDatabase } from '../types'

export interface CachedGraphNodeMatrix {
  vaultId: string
  dimension: number
  stamp: string
  count: number
  unitVectors: Float32Array
  validFlags: Uint8Array
  ids: string[]
  nodeTypes: string[]
  modelIds: string[]
  reviewStatuses: string[]
}

export interface SharedGraphEmbedClientState {
  vecCosineSupported: boolean | null
  snapshotStampSupported: boolean | null
  nodeVectorCache: CachedGraphNodeMatrix | null
  verifiedSchemaVersionRef: { value: number | null }
}

const sharedGraphEmbedStateByClient = new WeakMap<object, SharedGraphEmbedClientState>()

export function decodeGraphEmbedding(raw: unknown, dimension: number): Float32Array | null {
  if (!raw || dimension <= 0) return null
  if (raw instanceof Uint8Array) {
    return raw.byteLength >= dimension * 4 ? bytesToFloat32Array(raw, dimension) : null
  }
  if (raw instanceof ArrayBuffer) {
    return raw.byteLength >= dimension * 4
      ? bytesToFloat32Array(new Uint8Array(raw), dimension)
      : null
  }
  if (ArrayBuffer.isView(raw)) {
    const view = raw as ArrayBufferView
    return view.byteLength >= dimension * 4
      ? bytesToFloat32Array(
          new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
          dimension
        )
      : null
  }
  return null
}

export function getSharedGraphEmbedClientState(db: AppDatabase): SharedGraphEmbedClientState {
  const key = resolveSqlExecutorRawClient(db)
  if (!key) {
    return {
      vecCosineSupported: null,
      snapshotStampSupported: null,
      nodeVectorCache: null,
      verifiedSchemaVersionRef: { value: null }
    }
  }
  let state = sharedGraphEmbedStateByClient.get(key)
  if (!state) {
    state = {
      vecCosineSupported: null,
      snapshotStampSupported: null,
      nodeVectorCache: null,
      verifiedSchemaVersionRef: { value: null }
    }
    sharedGraphEmbedStateByClient.set(key, state)
  }
  return state
}
