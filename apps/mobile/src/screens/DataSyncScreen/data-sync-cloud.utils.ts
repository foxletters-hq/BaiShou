import type { LucideIcon } from 'lucide-react-native'
import { Cloud, Folder, Globe } from 'lucide-react-native'

export function getTargetIcon(type: string): LucideIcon {
  switch (type) {
    case 'webdav':
      return Globe
    case 's3':
      return Cloud
    default:
      return Folder
  }
}

export function getTargetColor(type: string) {
  switch (type) {
    case 'webdav':
      return '#0ea5e9'
    case 's3':
      return '#f59e0b'
    default:
      return '#3b82f6'
  }
}

export function getTargetBadgeBg(type: string) {
  switch (type) {
    case 'webdav':
      return 'rgba(14,165,233,0.12)'
    case 's3':
      return 'rgba(245,158,11,0.12)'
    default:
      return 'rgba(59,130,246,0.12)'
  }
}

export function formatRecordSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
