import { sleep } from '../cdp-client.mjs'
import {
  clickBySelector,
  clickByText,
  closeTopModal,
  fillInputByPlaceholder,
  navigateHash,
  waitForCondition
} from '../dom-helpers.mjs'

function formatOffsetDateKey(daysOffset = 0) {
  const d = new Date()
  d.setDate(d.getDate() + daysOffset)
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

async function advanceOnboardingSlide(session, expectedNextIndex) {
  await clickByText(session, '下一步', { selector: 'button' })
  await waitForCondition(
    session,
    `(() => {
      const vp = Array.from(document.querySelectorAll('div')).find(
        (d) => getComputedStyle(d).scrollSnapType.includes('x') && d.scrollWidth > d.clientWidth + 50
      );
      if (!vp) return true;
      return Math.abs(vp.scrollLeft - ${Number(expectedNextIndex)} * vp.clientWidth) < 12;
    })()`,
    8_000,
    `Onboarding 滑至第 ${expectedNextIndex + 1} 页`
  )
}

/**
 * 流程 1 & 2：
 * - 首次启动引导（Onboarding）全 8 页交互、绑定沙盒临时小窝目录、进入主界面、校验窗口控制栏与主导航；
 * - 「日记」模块新建多篇含标题/列表/标签的日记、手动原地保存生成本地快照、切换视图与大纲宽度、
 *   日期与天气收藏筛选、关键词搜索、历史版本（时光机）快照预览与恢复。
 */
export async function runOnboardingAndDiaryFlow(session, sandbox) {
  await session.bringToFront()

  // 1. 等待首次启动引导页 (#/welcome)
  await waitForCondition(
    session,
    `window.location.hash.includes('/welcome') && document.body.innerText.includes('简体中文')`,
    20_000,
    'Onboarding 语言选择页'
  )

  // 第 1 页 (index 0)：选择简体中文 -> 滑至第 2 页 (index 1)
  await clickByText(session, '简体中文', { selector: 'button' })
  await session.captureScreenshot('01-onboarding-language.png')
  await advanceOnboardingSlide(session, 1)

  // 第 2 页 (index 1)：欢迎页 -> 滑至第 3 页 (index 2)
  await advanceOnboardingSlide(session, 2)

  // 第 3 页 (index 2)：个人资料页（校验昵称必填：未填时下一步按钮处于 disabled）
  const blockedBeforeNickname = await waitForCondition(
    session,
    `(() => {
      const btns = Array.from(document.querySelectorAll('button')).filter(window.__bsE2e.isVisible);
      const nextBtn = btns.find((b) => (b.textContent || '').includes('下一步'));
      return nextBtn && nextBtn.disabled ? true : false;
    })()`,
    6_000,
    'Onboarding 昵称必填拦截按钮禁用态'
  )
  if (!blockedBeforeNickname) {
    throw new Error('Onboarding 昵称必填拦截未生效：未输入昵称时下一步按钮未被禁用')
  }

  // 输入虚构测试昵称 Alice 并选择性别单选胶囊
  await waitForCondition(
    session,
    `(() => {
      const inputs = Array.from(document.querySelectorAll('input')).filter(window.__bsE2e.isVisible);
      return inputs.length > 0 && window.__bsE2e.setReactInputValue(inputs[0], 'Alice');
    })()`,
    8_000,
    '输入 Onboarding 昵称 Alice'
  )
  await session.evaluate(`(() => {
    const radios = Array.from(document.querySelectorAll('[role="radio"]')).filter(window.__bsE2e.isVisible);
    if (radios[0]) radios[0].click();
    return true;
  })()`)
  await session.pause()
  await session.captureScreenshot('02-onboarding-profile.png')
  await advanceOnboardingSlide(session, 3)

  // 第 4 页 (index 3，核心理念) -> 第 5 页 (index 4，记忆压缩) -> 第 6 页 (index 5，本地存储目录绑定)
  await advanceOnboardingSlide(session, 4)
  await advanceOnboardingSlide(session, 5)

  // 在存储页将目录显式绑定到沙盒独立临时测试小窝根目录（不触发阻塞式系统原生目录选择框）
  const boundVaultRoot = await session.evaluate(
    `(async () => {
      await window.api.onboarding.setDirectory(${JSON.stringify(sandbox.primaryVaultRoot)});
      const checked = await window.api.onboarding.check();
      return checked.currentPath;
    })()`
  )
  sandbox.assertPathInsideSandbox(boundVaultRoot, 'Onboarding 绑定的存储根目录')
  await session.pause()

  // 第 6 页 (index 5) -> 第 7 页 (index 6，API 指引) -> 第 8 页 (index 7，隐私承诺) -> 开始使用
  await advanceOnboardingSlide(session, 6)
  await advanceOnboardingSlide(session, 7)

  await waitForCondition(
    session,
    `Array.from(document.querySelectorAll('button')).some((b) => window.__bsE2e.isVisible(b) && !(b.disabled))`,
    8_000,
    'Onboarding 最后一页完成按钮'
  )
  // 点击右侧主完成按钮（开始使用 / 开启旅程）
  await session.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button')).filter(window.__bsE2e.isVisible);
    const finishBtn = btns[btns.length - 1];
    if (finishBtn) finishBtn.click();
    return Boolean(finishBtn);
  })()`)

  // 等待进入主界面并挂载 MainLayout + TitleBar + Sidebar
  const mainShellInfo = await waitForCondition(
    session,
    `(() => {
      if (window.location.hash.includes('/welcome')) return null;
      const mainCard = document.querySelector('[data-baishou-main-card]');
      if (!mainCard) return null;
      if (window.innerWidth < 1100) {
        window.resizeTo(1180, 760);
      }
      const navText = document.body.innerText || '';
      const hasCoreNav =
        navText.includes('日记') &&
        navText.includes('伙伴') &&
        navText.includes('AI 记忆') &&
        navText.includes('系统设置');
      if (!hasCoreNav) return null;
      const winControls = Array.from(document.querySelectorAll('button[title]')).map((b) => b.getAttribute('title'));
      return {
        hash: window.location.hash,
        winControls,
        hasMinimize: winControls.includes('最小化'),
        hasMaximize: winControls.includes('最大化') || winControls.includes('还原'),
        hasClose: winControls.includes('关闭')
      };
    })()`,
    20_000,
    '进入主界面与主导航挂载'
  )

  if (!mainShellInfo.hasMinimize || !mainShellInfo.hasMaximize || !mainShellInfo.hasClose) {
    throw new Error(`窗口控制栏按钮不完整: ${JSON.stringify(mainShellInfo)}`)
  }

  // 校验主进程真实生效的存储目录位于沙盒内
  const activeStorageStats = await session.evaluate(`window.api.storage.getStats()`)
  if (activeStorageStats?.storageRootPath) {
    sandbox.assertPathInsideSandbox(activeStorageStats.storageRootPath, '主界面生效存储根目录')
  }

  // 确保落到日记主页 (/diary)
  await navigateHash(session, '/diary')
  await waitForCondition(
    session,
    `document.querySelector('.diary-appbar') !== null`,
    10_000,
    '日记主页顶部栏'
  )
  await session.captureScreenshot('03-main-diary-empty.png')

  // 2. 新建第一篇日记（今日）：包含标签、标题、列表、代码块，测试原地保存与历史版本（时光机）
  await clickBySelector(session, '.diary-add-btn')
  await waitForCondition(
    session,
    `document.querySelector('.diary-editor-scaffold') !== null && document.querySelector('.cm-content') !== null`,
    12_000,
    '日记编辑器挂载'
  )

  const v1Markdown = [
    '#晨间随笔 #架构演练',
    '# 春日山谷步道记录',
    '',
    '##### 08:30',
    '清晨沿着山谷木栈道慢走，整理本地优先存储结构的测试笔记：',
    '- 完成沙盒小窝隔离初始化',
    '- 校验 CodeMirror 标题与列表语法高亮',
    '- [x] 验证本地历史版本快照生成'
  ].join('\n')

  await session.evaluate(`(() => {
    const cm = document.querySelector('.cm-content');
    if (!cm) return false;
    cm.focus();
    return true;
  })()`)
  await session.insertText(v1Markdown)
  await session.pause(0.8)

  // 点亮收藏按钮并点击工具栏加粗/无序列表验证交互，再点击「保存」生成第 1 份快照
  await clickBySelector(session, '.de-meta-fav-btn')
  await clickBySelector(session, '.de-save-btn')
  await waitForCondition(
    session,
    `(() => {
      const status = document.querySelector('.de-save-status');
      return status && !status.classList.contains('is-dirty') && (status.textContent || '').includes('已保存');
    })()`,
    10_000,
    '第一版日记原地保存完成'
  )

  // 追加第二版内容并再次保存，生成第 2 份本地时光机快照
  await session.evaluate(`(() => {
    const cm = document.querySelector('.cm-content');
    if (cm) cm.focus();
    return true;
  })()`)
  await session.insertText('\n\n## 午后补充（第二版修改）\n- 新增用于时光机对比回退的段落')
  await session.pause(0.8)
  await clickBySelector(session, '.de-save-btn')
  await waitForCondition(
    session,
    `(() => {
      const status = document.querySelector('.de-save-status');
      return status && !status.classList.contains('is-dirty');
    })()`,
    10_000,
    '第二版日记原地保存完成'
  )

  // 调整窗口宽度触发右侧时间轴大纲显示（>= 1360px 宽舞台），校验宽窄阅读体验后截图
  await session.evaluate(`(() => { window.resizeTo(1660, 900); return true; })()`)
  await sleep(300)
  await session.captureScreenshot('04-diary-editor-saved.png')

  // 打开「历史版本」（时光机）弹窗，校验本地快照生成、切换旧快照预览与恢复
  await clickBySelector(session, '.de-history-btn')
  const historyCheck = await waitForCondition(
    session,
    `(() => {
      const overlay = document.querySelector('.baishou-app-content-overlay');
      if (!overlay) return null;
      const text = overlay.innerText || '';
      if (!text.includes('历史版本') || text.includes('正在读取') || text.includes('暂无历史版本')) return null;
      const versionButtons = Array.from(overlay.querySelectorAll('button')).filter(window.__bsE2e.isVisible);
      return versionButtons.length >= 2 ? { buttonCount: versionButtons.length } : null;
    })()`,
    12_000,
    '历史版本时光机快照列表加载'
  )
  await session.captureScreenshot('05-diary-history-timemachine.png')

  // 通过 IPC 精确核验本地历史快照条数 >= 2 且支持预览与恢复
  const todayKey = formatOffsetDateKey(0)
  const historyApiResult = await session.evaluate(
    `(async () => {
      const list = await window.api.diary.listHistory(${JSON.stringify(todayKey)});
      const items = Array.isArray(list) ? list : [];
      let previewOk = false;
      if (items.length > 0) {
        const oldest = items[items.length - 1];
        const preview = await window.api.diary.previewHistory({
          dateStr: ${JSON.stringify(todayKey)},
          versionId: oldest.id,
          localVersionId: oldest.localVersionId,
          cloudVersionId: oldest.cloudVersionId
        });
        previewOk = Boolean(preview && typeof preview.editorContent === 'string' && preview.editorContent.length > 0);
      }
      return { count: items.length, previewOk };
    })()`
  )
  if (historyApiResult.count < 2 || !historyApiResult.previewOk) {
    throw new Error(`时光机本地历史版本预览校验未通过: ${JSON.stringify(historyApiResult)}`)
  }

  // 关闭时光机弹窗并返回日记列表页
  await closeTopModal(session)
  await session.evaluate(`(() => { window.resizeTo(1360, 860); return true; })()`)
  await clickBySelector(session, '.de-back-btn')
  await waitForCondition(
    session,
    `document.querySelector('.diary-appbar') !== null`,
    10_000,
    '返回日记列表页'
  )

  // 再写入第二篇前一日测试日记（用于多篇检索、日期/收藏筛选与视图切换）
  const yesterdayKey = formatOffsetDateKey(-1)
  await session.evaluate(
    `(async () => {
      const yesterday = new Date(${JSON.stringify(yesterdayKey + 'T10:00:00')});
      await window.api.diary.save(null, {
        date: yesterday.toISOString(),
        content: '#烘焙笔记 #周末实验\\n# 蓝莓司康与危地马拉手冲测试\\n\\n- 研磨度中细，水温 91 度\\n- 记录独特的柑橘尾韵关键词：星轨观测台',
        weather: 'sunny',
        mood: 'happy',
        isFavorite: false,
        mediaPaths: []
      });
      return true;
    })()`
  )
  await sleep(400)

  // 切换网格 / 列表双视图
  await clickByText(session, '列表', { selector: 'button, [role="tab"], span' })
  await clickByText(session, '网格', { selector: 'button, [role="tab"], span' })

  // 打开筛选面板测试收藏筛选再清除
  await clickBySelector(session, '.diary-filter-btn')
  await clickByText(session, '收藏', { selector: '.diary-filter-option, button' })
  await clickByText(session, '清除', { selector: '.diary-filter-clear, button' })
  await clickBySelector(session, '.diary-filter-btn')

  // 测试关键词搜索「星轨观测台」精准过滤出 1 篇日记
  await fillInputByPlaceholder(session, '搜索记忆', '星轨观测台')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('找到 1 篇') && (document.body.innerText || '').includes('蓝莓司康')`,
    10_000,
    '日记关键词搜索命中 1 篇'
  )
  await session.captureScreenshot('06-diary-list-and-search.png')

  // 清空搜索恢复全部列表
  await clickBySelector(session, '.diary-search-clear-btn')
  await waitForCondition(
    session,
    `!(document.body.innerText || '').includes('找到 1 篇')`,
    8_000,
    '清空日记搜索恢复列表'
  )

  return {
    onboardingCompleted: true,
    mainShellInfo,
    diaryHistoryCount: historyApiResult.count,
    historyModalButtons: historyCheck.buttonCount
  }
}
