import { BrowserWindow } from 'electron'
import {
  bridgeAgentGateEventBus,
  createBaishouAgentGate,
  type BaishouAgentGateService,
  type BaishouAgentGateAllowlistStore,
  BaishouAgentGateEventBus
} from '@baishou/ai'
import {
  assignBaishouAgentGateConfig,
  BAISHOU_AGENT_GATE_CONFIG_KEY,
  cloneBaishouAgentGateConfig,
  DEFAULT_BAISHOU_AGENT_GATE_CONFIG,
  foldCompanionAllowlistIntoCapabilities,
  type AgentGateAllowlistEntry,
  type AgentGateConfigScope,
  type AgentGateReplyInput,
  type BaishouAgentGateConfig
} from '@baishou/shared'
import { settingsManager } from '../ipc/settings.ipc'

type GateRuntime = ReturnType<typeof createBaishouAgentGate>

interface ScopedRuntime {
  scope: AgentGateConfigScope
  runtime: GateRuntime
}

const sharedEventBus = new BaishouAgentGateEventBus()
let companionRuntime: ScopedRuntime | null = null
let bridgeRegistered = false
let lifecycleBridgeUnsub: (() => void) | null = null

async function loadCompanionConfig(): Promise<BaishouAgentGateConfig> {
  const saved = await settingsManager.get<BaishouAgentGateConfig>(BAISHOU_AGENT_GATE_CONFIG_KEY)
  const cloned = cloneBaishouAgentGateConfig(saved, DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
  const folded = foldCompanionAllowlistIntoCapabilities(cloned)
  if (folded.allowlist.length !== cloned.allowlist.length) {
    try {
      await persistCompanionConfig(folded)
    } catch {
      // In-memory state is already folded; disk persistence retries on next change
    }
  }
  return folded
}

async function persistCompanionConfig(config: BaishouAgentGateConfig): Promise<void> {
  const folded = foldCompanionAllowlistIntoCapabilities(config)
  if (folded !== config) {
    assignBaishouAgentGateConfig(config, folded)
  }
  await settingsManager.set(BAISHOU_AGENT_GATE_CONFIG_KEY, config)
}

function createCompanionRuntime(config: BaishouAgentGateConfig): ScopedRuntime {
  const scope: AgentGateConfigScope = { kind: 'companion' }
  let runtimeRef: GateRuntime | null = null
  const persistConfig = async () => {
    if (!runtimeRef) return
    await persistCompanionConfig(runtimeRef.getConfig())
  }
  runtimeRef = createBaishouAgentGate({
    config,
    persistConfig,
    eventBus: sharedEventBus,
    configScope: scope
  })
  return { scope, runtime: runtimeRef }
}

function ensureLifecycleBridge(): void {
  if (!lifecycleBridgeUnsub) {
    lifecycleBridgeUnsub = bridgeAgentGateEventBus(sharedEventBus)
  }
}

export async function ensureCompanionGateRuntime(): Promise<GateRuntime> {
  if (!companionRuntime) {
    const config = await loadCompanionConfig()
    companionRuntime = createCompanionRuntime(config)
    ensureLifecycleBridge()
  }
  return companionRuntime.runtime
}

/** @deprecated Use ensureCompanionGateRuntime */
export async function ensureAgentGateRuntime(): Promise<GateRuntime> {
  return ensureCompanionGateRuntime()
}

export async function getAgentGate(): Promise<BaishouAgentGateService> {
  return (await ensureCompanionGateRuntime()).gate
}

export async function getCompanionAgentGate(): Promise<BaishouAgentGateService> {
  return (await ensureCompanionGateRuntime()).gate
}

export async function getAgentGateAllowlistStore(): Promise<BaishouAgentGateAllowlistStore> {
  return (await ensureCompanionGateRuntime()).allowlistStore
}

export async function getAgentGateConfig(): Promise<BaishouAgentGateConfig> {
  return (await ensureCompanionGateRuntime()).getConfig()
}

export async function getScopedAgentGateConfig(
  _scope?: AgentGateConfigScope
): Promise<BaishouAgentGateConfig> {
  return (await ensureCompanionGateRuntime()).getConfig()
}

export async function patchScopedAgentGateConfig(
  scope: AgentGateConfigScope,
  patch: Partial<BaishouAgentGateConfig>
): Promise<BaishouAgentGateConfig> {
  const rt = await ensureCompanionGateRuntime()
  const next = rt.getConfig()
  if (Array.isArray(patch.allowlist)) next.allowlist = [...patch.allowlist]
  if (Array.isArray(patch.exclusionList)) next.exclusionList = [...patch.exclusionList]
  if (Array.isArray(patch.commandBlacklist)) next.commandBlacklist = [...patch.commandBlacklist]
  if (patch.permissionRules !== undefined) {
    next.permissionRules = patch.permissionRules?.map((rule) => ({ ...rule }))
  }
  if (patch.actionRules !== undefined) {
    next.actionRules = patch.actionRules ? { ...patch.actionRules } : undefined
  }
  if (typeof patch.hideDeniedTools === 'boolean') next.hideDeniedTools = patch.hideDeniedTools
  if (patch.scopePreset !== undefined) next.scopePreset = patch.scopePreset
  if (patch.approvalPreset !== undefined) next.approvalPreset = patch.approvalPreset
  if (patch.securityMode !== undefined) next.securityMode = patch.securityMode

  await persistCompanionConfig(next)
  sharedEventBus.publish({
    type: 'agent_gate.allowlist_changed',
    allowlist: rt.allowlistStore.list(),
    scope
  })
  return cloneBaishouAgentGateConfig(next, DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
}

export async function removeAgentGateAllowlistEntry(
  id: string,
  scope: AgentGateConfigScope = { kind: 'companion' }
): Promise<boolean> {
  const rt = await ensureCompanionGateRuntime()
  const removed = rt.allowlistStore.remove(id)
  if (!removed) return false
  await rt.allowlistStore.persist()
  sharedEventBus.publish({
    type: 'agent_gate.allowlist_changed',
    allowlist: rt.allowlistStore.list(),
    scope
  })
  return true
}

export async function replyAgentGate(input: AgentGateReplyInput): Promise<void> {
  const gate = (await ensureCompanionGateRuntime()).gate
  await gate.reply(input)
}

export function cancelAgentGateSession(sessionId: string, reason?: string): void {
  if (!companionRuntime) return
  companionRuntime.runtime.gate.cancelSession(sessionId, reason)
}

export function cancelAllAgentGateSessions(reason?: string): void {
  if (!companionRuntime) return
  const sessionIds = new Set(
    companionRuntime.runtime.gate.listPending().map((request) => request.sessionId)
  )
  for (const sessionId of sessionIds) {
    companionRuntime.runtime.gate.cancelSession(sessionId, reason)
  }
}

export function listPendingAgentGateRequests(
  sessionId?: string
): import('@baishou/shared').AgentGateRequest[] {
  if (!companionRuntime) return []
  return [...companionRuntime.runtime.gate.listPending(sessionId)].sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
    return a.id.localeCompare(b.id)
  })
}

export function resetAgentGateRuntimes(reason = 'vault-switch'): void {
  cancelAllAgentGateSessions(reason)
  companionRuntime = null
}

async function subscribeAgentGateNotificationEvents(): Promise<void> {
  const { closeAgentGateNotification, isAnyAgentGateWindowFocused, notifyAgentGateAsked } =
    await import('./agent-gate-notification.service')

  sharedEventBus.subscribe((event) => {
    if (event.type === 'agent_gate.asked') {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('agent-gate:asked', event.request)
        }
      }
      if (!isAnyAgentGateWindowFocused()) {
        void notifyAgentGateAsked(event.request)
      } else {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('agent-gate:focus-check', event.request)
          }
        }
      }
      return
    }

    if (event.type === 'agent_gate.replied') {
      closeAgentGateNotification(event.requestId)
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('agent-gate:replied', {
            sessionId: event.sessionId,
            requestId: event.requestId,
            reply: event.reply,
            message: event.message,
            selectedOptionIds: event.selectedOptionIds,
            questionAnswers: event.questionAnswers
          })
        }
      }
      return
    }

    if (event.type === 'agent_gate.cancelled') {
      for (const requestId of event.requestIds) {
        closeAgentGateNotification(requestId)
      }
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('agent-gate:cancelled', {
            sessionId: event.sessionId,
            requestIds: event.requestIds,
            reason: event.reason
          })
        }
      }
      return
    }

    if (event.type === 'agent_gate.allowlist_changed') {
      const payload: {
        allowlist: AgentGateAllowlistEntry[]
        scope?: AgentGateConfigScope
      } = {
        allowlist: event.allowlist,
        scope: event.scope
      }
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('agent-gate:allowlist-changed', payload)
        }
      }
    }
  })
}

export function registerAgentGateEventBridge(): void {
  if (bridgeRegistered) return
  bridgeRegistered = true
  void subscribeAgentGateNotificationEvents()
  void ensureCompanionGateRuntime()
}
