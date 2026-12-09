import { sleep } from '../cdp-client.mjs'
import {
  clickBySelector,
  clickByText,
  closeTopModal,
  fillInputByPlaceholder,
  waitForCondition
} from '../dom-helpers.mjs'
import { closeAllOpenModals } from './attach-restore.helper.mjs'

/**
 * 附着模式第 5 阶段：「系统设置」全标签页可视化走查（深浅色主题切换、字号缩放、供应商弹窗、备份、隐私协议与官方云）
 */
export async function runAttachSettingsShowcaseStage(session, snapshot) {
  await clickByText(session, '系统设置', { exact: true, selector: 'span, button, div' })
  await waitForCondition(
    session,
    `window.location.hash.startsWith('#/settings') && (document.body.innerText || '').includes('常规设置')`,
    10_000,
    '系统设置常规页挂载'
  )

  await clickByText(session, '外观设置', { selector: 'button, div, span' })
  await clickByText(session, '浅色模式', { selector: 'button' })
  await session.pause(1.0)

  await clickByText(session, '深色模式', { selector: 'button' })
  await session.pause(1.0)
  await session.evaluate(`(() => {
    const range = document.getElementById('appearance-font-size');
    return range ? window.__bsE2e.setReactInputValue(range, '3') : false;
  })()`)
  await sleep(1300)

  await session.evaluate(`(() => {
    const range = document.getElementById('appearance-font-size');
    return range ? window.__bsE2e.setReactInputValue(range, '2') : false;
  })()`)
  await clickByText(session, '浅色模式', { selector: 'button' })
  await session.pause(0.8)

  await clickByText(session, '供应商管理', { exact: true, selector: 'span, button, div' })
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('AI 模型供应商')`,
    10_000,
    '供应商管理页挂载'
  )
  await clickByText(session, '添加', { exact: true, selector: 'button' })
  await session.pause(1.0)
  await closeTopModal(session)

  for (const navLabel of [
    '全局默认模型',
    '伙伴管理',
    'MCP 服务',
    '日记格式',
    '增量同步',
    '数据备份'
  ]) {
    await clickByText(session, navLabel, { exact: true, selector: 'span, button, div' })
    await session.pause(0.75)
  }

  await clickByText(session, '本地备份', { selector: 'button, [role="tab"], span' })
  await session.pause(1.0)

  await clickByText(session, '常规设置', { exact: true, selector: 'span, button, div' })
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('开发理念')`,
    8_000,
    '常规设置关于区块'
  )
  await clickByText(session, '开发理念', { selector: 'button' })
  await session.pause(0.9)

  await clickBySelector(session, '.about-flat-link-row', { index: 0 })
  await session.pause(1.0)
  await closeTopModal(session)

  await clickBySelector(session, '.about-flat-link-row', { index: 1 })
  await session.pause(1.0)
  await closeTopModal(session)

  await clickBySelector(session, '.about-sub-page-back')
  await sleep(300)
  await clickByText(session, '关于白守', { selector: 'button' })
  await session.pause(1.0)
  await clickBySelector(session, '.about-sub-page-back')
  await sleep(300)

  await clickByText(session, '官方云同步', { exact: true, selector: 'span, button, div' })
  if (snapshot.cloudLoggedIn) {
    await waitForCondition(
      session,
      `(document.body.innerText || '').includes('云端账户与会员身份') || (document.body.innerText || '').includes('续费 / 升级方案')`,
      10_000,
      '官方云已登录控制台加载'
    )
    await session.pause(1.0)
    await clickByText(session, '续费 / 升级方案', { selector: 'button', timeoutMs: 5_000 }).catch(
      () => {}
    )
    await session.pause(1.1)
    await clickByText(session, '购买加油包', { selector: 'button', timeoutMs: 4_000 }).catch(
      () => {}
    )
    await session.pause(1.2)
    await closeAllOpenModals(session)
  } else {
    await waitForCondition(
      session,
      `(document.body.innerText || '').includes('登录白守官方云')`,
      10_000,
      '官方云登录页加载'
    )
    await fillInputByPlaceholder(session, '邮箱地址', 'alice@example.com')
    await fillInputByPlaceholder(session, '登录密码', 'ValidPass123!')
    await clickByText(session, '登录', { exact: true, selector: 'button[type="submit"], button' })
    await session.pause(1.0)
    await closeAllOpenModals(session)
    await clickByText(session, '验证码登录', { selector: 'button, [role="tab"], span' })
    await session.pause(0.9)
    await clickByText(session, '密码登录', { selector: 'button, [role="tab"], span' })
  }
}
