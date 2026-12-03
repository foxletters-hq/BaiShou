/* eslint-disable @typescript-eslint/explicit-function-return-type -- Expo config plugin（CommonJS） */
const { withAndroidManifest, AndroidConfig } = require('@expo/config-plugins')
const {
  ensureToolsAvailable,
  getMainApplicationOrThrow
} = require('@expo/config-plugins/build/android/Manifest')

const STORAGE_PERMISSIONS = [
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.MANAGE_EXTERNAL_STORAGE'
]

const STORAGE_SETTINGS_QUERIES = [
  'android.settings.MANAGE_APP_ALL_FILES_ACCESS_PERMISSION',
  'android.settings.MANAGE_ALL_FILES_ACCESS_PERMISSION',
  'android.settings.APPLICATION_DETAILS_SETTINGS'
]

/**
 * 注入外部存储权限、legacy 存储与 largeHeap 标记。
 * 开启 android:largeHeap="true" 可将 Dalvik/ART 堆上限由默认 256MB 提升至 512MB~768MB，
 * 避免挂载含大体积图片对话的旧数据目录时触发原生层 OOM 闪退。
 * @param {Record<string, any>} rawManifest
 */
function ensureStoragePermissionsManifest(rawManifest) {
  const manifest = ensureToolsAvailable(rawManifest)
  AndroidConfig.Permissions.ensurePermissions(manifest, STORAGE_PERMISSIONS)

  const usesPermissions = manifest.manifest['uses-permission']
  if (!Array.isArray(usesPermissions)) {
    manifest.manifest['uses-permission'] = usesPermissions ? [usesPermissions] : []
  }

  const manageEntry = manifest.manifest['uses-permission'].find(
    (entry) => entry.$?.['android:name'] === 'android.permission.MANAGE_EXTERNAL_STORAGE'
  )
  if (manageEntry) {
    manageEntry.$['tools:ignore'] = 'ScopedStorage'
  }

  const application = getMainApplicationOrThrow(manifest)
  application.$['android:requestLegacyExternalStorage'] = 'true'
  application.$['android:largeHeap'] = 'true'

  const queries = manifest.manifest.queries
  const queryList = Array.isArray(queries) ? queries : queries ? [queries] : []
  for (const action of STORAGE_SETTINGS_QUERIES) {
    const exists = queryList.some((q) =>
      (Array.isArray(q.intent) ? q.intent : q.intent ? [q.intent] : []).some((intent) =>
        intent.action?.some?.((a) => a.$?.['android:name'] === action)
      )
    )
    if (!exists) {
      queryList.push({
        intent: [{ action: [{ $: { 'android:name': action } }] }]
      })
    }
  }
  manifest.manifest.queries = queryList

  return manifest
}

/**
 * 强制注入外部存储权限、legacy 存储与 largeHeap 标记。
 * app.json 的 permissions 在已有 android/ 目录时不会自动回写；realme 上若 Manifest
 * 缺少 MANAGE_EXTERNAL_STORAGE，系统「所有文件访问」开关会呈灰色不可点。
 * @param {import('@expo/config-plugins').ExpoConfig} config
 * @returns {import('@expo/config-plugins').ExpoConfig}
 */
function withAndroidStoragePermissions(config) {
  return withAndroidManifest(config, (config) => {
    config.modResults = ensureStoragePermissionsManifest(config.modResults)
    return config
  })
}

withAndroidStoragePermissions.STORAGE_PERMISSIONS = STORAGE_PERMISSIONS
withAndroidStoragePermissions.STORAGE_SETTINGS_QUERIES = STORAGE_SETTINGS_QUERIES
withAndroidStoragePermissions.ensureStoragePermissionsManifest = ensureStoragePermissionsManifest

module.exports = withAndroidStoragePermissions
