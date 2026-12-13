# 移动端真机 / 模拟器 E2E 回归指南（Maestro）

本目录提供可在 Android 真机、Android 模拟器或 iOS 模拟器上直接执行的 [Maestro](https://maestro.mobile.dev/) UI 自动化回归流程，独立于日常 `pnpm test` 与 `pnpm ci:check`。

## 覆盖流程

| 流程文件                                   | 覆盖场景                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------ |
| `flows/01-rapid-session-switch.yaml`       | 高速连续切换多个历史会话，验证无空白卡死、加载提示及时消退               |
| `flows/02-edit-message-switch-return.yaml` | 编辑助手/排队消息 → 切会话 → 切回 → 冷重启验证缓存与磁盘 JSON 一致       |
| `flows/03-gallery-picker-input-reset.yaml` | 聚焦输入框 → 打开 `+` 面板 → 进入相册取消返回 → 输入框贴底复位与二次聚焦 |

## 前置准备

1. 安装 Maestro CLI：
   ```bash
   curl -Ls "https://get.maestro.mobile.dev" | bash
   export PATH="$PATH:$HOME/.maestro/bin"
   maestro --version
   ```
2. 连接已开启 USB 调试的 Android 真机或启动模拟器（`adb devices` 可见设备），并已安装开发版 APK（`com.baishou.baishou.dev`，通过 `pnpm dev:mobile:clear` 安装）或正式版 APK（`com.baishou.baishou`）。

## 运行命令

```bash
# 仅校验 YAML 流程结构与本地 maestro CLI 状态（无需连接设备）
pnpm test:e2e:mobile:maestro -- --dry-run

# 针对开发版 APK 运行全部真机 UI 流程
pnpm test:e2e:mobile:maestro

# 针对正式版 APK 运行全部真机 UI 流程
pnpm test:e2e:mobile:maestro -- --release

# 仅运行单条流程
pnpm test:e2e:mobile:maestro -- --flow 01-rapid-session-switch.yaml
```
