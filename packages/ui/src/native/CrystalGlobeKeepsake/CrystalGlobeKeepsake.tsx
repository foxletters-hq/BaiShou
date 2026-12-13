import React, { useCallback, useId, useMemo } from 'react'
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import Animated from 'react-native-reanimated'
import Svg, { Circle, ClipPath, Defs, G } from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import type { KeepsakeVisualConfig } from '@baishou/shared'
import {
  buildCrystalGlobeScene,
  type CrystalGlobeGradient,
  type CrystalGlobeParticleInstance
} from '../../shared/crystal-globe'
import {
  collectReferencedGradientIds,
  computeCrystalGlobePlaqueFontSize,
  splitCrystalGlobeParticles
} from './crystal-globe-motion.utils'
import { renderCrystalGlobeGradients, renderCrystalGlobeShapes } from './CrystalGlobeSvgPrimitives'
import { useCrystalGlobeMotion } from './useCrystalGlobeMotion'

const DEFAULT_GLOBE_WIDTH = 180
const MIN_GLOBE_WIDTH = 72

export interface NativeCrystalGlobeKeepsakeProps {
  /** 水晶球信物配置（支持未归一化原始对象，内部按共享契约兜底，永不抛错）。 */
  config: KeepsakeVisualConfig | unknown
  /** 渲染宽度（dp），高度按共享画布比例 `300 / 240` 自动等比缩放；默认 `180`。 */
  size?: number
  /** 是否允许轻点触发一次「轻晃」阻尼动画与粒子加速；默认 `true`。 */
  interactive?: boolean
  /** 显式暂停空闲粒子动画（如屏幕失焦、弹窗不可见或不在当前页签时传入 `true`）。 */
  paused?: boolean
  /** 无障碍朗读标签；缺省使用四语种「轻触摇晃水晶球」。 */
  accessibilityLabel?: string
  /** 轻点触发轻晃后的回调。 */
  onShake?: () => void
  style?: StyleProp<ViewStyle>
  testID?: string
}

interface ParticleSvgLayerProps {
  radius: number
  particles: readonly CrystalGlobeParticleInstance[]
  gradients: readonly CrystalGlobeGradient[]
  layerKey: string
}

const ParticleSvgLayer = React.memo(function ParticleSvgLayer({
  radius,
  particles,
  gradients,
  layerKey
}: ParticleSvgLayerProps) {
  if (particles.length === 0) return null
  const diameter = radius * 2
  return (
    <Svg
      width="100%"
      height="100%"
      viewBox={`${-radius} ${-radius} ${diameter} ${diameter}`}
      pointerEvents="none"
    >
      {gradients.length > 0 ? <Defs>{renderCrystalGlobeGradients(gradients)}</Defs> : null}
      {particles.map(({ seed, shapes }) => (
        <G
          key={seed.id}
          opacity={seed.opacity}
          transform={`translate(${seed.x} ${seed.y}) rotate(${seed.rotate})`}
        >
          {renderCrystalGlobeShapes(shapes, `${layerKey}-${seed.id}`)}
        </G>
      ))}
    </Svg>
  )
})

export const CrystalGlobeKeepsake: React.FC<NativeCrystalGlobeKeepsakeProps> = ({
  config,
  size = DEFAULT_GLOBE_WIDTH,
  interactive = true,
  paused = false,
  accessibilityLabel,
  onShake,
  style,
  testID = 'crystal-globe-keepsake'
}) => {
  const { t } = useTranslation()
  const rawId = useId()
  const idPrefix = useMemo(() => `cg_${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`, [rawId])

  const scene = useMemo(() => buildCrystalGlobeScene(config, { idPrefix }), [config, idPrefix])

  const width =
    Number.isFinite(size) && size > 0 ? Math.max(MIN_GLOBE_WIDTH, size) : DEFAULT_GLOBE_WIDTH
  const scale = width / scene.viewBox.width
  const height = Math.round(scene.viewBox.height * scale)

  const sphereDiameter = scene.sphere.r * 2 * scale
  const sphereLeft = (scene.sphere.cx - scene.sphere.r) * scale
  const sphereTop = (scene.sphere.cy - scene.sphere.r) * scale
  const sphereRadiusPx = scene.sphere.r * scale
  const pivotOffsetY = (scene.shake.pivot.y - scene.viewBox.height / 2) * scale

  const { backGradients, frontGradients } = useMemo(() => {
    const backIds = collectReferencedGradientIds([
      ...scene.layers.backdrop,
      ...scene.layers.floor,
      ...scene.layers.scenery
    ])
    const frontIds = collectReferencedGradientIds([...scene.layers.glass, ...scene.layers.base])
    return {
      backGradients: scene.gradients.filter((grad) => backIds.has(grad.id)),
      frontGradients: scene.gradients.filter((grad) => frontIds.has(grad.id))
    }
  }, [scene])

  const particleLayers = useMemo(
    () => splitCrystalGlobeParticles(scene.layers.particles),
    [scene.layers.particles]
  )

  const { shake, assemblyStyle, frontParticlesStyle, backParticlesStyle } = useCrystalGlobeMotion({
    particles: scene.config.innerContent.particles,
    pivotOffsetY,
    sphereDiameter,
    paused
  })

  const handlePress = useCallback(() => {
    if (!interactive) return
    shake()
    onShake?.()
  }, [interactive, shake, onShake])

  const defaultAriaLabel = t('official_cloud.keepsake_crystal_globe_shake_aria', '轻触摇晃水晶球')
  const resolvedAriaLabel =
    accessibilityLabel ??
    (scene.plaqueText ? `${defaultAriaLabel} · ${scene.plaqueText}` : defaultAriaLabel)

  const plaqueLayout = scene.plaqueLayout
  const plaqueFontSize = scene.plaqueText
    ? computeCrystalGlobePlaqueFontSize(scene.plaqueText, plaqueLayout, scale)
    : 0

  return (
    <Pressable
      testID={testID}
      disabled={!interactive}
      onPress={handlePress}
      accessibilityRole={interactive ? 'button' : 'image'}
      accessibilityLabel={resolvedAriaLabel}
      style={({ pressed }) => [
        styles.root,
        { width, height },
        interactive && pressed ? styles.pressed : null,
        style
      ]}
    >
      <Animated.View style={[styles.assembly, { width, height }, assemblyStyle]}>
        {/* 第 1~3 层：球体背景渐变 → 球底积雪/晶石台座 → 主景物 + 伴生点缀（球形裁剪内） */}
        <Svg width={width} height={height} viewBox={scene.viewBoxString} pointerEvents="none">
          <Defs>
            {renderCrystalGlobeGradients(backGradients)}
            <ClipPath id={scene.sphereClipId}>
              <Circle cx={scene.sphere.cx} cy={scene.sphere.cy} r={scene.sphere.r} />
            </ClipPath>
          </Defs>
          <G clipPath={`url(#${scene.sphereClipId})`}>
            {renderCrystalGlobeShapes(scene.layers.backdrop, `${idPrefix}-bg`)}
            {renderCrystalGlobeShapes(scene.layers.floor, `${idPrefix}-fl`)}
            {renderCrystalGlobeShapes(scene.layers.scenery, `${idPrefix}-sc`)}
          </G>
        </Svg>

        {/* 第 4 层：前后两层粒子，通过圆形裁剪容器与纯 GPU Reanimated 变换驱动 */}
        <View
          pointerEvents="none"
          testID={`${testID}-particles`}
          style={[
            styles.particleViewport,
            {
              left: sphereLeft,
              top: sphereTop,
              width: sphereDiameter,
              height: sphereDiameter,
              borderRadius: sphereRadiusPx
            }
          ]}
        >
          <Animated.View style={[StyleSheet.absoluteFill, backParticlesStyle]}>
            <ParticleSvgLayer
              radius={scene.sphere.r}
              particles={particleLayers.back}
              gradients={scene.particleGradients}
              layerKey={`${idPrefix}-pb`}
            />
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, frontParticlesStyle]}>
            <ParticleSvgLayer
              radius={scene.sphere.r}
              particles={particleLayers.front}
              gradients={scene.particleGradients}
              layerKey={`${idPrefix}-pf`}
            />
          </Animated.View>
        </View>

        {/* 第 5~6 层：玻璃球冠弧形高光带 + 前景色内发光折射环 → 弧形底座 + 铭牌框 */}
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width={width} height={height} viewBox={scene.viewBoxString} pointerEvents="none">
            {frontGradients.length > 0 ? (
              <Defs>{renderCrystalGlobeGradients(frontGradients)}</Defs>
            ) : null}
            {renderCrystalGlobeShapes(scene.layers.glass, `${idPrefix}-gl`)}
            {renderCrystalGlobeShapes(scene.layers.base, `${idPrefix}-bs`)}
          </Svg>
        </View>

        {/* 第 6 层铭牌短字：精准居中覆盖在底座铭牌框内，左右避开铆钉并自适应缩放 */}
        {scene.plaqueText ? (
          <View
            pointerEvents="none"
            style={[
              styles.plaqueOverlay,
              {
                left: (plaqueLayout.x - plaqueLayout.width / 2) * scale,
                top: (plaqueLayout.y - plaqueLayout.height / 2) * scale,
                width: plaqueLayout.width * scale,
                height: plaqueLayout.height * scale,
                paddingHorizontal: 8 * scale
              }
            ]}
          >
            <Text
              testID={`${testID}-plaque`}
              allowFontScaling={false}
              numberOfLines={1}
              ellipsizeMode="tail"
              adjustsFontSizeToFit
              minimumFontScale={0.55}
              style={[
                styles.plaqueText,
                {
                  color: scene.palette.plaqueText,
                  fontSize: plaqueFontSize,
                  letterSpacing: plaqueLayout.letterSpacing * scale
                }
              ]}
            >
              {scene.plaqueText}
            </Text>
          </View>
        ) : null}
      </Animated.View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    justifyContent: 'center'
  },
  pressed: {
    opacity: 0.95
  },
  assembly: {
    position: 'relative'
  },
  particleViewport: {
    position: 'absolute',
    overflow: 'hidden'
  },
  plaqueOverlay: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center'
  },
  plaqueText: {
    fontWeight: '600',
    textAlign: 'center',
    includeFontPadding: false
  }
})
