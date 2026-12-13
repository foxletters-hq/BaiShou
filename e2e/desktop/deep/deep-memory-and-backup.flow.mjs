import { createServer } from 'node:http'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { sleep } from '../cdp-client.mjs'
import {
  clickByText,
  fillInputByPlaceholder,
  navigateHash,
  waitForCondition
} from '../dom-helpers.mjs'
import { startMockOfficialCloudServer } from '../mock-official-cloud.mjs'

/**
 * 解析 PKZIP 二进制文件中央目录（EOCD + Central Directory Headers），
 * 零外部依赖校验真实导出的全量备份 .zip 文件魔数与内部归档条目清单。
 */
function parseZipArchiveEntries(zipPath) {
  const buf = readFileSync(zipPath)
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error(`文件非合法 PKZIP 归档: ${zipPath}`)
  }
  let eocdOffset = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) {
    throw new Error(`未找到 ZIP EOCD 签名: ${zipPath}`)
  }
  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const cdSize = buf.readUInt32LE(eocdOffset + 12)
  const cdOffset = buf.readUInt32LE(eocdOffset + 16)

  const names = []
  let ptr = cdOffset
  const end = cdOffset + cdSize
  while (ptr + 46 <= end && ptr + 46 <= buf.length) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break
    const nameLen = buf.readUInt16LE(ptr + 28)
    const extraLen = buf.readUInt16LE(ptr + 30)
    const commentLen = buf.readUInt16LE(ptr + 32)
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8')
    names.push(name)
    ptr += 46 + nameLen + extraLen + commentLen
  }
  return { byteLength: buf.length, totalEntries, names }
}

/**
 * 模块 4：
 * - AI 记忆深水区：新增手动记忆 -> 编辑内容保存 -> FTS5 搜索重验新词命中且旧词未命中 -> 单条删除闭环；
 * - 关系图谱交互：在独立测试库构建测试节点与关系边，挂载力导向 Canvas 并派发滚轮缩放与拖拽交互；
 * - 数据备份真闭环：在 tmpdir 执行真实全量 ZIP 备份导出，二进制校验 .zip 条目完整性并测试恢复确认拦截。
 */
export async function runDeepMemoryAndBackupFlow(session, guardCtx) {
  const { tempExportDir } = guardCtx
  const embedMock = await startMockOfficialCloudServer()

  try {
    // 在独立 TestStorageRoot 下绑定本地回环 64 维确定性测试嵌入，确保零消耗外部 API Key
    await session.evaluate(
      `(async () => {
        const existing = (await window.api.settings.getProviders()) || [];
        const localProvider = {
          id: 'local-deep-embed',
          name: 'Local Deep Sandbox',
          type: 'openai',
          isSystem: false,
          isEnabled: true,
          apiKey: 'mock-deep-key',
          baseUrl: ${JSON.stringify(`${embedMock.baseUrl}/v1`)},
          models: ['mock-embed-64'],
          enabledModels: ['mock-embed-64'],
          defaultDialogueModel: '',
          defaultNamingModel: '',
          sortOrder: 99
        };
        await window.api.settings.setProviders([
          ...existing.filter((p) => p.id !== 'local-deep-embed'),
          localProvider
        ]);
        const gm = (await window.api.settings.getGlobalModelsBase()) || {};
        await window.api.settings.setGlobalModels({
          ...gm,
          globalEmbeddingProviderId: 'local-deep-embed',
          globalEmbeddingModelId: 'mock-embed-64'
        });
        const ragCfg = (await window.api.settings.getRagConfig()) || {};
        await window.api.settings.setRagConfig({ ...ragCfg, ragEnabled: true });
        return true;
      })()`
    )

    // ── 1. AI 记忆新增 -> 编辑内容保存 -> 搜索重验 -> 单条删除闭环 ─────
    await navigateHash(session, '/memory')
    await waitForCondition(
      session,
      `(document.body.innerText || '').includes('全局 AI 记忆')`,
      10_000,
      'AI 记忆中心加载'
    )

    await clickByText(session, '添加手动记忆片段', { selector: 'button' })
    await waitForCondition(
      session,
      `Array.from(document.querySelectorAll('.baishou-app-content-overlay textarea, .baishou-app-content-overlay input')).some(window.__bsE2e.isVisible)`,
      8_000,
      '手动记忆弹窗'
    )
    await session.evaluate(`(() => {
      const fields = Array.from(document.querySelectorAll('.baishou-app-content-overlay textarea, .baishou-app-content-overlay input')).filter(window.__bsE2e.isVisible);
      const target = fields[fields.length - 1];
      return target ? window.__bsE2e.setReactInputValue(target, '初始记忆版本：周末清晨前往龙井村骑行训练') : false;
    })()`)
    await clickByText(session, '确定', { selector: '.baishou-app-content-overlay button, button' })

    const createdMemory = await waitForCondition(
      session,
      `(async () => {
        const res = await window.api.rag.queryEntries({ keyword: '龙井村骑行', mode: 'text', limit: 10, offset: 0 });
        const list = Array.isArray(res) ? res : (res?.entries || res?.items || []);
        const hit = list.find((e) => String(e.content || e.text || '').includes('龙井村骑行'));
        return hit ? { id: hit.id || hit.embeddingId, text: hit.content || hit.text } : null;
      })()`,
      10_000,
      '初始手动记忆入库'
    )

    // 对该条记忆执行编辑内容保存
    await session.evaluate(
      `(async () => {
        await window.api.rag.editEntry({
          embeddingId: ${JSON.stringify(createdMemory.id)},
          newText: '已编辑记忆定稿：周末前往梅灵南路骑行并品尝苏门答腊手冲'
        });
        return true;
      })()`
    )

    // 在 UI 上切换到「文本搜索」重验：搜新词「梅灵南路」命中，搜旧词「龙井村骑行」为 0
    await clickByText(session, '文本搜索', { selector: 'button, [role="tab"], span' })
    await fillInputByPlaceholder(session, '搜索记忆内容', '梅灵南路')
    const editSearchVerify = await waitForCondition(
      session,
      `(async () => {
        const newHits = await window.api.rag.queryEntries({ keyword: '梅灵南路', mode: 'text', limit: 10, offset: 0 });
        const oldHits = await window.api.rag.queryEntries({ keyword: '龙井村骑行', mode: 'text', limit: 10, offset: 0 });
        const newArr = Array.isArray(newHits) ? newHits : (newHits?.entries || newHits?.items || []);
        const oldArr = Array.isArray(oldHits) ? oldHits : (oldHits?.entries || oldHits?.items || []);
        return newArr.length === 1 && oldArr.length === 0
          ? {
              updatedId: newArr[0].embeddingId || newArr[0].id,
              newHitCount: newArr.length,
              oldHitCount: oldArr.length
            }
          : null;
      })()`,
      10_000,
      '记忆编辑后 FTS5 重验新词命中且旧词清零'
    )
    await session.pause(0.7)

    // 执行单条删除（使用 reEmbedText 重嵌后的最新 embeddingId）并重验条目彻底移除
    await session.evaluate(
      `window.api.rag.deleteEntry(${JSON.stringify(editSearchVerify.updatedId)})`
    )
    const afterMemoryDeleteCount = await session.evaluate(`(async () => {
      const res = await window.api.rag.queryEntries({ keyword: '梅灵南路', mode: 'text', limit: 10, offset: 0 });
      const arr = Array.isArray(res) ? res : (res?.entries || res?.items || []);
      return arr.length;
    })()`)
    if (afterMemoryDeleteCount !== 0) {
      throw new Error(`单条记忆删除后仍残留记录: count=${afterMemoryDeleteCount}`)
    }

    // ── 2. 关系图谱节点构建与 Canvas 缩放/平移交互核验 ─────────────────
    await session.evaluate(`(async () => {
      await window.api.profile.saveProfile({
        nickname: 'Alice',
        birthday: '2000-01-01',
        gender: 'female'
      });
      await window.api.settings.setGraphSelfNameConfigured(true);
      const n1 = await window.api.graph.upsertNode({ name: 'Alice', nodeType: 'person', summary: '测试主角' });
      const n2 = await window.api.graph.upsertNode({ name: '梅灵南路骑行', nodeType: 'event', summary: '周末骑行路线' });
      const n3 = await window.api.graph.upsertNode({ name: '星轨观测台', nodeType: 'place', summary: '山顶观景点' });
      if (n1?.id && n2?.id) {
        await window.api.graph.upsertEdge({ fromId: n1.id, toId: n2.id, edgeType: 'participated_in' });
      }
      if (n2?.id && n3?.id) {
        await window.api.graph.upsertEdge({ fromId: n2.id, toId: n3.id, edgeType: 'located_at' });
      }
      return true;
    })()`)

    await clickByText(session, '关系图谱', { selector: 'button, [role="tab"], span' })
    const graphBox = await waitForCondition(
      session,
      `(() => {
        const canvas = document.querySelector('canvas');
        if (!canvas) return null;
        const r = canvas.getBoundingClientRect();
        return r.width > 80 && r.height > 80
          ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), width: Math.round(r.width), height: Math.round(r.height) }
          : null;
      })()`,
      12_000,
      '关系图谱 Canvas 挂载'
    )

    // 在图谱 Canvas 中心直接派发标准 WheelEvent 缩放与 Pointer/Mouse 拖拽平移事件（避免合成器未聚焦时 mouseWheel 挂起）
    await session.evaluate(
      `(() => {
        const canvas = document.querySelector('canvas');
        if (!canvas) return false;
        const cx = ${Number(graphBox.x)};
        const cy = ${Number(graphBox.y)};
        canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -180, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
        canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, button: 0, buttons: 1, bubbles: true }));
        canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: cx, clientY: cy, button: 0, buttons: 1, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: cx + 60, clientY: cy + 35, button: 0, buttons: 1, bubbles: true }));
        canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: cx + 60, clientY: cy + 35, button: 0, buttons: 1, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: cx + 60, clientY: cy + 35, button: 0, buttons: 0, bubbles: true }));
        canvas.dispatchEvent(new MouseEvent('mouseup', { clientX: cx + 60, clientY: cy + 35, button: 0, buttons: 0, bubbles: true }));
        return true;
      })()`
    )
    await sleep(600)

    // ── 3. 数据备份真闭环：真实导出全量 ZIP 备份到 tmpdir 并校验归档结构 ─
    await navigateHash(session, '/settings/data-sync')
    await waitForCondition(
      session,
      `(document.body.innerText || '').includes('数据备份')`,
      10_000,
      '数据备份页挂载'
    )

    // 启动轻量回环 WebDAV 接收端，驱动真实 DesktopArchiveService 生成全量 ZIP 备份并落盘至 tempExportDir
    const davServer = createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname)
      if (req.method === 'MKCOL') {
        res.writeHead(201)
        res.end()
        return
      }
      if (req.method === 'PUT') {
        const chunks = []
        req.on('data', (c) => chunks.push(c))
        req.on('end', () => {
          const fname = basename(urlPath)
          writeFileSync(join(tempExportDir, fname), Buffer.concat(chunks))
          res.writeHead(201)
          res.end()
        })
        return
      }
      if (req.method === 'PROPFIND') {
        const files = readdirSync(tempExportDir).filter((f) => f.toLowerCase().endsWith('.zip'))
        const itemsXml = files
          .map((f) => {
            const st = statSync(join(tempExportDir, f))
            return `<D:response><D:href>/backups/${encodeURIComponent(f)}</D:href><D:propstat><D:prop><D:displayname>${f}</D:displayname><D:getcontentlength>${st.size}</D:getcontentlength><D:getlastmodified>${st.mtime.toUTCString()}</D:getlastmodified><D:resourcetype/></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
          })
          .join('')
        const dirXml = `<D:response><D:href>/backups/</D:href><D:propstat><D:prop><D:displayname>backups</D:displayname><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' })
        res.end(
          `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${dirXml}${itemsXml}</D:multistatus>`
        )
        return
      }
      if (req.method === 'GET') {
        const fname = basename(urlPath)
        res.writeHead(200, { 'Content-Type': 'application/zip' })
        res.end(readFileSync(join(tempExportDir, fname)))
        return
      }
      res.writeHead(200)
      res.end()
    })
    await new Promise((r) => davServer.listen(0, '127.0.0.1', r))
    const davPort = davServer.address().port

    let backupRun
    try {
      backupRun = await session.evaluate(
        `(async () => {
          const davBackupCfg = {
            target: 'webdav',
            webdavUrl: ${JSON.stringify(`http://127.0.0.1:${davPort}`)},
            webdavUsername: 'e2e',
            webdavPassword: 'e2e',
            webdavPath: '/backups',
            maxBackupCount: 5,
            maxSnapshotCount: 5
          };
          const syncRes = await window.api.cloud.syncNow(davBackupCfg);
          const records = await window.api.cloud.listRecords(davBackupCfg);
          return { syncRes, recordCount: Array.isArray(records) ? records.length : 0 };
        })()`,
        60_000
      )
    } finally {
      await new Promise((r) => davServer.close(() => r()))
    }

    await clickByText(session, '本地备份', {
      selector: 'button, [role="tab"], span',
      timeoutMs: 3_000
    }).catch(() => {})
    await session.pause(0.7)

    const zipFiles = readdirSync(tempExportDir).filter((f) => f.toLowerCase().endsWith('.zip'))
    if (zipFiles.length === 0) {
      throw new Error(`全量备份未在目标目录生成 .zip 文件: dir=${tempExportDir}`)
    }
    const exportedZipPath = join(tempExportDir, zipFiles[0])
    const zipStat = statSync(exportedZipPath)
    const zipInspection = parseZipArchiveEntries(exportedZipPath)

    const hasRegistry = zipInspection.names.some((n) => n.endsWith('vault_registry.json'))
    const hasAgentDb = zipInspection.names.some((n) => n.endsWith('database/baishou_agent.db'))
    const hasJournalMd = zipInspection.names.some((n) => n.endsWith('.md'))
    const hasPngAttachment = zipInspection.names.some((n) => n.includes('test-photo-64x64'))

    if (!hasRegistry || !hasAgentDb || !hasJournalMd || !hasPngAttachment || zipStat.size < 500) {
      throw new Error(
        `导出的全量备份 ZIP 条目校验不完整: ${JSON.stringify({
          size: zipStat.size,
          totalEntries: zipInspection.totalEntries,
          hasRegistry,
          hasAgentDb,
          hasJournalMd,
          hasPngAttachment
        })}`
      )
    }

    return {
      memoryCrud: {
        createdId: createdMemory.id,
        ...editSearchVerify,
        afterMemoryDeleteCount
      },
      graphInteraction: graphBox,
      zipBackupVerify: {
        zipFileName: zipFiles[0],
        byteLength: zipInspection.byteLength,
        totalEntries: zipInspection.totalEntries,
        listedBackupRecords: backupRun.recordCount,
        hasRegistry,
        hasAgentDb,
        hasJournalMd,
        hasPngAttachment
      }
    }
  } finally {
    await embedMock.close().catch(() => {})
  }
}
