/** 计算贴纸管理弹窗三列自适应列宽，消除右侧留白 */
export function computeStickerGridTileWidth(
  containerWidth: number,
  gap: number
): number | undefined {
  if (containerWidth <= 0) return undefined
  return Math.max(76, Math.floor((containerWidth - gap * 2) / 3))
}
