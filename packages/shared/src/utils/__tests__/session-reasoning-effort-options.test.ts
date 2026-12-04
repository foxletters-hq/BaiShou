import { afterEach, describe, expect, it } from 'vitest'
import {
  applyReasoningCatalogPayload,
  resetReasoningCatalogForTests
} from '../reasoning-catalog-store'
import { listSessionReasoningEffortSettings } from '../session-reasoning-effort-options'

describe('listSessionReasoningEffortSettings', () => {
  afterEach(() => {
    resetReasoningCatalogForTests()
  })

  it('should expose DeepSeek Flash product efforts plus Default', () => {
    expect(listSessionReasoningEffortSettings('deepseek-flash', 'deepseek')).toEqual([
      'auto',
      'low',
      'medium',
      'high',
      'max'
    ])
  })

  it('should keep minimal visible for Doubao Seed models even if remote catalog reports none', () => {
    applyReasoningCatalogPayload({
      byProvider: {
        doubao: {
          'doubao-seed-character-260628': { values: ['none', 'low', 'medium', 'high'] }
        }
      },
      byModelId: {
        'doubao-seed-character-260628': { values: ['none', 'low', 'medium', 'high'] }
      }
    })

    expect(listSessionReasoningEffortSettings('doubao-seed-character-260628', 'doubao')).toEqual([
      'auto',
      'minimal',
      'low',
      'medium',
      'high'
    ])
  })

  it('should keep Default only when the model has no effort control', () => {
    expect(listSessionReasoningEffortSettings('deepseek-reasoner', 'deepseek')).toEqual(['auto'])
    expect(listSessionReasoningEffortSettings('')).toEqual(['auto'])
  })
})
