import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CdpSession, sleep, waitForMainRendererTarget } from '../cdp-client.mjs'
import {
  clickBySelector,
  clickByText,
  closeTopModal,
  fillInputByPlaceholder,
  installDomHelpers,
  navigateHash,
  waitForCondition
} from '../dom-helpers.mjs'
import {
  captureHostStateSnapshot,
  closeAllOpenModals,
  restoreHostStateSnapshot
} from './attach-restore.helper.mjs'
import { runAttachSettingsShowcaseStage } from './attach-settings-showcase.helper.mjs'

const DEMO_VAULT_BASE_NAME = 'AI自动巡检演示小窝'
const DEMO_MEMORY_TAG = '[AI巡检临时记忆]'
const DEMO_MEMORY_CONTENT = `${DEMO_MEMORY_TAG} 偏爱危地马拉手冲咖啡，常在清晨记录星轨观测台笔记`

function formatOffsetDateKey(daysOffset = 0) {
  const d = new Date()
  d.setDate(d.getDate() + daysOffset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 针对已运行开发实例 (:9333) 的全模块可视化交互巡检：
 * 1. 前置采集原小窝、增量同步开关、主题模式、字号缩放与当前路由快照；
 * 2. 新建并切入专用临时测试小窝 + 绑定 tmpdir 临时目录，以肉眼可清晰观赏的步进走完全模块；
 * 3. finally 中 100% 逆序回滚复原宿主原状，绝不关闭用户的 pnpm dev:desktop 进程。
 */
export async function runAttachLiveShowcaseFlow(port, options = {}) {
  const startedAt = Date.now()
  const stepDelayMs = options.stepDelayMs > 0 ? options.stepDelayMs : 850
  const tempDir = mkdtempSync(join(tmpdir(), 'baishou-attach-showcase-'))
  const tempJournalsDir = join(tempDir, 'Journals')
  mkdirSync(tempJournalsDir, { recursive: true })

  const target = await waitForMainRendererTarget(port, 15_000)
  const session = new CdpSession(target.webSocketDebuggerUrl, {
    stepDelayMs,
    screenshotDir: options.screenshotDir || null
  })
  await session.connect(15_000)
  await session.bringToFront()
  await installDomHelpers(session)

  let snapshot = null
  let demoVaultName = null
  let externalJournalsBound = false
  const createdSessionIds = []

  try {
    snapshot = await captureHostStateSnapshot(session)
    if (!snapshot?.activeVaultName) {
      throw new Error('当前开发实例尚未激活任何小窝，请先完成首次引导后再运行 --attach --showcase')
    }

    const candidateName = snapshot.existingVaultNames.includes(DEMO_VAULT_BASE_NAME)
      ? `${DEMO_VAULT_BASE_NAME}_${String(Date.now()).slice(-4)}`
      : DEMO_VAULT_BASE_NAME

    // ── 1. 进入「管理小窝」通过界面新建并切入专用临时演示小窝 ─────────
    await clickByText(session, '系统设置', { exact: true, selector: 'span, button, div' })
    await navigateHash(session, '/settings/workspaces')
    await waitForCondition(
      session,
      `(document.body.innerText || '').includes('管理小窝') && (document.body.innerText || '').includes('创建新小窝')`,
      10_000,
      '管理小窝页面挂载'
    )

    await clickByText(session, '创建新小窝', { selector: 'button' })
    await waitForCondition(
      session,
      `Array.from(document.querySelectorAll('.baishou-app-content-overlay input')).some(window.__bsE2e.isVisible)`,
      8_000,
      '创建新小窝输入框弹窗'
    )
    await session.evaluate(
      `(() => {
        const inputs = Array.from(document.querySelectorAll('.baishou-app-content-overlay input')).filter(window.__bsE2e.isVisible);
        const target = inputs[inputs.length - 1];
        return target ? window.__bsE2e.setReactInputValue(target, ${JSON.stringify(candidateName)}) : false;
      })()`
    )
    await session.pause(0.9)
    await clickByText(session, '确定', { selector: '.baishou-app-content-overlay button, button' })

    await waitForCondition(
      session,
      `(document.body.innerText || '').includes(${JSON.stringify(candidateName)})`,
      12_000,
      '专用演示小窝创建完成'
    )
    demoVaultName = candidateName

    await session.evaluate(
      `(async () => {
        await window.api.vault.switchActive(${JSON.stringify(demoVaultName)});
        await window.api.vault.waitForResync();
        await window.api.storage.setExternalJournalsDirectory(${JSON.stringify(tempJournalsDir)});
        await window.api.vault.waitForResync();
        return true;
      })()`
    )
    externalJournalsBound = true
    await session.pause(0.8)

    // ── 2. 「日记」模块全流程可视化演示 ───────────────────────────────
    const todayKey = formatOffsetDateKey(0)
    const yesterdayKey = formatOffsetDateKey(-1)

    // 点击左上角「系统设置」返回按钮退出设置层，回到主界面日记页
    await clickByText(session, '系统设置', { exact: true, selector: 'button, a, span, div' }).catch(
      () => {}
    )
    if (
      await session.evaluate(`window.location.hash.startsWith('#/settings')`).catch(() => false)
    ) {
      await navigateHash(session, '/diary')
    }
    await waitForCondition(
      session,
      `window.location.hash.startsWith('#/diary')`,
      10_000,
      '切回演示小窝日记主页'
    )
    await clickByText(session, '写日记', { selector: 'button' })
    await waitForCondition(
      session,
      `document.querySelector('.cm-content') !== null`,
      12_000,
      '日记编辑器挂载'
    )

    // 第一段 Markdown 写入并原地保存
    await clickBySelector(session, '.cm-content')
    await session.insertText(
      `#晨间随笔 #巡检演练\n# 春日山谷步道巡检笔记\n\n##### 08:30\n清晨沿着木栈道慢走，记录桌面端自动化可视化巡检要点：\n- 专用演示小窝与 tmpdir 100% 物理隔离\n- 验证标题、待办列表与标签高亮\n- [x] 生成第 1 份本地时光机快照`
    )
    await session.pause(0.9)
    await clickBySelector(session, '.de-save-btn')
    await waitForCondition(
      session,
      `(() => { const s = document.querySelector('.de-save-status'); return s && !s.classList.contains('is-dirty'); })()`,
      10_000,
      '第一版日记保存完成'
    )

    // 追加第二段正文并再次保存，生成第 2 份本地历史版本快照
    await session.evaluate(`(() => {
      const cm = document.querySelector('.cm-content');
      if (cm) cm.focus();
      return true;
    })()`)
    await session.insertText(
      `\n\n## 午后补充（第二版修改）\n- 新增用于时光机对比预览与回退恢复的测试段落`
    )
    await session.pause(0.9)
    await clickBySelector(session, '.de-save-btn')
    await waitForCondition(
      session,
      `(() => { const s = document.querySelector('.de-save-status'); return s && !s.classList.contains('is-dirty'); })()`,
      10_000,
      '第二版日记保存完成'
    )

    // 打开「历史版本 / 时光机」抽屉弹窗，切换差异对比、点击旧版本预览并点击恢复
    await clickBySelector(session, '.de-history-btn')
    await waitForCondition(
      session,
      `(() => {
        const overlay = document.querySelector('.baishou-app-content-overlay');
        if (!overlay) return null;
        const text = overlay.innerText || '';
        return text.includes('历史版本') && !text.includes('正在读取') && !text.includes('暂无历史版本');
      })()`,
      12_000,
      '历史版本时光机加载完成'
    )
    await session.pause(1.0)
    await clickByText(session, '差异对比', { selector: 'button, span' }).catch(() => {})
    await session.pause(1.0)
    await clickByText(session, '全文预览', { selector: 'button, span' }).catch(() => {})

    // 点击左侧时间线中的旧版本快照并点击底部恢复按钮（若存在二次确认一并点击确定）
    await clickByText(session, '保存前快照', {
      selector: '.baishou-app-content-overlay button, .baishou-app-content-overlay div',
      index: 1
    }).catch(() => {})
    await session.pause(0.9)
    await clickByText(session, '恢复', {
      selector: '.baishou-app-content-overlay button',
      timeoutMs: 3_000
    }).catch(() => {})
    await clickByText(session, '确定', {
      selector: '.baishou-app-content-overlay button',
      timeoutMs: 2_500
    }).catch(() => {})
    await closeAllOpenModals(session)

    // 补写昨日第 2 篇测试日记，返回列表页演示列表/网格切换、筛选与关键词搜索
    await session.evaluate(
      `(async () => {
        const yesterday = new Date(${JSON.stringify(yesterdayKey + 'T10:00:00')});
        await window.api.diary.save(null, {
          date: yesterday.toISOString(),
          content: '#手冲记录 #周末实验\\n# 危地马拉手冲与星轨观测台笔记\\n\\n- 水温 91 度，研磨度中细\\n- 检索锚点关键词：星轨观测台',
          weather: 'sunny',
          mood: 'happy',
          isFavorite: true,
          mediaPaths: []
        });
        return true;
      })()`
    )

    await clickBySelector(session, '.de-back-btn')
    await waitForCondition(
      session,
      `document.querySelector('.diary-appbar') !== null`,
      10_000,
      '返回日记列表主页'
    )

    await clickByText(session, '列表', { selector: 'button, [role="tab"], span' })
    await clickByText(session, '网格', { selector: 'button, [role="tab"], span' })
    await fillInputByPlaceholder(session, '搜索记忆', '星轨观测台')
    await waitForCondition(
      session,
      `(document.body.innerText || '').includes('找到 1 篇')`,
      10_000,
      '日记搜索命中 1 篇'
    )
    await session.pause(1.0)
    await clickBySelector(session, '.diary-search-clear-btn')

    // ── 3. 「伙伴」模块交互可视化演示 ─────────────────────────────────
    const seededCompanion = await session.evaluate(`(async () => {
      await window.api.ensureDefaultLatteAssistant('zh');
      const assistants = await window.api.getAssistants();
      const ast = (Array.isArray(assistants) && (assistants.find((a) => a.isDefault) || assistants[0])) || null;
      const astId = ast ? String(ast.id) : 'system-latte';

      const s1 = await window.electron.ipcRenderer.invoke('agent:create-session', {
        assistantId: astId,
        title: '[巡检演示] 周末山地骑行随身清单'
      });
      await window.api.saveUserMessage({
        sessionId: s1,
        text: '请帮我核对一份周末短途骑行的补胎工具与饮水清单。'
      });

      const s2 = await window.electron.ipcRenderer.invoke('agent:create-session', {
        assistantId: astId,
        title: '[巡检演示] 待清理的临时草稿对话'
      });
      await window.api.saveUserMessage({
        sessionId: s2,
        text: '这是一条自动化可视化巡检创建的临时会话，结束后将自动无痕清理。'
      });
      return { astId, s1, s2 };
    })()`)
    createdSessionIds.push(seededCompanion.s1, seededCompanion.s2)

    await clickByText(session, '伙伴', { exact: true, selector: 'span, button, div' })
    await waitForCondition(
      session,
      `window.location.hash.startsWith('#/chat') && document.querySelector('[data-desktop-input-bar]') !== null`,
      12_000,
      '伙伴对话主页挂载'
    )

    await clickBySelector(session, 'button[aria-label="历史记录"]')
    await waitForCondition(
      session,
      `(document.body.innerText || '').includes('[巡检演示] 周末山地骑行随身清单')`,
      8_000,
      '历史会话弹窗渲染'
    )
    await session.pause(1.0)
    await session.evaluate(
      `window.electron.ipcRenderer.invoke('agent:update-session-title', ${JSON.stringify(seededCompanion.s1)}, '[巡检演示] 周末骑行装备定稿')`
    )
    await closeTopModal(session)

    await navigateHash(session, `/chat/${seededCompanion.s1}?assistantId=${seededCompanion.astId}`)
    await waitForCondition(
      session,
      `(document.body.innerText || '').includes('周末短途骑行的补胎工具')`,
      8_000,
      '切换到测试会话展示消息'
    )
    await session.pause(0.9)
    await clickBySelector(session, 'button[aria-label="新对话"]')

    await clickBySelector(session, 'header button')
    await session.pause(0.9)
    await closeAllOpenModals(session)
    await session.dispatchKey('Escape', 'Escape')

    await session.evaluate(`(() => {
      const editable = document.querySelector('[data-desktop-input-bar] [contenteditable="true"], [data-desktop-input-bar] textarea');
      if (editable) editable.focus();
      return Boolean(editable);
    })()`)
    await session.insertText('正在演示伙伴多行输入体验：第一行草稿测试')
    await session.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Enter',
      code: 'Enter',
      modifiers: 8
    })
    await session.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Enter',
      code: 'Enter',
      modifiers: 8
    })
    await session.insertText('第二行：接下来依次展开更多工具菜单与模型选择浮层')
    await session.pause(0.9)

    await clickBySelector(session, 'button[title="更多操作"]')
    await session.pause(0.9)
    await session.dispatchKey('Escape', 'Escape')

    await clickBySelector(session, 'button[aria-label="切换模型"]')
    await session.pause(1.0)
    await session.dispatchKey('Escape', 'Escape')

    await session.evaluate(`(() => {
      const editable = document.querySelector('[data-desktop-input-bar] textarea, [data-desktop-input-bar] [contenteditable="true"]');
      if (!editable) return;
      if ('value' in editable) window.__bsE2e.setReactInputValue(editable, '');
      else editable.textContent = '';
    })()`)

    // ── 4. 「回忆（AI 记忆）」与关系图谱力导向画布演示 ────────────────
    await clickByText(session, 'AI 记忆', { exact: true, selector: 'span, button, div' })
    await waitForCondition(
      session,
      `window.location.hash.startsWith('#/memory') && (document.body.innerText || '').includes('全局 AI 记忆')`,
      12_000,
      'AI 记忆页面挂载'
    )

    await clickByText(session, '添加手动记忆片段', { selector: 'button' })
    await waitForCondition(
      session,
      `Array.from(document.querySelectorAll('.baishou-app-content-overlay input, .baishou-app-content-overlay textarea')).some(window.__bsE2e.isVisible)`,
      8_000,
      '手动记忆弹窗挂载'
    )
    await session.evaluate(
      `(() => {
        const fields = Array.from(document.querySelectorAll('.baishou-app-content-overlay textarea, .baishou-app-content-overlay input')).filter(window.__bsE2e.isVisible);
        const target = fields[fields.length - 1];
        return target ? window.__bsE2e.setReactInputValue(target, ${JSON.stringify(DEMO_MEMORY_CONTENT)}) : false;
      })()`
    )
    await session.pause(0.9)
    await clickByText(session, '确定', { selector: '.baishou-app-content-overlay button, button' })

    await waitForCondition(
      session,
      `(document.body.innerText || '').includes('星轨观测台笔记')`,
      15_000,
      '新增手动记忆片段渲染'
    )

    await clickByText(session, '文本搜索', { selector: 'button, [role="tab"], span' })
    await fillInputByPlaceholder(session, '搜索记忆内容', '星轨观测台')
    await session.pause(1.1)

    const ftsHits = await session.evaluate(`(async () => {
      const diaryHits = await window.api.diary.search('星轨观测台');
      const ragHits = await window.api.rag.queryEntries({ query: '星轨观测台', mode: 'text', page: 1, pageSize: 10 });
      const items = Array.isArray(ragHits) ? ragHits : (ragHits?.entries || ragHits?.items || []);
      return {
        diaryCount: Array.isArray(diaryHits) ? diaryHits.length : (diaryHits?.entries?.length ?? 0),
        memoryCount: items.length
      };
    })()`)

    // 切换到「关系图谱」停留展示力导向画布
    await clickByText(session, '关系图谱', { selector: 'button, [role="tab"], span' })
    const graphInfo = await waitForCondition(
      session,
      `(() => {
        if (!window.location.hash.includes('/memory/graph')) return null;
        const canvas = document.querySelector('canvas');
        if (canvas) {
          const r = canvas.getBoundingClientRect();
          if (r.width > 50 && r.height > 50) {
            return { hasCanvas: true, width: Math.round(r.width), height: Math.round(r.height) };
          }
        }
        const text = document.body.innerText || '';
        return text.includes('关系图谱') || text.includes('关系图')
          ? { hasCanvas: false, width: 0, height: 0 }
          : null;
      })()`,
      12_000,
      '关系图谱力导向视图挂载'
    )
    await sleep(2400)

    // ── 5. 「系统设置」全标签页走查（深浅色切换、字号缩放、弹窗与官方云）─
    await runAttachSettingsShowcaseStage(session, snapshot)

    const rendererHealth = session.getHealthSummary()
    return {
      ok: true,
      mode: 'attach-showcase',
      port,
      durationMs: Date.now() - startedAt,
      restoredTargetVault: snapshot.activeVaultName,
      ftsHits,
      graphInfo,
      health: { renderer: rendererHealth }
    }
  } finally {
    await restoreHostStateSnapshot(session, {
      snapshot,
      demoVaultName,
      createdSessionIds,
      demoMemoryTag: DEMO_MEMORY_TAG,
      externalJournalsBound,
      tempDir
    })
  }
}
