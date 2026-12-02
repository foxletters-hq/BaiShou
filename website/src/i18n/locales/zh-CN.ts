import type { Messages } from '../types';
import { zhCNMascot } from './zh-CN-mascot';
import { zhCNShowcase } from './zh-CN-showcase';
import { zhCNStages } from './zh-CN-stages';
import { zhCNStory } from './zh-CN-story';

const zhCN: Messages = {
  meta: {
    title: '白守 · BaiShou',
    description:
      '本地优先、向量数据库与图数据库驱动的个人 AI 长期记忆与伙伴系统。支持主动记忆读写、语义切片召回、人生关系图谱，以及官方云端到端加密同步与自建 S3 / WebDAV 多端同步。',
  },
  brand: { name: '白守', suffix: ' · 狐信科技' },
  nav: {
    home: '官网',
    companion: '伙伴',
    vector: '向量',
    graph: '图谱',
    sync: '同步',
    principles: '理念',
    origin: '起源',
    mascot: '看板娘',
    finale: '誓约',
    docsAction: '文档',
  },
  a11y: {
    mainNav: '页面导航',
    snapNav: '页面分屏导航',
    footerNav: '页脚导航',
    themeToggle: '切换浅色 / 深色主题',
    langSelect: '选择语言',
    avatar: '的头像',
  },
  hero: {
    title: '白守',
    tagline: '以纯白誓约，守护彼此一生',
    positioning: '本地优先、内置向量库与图数据库的个人 AI 长期记忆与专属伙伴系统。',
    desc: '让懂你的 AI 伙伴主动翻阅过往、记录日常，把每天的纯文本 Markdown 日记沉淀为四阶回忆年轮、语义向量与人生关系图谱。核心数据 100% 留存本地，支持官方云端到端加密或自建 S3 / WebDAV 多端同步。',
    ctaDownload: '立即下载',
    ctaDocs: '浏览文档',
    ctaGithub: '前往 GitHub',
    ctaCommunity: '加入社群',
    ctaBilibili: '哔哩哔哩',
    iconAlt: '白守应用图标',
    vaultBadge: '本地记忆库 · 离线可用',
  },
  stages: zhCNStages,
  ...zhCNStory,
  showcase: zhCNShowcase,
  mascot: zhCNMascot,
  footer: {
    copy: '© 2026 狐信科技',
    bilibili: '哔哩哔哩',
    joinCommunity: '加入社群',
    github: 'GitHub',
  },
  community: {
    eyebrow: '社群',
    title: '加入社群',
    lead: '扫一扫二维码，加入 QQ 群聊，与白守用户和开发者一起交流。',
    groupIdLabel: '群号',
    scanHint: '扫一扫二维码，加入群聊',
    closeAria: '关闭社群弹窗',
    groups: {
      group1: { name: '白守1群 早睡早起', qrAlt: '白守1群 QQ 群二维码' },
      group2: { name: '白守2群 好好吃饭', qrAlt: '白守2群 QQ 群二维码' },
    },
  },
  download: {
    button: '下载',
    title: '下载白守',
    lead: '选择你的平台，开始使用白守',
    windows: 'Windows 版',
    android: 'Android 版',
    closeAria: '关闭下载弹窗',
  },
};

export default zhCN;
