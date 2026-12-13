import React from 'react'
import { filterProvidersForModelSwitcher } from '@baishou/shared'
import { ModelSwitcherPopup } from '../ModelSwitcherPopup'

interface AssistantModelPickerProps {
  isOpen: boolean
  pickerProviders: any[]
  providerId?: string
  modelId?: string
  onSelect: (providerId: string, modelId: string) => void
  onClose: () => void
}

export const AssistantModelPicker: React.FC<AssistantModelPickerProps> = ({
  isOpen,
  pickerProviders,
  providerId,
  modelId,
  onSelect,
  onClose
}) => {
  if (!isOpen) return null

  return (
    <ModelSwitcherPopup
      providers={filterProvidersForModelSwitcher(pickerProviders || [], 'dialogue').map((p) => ({
        id: p.id,
        name: p.name || p.id,
        type: p.type || 'custom',
        models: p.models || [],
        enabledModels: p.enabledModels || []
      }))}
      currentProviderId={providerId || ''}
      currentModelId={modelId || ''}
      onSelect={onSelect}
      onClose={onClose}
    />
  )
}
