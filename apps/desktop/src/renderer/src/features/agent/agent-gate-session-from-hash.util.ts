export function sessionIdFromDesktopLocationHash(hash: string): string | null {
  const path = hash.replace(/^#/, '')
  const chatMatch = path.match(/^\/chat\/([^/?#]+)/)
  if (chatMatch?.[1]) return decodeURIComponent(chatMatch[1])
  return null
}
