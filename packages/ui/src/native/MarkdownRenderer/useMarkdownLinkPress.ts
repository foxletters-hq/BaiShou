import { useCallback } from 'react'
import { Linking } from 'react-native'
import type { LinkPressEvent } from 'react-native-enriched-markdown'

export function useMarkdownLinkPress() {
  const isIgnoredHref = useCallback((url: string) => !url || url.startsWith('#'), [])
  const handleLinkPress = useCallback(
    ({ url }: LinkPressEvent) => {
      if (isIgnoredHref(url)) return false
      void Linking.openURL(url).catch(() => undefined)
      return false
    },
    [isIgnoredHref]
  )

  return { handleLinkPress, isIgnoredHref }
}
