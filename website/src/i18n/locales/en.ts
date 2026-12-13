import type { Messages } from '../types';
import { enMascot } from './en-mascot';
import { enShowcase } from './en-showcase';
import { enStages } from './en-stages';
import { enStory } from './en-story';

const en: Messages = {
  meta: {
    title: 'BaiShou · Local-First AI Memory & Companion System',
    description:
      'A local-first personal AI memory and companion system powered by built-in Vector DB and Graph DB engines, featuring proactive recall, semantic slicing, life graphs, and multi-device sync via encrypted BaiShou Cloud or self-hosted S3 / WebDAV.',
  },
  brand: { name: 'BaiShou', suffix: ' · Foxletters' },
  nav: {
    home: 'Home',
    companion: 'Companion',
    vector: 'Vector',
    graph: 'Graph',
    sync: 'Sync',
    principles: 'Principles',
    origin: 'Origin',
    mascot: 'Mascot',
    finale: 'Vow',
    docsAction: 'Docs',
  },
  a11y: {
    mainNav: 'Main navigation',
    snapNav: 'Section navigation',
    footerNav: 'Footer navigation',
    themeToggle: 'Toggle light / dark theme',
    langSelect: 'Select language',
    avatar: ' avatar',
  },
  hero: {
    title: 'BaiShou',
    tagline: 'A pure vow to guard our memories for a lifetime',
    positioning: 'Local-first personal AI memory & companion system with built-in Vector DB and Graph DB.',
    desc: 'Your personal AI companion actively consults past notes and captures daily moments, distilling plain local Markdown journals into 4-stage memory rings, semantic vectors, and life relationship graphs—100% local by default, syncing via E2EE BaiShou Cloud or self-hosted S3 / WebDAV.',
    ctaDownload: 'Download Now',
    ctaDocs: 'Explore Docs',
    ctaGithub: 'GitHub',
    ctaCommunity: 'Community',
    ctaBilibili: 'Bilibili',
    iconAlt: 'BaiShou app icon',
    vaultBadge: 'Local Memory Vault · Offline Ready',
  },
  stages: enStages,
  ...enStory,
  showcase: enShowcase,
  mascot: enMascot,
  footer: {
    copy: '© 2026 Foxletters',
    bilibili: 'Bilibili',
    joinCommunity: 'Community',
    github: 'GitHub',
  },
  community: {
    eyebrow: 'Community',
    title: 'Join Community',
    lead: 'Scan the QR code to join our QQ group and chat with BaiShou users and developers.',
    groupIdLabel: 'Group ID',
    scanHint: 'Scan QR code to join',
    closeAria: 'Close community modal',
    groups: {
      group1: { name: 'BaiShou Group 1', qrAlt: 'BaiShou QQ Group 1 QR Code' },
      group2: { name: 'BaiShou Group 2', qrAlt: 'BaiShou QQ Group 2 QR Code' },
    },
  },
  download: {
    button: 'Download',
    title: 'Download BaiShou',
    lead: 'Choose your platform to get started',
    windows: 'Windows',
    android: 'Android',
    closeAria: 'Close download modal',
  },
};

export default en;
