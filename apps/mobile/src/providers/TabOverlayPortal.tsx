import React, {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore
} from 'react'
import { StyleSheet, View } from 'react-native'

type PortalListener = () => void
type PortalEntry = readonly [string, React.ReactNode]

const EMPTY_ENTRIES: readonly PortalEntry[] = []

class TabOverlayPortalStore {
  private entries = new Map<string, React.ReactNode>()
  private listeners = new Set<PortalListener>()
  private cachedSnapshot: readonly PortalEntry[] = EMPTY_ENTRIES

  set(id: string, node: React.ReactNode) {
    if (this.entries.get(id) === node) return
    this.entries.set(id, node)
    this.cachedSnapshot = Array.from(this.entries.entries())
    this.emit()
  }

  remove(id: string) {
    if (!this.entries.has(id)) return
    this.entries.delete(id)
    this.cachedSnapshot =
      this.entries.size === 0 ? EMPTY_ENTRIES : Array.from(this.entries.entries())
    this.emit()
  }

  getSnapshot = (): readonly PortalEntry[] => {
    return this.cachedSnapshot
  }

  subscribe = (listener: PortalListener): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit() {
    for (const listener of this.listeners) {
      listener()
    }
  }
}

const TabOverlayPortalContext = createContext<TabOverlayPortalStore | null>(null)

/**
 * 为底部 Tab 布局提供同窗口顶层浮层宿主，使侧边抽屉等浮层可以覆盖底栏与状态栏区域，
 * 同时避免反复挂载/销毁 Android 原生 Modal Dialog 窗口带来的主线程掉帧。
 */
export const TabOverlayPortalProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [store] = useState(() => new TabOverlayPortalStore())

  return (
    <TabOverlayPortalContext.Provider value={store}>
      <View style={styles.container} collapsable={false}>
        {children}
        <TabOverlayPortalHost store={store} />
      </View>
    </TabOverlayPortalContext.Provider>
  )
}

const TabOverlayPortalHost: React.FC<{ store: TabOverlayPortalStore }> = React.memo(
  function TabOverlayPortalHost({ store }) {
    const subscribe = useCallback((listener: PortalListener) => store.subscribe(listener), [store])
    const getSnapshot = useCallback(() => store.getSnapshot(), [store])
    const entries = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

    if (entries.length === 0) return null

    return (
      <View style={styles.host} pointerEvents="box-none" collapsable={false}>
        {entries.map(([id, node]) => (
          <React.Fragment key={id}>{node}</React.Fragment>
        ))}
      </View>
    )
  }
)

export const TabOverlayPortal: React.FC<{
  id: string
  children: React.ReactNode
}> = ({ id, children }) => {
  const store = useContext(TabOverlayPortalContext)

  useLayoutEffect(() => {
    if (!store) return
    store.set(id, children)
  }, [store, id, children])

  useLayoutEffect(() => {
    if (!store) return
    return () => {
      store.remove(id)
    }
  }, [store, id])

  if (!store) return <>{children}</>
  return null
}

const styles = StyleSheet.create({
  container: {
    flex: 1
  },
  host: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 100
  }
})
