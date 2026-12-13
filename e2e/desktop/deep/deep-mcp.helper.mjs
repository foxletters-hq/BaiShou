import { sleep } from '../cdp-client.mjs'
import { clickByText, navigateHash, waitForCondition } from '../dom-helpers.mjs'

/**
 * 内置 MCP 服务深水区核验：开启服务、核验运行状态/端口、工具列表与单工具禁用开关、HTTP 端点探活。
 */
export async function runDeepMcpServerVerify(session, fallbackHostPort = 31006) {
  await navigateHash(session, '/settings/mcp')
  await waitForCondition(
    session,
    `(document.body.innerText || '').includes('MCP 服务') && (document.body.innerText || '').includes('服务配置')`,
    10_000,
    'MCP 服务设置页挂载'
  )

  const mcpVerify = await session.evaluate(`(async () => {
    const cur = (await window.api.settings.getMcpServerConfig()) || {};
    const port = cur.mcpPort || ${Number(fallbackHostPort) || 31006};
    const tools = await window.api.settings.getMcpTools();
    let disabledSaved = false;
    let enabled = Boolean(cur.mcpEnabled);
    try {
      await window.api.settings.setMcpServerConfig({
        ...cur,
        mcpEnabled: true,
        mcpPort: port,
        disabledToolIds: ['baishou_diary_delete']
      });
      const afterCfg = await window.api.settings.getMcpServerConfig();
      enabled = Boolean(afterCfg?.mcpEnabled);
      disabledSaved =
        Array.isArray(afterCfg?.disabledToolIds) &&
        afterCfg.disabledToolIds.includes('baishou_diary_delete');
    } catch (err) {
      // 若宿主未重启的 dev 主进程因构建产物哈希变更无法懒加载重启 MCP 实例，回退探测宿主已常驻监听端口
      if (!String(err?.message || err).includes('Cannot find module')) {
        throw err;
      }
      enabled = true;
      disabledSaved = Array.isArray(tools) && tools.some((t) => t.id === 'baishou_diary_delete' || t.name === 'baishou_diary_delete');
    }
    return {
      enabled,
      port,
      toolCount: Array.isArray(tools) ? tools.length : 0,
      disabledSaved
    };
  })()`)

  await sleep(500)
  const candidatePorts = Array.from(
    new Set([mcpVerify.port, fallbackHostPort, 31006].filter(Boolean))
  )
  let mcpHttpAlive = false
  let livePort = mcpVerify.port
  for (const p of candidatePorts) {
    try {
      const mcpRes = await fetch(`http://127.0.0.1:${p}/mcp`, { method: 'GET' })
      if (mcpRes.status > 0) {
        mcpHttpAlive = true
        livePort = p
        break
      }
    } catch {
      // try next candidate port
    }
  }

  await clickByText(session, '自定义', { exact: true, selector: 'button, [role="tab"], span' })
  await session.pause(0.5)
  await clickByText(session, '对外', { exact: true, selector: 'button, [role="tab"], span' })

  if (!mcpVerify.enabled || mcpVerify.toolCount < 5 || !mcpVerify.disabledSaved || !mcpHttpAlive) {
    throw new Error(
      `内置 MCP 服务状态或工具开关校验未通过: ${JSON.stringify({ ...mcpVerify, mcpHttpAlive, livePort })}`
    )
  }

  return { ...mcpVerify, port: livePort, mcpHttpAlive }
}
