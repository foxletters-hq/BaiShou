export type AgentGatePendingLookupKeys = {
  sessionIds: string[]
}

export type AgentGatePendingNameMaps = {
  sessionTitles: Record<string, string>
}

export type AgentGatePendingNameMapDeps = {
  getSession: (sessionId: string) => Promise<{ title?: string | null } | null>
  untitledSession: string
}

type AgentGatePendingLookupGroup = {
  sessionId: string
}

export function truncateAgentGateId(id: string): string {
  if (id.length <= 12) return id
  return `${id.slice(0, 10)}…`
}

export function lookupAgentGatePendingName(
  id: string,
  names: Readonly<Record<string, string>>
): string {
  return names[id] || truncateAgentGateId(id)
}

export function collectAgentGatePendingLookupKeys(
  groups: readonly AgentGatePendingLookupGroup[]
): AgentGatePendingLookupKeys {
  const sessionIds = new Set<string>()
  for (const group of groups) {
    sessionIds.add(group.sessionId)
  }
  return {
    sessionIds: [...sessionIds]
  }
}

function rememberSessionTitle(
  sessionTitles: Record<string, string>,
  sessionId: string,
  title: string | null | undefined,
  untitledSession: string
): void {
  const trimmed = title?.trim()
  sessionTitles[sessionId] = trimmed || untitledSession
}

export async function loadAgentGatePendingNameMaps(
  keys: AgentGatePendingLookupKeys,
  deps: AgentGatePendingNameMapDeps
): Promise<AgentGatePendingNameMaps> {
  const sessionTitles: Record<string, string> = {}

  await Promise.all(
    keys.sessionIds.map(async (sessionId) => {
      try {
        const doc = await deps.getSession(sessionId)
        if (!doc) return
        rememberSessionTitle(sessionTitles, sessionId, doc.title, deps.untitledSession)
      } catch {
        /* Keep truncated id fallback on lookup failure */
      }
    })
  )

  return { sessionTitles }
}
