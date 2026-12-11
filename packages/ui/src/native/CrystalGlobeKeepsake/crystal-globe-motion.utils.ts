import type { CrystalGlobeParticles } from '@baishou/shared'
import {
  CRYSTAL_GLOBE_SHAKE,
  type CrystalGlobeParticleInstance,
  type CrystalGlobeShape
} from '../../shared/crystal-globe'

/** 空闲粒子层旋转一圈的时长（毫秒）：足够慢，接近「悬浮漂移」而非转盘。 */
export const CRYSTAL_GLOBE_IDLE_SPIN_MS = 26000

/** 星尘空闲旋转更缓，突出静谧闪烁感。 */
export const CRYSTAL_GLOBE_STARDUST_SPIN_MS = 32000

/** 反向慢层相对主粒子层的速度系数，制造前后景视差。 */
export const CRYSTAL_GLOBE_BACK_LAYER_SPEED = 0.62

/** 水泡 / 音符空闲漂浮循环时长（毫秒）。 */
export const CRYSTAL_GLOBE_BOB_FRONT_MS = 3800
export const CRYSTAL_GLOBE_BOB_BACK_MS = 4800

/** 星尘闪烁循环时长（毫秒）。 */
export const CRYSTAL_GLOBE_TWINKLE_FRONT_MS = 2800
export const CRYSTAL_GLOBE_TWINKLE_BACK_MS = 3600

/** 轻晃总时长（毫秒），与共享契约保持一致（约 900ms）。 */
export const CRYSTAL_GLOBE_SHAKE_TOTAL_MS = CRYSTAL_GLOBE_SHAKE.durationMs

/** 轻晃后粒子加速旋涡回落时长（毫秒），与共享契约 settleMs 一致。 */
export const CRYSTAL_GLOBE_PARTICLE_BOOST_MS = CRYSTAL_GLOBE_SHAKE.settleMs

/** 轻晃时粒子最小加速旋转角（度），并总是落在 360° 整数倍以保持水泡高光 / 音符正向。 */
export const CRYSTAL_GLOBE_PARTICLE_MIN_BOOST_DEG = 240

/** 轻晃时粒子被「扬起」的高度（占球体直径比例）与回落时长。 */
export const CRYSTAL_GLOBE_PARTICLE_LIFT_RATIO = 0.036
export const CRYSTAL_GLOBE_PARTICLE_LIFT_UP_MS = 220
export const CRYSTAL_GLOBE_PARTICLE_LIFT_SETTLE_MS = 1380

export interface CrystalGlobeShakeKeyframe {
  /** 目标角度（度），正值为顺时针。 */
  angle: number
  /** 从上一帧摆到该角度的时长（毫秒）。 */
  duration: number
}

/** 阻尼摆动各段时长权重：首段最快，越往后越舒缓。 */
const SHAKE_SEGMENT_WEIGHTS = [0.12, 0.2, 0.19, 0.18, 0.16, 0.15]

/**
 * 生成一次「轻晃」的阻尼摆动关键帧（基于共享层 `CRYSTAL_GLOBE_SHAKE.swingKeyframesDeg`）。
 * - 摆幅限制在 ±6° 内，避免异常参数导致过大偏转；
 * - 各段时长按权重分配并取整，总和严格等于 `totalMs`。
 */
export function buildCrystalGlobeShakeKeyframes(
  swingAngles: readonly number[] = CRYSTAL_GLOBE_SHAKE.swingKeyframesDeg,
  totalMs: number = CRYSTAL_GLOBE_SHAKE_TOTAL_MS
): CrystalGlobeShakeKeyframe[] {
  const targets =
    swingAngles.length > 1 && swingAngles[0] === 0 ? swingAngles.slice(1) : [...swingAngles]
  if (targets.length === 0) return []

  const total = Number.isFinite(totalMs) && totalMs > 0 ? Math.round(totalMs) : 0
  const weights = targets.map((_, idx) => SHAKE_SEGMENT_WEIGHTS[idx] ?? 1 / targets.length)
  const weightSum = weights.reduce((sum, w) => sum + w, 0)
  const durations = weights.map((w) => Math.round((total * w) / weightSum))
  const drift = total - durations.reduce((sum, d) => sum + d, 0)
  durations[durations.length - 1] = Math.max(0, durations[durations.length - 1] + drift)

  return targets.map((rawAngle, index) => {
    const safe = Number.isFinite(rawAngle) ? Math.max(-6, Math.min(6, rawAngle)) : 0
    return {
      angle: safe === 0 ? 0 : Number(safe.toFixed(3)),
      duration: durations[index]
    }
  })
}

/**
 * 把累积的旋转角收敛到 `[0, 360)` 内，避免长时间运行后浮点精度抖动。
 */
export function wrapCrystalGlobeAngle(angle: number): number {
  'worklet'
  if (!Number.isFinite(angle)) return 0
  const wrapped = angle % 360
  return wrapped < 0 ? wrapped + 360 : wrapped
}

/**
 * 计算一次轻晃粒子加速旋转的起止角：
 * - 至少转过 `minBoostDeg`（默认 240°）；
 * - 终点总是 `360°` 的整数倍，使水泡高光与音符在回落后回到正向。
 */
export function computeCrystalGlobeBoostTarget(
  currentAngle: number,
  minBoostDeg: number = CRYSTAL_GLOBE_PARTICLE_MIN_BOOST_DEG
): { from: number; to: number } {
  const from = wrapCrystalGlobeAngle(currentAngle)
  const minDelta = Number.isFinite(minBoostDeg) && minBoostDeg > 0 ? minBoostDeg : 240
  const remainingToFullTurn = from === 0 ? 360 : 360 - from
  let to = from + remainingToFullTurn
  while (to - from < minDelta) {
    to += 360
  }
  return { from, to }
}

/** 根据粒子类型判断空闲态采用持续旋转还是轻柔漂浮（避免音符与水泡高光倒置）。 */
export type CrystalGlobeIdleParticleMode = 'swirl' | 'twinkle_swirl' | 'float_bob' | 'note_sway'

export function resolveCrystalGlobeIdleParticleMode(
  particles: CrystalGlobeParticles
): CrystalGlobeIdleParticleMode {
  switch (particles) {
    case 'stardust':
      return 'twinkle_swirl'
    case 'water_bubbles':
      return 'float_bob'
    case 'music_notes':
      return 'note_sway'
    case 'snow':
    default:
      return 'swirl'
  }
}

export interface CrystalGlobeMotionGateInput {
  /** 调用方显式暂停（如屏幕失焦、弹窗不可见、切到其他页签）。 */
  paused?: boolean
  /** 系统「减弱动态效果」。 */
  reduceMotion: boolean
  /** App 是否处于前台。 */
  appActive: boolean
}

/** 空闲粒子动画是否允许运行：任一条件不满足都必须停止，不得后台常驻吃 CPU。 */
export function shouldRunCrystalGlobeIdleMotion(input: CrystalGlobeMotionGateInput): boolean {
  return !input.paused && !input.reduceMotion && input.appActive
}

/** 轻晃是否允许触发：减弱动效或后台态时不做摆动（仍保留按压反馈与无障碍朗读）。 */
export function shouldRunCrystalGlobeShake(input: CrystalGlobeMotionGateInput): boolean {
  return !input.reduceMotion && input.appActive
}

/** 将 `0~1` 归一化梯度坐标转为百分比字符串，兼容 Android / iOS Fabric `react-native-svg`。 */
export function formatCrystalGlobePercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return '0%'
  const pct = Math.round(ratio * 1000) / 10
  return `${pct}%`
}

const URL_PAINT_REGEX = /^url\(#([^)]+)\)$/

function collectFromPaint(paint: string | undefined, into: Set<string>): void {
  if (!paint) return
  const match = URL_PAINT_REGEX.exec(paint.trim())
  if (match?.[1]) into.add(match[1])
}

/** 收集一组已解析图元实际引用到的渐变 ID，便于按前后独立 `<Svg>` 精确分发 `<Defs>`。 */
export function collectReferencedGradientIds(shapes: readonly CrystalGlobeShape[]): Set<string> {
  const ids = new Set<string>()
  const walk = (list: readonly CrystalGlobeShape[]) => {
    for (const shape of list) {
      collectFromPaint(shape.fill, ids)
      collectFromPaint(shape.stroke, ids)
      if (shape.kind === 'group') {
        walk(shape.children)
      }
    }
  }
  walk(shapes)
  return ids
}

/** 将粒子均匀拆分为前景 / 后景两层，产生前后视差。 */
export function splitCrystalGlobeParticles(particles: readonly CrystalGlobeParticleInstance[]): {
  front: CrystalGlobeParticleInstance[]
  back: CrystalGlobeParticleInstance[]
} {
  const front: CrystalGlobeParticleInstance[] = []
  const back: CrystalGlobeParticleInstance[] = []
  particles.forEach((item, index) => {
    if (index % 2 === 0) front.push(item)
    else back.push(item)
  })
  return { front, back }
}

/**
 * 计算铭牌文字的自适应字号（按 viewBox 缩放，兼顾 Android 无 `adjustsFontSizeToFit` 的场景）：
 * - 全角/CJK 字符按 1.0em 估算，半角 ASCII 按 0.58em 估算；
 * - 避开铭牌左右铆钉（留出安全内宽），超出时自动按比例收缩，避免截断或越界。
 */
export function computeCrystalGlobePlaqueFontSize(
  text: string,
  layout: { fontSize: number; maxTextWidth: number; letterSpacing: number },
  scale: number
): number {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1
  const baseFontSize = layout.fontSize * safeScale
  const minFontSize = Math.max(6, 5.5 * safeScale)
  const chars = Array.from(text.trim())
  if (chars.length === 0) return baseFontSize

  let emUnits = 0
  for (const ch of chars) {
    const cp = ch.codePointAt(0) ?? 0
    emUnits += cp > 0x2e7f ? 1.0 : 0.58
  }
  const safeWidthVb = Math.max(24, layout.maxTextWidth - 8)
  const spacingVb = Math.max(0, chars.length - 1) * layout.letterSpacing
  const availableForGlyphs = Math.max(16, safeWidthVb - spacingVb)
  const fittedVb = availableForGlyphs / Math.max(1, emUnits)
  const fittedPx = fittedVb * safeScale
  return Number(Math.max(minFontSize, Math.min(baseFontSize, fittedPx)).toFixed(2))
}
