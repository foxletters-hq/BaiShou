/* eslint-disable @typescript-eslint/explicit-function-return-type -- Expo config plugin（CommonJS） */
const fs = require('fs')
const path = require('path')
const { withAndroidManifest, withDangerousMod, AndroidConfig } = require('@expo/config-plugins')
const {
  ensureToolsAvailable,
  getMainApplicationOrThrow
} = require('@expo/config-plugins/build/android/Manifest')

const LAN_PERMISSIONS = [
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.CHANGE_WIFI_MULTICAST_STATE',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.NEARBY_WIFI_DEVICES'
]

const NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- 官方域名强制 HTTPS 且仅信任系统根证书；局域网 NAS / 群晖自签证书走 base-config -->
<network-security-config>
  <domain-config cleartextTrafficPermitted="false">
    <domain includeSubdomains="true">foxletters.com</domain>
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </domain-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </base-config>
</network-security-config>
`

/**
 * 收敛 Android 局域网权限并彻底移除录音权限：
 * - ACCESS_FINE_LOCATION 限定 maxSdkVersion="32"（Android 13+ 由 NEARBY_WIFI_DEVICES + neverForLocation 接管）
 * - 显式写入 RECORD_AUDIO tools:node="remove"，阻断第三方音视频库合并麦克风权限
 * @param {Record<string, any>} rawManifest
 */
function ensureLanPermissionsManifest(rawManifest) {
  const manifest = ensureToolsAvailable(rawManifest)
  AndroidConfig.Permissions.ensurePermissions(manifest, LAN_PERMISSIONS)

  const usesPermissions = manifest.manifest['uses-permission']
  if (!Array.isArray(usesPermissions)) {
    manifest.manifest['uses-permission'] = usesPermissions ? [usesPermissions] : []
  }

  const list = manifest.manifest['uses-permission']

  const fineLocation = 'android.permission.ACCESS_FINE_LOCATION'
  const fineEntry = list.find((entry) => entry.$?.['android:name'] === fineLocation)
  if (fineEntry) {
    fineEntry.$['android:maxSdkVersion'] = '32'
  }

  const nearby = 'android.permission.NEARBY_WIFI_DEVICES'
  const nearbyEntry = list.find((entry) => entry.$?.['android:name'] === nearby)
  if (nearbyEntry) {
    nearbyEntry.$['android:usesPermissionFlags'] = 'neverForLocation'
    nearbyEntry.$['tools:targetApi'] = '33'
  }

  const recordAudio = 'android.permission.RECORD_AUDIO'
  const existingRecordAudio = list.find((entry) => entry.$?.['android:name'] === recordAudio)
  if (existingRecordAudio) {
    existingRecordAudio.$ = {
      'android:name': recordAudio,
      'tools:node': 'remove'
    }
  } else {
    list.push({
      $: {
        'android:name': recordAudio,
        'tools:node': 'remove'
      }
    })
  }

  const application = getMainApplicationOrThrow(manifest)
  application.$['android:usesCleartextTraffic'] = 'true'
  application.$['android:networkSecurityConfig'] = '@xml/network_security_config'

  return manifest
}

/**
 * 局域网权限 + 官方域名 HTTPS 锁定 + 局域网 NAS 明文 HTTP / 用户 CA 兼容。
 * @param {import('@expo/config-plugins').ExpoConfig} config
 * @returns {import('@expo/config-plugins').ExpoConfig}
 */
function withAndroidLanPermissions(config) {
  config = withDangerousMod(config, [
    'android',
    async (config) => {
      const xmlDir = path.join(config.modRequest.platformProjectRoot, 'app/src/main/res/xml')
      fs.mkdirSync(xmlDir, { recursive: true })
      fs.writeFileSync(
        path.join(xmlDir, 'network_security_config.xml'),
        NETWORK_SECURITY_CONFIG_XML
      )
      return config
    }
  ])

  return withAndroidManifest(config, (config) => {
    config.modResults = ensureLanPermissionsManifest(config.modResults)
    return config
  })
}

withAndroidLanPermissions.LAN_PERMISSIONS = LAN_PERMISSIONS
withAndroidLanPermissions.NETWORK_SECURITY_CONFIG_XML = NETWORK_SECURITY_CONFIG_XML
withAndroidLanPermissions.ensureLanPermissionsManifest = ensureLanPermissionsManifest

module.exports = withAndroidLanPermissions
