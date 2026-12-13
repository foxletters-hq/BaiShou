import { useSyncExternalStore } from 'react'

function subscribeDocumentVisibility(onStoreChange: () => void): () => void {
  if (typeof document === 'undefined') return () => {}
  document.addEventListener('visibilitychange', onStoreChange)
  return () => document.removeEventListener('visibilitychange', onStoreChange)
}

function getDocumentVisibleSnapshot(): boolean {
  if (typeof document === 'undefined') return true
  return document.visibilityState !== 'hidden'
}

export function useDocumentPageVisible(): boolean {
  return useSyncExternalStore(subscribeDocumentVisibility, getDocumentVisibleSnapshot, () => true)
}
