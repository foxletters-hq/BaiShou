import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'

import { DatabaseConnectionManager } from '../connection.manager'
import { DatabaseNotConnectedError } from '../connection.manager.types'

describe('DatabaseConnectionManager', () => {
  let manager: DatabaseConnectionManager
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-test-db-'))
    manager = new DatabaseConnectionManager()
  })

  afterEach(async () => {
    if (manager.isConnected()) {
      await manager.disconnect()
    }
    try {
      await fs.rm(tempDir, { recursive: true, force: true })
    } catch (e) {
      // ignore
    }
    vi.clearAllMocks()
  })

  describe('Initial State', () => {
    it('should not be connected initially', () => {
      expect(manager.isConnected()).toBe(false)
      expect(manager.getCurrentPath()).toBeNull()
    })

    it('should throw DatabaseNotConnectedError when getDb is called before connect', () => {
      expect(() => manager.getDb()).toThrow(DatabaseNotConnectedError)
    })
  })

  describe('setDb()', () => {
    it('should directly inject an existing app database instance', () => {
      const mockDb = { someLibSQLMethod: true } as any
      manager.setDb(mockDb)

      expect(manager.isConnected()).toBe(true)
      expect(manager.getDb()).toBe(mockDb)
      expect(manager.getCurrentPath()).toBeNull()
    })
  })

  describe('connect() & disconnect()', () => {
    it('should successfully connect to a valid path', async () => {
      const dbPath = path.join(tempDir, 'test1.db')
      const db = await manager.connect(dbPath)

      expect(manager.isConnected()).toBe(true)
      expect(manager.getCurrentPath()).toBe(dbPath)
      expect(db).toBeDefined()
      expect(manager.getDb()).toBe(db)

      // Since we expect it to load sqlite-vec, vector related queries should work
      // But for basic unit test, verifying the drizzle instance exists is enough
    })

    it('should successfully disconnect and clean up resources', async () => {
      const dbPath = path.join(tempDir, 'test2.db')
      await manager.connect(dbPath)
      expect(manager.isConnected()).toBe(true)

      await manager.disconnect()
      expect(manager.isConnected()).toBe(false)
      expect(manager.getCurrentPath()).toBeNull()
      expect(() => manager.getDb()).toThrow(DatabaseNotConnectedError)
    })

    it('should safely handle disconnect when not connected', async () => {
      await expect(manager.disconnect()).resolves.not.toThrow()
    })

    it('should safely reconnect to a new path (hot swap)', async () => {
      const dbPath1 = path.join(tempDir, 'vault1.db')
      const dbPath2 = path.join(tempDir, 'vault2.db')

      await manager.connect(dbPath1)
      expect(manager.getCurrentPath()).toBe(dbPath1)

      // connect to new path directly without manually disconnecting
      await manager.connect(dbPath2)
      expect(manager.getCurrentPath()).toBe(dbPath2)
      expect(manager.isConnected()).toBe(true)

      // Confirm the old file is freed by ensuring we can delete it or checking instance change
      // Here we just test the abstraction
      const currentDb = manager.getDb()
      expect(currentDb).toBeDefined()
    })
  })

  describe('Lifecycle Events', () => {
    it('should trigger onConnect listeners when connecting', async () => {
      const dbPath = path.join(tempDir, 'events.db')
      const connectListener = vi.fn()

      manager.onConnect(connectListener)

      const db = await manager.connect(dbPath)

      expect(connectListener).toHaveBeenCalledTimes(1)
      expect(connectListener).toHaveBeenCalledWith(db, dbPath)
    })

    it('should trigger onDisconnect listeners when disconnecting', async () => {
      const dbPath = path.join(tempDir, 'events2.db')
      const disconnectListener = vi.fn()

      await manager.connect(dbPath)
      manager.onDisconnect(disconnectListener)

      await manager.disconnect()

      expect(disconnectListener).toHaveBeenCalledTimes(1)
    })

    it('should trigger both disconnect and connect on hot swap', async () => {
      const dbPath1 = path.join(tempDir, 'hotswap1.db')
      const dbPath2 = path.join(tempDir, 'hotswap2.db')
      const connectListener = vi.fn()
      const disconnectListener = vi.fn()

      manager.onConnect(connectListener)
      manager.onDisconnect(disconnectListener)

      await manager.connect(dbPath1)
      expect(connectListener).toHaveBeenCalledTimes(1)

      await manager.connect(dbPath2)
      // It should disconnect path1, then connect path2
      expect(disconnectListener).toHaveBeenCalledTimes(1)
      expect(connectListener).toHaveBeenCalledTimes(2)
      expect(connectListener).toHaveBeenLastCalledWith(expect.anything(), dbPath2)
    })

    it('should allow unsubscribing from events', async () => {
      const dbPath = path.join(tempDir, 'unsub.db')
      const connectListener = vi.fn()
      const off = manager.onConnect(connectListener)

      off() // Unsubscribe
      await manager.connect(dbPath)

      expect(connectListener).not.toHaveBeenCalled()
    })
  })

  describe('Closed Handle & External DB Invalidation', () => {
    it('fires onDisconnect when disconnect() is called for an externally injected DB via setDb()', async () => {
      const fakeDb = { session: { client: { open: true } } } as any
      const disconnectListener = vi.fn()

      manager.setDb(fakeDb)
      manager.onDisconnect(disconnectListener)

      await manager.disconnect()

      expect(disconnectListener).toHaveBeenCalledTimes(1)
      expect(manager.isConnected()).toBe(false)
      expect(() => manager.getDb()).toThrow(DatabaseNotConnectedError)
    })

    it('rejects a closed better-sqlite3 client via isConnected() and getDb() and triggers onDisconnect', () => {
      const client = { open: true }
      const fakeDb = { session: { client } } as any
      const disconnectListener = vi.fn()

      manager.setDb(fakeDb)
      manager.onDisconnect(disconnectListener)

      expect(manager.isConnected()).toBe(true)
      expect(manager.getDb()).toBe(fakeDb)

      // 模拟底层 better-sqlite3 实例被外部 close()
      client.open = false

      expect(manager.isConnected()).toBe(false)
      expect(disconnectListener).toHaveBeenCalledTimes(1)
      expect(() => manager.getDb()).toThrow(DatabaseNotConnectedError)
    })

    it('synchronously detaches matching DB on invalidateExternalDb() and ignores stale references', () => {
      const db1 = { session: { client: { open: true } }, tag: 'db1' } as any
      const db2 = { session: { client: { open: true } }, tag: 'db2' } as any
      const disconnectListener = vi.fn()

      manager.setDb(db1)
      manager.onDisconnect(disconnectListener)

      // 传入不匹配的旧句柄不应误拆当前活跃连接
      manager.invalidateExternalDb(db2)
      expect(manager.isConnected()).toBe(true)
      expect(manager.getDb()).toBe(db1)
      expect(disconnectListener).not.toHaveBeenCalled()

      // 传入当前句柄应立即同步解绑并广播 onDisconnect
      manager.invalidateExternalDb(db1)
      expect(manager.isConnected()).toBe(false)
      expect(disconnectListener).toHaveBeenCalledTimes(1)
      expect(() => manager.getDb()).toThrow(DatabaseNotConnectedError)
    })

    it('fires onDisconnect when setDb() replaces an existing DB instance with a new handle', () => {
      const db1 = { session: { client: { open: true } }, tag: 'db1' } as any
      const db2 = { session: { client: { open: true } }, tag: 'db2' } as any
      const disconnectListener = vi.fn()

      manager.setDb(db1)
      manager.onDisconnect(disconnectListener)

      manager.setDb(db2)

      expect(disconnectListener).toHaveBeenCalledTimes(1)
      expect(manager.isConnected()).toBe(true)
      expect(manager.getDb()).toBe(db2)
    })
  })
})
