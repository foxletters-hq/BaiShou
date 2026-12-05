/**
 * 纯 JS SHA-256 / HMAC-SHA256，用于无 Web Crypto 的环境（如 React Native Hermes）。
 *
 * 性能优化：
 * 1. `sha256Pure` 直接在原 `Uint8Array` 上按 64B 分块流式压缩，仅尾部 <64B 使用模块级 128B 缓冲，消除整块 `padded` 拷贝放大与 32 位 `bitLen` 溢出。
 * 2. 提供 `HmacSha256Midstate` 预计算 `ipad`/`opad` 首块状态及纯 32 位寄存器 PBKDF2 迭代核心，使 210,000 次迭代实现零堆分配。
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

const H0 = 0x6a09e667
const H1 = 0xbb67ae85
const H2 = 0x3c6ef372
const H3 = 0xa54ff53a
const H4 = 0x510e527f
const H5 = 0x9b05688c
const H6 = 0x1f83d9ab
const H7 = 0x5be0cd19

const SHARED_W = new Uint32Array(64)
const SHARED_STATE = new Uint32Array(8)
const TAIL_BUF = new Uint8Array(128)
const TAIL_VIEW = new DataView(TAIL_BUF.buffer)

function toUint8Array(data: ArrayBuffer | Uint8Array): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data)
}

function resetSha256State(state: Uint32Array): void {
  state[0] = H0
  state[1] = H1
  state[2] = H2
  state[3] = H3
  state[4] = H4
  state[5] = H5
  state[6] = H6
  state[7] = H7
}

function compressSchedule(state: Uint32Array, w: Uint32Array): void {
  for (let t = 16; t < 64; t++) {
    const w15 = w[t - 15]!
    const s0 = (((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3)) >>> 0
    const w2 = w[t - 2]!
    const s1 = (((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10)) >>> 0
    w[t] = (w[t - 16]! + s0 + w[t - 7]! + s1) >>> 0
  }

  let a = state[0]!
  let b = state[1]!
  let c = state[2]!
  let d = state[3]!
  let e = state[4]!
  let f = state[5]!
  let g = state[6]!
  let h = state[7]!

  for (let t = 0; t < 64; t++) {
    const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0
    const ch = ((e & f) ^ (~e & g)) >>> 0
    const temp1 = (h + S1 + ch + K[t]! + w[t]!) >>> 0
    const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0
    const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0
    const temp2 = (S0 + maj) >>> 0

    h = g
    g = f
    f = e
    e = (d + temp1) >>> 0
    d = c
    c = b
    b = a
    a = (temp1 + temp2) >>> 0
  }

  state[0] = (state[0]! + a) >>> 0
  state[1] = (state[1]! + b) >>> 0
  state[2] = (state[2]! + c) >>> 0
  state[3] = (state[3]! + d) >>> 0
  state[4] = (state[4]! + e) >>> 0
  state[5] = (state[5]! + f) >>> 0
  state[6] = (state[6]! + g) >>> 0
  state[7] = (state[7]! + h) >>> 0
}

function compressBlockFromView(
  state: Uint32Array,
  view: DataView,
  byteOffset: number,
  w: Uint32Array
): void {
  for (let t = 0; t < 16; t++) {
    w[t] = view.getUint32(byteOffset + t * 4, false)
  }
  compressSchedule(state, w)
}

function finishSha256Tail(
  state: Uint32Array,
  tailSource: Uint8Array,
  tailOffset: number,
  tailLength: number,
  totalByteLength: number,
  w: Uint32Array
): void {
  TAIL_BUF.fill(0)
  if (tailLength > 0) {
    TAIL_BUF.set(tailSource.subarray(tailOffset, tailOffset + tailLength), 0)
  }
  TAIL_BUF[tailLength] = 0x80

  const bitLenHi = Math.floor(totalByteLength / 0x20000000) >>> 0
  const bitLenLo = (totalByteLength << 3) >>> 0

  if (tailLength < 56) {
    TAIL_VIEW.setUint32(56, bitLenHi, false)
    TAIL_VIEW.setUint32(60, bitLenLo, false)
    compressBlockFromView(state, TAIL_VIEW, 0, w)
  } else {
    TAIL_VIEW.setUint32(120, bitLenHi, false)
    TAIL_VIEW.setUint32(124, bitLenLo, false)
    compressBlockFromView(state, TAIL_VIEW, 0, w)
    compressBlockFromView(state, TAIL_VIEW, 64, w)
  }
}

function writeStateToBytes(state: Uint32Array, out: Uint8Array): Uint8Array {
  const outView = new DataView(out.buffer, out.byteOffset, out.byteLength)
  for (let i = 0; i < 8; i++) {
    outView.setUint32(i * 4, state[i]!, false)
  }
  return out
}

/** SHA-256 哈希（同步，零整块拷贝） */
export function sha256Pure(data: ArrayBuffer | Uint8Array): Uint8Array {
  const message = toUint8Array(data)
  resetSha256State(SHARED_STATE)
  const len = message.length
  const fullEnd = len & ~63

  if (fullEnd > 0) {
    const view = new DataView(message.buffer, message.byteOffset, fullEnd)
    for (let offset = 0; offset < fullEnd; offset += 64) {
      compressBlockFromView(SHARED_STATE, view, offset, SHARED_W)
    }
  }

  finishSha256Tail(SHARED_STATE, message, fullEnd, len - fullEnd, len, SHARED_W)
  return writeStateToBytes(SHARED_STATE, new Uint8Array(32))
}

export interface HmacSha256Midstate {
  readonly innerState: Uint32Array
  readonly outerState: Uint32Array
}

/** 预计算 HMAC-SHA256 的 ipad / opad 首块压缩状态（供 PBKDF2 复用） */
export function createHmacSha256Midstate(key: ArrayBuffer | Uint8Array): HmacSha256Midstate {
  const rawKey = toUint8Array(key)
  const keyBytes = rawKey.length > 64 ? sha256Pure(rawKey) : rawKey
  const padBlock = new Uint8Array(64)
  const padView = new DataView(padBlock.buffer)

  for (let i = 0; i < 64; i++) {
    padBlock[i] = (i < keyBytes.length ? keyBytes[i]! : 0) ^ 0x36
  }
  const innerState = new Uint32Array(8)
  resetSha256State(innerState)
  compressBlockFromView(innerState, padView, 0, SHARED_W)

  for (let i = 0; i < 64; i++) {
    padBlock[i] = (i < keyBytes.length ? keyBytes[i]! : 0) ^ 0x5c
  }
  const outerState = new Uint32Array(8)
  resetSha256State(outerState)
  compressBlockFromView(outerState, padView, 0, SHARED_W)

  return { innerState, outerState }
}

/** 使用预计算 midstate 计算任意长度数据的 HMAC-SHA256，写入 8 个 uint32 大端字 */
export function hmacSha256WordsWithMidstate(
  mid: HmacSha256Midstate,
  data: Uint8Array,
  outWords: Uint32Array,
  wScratch: Uint32Array = SHARED_W
): void {
  outWords.set(mid.innerState)
  const len = data.length
  const fullEnd = len & ~63

  if (fullEnd > 0) {
    const view = new DataView(data.buffer, data.byteOffset, fullEnd)
    for (let offset = 0; offset < fullEnd; offset += 64) {
      compressBlockFromView(outWords, view, offset, wScratch)
    }
  }

  finishSha256Tail(outWords, data, fullEnd, len - fullEnd, 64 + len, wScratch)

  // Outer SHA-256: 64B opad + 32B innerDigest = 96B = 768 bits
  wScratch[0] = outWords[0]!
  wScratch[1] = outWords[1]!
  wScratch[2] = outWords[2]!
  wScratch[3] = outWords[3]!
  wScratch[4] = outWords[4]!
  wScratch[5] = outWords[5]!
  wScratch[6] = outWords[6]!
  wScratch[7] = outWords[7]!
  wScratch[8] = 0x80000000
  wScratch[9] = 0
  wScratch[10] = 0
  wScratch[11] = 0
  wScratch[12] = 0
  wScratch[13] = 0
  wScratch[14] = 0
  wScratch[15] = 768

  outWords.set(mid.outerState)
  compressSchedule(outWords, wScratch)
}

/**
 * 在纯 32 位寄存器上执行 `stepCount` 轮 PBKDF2-HMAC-SHA256 迭代（零堆内存分配）。
 */
export function pbkdf2HmacSha256StepWords(
  mid: HmacSha256Midstate,
  uWords: Uint32Array,
  tWords: Uint32Array,
  stepCount: number,
  stateScratch: Uint32Array,
  wScratch: Uint32Array
): void {
  const inner = mid.innerState
  const outer = mid.outerState

  for (let iter = 0; iter < stepCount; iter++) {
    wScratch[0] = uWords[0]!
    wScratch[1] = uWords[1]!
    wScratch[2] = uWords[2]!
    wScratch[3] = uWords[3]!
    wScratch[4] = uWords[4]!
    wScratch[5] = uWords[5]!
    wScratch[6] = uWords[6]!
    wScratch[7] = uWords[7]!
    wScratch[8] = 0x80000000
    wScratch[9] = 0
    wScratch[10] = 0
    wScratch[11] = 0
    wScratch[12] = 0
    wScratch[13] = 0
    wScratch[14] = 0
    wScratch[15] = 768

    stateScratch.set(inner)
    compressSchedule(stateScratch, wScratch)

    wScratch[0] = stateScratch[0]!
    wScratch[1] = stateScratch[1]!
    wScratch[2] = stateScratch[2]!
    wScratch[3] = stateScratch[3]!
    wScratch[4] = stateScratch[4]!
    wScratch[5] = stateScratch[5]!
    wScratch[6] = stateScratch[6]!
    wScratch[7] = stateScratch[7]!
    wScratch[8] = 0x80000000
    wScratch[9] = 0
    wScratch[10] = 0
    wScratch[11] = 0
    wScratch[12] = 0
    wScratch[13] = 0
    wScratch[14] = 0
    wScratch[15] = 768

    uWords.set(outer)
    compressSchedule(uWords, wScratch)

    tWords[0] = (tWords[0]! ^ uWords[0]!) >>> 0
    tWords[1] = (tWords[1]! ^ uWords[1]!) >>> 0
    tWords[2] = (tWords[2]! ^ uWords[2]!) >>> 0
    tWords[3] = (tWords[3]! ^ uWords[3]!) >>> 0
    tWords[4] = (tWords[4]! ^ uWords[4]!) >>> 0
    tWords[5] = (tWords[5]! ^ uWords[5]!) >>> 0
    tWords[6] = (tWords[6]! ^ uWords[6]!) >>> 0
    tWords[7] = (tWords[7]! ^ uWords[7]!) >>> 0
  }
}

/** HMAC-SHA256（同步） */
export function hmacSha256Pure(
  key: ArrayBuffer | Uint8Array,
  data: ArrayBuffer | Uint8Array
): Uint8Array {
  const mid = createHmacSha256Midstate(key)
  const outWords = new Uint32Array(8)
  hmacSha256WordsWithMidstate(mid, toUint8Array(data), outWords, SHARED_W)
  return writeStateToBytes(outWords, new Uint8Array(32))
}

const PBKDF2_ASYNC_YIELD_STEP = 4096

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** 纯 JS PBKDF2-HMAC-SHA256（RFC 2898），与 WebCrypto / Node `crypto.pbkdf2Sync` 字节级一致 */
export function pbkdf2Sha256Pure(
  passwordBytes: Uint8Array,
  saltBytes: Uint8Array,
  iterations: number,
  keyByteLength = 32
): Uint8Array {
  if (iterations < 1) throw new Error('PBKDF2 iterations must be >= 1')
  const hLen = 32
  const blocks = Math.ceil(keyByteLength / hLen)
  const out = new Uint8Array(blocks * hLen)
  const outView = new DataView(out.buffer)
  const saltBlock = new Uint8Array(saltBytes.length + 4)
  saltBlock.set(saltBytes)
  const saltView = new DataView(saltBlock.buffer)

  const mid = createHmacSha256Midstate(passwordBytes)
  const uWords = new Uint32Array(8)
  const tWords = new Uint32Array(8)
  const stateScratch = new Uint32Array(8)
  const wScratch = new Uint32Array(64)

  for (let blockIndex = 1; blockIndex <= blocks; blockIndex++) {
    saltView.setUint32(saltBytes.length, blockIndex, false)
    hmacSha256WordsWithMidstate(mid, saltBlock, uWords, wScratch)
    tWords.set(uWords)

    if (iterations > 1) {
      pbkdf2HmacSha256StepWords(mid, uWords, tWords, iterations - 1, stateScratch, wScratch)
    }

    const baseOffset = (blockIndex - 1) * hLen
    for (let i = 0; i < 8; i++) {
      outView.setUint32(baseOffset + i * 4, tWords[i]!, false)
    }
  }

  return keyByteLength === out.length ? out : out.subarray(0, keyByteLength)
}

/**
 * 分帧异步纯 JS PBKDF2-HMAC-SHA256：每 4096 轮让出一次事件循环，防止移动端 Hermes UI 线程冻结（ANR）。
 */
export async function pbkdf2Sha256PureAsync(
  passwordBytes: Uint8Array,
  saltBytes: Uint8Array,
  iterations: number,
  keyByteLength = 32
): Promise<Uint8Array> {
  if (iterations < 1) throw new Error('PBKDF2 iterations must be >= 1')
  if (iterations <= PBKDF2_ASYNC_YIELD_STEP) {
    return pbkdf2Sha256Pure(passwordBytes, saltBytes, iterations, keyByteLength)
  }

  const hLen = 32
  const blocks = Math.ceil(keyByteLength / hLen)
  const out = new Uint8Array(blocks * hLen)
  const outView = new DataView(out.buffer)
  const saltBlock = new Uint8Array(saltBytes.length + 4)
  saltBlock.set(saltBytes)
  const saltView = new DataView(saltBlock.buffer)

  const mid = createHmacSha256Midstate(passwordBytes)
  const uWords = new Uint32Array(8)
  const tWords = new Uint32Array(8)
  const stateScratch = new Uint32Array(8)
  const wScratch = new Uint32Array(64)

  for (let blockIndex = 1; blockIndex <= blocks; blockIndex++) {
    saltView.setUint32(saltBytes.length, blockIndex, false)
    hmacSha256WordsWithMidstate(mid, saltBlock, uWords, wScratch)
    tWords.set(uWords)

    let remaining = iterations - 1
    while (remaining > 0) {
      const step = Math.min(PBKDF2_ASYNC_YIELD_STEP, remaining)
      pbkdf2HmacSha256StepWords(mid, uWords, tWords, step, stateScratch, wScratch)
      remaining -= step
      if (remaining > 0) {
        await yieldMacrotask()
      }
    }

    const baseOffset = (blockIndex - 1) * hLen
    for (let i = 0; i < 8; i++) {
      outView.setUint32(baseOffset + i * 4, tWords[i]!, false)
    }
  }

  return keyByteLength === out.length ? out : out.subarray(0, keyByteLength)
}
