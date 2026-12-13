import { buildSkillInvocationBody } from '@baishou/shared'

export type CompanionSkillRef = { command: string; content: string }

export async function refreshSkillRefsBeforeSend(
  rawText: string,
  initialRefs?: CompanionSkillRef[]
): Promise<{ effectiveText: string; skillRefs?: CompanionSkillRef[] }> {
  let effectiveText = rawText
  let skillRefs = initialRefs
  if (!skillRefs?.length) {
    return { effectiveText, skillRefs }
  }

  try {
    const latestSkills = await (
      window.api as {
        skills?: { list?: () => Promise<Array<{ name: string; content: string }>> }
      }
    )?.skills?.list?.()
    if (Array.isArray(latestSkills) && latestSkills.length > 0) {
      const contentByCommand = new Map(
        latestSkills.map((item) => [
          item.name.trim().replace(/^\/+/, '').toLowerCase(),
          item.content
        ])
      )
      skillRefs = skillRefs.map((ref) => {
        const key = ref.command.trim().replace(/^\/+/, '').toLowerCase()
        const latestContent = contentByCommand.get(key)
        if (typeof latestContent === 'string' && latestContent !== ref.content) {
          const oldBody = buildSkillInvocationBody(ref)
          const nextRef = { ...ref, content: latestContent }
          const newBody = buildSkillInvocationBody(nextRef)
          if (oldBody && effectiveText.includes(oldBody)) {
            effectiveText = effectiveText.replace(oldBody, newBody)
          }
          return nextRef
        }
        return ref
      })
    }
  } catch {
    // 技能列表刷新失败时不阻断发送
  }

  return { effectiveText, skillRefs }
}
