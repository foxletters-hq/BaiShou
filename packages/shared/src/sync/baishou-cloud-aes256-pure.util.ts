/**
 * 纯 TypeScript NIST FIPS 197 AES-256 分组加密与 NIST SP 800-38D GHASH 原语。
 * 供无 WebCrypto `crypto.subtle` 的环境（如 React Native Hermes）作为零依赖回退实现。
 *
 * 性能优化：
 * 1. AES-256 正向密码块采用 32 位预计算 Rijndael T-Table（TE0..TE3，共 4 KB），单块 14 轮全在 32 位整数寄存器中完成，零堆内存分配。
 * 2. GHASH 采用 Shoup 4-bit 窗口预计算表（16 × 128-bit）与 4-bit 归约表，每 16B 密文块仅 32 次 32 位查表异或，零块内分配。
 */

const SBOX = new Uint8Array(256)
const TE0 = new Uint32Array(256)
const TE1 = new Uint32Array(256)
const TE2 = new Uint32Array(256)
const TE3 = new Uint32Array(256)
const RCON = new Uint8Array([0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36])
const REDUCE_4BIT = new Uint32Array(16)

function xtime(a: number): number {
  return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff
}

;(function initTables() {
  const p = new Uint8Array(256)
  const q = new Uint8Array(256)
  let x = 1
  let y = 1
  for (let i = 0; i < 256; i++) {
    p[i] = x
    q[x] = i
    x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0)
    x &= 0xff
  }
  SBOX[0] = 0x63
  for (let i = 1; i < 256; i++) {
    y = p[255 - q[i]!]!
    let s = y
    for (let r = 0; r < 4; r++) {
      y = ((y << 1) | (y >>> 7)) & 0xff
      s ^= y
    }
    SBOX[i] = s ^ 0x63
  }

  for (let i = 0; i < 256; i++) {
    const s = SBOX[i]!
    const s2 = xtime(s)
    const s3 = s2 ^ s
    TE0[i] = ((s2 << 24) | (s << 16) | (s << 8) | s3) >>> 0
    TE1[i] = ((s3 << 24) | (s2 << 16) | (s << 8) | s) >>> 0
    TE2[i] = ((s << 24) | (s3 << 16) | (s2 << 8) | s) >>> 0
    TE3[i] = ((s << 24) | (s << 16) | (s3 << 8) | s2) >>> 0
  }

  for (let rem = 0; rem < 16; rem++) {
    let r0 = 0
    let r3 = rem
    for (let bit = 0; bit < 4; bit++) {
      const lsb = r3 & 1
      r3 >>>= 1
      r0 = (r0 >>> 1) ^ (lsb ? 0xe1000000 : 0)
    }
    REDUCE_4BIT[rem] = r0 >>> 0
  }
})()

const SHARED_RK_WORDS = new Uint32Array(60)
const SHARED_OUT_WORDS = new Uint32Array(4)

/** 展开 32 字节（256-bit）AES 密钥为 240 字节（15 轮 * 16 字节）轮密钥 */
export function expandAes256Key(key: Uint8Array): Uint8Array {
  if (key.length !== 32) {
    throw new Error(`AES-256 key must be 32 bytes, received ${key.length}`)
  }
  const expanded = new Uint8Array(240)
  expanded.set(key)

  let t0 = 0
  let t1 = 0
  let t2 = 0
  let t3 = 0
  let bytesGenerated = 32
  let rconIteration = 1

  while (bytesGenerated < 240) {
    t0 = expanded[bytesGenerated - 4]!
    t1 = expanded[bytesGenerated - 3]!
    t2 = expanded[bytesGenerated - 2]!
    t3 = expanded[bytesGenerated - 1]!

    if ((bytesGenerated & 31) === 0) {
      const tmp = t0
      t0 = SBOX[t1]! ^ RCON[rconIteration]!
      t1 = SBOX[t2]!
      t2 = SBOX[t3]!
      t3 = SBOX[tmp]!
      rconIteration++
    } else if ((bytesGenerated & 31) === 16) {
      t0 = SBOX[t0]!
      t1 = SBOX[t1]!
      t2 = SBOX[t2]!
      t3 = SBOX[t3]!
    }
    expanded[bytesGenerated] = expanded[bytesGenerated - 32]! ^ t0
    expanded[bytesGenerated + 1] = expanded[bytesGenerated - 31]! ^ t1
    expanded[bytesGenerated + 2] = expanded[bytesGenerated - 30]! ^ t2
    expanded[bytesGenerated + 3] = expanded[bytesGenerated - 29]! ^ t3
    bytesGenerated += 4
  }

  return expanded
}

/** 将 240 字节轮密钥转换为 60 个大端 32 位轮密钥字，供批量分组加密零拷贝复用 */
export function expandedKeyToWords(
  expandedKey: Uint8Array,
  out = new Uint32Array(60)
): Uint32Array {
  for (let i = 0; i < 60; i++) {
    const o = i * 4
    out[i] =
      ((expandedKey[o]! << 24) |
        (expandedKey[o + 1]! << 16) |
        (expandedKey[o + 2]! << 8) |
        expandedKey[o + 3]!) >>>
      0
  }
  return out
}

/**
 * 32 位字级 AES-256 单块正向加密（零堆分配），输入 4 个大端字 `in0..in3`，输出写入 `outWords[0..3]`。
 */
export function aes256EncryptWords(
  rk: Uint32Array,
  in0: number,
  in1: number,
  in2: number,
  in3: number,
  outWords: Uint32Array
): void {
  let s0 = (in0 ^ rk[0]!) >>> 0
  let s1 = (in1 ^ rk[1]!) >>> 0
  let s2 = (in2 ^ rk[2]!) >>> 0
  let s3 = (in3 ^ rk[3]!) >>> 0

  for (let ro = 4; ro < 56; ro += 4) {
    const t0 =
      (TE0[s0 >>> 24]! ^
        TE1[(s1 >>> 16) & 0xff]! ^
        TE2[(s2 >>> 8) & 0xff]! ^
        TE3[s3 & 0xff]! ^
        rk[ro]!) >>>
      0
    const t1 =
      (TE0[s1 >>> 24]! ^
        TE1[(s2 >>> 16) & 0xff]! ^
        TE2[(s3 >>> 8) & 0xff]! ^
        TE3[s0 & 0xff]! ^
        rk[ro + 1]!) >>>
      0
    const t2 =
      (TE0[s2 >>> 24]! ^
        TE1[(s3 >>> 16) & 0xff]! ^
        TE2[(s0 >>> 8) & 0xff]! ^
        TE3[s1 & 0xff]! ^
        rk[ro + 2]!) >>>
      0
    const t3 =
      (TE0[s3 >>> 24]! ^
        TE1[(s0 >>> 16) & 0xff]! ^
        TE2[(s1 >>> 8) & 0xff]! ^
        TE3[s2 & 0xff]! ^
        rk[ro + 3]!) >>>
      0
    s0 = t0
    s1 = t1
    s2 = t2
    s3 = t3
  }

  outWords[0] =
    (((SBOX[s0 >>> 24]! << 24) |
      (SBOX[(s1 >>> 16) & 0xff]! << 16) |
      (SBOX[(s2 >>> 8) & 0xff]! << 8) |
      SBOX[s3 & 0xff]!) ^
      rk[56]!) >>>
    0
  outWords[1] =
    (((SBOX[s1 >>> 24]! << 24) |
      (SBOX[(s2 >>> 16) & 0xff]! << 16) |
      (SBOX[(s3 >>> 8) & 0xff]! << 8) |
      SBOX[s0 & 0xff]!) ^
      rk[57]!) >>>
    0
  outWords[2] =
    (((SBOX[s2 >>> 24]! << 24) |
      (SBOX[(s3 >>> 16) & 0xff]! << 16) |
      (SBOX[(s0 >>> 8) & 0xff]! << 8) |
      SBOX[s1 & 0xff]!) ^
      rk[58]!) >>>
    0
  outWords[3] =
    (((SBOX[s3 >>> 24]! << 24) |
      (SBOX[(s0 >>> 16) & 0xff]! << 16) |
      (SBOX[(s1 >>> 8) & 0xff]! << 8) |
      SBOX[s2 & 0xff]!) ^
      rk[59]!) >>>
    0
}

/** 单块 16 字节 AES-256 正向加密（GCM 仅使用正向密码块 GCTR + GHASH） */
export function aes256EncryptBlock(
  expandedKey: Uint8Array,
  input: Uint8Array,
  output: Uint8Array
): void {
  expandedKeyToWords(expandedKey, SHARED_RK_WORDS)
  const in0 = ((input[0]! << 24) | (input[1]! << 16) | (input[2]! << 8) | input[3]!) >>> 0
  const in1 = ((input[4]! << 24) | (input[5]! << 16) | (input[6]! << 8) | input[7]!) >>> 0
  const in2 = ((input[8]! << 24) | (input[9]! << 16) | (input[10]! << 8) | input[11]!) >>> 0
  const in3 = ((input[12]! << 24) | (input[13]! << 16) | (input[14]! << 8) | input[15]!) >>> 0

  aes256EncryptWords(SHARED_RK_WORDS, in0, in1, in2, in3, SHARED_OUT_WORDS)

  const w0 = SHARED_OUT_WORDS[0]!
  const w1 = SHARED_OUT_WORDS[1]!
  const w2 = SHARED_OUT_WORDS[2]!
  const w3 = SHARED_OUT_WORDS[3]!
  output[0] = w0 >>> 24
  output[1] = (w0 >>> 16) & 0xff
  output[2] = (w0 >>> 8) & 0xff
  output[3] = w0 & 0xff
  output[4] = w1 >>> 24
  output[5] = (w1 >>> 16) & 0xff
  output[6] = (w1 >>> 8) & 0xff
  output[7] = w1 & 0xff
  output[8] = w2 >>> 24
  output[9] = (w2 >>> 16) & 0xff
  output[10] = (w2 >>> 8) & 0xff
  output[11] = w2 & 0xff
  output[12] = w3 >>> 24
  output[13] = (w3 >>> 16) & 0xff
  output[14] = (w3 >>> 8) & 0xff
  output[15] = w3 & 0xff
}

/**
 * 构建 Shoup 4-bit GF(2^128) 乘法查找表（16 项 × 4 个大端 uint32 = Uint32Array(64)）。
 */
export function buildGhash4BitTable(hSubkey: Uint8Array): Uint32Array {
  const table = new Uint32Array(64)
  let h0 = ((hSubkey[0]! << 24) | (hSubkey[1]! << 16) | (hSubkey[2]! << 8) | hSubkey[3]!) >>> 0
  let h1 = ((hSubkey[4]! << 24) | (hSubkey[5]! << 16) | (hSubkey[6]! << 8) | hSubkey[7]!) >>> 0
  let h2 = ((hSubkey[8]! << 24) | (hSubkey[9]! << 16) | (hSubkey[10]! << 8) | hSubkey[11]!) >>> 0
  let h3 = ((hSubkey[12]! << 24) | (hSubkey[13]! << 16) | (hSubkey[14]! << 8) | hSubkey[15]!) >>> 0

  for (let idx = 8; idx >= 1; idx >>>= 1) {
    const base = idx * 4
    table[base] = h0
    table[base + 1] = h1
    table[base + 2] = h2
    table[base + 3] = h3

    const lsb = h3 & 1
    h3 = ((h3 >>> 1) | (h2 << 31)) >>> 0
    h2 = ((h2 >>> 1) | (h1 << 31)) >>> 0
    h1 = ((h1 >>> 1) | (h0 << 31)) >>> 0
    h0 = ((h0 >>> 1) ^ (lsb ? 0xe1000000 : 0)) >>> 0
  }

  for (let b = 2; b <= 8; b <<= 1) {
    const bOff = b * 4
    const b0 = table[bOff]!
    const b1 = table[bOff + 1]!
    const b2 = table[bOff + 2]!
    const b3 = table[bOff + 3]!
    for (let k = 1; k < b; k++) {
      const kOff = k * 4
      const dst = (b | k) * 4
      table[dst] = (b0 ^ table[kOff]!) >>> 0
      table[dst + 1] = (b1 ^ table[kOff + 1]!) >>> 0
      table[dst + 2] = (b2 ^ table[kOff + 2]!) >>> 0
      table[dst + 3] = (b3 ^ table[kOff + 3]!) >>> 0
    }
  }

  return table
}

/**
 * 将 `yWords[0..3]` 在 GF(2^128) 上乘以 H（使用预计算的 Shoup 4-bit 表，零堆内存分配）。
 */
export function ghashMulWords(yWords: Uint32Array, hTable: Uint32Array): void {
  let z0 = 0
  let z1 = 0
  let z2 = 0
  let z3 = 0

  for (let wIdx = 3; wIdx >= 0; wIdx--) {
    let word = yWords[wIdx]!
    for (let nib = 0; nib < 8; nib++) {
      const rem = z3 & 0xf
      z3 = ((z3 >>> 4) | (z2 << 28)) >>> 0
      z2 = ((z2 >>> 4) | (z1 << 28)) >>> 0
      z1 = ((z1 >>> 4) | (z0 << 28)) >>> 0
      z0 = ((z0 >>> 4) ^ REDUCE_4BIT[rem]!) >>> 0

      const tOff = (word & 0xf) * 4
      z0 = (z0 ^ hTable[tOff]!) >>> 0
      z1 = (z1 ^ hTable[tOff + 1]!) >>> 0
      z2 = (z2 ^ hTable[tOff + 2]!) >>> 0
      z3 = (z3 ^ hTable[tOff + 3]!) >>> 0
      word >>>= 4
    }
  }

  yWords[0] = z0
  yWords[1] = z1
  yWords[2] = z2
  yWords[3] = z3
}

/**
 * 更新 GHASH 状态 `yWords` 处理一段密文切片 `[startOffset, endOffset)`。
 * 非末段切片的 `startOffset` 与 `endOffset` 必须按 16B 对齐；仅最后一段允许尾部不足 16B。
 */
export function ghashUpdateSlice(
  yWords: Uint32Array,
  hTable: Uint32Array,
  ciphertext: Uint8Array,
  startOffset: number,
  endOffset: number
): void {
  const fullEnd = endOffset - ((endOffset - startOffset) & 15)
  if (fullEnd > startOffset) {
    const view = new DataView(
      ciphertext.buffer,
      ciphertext.byteOffset + startOffset,
      fullEnd - startOffset
    )
    const span = fullEnd - startOffset
    for (let rel = 0; rel < span; rel += 16) {
      yWords[0] = (yWords[0]! ^ view.getUint32(rel, false)) >>> 0
      yWords[1] = (yWords[1]! ^ view.getUint32(rel + 4, false)) >>> 0
      yWords[2] = (yWords[2]! ^ view.getUint32(rel + 8, false)) >>> 0
      yWords[3] = (yWords[3]! ^ view.getUint32(rel + 12, false)) >>> 0
      ghashMulWords(yWords, hTable)
    }
  }

  const rem = endOffset - fullEnd
  if (rem > 0) {
    let b0 = 0
    let b1 = 0
    let b2 = 0
    let b3 = 0
    for (let i = 0; i < rem; i++) {
      const byte = ciphertext[fullEnd + i]!
      const shift = (3 - (i & 3)) * 8
      if (i < 4) b0 = (b0 | (byte << shift)) >>> 0
      else if (i < 8) b1 = (b1 | (byte << shift)) >>> 0
      else if (i < 12) b2 = (b2 | (byte << shift)) >>> 0
      else b3 = (b3 | (byte << shift)) >>> 0
    }
    yWords[0] = (yWords[0]! ^ b0) >>> 0
    yWords[1] = (yWords[1]! ^ b1) >>> 0
    yWords[2] = (yWords[2]! ^ b2) >>> 0
    yWords[3] = (yWords[3]! ^ b3) >>> 0
    ghashMulWords(yWords, hTable)
  }
}

export function ghashFinalizeCiphertextOnly(
  yWords: Uint32Array,
  hTable: Uint32Array,
  ciphertextByteLength: number
): Uint8Array {
  const bitLenHi = Math.floor(ciphertextByteLength / 0x20000000) >>> 0
  const bitLenLo = (ciphertextByteLength << 3) >>> 0
  yWords[2] = (yWords[2]! ^ bitLenHi) >>> 0
  yWords[3] = (yWords[3]! ^ bitLenLo) >>> 0
  ghashMulWords(yWords, hTable)

  const out = new Uint8Array(16)
  const outView = new DataView(out.buffer)
  outView.setUint32(0, yWords[0]!, false)
  outView.setUint32(4, yWords[1]!, false)
  outView.setUint32(8, yWords[2]!, false)
  outView.setUint32(12, yWords[3]!, false)
  return out
}

/** 计算无附加认证数据（AAD 为空）时的 GHASH(H, {}, C) */
export function computeGhashCiphertextOnly(
  hSubkey: Uint8Array,
  ciphertext: Uint8Array
): Uint8Array {
  const hTable = buildGhash4BitTable(hSubkey)
  const yWords = new Uint32Array(4)
  ghashUpdateSlice(yWords, hTable, ciphertext, 0, ciphertext.length)
  return ghashFinalizeCiphertextOnly(yWords, hTable, ciphertext.length)
}

export interface Aes256GcmPureContext {
  expandedKey: Uint8Array
  rkWords: Uint32Array
  hTable: Uint32Array
  cb0: number
  cb1: number
  cb2: number
}

export function initAes256GcmPureContext(
  keyBytes32: Uint8Array,
  nonceBytes12: Uint8Array
): Aes256GcmPureContext {
  if (nonceBytes12.length !== 12) {
    throw new Error(`AES-256-GCM nonce must be 12 bytes, received ${nonceBytes12.length}`)
  }
  const expandedKey = expandAes256Key(keyBytes32)
  const rkWords = expandedKeyToWords(expandedKey)
  const hSubkey = new Uint8Array(16)
  aes256EncryptBlock(expandedKey, hSubkey, hSubkey)
  const hTable = buildGhash4BitTable(hSubkey)
  const view = new DataView(nonceBytes12.buffer, nonceBytes12.byteOffset, 12)
  return {
    expandedKey,
    rkWords,
    hTable,
    cb0: view.getUint32(0, false),
    cb1: view.getUint32(4, false),
    cb2: view.getUint32(8, false)
  }
}

export function computeAes256GcmTagFromGhash(
  ctx: Aes256GcmPureContext,
  nonceBytes12: Uint8Array,
  yWords: Uint32Array,
  ciphertextByteLength: number
): Uint8Array {
  const s = ghashFinalizeCiphertextOnly(yWords, ctx.hTable, ciphertextByteLength)
  const j0 = new Uint8Array(16)
  j0.set(nonceBytes12, 0)
  j0[15] = 1
  const tagMask = new Uint8Array(16)
  aes256EncryptBlock(ctx.expandedKey, j0, tagMask)
  for (let i = 0; i < 16; i++) {
    s[i] = s[i]! ^ tagMask[i]!
  }
  return s
}

/**
 * 字级 GCTR 分段异或写入 `out`（零块内内存分配），返回下一段起始 32 位计数器值。
 */
export function gctrProcessSliceInto(
  rkWords: Uint32Array,
  cb0: number,
  cb1: number,
  cb2: number,
  startCounter: number,
  input: Uint8Array,
  startOffset: number,
  endOffset: number,
  out: Uint8Array,
  outOffset: number,
  ksWords: Uint32Array
): number {
  let counter = startCounter >>> 0
  const span = endOffset - startOffset
  const fullSpan = span & ~15

  if (fullSpan > 0) {
    const inView = new DataView(input.buffer, input.byteOffset + startOffset, fullSpan)
    const outView = new DataView(out.buffer, out.byteOffset + outOffset, fullSpan)
    for (let rel = 0; rel < fullSpan; rel += 16) {
      aes256EncryptWords(rkWords, cb0, cb1, cb2, counter, ksWords)
      outView.setUint32(rel, (inView.getUint32(rel, false) ^ ksWords[0]!) >>> 0, false)
      outView.setUint32(rel + 4, (inView.getUint32(rel + 4, false) ^ ksWords[1]!) >>> 0, false)
      outView.setUint32(rel + 8, (inView.getUint32(rel + 8, false) ^ ksWords[2]!) >>> 0, false)
      outView.setUint32(rel + 12, (inView.getUint32(rel + 12, false) ^ ksWords[3]!) >>> 0, false)
      counter = (counter + 1) >>> 0
    }
  }

  const rem = span - fullSpan
  if (rem > 0) {
    aes256EncryptWords(rkWords, cb0, cb1, cb2, counter, ksWords)
    for (let i = 0; i < rem; i++) {
      const ksWord = ksWords[i >>> 2]!
      const ksByte = (ksWord >>> ((3 - (i & 3)) * 8)) & 0xff
      out[outOffset + fullSpan + i] = input[startOffset + fullSpan + i]! ^ ksByte
    }
    counter = (counter + 1) >>> 0
  }

  return counter
}
