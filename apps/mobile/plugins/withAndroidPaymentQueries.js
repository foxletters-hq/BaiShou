/* eslint-disable @typescript-eslint/explicit-function-return-type -- Expo config plugin（CommonJS） */
const { withAndroidManifest } = require('expo/config-plugins')

const PAYMENT_PACKAGES = ['com.tencent.mm', 'com.eg.android.AlipayGphone']
const PAYMENT_SCHEMES = ['weixin', 'alipays']

function ensurePaymentQueries(manifest) {
  const existing = manifest.manifest.queries
  const queryList = Array.isArray(existing) ? [...existing] : existing ? [existing] : []

  for (const pkg of PAYMENT_PACKAGES) {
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

  for (const scheme of PAYMENT_SCHEMES) {
    const hasScheme = queryList.some((entry) =>
      (Array.isArray(entry.intent) ? entry.intent : entry.intent ? [entry.intent] : []).some(
        (intent) => intent?.data?.some?.((d) => d?.$?.['android:scheme'] === scheme)
      )
    )
    if (!hasScheme) {
      queryList.push({
        intent: [
          {
            action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
            data: [{ $: { 'android:scheme': scheme } }]
          }
        ]
      })
    }
  }

  manifest.manifest.queries = queryList
}

/**
 * 为 Android 11+ (API 30+) 注入微信/支付宝包名与 URL Scheme `<queries>` 可见性声明，
 * 避免 `Linking.canOpenURL('alipays://...')` / `Linking.canOpenURL('weixin://...')` 被系统拦截返回 false。
 */
function withAndroidPaymentQueries(expoConfig) {
  return withAndroidManifest(expoConfig, (config) => {
    ensurePaymentQueries(config.modResults)
    return config
  })
}

module.exports = withAndroidPaymentQueries
module.exports.ensurePaymentQueries = ensurePaymentQueries
