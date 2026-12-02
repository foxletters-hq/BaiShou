import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const __dirname = dirname(fileURLToPath(import.meta.url))
const mobileRoot = join(__dirname, '..', '..')
const require = createRequire(import.meta.url)

const plugin = require('../../plugins/withAndroidSqliteVec16Kb.js') as {
  isSqliteVecEnabledInConfig: (cfg: unknown) => boolean
  injectSettingsGradle: (contents: string) => string
  injectProjectBuildGradle: (contents: string) => string
  injectAppBuildGradle: (contents: string) => string
}

describe('withAndroidSqliteVec16Kb config plugin', () => {
  it('detects withSQLiteVecExtension from app.json', () => {
    const appJson = JSON.parse(readFileSync(join(mobileRoot, 'app.json'), 'utf8')) as {
      expo: { plugins?: unknown[] }
    }
    expect(plugin.isSqliteVecEnabledInConfig(appJson.expo)).toBe(true)
    expect(appJson.expo.plugins).toContain('./plugins/withAndroidSqliteVec16Kb.js')
    expect(plugin.isSqliteVecEnabledInConfig({ plugins: ['expo-sqlite'] })).toBe(false)
    expect(
      plugin.isSqliteVecEnabledInConfig({
        plugins: [['expo-sqlite', { withSQLiteVecExtension: false }]]
      })
    ).toBe(false)
  })

  it('idempotently injects settings.gradle, root build.gradle, and app/build.gradle hooks', () => {
    const settingsOnce = plugin.injectSettingsGradle("include ':app'\n")
    expect(settingsOnce).toContain("include ':baishou-sqlite-vec'")
    expect(settingsOnce).toContain('../native/sqlite-vec/android')
    expect(plugin.injectSettingsGradle(settingsOnce)).toBe(settingsOnce)

    const rootOnce = plugin.injectProjectBuildGradle('apply plugin: "expo-root-project"\n')
    expect(rootOnce).toContain("proj.name == 'expo-sqlite'")
    expect(rootOnce).toContain("dir.name != 'vec'")
    expect(plugin.injectProjectBuildGradle(rootOnce)).toBe(rootOnce)

    const appSample =
      'android {}\ndependencies {\n    implementation("com.facebook.react:react-android")\n}\n'
    const appOnce = plugin.injectAppBuildGradle(appSample)
    expect(appOnce).toContain("implementation project(':baishou-sqlite-vec')")
    expect(plugin.injectAppBuildGradle(appOnce)).toBe(appOnce)
  })

  it('configures 16 KB linker page alignment and NEON SIMD in CMakeLists.txt', () => {
    const cmake = readFileSync(join(mobileRoot, 'native/sqlite-vec/CMakeLists.txt'), 'utf8')
    expect(cmake).toContain('PREFIX ""')
    expect(cmake).toContain('OUTPUT_NAME "vec"')
    expect(cmake).toContain('-Wl,-z,max-page-size=16384')
    expect(cmake).toContain('-Wl,-z,common-page-size=16384')
    expect(cmake).toContain('SQLITE_VEC_ENABLE_NEON=1')
  })
})
