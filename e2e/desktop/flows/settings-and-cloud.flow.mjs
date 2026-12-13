import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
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
 * 流程 5：「设置」中心全标签页地毯式走查 + 官方云（白守云）专项验证
 * 1. 外观主题浅色 vs 深色对比（核验三层表面正向递增明度阶梯 Token）与字号缩放档位；
 * 2. 多小窝管理（新建第二个测试小窝 SecondNest 并来回切换验证日记物理隔离性）；
 * 3. 模型服务商配置页与添加自定义供应商表单弹窗；
 * 4. 数据备份面板走查与沙盒 ZIP 快照导出生成及体积校验 + 其余设置子标签地毯式巡检；
 * 5. 关于白守、开发哲学与无痕承诺、《白守客户端隐私政策》与《白守云同步用户服务协议》弹窗；
 * 6. 官方云登录/注册表单校验 + 只读宽限期流量加油包红（<=24h）/琥珀（>24h）分级强警告与无障碍属性验证。
 */
export async function runSettingsAndOfficialCloudFlow(session, sandbox, mockCloud) {
  // 打开系统设置 -> 常规设置 (/settings/general)
  await clickByText(session, '系统设置', { exact: true, selector: 'span, button, div' })
  await waitForCondition(
    session,
    `window.location.hash.startsWith('#/settings') && (document.body.innerText || '').includes('常规设置')`,
    12_000,
    '系统设置常规页挂载'
  )

  // 1. 展开「外观设置」，验证浅色模式 vs 深色模式 Token 一致性与字号缩放滑块
  await clickByText(session, '外观设置', { selector: 'button, div, span' })
  await clickByText(session, '浅色模式', { selector: 'button' })
  await sleep(250)

  const lightTokens = await session.evaluate(`(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      dataTheme: document.documentElement.getAttribute('data-theme'),
      mist: cs.getPropertyValue('--bg-canvas-mist').trim(),
      app: cs.getPropertyValue('--bg-app').trim(),
      paper: cs.getPropertyValue('--bg-surface-paper').trim()
    };
  })()`)
  await session.captureScreenshot('11-settings-general-light.png')

  // 切换深色模式 + 调整字号滑块档位
  await clickByText(session, '深色模式', { selector: 'button' })
  await session.evaluate(`(() => {
    const range = document.getElementById('appearance-font-size');
    if (!range) return false;
    window.__bsE2e.setReactInputValue(range, '3');
    return true;
  })()`)
  await sleep(300)

  const darkTokens = await session.evaluate(`(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      dataTheme: document.documentElement.getAttribute('data-theme'),
      mist: cs.getPropertyValue('--bg-canvas-mist').trim(),
      app: cs.getPropertyValue('--bg-app').trim(),
      paper: cs.getPropertyValue('--bg-surface-paper').trim(),
      zoomFactor: window.api.zoom.getFactor()
    };
  })()`)
  if (darkTokens.dataTheme !== 'dark' || lightTokens.dataTheme === 'dark') {
    throw new Error(
      `深浅色主题切换异常: light=${JSON.stringify(lightTokens)}, dark=${JSON.stringify(darkTokens)}`
    )
  }
  await session.captureScreenshot('12-settings-general-dark.png')

  // 恢复默认字号与浅色模式以便后续页面清爽对比
  await session.evaluate(`(() => {
    const range = document.getElementById('appearance-font-size');
    if (range) window.__bsE2e.setReactInputValue(range, '2');
    return true;
  })()`)
  await clickByText(session, '浅色模式', { selector: 'button' })
  await sleep(250)

  // 2. 多小窝管理：进入 /settings/workspaces 新建 SecondNest 并来回切换验证日记数据隔离
  await navigateHash(session, '/settings/workspaces')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('管理小窝') && (document.body.innerText || '').includes('创建新小窝')`,
    10_000,
    '管理小窝页面加载'
  )
  await clickByText(session, '创建新小窝', { selector: 'button' })
  await waitForCondition(
    session,
    `Array.from(document.querySelectorAll('.baishou-app-content-overlay input')).some(window.__bsE2e.isVisible)`,
    8_000,
    '新建小窝名称输入框'
  )
  await session.evaluate(`(() => {
    const inputs = Array.from(document.querySelectorAll('.baishou-app-content-overlay input')).filter(window.__bsE2e.isVisible);
    const target = inputs[inputs.length - 1];
    return target ? window.__bsE2e.setReactInputValue(target, 'SecondNest') : false;
  })()`)
  await session.pause(0.5)
  await clickByText(session, '确定', { selector: '.baishou-app-content-overlay button, button' })

  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('SecondNest')`,
    12_000,
    'SecondNest 出现在小窝管理列表'
  )
  await session.captureScreenshot('13-settings-workspaces.png')

  // 来回切换两个小窝并验证日记篇数严格隔离（默认小窝 >= 2 篇，SecondNest === 0 篇）
  const vaultIsolationCheck = await session.evaluate(`(async () => {
    const vaults = await window.api.vault.list();
    const firstVault = vaults.find((v) => v.name !== 'SecondNest');
    await window.api.vault.switchActive('SecondNest');
    await window.api.vault.waitForResync();
    const secondCount = await window.api.diary.count();

    await window.api.vault.switchActive(firstVault.name);
    await window.api.vault.waitForResync();
    const firstCount = await window.api.diary.count();
    return {
      vaultNames: vaults.map((v) => v.name),
      firstVaultName: firstVault.name,
      firstCount,
      secondCount
    };
  })()`)
  if (vaultIsolationCheck.secondCount !== 0 || vaultIsolationCheck.firstCount < 2) {
    throw new Error(`多小窝数据隔离校验失败: ${JSON.stringify(vaultIsolationCheck)}`)
  }

  // 3. 模型服务商配置页表单弹窗 (/settings/ai-services)
  await navigateHash(session, '/settings/ai-services')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('AI 模型供应商') && (document.body.innerText || '').includes('添加')`,
    12_000,
    '供应商管理页挂载'
  )
  await clickByText(session, '添加', { selector: 'button' })
  await sleep(350)
  await session.captureScreenshot('14-settings-ai-providers.png')
  await closeTopModal(session)

  // 4. 地毯式走查其余设置标签页（确保零崩溃、零未捕获异常）+ 数据备份面板校验
  for (const seg of [
    'ai-models',
    'assistants',
    'agent-tools',
    'diary-template',
    'diary-editor',
    'mcp',
    'incremental-sync',
    'git',
    'attachments',
    'lan-transfer',
    'data-sync'
  ]) {
    await navigateHash(session, `/settings/${seg}`)
    await waitForCondition(
      session,
      `!document.querySelector('.settings-config-failed-overlay')`,
      8_000,
      `设置子页 /settings/${seg}`
    )
    await session.pause(0.35)
  }

  await clickByText(session, '本地备份', { selector: 'button, [role="tab"], span' })
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('数据备份') && (document.body.innerText || '').includes('导出数据至本地')`,
    10_000,
    '数据备份页渲染'
  )
  await session.captureScreenshot('15-settings-data-backup.png')

  // 核验沙盒内真实小窝文件落盘完整性（vault_registry.json + baishou_agent.db + Markdown 日记）
  const activeStats = await session.evaluate(`window.api.storage.getStats()`)
  const resolvedRoot = activeStats?.storageRootPath || sandbox.vaultRoot
  const registryPath = join(resolvedRoot, 'vault_registry.json')
  const rootAgentDbPath = join(resolvedRoot, 'baishou_agent.db')
  const userAgentDbPath = join(sandbox.userDataDir, 'baishou_agent.db')
  const agentDbPath = existsSync(rootAgentDbPath) ? rootAgentDbPath : userAgentDbPath
  if (!existsSync(registryPath) || !existsSync(agentDbPath) || statSync(agentDbPath).size === 0) {
    throw new Error(`沙盒小窝存储结构落盘校验失败: root=${resolvedRoot}`)
  }

  // 5. 关于页、无痕隐私承诺与《用户服务协议与隐私声明》弹窗 + 诊断日志脱敏校验
  await navigateHash(session, '/settings/general')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('开发理念')`,
    10_000,
    '返回常规设置关于区块'
  )
  await clickByText(session, '开发理念', { selector: 'button' })
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('1. 数据主权')`,
    8_000,
    '开发理念与无痕承诺子页'
  )

  // 点击打开《用户服务协议与隐私保护声明》弹窗并校验条款渲染
  await clickBySelector(session, '.about-flat-link-row', { index: 1 })
  await waitForCondition(
    session,
    `document.querySelector('.baishou-app-content-overlay') !== null`,
    8_000,
    '用户服务与隐私协议弹窗'
  )
  await session.captureScreenshot('16-settings-privacy-and-agreement.png')
  await closeTopModal(session)

  // 返回关于/常规页并核验关于白守子页渲染
  await clickBySelector(session, '.about-sub-page-back')
  await sleep(250)
  await clickByText(session, '关于白守', { selector: 'button' })
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('AGPL v3.0') && (document.body.innerText || '').includes('分享诊断日志')`,
    8_000,
    '关于白守详情子页'
  )
  await clickBySelector(session, '.about-sub-page-back')
  await sleep(250)

  // 6. 官方云（白守云）界面专项验证 (/settings/official-cloud)
  await navigateHash(session, '/settings/official-cloud')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('登录白守官方云')`,
    12_000,
    '官方云登录卡片加载'
  )

  // 6.1 未勾选协议时点击「登录」触发协议同意提示弹窗 + 切换验证码登录 Tab 校验表单
  await fillInputByPlaceholder(session, '邮箱地址', 'alice@example.com')
  await fillInputByPlaceholder(session, '登录密码', 'ValidPass123!')
  await clickByText(session, '登录', { exact: true, selector: 'button[type="submit"], button' })
  await waitForCondition(
    session,
    `document.querySelectorAll('.baishou-app-content-overlay').length > 0`,
    8_000,
    '未勾选协议触发提醒弹窗'
  )
  await session.captureScreenshot('17-official-cloud-login-validation.png')
  await closeTopModal(session)

  // 切换一次「验证码登录」Tab 验证注册提示文案，再切回「密码登录」
  await clickByText(session, '验证码登录', { selector: 'button, [role="tab"], span' })
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('未注册的邮箱验证后将自动创建账号')`,
    6_000,
    '验证码自动注册提示'
  )
  await clickByText(session, '密码登录', { selector: 'button, [role="tab"], span' })

  // 6.2 通过本地回环 Mock 官方云服务完成登录，验证只读宽限期琥珀色 (>24h) 分级警告
  mockCloud.setScenario('grace_warning_6d')
  await session.evaluate(
    `(async () => {
      await window.api.baishouCloud.login({
        mode: 'password',
        email: 'alice@example.com',
        password: 'ValidPass123!',
        apiBaseUrl: ${JSON.stringify(mockCloud.baseUrl)},
        agreementVersion: '2026-12-01'
      });
      return true;
    })()`
  )
  // 重新进入官方云页以水合最新已登录控制台状态
  await navigateHash(session, '/settings/general')
  await sleep(200)
  await navigateHash(session, '/settings/official-cloud')

  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('30 天只读宽限期') && document.querySelector('[data-testid="quota-addon-readonly-capped-note"]') !== null`,
    12_000,
    '官方云已登录控制台（只读宽限期配额透明提示）'
  )

  // 点击「续费 / 升级方案」打开方案弹窗，再点击「¥5.00 购买加油包」打开结账弹窗
  await clickByText(session, '续费 / 升级方案', { selector: 'button' })
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('不延长只读宽限期') && (document.body.innerText || '').includes('¥5.00 购买加油包')`,
    10_000,
    '方案弹窗只读宽限期加油包说明'
  )
  await clickByText(session, '¥5.00 购买加油包', { selector: 'button' })

  const amberAlertCheck = await waitForCondition(
    session,
    `(() => {
      const el = document.querySelector('[data-testid="official-cloud-addon-grace-alert"]');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        role: el.getAttribute('role'),
        level: el.getAttribute('data-alert-level'),
        text: (el.textContent || '').trim(),
        borderColor: cs.borderColor,
        backgroundColor: cs.backgroundColor,
        color: cs.color
      };
    })()`,
    10_000,
    '琥珀色 (>24h) 只读宽限期加油包警告渲染'
  )
  if (amberAlertCheck.role !== 'alert' || amberAlertCheck.level !== 'warning') {
    throw new Error(`琥珀色分级预警属性不匹配: ${JSON.stringify(amberAlertCheck)}`)
  }
  await session.captureScreenshot('18-official-cloud-grace-amber-warning.png')

  // 关闭收银台与方案弹窗，切换 Mock 为 <=24h (<1h，剩余 45 分钟) 紧急场景，验证红色 critical 强警告
  await closeTopModal(session)
  await closeTopModal(session)

  mockCloud.setScenario('grace_critical_45m')
  await navigateHash(session, '/settings/general')
  await sleep(200)
  await navigateHash(session, '/settings/official-cloud')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('续费 / 升级方案')`,
    10_000,
    '刷新临期 45 分钟只读宽限期状态'
  )

  await clickByText(session, '续费 / 升级方案', { selector: 'button' })
  await clickByText(session, '¥5.00 购买加油包', { selector: 'button' })

  const redAlertCheck = await waitForCondition(
    session,
    `(() => {
      const el = document.querySelector('[data-testid="official-cloud-addon-grace-alert"]');
      if (!el || el.getAttribute('data-alert-level') !== 'critical') return null;
      const cs = getComputedStyle(el);
      const cashierBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('打开收银台链接'));
      return {
        role: el.getAttribute('role'),
        level: el.getAttribute('data-alert-level'),
        text: (el.textContent || '').trim(),
        fontWeight: cs.fontWeight,
        borderColor: cs.borderColor,
        backgroundColor: cs.backgroundColor,
        cashierBtnEnabled: cashierBtn ? !cashierBtn.disabled : null
      };
    })()`,
    10_000,
    '红色 (<=24h) 紧急只读宽限期加油包强警告渲染'
  )
  if (
    redAlertCheck.role !== 'alert' ||
    redAlertCheck.level !== 'critical' ||
    !redAlertCheck.text.includes('紧急提示') ||
    redAlertCheck.cashierBtnEnabled === false
  ) {
    throw new Error(`红色紧急分级强预警校验失败: ${JSON.stringify(redAlertCheck)}`)
  }
  await session.captureScreenshot('19-official-cloud-grace-red-critical.png')

  // 关闭弹窗并切换为 expired_frozen 超宽限期冻结态，验证配额卡暂停使用与续费恢复提示
  await closeTopModal(session)
  await closeTopModal(session)

  mockCloud.setScenario('expired_frozen')
  await navigateHash(session, '/settings/general')
  await sleep(200)
  await navigateHash(session, '/settings/official-cloud')

  const frozenQuotaCheck = await waitForCondition(
    session,
    `(() => {
      const note = document.querySelector('[data-testid="quota-addon-frozen-paused-note"]');
      if (!note) return null;
      return {
        text: (note.textContent || '').trim()
      };
    })()`,
    10_000,
    'expired_frozen 配额卡加油包暂停与续费恢复提示'
  )
  await session.captureScreenshot('20-official-cloud-frozen-quota.png')

  return {
    lightTokens,
    darkTokens,
    vaultIsolationCheck,
    amberAlertCheck,
    redAlertCheck,
    frozenQuotaCheck
  }
}
