import { rmSync } from 'node:fs'
import { sleep } from '../cdp-client.mjs'
import { clickByText, closeTopModal, navigateHash } from '../dom-helpers.mjs'

export async function closeAllOpenModals(session) {
  for (let i = 0; i < 4; i++) {
    const hasOverlay = await session
      .evaluate(
        `Array.from(document.querySelectorAll('.baishou-app-content-overlay')).some((el) => {
          const s = getComputedStyle(el);
          return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0;
        })`
      )
      .catch(() => false)
    if (!hasOverlay) break
    await closeTopModal(session).catch(() => {})
  }
}

export async function captureHostStateSnapshot(session) {
  return session.evaluate(`(async () => {
    const activeVault = await window.api.vault.getActive();
    const vaults = await window.api.vault.list();
    const incConfig = await window.api.incrementalSync?.getConfig?.().catch(() => null);
    const cloudSession = await window.api.baishouCloud?.getSessionState?.().catch(() => null);
    const uiSettingsRaw = localStorage.getItem('baishou-ui-settings-storage');
    const zoomFactorRaw = localStorage.getItem('baishou-zoom-factor');
    const zoomFactor = window.api.zoom?.getFactor?.() ?? 1;
    let parsedUi = null;
    try { parsedUi = uiSettingsRaw ? JSON.parse(uiSettingsRaw) : null; } catch {}

    if (incConfig && incConfig.enabled) {
      await window.api.incrementalSync.updateConfig({ ...incConfig, enabled: false });
    }

    return {
      originalHash: window.location.hash || '#/diary',
      activeVaultId: activeVault?.id || null,
      activeVaultName: activeVault?.name || null,
      existingVaultNames: Array.isArray(vaults) ? vaults.map((v) => v.name) : [],
      incConfig,
      cloudLoggedIn: Boolean(cloudSession?.loggedIn),
      uiSettingsRaw,
      themeMode: parsedUi?.state?.themeMode || 'system',
      fontSizeLevel: parsedUi?.state?.fontSizeLevel ?? 2,
      zoomFactorRaw,
      zoomFactor
    };
  })()`)
}

/**
 * 100% 无痕原子回滚宿主开发实例状态（绝不关闭宿主开发进程）
 */
export async function restoreHostStateSnapshot(session, ctx) {
  const {
    snapshot,
    demoVaultName,
    createdSessionIds,
    demoMemoryTag,
    externalJournalsBound,
    tempDir
  } = ctx

  await closeAllOpenModals(session).catch(() => {})

  await session
    .evaluate(
      `(async () => {
        const snap = ${JSON.stringify(snapshot)};
        const demoName = ${JSON.stringify(demoVaultName)};
        const tempSids = ${JSON.stringify(createdSessionIds)};
        const memTag = ${JSON.stringify(demoMemoryTag)};
        const hadExtJournals = ${JSON.stringify(externalJournalsBound)};

        // 1) 精准删除本次演示创建的手动记忆条目
        try {
          const ragRes = await window.api.rag.queryEntries({ query: memTag, mode: 'text', page: 1, pageSize: 50 });
          const entries = Array.isArray(ragRes) ? ragRes : (ragRes?.entries || ragRes?.items || []);
          for (const item of entries) {
            const id = item?.id || item?.embeddingId;
            if (id && String(item?.content || item?.text || '').includes(memTag)) {
              await window.api.rag.deleteEntry(id).catch(() => {});
            }
          }
        } catch {}

        // 2) 精准删除本次演示创建的伙伴测试会话
        if (tempSids.length > 0) {
          await window.electron.ipcRenderer.invoke('agent:delete-sessions', tempSids).catch(() => {});
        }

        // 3) 解绑临时演示小窝上的外部日记目录
        if (hadExtJournals) {
          await window.api.storage.clearExternalJournalsDirectory().catch(() => {});
        }

        // 4) 切回用户原本的小窝并彻底删除临时演示小窝
        if (snap?.activeVaultName) {
          await window.api.vault.switchActive(snap.activeVaultName);
          await window.api.vault.waitForResync();
        }
        if (demoName && (!snap || !snap.existingVaultNames.includes(demoName))) {
          await window.api.vault.delete(demoName).catch(() => {});
        }

        // 5) 原样恢复增量同步配置
        if (snap?.incConfig) {
          await window.api.incrementalSync.updateConfig(snap.incConfig).catch(() => {});
        }

        // 6) 原样恢复 UI 持久化设置与缩放因子
        if (snap?.uiSettingsRaw !== null && snap?.uiSettingsRaw !== undefined) {
          localStorage.setItem('baishou-ui-settings-storage', snap.uiSettingsRaw);
        }
        if (snap?.zoomFactorRaw !== null && snap?.zoomFactorRaw !== undefined) {
          localStorage.setItem('baishou-zoom-factor', snap.zoomFactorRaw);
        }
        if (typeof snap?.zoomFactor === 'number') {
          window.api.zoom?.setFactor?.(snap.zoomFactor);
        }
        return true;
      })()`
    )
    .catch(() => {})

  if (snapshot?.themeMode) {
    const modeLabel =
      snapshot.themeMode === 'dark'
        ? '深色模式'
        : snapshot.themeMode === 'light'
          ? '浅色模式'
          : '跟随系统'
    await navigateHash(session, '/settings/general').catch(() => {})
    await clickByText(session, '外观设置', {
      selector: 'button, div, span',
      timeoutMs: 3_000
    }).catch(() => {})
    await clickByText(session, modeLabel, { selector: 'button', timeoutMs: 3_000 }).catch(() => {})
    await session
      .evaluate(
        `(() => {
          const range = document.getElementById('appearance-font-size');
          return range ? window.__bsE2e.setReactInputValue(range, String(${Number(snapshot.fontSizeLevel ?? 2)})) : false;
        })()`
      )
      .catch(() => {})
  }

  if (snapshot?.originalHash) {
    await navigateHash(session, snapshot.originalHash).catch(() => {})
    await sleep(450)
  }

  session.close()
  for (let i = 0; i < 4; i++) {
    try {
      rmSync(tempDir, { recursive: true, force: true })
      break
    } catch {
      await sleep(250)
    }
  }
}
