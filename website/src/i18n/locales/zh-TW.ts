import type { Messages } from '../types';
import { zhTWMascot } from './zh-TW-mascot';
import { zhTWShowcase } from './zh-TW-showcase';
import { zhTWStages } from './zh-TW-stages';
import { zhTWStory } from './zh-TW-story';

const zhTW: Messages = {
  meta: {
    title: '白守 · BaiShou',
    description:
      '本地優先、向量資料庫與圖資料庫驅動的個人 AI 長期記憶與夥伴系統。支援主動記憶讀寫、語義切片召回、人生關係圖譜，以及官方雲端對端加密同步與自建 S3 / WebDAV 多端同步。',
  },
  brand: { name: '白守', suffix: ' · 狐信科技' },
  nav: {
    home: '官網',
    companion: '夥伴',
    vector: '向量',
    graph: '圖譜',
    sync: '同步',
    principles: '理念',
    origin: '起源',
    mascot: '看板娘',
    finale: '誓約',
    docsAction: '文件',
  },
  a11y: {
    mainNav: '頁面導覽',
    snapNav: '頁面分屏導覽',
    footerNav: '頁尾導覽',
    themeToggle: '切換淺色 / 深色主題',
    langSelect: '選擇語言',
    avatar: '的頭像',
  },
  hero: {
    title: '白守',
    tagline: '以純白誓約，守護彼此一生',
    positioning: '本地優先、內建向量庫與圖資料庫的個人 AI 長期記憶與專屬夥伴系統。',
    desc: '讓懂你的 AI 夥伴主動翻閱過往、記錄日常，把每天的純文字 Markdown 日記沉澱為四階回憶年輪、語義向量與人生關係圖譜。核心資料 100% 留存本地，支援官方雲端對端加密或自建 S3 / WebDAV 多端同步。',
    ctaDownload: '立即下載',
    ctaDocs: '瀏覽文件',
    ctaGithub: '前往 GitHub',
    ctaCommunity: '加入社群',
    ctaBilibili: '嗶哩嗶哩',
    iconAlt: '白守應用圖示',
    vaultBadge: '本地記憶庫 · 離線可用',
  },
  stages: zhTWStages,
  ...zhTWStory,
  showcase: zhTWShowcase,
  mascot: zhTWMascot,
  footer: {
    copy: '© 2026 狐信科技',
    bilibili: '嗶哩嗶哩',
    joinCommunity: '加入社群',
    github: 'GitHub',
  },
  community: {
    eyebrow: '社群',
    title: '加入社群',
    lead: '掃一掃 QR 碼，加入 QQ 群聊，與白守使用者和開發者一起交流。',
    groupIdLabel: '群號',
    scanHint: '掃一掃 QR 碼，加入群聊',
    closeAria: '關閉社群彈窗',
    groups: {
      group1: { name: '白守1群 早睡早起', qrAlt: '白守1群 QQ 群 QR 碼' },
      group2: { name: '白守2群 好好吃飯', qrAlt: '白守2群 QQ 群 QR 碼' },
    },
  },
  download: {
    button: '下載',
    title: '下載白守',
    lead: '選擇你的平台，開始使用白守',
    windows: 'Windows 版',
    android: 'Android 版',
    closeAria: '關閉下載彈窗',
  },
};

export default zhTW;
