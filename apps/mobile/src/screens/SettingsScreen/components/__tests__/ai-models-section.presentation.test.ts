import { describe, expect, it } from 'vitest'
import { resolveMobileModelSlotPresentation } from '../ai-models-section.util'

describe('resolveMobileModelSlotPresentation', () => {
  it('uses assign_default placeholder and hides status row in global scope', () => {
    expect(
      resolveMobileModelSlotPresentation({
        editScope: 'global',
        forEmbedding: false,
        isSet: false,
        hasSlotOverride: false
      })
    ).toEqual({
      isEmbeddingLocked: false,
      isSlotOverridden: false,
      isFollowingGlobal: false,
      showStatusRow: false,
      showInlineFollowingBadge: false,
      emptyLabelKind: 'assign_default'
    })
  })

  it('fills following_global into empty selector and hides bottom status row when inherited slot is unset', () => {
    expect(
      resolveMobileModelSlotPresentation({
        editScope: 'vault',
        forEmbedding: false,
        isSet: false,
        hasSlotOverride: false
      })
    ).toEqual({
      isEmbeddingLocked: false,
      isSlotOverridden: false,
      isFollowingGlobal: true,
      showStatusRow: false,
      showInlineFollowingBadge: false,
      emptyLabelKind: 'following_global'
    })
  })

  it('shows inline following badge inside selector and hides bottom status row when inherited slot has a global model', () => {
    expect(
      resolveMobileModelSlotPresentation({
        editScope: 'vault',
        forEmbedding: false,
        isSet: true,
        hasSlotOverride: false
      })
    ).toEqual({
      isEmbeddingLocked: false,
      isSlotOverridden: false,
      isFollowingGlobal: true,
      showStatusRow: false,
      showInlineFollowingBadge: true,
      emptyLabelKind: 'following_global'
    })
  })

  it('keeps bottom status row and omits inline following badge when vault overrides the slot', () => {
    expect(
      resolveMobileModelSlotPresentation({
        editScope: 'vault',
        forEmbedding: false,
        isSet: true,
        hasSlotOverride: true
      })
    ).toEqual({
      isEmbeddingLocked: false,
      isSlotOverridden: true,
      isFollowingGlobal: false,
      showStatusRow: true,
      showInlineFollowingBadge: false,
      emptyLabelKind: 'assign_default'
    })
  })

  it('keeps bottom status row for global-only embedding slot in vault scope', () => {
    expect(
      resolveMobileModelSlotPresentation({
        editScope: 'vault',
        forEmbedding: true,
        isSet: false,
        hasSlotOverride: false
      })
    ).toEqual({
      isEmbeddingLocked: true,
      isSlotOverridden: false,
      isFollowingGlobal: false,
      showStatusRow: true,
      showInlineFollowingBadge: false,
      emptyLabelKind: 'assign_default'
    })
  })
})
