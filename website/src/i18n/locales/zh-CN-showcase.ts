import type { ShowcaseMessages } from '../types';

export const zhCNShowcase: ShowcaseMessages = {
  workbench: {
    e2eeStatus: '本地记忆库就绪',
    ringsLabel: '回忆年轮 · 层级沉淀',
    rings: [
      { tag: '日记', title: '11 月 30 日随笔' },
      { tag: '周记', title: '第 48 周脉络' },
      { tag: '月报', title: '11 月阶段回顾' },
      { tag: '年鉴', title: '2026 个人长卷' },
    ],
    userPrompt: '「上个月有哪些让我觉得安心的小事？」',
    chipDiary: '日记向量召回 · 3 篇',
    chipGraph: '图谱 2 跳关联 · 热拿铁 / 初雪',
    latteReply:
      '「翻到啦——初雪那晚你泡了热拿铁，写下『窗户起雾的时候心里格外安静』，还有周末和家人聚餐那晚。值得留下的瞬间，我都替你妥帖收着呢。」',
    statusBar: [
      '100% 本地 SQLite + Markdown',
      '向量 + 图谱混合检索',
      '官方云端到端加密 / 自建 S3 · WebDAV',
    ],
  },
};
