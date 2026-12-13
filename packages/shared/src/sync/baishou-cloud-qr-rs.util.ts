/**
 * ISO/IEC 18004 二维码 Reed-Solomon GF(256) 纠错码字与版本选择辅助函数。
 */

export type EcSpec = readonly [number, number, number, number, number]

export const EC_BLOCKS_M: readonly EcSpec[] = [
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44]
]

export const EC_BLOCKS_L: readonly EcSpec[] = [
  [7, 1, 19, 0, 0],
  [10, 1, 34, 0, 0],
  [15, 1, 55, 0, 0],
  [20, 1, 80, 0, 0],
  [26, 1, 108, 0, 0],
  [18, 2, 68, 0, 0],
  [20, 2, 78, 0, 0],
  [24, 2, 97, 0, 0],
  [30, 2, 116, 0, 0],
  [18, 2, 68, 2, 69]
]

export const ALIGNMENT_CENTERS: readonly (readonly number[])[] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50]
]

const gfExp = new Uint8Array(512)
const gfLog = new Uint8Array(256)
;(function initGaloisField() {
  let x = 1
  for (let i = 0; i < 255; i++) {
    gfExp[i] = x
    gfExp[i + 255] = x
    gfLog[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
})()

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return gfExp[gfLog[a]! + gfLog[b]!]!
}

function rsDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree)
  result[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j] ?? 0, root)
      if (j + 1 < degree) result[j] = (result[j] ?? 0) ^ (result[j + 1] ?? 0)
    }
    root = gfMul(root, 0x02)
  }
  return result
}

function rsRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const rem = new Uint8Array(divisor.length)
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ (rem[0] ?? 0)
    rem.copyWithin(0, 1)
    rem[divisor.length - 1] = 0
    for (let j = 0; j < divisor.length; j++) {
      rem[j] = (rem[j] ?? 0) ^ gfMul(divisor[j]!, factor)
    }
  }
  return rem
}

function pushBits(bits: number[], val: number, len: number): void {
  for (let i = len - 1; i >= 0; i--) {
    bits.push((val >>> i) & 1)
  }
}

export function selectQrVersion(byteLen: number): {
  version: number
  ecLevel: 'M' | 'L'
  spec: EcSpec
} {
  const levels: Array<{ ecLevel: 'M' | 'L'; table: readonly EcSpec[] }> = [
    { ecLevel: 'M', table: EC_BLOCKS_M },
    { ecLevel: 'L', table: EC_BLOCKS_L }
  ]
  for (const candidate of levels) {
    for (let v = 1; v <= 10; v++) {
      const spec = candidate.table[v - 1]!
      const totalDataCw = spec[1] * spec[2] + spec[3] * spec[4]
      const countBits = v <= 9 ? 8 : 16
      const neededBits = 4 + countBits + byteLen * 8
      if (neededBits <= totalDataCw * 8) {
        return { version: v, ecLevel: candidate.ecLevel, spec }
      }
    }
  }
  throw new Error('二维码内容超出容量上限（最大支持 271 UTF-8 字节）')
}

export function buildQrCodewords(payload: Uint8Array, version: number, spec: EcSpec): Uint8Array {
  const [ecCwPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw] = spec
  const totalDataCw = g1Blocks * g1DataCw + g2Blocks * g2DataCw
  const capacityBits = totalDataCw * 8
  const bits: number[] = []

  pushBits(bits, 4, 4)
  pushBits(bits, payload.length, version <= 9 ? 8 : 16)
  for (let i = 0; i < payload.length; i++) {
    pushBits(bits, payload[i]!, 8)
  }
  pushBits(bits, 0, Math.min(4, capacityBits - bits.length))
  while (bits.length % 8 !== 0) bits.push(0)

  const dataBytes = new Uint8Array(totalDataCw)
  for (let bi = 0; bi < bits.length / 8; bi++) {
    let bVal = 0
    for (let bj = 0; bj < 8; bj++) bVal = (bVal << 1) | bits[bi * 8 + bj]!
    dataBytes[bi] = bVal
  }
  for (let pi = bits.length / 8, padIdx = 0; pi < totalDataCw; pi++, padIdx++) {
    dataBytes[pi] = padIdx % 2 === 0 ? 0xec : 0x11
  }

  const divisor = rsDivisor(ecCwPerBlock)
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0
  const totalBlocks = g1Blocks + g2Blocks
  for (let blk = 0; blk < totalBlocks; blk++) {
    const len = blk < g1Blocks ? g1DataCw : g2DataCw
    const block = dataBytes.subarray(offset, offset + len)
    offset += len
    dataBlocks.push(block)
    ecBlocks.push(rsRemainder(block, divisor))
  }

  const maxDataLen = Math.max(g1DataCw, g2DataCw)
  const out = new Uint8Array(totalDataCw + totalBlocks * ecCwPerBlock)
  let outIdx = 0
  for (let col = 0; col < maxDataLen; col++) {
    for (let db = 0; db < totalBlocks; db++) {
      if (col < dataBlocks[db]!.length) out[outIdx++] = dataBlocks[db]![col]!
    }
  }
  for (let ecol = 0; ecol < ecCwPerBlock; ecol++) {
    for (let eb = 0; eb < totalBlocks; eb++) {
      out[outIdx++] = ecBlocks[eb]![ecol]!
    }
  }
  return out
}
