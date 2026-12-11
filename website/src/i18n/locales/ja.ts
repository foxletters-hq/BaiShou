import type { Messages } from '../types';
import { jaMascot } from './ja-mascot';
import { jaShowcase } from './ja-showcase';
import { jaStages } from './ja-stages';
import { jaStory } from './ja-story';

const ja: Messages = {
  meta: {
    title: '白守 · BaiShou',
    description:
      'ローカルファースト、ベクトルデータベース＆グラフデータベース駆動の個人 AI 長期記憶＆パートナーシステム。自律的な記憶の読み書き、意味チャンク検索、人生関係グラフ、公式クラウドのエンドツーエンド暗号化同期や自前 S3 / WebDAV 同期に対応。',
  },
  brand: { name: '白守', suffix: ' · Foxletters' },
  nav: {
    home: 'ホーム',
    companion: '相棒',
    vector: 'ベクトル',
    graph: 'グラフ',
    sync: '同期',
    principles: '理念',
    origin: '起源',
    mascot: '看板娘',
    finale: '誓い',
    docsAction: 'ドキュメント',
  },
  a11y: {
    mainNav: 'メインナビゲーション',
    snapNav: 'セクションナビゲーション',
    footerNav: 'フッターナビゲーション',
    themeToggle: 'ライト / ダークテーマ切替',
    langSelect: '言語を選択',
    avatar: 'のアイコン',
  },
  hero: {
    title: '白守',
    tagline: '純白の誓いで、互いの一生を守り抜く',
    positioning: 'ローカルファースト・内蔵ベクトルDB＆グラフDB駆動の個人AI長期記憶＆専属パートナー。',
    desc: '記憶に寄り添う AI パートナーが自ら過去の記録を紐解き、日々のプレーンな Markdown 日記を4階層の記憶の年輪・意味ベクトル・人間関係グラフへ育てます。データは 100% 端末内保存が基本で、公式クラウドの E2EE 同期と自前 S3 / WebDAV 同期に対応します。',
    ctaDownload: '今すぐダウンロード',
    ctaDocs: 'ドキュメント',
    ctaGithub: 'GitHub',
    ctaCommunity: 'コミュニティ',
    ctaBilibili: 'Bilibili',
    iconAlt: '白守アプリアイコン',
    vaultBadge: 'ローカル記憶庫 · オフライン対応',
  },
  stages: jaStages,
  ...jaStory,
  showcase: jaShowcase,
  mascot: jaMascot,
  footer: {
    copy: '© 2026 Foxletters',
    bilibili: 'Bilibili',
    joinCommunity: 'コミュニティ',
    github: 'GitHub',
  },
  community: {
    eyebrow: 'コミュニティ',
    title: 'コミュニティに参加',
    lead: 'QRコードをスキャンして QQ グループに参加し、ユーザーや開発者と交流しましょう。',
    groupIdLabel: 'グループ番号',
    scanHint: 'QRコードをスキャンして参加',
    closeAria: 'コミュニティモーダルを閉じる',
    groups: {
      group1: { name: '白守グループ1', qrAlt: '白守 QQ グループ1 QRコード' },
      group2: { name: '白守グループ2', qrAlt: '白守 QQ グループ2 QRコード' },
    },
  },
  download: {
    button: 'ダウンロード',
    title: '白守をダウンロード',
    lead: 'プラットフォームを選択して始めましょう',
    windows: 'Windows 版',
    android: 'Android 版',
    closeAria: 'ダウンロードモーダルを閉じる',
  },
};

export default ja;
