/** 第一章「懂记忆的 AI 伙伴」文案类型（归属：companion 章节） */

/** 检索过往记忆：展开后展示检索词与命中的过往日记片段 */
export interface CompanionSearchCall {
  kind: 'search';
  title: string;
  summary: string;
  queryLabel: string;
  queries: readonly string[];
  hits: readonly { file: string; date: string; excerpt: string }[];
}

/** 写入日记：展开后展示追加进本地 .md 的结构化 Markdown 片段 */
export interface CompanionWriteCall {
  kind: 'write';
  title: string;
  summary: string;
  file: string;
  appendLabel: string;
  /** 追加位置的起始行号，仅用于呈现真实文件片段的行号栏 */
  startLine: number;
  lines: readonly string[];
}

export type CompanionToolCall = CompanionSearchCall | CompanionWriteCall;

/** 一个情境：用户倾诉 → 工具调用胶囊 → Latte 回复 */
export interface CompanionScenario {
  tab: string;
  user: string;
  typing: string;
  tools: readonly [CompanionSearchCall, CompanionWriteCall];
  reply: string;
}

export interface CompanionStageMessages {
  eyebrow: string;
  title: string;
  badge: string;
  lead: string;
  points: readonly [
    { title: string; desc: string },
    { title: string; desc: string },
    { title: string; desc: string },
  ];
  demo: {
    windowTitle: string;
    windowStatus: string;
    tabsLabel: string;
    chatLabel: string;
    latteName: string;
    expand: string;
    collapse: string;
    scenarios: readonly [CompanionScenario, CompanionScenario, CompanionScenario];
  };
}
