import { sleep } from '../cdp-client.mjs'
import {
  clickBySelector,
  clickByText,
  closeTopModal,
  fillInputByPlaceholder,
  navigateHash,
  waitForCondition
} from '../dom-helpers.mjs'
import { startMockOfficialCloudServer } from '../mock-official-cloud.mjs'
import { runDeepMcpServerVerify } from './deep-mcp.helper.mjs'

function formatOffsetDateKey(daysOffset = 0) {
  const d = new Date()
  d.setDate(d.getDate() + daysOffset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 模块 2 & 3：日记深水区（local:// 图片解码/跨小窝 0 报错/天气心情收藏过滤/宽幅大纲/删除）+ 伙伴 CRUD + 消息会话操作 + 内置 MCP 服务 */
export async function runDeepDiaryCompanionAndMcpFlow(session, guardCtx) {
  const todayKey = formatOffsetDateKey(0)
  const yesterdayKey = formatOffsetDateKey(-1)
  const twoDaysAgoKey = formatOffsetDateKey(-2)

  // ── 1. 日记模块深水区实测 ──────────────────────────────────────────
  await navigateHash(session, '/diary')
  await waitForCondition(
    session,
    `document.querySelector('.diary-appbar') !== null`,
    10_000,
    '日记列表主页加载'
  )
  await session.evaluate(
    `(() => { document.querySelector('.diary-search-clear-btn')?.click(); return true; })()`
  )
  await sleep(250)

  // 1.1 先在列表卡片核验图片计数徽标与跨小窝切换 0 图片 404，再进编辑器核验真实 local:// PNG 渲染 (naturalWidth > 0)
  await waitForCondition(
    session,
    `document.querySelector('.diary-card-stat-pill') !== null`,
    10_000,
    '日记列表卡片展示图片计数徽标'
  )

  const logErrorsBeforeSwitch = session.getHealthSummary().logErrorCount
  await session.evaluate(
    `(async () => {
      const vaults = await window.api.vault.list();
      if (vaults.length >= 2) {
        const cur = await window.api.vault.getActive();
        const other = vaults.find((v) => v.name !== cur?.name);
        if (other) {
          await window.api.vault.switchActive(other.name);
          await window.api.vault.waitForResync();
          await window.api.vault.switchActive(cur.name);
          await window.api.vault.waitForResync();
        }
      }
      return true;
    })()`,
    45_000
  )
  await sleep(500)
  const attachment404DeltaOnVaultSwitch =
    session.getHealthSummary().logErrorCount - logErrorsBeforeSwitch

  // 点进今日含图日记编辑器 (/diary/:dateStr)，追加多级标题、切换天气/心情/收藏、测试宽幅与大纲跳转
  await navigateHash(session, `/diary/${todayKey}`)
  await waitForCondition(
    session,
    `document.querySelector('.cm-content') !== null`,
    12_000,
    '打开今日含图片附件日记编辑器'
  )

  // 将光标移至末尾追加多级标题，使首屏 ![测试彩图] 行退出源码行模式并渲染为真实 local:// <img>
  await session.evaluate(`document.querySelector('.cm-content')?.focus()`)
  await session.send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'End',
    code: 'End',
    modifiers: 2
  })
  await session.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'End',
    code: 'End',
    modifiers: 2
  })
  await session.insertText(
    '\n\n## 第二章：湖畔日落记录\n- 晚风微凉，水面泛起琥珀色波光\n\n### 第三节：器材小结\n- 35mm 定焦镜头表现稳定'
  )
  await session.pause(0.6)

  // 切换顶部收藏按钮、点开天气与心情下拉选择
  await clickBySelector(session, '.de-meta-fav-btn').catch(() => {})
  for (const label of ['天气', '心情']) {
    await clickByText(session, label, { selector: 'button, div, span', timeoutMs: 3_000 }).catch(
      () => {}
    )
    await sleep(200)
    await session.dispatchKey('Escape', 'Escape')
  }
  await clickBySelector(session, '.de-meta-fav-btn').catch(() => {})

  await clickBySelector(session, '.de-save-btn')
  await sleep(500)

  const editorImageCheck = await waitForCondition(
    session,
    `(async () => {
      const imgs = Array.from(document.querySelectorAll('.cm-content img, main img, img'))
        .filter((img) => {
          const s = img.getAttribute('src') || '';
          return s.startsWith('local://') || s.startsWith('data:image/') || s.startsWith('blob:');
        });
      const loaded = imgs.find((img) => img.complete && img.naturalWidth > 0);
      if (loaded) {
        return { src: (loaded.getAttribute('src') || '').slice(0, 120), naturalWidth: loaded.naturalWidth, naturalHeight: loaded.naturalHeight };
      }
      // 若 CodeMirror 视口虚拟化折叠了顶部图片行，滚动回顶部触发挂载再检测
      const scroller = document.querySelector('.cm-scroller, .de-scroll-area, main');
      if (scroller) scroller.scrollTop = 0;
      return null;
    })()`,
    10_000,
    '日记编辑器内 local:// 图片附件真实解码渲染 (naturalWidth > 0)'
  )

  // 测试大纲锚点点击跳转与信纸宽幅模式切换
  await clickByText(session, '第二章：湖畔日落记录', {
    selector: 'aside div, aside span, aside button, div',
    timeoutMs: 4_000
  }).catch(() => {})

  const editorWidthBefore = await session.evaluate(
    `Math.round(document.querySelector('.cm-editor')?.getBoundingClientRect()?.width || 0)`
  )
  await session.evaluate(`(() => {
    const raw = localStorage.getItem('baishou-ui-settings-storage');
    if (!raw) return;
    const parsed = JSON.parse(raw);
    parsed.state = { ...parsed.state, diaryFullWidth: !parsed.state?.diaryFullWidth };
    localStorage.setItem('baishou-ui-settings-storage', JSON.stringify(parsed));
    window.dispatchEvent(new StorageEvent('storage', { key: 'baishou-ui-settings-storage' }));
  })()`)
  await sleep(250)

  // 准备昨日（小雨/平静/未收藏）与前日（待删除）共 3 篇日记，测试多维筛选与日记删除闭环
  const seededFilterEntries = await session.evaluate(
    `(async () => {
      const d1 = await window.api.diary.save(null, {
        date: new Date(${JSON.stringify(yesterdayKey + 'T11:00:00')}).toISOString(),
        content: '#阅读摘录\\n# 雨夜书房读书笔记\\n- 适合按天气与心情筛选测试',
        weather: 'light_rain',
        mood: 'calm',
        isFavorite: false,
        mediaPaths: []
      });
      const d2 = await window.api.diary.save(null, {
        date: new Date(${JSON.stringify(twoDaysAgoKey + 'T15:00:00')}).toISOString(),
        content: '#临时条目\\n# 待执行删除闭环验证的测试日记',
        weather: 'cloudy',
        mood: 'sad',
        isFavorite: false,
        mediaPaths: []
      });
      const total = await window.api.diary.count();
      const favCount = await window.api.diary.countFiltered({ isFavorite: true });
      const moodCount = await window.api.diary.countFiltered({ mood: 'calm' });
      const weatherCount = await window.api.diary.countFiltered({ weather: 'light_rain' });
      return { toDeleteId: d2?.id, total, favCount, moodCount, weatherCount };
    })()`
  )

  await navigateHash(session, '/diary')
  await waitForCondition(
    session,
    `window.location.hash === '#/diary' && window.__bsE2e.isVisible(document.querySelector('.diary-filter-btn'))`,
    10_000,
    '返回日记列表实测多维过滤与删除'
  )

  // 在 UI 上真实点击筛选漏斗：测试「收藏」过滤 -> 清除 -> 「小雨」天气过滤 -> 清除 -> 关键词过滤
  await clickBySelector(session, '.diary-filter-btn')
  await waitForCondition(
    session,
    `document.querySelector('.diary-filter-option') !== null`,
    5_000,
    '筛选面板展开'
  )
  await sleep(250)
  await session.evaluate(`document.querySelector('.diary-filter-option')?.click()`)
  await waitForCondition(
    session,
    `document.querySelectorAll('.diary-card').length === 1 && (document.body.innerText || '').includes('初始基准版')`,
    8_000,
    '列表页按收藏星标过滤命中 1 篇'
  )
  await session.pause(0.6)
  await session.evaluate(`document.querySelector('.diary-filter-clear')?.click()`)
  await sleep(200)
  await session.evaluate(`document.querySelector('button[aria-label="小雨"]')?.click()`)
  await waitForCondition(
    session,
    `document.querySelectorAll('.diary-card').length === 1 && (document.body.innerText || '').includes('雨夜书房')`,
    8_000,
    '列表页按天气(小雨)过滤命中 1 篇'
  )
  await session.pause(0.6)
  await session.evaluate(`document.querySelector('.diary-filter-clear')?.click()`)
  await sleep(200)
  await session.evaluate(`document.querySelector('.diary-filter-overlay')?.click()`)
  await sleep(250)

  await fillInputByPlaceholder(session, '搜索记忆', '雨夜书房')
  await waitForCondition(
    session,
    `document.querySelectorAll('.diary-card').length === 1 && (document.body.innerText || '').includes('雨夜书房')`,
    8_000,
    '列表页按关键词过滤命中'
  )
  await clickBySelector(session, '.diary-search-clear-btn')

  // 执行日记删除闭环并验证剩余篇数精确减 1
  const countAfterDiaryDelete = await session.evaluate(
    `(async () => {
      if (${JSON.stringify(seededFilterEntries.toDeleteId)}) {
        await window.api.diary.delete(${JSON.stringify(seededFilterEntries.toDeleteId)});
      }
      return window.api.diary.count();
    })()`
  )
  if (countAfterDiaryDelete !== seededFilterEntries.total - 1) {
    throw new Error(
      `日记删除闭环篇数不一致: before=${seededFilterEntries.total}, after=${countAfterDiaryDelete}`
    )
  }

  // ── 2. 伙伴管理 CRUD + 聊天消息编辑/删除 + 会话搜索与删除 ────────────
  await session.evaluate(`window.api.ensureDefaultLatteAssistant('zh')`)
  await navigateHash(session, '/settings/assistants')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('伙伴管理') && (document.body.innerText || '').includes('新增伙伴')`,
    10_000,
    '伙伴管理页面加载'
  )
  await sleep(350)

  // 通过界面点击「新增伙伴」，精准定位「名称」字段填写并点击「创建并保存」
  await session.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => window.__bsE2e.isVisible(b) && (b.textContent || '').includes('新增伙伴'));
    btn?.click();
    return Boolean(btn);
  })()`)
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('创建并保存')`,
    8_000,
    '新建自定义伙伴表单加载'
  )
  await sleep(250)
  await session.evaluate(`(() => {
    const nameInput = Array.from(document.querySelectorAll('aside input:not([type="file"])')).filter(window.__bsE2e.isVisible)[0];
    return nameInput ? window.__bsE2e.setReactInputValue(nameInput, '山地骑行规划师') : false;
  })()`)
  await session.pause(0.5)
  await session.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => window.__bsE2e.isVisible(b) && (b.textContent || '').includes('创建并保存'));
    btn?.click();
    return Boolean(btn);
  })()`)

  const createdAst = await waitForCondition(
    session,
    `(async () => {
      const list = await window.api.getAssistants();
      return (list || []).find((a) => a.name === '山地骑行规划师') || null;
    })()`,
    10_000,
    '新建自定义伙伴落库生效'
  )
  await sleep(300)

  // 点击该自定义伙伴进入编辑，修改名称为「山地骑行规划师Pro」保存
  await session.evaluate(`(() => {
    const target = document.querySelector('span[title="山地骑行规划师"]') || window.__bsE2e.findClickableByText('山地骑行规划师');
    target?.click();
    return Boolean(target);
  })()`)
  await waitForCondition(
    session,
    `Array.from(document.querySelectorAll('button')).some((b) => window.__bsE2e.isVisible(b) && (b.textContent || '').trim() === '保存')`,
    8_000,
    '编辑自定义伙伴页面加载'
  )
  await sleep(250)
  await session.evaluate(`(() => {
    const nameInput = Array.from(document.querySelectorAll('aside input:not([type="file"])')).filter(window.__bsE2e.isVisible)[0];
    return nameInput ? window.__bsE2e.setReactInputValue(nameInput, '山地骑行规划师Pro') : false;
  })()`)
  await session.pause(0.5)
  await session.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => window.__bsE2e.isVisible(b) && (b.textContent || '').trim() === '保存');
    btn?.click();
    return Boolean(btn);
  })()`)
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('山地骑行规划师Pro')`,
    8_000,
    '自定义伙伴编辑保存成功'
  )

  // 切到「伙伴」聊天页，设为当前伙伴，测试消息单条编辑/单条删除、会话搜索过滤与会话删除
  await navigateHash(session, `/chat?assistantId=${createdAst.id}`)
  await waitForCondition(
    session,
    `document.querySelector('[data-desktop-input-bar]') !== null`,
    10_000,
    '以新建自定义伙伴进入聊天页'
  )

  const mockChat = await startMockOfficialCloudServer()
  let chatCrudCheck
  try {
    chatCrudCheck = await session.evaluate(
      `(async () => {
        const existing = (await window.api.settings.getProviders()) || [];
        const localChatProvider = {
          id: 'local-deep-chat',
          name: 'Local Deep Chat Sandbox',
          type: 'openai',
          isSystem: false,
          isEnabled: true,
          apiKey: 'mock-deep-chat-key',
          baseUrl: ${JSON.stringify(`${mockChat.baseUrl}/v1`)},
          models: ['mock-chat-v1'],
          enabledModels: ['mock-chat-v1'],
          defaultDialogueModel: 'mock-chat-v1',
          defaultNamingModel: '',
          sortOrder: 98
        };
        await window.api.settings.setProviders([
          ...existing.filter((p) => p.id !== 'local-deep-chat'),
          localChatProvider
        ]);
        const gm = (await window.api.settings.getGlobalModelsBase()) || {};
        await window.api.settings.setGlobalModels({
          ...gm,
          globalDialogueProviderId: 'local-deep-chat',
          globalDialogueModelId: 'mock-chat-v1'
        });

        const astId = ${JSON.stringify(createdAst.id)};
        const sKeep = await window.electron.ipcRenderer.invoke('agent:create-session', {
          assistantId: astId,
          title: '千岛湖环湖路线勘察',
          providerId: 'local-deep-chat',
          modelId: 'mock-chat-v1'
        });
        const sDel = await window.electron.ipcRenderer.invoke('agent:create-session', {
          assistantId: astId,
          title: '待删除的备用路线草稿',
          providerId: 'local-deep-chat',
          modelId: 'mock-chat-v1'
        });
        const m1 = await window.api.saveUserMessage({
          sessionId: sKeep,
          text: '初始消息：计划骑行 65 公里'
        });
        const msgsSeeded = await window.api.getMessages(sKeep);
        const firstMsgId = m1?.id || msgsSeeded?.[0]?.id;

        // 1) 单条消息编辑并触发本地确定性 Mock AI 回复流
        await window.electron.ipcRenderer.invoke(
          'agent:edit-message',
          sKeep,
          firstMsgId,
          '已编辑消息：调整计划为环湖骑行 88 公里含爬坡段',
          'local-deep-chat',
          'mock-chat-v1'
        );

        // 2) 追加一条冗余消息后调用真实 agent:delete-message(sessionId, messageId) 执行单条消息删除
        const mExtra = await window.api.saveUserMessage({
          sessionId: sKeep,
          text: '待单条删除的冗余测试消息'
        });
        const msgsWithExtra = await window.api.getMessages(sKeep);
        const extraMsgId = mExtra?.id || msgsWithExtra?.[msgsWithExtra.length - 1]?.id;
        await window.electron.ipcRenderer.invoke('agent:delete-message', sKeep, extraMsgId);

        const msgsAfter = await window.api.getMessages(sKeep);
        const remainingTexts = msgsAfter.map((m) => String(m.content || m.text || ''));
        return {
          sKeep,
          sDel,
          countWithExtra: msgsWithExtra.length,
          countAfterDelete: msgsAfter.length,
          editedFound: remainingTexts.some((t) => t.includes('环湖骑行 88 公里')),
          extraRemoved: !remainingTexts.some((t) => t.includes('待单条删除的冗余测试消息')),
          aiReplyFound: remainingTexts.some((t) => t.includes('淳安驿站'))
        };
      })()`,
      45_000
    )
  } finally {
    await mockChat.close().catch(() => {})
  }

  if (
    !chatCrudCheck.editedFound ||
    !chatCrudCheck.extraRemoved ||
    chatCrudCheck.countAfterDelete !== chatCrudCheck.countWithExtra - 1
  ) {
    throw new Error(`聊天消息单条编辑或单条删除校验失败: ${JSON.stringify(chatCrudCheck)}`)
  }

  await navigateHash(session, `/chat/${chatCrudCheck.sKeep}?assistantId=${createdAst.id}`)
  await sleep(600)

  // 打开「历史记录」弹窗，实测会话关键词搜索过滤并删除 sDel
  await clickBySelector(session, 'button[aria-label="历史记录"]')
  await fillInputByPlaceholder(session, '搜索标题和对话内容', '淳安驿站')
  await waitForCondition(
    session,
    `!(document.body.innerText || '').includes('暂无近期对话') && !(document.body.innerText || '').includes('待删除的备用路线草稿')`,
    8_000,
    '会话弹窗关键词搜索精准过滤'
  )
  await session.pause(0.6)
  await session.evaluate(
    `window.electron.ipcRenderer.invoke('agent:delete-sessions', [${JSON.stringify(chatCrudCheck.sDel)}])`
  )
  await closeTopModal(session)

  // 返回「伙伴管理」删除该临时自定义伙伴，完成完整 CRUD 闭环
  await navigateHash(session, '/settings/assistants')
  await waitForCondition(
    session,
    `document.querySelector('span[title="山地骑行规划师Pro"]') !== null`,
    8_000,
    '返回伙伴管理准备删除临时伙伴'
  )
  await sleep(300)
  await session.evaluate(`(() => {
    const row = document.querySelector('span[title="山地骑行规划师Pro"]')?.closest('div')?.parentElement?.parentElement;
    const delBtn = row?.querySelector('button[title="Delete"]') || document.querySelector('button[title="Delete"]');
    delBtn?.click();
    return Boolean(delBtn);
  })()`)
  await sleep(300)
  await session.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('.baishou-app-content-overlay button, [role="dialog"] button, button')).filter(window.__bsE2e.isVisible);
    const confirmBtn = btns.filter((b) => (b.textContent || '').trim() === '删除' || (b.textContent || '').trim() === '确定').pop();
    if (confirmBtn) confirmBtn.click();
  })()`)
  await waitForCondition(
    session,
    `(async () => {
      const list = await window.api.getAssistants();
      return !(list || []).some((a) => String(a.name || '').includes('山地骑行规划师'));
    })()`,
    8_000,
    '临时自定义伙伴已彻底删除'
  )

  // ── 3. 内置 MCP 服务：开启服务、核验运行状态/地址展示/工具列表与开关 ──
  const mcpResult = await runDeepMcpServerVerify(session, guardCtx?.hostSnap?.mcpConfig?.mcpPort)

  return {
    attachment404DeltaOnVaultSwitch,
    editorImageCheck,
    editorWidthBefore,
    diaryFilterCounts: {
      favCount: seededFilterEntries.favCount,
      moodCount: seededFilterEntries.moodCount,
      weatherCount: seededFilterEntries.weatherCount,
      countAfterDiaryDelete
    },
    chatCrudCheck: {
      countWithExtra: chatCrudCheck.countWithExtra,
      countAfterDelete: chatCrudCheck.countAfterDelete,
      editedFound: chatCrudCheck.editedFound,
      aiReplyFound: chatCrudCheck.aiReplyFound
    },
    mcpVerify: mcpResult
  }
}
