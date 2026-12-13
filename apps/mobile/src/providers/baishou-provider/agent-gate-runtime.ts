import {
  BAISHOU_AGENT_GATE_CONFIG_KEY,
  foldCompanionAllowlistIntoCapabilities,
  type BaishouAgentGateConfig
} from '@baishou/shared'
import {
  bridgeAgentGateEventBus,
  cloneBaishouAgentGateConfig,
  createBaishouAgentGate,
  type IBaishouAgentGate
} from '@baishou/ai'
import { DEFAULT_BAISHOU_AGENT_GATE_CONFIG } from '@baishou/database'
import { agentDbRuntimeRef } from '../../services/mobile-agent-db-runtime-ref'
import { ensureMobileAgentGateInboxBridge } from '../../services/mobile-agent-gate.service'

type GateSettingsManager = {
  get: <T>(key: string) => Promise<T | null | undefined>
  set: (key: string, value: unknown) => Promise<unknown>
}

export function createMobileAgentGateRuntime(settingsManager: GateSettingsManager): {
  getAgentGate: () => IBaishouAgentGate
  reloadAgentGateConfig: () => Promise<void>
  persistBaishouAgentGateConfig: (config: BaishouAgentGateConfig) => Promise<void>
  cancelAllPending: (reason?: string) => void
} {
  const agentGateConfig = cloneBaishouAgentGateConfig(DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
  const getLiveSettingsManager = (): GateSettingsManager =>
    agentDbRuntimeRef.current?.settingsManager ?? settingsManager

  const replaceAgentGateConfigInPlace = (next: BaishouAgentGateConfig) => {
    for (const key of Object.keys(agentGateConfig) as Array<keyof BaishouAgentGateConfig>) {
      delete agentGateConfig[key]
    }
    Object.assign(agentGateConfig, {
      ...next,
      exclusionList: [...(next.exclusionList ?? [])],
      allowlist: [...(next.allowlist ?? [])],
      actionRules: next.actionRules ? { ...next.actionRules } : undefined,
      permissionRules: next.permissionRules?.map((rule) => ({ ...rule })),
      hideDeniedTools: next.hideDeniedTools
    })
  }

  const persistBaishouAgentGateConfig = async (config: BaishouAgentGateConfig) => {
    const folded = foldCompanionAllowlistIntoCapabilities(config)
    replaceAgentGateConfigInPlace(folded)
    await getLiveSettingsManager().set(BAISHOU_AGENT_GATE_CONFIG_KEY, agentGateConfig)
  }

  const reloadAgentGateConfig = async () => {
    const saved = await getLiveSettingsManager().get<BaishouAgentGateConfig>(
      BAISHOU_AGENT_GATE_CONFIG_KEY
    )
    const next = foldCompanionAllowlistIntoCapabilities(
      cloneBaishouAgentGateConfig(saved ?? DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
    )
    replaceAgentGateConfigInPlace(next)
    if ((saved?.allowlist?.length ?? 0) !== next.allowlist.length) {
      await persistBaishouAgentGateConfig(agentGateConfig)
    }
  }

  const { gate, eventBus } = createBaishouAgentGate({
    config: agentGateConfig,
    persistConfig: () => persistBaishouAgentGateConfig(agentGateConfig)
  })
  bridgeAgentGateEventBus(eventBus)
  ensureMobileAgentGateInboxBridge(() => gate)

  void reloadAgentGateConfig().then(() => {
    // 配置重载后补拉一次，覆盖冷启动竞态
    void import('../../services/mobile-agent-gate.service').then((m) =>
      m.hydrateMobileAgentGateInbox()
    )
  })

  const cancelAllPending = (reason?: string) => {
    const sessionIds = new Set(gate.listPending().map((request) => request.sessionId))
    for (const sessionId of sessionIds) {
      gate.cancelSession(sessionId, reason)
    }
  }

  return {
    getAgentGate: () => gate,
    reloadAgentGateConfig,
    persistBaishouAgentGateConfig,
    cancelAllPending
  }
}
