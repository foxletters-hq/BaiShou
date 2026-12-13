import { describe, expect, it } from 'vitest'
import { stepSmoothScrollFrame } from '../agent-chat-smooth-scroll.util'

describe('stepSmoothScrollFrame (UI-thread critically-damped smooth scroll)', () => {
  it('launches gently on a 24px line wrap without a harsh first-frame jump and converges with zero overshoot', () => {
    let y = 500
    let v = 0
    const target = 524
    const first = stepSmoothScrollFrame({
      currentY: y,
      targetY: target,
      velocity: v,
      dtSec: 1 / 60
    })

    // 首帧位移 < 0.6px（彻底消除旧实现 +4.8px 锯齿硬踢），且速度连续递增
    expect(first.nextY - y).toBeGreaterThan(0.05)
    expect(first.nextY - y).toBeLessThan(0.6)
    expect(first.nextVelocity).toBeGreaterThan(0)
    expect(first.settled).toBe(false)

    y = first.nextY
    v = first.nextVelocity
    let settled = false
    for (let frame = 0; frame < 120; frame++) {
      const next = stepSmoothScrollFrame({
        currentY: y,
        targetY: target,
        velocity: v,
        dtSec: 1 / 60
      })
      expect(next.nextY).toBeGreaterThanOrEqual(y - 0.001)
      expect(next.nextY).toBeLessThanOrEqual(target + 0.001)
      y = next.nextY
      v = next.nextVelocity
      if (next.settled) {
        settled = true
        break
      }
    }

    expect(settled).toBe(true)
    expect(y).toBe(target)
    expect(v).toBe(0)
  })

  it('maintains continuous gliding momentum across consecutive line wraps without stopping between lines', () => {
    let y = 1000
    let v = 0
    let target = 1024

    // 模拟每 280ms（约 17 帧 @60fps）换一行，连续 4 行
    for (let line = 0; line < 4; line++) {
      target = 1024 + line * 24
      for (let f = 0; f < 17; f++) {
        const next = stepSmoothScrollFrame({
          currentY: y,
          targetY: target,
          velocity: v,
          dtSec: 1 / 60
        })
        y = next.nextY
        v = next.nextVelocity
      }
      // 下一行到达前仍保持平滑向下滑行速度，不掉回 0 停顿
      expect(v).toBeGreaterThan(15)
    }
  })

  it('accelerates smoothly on large jumps (e.g. code block) and shrinks cleanly without overshoot', () => {
    let y = 200
    let v = 0
    const bigTarget = 500
    let settled = false

    for (let frame = 0; frame < 90; frame++) {
      const next = stepSmoothScrollFrame({
        currentY: y,
        targetY: bigTarget,
        velocity: v,
        dtSec: 1 / 60
      })
      expect(next.nextY).toBeLessThanOrEqual(bigTarget + 0.001)
      y = next.nextY
      v = next.nextVelocity
      if (next.settled) {
        settled = true
        break
      }
    }
    expect(settled).toBe(true)
    expect(y).toBe(bigTarget)

    // 工具收起导致内容变矮时平滑回退到新底部且不过冲
    const shrinkTarget = 380
    settled = false
    for (let frame = 0; frame < 90; frame++) {
      const next = stepSmoothScrollFrame({
        currentY: y,
        targetY: shrinkTarget,
        velocity: v,
        dtSec: 1 / 60
      })
      expect(next.nextY).toBeGreaterThanOrEqual(shrinkTarget - 0.001)
      y = next.nextY
      v = next.nextVelocity
      if (next.settled) {
        settled = true
        break
      }
    }
    expect(settled).toBe(true)
    expect(y).toBe(shrinkTarget)
  })
})
