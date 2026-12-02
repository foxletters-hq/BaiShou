import React, { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getBaiShouCloudEmailSuggestions } from '@baishou/shared'
import { Input } from '@baishou/ui'
import loginStyles from './OfficialCloudLogin.module.css'

export interface OfficialCloudEmailInputProps {
  value: string
  onChange: (nextValue: string) => void
  placeholder?: string
  ariaLabel?: string
}

export const OfficialCloudEmailInput: React.FC<OfficialCloudEmailInputProps> = ({
  value,
  onChange,
  placeholder,
  ariaLabel
}) => {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  const suggestions = useMemo(
    () => (open ? getBaiShouCloudEmailSuggestions(value) : []),
    [open, value]
  )

  const safeIndex =
    suggestions.length > 0 ? Math.min(Math.max(0, activeIndex), suggestions.length - 1) : 0

  const selectCandidate = (candidate: string) => {
    onChange(candidate)
    setOpen(false)
    setActiveIndex(0)
    requestAnimationFrame(() => {
      inputRef.current?.focus()
    })
  }

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value
    onChange(next)
    const nextList = getBaiShouCloudEmailSuggestions(next)
    setOpen(nextList.length > 0)
    setActiveIndex(0)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (suggestions.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => (prev + 1) % suggestions.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length)
    } else if (e.key === 'Enter') {
      const target = suggestions[safeIndex]
      if (target) {
        e.preventDefault()
        selectCandidate(target)
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
    }
  }

  return (
    <div className={loginStyles.emailFieldWrap}>
      <Input
        ref={inputRef}
        fieldSize="small"
        inputClassName={loginStyles.authInput}
        type="text"
        inputMode="email"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={handleInputChange}
        onFocus={() => {
          if (getBaiShouCloudEmailSuggestions(value).length > 0) {
            setOpen(true)
          }
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        aria-autocomplete="list"
        aria-expanded={suggestions.length > 0}
        data-testid="official-cloud-email-input"
      />

      {suggestions.length > 0 && (
        <div
          role="listbox"
          aria-label={t('official_cloud.email_suffix_list_label', '常用邮箱后缀候选')}
          className={loginStyles.emailSuggestPopup}
          data-testid="official-cloud-email-suggestions"
        >
          {suggestions.map((candidate, idx) => {
            const atPos = candidate.lastIndexOf('@')
            const localPart = atPos >= 0 ? candidate.slice(0, atPos) : candidate
            const domainPart = atPos >= 0 ? candidate.slice(atPos) : ''
            const isActive = idx === safeIndex
            return (
              <button
                key={candidate}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`${loginStyles.emailSuggestItem}${
                  isActive ? ` ${loginStyles.emailSuggestItemActive}` : ''
                }`}
                onMouseEnter={() => setActiveIndex(idx)}
                onMouseDown={(ev) => {
                  ev.preventDefault()
                  selectCandidate(candidate)
                }}
              >
                <span className={loginStyles.emailSuggestLocal}>{localPart}</span>
                <span className={loginStyles.emailSuggestDomain}>{domainPart}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
