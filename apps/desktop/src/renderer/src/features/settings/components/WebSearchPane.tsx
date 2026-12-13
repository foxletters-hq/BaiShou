import React from 'react'
import { normalizeWebSearchConfig } from '@baishou/shared'
import { WebSearchSettingsView } from '@baishou/ui'
import { getDefaultWebSearchConfig } from '@baishou/store'

interface WebSearchPaneProps {
  settings: any
}

export const WebSearchPane: React.FC<WebSearchPaneProps> = ({ settings }) => {
  const webSearchConfig = normalizeWebSearchConfig(
    settings.webSearchConfig ?? getDefaultWebSearchConfig()
  )
  return (
    <div
      className="settings-pane settings-pane-full"
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}
    >
      <WebSearchSettingsView
        searchConfig={webSearchConfig}
        onSearchChange={(config) => settings.setWebSearchConfig(config)}
      />
    </div>
  )
}
