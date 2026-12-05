import {
  WEB_APP_BRAND_ICON_SRC,
  resolveDesktopUserAvatarSrc
} from '@baishou/ui/desktop/user-avatar.util'

export interface SidebarUserAvatarView {
  src: string
  fallbackSrc: string
}

/**
 * 提取用户昵称的首个字素作为备用徽章字符（ASCII 小写字母自动转大写；空昵称回退为 fallbackInitial）
 */
export function extractUserMonogram(
  nickname: string | null | undefined,
  fallbackInitial: string
): string {
  const trimmed = nickname?.trim() ?? ''
  if (!trimmed) {
    return fallbackInitial
  }

  let firstGrapheme = ''
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    const first = segmenter.segment(trimmed)[Symbol.iterator]().next().value
    firstGrapheme = first?.segment ?? ''
  } else {
    firstGrapheme = Array.from(trimmed)[0] ?? ''
  }

  if (!firstGrapheme) {
    return fallbackInitial
  }

  return /^[a-z]$/.test(firstGrapheme) ? firstGrapheme.toUpperCase() : firstGrapheme
}

/**
 * 解析侧边栏左下角用户头像：
 * - 始终与「常规设置 -> 个人资料」(ProfileSettingsCard) 保持一致，直接通过 resolveDesktopUserAvatarSrc 解析本地头像
 *   （支持本地上传 avatars/...、data:...、http(s)://...、local://...、内置预设头像及默认本地头像）；
 * - 当检测到本地头像文件丢失 (avatarFileMissing) 或图片加载异常时，统一回退到 WEB_APP_BRAND_ICON_SRC。
 */
export function resolveSidebarUserAvatar(params: {
  avatarPath?: string | null
  avatarFileMissing?: boolean
}): SidebarUserAvatarView {
  if (params.avatarFileMissing) {
    return {
      src: WEB_APP_BRAND_ICON_SRC,
      fallbackSrc: WEB_APP_BRAND_ICON_SRC
    }
  }

  return {
    src: resolveDesktopUserAvatarSrc(params.avatarPath),
    fallbackSrc: WEB_APP_BRAND_ICON_SRC
  }
}
