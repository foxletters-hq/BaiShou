import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KeepsakeVisualConfig } from '@baishou/shared'
import { buildCrystalGlobeScene, type CrystalGlobeParticleMotion } from '../../shared/crystal-globe'
import {
  renderCrystalGlobeGradients,
  renderCrystalGlobeShapes,
  resolvePlaqueTextMetrics
} from './crystal-globe-svg.renderer'
import styles from './CrystalGlobeKeepsake.module.css'

export type CrystalGlobeSizePreset = 'sm' | 'md' | 'lg'

export interface CrystalGlobeKeepsakeProps {
  /** 水晶球视觉配置（未归一化原始数据也会自动回退契约默认值） */
  config: KeepsakeVisualConfig | unknown
  /** 显示宽度预设（sm=120 / md=176 / lg=220）或自定义像素宽度 */
  size?: CrystalGlobeSizePreset | number
  /** 轻晃触发器的无障碍标签，默认读取四语种 i18n 文案 */
  shakeAriaLabel?: string
  /** 是否允许点击/回车触发轻晃动效，默认 `true` */
  interactive?: boolean
  /** 是否在底座下方显示「轻触摇晃」微提示胶囊，默认 `false` */
  showShakeHint?: boolean
  /** 每次触发轻晃时调用 */
  onShake?: () => void
  className?: string
  'data-testid'?: string
}

const SIZE_PRESET_WIDTH: Record<CrystalGlobeSizePreset, number> = {
  sm: 120,
  md: 176,
  lg: 220
}

function resolveWidthPx(size: CrystalGlobeSizePreset | number): number {
  if (typeof size === 'number' && Number.isFinite(size) && size > 0) {
    return Math.round(size)
  }
  if (typeof size === 'string' && size in SIZE_PRESET_WIDTH) {
    return SIZE_PRESET_WIDTH[size as CrystalGlobeSizePreset]
  }
  return SIZE_PRESET_WIDTH.md
}

function resolveMotionClass(motion: CrystalGlobeParticleMotion): string {
  switch (motion) {
    case 'fall':
      return styles.motionFall
    case 'rise':
      return styles.motionRise
    case 'drift':
      return styles.motionDrift
    case 'twinkle':
    default:
      return styles.motionTwinkle
  }
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

export const CrystalGlobeKeepsake: React.FC<CrystalGlobeKeepsakeProps> = ({
  config,
  size = 'md',
  shakeAriaLabel,
  interactive = true,
  showShakeHint = false,
  onShake,
  className,
  'data-testid': testId = 'crystal-globe-keepsake'
}) => {
  const { t } = useTranslation()
  const rawReactId = useId()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [isVisible, setIsVisible] = useState(true)
  const [isDocHidden, setIsDocHidden] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
  )
  const [reducedMotion, setReducedMotion] = useState(readReducedMotion)
  const [shakeCount, setShakeCount] = useState(0)
  const [isShaking, setIsShaking] = useState(false)

  const scene = useMemo(
    () => buildCrystalGlobeScene(config, { idPrefix: `cg_${rawReactId}` }),
    [config, rawReactId]
  )

  useEffect(() => {
    const node = rootRef.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) {
          setIsVisible(entry.isIntersecting)
        }
      },
      { threshold: 0.05 }
    )
    observer.observe(node)
    return () => {
      observer.disconnect()
    }
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const handleVisibility = () => {
      setIsDocHidden(document.visibilityState === 'hidden')
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(media.matches)
    const handleChange = (event: MediaQueryListEvent) => {
      setReducedMotion(event.matches)
    }
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', handleChange)
      return () => media.removeEventListener('change', handleChange)
    }
    media.addListener?.(handleChange)
    return () => media.removeListener?.(handleChange)
  }, [])

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) {
        clearTimeout(settleTimerRef.current)
        settleTimerRef.current = null
      }
    }
  }, [])

  const triggerShake = useCallback(() => {
    if (!interactive) return
    onShake?.()
    if (reducedMotion) return
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current)
    }
    setShakeCount((prev) => prev + 1)
    setIsShaking(true)
    settleTimerRef.current = setTimeout(() => {
      setIsShaking(false)
      settleTimerRef.current = null
    }, scene.shake.settleMs)
  }, [interactive, onShake, reducedMotion, scene.shake.settleMs])

  const isPaused = !isVisible || isDocHidden || reducedMotion
  const widthPx = resolveWidthPx(size)
  const useVariantB = shakeCount % 2 === 1
  const wobbleClass = isShaking ? (useVariantB ? styles.wobbleB : styles.wobbleA) : ''
  const swirlClass = isShaking ? (useVariantB ? styles.swirlB : styles.swirlA) : ''
  const impulseClass = isShaking ? (useVariantB ? styles.impulseB : styles.impulseA) : ''

  const effectiveAriaLabel =
    shakeAriaLabel ?? t('official_cloud.keepsake_crystal_globe_shake_aria', '轻触摇晃水晶球')
  const shakeHintText = t('official_cloud.keepsake_crystal_globe_shake_hint', '轻触摇晃')

  const plaqueMetrics = useMemo(() => {
    if (!scene.plaqueText) return null
    return resolvePlaqueTextMetrics(
      scene.plaqueText,
      scene.plaqueLayout.fontSize,
      scene.plaqueLayout.maxTextWidth
    )
  }, [scene.plaqueLayout.fontSize, scene.plaqueLayout.maxTextWidth, scene.plaqueText])

  const stageStyle = {
    '--cg-fg': scene.palette.fg,
    '--cg-bg': scene.palette.bg,
    '--cg-width': `${widthPx}px`
  } as React.CSSProperties

  const svgContent = (
    <>
      <span className={styles.ambientHalo} aria-hidden />
      <svg
        className={styles.svg}
        viewBox={scene.viewBoxString}
        role="img"
        aria-hidden={interactive ? true : undefined}
        aria-label={interactive ? undefined : effectiveAriaLabel}
      >
        <defs>
          {renderCrystalGlobeGradients(scene.gradients)}
          <clipPath id={scene.sphereClipId}>
            <circle cx={scene.sphere.cx} cy={scene.sphere.cy} r={scene.sphere.r} />
          </clipPath>
        </defs>

        <g className={`${styles.globeRig}${wobbleClass ? ` ${wobbleClass}` : ''}`}>
          {/* 球体内部（按球形裁剪）：深层背景 → 积雪/晶石台座 → 主景+点缀 → 粒子层 */}
          <g clipPath={`url(#${scene.sphereClipId})`}>
            <g data-layer="backdrop">{renderCrystalGlobeShapes(scene.layers.backdrop, 'bg')}</g>
            <g data-layer="floor">{renderCrystalGlobeShapes(scene.layers.floor, 'fl')}</g>
            <g data-layer="scenery">{renderCrystalGlobeShapes(scene.layers.scenery, 'sc')}</g>
            <g
              data-layer="particles"
              className={`${styles.particleSwirl}${swirlClass ? ` ${swirlClass}` : ''}`}
            >
              {scene.layers.particles.map(({ seed, shapes }) => {
                const boostY = seed.motion === 'rise' ? -14 : seed.motion === 'fall' ? -10 : -8
                const particleStyle = {
                  '--cg-dur': `${seed.durationMs}ms`,
                  '--cg-delay': `${-Math.round(seed.phase * seed.durationMs)}ms`,
                  '--cg-travel': `${seed.travel}px`,
                  '--cg-sway': `${seed.sway}px`,
                  '--cg-rot': `${seed.rotate}deg`,
                  '--cg-opacity': String(seed.opacity),
                  '--cg-boost-y': `${boostY}px`
                } as React.CSSProperties
                return (
                  <g
                    key={seed.id}
                    transform={`translate(${scene.sphere.cx + seed.x} ${scene.sphere.cy + seed.y})`}
                  >
                    <g
                      className={`${styles.particleImpulse}${impulseClass ? ` ${impulseClass}` : ''}`}
                      style={particleStyle}
                    >
                      <g
                        className={`${styles.particleMotion} ${resolveMotionClass(seed.motion)}`}
                        style={particleStyle}
                      >
                        {renderCrystalGlobeShapes(shapes, seed.id)}
                      </g>
                    </g>
                  </g>
                )
              })}
            </g>
          </g>

          {/* 玻璃球冠高光带 + 前景色边缘内发光折射环 */}
          <g data-layer="glass">{renderCrystalGlobeShapes(scene.layers.glass, 'gl')}</g>

          {/* 弧形底座 + 铭牌 */}
          <g data-layer="base">
            {renderCrystalGlobeShapes(scene.layers.base, 'bs')}
            {scene.plaqueText && plaqueMetrics ? (
              <text
                className={styles.plaqueText}
                x={scene.plaqueLayout.x}
                y={scene.plaqueLayout.y}
                textAnchor="middle"
                dominantBaseline="central"
                fill={scene.palette.plaqueText}
                fontSize={plaqueMetrics.fontSize}
                textLength={plaqueMetrics.textLength}
                lengthAdjust={plaqueMetrics.textLength ? 'spacingAndGlyphs' : undefined}
                data-testid={`${testId}-plaque-text`}
              >
                {scene.plaqueText}
              </text>
            ) : null}
          </g>
        </g>
      </svg>
    </>
  )

  const rootClasses = [
    styles.root,
    isShaking ? styles.shaking : '',
    isPaused ? styles.paused : '',
    className ?? ''
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      ref={rootRef}
      className={rootClasses}
      style={stageStyle}
      data-testid={testId}
      data-centerpiece={scene.config.innerContent.centerpiece}
      data-particles={scene.config.innerContent.particles}
      data-shaking={isShaking ? 'true' : 'false'}
      data-paused={isPaused ? 'true' : 'false'}
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
    >
      {interactive ? (
        <button
          type="button"
          className={styles.trigger}
          aria-label={effectiveAriaLabel}
          onClick={triggerShake}
          data-testid={`${testId}-trigger`}
        >
          {svgContent}
        </button>
      ) : (
        <div className={styles.staticStage}>{svgContent}</div>
      )}
      {interactive && showShakeHint ? (
        <span className={styles.shakeHint} aria-hidden>
          {shakeHintText}
        </span>
      ) : null}
    </div>
  )
}
