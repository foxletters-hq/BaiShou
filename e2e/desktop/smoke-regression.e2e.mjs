import { CdpSession, cdpEvaluate, waitForMainRendererTarget } from './cdp-client.mjs'
import {
  DESKTOP_BOOT_TIMEOUT_MS,
  DESKTOP_CDP_ATTACH_PORT,
  DESKTOP_CDP_LAUNCH_PORT,
  findAvailableLocalPort
} from './desktop-e2e.config.mjs'
import { runAttachDeepE2eSuite } from './deep/deep-cloud-lifecycle-and-runner.mjs'
import { runAttachLiveShowcaseFlow } from './flows/attach-live-showcase.flow.mjs'
import { runCompanionAndMemoryFlow } from './flows/companion-and-memory.flow.mjs'
import { runOnboardingAndDiaryFlow } from './flows/onboarding-and-diary.flow.mjs'
import { runSettingsAndOfficialCloudFlow } from './flows/settings-and-cloud.flow.mjs'
import { startMockOfficialCloudServer } from './mock-official-cloud.mjs'
import { launchIsolatedDesktopSandbox } from './sandbox-launcher.mjs'

async function runAttachReadonlySmoke(port) {
  const target = await waitForMainRendererTarget(port, DESKTOP_BOOT_TIMEOUT_MS)
  const snapshot = await cdpEvaluate(
    target.webSocketDebuggerUrl,
    `(async () => {
        const deadline = Date.now() + 15000;
        while ((document.readyState !== 'complete' || !document.getElementById('root')?.childElementCount) && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 100));
        }
        const root = document.getElementById('root');
      const hasElectronBridge = Boolean(window.electron || window.api);
      return {
        title: document.title,
        url: window.location.href,
        readyState: document.readyState,
        hasRoot: Boolean(root),
        rootChildCount: root ? root.childElementCount : 0,
        hasElectronBridge,
        bodyTextLength: (document.body?.innerText || '').trim().length
      };
    })()`,
    20_000
  )

  if (!snapshot || snapshot.readyState !== 'complete') {
    throw new Error(`渲染进程未完成加载：${JSON.stringify(snapshot)}`)
  }
  if (!snapshot.hasRoot || snapshot.rootChildCount === 0) {
    throw new Error(`桌面端根 DOM 容器未挂载内容：${JSON.stringify(snapshot)}`)
  }
  if (!snapshot.hasElectronBridge) {
    throw new Error(`Preload 桥接 (window.electron / window.api) 缺失：${JSON.stringify(snapshot)}`)
  }

  return {
    ok: true,
    mode: 'attach',
    port,
    snapshot
  }
}

/**
 * 桌面端全模块沙盒 E2E 拟真回归套件：
 * 1. 使用 os.tmpdir() 独立临时 --user-data-dir 与临时小窝目录物理隔离启动 Electron；
 * 2. 完整走通 Onboarding -> 日记（含时光机快照与检索）-> 伙伴会话 -> AI 记忆 FTS5 与知识图谱 ->
 *    系统设置全标签页（含浅色/深色 Token、多小窝隔离、供应商、备份、隐私协议与官方云分级强警告）；
 * 3. 全程监控渲染进程未捕获异常、控制台 Error 与主进程 stderr，结束后精准清理子进程 PID 与沙盒目录。
 */
export async function runDesktopSmokeE2e(options = {}) {
  if (options.attach) {
    if (options.deep) {
      return runAttachDeepE2eSuite(DESKTOP_CDP_ATTACH_PORT, options)
    }
    if (options.showcase) {
      return runAttachLiveShowcaseFlow(DESKTOP_CDP_ATTACH_PORT, options)
    }
    return runAttachReadonlySmoke(DESKTOP_CDP_ATTACH_PORT)
  }

  const startedAt = Date.now()
  const showcase = Boolean(options.showcase)
  const port = await findAvailableLocalPort(DESKTOP_CDP_LAUNCH_PORT)
  const mockCloud = await startMockOfficialCloudServer()
  const sandbox = launchIsolatedDesktopSandbox({ port, showcase })
  let session = null

  try {
    const target = await waitForMainRendererTarget(port, DESKTOP_BOOT_TIMEOUT_MS)
    session = new CdpSession(target.webSocketDebuggerUrl, {
      stepDelayMs: options.stepDelayMs || 0,
      screenshotDir: options.screenshotDir || null
    })
    await session.connect(20_000)

    const bootSnapshot = await session.evaluate(`(async () => {
      const deadline = Date.now() + 20000;
      while ((document.readyState !== 'complete' || !document.getElementById('root')?.childElementCount) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }
      const root = document.getElementById('root');
      return {
        title: document.title,
        readyState: document.readyState,
        hasRoot: Boolean(root && root.childElementCount > 0),
        hasElectronBridge: Boolean(window.electron && window.api),
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight
      };
    })()`)

    if (showcase) {
      sandbox.pinShowcaseWindowTopmost()
    }

    if (!bootSnapshot?.hasRoot || !bootSnapshot?.hasElectronBridge) {
      throw new Error(`桌面端首屏挂载或 Preload 桥接校验失败: ${JSON.stringify(bootSnapshot)}`)
    }

    const onboardingAndDiary = await runOnboardingAndDiaryFlow(session, sandbox)
    const companionAndMemory = await runCompanionAndMemoryFlow(session, mockCloud)
    const settingsAndCloud = await runSettingsAndOfficialCloudFlow(session, sandbox, mockCloud)

    const rendererHealth = session.getHealthSummary()
    const mainStderrHealth = sandbox.getStderrHealth()

    if (rendererHealth.runtimeExceptionCount > 0) {
      throw new Error(
        `检测到未捕获的渲染进程异常: ${JSON.stringify(rendererHealth.runtimeExceptions)}`
      )
    }
    if (mainStderrHealth.actionableStderrErrorCount > 0) {
      throw new Error(
        `检测到主进程严重异常输出: ${JSON.stringify(mainStderrHealth.actionableStderrErrors)}`
      )
    }

    return {
      ok: true,
      mode: options.showcase ? 'launch-showcase' : 'launch-isolated',
      port,
      pid: sandbox.pid,
      durationMs: Date.now() - startedAt,
      bootSnapshot,
      onboardingAndDiary,
      companionAndMemory,
      settingsAndCloud,
      screenshots: session.screenshots,
      health: {
        renderer: rendererHealth,
        mainStderr: mainStderrHealth
      }
    }
  } finally {
    if (session) {
      session.close()
    }
    await mockCloud.close().catch(() => {})
    await sandbox.cleanup()
  }
}
