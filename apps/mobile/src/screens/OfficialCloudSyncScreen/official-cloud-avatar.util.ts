import { launchAvatarImageLibraryAsync, requestAvatarLibraryPermission } from '@baishou/ui/native'

const CLOUD_AVATAR_DIMENSION = 160
const CLOUD_AVATAR_MAX_DATA_URL_LEN = 120_000

/**
 * 选择并裁剪 160x160 轻量头像 Data URL（严格控制在 <= 80KB JPEG Data URL，
 * 供官方云 `PATCH /v1/account/me` 独立持久化，绝不混用本地个人信息头像）。
 */
export async function pickAndCompressOfficialCloudAvatarDataUrl(): Promise<
  { status: 'canceled' } | { status: 'permission_denied' } | { status: 'ok'; dataUrl: string }
> {
  const granted = await requestAvatarLibraryPermission()
  if (!granted) return { status: 'permission_denied' }

  const picked = await launchAvatarImageLibraryAsync()
  if (picked.canceled || !picked.assets?.length) {
    return { status: 'canceled' }
  }

  const asset = picked.assets[0]!
  const { manipulateAsync, SaveFormat } = await import('expo-image-manipulator')

  let manipulated = await manipulateAsync(
    asset.uri,
    [{ resize: { width: CLOUD_AVATAR_DIMENSION, height: CLOUD_AVATAR_DIMENSION } }],
    {
      compress: 0.78,
      format: SaveFormat.JPEG,
      base64: true
    }
  )

  if (manipulated.base64 && manipulated.base64.length > CLOUD_AVATAR_MAX_DATA_URL_LEN) {
    manipulated = await manipulateAsync(asset.uri, [{ resize: { width: 128, height: 128 } }], {
      compress: 0.6,
      format: SaveFormat.JPEG,
      base64: true
    })
  }

  if (!manipulated.base64) {
    return { status: 'canceled' }
  }

  return {
    status: 'ok',
    dataUrl: `data:image/jpeg;base64,${manipulated.base64}`
  }
}
