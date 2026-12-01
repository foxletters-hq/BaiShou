import React from 'react'
import {
  BookOpen,
  Check,
  FolderOpen,
  Globe,
  LayoutGrid,
  Paperclip,
  Plus,
  Settings2,
  Sparkles,
  Volume2
} from 'lucide-react'
import { getShortcutCommand, type PromptShortcut } from '@baishou/shared'
import type { ContextMenuItem } from '../ContextMenu/ContextMenu'

export function buildInputBarSkillMenuItems(options: {
  t: (key: string, fallback?: string) => string
  localizedShortcuts: PromptShortcut[]
  handlePromptShortcut: () => void
  armCreateSkillChip: () => void
  applyShortcut: (shortcut: PromptShortcut) => void
}): ContextMenuItem[] {
  const { t, localizedShortcuts, handlePromptShortcut, armCreateSkillChip, applyShortcut } = options

  const items: ContextMenuItem[] = [
    {
      icon: <Settings2 size={15} />,
      label: t('shortcut.manager_title', 'Skill 管理'),
      onClick: handlePromptShortcut
    },
    { label: '', onClick: () => undefined, divider: true },
    {
      icon: <Plus size={15} />,
      label: t('shortcut.create_skill', '创建 Skill'),
      onClick: armCreateSkillChip
    },
    { label: '', onClick: () => undefined, divider: true }
  ]

  if (localizedShortcuts.length > 0) {
    items.push({
      label: t('shortcut.existing_skills', '现存 Skill'),
      disabled: true,
      onClick: () => undefined
    })
    for (const skill of localizedShortcuts) {
      const command = getShortcutCommand(skill)
      const displayName = skill.name?.trim()
      items.push({
        icon: skill.source === 'workspace' ? <FolderOpen size={15} /> : <Sparkles size={15} />,
        label: displayName ? `${displayName}` : `/${command}`,
        onClick: () => applyShortcut(skill)
      })
    }
  } else {
    items.push({
      label: t('shortcut.no_skills_yet', '暂无 Skill'),
      disabled: true,
      onClick: () => undefined
    })
  }

  return items
}

export function buildInputBarPlusMenuItems(options: {
  t: (key: string, fallback?: string) => string
  handlePickFiles: () => void
  skillSubmenuItems: ContextMenuItem[]
  onRecall?: () => void
  searchMode?: boolean
  toggleSearchMode: () => void
  ttsMode?: 'off' | 'always' | 'manual'
  onToggleTtsMode?: () => void
  onOpenTools?: () => void
}): ContextMenuItem[] {
  const {
    t,
    handlePickFiles,
    skillSubmenuItems,
    onRecall,
    searchMode,
    toggleSearchMode,
    ttsMode,
    onToggleTtsMode,
    onOpenTools
  } = options

  const items: ContextMenuItem[] = [
    {
      icon: <Paperclip size={15} />,
      label: t('input.upload_attachment', '上传附件'),
      onClick: handlePickFiles
    },
    {
      icon: <Sparkles size={15} />,
      label: t('input.shortcut_command', 'Skill'),
      children: skillSubmenuItems
    }
  ]

  if (onRecall) {
    items.push({
      icon: <BookOpen size={15} />,
      label: t('settings.recall_memories', '唤醒回忆'),
      onClick: onRecall
    })
  }

  items.push({ label: '', onClick: () => undefined, divider: true })

  items.push({
    icon: searchMode ? <Check size={15} /> : <Globe size={15} />,
    label: searchMode
      ? t('settings.web_search_mode_tool', '联网搜索')
      : t('settings.web_search_mode_off', '联网搜索'),
    onClick: toggleSearchMode,
    keepOpen: true
  })

  if (onToggleTtsMode) {
    items.push({
      icon: ttsMode === 'always' ? <Check size={15} /> : <Volume2 size={15} />,
      label:
        ttsMode === 'always'
          ? t('agent.chat.tts_always', '始终朗读')
          : t('agent.chat.tts_manual', '手动朗读'),
      onClick: onToggleTtsMode,
      keepOpen: true
    })
  }

  if (onOpenTools) {
    items.push({
      icon: <LayoutGrid size={15} />,
      label: t('settings.agent_tools_title', '工具管理'),
      onClick: onOpenTools
    })
  }

  return items
}
