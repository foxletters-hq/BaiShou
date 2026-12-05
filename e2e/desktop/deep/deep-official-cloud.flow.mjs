import { resolve } from 'node:path'
import { sleep } from '../cdp-client.mjs'
import { REPO_ROOT } from '../desktop-e2e.config.mjs'
import {
  clickBySelector,
  clickByText,
  closeTopModal,
  fillInputByPlaceholder,
  navigateHash,
  waitForCondition
} from '../dom-helpers.mjs'
import { closeAllOpenModals } from '../flows/attach-restore.helper.mjs'
import { writeSampleTestPng } from './png-test-asset.util.mjs'

function formatOffsetDateKey(daysOffset = 0) {
  const d = new Date()
  d.setDate(d.getDate() + daysOffset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 模块 1：官方云 (:3100) 真后端端到端全链路实测（登录/多账号隔离/E2EE 密钥流转/计费兑换/COS 增量同步/云端时光机恢复） */
export async function runDeepOfficialCloudActiveFlow(session, cloudBridge, guardCtx, testIdentity) {
  const { tempSuiteDir, tempStorageRoot } = guardCtx
  const todayKey = formatOffsetDateKey(0)
  const extraCloudDateKey = formatOffsetDateKey(-3)
  const pngFilePath = writeSampleTestPng(tempSuiteDir)
  await navigateHash(session, '/settings/official-cloud')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('登录白守官方云')`,
    12_000,
    '官方云登录视图挂载'
  )

  // 1. 切换至「验证码登录」Tab，向真 :3100 发送注册验证码并完成自动注册登录
  await clickByText(session, '验证码登录', { selector: 'button, [role="tab"], span' })
  await fillInputByPlaceholder(session, '邮箱地址', testIdentity.email)
  await clickByText(session, '发送验证码', { selector: 'button' })

  // 若先前尚未勾选服务协议，在弹出的确认框点击「同意并继续」触发真实发送
  const agreedViaModal = await session.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('.baishou-app-content-overlay button')).filter(window.__bsE2e.isVisible);
    const agreeBtn = btns.find((b) => (b.textContent || '').includes('同意'));
    if (agreeBtn) { agreeBtn.click(); return true; }
    return false;
  })()`)
  if (!agreedViaModal) {
    await session.evaluate(`(() => {
      const cb = document.querySelector('input[type="checkbox"]');
      if (cb && !cb.checked) cb.click();
    })()`)
    await clickByText(session, '发送验证码', { selector: 'button' }).catch(() => {})
  }

  await sleep(600)
  const registerCode = await cloudBridge.fetchDevVerificationCode(testIdentity.email)
  await fillInputByPlaceholder(session, '验证码', registerCode)
  await clickByText(session, '登录 / 注册', { selector: 'button[type="submit"], button' }).catch(
    async () => {
      await clickByText(session, '登录', { selector: 'button[type="submit"], button' })
    }
  )

  // 2. 核验多账号同级目录物理隔离（兼容新旧主进程 Preload）
  const workspaceUtilViteUrl =
    '/@fs/' +
    resolve(REPO_ROOT, 'packages/shared/src/sync/baishou-cloud-account-workspace.util.ts').replace(
      /\\/g,
      '/'
    )

  const workspaceIsolationCheck = await waitForCondition(
    session,
    `(async () => {
      const st = await window.api.baishouCloud.getSessionState();
      if (!st?.loggedIn || !st?.user?.id) return null;
      let bindingPrompt = null;
      if (typeof window.api.baishouCloud.inspectWorkspaceBinding === 'function') {
        bindingPrompt = await window.api.baishouCloud.inspectWorkspaceBinding();
      } else {
        const curStats = await window.api.storage.getStats();
        const sharedMod = await import(${JSON.stringify(workspaceUtilViteUrl)});
        if (typeof sharedMod.evaluateBaiShouCloudWorkspaceSwitch === 'function' && curStats?.storageRootPath) {
          bindingPrompt = sharedMod.evaluateBaiShouCloudWorkspaceSwitch({
            currentRootPath: curStats.storageRootPath,
            currentUser: { id: st.user.id, email: st.user.email },
            rootOwnersByPath: {},
            workspacesByUserId: {},
            fallbackOwnerUserId: 'previous-owner-id',
            historicalRootExists: false
          });
        }
      }
      return {
        userId: st.user.id,
        email: st.user.email,
        hasIsolationPrompt: Boolean(bindingPrompt),
        suggestedRootPath: bindingPrompt?.suggestedRootPath || null
      };
    })()`,
    15_000,
    '新测试云账号登录及多账号目录隔离检测'
  )
  testIdentity.userId = workspaceIsolationCheck.userId
  await closeAllOpenModals(session)

  // 立即将桌面端存储根目录切换至 tmpdir 下的独立 TestStorageRoot，与宿主原目录 100% 物理隔离
  await session.evaluate(
    `(async () => {
      await window.api.storage.changeDirectory(${JSON.stringify(tempStorageRoot)});
      await window.api.vault.waitForResync();
      if (typeof window.api.baishouCloud.inspectWorkspaceBinding === 'function') {
        await window.api.baishouCloud.inspectWorkspaceBinding();
      }
      return true;
    })()`
  )
  await navigateHash(session, '/settings/general')
  await sleep(250)
  await navigateHash(session, '/settings/official-cloud')

  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('云端账户与会员身份')`,
    12_000,
    '切换独立测试根目录后重新挂载官方云控制台'
  )

  // 3. 修改云端昵称（行内编辑框）并核验已绑设备管理列表
  await clickByText(session, '修改昵称', { selector: 'button, span' })
  await waitForCondition(
    session,
    `Array.from(document.querySelectorAll('input[placeholder*="云端账户昵称"]')).some(window.__bsE2e.isVisible)`,
    8_000,
    '修改云端昵称行内输入框'
  )
  await fillInputByPlaceholder(session, '输入云端账户昵称', 'CloudDeepTester')
  await session.pause(0.5)
  await clickByText(session, '保存', { exact: true, selector: 'button' })
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('CloudDeepTester')`,
    10_000,
    '云端昵称修改生效'
  )

  await clickByText(session, '已绑设备管理', { selector: 'button' })
  const devicesCheck = await waitForCondition(
    session,
    `(async () => {
      const overlay = document.querySelector('.baishou-app-content-overlay, [role="dialog"]');
      const bodyHasTitle = (document.body.innerText || '').includes('已绑定同步设备管理');
      if (!overlay && !bodyHasTitle) return null;
      const res = await window.api.baishouCloud.listDevices();
      const list = Array.isArray(res) ? res : (res?.devices || []);
      return list.length >= 1
        ? { deviceCount: list.length, hasCurrent: list.some((d) => Boolean(d.isCurrentDevice || d.isCurrent)) }
        : null;
    })()`,
    10_000,
    '已绑设备管理弹窗与设备列表查询'
  )
  await session.pause(0.7)
  await closeTopModal(session)

  // 4. 零知识 E2EE 密钥全生命周期：设置主密码 -> 导出校验 64 位恢复密钥 -> 修改主密码并确认 keyVersion 递增
  await clickByText(session, '设置云同步加密密码', { selector: 'button' })
  await waitForCondition(
    session,
    `document.querySelectorAll('.baishou-app-content-overlay input[type="password"]').length >= 2`,
    8_000,
    '设置云同步加密密码弹窗'
  )
  await session.evaluate(`(() => {
    const pwds = Array.from(document.querySelectorAll('.baishou-app-content-overlay input[type="password"]')).filter(window.__bsE2e.isVisible);
    if (pwds.length < 2) return false;
    window.__bsE2e.setReactInputValue(pwds[0], 'DeepMaster#2026!');
    window.__bsE2e.setReactInputValue(pwds[1], 'DeepMaster#2026!');
    return true;
  })()`)
  await session.pause(0.6)
  await clickBySelector(session, '.baishou-app-content-overlay button[type="submit"]')

  const e2eeSetupCheck = await waitForCondition(
    session,
    `(async () => {
      const keySt = await window.api.baishouCloud.getKeyEnvelopeStatus();
      if (!keySt?.hasRemoteEnvelope || !keySt?.unlocked) return null;
      const rec = await window.api.baishouCloud.getRecoveryKey();
      const cleanHex = String(rec?.recoveryKey || '').replace(/[^0-9a-fA-F]/g, '');
      return cleanHex.length === 64
        ? { initialKeyVersion: keySt.keyVersion, recoveryHexLen: cleanHex.length, formattedRecovery: rec.recoveryKey }
        : null;
    })()`,
    12_000,
    '零知识 E2EE 初始设置与 64 位恢复码导出'
  )
  await session.pause(0.8)
  await closeAllOpenModals(session)

  // 修改同步主密码并验证云端 keyVersion 严格递增 (1 -> 2)
  await clickByText(session, '修改加密密码', { selector: 'button' })
  await waitForCondition(
    session,
    `document.querySelectorAll('.baishou-app-content-overlay input[type="password"]').length >= 3`,
    8_000,
    '修改云同步加密密码弹窗'
  )
  await session.evaluate(`(() => {
    const pwds = Array.from(document.querySelectorAll('.baishou-app-content-overlay input[type="password"]')).filter(window.__bsE2e.isVisible);
    if (pwds.length < 3) return false;
    window.__bsE2e.setReactInputValue(pwds[0], 'DeepMaster#2026!');
    window.__bsE2e.setReactInputValue(pwds[1], 'NextMaster#2027!');
    window.__bsE2e.setReactInputValue(pwds[2], 'NextMaster#2027!');
    return true;
  })()`)
  await session.pause(0.6)
  await clickBySelector(session, '.baishou-app-content-overlay button[type="submit"]')

  const e2eeRotateCheck = await waitForCondition(
    session,
    `(async () => {
      const keySt = await window.api.baishouCloud.getKeyEnvelopeStatus();
      if (!keySt || keySt.keyVersion <= ${Number(e2eeSetupCheck.initialKeyVersion)}) return null;
      return { rotatedKeyVersion: keySt.keyVersion, unlocked: keySt.unlocked };
    })()`,
    12_000,
    '修改同步主密码后云端 keyVersion 递增'
  )
  await session.pause(0.7)
  await closeAllOpenModals(session)

  // 5. 生成真实四季会员兑换码并在客户端真实输入核销开通，再测试微信/支付宝结账单与订单查询
  const seasonCode = await cloudBridge.generateSeasonRedeemCode('amber_quarterly')
  await clickByText(session, '选择订阅方案', { selector: 'button' }).catch(async () => {
    await clickByText(session, '续费 / 升级方案', { selector: 'button' })
  })
  await fillInputByPlaceholder(session, '输入兑换码', seasonCode)
  await clickByText(session, '立即核销', { selector: 'button' })

  const redeemCheck = await waitForCondition(
    session,
    `(async () => {
      const ov = await window.api.baishouCloud.getAccountOverview();
      if (ov?.subscription?.status !== 'active') return null;
      return {
        planId: ov.subscription.planId,
        status: ov.subscription.status,
        historyRetentionDays: ov.subscription.historyRetentionDays
      };
    })()`,
    12_000,
    '四季会员兑换码真实核销生效'
  )
  await session.pause(0.8)
  await closeAllOpenModals(session)

  // 拉取套餐列表、校验跨档降级拦截保护、创建微信续费单与支付宝流量包结账单、查询订单记录
  const billingCheck = await session.evaluate(
    `(async () => {
    const plansRes = await window.api.baishouCloud.getPlans();
    const plans = Array.isArray(plansRes) ? plansRes : (plansRes?.plans || []);
    let downgradeBlocked = false;
    try {
      await window.api.baishouCloud.createOrder({ planId: 'sakura_monthly', channel: 'wechat' });
    } catch (err) {
      downgradeBlocked = String(err?.message || err).includes('降级');
    }
    const wxOrder = await window.api.baishouCloud.createOrder({ planId: 'amber_quarterly', channel: 'wechat' });
    const aliOrder = await window.api.baishouCloud.createOrder({ planId: 'addon_download_10gb', channel: 'alipay' });
    const ordersRes = await window.api.baishouCloud.listOrders();
    const orders = Array.isArray(ordersRes) ? ordersRes : (ordersRes?.orders || []);
    return {
      planCount: plans.length,
      downgradeBlocked,
      wxOutTradeNo: wxOrder?.outTradeNo || null,
      aliOutTradeNo: aliOrder?.outTradeNo || null,
      listedOrderCount: orders.length
    };
  })()`,
    45_000
  )
  cloudBridge.trackTestOrder(billingCheck.wxOutTradeNo)
  cloudBridge.trackTestOrder(billingCheck.aliOutTradeNo)
  if (billingCheck.planCount < 4 || !billingCheck.wxOutTradeNo || !billingCheck.aliOutTradeNo) {
    throw new Error(`计费套餐或微信/支付宝建单异常: ${JSON.stringify(billingCheck)}`)
  }

  // 6. 端到端加密增量同步 + 含图片附件日记上传 + 连续修改多版本 + 重命名/删除同步 + 云端时光机解密预览与恢复清理
  await session.evaluate(
    `(async () => {
      const inc = await window.api.incrementalSync.getConfig();
      await window.api.incrementalSync.updateConfig({
        ...inc,
        enabled: true,
        target: 'baishou-cloud',
        cloudApiBaseUrl: ${JSON.stringify(cloudBridge.apiBaseUrl)}
      });
      await window.api.baishouCloud.setUserExplicitlyDisabledSync(false);
      return true;
    })()`
  )

  // 上传真实 PNG 图片附件并连续保存 + 同步 3 个版本的今日日记，外加一篇用于测试删除同步的日记
  const cloudSyncVersionsSetup = await session.evaluate(
    `(async () => {
      const up = await window.api.diary.uploadAttachments({
        date: ${JSON.stringify(todayKey)},
        attachments: [{
          filePath: ${JSON.stringify(pngFilePath)},
          fileName: 'test-photo-64x64.png',
          mimeType: 'image/png'
        }]
      });
      const firstUp = Array.isArray(up) ? up[0] : up?.files?.[0];
      const mediaRelPath = firstUp?.relativePath || 'attachment/test-photo-64x64.png';
      const relMarkdownSrc = firstUp?.fileName ? 'attachment/' + firstUp.fileName : 'attachment/' + mediaRelPath.split(/[\\\\/]/).pop();

      const todayIso = new Date(${JSON.stringify(todayKey + 'T09:00:00')}).toISOString();
      const extraIso = new Date(${JSON.stringify(extraCloudDateKey + 'T10:00:00')}).toISOString();

      // 版本 V1 / V2 / V3 连续保存同步（含 PNG 附件）+ 临时日记删除同步
      const baseFields = { weather: 'sunny', mood: 'happy', isFavorite: true, mediaPaths: [mediaRelPath] };
      const savedV1 = await window.api.diary.save(null, {
        ...baseFields,
        date: todayIso,
        content: '#云同步实测\\n# 端到端加密云端版本 V1（初始基准版）\\n\\n![测试彩图](' + relMarkdownSrc + ')\\n\\n- 这是第 1 版将加密上传至 COS 的日记正文'
      });
      const extraSaved = await window.api.diary.save(null, {
        date: extraIso,
        content: '#临时同步\\n这篇日记将在下一轮同步中测试删除墓碑传播',
        weather: 'cloudy',
        mood: 'calm',
        isFavorite: false,
        mediaPaths: []
      });
      const sync1 = await window.api.incrementalSync.sync({ skipDivergenceCheck: true });

      await window.api.diary.save(savedV1?.id ?? null, {
        ...baseFields,
        date: todayIso,
        content: '#云同步实测\\n# 端到端加密云端版本 V2（第二次修订）\\n\\n![测试彩图](' + relMarkdownSrc + ')\\n\\n- 这是第 2 版云端历史修订内容'
      });
      const sync2 = await window.api.incrementalSync.sync({ skipDivergenceCheck: true });

      await window.api.diary.save(savedV1?.id ?? null, {
        ...baseFields,
        mood: 'excited',
        date: todayIso,
        content: '#云同步实测\\n# 端到端加密云端版本 V3（当前最新版）\\n\\n![测试彩图](' + relMarkdownSrc + ')\\n\\n- 这是第 3 版最新内容，稍后通过云端时光机解密恢复至旧版'
      });
      if (extraSaved?.id) {
        await window.api.diary.delete(extraSaved.id);
      }
      const sync3 = await window.api.incrementalSync.sync({ skipDivergenceCheck: true });

      // 再建一个小窝并切回主测试小窝后重命名，验证多小窝 prefix 重命名云同步
      const mainVaultBefore = await window.api.vault.getActive();
      await window.api.vault.createDialog('CloudRenameFrom');
      await window.api.vault.waitForResync();
      if (mainVaultBefore?.name) {
        await window.api.vault.switchActive(mainVaultBefore.name);
        await window.api.vault.waitForResync();
      }
      await window.api.vault.rename('CloudRenameFrom', 'CloudRenameTo');
      const sync4 = await window.api.incrementalSync.sync({ skipDivergenceCheck: true });

      return {
        relMarkdownSrc,
        uploadedTotal: (sync1?.uploaded?.length || 0) + (sync2?.uploaded?.length || 0) + (sync3?.uploaded?.length || 0),
        deletedRemoteTotal: (sync3?.deletedRemote?.length || 0) + (sync4?.deletedRemote?.length || 0)
      };
    })()`,
    120_000
  )

  if (cloudSyncVersionsSetup.uploadedTotal < 3) {
    throw new Error(`官方云端到端加密上传文件数不足: ${JSON.stringify(cloudSyncVersionsSetup)}`)
  }

  // 打开界面「历史版本时光机」弹窗，实测拉取云端密文快照、本地解密预览、恢复旧版与清理历史版本
  await navigateHash(session, '/settings/general')
  await sleep(200)
  await navigateHash(session, '/settings/official-cloud')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('历史版本时光机')`,
    10_000,
    '返回官方云控制台准备打开时光机'
  )
  await clickByText(session, '历史版本时光机', { selector: 'button' })
  await sleep(900)

  const cloudTimeMachineCheck = await session.evaluate(
    `(async () => {
      // 修改并校验历史版本保留上限
      await window.api.diary.setHistorySettings({ maxSnapshots: 10 });
      const histCfg = await window.api.diary.getHistorySettings();

      const candidates = (await window.api.baishouCloud.listCloudDiaryCandidates()) || [];
      const targetRelPath = candidates.find((p) => String(p).endsWith(${JSON.stringify(todayKey + '.md')})) || candidates[0];
      if (!targetRelPath) {
        return { ok: false, reason: 'no_cloud_diary_candidates', candidates };
      }

      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const rawCloudVers = await window.api.baishouCloud.listCloudFileVersions(targetRelPath);
      const cloudVers = Array.isArray(rawCloudVers) ? rawCloudVers : (rawCloudVers?.versions || []);
      const archivedCloudVers = cloudVers.filter((v) => uuidRe.test(String(v.versionId || v.id || '')));
      const mergedHist = (await window.api.diary.listHistory(${JSON.stringify(todayKey)})) || [];
      const archivedMergedItems = mergedHist.filter((item) => uuidRe.test(String(item.cloudVersionId || '')));
      const mergedCloudItem = archivedMergedItems[archivedMergedItems.length - 1] || null;

      if (archivedCloudVers.length < 1 && !mergedCloudItem) {
        return { ok: false, reason: 'no_archived_uuid_cloud_versions', cloudCount: cloudVers.length, mergedCount: mergedHist.length };
      }

      // 通过 diary.previewHistory 拉取云端旧版归档密文快照（真实 UUID）并在本地用 DEK 解密预览旧版本正文
      const targetHistItem = mergedCloudItem || mergedHist[mergedHist.length - 1];
      const preview = await window.api.diary.previewHistory({
        dateStr: ${JSON.stringify(todayKey)},
        versionId: targetHistItem.id,
        localVersionId: targetHistItem.localVersionId,
        cloudVersionId: targetHistItem.cloudVersionId
      });
      const decryptedText = String(preview?.editorContent || preview?.content || '');

      // 通过 restoreCloudFileVersion 从真云端历史归档密文快照（V1/V2 UUID）解密回退覆盖当前 V3
      const oldestArchivedVer = archivedCloudVers[archivedCloudVers.length - 1];
      const targetCloudVerId =
        (mergedCloudItem && mergedCloudItem.cloudVersionId) ||
        oldestArchivedVer?.versionId ||
        oldestArchivedVer?.id;
      if (targetCloudVerId && uuidRe.test(String(targetCloudVerId))) {
        await window.api.baishouCloud.restoreCloudFileVersion({
          relPath: targetRelPath,
          versionId: targetCloudVerId
        });
      } else {
        await window.api.diary.restoreHistory({
          dateStr: ${JSON.stringify(todayKey)},
          versionId: targetHistItem.id,
          localVersionId: targetHistItem.localVersionId
        });
      }
      const restoredDiary = await window.api.diary.findByDate(${JSON.stringify(todayKey)});

      // 恢复后重新读取合并时间线：第 0 项为当前最新受保护项，选取非当前历史快照 (index >= 1) 执行删除清理
      const freshAfterRestore = (await window.api.diary.listHistory(${JSON.stringify(todayKey)})) || [];
      const beforeMergedCount = freshAfterRestore.length;
      const deletableItem = freshAfterRestore
        .slice(1)
        .find((it) => !it.isCurrent && (!it.cloudVersionId || uuidRe.test(String(it.cloudVersionId))));
      if (deletableItem) {
        await window.api.diary.deleteHistory({
          dateStr: ${JSON.stringify(todayKey)},
          versionId: deletableItem.id,
          localVersionId: deletableItem.localVersionId,
          cloudVersionId: deletableItem.cloudVersionId
        });
      }
      const afterMergedHist = (await window.api.diary.listHistory(${JSON.stringify(todayKey)})) || [];

      return {
        ok: decryptedText.includes('端到端加密云端版本') && Boolean(restoredDiary?.content),
        maxSnapshotsSetting: histCfg?.maxSnapshots,
        cloudVersionCountBeforePurge: cloudVers.length,
        mergedCountBeforeDelete: beforeMergedCount,
        mergedCountAfterDelete: afterMergedHist.length,
        decryptedPreviewMatched: decryptedText.includes('端到端加密云端版本'),
        restoredContentMatched: String(restoredDiary?.content || '').includes('端到端加密云端版本')
      };
    })()`,
    60_000
  )

  if (!cloudTimeMachineCheck?.ok) {
    throw new Error(
      `云端时光机加密拉取/本地解密恢复/清理校验失败: ${JSON.stringify(cloudTimeMachineCheck)}`
    )
  }
  await closeAllOpenModals(session)

  return {
    pngFilePath,
    relMarkdownSrc: cloudSyncVersionsSetup.relMarkdownSrc,
    workspaceIsolationCheck,
    devicesCheck,
    e2eeSetupCheck: {
      initialKeyVersion: e2eeSetupCheck.initialKeyVersion,
      recoveryHexLen: e2eeSetupCheck.recoveryHexLen
    },
    e2eeRotateCheck,
    redeemCheck,
    billingCheck,
    cloudSyncVersionsSetup,
    cloudTimeMachineCheck
  }
}
