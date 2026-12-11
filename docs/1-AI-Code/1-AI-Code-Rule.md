# AI 编码与工程规范

> **读者**：规则入口在 [0-README.md](./0-README.md)。UI 颜色与布局见 [2-UI-Theme-Rule.md](./2-UI-Theme-Rule.md)；公开组件清单见 [../../packages/ui/COMPONENTS.md](../../packages/ui/COMPONENTS.md)；发版与打包见 [../发版流程.md](../发版流程.md)。

---

## 1. 核心工程准则

1. **先理解，再动手**：修改前先读通相关代码、约定与数据流，不凭猜测改未读过的代码。
2. **追根溯源，治本不重写**：分清现象、触发条件与根本原因。禁止用吞掉异常、加延时、盲目重试或堆冗余状态位来掩盖症状；在能根除问题的前提下选择改动面最小、风险最低的方案，不为假想需求过度设计。
3. **同源问题一并检查**：沿着上下游调用链与对称路径（桌面端与移动端、客户端与云端、读与写、同步与异步）排查同类问题；任务范围内的一并修复，超出范围的向用户列出。
4. **核心逻辑变更须有测试覆盖**：业务逻辑、接口契约与状态流改动先复现或明确边界，再实现并按三级分层快检规范精准运行关联单测文件验证（样式/文案/轻量 UI 微调、单行小修、纯文档免跑单测）。禁止引入 Jest/Mocha，统一使用 Vitest（`vi.fn()` / `vi.mock()` / `vi.stubEnv()`），禁止依赖真实外部 API Key。
5. **如实汇报验证结果**：交付时写清实际跑了哪些测试与检查、哪些只能在真机/真实环境验证，不把「应该没问题」写成「已验证通过」。

---

## 2. 安全与隐私脱敏规范

- **隐私与数据脱敏规范**：禁止在源码、单元测试、测试快照/Fixture、代码注释、技术文档或 Git 提交信息中写入真实个人信息（PII），包括真实姓名、手机号/私人社交账号、私人邮箱、本机用户路径与主机设备名、局域网 IP、真实对话记录或私人日记文本。测试样本与示例统一使用虚构占位符（如 `user@example.com`、`Alice`、`192.0.2.1`）。官方公开联系邮箱统一为 `ansontrio1004@gmail.com`。
- **凭据与本地产物不入库**：密钥、`.env`、`key.properties`、`.jks`、`.pfx`、本地数据库及 AI 本地配置产物（`AGENTS.md`、`CLAUDE.md`、`.cursor/`、`.claude/`、`SCOPE.md`）禁止提交。
- **日志与类型**：业务日志使用 `@baishou/shared` 的 `logger`，禁止裸 `console.log`；TypeScript `strict` 全开，禁止用 `@ts-ignore` 掩盖类型错误。

---

## 3. 模块边界与代码组织

- **单一数据源与单一副作用入口**：同一业务状态只从一个确定来源读取；同一用户动作（如切换小窝、切换伙伴）只保留单一入口负责状态推进与持久化，子组件只触发回调。
- **显式依赖**：禁止 `(repo as any).db` 偷取私有字段；Repository 与 Service 通过显式方法或构造函数注入依赖。
- **React 边界**：`useEffect` 在 StrictMode 下会双调用，禁止用「只执行一次」的 ref 守卫阻断必要的初始化、动画或订阅恢复。
- **UI 组件与主题单一来源**：基础控件必须从 `@baishou/ui`（桌面端）或 `@baishou/ui/native`（移动端）引入，禁止页面私造；新增/重命名/删除公开组件后同步更新 `scripts/ui-component-index.manifest.json` 并运行 `pnpm sync`。颜色、圆角、间距与阴影必须使用语义 Token，禁止写死色值或像素。
- **单文件行数（软限制）**：建议单文件 ≤ 500 有效行（ESLint `max-lines` 为 `warn`）；拆分时**先按职责与数据流拆**，禁止为凑行数机械切碎。

---

## 4. 自测、提交与发版门禁

- **三级分层按需快检（严禁日常过度测试）**：
  - **一档（样式 / 文案 / 轻量 UI 微调）**：仅对改动文件执行 Prettier 与单文件 `eslint / stylelint`（免跑单测、免跑全包 `typecheck`），直接热更新交付预览；
  - **二档（业务逻辑 / 接口契约 / 状态流改动）**：仅精准运行受影响的 **1～2 个关联 `.test.ts/.tsx` 单测文件**（如 `pnpm --filter <pkg> exec vitest run <path>`）与改动文件单点 `eslint`，**严禁在日常迭代中跑全仓 `pnpm test` 或串行跑多包全量 `typecheck`**；
  - **三档（正式打包发版前总闸门）**：仅在准备正式打包发布版本时，才在本地统一执行一次 `pnpm sync` 与全量 `pnpm ci:check`（涵盖格式化、生成物同步、缓存审计、ESLint warning 基线、Stylelint、全仓类型检查、单测与移动端编辑器构建）。
- **桌面端实机交互测试规范**：直接连接桌面端开发环境调试端口（如 `:9333`），一律采用带真实坐标命中与遮挡检测的模拟鼠标点击与键盘输入配合界面截图核验，**禁止绕过 UI 直接调用 `window.api` / IPC 接口或无视层级遮挡强行注入 DOM `.click()`**。
- **提交规范**：
  - Commit message 使用中文 Conventional Commits（如 `feat(desktop): ...`、`fix(sync): ...`、`docs: ...`）。
  - **单次改动超过 30 个文件时**，先重新审查改动范围，再按职责拆成多批提交（纯 Prettier 格式化除外）。

```bash
# 一档：样式 / 文案 / 轻量 UI 微调（仅单文件格式化与 lint）
npx prettier --write packages/desktop/src/renderer/.../Xxx.tsx
npx eslint packages/desktop/src/renderer/.../Xxx.tsx

# 二档：业务逻辑 / 接口契约改动（精准跑 1~2 个关联单测文件 + 单文件 lint）
pnpm --filter @baishou/shared exec vitest run src/.../xxx.test.ts
npx eslint packages/shared/src/.../xxx.ts

# 三档：仅在正式打包发版前执行全量门禁
pnpm sync
pnpm ci:check
```
