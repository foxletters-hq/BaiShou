import { sqliteTable, integer, text, customType, index } from 'drizzle-orm/sqlite-core'

const sqliteVecBlob = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'blob'
  },
  toDriver(val: Buffer): Buffer {
    return val
  },
  fromDriver(val: unknown): Buffer {
    return val as Buffer
  }
})

export const memoryEmbeddingsTable = sqliteTable(
  'memory_embeddings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    embeddingId: text('embedding_id').notNull().unique(),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    groupId: text('group_id').notNull(),
    /** 工作空间稳定 ID；空/null = 不属于任何仓库，检索一律不返回（见仓库隔离 V1 / 身份 V2） */
    vaultId: text('vault_id'),
    chunkIndex: integer('chunk_index').notNull().default(0),
    chunkText: text('chunk_text').notNull(),
    metadataJson: text('metadata_json').notNull().default('{}'),
    embedding: sqliteVecBlob('embedding').notNull(),
    dimension: integer('dimension').notNull(),
    modelId: text('model_id').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    sourceCreatedAt: integer('source_created_at', { mode: 'timestamp' })
  },
  (table) => ({
    vaultSourceIdx: index('memory_embeddings_vault_id_source').on(table.vaultId, table.sourceType),
    vaultTypeSourceIdIdx: index('memory_embeddings_vault_type_source_id').on(
      table.vaultId,
      table.sourceType,
      table.sourceId
    ),
    typeSourceIdIdx: index('memory_embeddings_type_source_id').on(table.sourceType, table.sourceId),
    modelSourceIdx: index('memory_embeddings_model_source').on(table.modelId, table.sourceType),
    vaultGroupIdx: index('memory_embeddings_vault_group').on(table.vaultId, table.groupId)
  })
)
