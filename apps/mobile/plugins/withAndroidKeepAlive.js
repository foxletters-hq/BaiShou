/* eslint-disable @typescript-eslint/explicit-function-return-type -- Expo config plugin（CommonJS） */
const { withAndroidManifest, withDangerousMod, AndroidConfig } = require('@expo/config-plugins')
const fs = require('fs')
const path = require('path')

const KEEP_ALIVE_PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.WAKE_LOCK',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'
]

const KEEP_ALIVE_QUERY_PACKAGES = [
  'com.hihonor.systemmanager',
  'com.huawei.systemmanager',
  'com.miui.powerkeeper',
  'com.miui.securitycenter',
  'com.oplus.battery',
  'com.oplus.safecenter',
  'com.coloros.safecenter',
  'com.coloros.oppoguardelf',
  'com.iqoo.powersaving',
  'com.vivo.abe',
  'com.vivo.permissionmanager',
  'com.samsung.android.lool'
]

const KEEP_ALIVE_QUERY_ACTIONS = [
  'android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS',
  'android.settings.APP_NOTIFICATION_SETTINGS'
]

const OKHTTP_KEEPALIVE_BEGIN = '// @generated begin baishou-okhttp-keepalive'
const OKHTTP_KEEPALIVE_END = '// @generated end baishou-okhttp-keepalive'

const OKHTTP_REQUIRED_IMPORTS = [
  'import com.facebook.react.modules.network.OkHttpClientFactory',
  'import com.facebook.react.modules.network.OkHttpClientProvider',
  'import java.net.Inet4Address',
  'import java.net.InetAddress',
  'import okhttp3.Dns',
  'import okhttp3.OkHttpClient',
  'import java.util.concurrent.TimeUnit'
]

const OKHTTP_KEEPALIVE_BLOCK = [
  `    ${OKHTTP_KEEPALIVE_BEGIN}`,
  '    OkHttpClientProvider.setOkHttpClientFactory(',
  '      object : OkHttpClientFactory {',
  '        override fun createNewNetworkModuleClient(): OkHttpClient {',
  '          return OkHttpClientProvider.createClientBuilder(applicationContext)',
  '            .connectTimeout(10, TimeUnit.SECONDS)',
  '            .dns(',
  '              object : Dns {',
  '                override fun lookup(hostname: String): List<InetAddress> {',
  '                  return Dns.SYSTEM.lookup(hostname)',
  '                    .sortedBy { if (it is Inet4Address) 0 else 1 }',
  '                }',
  '              }',
  '            )',
  '            .pingInterval(25, TimeUnit.SECONDS)',
  '            .retryOnConnectionFailure(true)',
  '            .build()',
  '        }',
  '      }',
  '    )',
  `    ${OKHTTP_KEEPALIVE_END}`
].join('\n')

function ensureKeepAliveManifest(manifest) {
  AndroidConfig.Permissions.ensurePermissions(manifest, KEEP_ALIVE_PERMISSIONS)

  const existing = manifest.manifest.queries
  const queryList = Array.isArray(existing) ? [...existing] : existing ? [existing] : []

  for (const pkg of KEEP_ALIVE_QUERY_PACKAGES) {
    const hasPkg = queryList.some((entry) =>
      (Array.isArray(entry.package) ? entry.package : entry.package ? [entry.package] : []).some(
        (p) => p?.$?.['android:name'] === pkg
      )
    )
    if (!hasPkg) {
      queryList.push({
        package: [{ $: { 'android:name': pkg } }]
      })
    }
  }

  for (const action of KEEP_ALIVE_QUERY_ACTIONS) {
    const hasAction = queryList.some((entry) =>
      (Array.isArray(entry.intent) ? entry.intent : entry.intent ? [entry.intent] : []).some(
        (intent) => intent?.action?.some?.((a) => a?.$?.['android:name'] === action)
      )
    )
    if (!hasAction) {
      queryList.push({
        intent: [{ action: [{ $: { 'android:name': action } }] }]
      })
    }
  }

  manifest.manifest.queries = queryList
}

function patchMainApplicationOkHttpKeepAlive(source) {
  let next = source

  for (const importLine of OKHTTP_REQUIRED_IMPORTS) {
    if (!next.includes(importLine)) {
      next = next.replace(/(import android\.app\.Application\r?\n)/, `$1${importLine}\n`)
    }
  }

  const blockRegex = new RegExp(
    `[ \\t]*${OKHTTP_KEEPALIVE_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${OKHTTP_KEEPALIVE_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
  )
  if (blockRegex.test(next)) {
    return next.replace(blockRegex, OKHTTP_KEEPALIVE_BLOCK)
  }

  const superOnCreateRegex = /(override fun onCreate\(\)\s*\{\s*\r?\n\s*super\.onCreate\(\))/
  if (!superOnCreateRegex.test(next)) {
    throw new Error('[withAndroidKeepAlive] 未在 MainApplication.kt 中找到 super.onCreate() 注入点')
  }
  return next.replace(superOnCreateRegex, `$1\n${OKHTTP_KEEPALIVE_BLOCK}`)
}

/**
 * 为 Android 注入后台保活所需的电池优化白名单权限、国产 ROM 后台管理 `<queries>` 声明，
 * 并在 MainApplication 中为 OkHttp 开启 25s HTTP/2 PING 心跳以防止荣耀/移动网络静默断流。
 */
function withAndroidKeepAlive(expoConfig) {
  const withManifest = withAndroidManifest(expoConfig, (config) => {
    ensureKeepAliveManifest(config.modResults)
    return config
  })

  return withDangerousMod(withManifest, [
    'android',
    async (config) => {
      const mainAppPath = path.join(
        config.modRequest.projectRoot,
        'android/app/src/main/java/com/baishou/baishou/MainApplication.kt'
      )
      if (!fs.existsSync(mainAppPath)) return config

      const original = fs.readFileSync(mainAppPath, 'utf8')
      const patched = patchMainApplicationOkHttpKeepAlive(original)
      if (patched !== original) {
        fs.writeFileSync(mainAppPath, patched, 'utf8')
      }
      return config
    }
  ])
}

module.exports = withAndroidKeepAlive
module.exports.ensureKeepAliveManifest = ensureKeepAliveManifest
module.exports.patchMainApplicationOkHttpKeepAlive = patchMainApplicationOkHttpKeepAlive
module.exports.KEEP_ALIVE_PERMISSIONS = KEEP_ALIVE_PERMISSIONS
module.exports.KEEP_ALIVE_QUERY_PACKAGES = KEEP_ALIVE_QUERY_PACKAGES
module.exports.KEEP_ALIVE_QUERY_ACTIONS = KEEP_ALIVE_QUERY_ACTIONS
