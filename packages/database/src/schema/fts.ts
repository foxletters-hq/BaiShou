/**
 * 这个文件存放包含创建 FTS5 虚拟表及底层 SQLite Triggers 的原始 SQL 语句。
 * 它需要在数据库初始化阶段被执行（例如在 App 启动连上 SQLite 后，或者作为独立 Migration 运行）。
 *
 * v3 架构说明：
 * - `agent_messages_fts` 的写入/更新由应用层同事务完成（经 `segmentCJK` 对中日韩字符拆字并纳入附件 `textContent`），
 *   彻底根除 `unicode61` 对连续中文 0 命中的缺陷；
 * - 保留 `AFTER DELETE` 触发器（按 `rowid` O(log N) 删除，覆盖 `text` 与 `attachment`），
 *   保障 `DELETE FROM agent_parts` 及 `agent_messages` 级联删除时的原子清理。
 */

export const FTS_INIT_SQL = `
-- =======================================================
-- 1. Agent 聊天消息的 FTS5 虚拟表与删除级联触发器（v3 应用层 CJK 拆字写入）
-- =======================================================

CREATE VIRTUAL TABLE IF NOT EXISTS agent_messages_fts USING fts5(
  part_id UNINDEXED,
  message_id UNINDEXED,
  session_id UNINDEXED,
  content,
  tokenize='unicode61'
);

DROP TRIGGER IF EXISTS agent_parts_fts_insert;
DROP TRIGGER IF EXISTS agent_parts_fts_update;

-- 删除触发器（按 rowid O(log N) 删除，消除 UNINDEXED part_id 导致的 O(M*N) 全表扫描）
CREATE TRIGGER IF NOT EXISTS agent_parts_fts_delete
AFTER DELETE ON agent_parts
WHEN OLD.type IN ('text', 'attachment')
BEGIN
  DELETE FROM agent_messages_fts WHERE rowid = OLD.rowid;
END;
`

/** 单条可执行的触发器语句（避免按分号拆分破坏 BEGIN…END 块） */
export const FTS_SYNC_TRIGGER_STATEMENTS = [
  `CREATE TRIGGER IF NOT EXISTS agent_parts_fts_delete
AFTER DELETE ON agent_parts
WHEN OLD.type IN ('text', 'attachment')
BEGIN
  DELETE FROM agent_messages_fts WHERE rowid = OLD.rowid;
END`
] as const

/** 周期总结（周/月/季/年报）FTS5 虚拟表（v5，应用层 CJK 拆字写入，rowid 对齐 summaries.id） */
export const SUMMARIES_FTS_CREATE_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS summaries_fts USING fts5(
  vault_id UNINDEXED,
  summary_type UNINDEXED,
  start_date UNINDEXED,
  end_date UNINDEXED,
  content,
  tokenize='unicode61'
)
`.trim()

/** summaries 删除时自动清理 summaries_fts 对应行 */
export const SUMMARIES_FTS_DELETE_TRIGGER_SQL = `
CREATE TRIGGER IF NOT EXISTS summaries_fts_delete
AFTER DELETE ON summaries
BEGIN
  DELETE FROM summaries_fts WHERE rowid = OLD.id;
END
`.trim()

/** 长期记忆 FTS5 虚拟表（v5，应用层 CJK 拆字写入，覆盖未配置 Embedding API 时的离线关键词召回） */
export const MEMORIES_FTS_CREATE_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
  memory_id UNINDEXED,
  vault_id UNINDEXED,
  source_type UNINDEXED,
  created_at UNINDEXED,
  raw_text UNINDEXED,
  content,
  tokenize='unicode61'
)
`.trim()
