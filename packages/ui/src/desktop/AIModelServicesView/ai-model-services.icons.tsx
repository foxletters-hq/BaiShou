import React from 'react'
import styles from './AIModelServicesView.module.css'
import modalStyles from './AIModelServicesModals.module.css'
import { BASE_KNOWN_PROVIDERS_CONFIG } from './ai-model-services.constants'
import { getProviderIcon } from '../../utils/provider-icons'
import { Cloud } from 'lucide-react'

export function renderProviderIcon(iconUrl?: string) {
  return iconUrl ? (
    <img src={iconUrl} alt="icon" className={styles.providerIconImage} />
  ) : (
    <Cloud className={styles.providerIconFallback} />
  )
}

export function renderProviderTypeIcon(typeId: string, isDark = false) {
  const normalizedId = typeId === 'openai-responses' || typeId === 'openai-chat' ? 'openai' : typeId
  const meta = BASE_KNOWN_PROVIDERS_CONFIG.find((p) => p.id === normalizedId)
  const iconUrl = meta ? getProviderIcon(meta.id, isDark) : getProviderIcon(normalizedId, isDark)
  return iconUrl ? (
    <img src={iconUrl} className={modalStyles.modalTypeIcon} alt="" />
  ) : (
    <Cloud className={modalStyles.modalTypeFallback} />
  )
}
