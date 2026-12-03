import { ALIGNMENT_CENTERS, buildQrCodewords, selectQrVersion } from './baishou-cloud-qr-rs.util'

/**
 * 零外部依赖、100% 离线、符合 CSP 安全策略的 ISO/IEC 18004 标准二维码矩阵与内联 SVG 生成器。
 * 支持 UTF-8 Byte Mode（Versions 1..10，自动优选纠错等级 M / L，最大支持 271 UTF-8 字节），
 * 可同时驱动桌面端 React 内联 `<svg>` 与移动端 `react-native-svg` 扫码收银台渲染。
 */

export interface QrMatrixResult {
  version: number
  size: number
  ecLevel: 'M' | 'L'
  mask: number
  modules: boolean[][]
}

export interface QrSvgOptions {
  /** 静区（Quiet Zone）模块宽度，默认 3 */
  margin?: number
  /** SVG 像素尺寸（宽高相等），默认 208 */
  pixelSize?: number
  /** 深色模块颜色，默认 #1e1518 */
  darkColor?: string
  /** 浅色背景颜色，默认 #ffffff */
  lightColor?: string
}

export interface QrSvgRenderData {
  version: number
  size: number
  viewSize: number
  pixelSize: number
  pathData: string
  darkColor: string
  lightColor: string
  svgMarkup: string
}

function maskBit(mask: number, row: number, col: number): boolean {
  if (mask === 0) return (row + col) % 2 === 0
  if (mask === 1) return row % 2 === 0
  if (mask === 2) return col % 3 === 0
  if (mask === 3) return (row + col) % 3 === 0
  if (mask === 4) return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0
  if (mask === 5) return ((row * col) % 2) + ((row * col) % 3) === 0
  if (mask === 6) return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0
  return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0
}

function drawFormatBits(
  modules: boolean[][],
  isFn: boolean[][],
  ecLevel: 'M' | 'L',
  mask: number
): void {
  const size = modules.length
  const ecFormat = ecLevel === 'L' ? 1 : 0
  const data = (ecFormat << 3) | mask
  let rem = data
  for (let fi = 0; fi < 10; fi++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  const bits = ((data << 10) | rem) ^ 0x5412

  const setFn = (r: number, c: number, dark: boolean) => {
    modules[r]![c] = dark
    isFn[r]![c] = true
  }

  for (let i = 0; i <= 5; i++) setFn(i, 8, ((bits >>> i) & 1) === 1)
  setFn(7, 8, ((bits >>> 6) & 1) === 1)
  setFn(8, 8, ((bits >>> 7) & 1) === 1)
  setFn(8, 7, ((bits >>> 8) & 1) === 1)
  for (let j = 9; j < 15; j++) setFn(8, 14 - j, ((bits >>> j) & 1) === 1)

  for (let k = 0; k < 8; k++) setFn(8, size - 1 - k, ((bits >>> k) & 1) === 1)
  for (let m = 8; m < 15; m++) setFn(size - 15 + m, 8, ((bits >>> m) & 1) === 1)
  setFn(size - 8, 8, true)
}

function penaltyScore(modules: boolean[][]): number {
  const size = modules.length
  let score = 0

  const linePenalty = (getCell: (idx: number) => boolean): number => {
    let lineScore = 0
    let runColor = getCell(0)
    let runLen = 1
    for (let i = 1; i < size; i++) {
      const cur = getCell(i)
      if (cur === runColor) {
        runLen++
        if (runLen === 5) lineScore += 3
        else if (runLen > 5) lineScore += 1
      } else {
        runColor = cur
        runLen = 1
      }
    }
    for (let p = 0; p <= size - 11; p++) {
      const finderLike =
        getCell(p + 4) &&
        !getCell(p + 5) &&
        getCell(p + 6) &&
        getCell(p + 7) &&
        getCell(p + 8) &&
        !getCell(p + 9) &&
        getCell(p + 10) &&
        !getCell(p) &&
        !getCell(p + 1) &&
        !getCell(p + 2) &&
        !getCell(p + 3)
      const finderLikeRev =
        getCell(p) &&
        !getCell(p + 1) &&
        getCell(p + 2) &&
        getCell(p + 3) &&
        getCell(p + 4) &&
        !getCell(p + 5) &&
        getCell(p + 6) &&
        !getCell(p + 7) &&
        !getCell(p + 8) &&
        !getCell(p + 9) &&
        !getCell(p + 10)
      if (finderLike || finderLikeRev) lineScore += 40
    }
    return lineScore
  }

  for (let r = 0; r < size; r++) score += linePenalty((c) => modules[r]![c]!)
  for (let c = 0; c < size; c++) score += linePenalty((r) => modules[r]![c]!)

  let darkCount = 0
  for (let dr = 0; dr < size; dr++) {
    for (let dc = 0; dc < size; dc++) {
      if (modules[dr]![dc]) darkCount++
      if (dr < size - 1 && dc < size - 1) {
        const v = modules[dr]![dc]
        if (
          v === modules[dr]![dc + 1] &&
          v === modules[dr + 1]![dc] &&
          v === modules[dr + 1]![dc + 1]
        ) {
          score += 3
        }
      }
    }
  }
  const total = size * size
  const kRatio = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1
  if (kRatio > 0) score += kRatio * 10
  return score
}

function makeBoolGrid(size: number): boolean[][] {
  return Array.from({ length: size }, () => Array.from({ length: size }, () => false))
}

export function encodeQrMatrix(text: string): QrMatrixResult {
  const utf8 = new TextEncoder().encode(String(text))
  const { version, ecLevel, spec } = selectQrVersion(utf8.length)
  const size = version * 4 + 17
  const modules = makeBoolGrid(size)
  const isFn = makeBoolGrid(size)

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r]![c] = dark
      isFn[r]![c] = true
    }
  }

  const drawFinder = (topR: number, leftC: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3))
        setFn(topR + dy, leftC + dx, dist !== 2 && dist !== 4)
      }
    }
  }

  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  for (let ti = 8; ti < size - 8; ti++) {
    setFn(6, ti, ti % 2 === 0)
    setFn(ti, 6, ti % 2 === 0)
  }

  const centers = ALIGNMENT_CENTERS[version - 1]!
  for (let ai = 0; ai < centers.length; ai++) {
    for (let aj = 0; aj < centers.length; aj++) {
      if (
        (ai === 0 && aj === 0) ||
        (ai === 0 && aj === centers.length - 1) ||
        (ai === centers.length - 1 && aj === 0)
      ) {
        continue
      }
      const cr = centers[ai]!
      const cc = centers[aj]!
      for (let ady = -2; ady <= 2; ady++) {
        for (let adx = -2; adx <= 2; adx++) {
          setFn(cr + ady, cc + adx, Math.max(Math.abs(adx), Math.abs(ady)) !== 1)
        }
      }
    }
  }

  if (version >= 7) {
    let vrem = version
    for (let vi = 0; vi < 12; vi++) vrem = (vrem << 1) ^ ((vrem >>> 11) * 0x1f25)
    const vBits = (version << 12) | vrem
    for (let vj = 0; vj < 18; vj++) {
      const vDark = ((vBits >>> vj) & 1) === 1
      const va = size - 11 + (vj % 3)
      const vb = Math.floor(vj / 3)
      setFn(va, vb, vDark)
      setFn(vb, va, vDark)
    }
  }

  drawFormatBits(modules, isFn, ecLevel, 0)

  const codewords = buildQrCodewords(utf8, version, spec)
  let bitIdx = 0
  let upward = true
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step
      for (let side = 0; side < 2; side++) {
        const c = right - side
        if (!isFn[r]![c]) {
          const byteIdx = bitIdx >>> 3
          const dark =
            byteIdx < codewords.length
              ? ((codewords[byteIdx]! >>> (7 - (bitIdx & 7))) & 1) === 1
              : false
          modules[r]![c] = dark
          bitIdx++
        }
      }
    }
    upward = !upward
  }

  let bestMask = 0
  let bestScore = Infinity
  let bestGrid = modules

  for (let mask = 0; mask < 8; mask++) {
    const copy = modules.map((row) => row.slice())
    for (let mr = 0; mr < size; mr++) {
      for (let mc = 0; mc < size; mc++) {
        if (!isFn[mr]![mc] && maskBit(mask, mr, mc)) {
          copy[mr]![mc] = !copy[mr]![mc]
        }
      }
    }
    drawFormatBits(copy, isFn, ecLevel, mask)
    const score = penaltyScore(copy)
    if (score < bestScore) {
      bestScore = score
      bestMask = mask
      bestGrid = copy
    }
  }

  return { version, size, ecLevel, mask: bestMask, modules: bestGrid }
}

function sanitizeColor(val: string | undefined, fallback: string): string {
  if (!val) return fallback
  const cleaned = String(val)
    .replace(/[^#a-zA-Z0-9(),.\s%-]/g, '')
    .trim()
  return cleaned || fallback
}

export function buildQrCodeSvgData(text: string, options?: QrSvgOptions): QrSvgRenderData {
  const qr = encodeQrMatrix(text)
  const margin = options?.margin ?? 3
  const pixelSize = options?.pixelSize ?? 208
  const darkColor = sanitizeColor(options?.darkColor, '#1e1518')
  const lightColor = sanitizeColor(options?.lightColor, '#ffffff')
  const viewSize = qr.size + margin * 2
  const pathParts: string[] = []

  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r]![c]) {
        pathParts.push(`M${c + margin},${r + margin}h1v1h-1z`)
      }
    }
  }

  const pathData = pathParts.join('')
  const svgMarkup =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelSize}" height="${pixelSize}" ` +
    `viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges" role="img" aria-label="支付扫码二维码">` +
    `<rect width="${viewSize}" height="${viewSize}" fill="${lightColor}" rx="1.5"/>` +
    `<path d="${pathData}" fill="${darkColor}"/>` +
    `</svg>`

  return {
    version: qr.version,
    size: qr.size,
    viewSize,
    pixelSize,
    pathData,
    darkColor,
    lightColor,
    svgMarkup
  }
}

export function renderQrSvg(text: string, options?: QrSvgOptions): string {
  return buildQrCodeSvgData(text, options).svgMarkup
}
