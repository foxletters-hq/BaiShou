import type { ShowcaseMessages } from '../types';

export const jaShowcase: ShowcaseMessages = {
  workbench: {
    e2eeStatus: 'ローカル記憶庫 · 準備完了',
    ringsLabel: '記憶の年輪 · 階層アーカイブ',
    rings: [
      { tag: '日記', title: '11月30日の日記' },
      { tag: '週報', title: '第48週のまとめ' },
      { tag: '月報', title: '11月の振り返り' },
      { tag: '年鑑', title: '2026年の記録' },
    ],
    userPrompt: '「先月、心がほっと落ち着いた小さな出来事って何があったっけ？」',
    chipDiary: '日記ベクトル検索 · 3 件',
    chipGraph: 'グラフ 2 ホップ関連 · ラテ / 初雪',
    latteReply:
      '「見つけたわよ——初雪の夜に温かいラテを淹れて『窓が曇る夜は不思議と心が静かになる』って書いていたこと、それに週末の家族との食卓。一ページずつ大切にしまってあるから。」',
    statusBar: [
      '100% ローカル SQLite + Markdown',
      'ベクトル + グラフ融合検索',
      '公式 E2EE クラウド / 自前 S3 · WebDAV',
    ],
  },
};
