import { PermissionsAndroid, Platform } from 'react-native'
import i18n from 'i18next'
import { saveImageToGalleryAsync } from 'expo-baishou-server'

function getAndroidApiLevel(): number {
  if (Platform.OS !== 'android') return 0
  const ver = typeof Platform.Version === 'number' ? Platform.Version : Number(Platform.Version)
  return Number.isFinite(ver) ? ver : 0
}

function getPermissionRequiredMessage(): string {
  return i18n.t(
    'common.save_to_album_permission_required',
    '保存图片需要存储写入权限，请在系统设置中授权后重试'
  )
}

/**
 * Android 10 (API 29，启用 requestLegacyExternalStorage) 及 Android 9 以下 (API <= 28)
 * 写入公共相册需要 WRITE_EXTERNAL_STORAGE 运行时权限。
 */
export async function ensureAndroidGalleryWritePermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true
  const apiLevel = getAndroidApiLevel()
  if (apiLevel >= 30 || apiLevel <= 0) return true

  const permission = PermissionsAndroid?.PERMISSIONS?.WRITE_EXTERNAL_STORAGE
  if (
    !permission ||
    typeof PermissionsAndroid?.check !== 'function' ||
    typeof PermissionsAndroid?.request !== 'function'
  ) {
    return true
  }

  try {
    if (await PermissionsAndroid.check(permission)) {
      return true
    }
    const result = await PermissionsAndroid.request(permission)
    return result === PermissionsAndroid.RESULTS?.GRANTED
  } catch {
    return false
  }
}

/**
 * 将本地 file://、data:image/*;base64、content:// 或远程图片保存到系统相册（Pictures/BaiShou）。
 */
export async function saveMobileImageToGallery(uri: string): Promise<void> {
  if (!uri || !uri.trim()) {
    throw new Error('Empty image URI')
  }
  if (Platform.OS === 'android') {
    const apiLevel = getAndroidApiLevel()
    const granted = await ensureAndroidGalleryWritePermission()
    if (!granted && apiLevel > 0 && apiLevel <= 28) {
      throw new Error(getPermissionRequiredMessage())
    }
    try {
      await saveImageToGalleryAsync(uri)
      return
    } catch (err) {
      if (!granted && apiLevel === 29) {
        throw new Error(getPermissionRequiredMessage())
      }
      throw err
    }
  }
  throw new Error(`Unsupported mobile platform: ${Platform.OS}`)
}
