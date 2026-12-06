---
name: mobile-adb-e2e
description: Runs real-device Android ADB end-to-end verification on BaiShou Dev (com.baishou.baishou.dev) covering Global AI Memory, AI Companion streaming, Diary CRUD/RAG/search, Recall Gallery, Appearance/Vault hot-management, Official Cloud E2EE/SSE/Time Machine (via bundled local mock cloud server), and multi-account workspace switching. Use whenever the user asks to test on a real Android phone via ADB, run mobile E2E tests, verify account switching or sync on device, or reproduce mobile UI/runtime bugs over ADB.
version: 2026-11-29
---

# 白守（BaiShou）移动端真机 ADB 端到端实测

面向 `com.baishou.baishou.dev` 的真机实测操作手册，附带免外部依赖的 UIAutomator 驱动脚本 [scripts/adb-ui.py](scripts/adb-ui.py) 与本地内存版 E2EE 官方云 Mock 服务 [scripts/mock-baishou-cloud.mjs](scripts/mock-baishou-cloud.mjs)。

## 安全红线（必须严格遵守）

1. **绝不触碰正式版**：仅操作 `com.baishou.baishou.dev`，严禁读写、强停或清理正式版 `com.baishou.baishou`。
2. **先备份、后实测、必还原**：动手前必须将 `com.baishou.baishou.dev` 沙盒（`databases/RKStorage*`、`files/SQLite`、`files/.baishou_global`）及当前存储根目录配置备份到对话 scratch 目录；测试结束无论通过与否都必须还原，并移除临时测试目录与测试日记。
3. **保护真实大目录**：若当前存储目录已有真实数据或体量较大，测试官方云多账号/首次同步时一律使用同级独立测试目录（如 `<root>-dave`、`<root>-bob`），不要把真实数据上传到 Mock 服务。
4. **隐私与脱敏**：所有 Mock 账号统一使用虚构占位符（`alice/bob/carol/dave@example.com`、`TestPass123!`、`SyncPass123!`）；禁止在脚本、日志摘录或最终报告中泄露真实邮箱、真实姓名/生日、API Key、局域网 IP、设备序列号或私人日记正文。

## 1. 环境预检与备份

```bash
# 确认设备在线与包可调试
adb devices -l
adb shell pm path com.baishou.baishou.dev
adb reverse --list   # 确认已有 tcp:8081 -> tcp:8081（不要移除它！）

# 备份 dev 应用沙盒状态到当前对话 scratch 目录
BACKUP_DIR="<scratch-dir>/phone-backup"
mkdir -p "$BACKUP_DIR"
adb exec-out "run-as com.baishou.baishou.dev sh -c 'tar -cf - databases/RKStorage* files/SQLite files/.baishou_global'" \
  > "$BACKUP_DIR/dev-app-state.tar"
```

若需要测试官方云同步 / SSE / 时光机 / 多账号切换，启动内置本地 Mock 官方云（后台常驻，退出测试后关闭）：

```bash
node docs/1-AI-Code/skills/mobile-adb-e2e/scripts/mock-baishou-cloud.mjs
adb reverse tcp:3199 tcp:3199
curl -s http://127.0.0.1:3199/health
```

- 预置虚构账号：`dave@example.com`、`bob@example.com`、`carol@example.com`
- 登录密码：`TestPass123!`；云同步加密密码：`SyncPass123!`
- 调试端点：`GET /__debug/stats`、`POST /__debug/clear-logs`、`POST /__debug/push-remote`、`GET /__debug/decrypt?email=...&filePath=...`

## 2. 真机操作工具与避坑清单

脚本路径：`UI="python3 docs/1-AI-Code/skills/mobile-adb-e2e/scripts/adb-ui.py"`

| 命令                                   | 用途                                                                  |
| -------------------------------------- | --------------------------------------------------------------------- |
| `$UI dump`                             | 导出当前界面可交互/文本节点与坐标                                     |
| `$UI tap "文本" [--exact] [--index=0]` | 查找并点击匹配节点（推荐短词加 `--exact` 防误命中标题）               |
| `$UI xy <x> <y>`                       | 直接点击坐标                                                          |
| `$UI type "文本"`                      | 键入普通 ASCII 文本（自动转义空格与 shell 字符）                      |
| `$UI type-email "bob@example.com"`     | 安全键入邮箱（用 `KEYCODE_PERIOD` 避开中文输入法把 `.` 转成 `。`）    |
| `$UI clear [count]`                    | 用 `KEYCODE_MOVE_END` + 连发退格清空输入框（避开 MIUI 忽略 `Ctrl+A`） |
| `$UI swipe x1 y1 x2 y2 [ms]`           | 滑动滚动                                                              |
| `$UI shot <out.png>`                   | 截屏保存并肉眼/视觉复查                                               |

**关键避坑**：

- **严禁并发调用 `uiautomator dump`**：同一时刻只能跑一条 ADB UI 脚本，否则会 `exit 137`。
- **Activity 全名**：拉起应用使用 `com.baishou.baishou.dev/com.baishou.baishou.MainActivity`（不是 `.MainActivity`）。
- **不要在 RN Modal 内发 `KEYCODE_ESCAPE (111)`**：会直接关闭弹窗而非收起键盘；点击弹窗提交按钮优先 `$UI tap` 重新定位（键盘弹起后按钮 y 坐标会上移）。
- **悬浮窗干扰**：若 Expo `Tools` 齿轮或 RN 性能监控浮层遮挡点击/导致 `uiautomator` 无法进入 idle，发送 `adb shell input keyevent 82` 打开 Dev Menu 关闭对应开关；测试结束时确认不残留 FPS 浮层。
- **读取 WAL 模式 SQLite**：用 `adb exec-out "run-as com.baishou.baishou.dev tar -cf - files/SQLite"`（或 `files/.baishou_global/shadow_index`）整目录打包导出，连同 `-wal` 与 `-shm` 一起读取；`run-as` 内使用通配符必须包在 `sh -c '...'` 中。

## 3. 标准实测套件（可按需全跑或挑测）

### Suite 1：全局 AI 记忆页 UI 与真实 AI 整理

1. 进入「回忆 -> 全局 AI 记忆」，截屏确认顶部无废弃 `?` 按钮、无上方「开始整理记忆」引导卡片，右下角整理 FAB 完整保留。
2. （若已配置真实 AI 模型）点击右下角 FAB 触发整理，观察进度条与日志完成嵌入与图谱抽取。
3. 导出 `files/SQLite/baishou_next_mobile.db` 检查 `graph_nodes` 新写入行均带有非空 `model_id`，且页面不误报红色「模型版本不匹配」横幅；切至「关系图谱」验证节点渲染。

### Suite 2：AI 伙伴流式对话 + 日记 CRUD / 实时嵌入 / 检索

1. 进入「伙伴 -> Latte -> 新对话」，发送一条真实消息，校验流式回复完成、检查 logcat 中 TTFT / 速度与 `assistantPersistedInList: true`，零 `ReactNativeJS:E`。
2. 进入「日记」，新建并保存当日测试日记（测试结束后删除该测试日记）：
   - 核查 logcat 出现 `[ShadowSync] 批量写入影子索引` 与 `[ShadowSync] RAG 嵌入完成`；
   - 在日记列表与「搜索记忆...」确认能检索命中。

### Suite 3：回忆画廊、外观设置落盘与小窝热管理

1. 进入「回忆 -> 记忆画廊」，确认周记/月报/季报/年鉴视图正常加载无报错。
2. 进入「设置 -> 外观设置」，切换深浅色与主题色，直接读取存储根目录 `.baishou/settings/app_preferences.json` 确认 `themeMode`、`seedColor`、`themeColor` 已同步双写落盘，再还原外观。
3. 进入「设置 -> 小窝 -> 管理小窝」，在已有小窝间热切换并切回，核查 logcat 零 `ReactNativeJS:E`。

### Suite 4：官方云同步（首次拦截、双向 SSE 与时光机）

1. 在「官方云同步 -> 高级连接设置」切至 `http://127.0.0.1:3199`。
2. 登录 `dave@example.com`：若当前目录曾归属其他账号，断言弹出「检测到切换官方云账号」目录隔离弹窗，选择切换至独立目录 `<root>-dave`。
3. E2EE 校验：先输入错误密码断言被拦截且未解锁；再输入 `SyncPass123!`，空目录断言**零弹窗纯拉取**完成首次同步，且 `GET /__debug/stats` 显示 `sseClients: 1`。
4. 模拟桌面端实时推送（`POST /__debug/push-remote`，仅下发 `themeColor` 不带 `seedColor` + `themeMode` + `language: "en"` + `user_profile_data.nickname` + 新日记）：
   - 不触碰手机，断言界面自动热刷新主题色（含色块勾选态）、中英文与昵称；
   - 断言 `uploads: []`（**零回传死循环**）。
5. 移动端反向自动同步与防竞态：在「外观设置」快速连点深浅色与主题色，校验解密后的云端 `app_preferences.json` 同时包含最新 `themeMode`、`seedColor` 与 `themeColor`。
6. 进入「历史版本时光机」：打开有历史版本的日记日期，校验云端版本列表加载、E2EE 解密「全文预览」与「差异对比」正常渲染。

### Suite 5：多账号切换、刷盘、DB 隔离、首次确认与免重启热管理

1. **切账号后免重启热管理**：在当前已切换目录的账号进程（不重启 App）进入「管理小窝」，新建临时小窝 -> 切回 `Personal` -> 删除临时小窝，核查 logcat 零 `ReactNativeJS:E` 或已关闭 DB 报错。
2. **刷盘与 DB 静默隔离**：在 Dave 修改外观设置后登出并登录 `bob@example.com`，选择切至 `<root>-bob`：
   - 读取 `<root>-dave/.baishou/settings/app_preferences.json` 断言修改已刷盘；
   - 检查 `files/SQLite/` 仅含 `baishou_next_mobile.db*`，**0 个 `.corrupted.*` 隔离文件**。
3. **首次同步安全拦截 + `vault_id` 原地重绑**：
   - 在 Bob 解锁加密密码**之前**，先在「日记」新建 1 篇本地未同步日记；
   - 清空 Mock 日志后解锁 Bob `SyncPass123!`，断言弹出「首次同步确认」且确认前 `bob.uploads == []`；
   - 点击「确认同步」，核查双向合并完成且 logcat 出现 `[IncrementalSync] 检测到活跃小窝 ID 变更 (...)，原地重绑日记栈`；
   - **不重启 App** 切回「日记」Tab 并通过 SSE 再推 1 篇日记，断言本地与远端日记均立即显示（不出现空列表），且 `shadow_index_v2.db` 中 `journals_index` 零旧派生 `vault_id` 孤儿行。

## 4. 清理与还原（每次必执行）

```bash
# 1. 停止本地 Mock 云服务，仅移除 tcp:3199（保留 tcp:8081！）
adb reverse --remove tcp:3199 || true

# 2. 若开启了 FPS 性能监控浮层，先在 Dev Menu 关闭再强停
adb shell am force-stop com.baishou.baishou.dev

# 3. 清理临时目录、dump 文件与 Suite 2 临时测试日记
adb shell rm -rf /storage/emulated/0/BaiShou_Root-dave /storage/emulated/0/BaiShou_Root-bob /sdcard/ui_dump.xml
# （若在真实目录建了测试日记，按实际路径精确删除该测试文件）

# 4. 还原 dev 应用沙盒备份（先清旧 WAL/SHM）
adb shell "run-as com.baishou.baishou.dev sh -c 'rm -rf databases/RKStorage* files/SQLite/* files/.baishou_global/*'"
adb shell "run-as com.baishou.baishou.dev tar -xf -" < "<scratch-dir>/phone-backup/dev-app-state.tar"

# 5. 重新拉起并核查原目录与 AI 模型配置文件完好
adb shell am start -n com.baishou.baishou.dev/com.baishou.baishou.MainActivity
```

## 5. 交付报告规范

汇总真机实测结果时必须包含：

1. 分模块实测矩阵（通过项、发现并修复的缺陷及对应代码路径、关键实测指标如流式耗时/嵌入耗时/同步回环数）。
2. 如实列出**未覆盖项**（如真实生产云弱网、附件大图同步、多机型/iOS 等）与代码校验结果（`typecheck` / 单元测试 / ESLint）。
3. 明确确认测试临时目录、Mock 端口映射与沙盒状态已完整清理还原。
