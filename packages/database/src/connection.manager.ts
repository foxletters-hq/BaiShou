import { createClient, Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { AppDatabase } from './types'
import {
  IDatabaseConnectionManager,
  DatabaseLifecycleListener,
  DatabaseConnectionError,
  DatabaseNotConnectedError
} from './connection.manager.types'

/**
 * 检测底层 SQLite 连接是否仍处于打开状态。
 * better-sqlite3 在 `client.close()` 后会将 `client.open` 置为 `false`，
 * 避免上层误将已关闭句柄当作有效连接返回并在 `.prepare()` 时抛
 * `The database connection is not open`。
 */
export function isAppDatabaseConnectionOpen(db: AppDatabase | null | undefined): boolean {
  if (!db) return false
  const root = db as {
    session?: { client?: { open?: unknown } }
    $client?: { open?: unknown }
    open?: unknown
  }
  const client = root.session?.client ?? root.$client ?? root
  if (typeof client?.open === 'boolean') {
    return client.open
  }
  return true
}

export class DatabaseConnectionManager implements IDatabaseConnectionManager {
  private _sqliteDb: Client | null = null
  private _drizzleDb: AppDatabase | null = null
  private _currentPath: string | null = null

  private _onConnectListeners: Set<DatabaseLifecycleListener> = new Set()
  private _onDisconnectListeners: Set<() => void | Promise<void>> = new Set()

  public async connect(dbPath: string): Promise<AppDatabase> {
    // If connecting to the same path, just return the current instance.
    if (
      this._currentPath === dbPath &&
      this._drizzleDb &&
      isAppDatabaseConnectionOpen(this._drizzleDb)
    ) {
      return this._drizzleDb
    }

    // If connected to a different path, disconnect first.
    if (this._drizzleDb || this._sqliteDb) {
      await this.disconnect()
    }

    try {
      this._sqliteDb = createClient({ url: `file:${dbPath}` })

      this._drizzleDb = drizzle(this._sqliteDb)
      this._currentPath = dbPath

      // Notify connect listeners
      for (const listener of this._onConnectListeners) {
        await listener(this._drizzleDb, dbPath)
      }

      return this._drizzleDb
    } catch (error: any) {
      this._sqliteDb = null
      this._drizzleDb = null
      this._currentPath = null
      throw new DatabaseConnectionError(dbPath, error.message || String(error))
    }
  }

  public async disconnect(): Promise<void> {
    // 无论有没有 libsql 客户端，都必须触发断连监听并清空 drizzle 引用，
    // 避免桌面端通过 setDb() 注入 better-sqlite3 后 resetAppDb() 跳过缓存失效回调
    if (!this._sqliteDb) {
      if (!this._drizzleDb) {
        this._currentPath = null
        return
      }
      try {
        for (const listener of this._onDisconnectListeners) {
          await listener()
        }
      } finally {
        this._drizzleDb = null
        this._currentPath = null
      }
      return
    }

    try {
      // Notify disconnect listeners first before closing the DB
      for (const listener of this._onDisconnectListeners) {
        await listener()
      }

      this._sqliteDb.close()
    } finally {
      this._sqliteDb = null
      this._drizzleDb = null
      this._currentPath = null
    }
  }

  /**
   * 同步解除外部注入的 DB 引用（如桌面端 resetAppDb() 关闭 better-sqlite3 后立即调用），
   * 确保同步热切换期间 isConnected()/getDb() 零窗口期返回已关闭句柄。
   */
  public invalidateExternalDb(targetDb?: AppDatabase | null): void {
    if (this._sqliteDb) return
    if (targetDb && this._drizzleDb !== targetDb) return
    if (!this._drizzleDb) {
      this._currentPath = null
      return
    }
    this._drizzleDb = null
    this._currentPath = null
    for (const listener of this._onDisconnectListeners) {
      try {
        const result = listener()
        if (result && typeof (result as Promise<void>).catch === 'function') {
          void (result as Promise<void>).catch(() => {})
        }
      } catch {
        // 清理回调异常不阻断后续释放
      }
    }
  }

  public getDb(): AppDatabase {
    if (!this._drizzleDb || !isAppDatabaseConnectionOpen(this._drizzleDb)) {
      if (this._drizzleDb && !this._sqliteDb) {
        this.invalidateExternalDb(this._drizzleDb)
      }
      throw new DatabaseNotConnectedError()
    }
    return this._drizzleDb
  }

  /**
   * 直接注入已创建的 AppDatabase 实例（用于全局 Agent DB 预初始化场景）
   * 不需要冗余的路径重连。
   */
  public setDb(db: AppDatabase): void {
    const prevDb = this._drizzleDb
    this._drizzleDb = db
    if (prevDb && prevDb !== db) {
      for (const listener of this._onDisconnectListeners) {
        try {
          const result = listener()
          if (result && typeof (result as Promise<void>).catch === 'function') {
            void (result as Promise<void>).catch(() => {})
          }
        } catch {
          // 清理回调异常不阻断热切换
        }
      }
    }
  }

  public isConnected(): boolean {
    if (!this._drizzleDb) return false
    if (!isAppDatabaseConnectionOpen(this._drizzleDb)) {
      if (!this._sqliteDb) {
        this.invalidateExternalDb(this._drizzleDb)
      }
      return false
    }
    return true
  }

  public getCurrentPath(): string | null {
    return this._currentPath
  }

  public onConnect(listener: DatabaseLifecycleListener): () => void {
    this._onConnectListeners.add(listener)
    return () => {
      this._onConnectListeners.delete(listener)
    }
  }

  public onDisconnect(listener: () => void | Promise<void>): () => void {
    this._onDisconnectListeners.add(listener)
    return () => {
      this._onDisconnectListeners.delete(listener)
    }
  }
}

// Export a global singleton instance for easy DI / module usage
export const connectionManager = new DatabaseConnectionManager()
