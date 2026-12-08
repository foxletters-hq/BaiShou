import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sleep } from '../cdp-client.mjs'
import { clickByText, navigateHash } from '../dom-helpers.mjs'
import { closeAllOpenModals } from '../flows/attach-restore.helper.mjs'

/**
 * 采集 :9333 宿主完整状态快照，创建 tmpdir 独立测试存储根目录，
 * 并在 finally 中 100% 原子无痕恢复原存储根、原小窝、原云账号（含已解锁 DEK）、原 MCP 与原主题字号。
 */
export async function captureDeepHostSnapshot(session) {
  const tempSuiteDir = mkdtempSync(join(tmpdir(), 'baishou-deep-suite-'))
  const tempStorageRoot = join(tempSuiteDir, 'TestStorageRoot')
  const tempExportDir = join(tempSuiteDir, 'ZipExportOut')
  mkdirSync(tempStorageRoot, { recursive: true })
  mkdirSync(tempExportDir, { recursive: true })

  const hostSnap = await session.evaluate(`(async () => {
    const storageStats = await window.api.storage.getStats();
    const activeVault = await window.api.vault.getActive();
    const vaults = await window.api.vault.list();
    const cloudSession = await window.api.baishouCloud.getSessionState();
    const incConfig = await window.api.incrementalSync.getConfig();
    const mcpConfig = await window.api.settings.getMcpServerConfig();
    const historySettings = await window.api.diary.getHistorySettings().catch(() => null);
    const providers = await window.api.settings.getProviders();
    const globalModelsBase = await window.api.settings.getGlobalModelsBase();
    const ragConfig = await window.api.settings.getRagConfig();
    const uiSettingsRaw = localStorage.getItem('baishou-ui-settings-storage');
    const zoomFactorRaw = localStorage.getItem('baishou-zoom-factor');
    const zoomFactor = window.api.zoom?.getFactor?.() ?? 1;
    let parsedUi = null;
    try { parsedUi = uiSettingsRaw ? JSON.parse(uiSettingsRaw) : null; } catch {}

    // 切换账号前先暂停原目录的自动增量同步开关，防止任何交叉写入
    if (incConfig?.enabled) {
      await window.api.incrementalSync.updateConfig({ ...incConfig, enabled: false });
    }

    return {
      originalHash: window.location.hash || '#/diary',
      storageRootPath: storageStats?.storageRootPath || null,
      activeVaultName: activeVault?.name || null,
      vaultNames: Array.isArray(vaults) ? vaults.map((v) => v.name) : [],
      cloudLoggedIn: Boolean(cloudSession?.loggedIn),
      cloudUnlocked: Boolean(cloudSession?.unlocked),
      cloudApiBaseUrl: cloudSession?.apiBaseUrl || 'http://127.0.0.1:3100',
      cloudUserEmail: cloudSession?.user?.email || null,
      cloudUserId: cloudSession?.user?.id || null,
      incConfig,
      mcpConfig,
      historySettings,
      providers,
      globalModelsBase,
      ragConfig,
      uiSettingsRaw,
      themeMode: parsedUi?.state?.themeMode || 'system',
      fontSizeLevel: parsedUi?.state?.fontSizeLevel ?? 2,
      zoomFactorRaw,
      zoomFactor
    };
  })()`)

  if (!hostSnap?.storageRootPath || !hostSnap?.activeVaultName) {
    throw new Error('未能读取 :9333 宿主当前存储根目录或活跃小窝快照')
  }

  return {
    tempSuiteDir,
    tempStorageRoot,
    tempExportDir,
    hostSnap
  }
}

/**
 * 在不向服务端发送 /v1/auth/logout 吊销原会话且保留 dekHexByScope 的前提下，
 * 让客户端本地退出当前激活会话以便登录独立测试账号。
 */
export async function detachActiveCloudSessionPreservingDekScope(session, targetApiUrl) {
  const altUrl = targetApiUrl.includes('127.0.0.1')
    ? targetApiUrl.replace('127.0.0.1', 'localhost')
    : 'http://localhost:3100'
  await session.evaluate(
    `(async () => {
      await window.api.baishouCloud.setApiBaseUrl(${JSON.stringify(altUrl)});
      await window.api.baishouCloud.setApiBaseUrl(${JSON.stringify(targetApiUrl)});
      return true;
    })()`
  )
}

export async function restoreDeepHostSnapshot(session, cloudBridge, guardCtx, testIdentity) {
  const { tempSuiteDir, hostSnap } = guardCtx
  await closeAllOpenModals(session).catch(() => {})

  // 1. 先登出临时测试云账号并清除临时账号的 DEK 作用域
  await session
    .evaluate(
      `(async () => {
        const st = await window.api.baishouCloud.getSessionState().catch(() => null);
        if (st?.loggedIn && st?.user?.id !== ${JSON.stringify(hostSnap.cloudUserId)}) {
          await window.api.baishouCloud.logout({ purgeBoundDek: true }).catch(() => {});
        }
        return true;
      })()`
    )
    .catch(() => {})

  // 2. 切回用户原本的存储根目录与原本激活的小窝，并清理任何测试期衍生的非原始小窝
  await session
    .evaluate(
      `(async () => {
        const curInc = await window.api.incrementalSync.getConfig().catch(() => null);
        if (curInc?.enabled) {
          await window.api.incrementalSync.updateConfig({ ...curInc, enabled: false }).catch(() => {});
        }
        const origRoot = ${JSON.stringify(hostSnap.storageRootPath)};
        const origVault = ${JSON.stringify(hostSnap.activeVaultName)};
        const origVaultSet = new Set(${JSON.stringify(hostSnap.vaultNames || [])});
        const curStats = await window.api.storage.getStats();
        if (origRoot && curStats?.storageRootPath !== origRoot) {
          await window.api.storage.changeDirectory(origRoot);
        }
        await window.api.vault.waitForResync();
        if (origVault) {
          await window.api.vault.switchActive(origVault);
          await window.api.vault.waitForResync();
        }
        if (origVaultSet.size > 0) {
          const allVaults = (await window.api.vault.list().catch(() => [])) || [];
          for (const v of allVaults) {
            if (v?.name && !origVaultSet.has(v.name) && v.name !== origVault) {
              await window.api.vault.delete(v.name).catch(() => {});
            }
          }
        }
        return true;
      })()`,
      60_000
    )
    .catch(() => {})

  // 3. 免发信静默重登用户原本的官方云账号，自动从 dekHexByScope 恢复 64 位已解锁 DEK
  if (hostSnap.cloudLoggedIn && hostSnap.cloudUserEmail) {
    try {
      const silentCode = await cloudBridge.mintSilentVerificationCode(
        hostSnap.cloudUserEmail,
        'login_or_register'
      )
      await session.evaluate(
        `(async () => {
          await window.api.baishouCloud.login({
            mode: 'code',
            email: ${JSON.stringify(hostSnap.cloudUserEmail)},
            code: ${JSON.stringify(silentCode)},
            apiBaseUrl: ${JSON.stringify(hostSnap.cloudApiBaseUrl)}
          });
          return true;
        })()`
      )
    } catch (err) {
      console.error('[deep-restore] 恢复原云账号登录态异常:', err)
    }
  }

  // 4. 恢复原 MCP、历史快照上限、供应商/模型配置、原目录增量云同步配置及 UI 主题字号
  await session
    .evaluate(
      `(async () => {
        const snap = ${JSON.stringify(hostSnap)};
        if (snap.providers) await window.api.settings.setProviders(snap.providers).catch(() => {});
        if (snap.globalModelsBase) await window.api.settings.setGlobalModels(snap.globalModelsBase).catch(() => {});
        if (snap.ragConfig) await window.api.settings.setRagConfig(snap.ragConfig).catch(() => {});
        if (snap.mcpConfig) await window.api.settings.setMcpServerConfig(snap.mcpConfig).catch(() => {});
        if (snap.historySettings && typeof snap.historySettings.maxSnapshots === 'number') {
          await window.api.diary.setHistorySettings({ maxSnapshots: snap.historySettings.maxSnapshots }).catch(() => {});
        }
        if (snap.incConfig) {
          await window.api.incrementalSync.updateConfig(snap.incConfig).catch(() => {});
        }
        if (snap.uiSettingsRaw !== null && snap.uiSettingsRaw !== undefined) {
          localStorage.setItem('baishou-ui-settings-storage', snap.uiSettingsRaw);
        }
        if (snap.zoomFactorRaw !== null && snap.zoomFactorRaw !== undefined) {
          localStorage.setItem('baishou-zoom-factor', snap.zoomFactorRaw);
        }
        if (typeof snap.zoomFactor === 'number') {
          window.api.zoom?.setFactor?.(snap.zoomFactor);
        }
        sessionStorage.removeItem('diary_searchQuery');
        sessionStorage.removeItem('diary_filterFavorite');
        sessionStorage.removeItem('diary_filterWeathers');
        sessionStorage.removeItem('diary_filterMoods');
        document.querySelector('.diary-search-clear-btn')?.click();
        return true;
      })()`
    )
    .catch(() => {})

  // 同步 Zustand 外观内存态并切回原路由
  const modeLabel =
    hostSnap.themeMode === 'dark'
      ? '深色模式'
      : hostSnap.themeMode === 'light'
        ? '浅色模式'
        : '跟随系统'
  await navigateHash(session, '/settings/general').catch(() => {})
  await clickByText(session, '外观设置', { selector: 'button, div, span', timeoutMs: 3_000 }).catch(
    () => {}
  )
  await clickByText(session, modeLabel, { selector: 'button', timeoutMs: 3_000 }).catch(() => {})
  await session
    .evaluate(
      `(() => {
        const range = document.getElementById('appearance-font-size');
        return range ? window.__bsE2e.setReactInputValue(range, String(${Number(hostSnap.fontSizeLevel ?? 2)})) : false;
      })()`
    )
    .catch(() => {})

  if (hostSnap.originalHash) {
    await navigateHash(session, hostSnap.originalHash).catch(() => {})
    await sleep(600)
  }
  await session
    .evaluate(
      `(() => {
        const cancelBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '取消');
        if (cancelBtn) cancelBtn.click();
        return true;
      })()`
    )
    .catch(() => {})

  // 5. 物理清除 :3100 云端测试账号、COS 密文块、测试卡密与测试订单，并删除本机 tmpdir 文件夹
  await cloudBridge
    .cleanupTestArtifacts({
      testUserId: testIdentity.userId,
      testEmail: testIdentity.email
    })
    .catch((err) => {
      console.error('[deep-restore] 清理测试云账号残留异常:', err)
    })

  for (let i = 0; i < 5; i++) {
    try {
      rmSync(tempSuiteDir, { recursive: true, force: true })
      break
    } catch {
      await sleep(300)
    }
  }
}
