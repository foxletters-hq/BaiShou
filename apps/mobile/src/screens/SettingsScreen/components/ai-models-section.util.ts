export interface MobileModelSlotPresentation {
  isEmbeddingLocked: boolean
  isSlotOverridden: boolean
  isFollowingGlobal: boolean
  showStatusRow: boolean
  showInlineFollowingBadge: boolean
  emptyLabelKind: 'following_global' | 'assign_default'
}

export function resolveMobileModelSlotPresentation(params: {
  editScope: 'global' | 'vault'
  forEmbedding: boolean
  isSet: boolean
  hasSlotOverride: boolean
}): MobileModelSlotPresentation {
  const isEmbeddingLocked = params.editScope === 'vault' && params.forEmbedding
  const isSlotOverridden =
    params.editScope === 'vault' && !params.forEmbedding && params.hasSlotOverride
  const isFollowingGlobal = params.editScope === 'vault' && !isEmbeddingLocked && !isSlotOverridden
  return {
    isEmbeddingLocked,
    isSlotOverridden,
    isFollowingGlobal,
    showStatusRow: params.editScope === 'vault' && (isEmbeddingLocked || isSlotOverridden),
    showInlineFollowingBadge: isFollowingGlobal && params.isSet,
    emptyLabelKind: isFollowingGlobal ? 'following_global' : 'assign_default'
  }
}
