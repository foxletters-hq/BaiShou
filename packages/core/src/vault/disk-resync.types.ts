import type { SessionSyncMtimeEntry, SessionSyncMtimeMap } from '../session/session-sync-mtime.util'

/** 按活跃工作区限定磁盘全量同步时的清理范围，避免误删其他 vault 的 SQLite 记录 */
export type DiskResyncOptions = {
  activeVaultName?: string
  /** 活跃工作空间稳定 ID（V1.4）；ghost 清理与写入优先用此值 */
  activeVaultId?: string
  /**
   * 要扫描的工作区 Sessions/Assistants/Archives 目录名。传入时跨 vault 水合；
   * 省略时仅扫当前活跃 vault（兼容旧行为）。
   */
  diskVaultNames?: string[]
  /** 目录名 → vault_id；跨仓扫描写入时用（缺省则 deriveLegacyVaultId） */
  vaultIdByName?: Record<string, string>
  /** 跳过超过此大小的 session JSON 读入（字节），防止移动端 OOM */
  maxSessionJsonReadBytes?: number
  /**
   * 尚未落盘（或 flush 失败）的会话 ID：fullScan 不得当幽灵从 SQLite 删除。
   * 避免 vault/存储根切换窗口内「库有盘无」被误清。
   */
  preserveSessionIds?: ReadonlySet<string> | readonly string[]
  /**
   * 冷启动 reconcile：盘 mtime 未新于 DB 记录时间时跳过读文件内容。
   * 仅 Summary 等支持该选项的层使用。
   */
  skipUnchangedByMtime?: boolean
  /**
   * 本机已同步会话磁盘水位映射（key: `${vaultName}/${fileId}` -> `{ mtimeMs, size }`）。
   * 只要会话在库中存在且磁盘 mtime/size 未变，即跳过读盘与重灌。
   */
  knownSessionSyncMtimes?: Readonly<Record<string, SessionSyncMtimeEntry>>
  /** 本轮扫描更新了磁盘水位映射后回调，供调用方持久化到本机设置 */
  onSessionSyncMtimesUpdated?: (next: SessionSyncMtimeMap) => Promise<void> | void
  /** 代际变更时协作式提前中止扫描，避免旧任务持续占满移动端外部存储队列 */
  shouldAbort?: () => boolean
  /**
   * 每成功导入一条会话后的回调（供移动端在批量恢复期间增量刷新会话列表）。
   */
  onSessionImported?: (info: {
    sessionId: string
    vaultName?: string
    importedCount: number
  }) => void
}
