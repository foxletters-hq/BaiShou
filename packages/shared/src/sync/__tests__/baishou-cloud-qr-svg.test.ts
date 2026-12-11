import { describe, expect, it } from 'vitest'
import { buildQrCodeSvgData, encodeQrMatrix, renderQrSvg } from '../../index'

describe('BaiShou Cloud Zero-Dependency QR SVG Generator', () => {
  it('generates valid SVG markup and finder patterns for WeChat & Alipay checkout URLs', () => {
    const wechatUrl = 'weixin://wxpay/bizpayurl?pr=bs20261111demo'
    const matrix = encodeQrMatrix(wechatUrl)
    expect(matrix.size).toBe(matrix.version * 4 + 17)
    // Top-left 7x7 finder corners must be dark
    expect(matrix.modules[0]![0]).toBe(true)
    expect(matrix.modules[0]![6]).toBe(true)
    expect(matrix.modules[6]![0]).toBe(true)
    expect(matrix.modules[3]![3]).toBe(true)

    const alipayData = buildQrCodeSvgData('https://qr.alipay.com/bax0123456789abcdef', {
      pixelSize: 200,
      margin: 2
    })
    expect(alipayData.pixelSize).toBe(200)
    expect(alipayData.viewSize).toBe(alipayData.size + 4)
    expect(alipayData.pathData.length).toBeGreaterThan(50)

    const svg = renderQrSvg(wechatUrl)
    expect(svg).toContain('<svg ')
    expect(svg).toContain('<path d="M')
    expect(svg).toContain('</svg>')
  })

  it('rejects payloads exceeding Version 10 UTF-8 capacity', () => {
    expect(() => encodeQrMatrix('x'.repeat(300))).toThrow(/超出容量上限/)
  })
})
