import { describe, expect, it } from 'vitest'
import {
  SYNC_MANIFEST_FILENAME,
  SYNC_MANIFEST_VERSION,
  SYNC_REMOTE_SNAPSHOT_FILENAME,
  SYNC_REMOTE_VAULTS_FILENAME
} from '../incremental-sync.constants'
import {
  MCP_CLIENT_CALL_TIMEOUT_MESSAGE,
  MCP_CLIENT_CONNECT_TIMEOUT_MESSAGE,
  MCP_CLIENT_LIST_TOOLS_TIMEOUT_MESSAGE,
  MCP_CLIENT_NOT_CONNECTED_MESSAGE,
  MCP_CLIENT_TIMEOUT_TOKEN
} from '../mcp-client-wire.constants'
import { MCP_EXPOSABLE_TOOL_IDS, isMcpExposableToolId } from '../mcp-exposable-tool-ids.constants'
import { RAG_TOP_K_MAX, clampRagSimilarityThreshold, clampRagTopK } from '../rag-config.constants'

describe('incremental-sync.constants', () => {
  it('uses canonical manifest filenames for unreleased 1.0', () => {
    expect(SYNC_MANIFEST_FILENAME).toBe('manifest.json')
    expect(SYNC_REMOTE_SNAPSHOT_FILENAME).toBe('last-remote-manifest.json')
    expect(SYNC_REMOTE_VAULTS_FILENAME).toBe('last-remote-vaults.json')
    expect(SYNC_MANIFEST_VERSION).toBe(1)
  })
})

describe('mcp-client-wire.constants', () => {
  it('keeps timeout tokens that the probe matcher depends on', () => {
    expect(MCP_CLIENT_CONNECT_TIMEOUT_MESSAGE).toContain(MCP_CLIENT_TIMEOUT_TOKEN)
    expect(MCP_CLIENT_LIST_TOOLS_TIMEOUT_MESSAGE).toContain(MCP_CLIENT_TIMEOUT_TOKEN)
    expect(MCP_CLIENT_CALL_TIMEOUT_MESSAGE).toContain(MCP_CLIENT_TIMEOUT_TOKEN)
    expect(MCP_CLIENT_NOT_CONNECTED_MESSAGE).not.toContain(MCP_CLIENT_TIMEOUT_TOKEN)
  })
})

describe('mcp-exposable-tool-ids.constants', () => {
  it('includes diary, memory, web, and utility tools for MCP', () => {
    expect(MCP_EXPOSABLE_TOOL_IDS).toContain('diary_read')
    expect(MCP_EXPOSABLE_TOOL_IDS).toContain('diary_write')
    expect(MCP_EXPOSABLE_TOOL_IDS).toContain('vector_search')
    expect(MCP_EXPOSABLE_TOOL_IDS).toContain('web_search')
    expect(MCP_EXPOSABLE_TOOL_IDS).toContain('url_read')
    expect(MCP_EXPOSABLE_TOOL_IDS).toContain('current_time')
    expect(MCP_EXPOSABLE_TOOL_IDS).toContain('session_list')
    expect(MCP_EXPOSABLE_TOOL_IDS).toContain('message_search')
    expect(MCP_EXPOSABLE_TOOL_IDS).toContain('summary_write')
    expect(MCP_EXPOSABLE_TOOL_IDS).toContain('skill_read')
  })

  it('does not expose internal-only or app-specific tools', () => {
    expect(isMcpExposableToolId('emoji_send')).toBe(false)
    expect(isMcpExposableToolId('compress_context_upstream')).toBe(false)
    expect(isMcpExposableToolId('skill_write')).toBe(false)
    expect(isMcpExposableToolId('skill_read')).toBe(true)
  })
})

describe('rag-config.constants', () => {
  it('should allow Top-K up to 200', () => {
    expect(RAG_TOP_K_MAX).toBe(200)
    expect(clampRagTopK(200)).toBe(200)
  })

  it('should clamp Top-K below 1 and above the max', () => {
    expect(clampRagTopK(0)).toBe(1)
    expect(clampRagTopK(500)).toBe(200)
    expect(clampRagTopK('12.6')).toBe(13)
    expect(clampRagTopK(undefined)).toBe(10)
  })

  it('should clamp similarity threshold into 0–1', () => {
    expect(clampRagSimilarityThreshold(-0.2)).toBe(0)
    expect(clampRagSimilarityThreshold(1.4)).toBe(1)
    expect(clampRagSimilarityThreshold('0.55')).toBe(0.55)
    expect(clampRagSimilarityThreshold('nope')).toBe(0.42)
  })
})
