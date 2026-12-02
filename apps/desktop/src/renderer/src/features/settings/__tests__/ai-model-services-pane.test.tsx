// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { AiModelServicesPane } from '../components/AiModelServicesPane'

let capturedProvidersProp: Record<string, unknown> | null = null

vi.mock('@baishou/ui', () => ({
  AIModelServicesView: (props: { providers: Record<string, unknown> }) => {
    capturedProvidersProp = props.providers
    return <div data-testid="mock-ai-model-services-view" />
  }
}))

describe('AiModelServicesPane', () => {
  afterEach(() => {
    capturedProvidersProp = null
    cleanup()
  })

  it('normalizes legacy or object-shaped model items into plain string IDs without crashing', () => {
    render(
      <AiModelServicesPane
        settings={{
          providers: [
            {
              id: 'custom-openai',
              name: 'Custom OpenAI',
              type: 'openai',
              isSystem: false,
              isEnabled: true,
              apiKey: 'sk-test-placeholder',
              baseUrl: 'http://127.0.0.1:19000/v1',
              models: [
                'gpt-4o-mini',
                { id: 'text-embedding-3-small', name: 'Embedding', type: 'embedding' },
                { name: 'fallback-name-only' },
                '',
                null
              ],
              enabledModels: [{ id: 'text-embedding-3-small' }],
              defaultDialogueModel: 'gpt-4o-mini',
              sortOrder: 1
            }
          ],
          patchProvider: vi.fn(),
          setProviders: vi.fn()
        }}
      />
    )

    expect(capturedProvidersProp).not.toBeNull()
    const mapped = (
      capturedProvidersProp as Record<string, { models: string[]; enabledModels: string[] }>
    )['custom-openai']
    expect(mapped.models).toEqual(['gpt-4o-mini', 'text-embedding-3-small', 'fallback-name-only'])
    expect(mapped.enabledModels).toEqual(['text-embedding-3-small'])
  })
})
