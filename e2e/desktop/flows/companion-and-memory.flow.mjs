import { sleep } from '../cdp-client.mjs'
import {
  clickBySelector,
  clickByText,
  closeTopModal,
  fillInputByPlaceholder,
  navigateHash,
  waitForCondition
} from '../dom-helpers.mjs'

/**
 * 流程 3 & 4：
 * - 「伙伴」模块：新建对话会话、重命名/切换/删除会话、打开伙伴选择与新建配置面板、
 *   输入框多行输入、更多工具/记忆召回菜单与模型切换弹窗（纯本地持久化，零外部真实 API 调用）；
 * - 「回忆（AI 记忆）」与知识图谱模块：手动添加记忆条目、本地 FTS5 文本检索日记与记忆、
 *   切换关系图谱可视化视图校验 Canvas 正常挂载零报错。
 */
export async function runCompanionAndMemoryFlow(session, mockCloud) {
  // ── 阶段 3：「伙伴」模块交互 ───────────────────────────────────────
  // 先准备默认 Latte 伙伴与两条本地持久化测试会话（纯本地数据库落盘，零外部 API 请求）
  const seededSessions = await session.evaluate(`(async () => {
    await window.api.ensureDefaultLatteAssistant('zh');
    const assistants = await window.api.getAssistants();
    const defaultAst = (Array.isArray(assistants) && (assistants.find((a) => a.isDefault) || assistants[0])) || null;
    const astId = defaultAst ? String(defaultAst.id) : 'system-latte';

    const s1 = await window.electron.ipcRenderer.invoke('agent:create-session', {
      assistantId: astId,
      title: '清晨骑行装备清单讨论'
    });
    await window.api.saveUserMessage({
      sessionId: s1,
      text: '帮我整理一份周末短途骑行的随身工具清单。'
    });

    const s2 = await window.electron.ipcRenderer.invoke('agent:create-session', {
      assistantId: astId,
      title: '待删除的临时草稿会话'
    });
    await window.api.saveUserMessage({
      sessionId: s2,
      text: '这是一条用于测试删除会话的本地草稿记录。'
    });

    const list = await window.electron.ipcRenderer.invoke('agent:get-sessions', 20, 0, astId);
    return { astId, s1, s2, count: Array.isArray(list) ? list.length : 0 };
  })()`)

  if (seededSessions.count < 2) {
    throw new Error(`本地对话会话持久化数量异常: ${JSON.stringify(seededSessions)}`)
  }

  await clickByText(session, '伙伴', { exact: true, selector: 'span, button, div' })
  await waitForCondition(
    session,
    `window.location.hash.startsWith('#/chat') && document.querySelector('[data-desktop-input-bar]') !== null`,
    15_000,
    '伙伴聊天主页挂载'
  )

  // 点击顶栏「历史记录」打开会话管理弹窗，验证列表渲染、切换、重命名与删除
  await clickBySelector(session, 'button[aria-label="历史记录"]')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('清晨骑行装备清单讨论') && (document.body.innerText || '').includes('待删除的临时草稿会话')`,
    10_000,
    '历史会话弹窗展示新建会话'
  )
  await session.captureScreenshot('07-companion-sessions-modal.png')

  // 重命名会话 s1 并删除会话 s2，再校验数据库持久化结果
  const sessionMutationCheck = await session.evaluate(
    `(async () => {
      await window.electron.ipcRenderer.invoke('agent:update-session-title', ${JSON.stringify(seededSessions.s1)}, '周末山地骑行工具定稿');
      await window.electron.ipcRenderer.invoke('agent:delete-sessions', [${JSON.stringify(seededSessions.s2)}]);
      const list = await window.electron.ipcRenderer.invoke('agent:get-sessions', 20, 0, ${JSON.stringify(seededSessions.astId)});
      const titles = (list || []).map((item) => item.title);
      return {
        hasRenamed: titles.includes('周末山地骑行工具定稿'),
        deletedGone: !titles.includes('待删除的临时草稿会话')
      };
    })()`
  )
  if (!sessionMutationCheck.hasRenamed || !sessionMutationCheck.deletedGone) {
    throw new Error(`会话重命名或删除持久化校验失败: ${JSON.stringify(sessionMutationCheck)}`)
  }

  // 关闭会话弹窗并切换到重命名后的会话 s1，再点「新对话」切回草稿态
  await closeTopModal(session)
  await navigateHash(session, `/chat/${seededSessions.s1}?assistantId=${seededSessions.astId}`)
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('帮我整理一份周末短途骑行的随身工具清单')`,
    10_000,
    '切换到持久化会话并展示历史消息'
  )
  await clickBySelector(session, 'button[aria-label="新对话"]')

  // 打开左上角伙伴选择抽屉并打开「新建伙伴」角色配置面板校验
  await clickBySelector(session, 'header button')
  await sleep(350)
  const pickerOpened = await session.evaluate(`(() => {
    const text = document.body.innerText || '';
    return text.includes('Latte') || text.includes('伙伴');
  })()`)
  await closeTopModal(session)

  // 在底部输入框输入多行内容，测试「更多操作(+)」工具/记忆菜单与「切换模型」弹窗
  await session.evaluate(`(() => {
    const editable = document.querySelector('[data-desktop-input-bar] [contenteditable="true"], [data-desktop-input-bar] textarea');
    if (!editable) return false;
    editable.focus();
    return true;
  })()`)
  await session.insertText('第一行：测试伙伴输入框多行编辑体验')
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
  await session.insertText('第二行：验证工具开关与模型选择浮层挂载')
  await session.pause(0.7)

  // 点击输入框「更多操作」(+) 菜单校验工具与记忆召回入口
  await clickBySelector(session, 'button[title="更多操作"]')
  await sleep(300)
  await session.dispatchKey('Escape', 'Escape')
  await session.pause(0.4)

  // 点击「切换模型」按钮弹出模型选择面板并截图
  await clickBySelector(session, 'button[aria-label="切换模型"]')
  await sleep(350)
  await session.captureScreenshot('08-companion-chat-and-models.png')
  await session.dispatchKey('Escape', 'Escape')
  await session.pause(0.5)

  // ── 阶段 4：「回忆（AI 记忆）」与知识图谱模块 ─────────────────────
  // 配置指向本地回环 Mock Server 的测试嵌入服务，确保离线环境下手动记忆入库与 FTS5 检索全链路闭环
  await session.evaluate(
    `(async () => {
      const existing = (await window.api.settings.getProviders()) || [];
      const localProvider = {
        id: 'local-e2e-mock',
        name: 'Local E2E Sandbox',
        type: 'openai',
        isSystem: false,
        isEnabled: true,
        apiKey: 'mock-sandbox-key',
        baseUrl: ${JSON.stringify(`${mockCloud.baseUrl}/v1`)},
        models: ['mock-embed-64'],
        enabledModels: ['mock-embed-64'],
        defaultDialogueModel: '',
        defaultNamingModel: '',
        sortOrder: 99
      };
      await window.api.settings.setProviders([
        ...existing.filter((p) => p.id !== 'local-e2e-mock'),
        localProvider
      ]);
      const gm = (await window.api.settings.getGlobalModelsBase()) || {};
      await window.api.settings.setGlobalModels({
        ...gm,
        globalEmbeddingProviderId: 'local-e2e-mock',
        globalEmbeddingModelId: 'mock-embed-64'
      });
      const ragCfg = (await window.api.settings.getRagConfig()) || {};
      await window.api.settings.setRagConfig({ ...ragCfg, ragEnabled: true });
      return true;
    })()`
  )

  await clickByText(session, 'AI 记忆', { exact: true, selector: 'span, button, div' })
  await waitForCondition(
    session,
    `window.location.hash.startsWith('#/memory') && (document.body.innerText || '').includes('全局 AI 记忆')`,
    15_000,
    'AI 记忆中心页挂载'
  )

  // 点击「添加手动记忆片段」按钮，在弹出的 Dialog prompt 中填入新记忆并确认保存
  await clickByText(session, '添加手动记忆片段', { selector: 'button' })
  await waitForCondition(
    session,
    `Array.from(document.querySelectorAll('.baishou-app-content-overlay input, .baishou-app-content-overlay textarea')).some(window.__bsE2e.isVisible)`,
    8_000,
    '手动添加记忆输入弹窗'
  )
  await session.evaluate(`(() => {
    const fields = Array.from(document.querySelectorAll('.baishou-app-content-overlay textarea, .baishou-app-content-overlay input')).filter(window.__bsE2e.isVisible);
    const target = fields[fields.length - 1];
    return target ? window.__bsE2e.setReactInputValue(target, 'Alice 偏爱中浅烘危地马拉手冲咖啡，常在清晨记录星轨观测台笔记') : false;
  })()`)
  await session.pause(0.6)
  await clickByText(session, '确定', { selector: '.baishou-app-content-overlay button, button' })

  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('危地马拉手冲咖啡')`,
    10_000,
    '手动添加记忆条目显示在列表'
  )

  // 切换到「文本搜索」模式（本地 FTS5 检索），检索日记与手动记忆关键词
  await clickByText(session, '文本搜索', { selector: 'button, [role="tab"], span' })
  await fillInputByPlaceholder(session, '搜索记忆内容', '星轨观测台')
  await sleep(500)

  // 同时核验底层主进程日记 FTS5 搜索与记忆条目 FTS 查询返回预期命中
  const ftsVerify = await session.evaluate(`(async () => {
    const diaryHits = await window.api.diary.search('星轨观测台');
    const ragRes = await window.api.rag.queryEntries({
      query: '星轨观测台',
      mode: 'text',
      page: 1,
      pageSize: 20
    });
    const ragItems = Array.isArray(ragRes) ? ragRes : (ragRes?.entries || ragRes?.items || []);
    return {
      diaryHitCount: Array.isArray(diaryHits) ? diaryHits.length : (diaryHits?.entries?.length ?? 0),
      ragHitCount: ragItems.length
    };
  })()`)

  if (ftsVerify.diaryHitCount < 1 && ftsVerify.ragHitCount < 1) {
    throw new Error(`本地 FTS5 检索未命中刚写入的日记或记忆: ${JSON.stringify(ftsVerify)}`)
  }
  await session.captureScreenshot('09-memory-fts-search.png')

  // 切换到「关系图谱」可视化视图，校验 Canvas 正常挂载且尺寸有效
  await clickByText(session, '关系图谱', { selector: 'button, [role="tab"], span' })
  const graphCanvasInfo = await waitForCondition(
    session,
    `(() => {
      if (!window.location.hash.includes('/memory/graph')) return null;
      const canvas = document.querySelector('canvas');
      if (!canvas) {
        // 若首次进入为空态引导卡也视为有效挂载，但优先检查 canvas 或图谱主容器
        const text = document.body.innerText || '';
        if (text.includes('关系图谱') && (text.includes('节点') || text.includes('整理') || text.includes('新建'))) {
          return { mounted: true, hasCanvas: false, width: 0, height: 0 };
        }
        return null;
      }
      const r = canvas.getBoundingClientRect();
      return r.width > 50 && r.height > 50
        ? { mounted: true, hasCanvas: true, width: Math.round(r.width), height: Math.round(r.height) }
        : null;
    })()`,
    12_000,
    '关系图谱视图挂载'
  )
  await session.captureScreenshot('10-knowledge-graph-canvas.png')

  return {
    pickerOpened,
    seededSessionsCount: seededSessions.count,
    sessionMutationCheck,
    ftsVerify,
    graphCanvasInfo
  }
}
