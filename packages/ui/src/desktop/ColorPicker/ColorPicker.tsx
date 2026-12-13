import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import './ColorPicker.css'

interface ColorPickerProps {
  value: string
  onChange: (hex: string) => void
  presets?: string[]
}

const DEFAULT_SWATCHES = ['#5BA8F5', '#FF6B6B', '#FFD93D', '#6BCB77', '#4D96FF', '#C77DFF']

export const ColorPicker: React.FC<ColorPickerProps> = ({
  value,
  onChange,
  presets = DEFAULT_SWATCHES
}) => {
  const { t } = useTranslation()
  const [draftHex, setDraftHex] = useState<string | null>(null)
  const activeHex = draftHex ?? value

  const handleCommitDraft = () => {
    if (draftHex && draftHex !== value) {
      onChange(draftHex)
    }
    setDraftHex(null)
  }

  return (
    <div className="color-picker-container">
      <div className="color-presets">
        {presets.map((swatch) => (
          <button
            key={swatch}
            type="button"
            className={`color-preset-btn ${swatch === value ? 'selected' : ''}`}
            style={{ backgroundColor: swatch }}
            onClick={() => {
              setDraftHex(null)
              onChange(swatch)
            }}
            title={swatch}
          />
        ))}
      </div>
      <div className="color-custom">
        <input
          type="color"
          className="color-input"
          value={activeHex}
          title={t('settings.custom_color')}
          onChange={(event) => setDraftHex(event.currentTarget.value)}
          onBlur={handleCommitDraft}
        />
        <span className="color-hex">{activeHex.toUpperCase()}</span>
      </div>
    </div>
  )
}
