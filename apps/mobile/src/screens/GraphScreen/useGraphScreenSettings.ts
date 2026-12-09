import { useCallback, useEffect, useState } from 'react'
import {
  GRAPH_APPEARANCE_DEFAULTS,
  GRAPH_APPEARANCE_STORAGE_KEY,
  GRAPH_FORCE_DEFAULTS,
  GRAPH_FORCE_STORAGE_KEY,
  GRAPH_MONTH_RANGE_STORAGE_KEY,
  GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY,
  GRAPH_VIEW_MAX_NODES_DEFAULT,
  GRAPH_VIEW_MAX_NODES_STORAGE_KEY,
  clampGraphAppearanceSettings,
  clampGraphForceSettings,
  clampGraphMonthRange,
  clampGraphViewMaxNodes,
  defaultGraphMonthRange,
  getUserProfileFromSettings,
  isGraphAwakenProfileComplete,
  loadGraphForceSettings,
  normalizeGraphAwakenNickname,
  parseGraphViewMaxNodes,
  saveGraphAppearanceSettings,
  saveGraphForceSettings,
  saveGraphViewMaxNodes,
  saveUserProfileToSettings,
  type GraphAppearanceSettings,
  type GraphFocusDepth,
  type GraphForceSettings,
  type GraphMonthRange,
  type UserGender,
  type UserProfile,
  validateGraphAwakenForm
} from '@baishou/shared'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { getAgentDbRuntime } from '@/src/services/mobile-agent-db-runtime-ref'
import {
  mobileGetNode,
  mobileGetView,
  syncMobileSelfPersonNodeOnRename
} from '@/src/services/mobile-graph.service'
import { loadAgentUserProfileFromSettings } from '@/src/lib/agent-user-profile.util'
import {
  notifyUserProfileRefresh,
  subscribeUserProfileRefresh
} from '../../lib/user-profile-refresh-signal'
import { notifyAgentProfileRefresh } from '../SettingsScreen/components/settings-account-profile.util'
import type { SettingsProfileSavePayload } from '../SettingsScreen/components/SettingsProfileModal'
import {
  loadMobileGraphAwakenSelfName,
  saveMobileGraphAwakenProfile
} from '../DiaryScreen/ensure-graph-self-name'
import {
  GRAPH_FILTER_NODE_TYPES,
  isGraphCanvasFilterActive,
  isGraphTypeFilterActive,
  toggleGraphNodeTypeFilter
} from './graph-screen-display.util'
import { graphProfileFormFromAwaken } from './graph-screen-derive.util'
import { viewDepthFor } from './graph-screen-view.util'
import type { GraphScreenSettingsSection, GraphScreenTranslateFn } from './graph-screen.types'

type SettingsDeps = {
  t: GraphScreenTranslateFn
  toast: { showSuccess: (message: string) => void; showError: (message: string) => void }
  services: {
    settingsManager: unknown
    pathService: unknown
    fileSystem: unknown
  } | null
  dbReady: boolean
  vaultId: string
  vaultName: string
  setStatus: (status: string) => void
}

export type SaveProfileContext = {
  selectedId: string | null
  selectedNode: any | null
  focusDepth: GraphFocusDepth
  setLocalView: (view: { nodes: any[]; edges: any[] } | null) => void
  setSelectedNode: (node: any | null) => void
  refresh: () => Promise<void>
}

export function useGraphScreenSettings(deps: SettingsDeps) {
  const [hideEntry, setHideEntry] = useState(true)
  const [enabledNodeTypes, setEnabledNodeTypes] = useState<Set<string>>(
    () => new Set(GRAPH_FILTER_NODE_TYPES)
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<GraphScreenSettingsSection>({
    organize: true,
    profile: false,
    data: false,
    canvas: true,
    appearance: true,
    forces: true
  })
  const [approvedOnly, setApprovedOnly] = useState(false)
  const [forceSettings, setForceSettings] = useState<GraphForceSettings>(() =>
    loadGraphForceSettings()
  )
  const [appearanceSettings, setAppearanceSettings] = useState<GraphAppearanceSettings>(() =>
    clampGraphAppearanceSettings(GRAPH_APPEARANCE_DEFAULTS)
  )
  const [monthRange, setMonthRange] = useState<GraphMonthRange>(() => defaultGraphMonthRange())
  const [viewMaxNodes, setViewMaxNodes] = useState(GRAPH_VIEW_MAX_NODES_DEFAULT)
  const [selfNameReady, setSelfNameReady] = useState<boolean | null>(null)
  const [awakenProfile, setAwakenProfile] = useState<UserProfile | null>(null)
  const [awakenBusy, setAwakenBusy] = useState(false)
  const [profileForm, setProfileForm] = useState<{
    nickname: string
    birthday: string
    gender: UserGender | ''
    customGender?: string
  }>({ nickname: '', birthday: '', gender: '' })
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileErrors, setProfileErrors] = useState<{
    nickname?: boolean
    birthday?: boolean
    gender?: boolean
  }>({})

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(GRAPH_FORCE_STORAGE_KEY)
        if (cancelled || !raw) return
        setForceSettings(clampGraphForceSettings(JSON.parse(raw) as Partial<GraphForceSettings>))
      } catch {
        // ignore corrupt / storage errors
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(GRAPH_MONTH_RANGE_STORAGE_KEY)
        if (cancelled || !raw) return
        setMonthRange(clampGraphMonthRange(JSON.parse(raw) as Partial<GraphMonthRange>))
      } catch {
        // ignore
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(GRAPH_APPEARANCE_STORAGE_KEY)
        if (cancelled || !raw) return
        setAppearanceSettings(
          clampGraphAppearanceSettings(JSON.parse(raw) as Partial<GraphAppearanceSettings>)
        )
      } catch {
        // ignore
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(GRAPH_VIEW_MAX_NODES_STORAGE_KEY)
        if (cancelled) return
        setViewMaxNodes(parseGraphViewMaxNodes(raw))
      } catch {
        // ignore
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const reloadAwakenProfile = useCallback(async () => {
    if (!deps.services || !deps.dbReady) return
    try {
      const state = await loadMobileGraphAwakenSelfName(deps.services.settingsManager as never)
      setAwakenProfile(state.profile)
      setSelfNameReady(state.ready)
    } catch {
      setSelfNameReady(false)
    }
  }, [deps.services, deps.dbReady])

  useEffect(() => {
    if (!deps.services || !deps.dbReady) return
    void deps.vaultId
    void reloadAwakenProfile()
    return subscribeUserProfileRefresh(() => {
      void reloadAwakenProfile()
    })
  }, [deps.services, deps.dbReady, deps.vaultId, reloadAwakenProfile])

  useEffect(() => {
    if (!awakenProfile) return
    setProfileForm(graphProfileFormFromAwaken(awakenProfile))
  }, [awakenProfile])

  const updateForce = useCallback((patch: Partial<GraphForceSettings>) => {
    setForceSettings((prev) => {
      const next = clampGraphForceSettings({ ...prev, ...patch })
      saveGraphForceSettings(next)
      void AsyncStorage.setItem(GRAPH_FORCE_STORAGE_KEY, JSON.stringify(next))
      return next
    })
  }, [])

  const updateAppearance = useCallback((patch: Partial<GraphAppearanceSettings>) => {
    setAppearanceSettings((prev) => {
      const next = clampGraphAppearanceSettings({ ...prev, ...patch })
      saveGraphAppearanceSettings(next)
      void AsyncStorage.setItem(GRAPH_APPEARANCE_STORAGE_KEY, JSON.stringify(next))
      return next
    })
  }, [])

  const updateViewMaxNodes = useCallback((value: number) => {
    const next = clampGraphViewMaxNodes(value)
    setViewMaxNodes(next)
    saveGraphViewMaxNodes(next)
    void AsyncStorage.setItem(GRAPH_VIEW_MAX_NODES_STORAGE_KEY, JSON.stringify(next))
  }, [])

  const resetGraphSettings = useCallback(() => {
    const force = { ...GRAPH_FORCE_DEFAULTS }
    const appearance = clampGraphAppearanceSettings(GRAPH_APPEARANCE_DEFAULTS)
    const maxNodes = GRAPH_VIEW_MAX_NODES_DEFAULT
    setForceSettings(force)
    saveGraphForceSettings(force)
    void AsyncStorage.setItem(GRAPH_FORCE_STORAGE_KEY, JSON.stringify(force))
    setAppearanceSettings(appearance)
    saveGraphAppearanceSettings(appearance)
    void AsyncStorage.setItem(GRAPH_APPEARANCE_STORAGE_KEY, JSON.stringify(appearance))
    setViewMaxNodes(maxNodes)
    saveGraphViewMaxNodes(maxNodes)
    void AsyncStorage.setItem(GRAPH_VIEW_MAX_NODES_STORAGE_KEY, JSON.stringify(maxNodes))
  }, [])

  const persistMonthRange = (next: GraphMonthRange) => {
    setMonthRange(next)
    void AsyncStorage.setItem(GRAPH_MONTH_RANGE_STORAGE_KEY, JSON.stringify(next))
  }

  const toggleNodeTypeFilter = (nodeType: string) => {
    setEnabledNodeTypes((prev) => toggleGraphNodeTypeFilter(prev, nodeType))
  }

  const resetFilters = () => {
    setHideEntry(true)
    setApprovedOnly(false)
    setEnabledNodeTypes(new Set(GRAPH_FILTER_NODE_TYPES))
  }

  const typeFilterActive = isGraphTypeFilterActive(enabledNodeTypes)
  const filterActive = isGraphCanvasFilterActive({
    hideEntry,
    approvedOnly,
    enabledNodeTypes
  })

  const syncSelfPersonNode = async (oldName: string | null | undefined, newName: string) => {
    const runtime = getAgentDbRuntime()
    if (!runtime?.drizzleDb || !deps.services) return false
    return syncMobileSelfPersonNodeOnRename({
      drizzleDb: runtime.drizzleDb,
      pathService: deps.services.pathService as never,
      fileSystem: deps.services.fileSystem as never,
      vaultId: deps.vaultId,
      vaultDisplayName: deps.vaultName,
      oldName,
      newName
    })
  }

  const completeAwaken = async (fields: {
    nickname: string
    birthday: string
    gender: UserGender
    customGender?: string | null
  }) => {
    if (!deps.services) return
    setAwakenBusy(true)
    try {
      const oldName = awakenProfile?.nickname
      await saveMobileGraphAwakenProfile(deps.services.settingsManager as never, fields)
      await loadAgentUserProfileFromSettings(deps.services.settingsManager as never)
      notifyUserProfileRefresh()
      await syncSelfPersonNode(oldName, fields.nickname)
      setSelfNameReady(true)
      const nextCustomGender =
        fields.gender === 'other' ? fields.customGender?.trim() || null : null
      setAwakenProfile((prev) =>
        prev
          ? {
              ...prev,
              nickname: fields.nickname,
              birthday: fields.birthday,
              gender: fields.gender,
              customGender: nextCustomGender
            }
          : ({
              nickname: fields.nickname,
              birthday: fields.birthday,
              gender: fields.gender,
              customGender: nextCustomGender
            } as UserProfile)
      )
      notifyAgentProfileRefresh()
      deps.setStatus('')
    } catch (e: any) {
      deps.setStatus(String(e?.message || e))
      deps.toast.showError(String(e?.message || e))
    } finally {
      setAwakenBusy(false)
    }
  }

  const refreshGraphSelectionAfterProfileSave = async (ctx: SaveProfileContext) => {
    await ctx.refresh()
    if (!ctx.selectedId) return
    const runtime = getAgentDbRuntime()
    if (!runtime?.drizzleDb) return
    const view = await mobileGetView(runtime.drizzleDb, deps.vaultId, {
      centerNodeId: ctx.selectedId,
      depth: viewDepthFor(ctx.focusDepth)
    })
    ctx.setLocalView(view)
    if (ctx.selectedNode?.id === ctx.selectedId) {
      const node = await mobileGetNode(runtime.drizzleDb, deps.vaultId, ctx.selectedId)
      ctx.setSelectedNode(node)
    }
  }

  const saveProfileFromSettings = async (ctx: SaveProfileContext) => {
    if (!deps.services) return
    const nextErrors = validateGraphAwakenForm(profileForm)
    setProfileErrors({
      nickname: !!nextErrors.nickname,
      birthday: !!nextErrors.birthday,
      gender: !!nextErrors.gender
    })
    if (Object.keys(nextErrors).length > 0) return
    setProfileBusy(true)
    try {
      const oldName = awakenProfile?.nickname?.trim() || ''
      const nextGender = profileForm.gender as UserGender
      const nextCustomGender =
        nextGender === 'other' ? profileForm.customGender?.trim() || null : null
      const fields = {
        nickname: profileForm.nickname.trim(),
        birthday: profileForm.birthday.trim(),
        gender: nextGender,
        customGender: nextCustomGender
      }
      await saveMobileGraphAwakenProfile(deps.services.settingsManager as never, fields)
      await loadAgentUserProfileFromSettings(deps.services.settingsManager as never)
      notifyUserProfileRefresh()
      const synced = await syncSelfPersonNode(oldName, fields.nickname)
      setAwakenProfile((prev) =>
        prev
          ? {
              ...prev,
              nickname: fields.nickname,
              birthday: fields.birthday,
              gender: fields.gender,
              customGender: fields.customGender
            }
          : ({
              nickname: fields.nickname,
              birthday: fields.birthday,
              gender: fields.gender,
              customGender: fields.customGender
            } as UserProfile)
      )
      setSelfNameReady(true)
      notifyAgentProfileRefresh()
      await refreshGraphSelectionAfterProfileSave(ctx)
      deps.toast.showSuccess(
        synced
          ? deps.t('graph.profile_saved_synced', '已保存，并同步更新图谱中的自称节点')
          : deps.t('graph.profile_saved', '已保存身份资料')
      )
    } catch (e: any) {
      const message = e?.message || String(e)
      deps.setStatus(message)
      deps.toast.showError(message)
    } finally {
      setProfileBusy(false)
    }
  }

  const saveProfileModal = async (saved: SettingsProfileSavePayload, ctx: SaveProfileContext) => {
    if (!deps.services) return
    setProfileBusy(true)
    try {
      const store = deps.services.settingsManager as {
        get: <T>(key: string) => Promise<T | null>
        set: <T>(key: string, value: T) => Promise<void>
      }
      const current = await getUserProfileFromSettings(store)
      const next: UserProfile = {
        ...current,
        nickname: saved.nickname,
        birthday: saved.birthday !== undefined ? saved.birthday : (current.birthday ?? null),
        gender: saved.gender !== undefined ? saved.gender : (current.gender ?? null),
        customGender:
          saved.customGender !== undefined ? saved.customGender : (current.customGender ?? null),
        avatarPath:
          saved.avatarPath !== undefined ? saved.avatarPath : (current.avatarPath ?? null),
        showIdentityInProfile:
          saved.showIdentityInProfile !== undefined
            ? saved.showIdentityInProfile
            : (current.showIdentityInProfile ?? true),
        shareIdentityWithCompanion:
          saved.shareIdentityWithCompanion !== undefined
            ? saved.shareIdentityWithCompanion
            : (current.shareIdentityWithCompanion ?? true)
      }
      await saveUserProfileToSettings(store, next)
      let flag = (await store.get<boolean>(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY)) === true
      if (normalizeGraphAwakenNickname(next.nickname)) {
        await store.set(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY, true)
        flag = true
      }
      await loadAgentUserProfileFromSettings(deps.services.settingsManager as never)
      notifyUserProfileRefresh()
      const synced = await syncSelfPersonNode(current.nickname, next.nickname)
      setAwakenProfile(next)
      setSelfNameReady(isGraphAwakenProfileComplete(flag, next))
      notifyAgentProfileRefresh()
      await refreshGraphSelectionAfterProfileSave(ctx)
      deps.toast.showSuccess(
        synced
          ? deps.t('graph.profile_saved_synced', '已保存，并同步更新图谱中的自称节点')
          : deps.t('graph.profile_saved', '已保存身份资料')
      )
    } catch (e: any) {
      const message = e?.message || String(e)
      deps.setStatus(message)
      deps.toast.showError(message)
    } finally {
      setProfileBusy(false)
    }
  }

  return {
    hideEntry,
    setHideEntry,
    enabledNodeTypes,
    setEnabledNodeTypes,
    settingsOpen,
    setSettingsOpen,
    settingsSection,
    setSettingsSection,
    approvedOnly,
    setApprovedOnly,
    forceSettings,
    appearanceSettings,
    viewMaxNodes,
    monthRange,
    persistMonthRange,
    selfNameReady,
    setSelfNameReady,
    awakenProfile,
    awakenBusy,
    profileForm,
    setProfileForm,
    profileBusy,
    profileErrors,
    updateForce,
    updateAppearance,
    updateViewMaxNodes,
    resetGraphSettings,
    toggleNodeTypeFilter,
    resetFilters,
    typeFilterActive,
    filterActive,
    completeAwaken,
    saveProfileFromSettings,
    saveProfileModal
  }
}
