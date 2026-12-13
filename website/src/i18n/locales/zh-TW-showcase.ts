import type { ShowcaseMessages } from '../types';

export const zhTWShowcase: ShowcaseMessages = {
  workbench: {
    e2eeStatus: '本地記憶庫就緒',
    ringsLabel: '回憶年輪 · 層級沉澱',
    rings: [
      { tag: '日記', title: '11 月 30 日隨筆' },
      { tag: '週記', title: '第 48 週脈絡' },
      { tag: '月報', title: '11 月階段回顧' },
      { tag: '年鑑', title: '2026 個人長卷' },
    ],
    userPrompt: '「上個月有哪些讓我覺得安心的小事？」',
    chipDiary: '日記向量召回 · 3 篇',
    chipGraph: '圖譜 2 跳關聯 · 熱拿鐵 / 初雪',
    latteReply:
      '「翻到啦——初雪那晚你泡了熱拿鐵，寫下『窗戶起霧的時候心裡格外安靜』，還有週末和家人聚餐那晚。值得留下的瞬間，我都替你妥帖收著呢。」',
    statusBar: [
      '100% 本地 SQLite + Markdown',
      '向量 + 圖譜混合檢索',
      '官方雲端對端加密 / 自建 S3 · WebDAV',
    ],
  },
};
