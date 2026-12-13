/**
 * 移动端应用版本唯一来源。
 * version.json 只存 semver 数字（如 2.0.0）。
 * 修改后请运行 `pnpm sync` 同步 package.json / app.json。
 */
import { buildNextMarketingVersion } from '@baishou/shared'
import versionManifest from './version.json'

/** 纯 semver，供 expo / package.json */
export const APP_VERSION_NUMBER = versionManifest.version

/** 展示版本：v2.0.0 */
export const APP_VERSION = buildNextMarketingVersion(APP_VERSION_NUMBER)
