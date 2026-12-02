import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

interface MobilePackageJson {
  reanimated?: {
    staticFeatureFlags?: Record<string, boolean>
  }
}

describe('Reanimated 4.3+ settled-render static feature flag guard', () => {
  it('disables FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS in apps/mobile/package.json to prevent composer dock snapping back to stale keyboard offset', () => {
    const pkgPath = resolve(__dirname, '../../../package.json')
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as MobilePackageJson

    expect(pkg.reanimated?.staticFeatureFlags?.FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS).toBe(
      false
    )
  })
})
