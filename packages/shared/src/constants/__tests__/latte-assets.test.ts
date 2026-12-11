import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  LATTE_BANNER_IMAGE_PATH,
  LATTE_CHIBI_IMAGE_PATH
} from '../latte-default-assistant.constants'

describe('latte shared assets', () => {
  it('should keep the chibi portrait in shared images for desktop and mobile', () => {
    expect(LATTE_CHIBI_IMAGE_PATH).toBe('assets/images/latte-chibi.png')
    const file = join(
      dirname(fileURLToPath(import.meta.url)),
      '../../../assets/images/latte-chibi.png'
    )
    expect(existsSync(file)).toBe(true)
    const bytes = readFileSync(file)
    expect(bytes.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    )
    // IHDR 颜色类型 6 = RGBA，避免再被存成不带透明通道的 JPEG
    expect(bytes[25]).toBe(6)
  })

  it('should provide a compressed JPEG main banner in shared images for desktop and mobile', () => {
    expect(LATTE_BANNER_IMAGE_PATH).toBe('assets/images/latte-banner-main.jpg')
    const file = join(
      dirname(fileURLToPath(import.meta.url)),
      '../../../assets/images/latte-banner-main.jpg'
    )
    expect(existsSync(file)).toBe(true)
    const bytes = readFileSync(file)
    // JPEG SOI 魔数 FF D8 FF
    expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]))
    // 压缩后体积控制在 512 KB 以内，避免安装包白增数 MB
    expect(bytes.byteLength).toBeLessThan(512 * 1024)
  })
})
