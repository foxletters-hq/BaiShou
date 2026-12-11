const MD5_SHIFTS: readonly number[] = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14,
  20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6,
  10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
]

const MD5_K: Int32Array = (() => {
  const table = new Int32Array(64)
  for (let i = 0; i < 64; i += 1) {
    table[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) | 0
  }
  return table
})()

const HEX_CHARS = '0123456789abcdef'

function wordToLeHex(word: number): string {
  let out = ''
  for (let i = 0; i < 4; i += 1) {
    const byte = (word >>> (i * 8)) & 0xff
    out += HEX_CHARS[(byte >>> 4) & 0x0f]! + HEX_CHARS[byte & 0x0f]!
  }
  return out
}

/**
 * 跨平台纯 TypeScript RFC 1321 MD5 计算（兼容 Electron Node 与 React Native Hermes，无原生依赖），
 * 输出 32 位小写十六进制字符串，用于与增量同步 `clientContentHash`（明文 MD5）精确对齐。
 */
export function md5HexCrossPlatform(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  const origLen = bytes.length
  const withOne = origLen + 1
  const rem = withOne % 64
  const padZeroes = rem <= 56 ? 56 - rem : 120 - rem
  const totalLen = withOne + padZeroes + 8

  const buf = new Uint8Array(totalLen)
  buf.set(bytes, 0)
  buf[origLen] = 0x80

  const bitLenLow = (origLen << 3) >>> 0
  const bitLenHigh = Math.floor(origLen / 0x20000000) >>> 0
  const view = new DataView(buf.buffer)
  view.setUint32(totalLen - 8, bitLenLow, true)
  view.setUint32(totalLen - 4, bitLenHigh, true)

  let a0 = 0x67452301 | 0
  let b0 = 0xefcdab89 | 0
  let c0 = 0x98badcfe | 0
  let d0 = 0x10325476 | 0

  const m = new Int32Array(16)

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let j = 0; j < 16; j += 1) {
      m[j] = view.getInt32(offset + j * 4, true)
    }

    let a = a0
    let b = b0
    let c = c0
    let d = d0

    for (let i = 0; i < 64; i += 1) {
      let f = 0
      let g = 0
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }

      const temp = d
      d = c
      c = b
      const sum = (((a + f) | 0) + ((MD5_K[i]! + m[g]!) | 0)) | 0
      const s = MD5_SHIFTS[i]!
      const rotated = (sum << s) | (sum >>> (32 - s))
      b = (b + rotated) | 0
      a = temp
    }

    a0 = (a0 + a) | 0
    b0 = (b0 + b) | 0
    c0 = (c0 + c) | 0
    d0 = (d0 + d) | 0
  }

  return wordToLeHex(a0) + wordToLeHex(b0) + wordToLeHex(c0) + wordToLeHex(d0)
}
