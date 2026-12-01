/* eslint-disable @typescript-eslint/explicit-function-return-type -- Expo config plugin（CommonJS） */
const {
  withAppBuildGradle,
  withProjectBuildGradle,
  withSettingsGradle
} = require('expo/config-plugins')

const SETTINGS_MARKER = '// @generated begin baishou-sqlite-vec-16kb'
const PROJECT_MARKER = '// @generated begin baishou-sqlite-vec-16kb-strip-prebuilt'
const APP_DEP_MARKER = '// @generated begin baishou-sqlite-vec-16kb-dep'

function isSqliteVecEnabledInConfig(expoConfig) {
  const plugins = expoConfig?.plugins
  if (!Array.isArray(plugins)) return false
  for (const plugin of plugins) {
    if (Array.isArray(plugin) && plugin[0] === 'expo-sqlite') {
      const props = plugin[1] || {}
      return Boolean(props.withSQLiteVecExtension || props.android?.withSQLiteVecExtension)
    }
  }
  return false
}

function injectSettingsGradle(contents) {
  if (contents.includes(SETTINGS_MARKER)) return contents
  const block = [
    '',
    SETTINGS_MARKER,
    "include ':baishou-sqlite-vec'",
    "project(':baishou-sqlite-vec').projectDir = new File(rootDir, '../native/sqlite-vec/android')",
    '// @generated end baishou-sqlite-vec-16kb',
    ''
  ].join('\n')
  return `${contents.trimEnd()}\n${block}`
}

function injectProjectBuildGradle(contents) {
  if (contents.includes(PROJECT_MARKER)) return contents
  const block = [
    '',
    PROJECT_MARKER,
    'gradle.afterProject { proj ->',
    "  if (proj.name == 'expo-sqlite' && proj.hasProperty('android')) {",
    '    def jniLibs = proj.android.sourceSets.main.jniLibs',
    "    jniLibs.srcDirs = jniLibs.srcDirs.findAll { dir -> dir.name != 'vec' }",
    '  }',
    '}',
    '// @generated end baishou-sqlite-vec-16kb-strip-prebuilt',
    ''
  ].join('\n')
  return `${contents.trimEnd()}\n${block}`
}

function injectAppBuildGradle(contents) {
  if (contents.includes(APP_DEP_MARKER)) return contents
  const depAnchor = /(^dependencies\s*\{)/m
  if (!depAnchor.test(contents)) {
    throw new Error('[withAndroidSqliteVec16Kb] 未在 app/build.gradle 中找到 dependencies { 注入点')
  }
  return contents.replace(
    depAnchor,
    [
      '$1',
      `    ${APP_DEP_MARKER}`,
      "    implementation project(':baishou-sqlite-vec')",
      '    // @generated end baishou-sqlite-vec-16kb-dep'
    ].join('\n')
  )
}

/**
 * 用从官方 sqlite-vec 源码编译的 16 KB 页面对齐（含 ARM64 NEON 加速）vec.so
 * 替换 expo-sqlite 预置的旧版 4 KB 对齐 vec.so。
 */
function withAndroidSqliteVec16Kb(expoConfig) {
  if (!isSqliteVecEnabledInConfig(expoConfig)) {
    return expoConfig
  }

  let config = withSettingsGradle(expoConfig, (c) => {
    c.modResults.contents = injectSettingsGradle(c.modResults.contents)
    return c
  })

  config = withProjectBuildGradle(config, (c) => {
    c.modResults.contents = injectProjectBuildGradle(c.modResults.contents)
    return c
  })

  config = withAppBuildGradle(config, (c) => {
    c.modResults.contents = injectAppBuildGradle(c.modResults.contents)
    return c
  })

  return config
}

module.exports = withAndroidSqliteVec16Kb
module.exports.isSqliteVecEnabledInConfig = isSqliteVecEnabledInConfig
module.exports.injectSettingsGradle = injectSettingsGradle
module.exports.injectProjectBuildGradle = injectProjectBuildGradle
module.exports.injectAppBuildGradle = injectAppBuildGradle
