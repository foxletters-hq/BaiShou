import * as Crypto from 'expo-crypto'
import { Platform } from 'react-native'
import type { IFileSystem } from '@baishou/core-mobile'
import { isLocalFsNativeAvailable } from 'expo-baishou-server'
import {
  externalMd5HexSafe,
  isAndroidAppSandboxPath,
  isExternalStoragePath,
  localMd5HexSafe,
  normalizeSyncFilePath
} from './android-external-fs'

export { normalizeSyncFilePath }

const HEX_TABLE: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += HEX_TABLE[bytes[i]!]!
  }
  return out
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function shouldUseAndroidNativeLocalMd5(filePath: string): boolean {
  return (
    Platform.OS === 'android' && isAndroidAppSandboxPath(filePath) && isLocalFsNativeAvailable()
  )
}

const EMPTY_MD5_HEX = 'd41d8cd98f00b204e9800998ecf8427e'

/** 直接对内存中已读取的字节计算 MD5（hex），避免二次读盘 */
export async function md5HexFromBytes(bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength === 0) {
    return EMPTY_MD5_HEX
  }
  // expo-crypto 原生绑定（Android Kotlin / iOS Swift）仅接受 TypedArray，传入 ArrayBuffer 会报 no ArrayBuffer attached
  const view =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice()
  const digest = await Crypto.digest(
    Crypto.CryptoDigestAlgorithm.MD5,
    view as unknown as BufferSource
  )
  return bytesToHex(new Uint8Array(digest))
}

/** 增量同步用 MD5（hex）；Android 优先原生流式哈希，其它平台回退 JS */
export async function md5HexForSyncFile(
  fileSystem: IFileSystem,
  filePath: string
): Promise<string> {
  if (isExternalStoragePath(filePath)) {
    const nativeHash = await externalMd5HexSafe(filePath)
    if (nativeHash) return nativeHash
  } else if (shouldUseAndroidNativeLocalMd5(filePath)) {
    const nativeHash = await localMd5HexSafe(filePath)
    if (nativeHash) return nativeHash
  }

  const b64 = await fileSystem.readFile(filePath, 'base64')
  const bytes = base64ToBytes(b64)
  return md5HexFromBytes(bytes)
}
