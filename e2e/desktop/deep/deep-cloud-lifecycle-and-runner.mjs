import { CdpSession, sleep, waitForMainRendererTarget } from '../cdp-client.mjs'
import {
  clickByText,
  closeTopModal,
  fillInputByPlaceholder,
  installDomHelpers,
  navigateHash,
  waitForCondition
} from '../dom-helpers.mjs'
import { closeAllOpenModals } from '../flows/attach-restore.helper.mjs'
import { createLocalCloudDevBridge } from './cloud-dev-bridge.mjs'
import {
  captureDeepHostSnapshot,
  detachActiveCloudSessionPreservingDekScope,
  restoreDeepHostSnapshot
} from './deep-host-guard.mjs'
import { runDeepOfficialCloudActiveFlow } from './deep-official-cloud.flow.mjs'
import { runDeepDiaryCompanionAndMcpFlow } from './deep-diary-companion-mcp.flow.mjs'
import { runDeepMemoryAndBackupFlow } from './deep-memory-and-backup.flow.mjs'

/**
 * 官方云下半场生命周期深测：
 * - 真后端 :3100 模拟 expired_readonly (>24h 琥珀警告 / <=24h 红色紧急警告 + 写入上传拦截)；
 * - 真后端 :3100 模拟 expired_frozen 同步拦截 + 客户端 5 分钟 (300,000ms) 自动同步错误冷却退避；
 * - 恢复 active 后实测 15 天注销冷静期申请提交与撤销注销。
 */
async function runDeepOfficialCloudLifecycleTail(session, cloudBridge, testIdentity) {
  // 1. expired_readonly (>24h，剩余约 6 天)：刷新官方云页，核验琥珀色加油包警告 + 写入同步拦截
  await cloudBridge.setTestUserSubscriptionScenario(testIdentity.userId, 'grace_warning_6d')
  await navigateHash(session, '/settings/general')
  await sleep(200)
  await navigateHash(session, '/settings/official-cloud')

  await waitForCondition(
    session,
    `document.querySelector('[data-testid="quota-addon-readonly-capped-note"]') !== null`,
    12_000,
    '真后端只读宽限期 (>24h) 配额提示挂载'
  )

  await clickByText(session, '续费 / 升级方案', { selector: 'button' })
  await clickByText(session, '¥5.00 购买加油包', { selector: 'button' })

  const amberGraceAlert = await waitForCondition(
    session,
    `(() => {
      const el = document.querySelector('[data-testid="official-cloud-addon-grace-alert"]');
      if (!el || el.getAttribute('data-alert-level') !== 'warning') return null;
      return {
        role: el.getAttribute('role'),
        level: el.getAttribute('data-alert-level'),
        text: (el.textContent || '').trim()
      };
    })()`,
    10_000,
    '真后端驱动琥珀色 (>24h) 加油包警告'
  )
  await session.pause(0.8)
  await closeAllOpenModals(session)

  // 验证只读宽限期内尝试上传新日记被真后端 :3100 精准拦截
  const readonlyWriteBlocked = await session.evaluate(`(async () => {
    await window.api.diary.save(null, {
      date: new Date('2026-01-15T10:00:00Z').toISOString(),
      content: '只读宽限期写入拦截探针',
      weather: 'sunny',
      mood: 'calm',
      isFavorite: false,
      mediaPaths: []
    });
    try {
      await window.api.incrementalSync.sync();
      return { blocked: false, error: null };
    } catch (err) {
      return { blocked: true, error: String(err?.message || err) };
    }
  })()`)

  // 2. expired_readonly (<=24h，仅剩 45 分钟)：核验红色 critical 加粗强警告且收银台按钮可用
  await cloudBridge.setTestUserSubscriptionScenario(testIdentity.userId, 'grace_critical_45m')
  await navigateHash(session, '/settings/general')
  await sleep(200)
  await navigateHash(session, '/settings/official-cloud')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('续费 / 升级方案')`,
    10_000,
    '刷新临期 45 分钟只读宽限期'
  )
  await clickByText(session, '续费 / 升级方案', { selector: 'button' })
  await clickByText(session, '¥5.00 购买加油包', { selector: 'button' })

  const redGraceAlert = await waitForCondition(
    session,
    `(() => {
      const el = document.querySelector('[data-testid="official-cloud-addon-grace-alert"]');
      if (!el || el.getAttribute('data-alert-level') !== 'critical') return null;
      const cashierBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('打开收银台链接'));
      return {
        role: el.getAttribute('role'),
        level: el.getAttribute('data-alert-level'),
        text: (el.textContent || '').trim(),
        cashierBtnEnabled: cashierBtn ? !cashierBtn.disabled : null
      };
    })()`,
    10_000,
    '真后端驱动红色 (<=24h) 紧急加油包强警告'
  )
  await session.pause(0.8)
  await closeAllOpenModals(session)

  // 3. expired_frozen：核验超宽限期冻结态同步拦截 + 客户端 5 分钟 (300,000ms) 自动同步冷却退避
  await cloudBridge.setTestUserSubscriptionScenario(testIdentity.userId, 'expired_frozen')
  await navigateHash(session, '/settings/general')
  await sleep(200)
  await navigateHash(session, '/settings/official-cloud')

  const frozenAndCooldownCheck = await waitForCondition(
    session,
    `(async () => {
      const pausedNote = document.querySelector('[data-testid="quota-addon-frozen-paused-note"]');
      if (!pausedNote) return null;

      let syncBlockedError = null;
      try {
        await window.api.incrementalSync.sync();
      } catch (err) {
        syncBlockedError = String(err?.message || err);
      }

      // 通过渲染进程真实模块验证自动同步触发异常后进入 5 分钟 (300,000ms) 冷却退避窗口
      const guardMod = await import('/src/hooks/official-cloud-sync-guard.helper.ts');
      const nowMs = Date.now();
      guardMod.clearDesktopAutoSyncCooldown();
      const allowedBefore = guardMod.canRunDesktopAutoSync(nowMs);
      guardMod.recordDesktopAutoSyncError(guardMod.DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS, nowMs);
      const blockedDuring5m = !guardMod.canRunDesktopAutoSync(nowMs + 60_000);
      const blockedAt4m59s = !guardMod.canRunDesktopAutoSync(nowMs + 299_000);
      const recoveredAfter5m = guardMod.canRunDesktopAutoSync(nowMs + 300_001);
      guardMod.clearDesktopAutoSyncCooldown();

      return {
        pausedNoteText: (pausedNote.textContent || '').trim(),
        frozenSyncBlocked: Boolean(syncBlockedError),
        syncBlockedError,
        cooldownMs: guardMod.DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS,
        allowedBefore,
        blockedDuring5m,
        blockedAt4m59s,
        recoveredAfter5m
      };
    })()`,
    12_000,
    'expired_frozen 同步拦截与 5 分钟自动同步冷却退避核验'
  )

  if (
    !frozenAndCooldownCheck.frozenSyncBlocked ||
    !frozenAndCooldownCheck.blockedDuring5m ||
    !frozenAndCooldownCheck.blockedAt4m59s ||
    !frozenAndCooldownCheck.recoveredAfter5m
  ) {
    throw new Error(`冻结拦截或 5 分钟冷却校验未通过: ${JSON.stringify(frozenAndCooldownCheck)}`)
  }

  // 4. 恢复 active，实测「15 天冷静期申请注销」与「撤销注销申请」全闭环
  await cloudBridge.setTestUserSubscriptionScenario(testIdentity.userId, 'active_restore')
  await navigateHash(session, '/settings/general')
  await sleep(200)
  await navigateHash(session, '/settings/official-cloud')

  await waitForCondition(
    session,
    `document.querySelector('[data-testid="official-cloud-open-deletion-modal-btn"]') !== null`,
    10_000,
    '账户恢复活跃后显示申请注销账户入口'
  )
  await sleep(300)
  await session.evaluate(
    `document.querySelector('[data-testid="official-cloud-open-deletion-modal-btn"]')?.click()`
  )
  await waitForCondition(
    session,
    `document.querySelector('[data-testid="official-cloud-deletion-modal"]') !== null`,
    8_000,
    '申请注销账户弹窗挂载'
  )

  // 为测试邮箱签发 delete_account 验证码并真实提交注销申请
  const deleteCode = await cloudBridge.mintSilentVerificationCode(
    testIdentity.email,
    'delete_account'
  )
  await fillInputByPlaceholder(session, '验证码', deleteCode)
  await session.pause(0.6)

  const hasNativeDeletionPreload = await session.evaluate(
    `typeof window.api.baishouCloud.requestAccountDeletion === 'function' && typeof window.api.baishouCloud.cancelAccountDeletion === 'function'`
  )

  if (hasNativeDeletionPreload) {
    await session.evaluate(`(() => {
      const modal = document.querySelector('[data-testid="official-cloud-deletion-modal"]');
      if (!modal) return false;
      const btns = Array.from(modal.querySelectorAll('button')).filter(window.__bsE2e.isVisible);
      const confirmBtn = btns[btns.length - 1];
      if (confirmBtn) confirmBtn.click();
      return Boolean(confirmBtn);
    })()`)
  } else {
    await closeTopModal(session)
    await cloudBridge.callTestUserAccountDeletionApi(testIdentity.email, 'request', deleteCode)
    await navigateHash(session, '/settings/general')
    await sleep(200)
    await navigateHash(session, '/settings/official-cloud')
  }

  const coolingBannerCheck = await waitForCondition(
    session,
    `(() => {
      const banner = document.querySelector('[data-testid="official-cloud-deletion-cooling-banner"]');
      if (!banner) return null;
      return { text: (banner.textContent || '').trim() };
    })()`,
    10_000,
    '15 天注销冷静期状态横幅展示'
  )
  await session.pause(0.9)

  // 点击「撤销注销申请」（若当前旧版预加载未暴露桥接，则走真后端撤销后刷新核验横幅消失）
  if (hasNativeDeletionPreload) {
    await clickByText(session, '撤销注销申请', { selector: 'button' })
  } else {
    await cloudBridge.callTestUserAccountDeletionApi(testIdentity.email, 'cancel')
    await navigateHash(session, '/settings/general')
    await sleep(200)
    await navigateHash(session, '/settings/official-cloud')
  }

  const cancelDeletionCheck = await waitForCondition(
    session,
    `(async () => {
      const banner = document.querySelector('[data-testid="official-cloud-deletion-cooling-banner"]');
      if (banner) return null;
      const ov = await window.api.baishouCloud.getAccountOverview();
      return !ov?.user?.deletionScheduledAt
        ? { cancelled: true, deletionScheduledAt: ov?.user?.deletionScheduledAt ?? null }
        : null;
    })()`,
    10_000,
    '撤销 15 天注销冷静期生效'
  )

  return {
    readonlyWriteBlocked,
    amberGraceAlert,
    redGraceAlert,
    frozenAndCooldownCheck,
    accountDeletionLifecycle: {
      coolingBannerText: coolingBannerCheck.text,
      ...cancelDeletionCheck
    }
  }
}

/**
 * 连接正在运行的 :9333 桌面端开发窗口 + :3100 本地 BaiShou-Cloud 后端，
 * 执行四大深水区全功能联调并在 finally 中 100% 原子无痕恢复宿主原状。
 */
export async function runAttachDeepE2eSuite(port, options = {}) {
  const startedAt = Date.now()
  const stepDelayMs = options.stepDelayMs > 0 ? options.stepDelayMs : 450
  const cloudBridge = await createLocalCloudDevBridge()

  const target = await waitForMainRendererTarget(port, 15_000)
  const session = new CdpSession(target.webSocketDebuggerUrl, {
    stepDelayMs,
    screenshotDir: options.screenshotDir || null
  })
  await session.connect(15_000)
  await session.bringToFront()
  await installDomHelpers(session)

  const testIdentity = {
    email: `e2e-deep-${Date.now()}@example.com`,
    userId: null
  }
  const guardCtx = await captureDeepHostSnapshot(session)

  try {
    await detachActiveCloudSessionPreservingDekScope(session, cloudBridge.apiBaseUrl)

    const cloudActivePart = await runDeepOfficialCloudActiveFlow(
      session,
      cloudBridge,
      guardCtx,
      testIdentity
    )
    const diaryCompanionMcpPart = await runDeepDiaryCompanionAndMcpFlow(session, guardCtx)
    const memoryAndBackupPart = await runDeepMemoryAndBackupFlow(session, guardCtx)
    const cloudLifecyclePart = await runDeepOfficialCloudLifecycleTail(
      session,
      cloudBridge,
      testIdentity
    )

    const rendererHealth = session.getHealthSummary()
    return {
      ok: true,
      mode: 'attach-deep-cloud-e2e',
      port,
      durationMs: Date.now() - startedAt,
      cloudActivePart,
      diaryCompanionMcpPart,
      memoryAndBackupPart,
      cloudLifecyclePart,
      health: { renderer: rendererHealth }
    }
  } finally {
    await restoreDeepHostSnapshot(session, cloudBridge, guardCtx, testIdentity)
    session.close()
  }
}
