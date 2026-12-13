import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, Text, StyleSheet, ScrollView, ActivityIndicator } from 'react-native'
import { useRouter, useFocusEffect } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { domainMutationBus } from '@baishou/core-mobile'
import {
  useNativeTheme,
  useNativeToast,
  Input,
  Button,
  CardLinkAction,
  Modal,
  Select,
  modalActionsStyle
} from '@baishou/ui/native'
import { PROVIDER_TYPES, resolveProviderTypeLabel } from '../../../constants/known-ai-providers'
import { AIProviderConfig, parseCustomModelNames, ProviderType } from '@baishou/shared'
import { useBaishou } from '../../../providers/BaishouProvider'
import { ProviderSortableList } from './ProviderSortableList'
import { ProviderBrandIcon } from './ProviderBrandIcon'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import {
  applyProviderOrderFromIds,
  areProviderListItemsEqual,
  buildAndCacheProviderListItems,
  buildProviderListItems,
  computeSortOrderOnEnable,
  effectiveProviderBaseUrl,
  mutateProviderSettings,
  peekProviderListItemsCache,
  peekProviderSettingsCache,
  writeProviderListItemsCache,
  writeProviderSettingsCache,
  type ProviderListItem
} from '../utils/provider-settings'

export const AIServicesSection: React.FC = () => {
  const { t } = useTranslation()
  const router = useRouter()
  const { colors } = useNativeTheme()
  const { services, dbReady } = useBaishou()
  const toast = useNativeToast()
  const loadSeqRef = useRef(0)
  const reorderSeqRef = useRef(0)
  const addingRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const [listItems, setListItems] = useState<ProviderListItem[] | null>(() =>
    peekProviderListItemsCache()
  )
  const [showAddModal, setShowAddModal] = useState(false)
  const [addForm, setAddForm] = useState({
    name: '',
    type: 'openai',
    baseUrl: '',
    modelsText: ''
  })

  const loadListFromDb = useCallback(async () => {
    if (!services || !dbReady) return
    const seq = ++loadSeqRef.current
    try {
      const raw = await services.settingsManager.get<AIProviderConfig[]>('ai_providers')
      const list = Array.isArray(raw) ? raw : []
      if (!mountedRef.current || seq !== loadSeqRef.current) return
      writeProviderSettingsCache(list)
      const items = buildAndCacheProviderListItems(list, t)
      setListItems((prev) => (prev && areProviderListItemsEqual(prev, items) ? prev : items))
    } catch (e) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return
      console.warn('Load providers failed', e)
      setListItems((prev) => prev ?? [])
    }
  }, [services, dbReady, t])

  const syncListOnFocus = useCallback(() => {
    const cachedItems = peekProviderListItemsCache()
    if (cachedItems) {
      setListItems((prev) => (prev === cachedItems ? prev : cachedItems))
      return
    }
    const full = peekProviderSettingsCache()
    if (full) {
      const items = buildAndCacheProviderListItems(full, t)
      setListItems((prev) => (prev && areProviderListItemsEqual(prev, items) ? prev : items))
      return
    }
    void loadListFromDb()
  }, [loadListFromDb, t])

  useFocusEffect(
    useCallback(() => {
      syncListOnFocus()
      if (typeof domainMutationBus?.subscribe !== 'function') return undefined
      const unsubscribe = domainMutationBus.subscribe((event) => {
        if (
          (event.domain === 'vault' && event.action === 'switch') ||
          (event.domain === 'sync' &&
            (event.action === 'complete' || event.action === 'resync-complete'))
        ) {
          void loadListFromDb()
        }
      })
      return () => {
        unsubscribe()
      }
    }, [syncListOnFocus, loadListFromDb])
  )

  const handleReorderProviders = useCallback(
    (orderedItems: ProviderListItem[]) => {
      const withSortOrder = orderedItems.map((item, index) => ({
        ...item,
        sortOrder: index
      }))
      setListItems(withSortOrder)
      writeProviderListItemsCache(withSortOrder)

      if (!services || !dbReady) return

      const seq = ++reorderSeqRef.current
      const orderedIds = withSortOrder.map((p) => p.id)

      void mutateProviderSettings(
        services.settingsManager,
        (current) => applyProviderOrderFromIds(current, orderedIds, withSortOrder),
        { deferredFlush: true }
      ).then(
        (next) => {
          if (!mountedRef.current || seq !== reorderSeqRef.current) return
          loadSeqRef.current += 1
          const items = buildAndCacheProviderListItems(next, t)
          setListItems((prev) => (prev && areProviderListItemsEqual(prev, items) ? prev : items))
        },
        (e) => {
          console.warn('Reorder providers failed', e)
        }
      )
    },
    [services, dbReady, t]
  )

  const handleOpenProvider = useCallback(
    (id: string) => {
      router.push(`/settings/ai-provider/${encodeURIComponent(id)}`)
    },
    [router]
  )

  const handleAddCustomProvider = async () => {
    if (!services || !dbReady || addingRef.current) return
    const name = addForm.name.trim()
    if (!name) {
      toast.showWarning(t('settings.provider_name'))
      return
    }
    addingRef.current = true
    const id = `custom_${Date.now()}`
    const baseUrl = addForm.baseUrl.trim() || effectiveProviderBaseUrl(id, addForm.type, '', '')
    const parsedModels = parseCustomModelNames(addForm.modelsText)
    try {
      const next = await mutateProviderSettings(services.settingsManager, (current) => {
        const currentItems = buildProviderListItems(current, t)
        const newProvider: AIProviderConfig = {
          id,
          name,
          type: addForm.type as ProviderType,
          apiKey: '',
          baseUrl,
          models: parsedModels,
          enabledModels: parsedModels,
          isEnabled: true,
          isSystem: false,
          sortOrder: computeSortOrderOnEnable(currentItems),
          defaultDialogueModel: parsedModels[0] || '',
          defaultNamingModel: ''
        }
        return [...current, newProvider]
      })
      loadSeqRef.current += 1
      const items = buildAndCacheProviderListItems(next, t)
      if (mountedRef.current) {
        setListItems(items)
        setShowAddModal(false)
        setAddForm({ name: '', type: 'openai', baseUrl: '', modelsText: '' })
      }
      router.push(`/settings/ai-provider/${encodeURIComponent(id)}`)
    } catch (e: unknown) {
      toast.showError(
        t('ai_config.save_failed', { message: e instanceof Error ? e.message : String(e) })
      )
    } finally {
      addingRef.current = false
    }
  }

  const footer = useMemo(
    () => (
      <View style={styles.footer}>
        <CardLinkAction onPress={() => setShowAddModal(true)}>
          {t('settings.add_provider')}
        </CardLinkAction>
      </View>
    ),
    [t]
  )

  const typeOptions = useMemo(
    () =>
      PROVIDER_TYPES.map((type) => ({
        label: resolveProviderTypeLabel(type, t),
        value: type,
        leading: <ProviderBrandIcon providerId={type} size={18} />
      })),
    [t]
  )

  if (listItems === null) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="small" color={colors.primary} />
      </View>
    )
  }

  return (
    <View style={styles.root}>
      <ProviderSortableList
        items={listItems}
        onOpen={handleOpenProvider}
        onReorder={handleReorderProviders}
        ListFooterComponent={footer}
      />

      <Modal
        visible={showAddModal}
        title={t('settings.add_provider')}
        onClose={() => setShowAddModal(false)}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.modalForm}
        >
          <Input
            value={addForm.name}
            onChangeText={(name) => setAddForm((f) => ({ ...f, name }))}
            placeholder={t('settings.provider_name')}
          />
          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
            {t('settings.provider_type')}
          </Text>
          <Select
            options={typeOptions}
            value={addForm.type}
            onValueChange={(type) => setAddForm((f) => ({ ...f, type }))}
          />
          <Input
            value={addForm.baseUrl}
            onChangeText={(baseUrl) => setAddForm((f) => ({ ...f, baseUrl }))}
            placeholder="Base URL (optional)"
            autoCapitalize="none"
          />
          <Input
            value={addForm.modelsText}
            onChangeText={(modelsText) => setAddForm((f) => ({ ...f, modelsText }))}
            placeholder={t('agent.provider.add_models_hint', '模型名称，多个用逗号分隔')}
            autoCapitalize="none"
          />
          <View style={modalActionsStyle}>
            <Button size="sm" variant="outlined" onPress={() => setShowAddModal(false)}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" onPress={() => void handleAddCustomProvider()}>
              {t('common.confirm')}
            </Button>
          </View>
        </ScrollView>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: sharedTokens.spacing.xxl
  },
  footer: {
    marginTop: sharedTokens.spacing.sm,
    alignSelf: 'stretch',
    width: '100%'
  },
  fieldLabel: {
    fontSize: mobileTypography.caption.fontSize,
    marginTop: sharedTokens.spacing.xs
  },
  modalForm: {
    gap: sharedTokens.spacing.smPlus
  }
})
