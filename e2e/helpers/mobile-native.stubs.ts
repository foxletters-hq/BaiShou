/**
 * Node E2E 运行环境下的 React Native / Expo 原生壳最小存根：
 * 真实 SQLite（@libsql/client）、真实文件系统（NodeFileSystem）与全部业务模块均运行真实实现，
 * 仅对无法在 Node 加载的 RN/Expo 原生 UI/系统桥接模块提供轻量存根。
 */

const asyncStorageMap = new Map<string, string>()

export const AsyncStorageStub = {
  getItem: async (key: string): Promise<string | null> => asyncStorageMap.get(key) ?? null,
  setItem: async (key: string, value: string): Promise<void> => {
    asyncStorageMap.set(key, value)
  },
  removeItem: async (key: string): Promise<void> => {
    asyncStorageMap.delete(key)
  },
  clear: async (): Promise<void> => {
    asyncStorageMap.clear()
  },
  getAllKeys: async (): Promise<string[]> => [...asyncStorageMap.keys()]
}

export default AsyncStorageStub

export const NATIVE_BUILTIN_ASSISTANT_AVATAR_SOURCES: Record<string, unknown> = {}

export function guessImageMimeType(pathOrName?: string): string {
  const lower = String(pathOrName ?? '').toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  return 'image/jpeg'
}

export const expoConfig = { version: '2.0.0' }
export const nativeApplicationVersion = '2.0.0'
export const applicationId = 'com.baishou.baishou.dev'

export async function isAvailableAsync(): Promise<boolean> {
  return false
}

export async function shareAsync(): Promise<void> {
  // no-op in Node E2E
}

export async function startActivityAsync(): Promise<void> {
  // no-op in Node E2E
}

export async function manipulateAsync(
  uri: string
): Promise<{ uri: string; width: number; height: number }> {
  return { uri, width: 1, height: 1 }
}

export const SaveFormat = {
  JPEG: 'jpeg',
  PNG: 'png',
  WEBP: 'webp'
} as const
