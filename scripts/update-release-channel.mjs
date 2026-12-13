#!/usr/bin/env node
/**
 * 发版 CI 写入 releases/channel.json（各端独立版本与动态签发下载网关入口）。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DOWNLOAD_GATEWAY_BASE_URL,
  RELEASE_ARTIFACTS,
  signedReleaseDownloadUrl
} from './release-constants.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const channelPath = join(root, 'releases/channel.json')

export function buildChannelPlatformEntry({
  platform,
  version,
  tag,
  repo = 'foxletters-hq/BaiShou',
  gatewayBase = DOWNLOAD_GATEWAY_BASE_URL,
  versionCode
}) {
  const githubBase = `https://github.com/${repo}/releases/download/${tag}`
  if (platform === 'android') {
    const artifact = RELEASE_ARTIFACTS.android
    return {
      version,
      ...(versionCode ? { versionCode: Number(versionCode) } : {}),
      tag,
      artifact,
      downloadUrl: signedReleaseDownloadUrl('android', tag, gatewayBase),
      githubDownloadUrl: `${githubBase}/${artifact}`
    }
  }
  if (platform === 'windows') {
    const artifact = RELEASE_ARTIFACTS.windows
    return {
      version,
      tag,
      artifact,
      downloadUrl: signedReleaseDownloadUrl('windows', tag, gatewayBase),
      githubDownloadUrl: `${githubBase}/${artifact}`
    }
  }
  throw new Error(`未知 platform: ${platform}`)
}

function parseArgs(argv = process.argv.slice(2)) {
  const get = (flag) => {
    const i = argv.indexOf(flag)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const platform = get('--platform')
  const version = get('--version')
  const tag = get('--tag')
  const repo = get('--repo') || 'foxletters-hq/BaiShou'
  const gatewayBase = get('--gateway-base') || DOWNLOAD_GATEWAY_BASE_URL
  const versionCode = get('--version-code')
  if (!platform || !version || !tag) {
    console.error(
      '用法: update-release-channel.mjs --platform android|windows --version 2.0.14 --tag v2.0.14 [--version-code 214] [--gateway-base https://sync.foxletters.com/v1/releases/download]'
    )
    process.exit(1)
  }
  return { platform, version, tag, repo, gatewayBase, versionCode }
}

function main() {
  const { platform, version, tag, repo, gatewayBase, versionCode } = parseArgs()
  const channel = JSON.parse(readFileSync(channelPath, 'utf8'))
  channel[platform] = buildChannelPlatformEntry({
    platform,
    version,
    tag,
    repo,
    gatewayBase,
    versionCode
  })
  channel.updatedAt = new Date().toISOString()
  writeFileSync(channelPath, `${JSON.stringify(channel, null, 2)}\n`)
  console.log(`[update-release-channel] ${platform} -> ${version} (${tag})`)
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main()
}
