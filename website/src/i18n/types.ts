import type { CompanionStageMessages } from './sections/companion';
import type { GraphStageMessages } from './sections/graph';
import type { StoryMessages } from './sections/story';
import type { SyncStageMessages } from './sections/sync';
import type { VectorStageMessages } from './sections/vector';

export type Locale = 'zh-CN' | 'zh-TW' | 'en' | 'ja';

export interface LocaleOption {
  code: Locale;
  label: string;
  shortLabel: string;
}

export type MascotGallerySceneKey =
  | 'pier'
  | 'main'
  | 'cafe'
  | 'rain'
  | 'station'
  | 'snow';

export type {
  GraphDemoMessages,
  GraphNodeId,
  GraphNodeMeta,
  GraphStageMessages,
} from './sections/graph';
export type { CompanionStageMessages } from './sections/companion';
export type { VectorStageMessages } from './sections/vector';
export type { SyncStageMessages } from './sections/sync';
export type {
  FinaleMessages,
  OriginMessages,
  PrinciplesMessages,
  StoryMessages,
} from './sections/story';

export interface DataflowStagesMessages {
  companion: CompanionStageMessages;
  vector: VectorStageMessages;
  graph: GraphStageMessages;
  sync: SyncStageMessages;
}

export interface ShowcaseMessages {
  workbench: {
    e2eeStatus: string;
    ringsLabel: string;
    rings: readonly [
      { tag: string; title: string },
      { tag: string; title: string },
      { tag: string; title: string },
      { tag: string; title: string },
    ];
    userPrompt: string;
    chipDiary: string;
    chipGraph: string;
    latteReply: string;
    statusBar: readonly [string, string, string];
  };
}

export interface MascotMessages {
  eyebrow: string;
  title: string;
  lead: string;
  name: string;
  role: string;
  quote: string;
  p1: string;
  p2: string;
  tags: { t1: string; t2: string; t3: string; t4: string };
  cta: string;
  voiceTitle: string;
  voiceNext: string;
  lines: readonly [string, string, string, string, string, string];
  galleryEyebrow: string;
  galleryTitle: string;
  gallerySub: string;
  zoomAction: string;
  lightboxClose: string;
  lightboxPrev: string;
  lightboxNext: string;
  gallery: Record<MascotGallerySceneKey, { title: string; caption: string }>;
}

export interface Messages extends StoryMessages {
  meta: { title: string; description: string };
  brand: { name: string; suffix: string };
  nav: {
    home: string;
    companion: string;
    vector: string;
    graph: string;
    sync: string;
    principles: string;
    origin: string;
    mascot: string;
    finale: string;
    docsAction: string;
  };
  a11y: {
    mainNav: string;
    snapNav: string;
    footerNav: string;
    themeToggle: string;
    langSelect: string;
    avatar: string;
  };
  hero: {
    title: string;
    tagline: string;
    positioning: string;
    desc: string;
    ctaDownload: string;
    ctaDocs: string;
    ctaGithub: string;
    ctaCommunity: string;
    ctaBilibili: string;
    iconAlt: string;
    vaultBadge: string;
  };
  stages: DataflowStagesMessages;
  showcase: ShowcaseMessages;
  mascot: MascotMessages;
  footer: {
    copy: string;
    bilibili: string;
    joinCommunity: string;
    github: string;
  };
  community: {
    eyebrow: string;
    title: string;
    lead: string;
    groupIdLabel: string;
    scanHint: string;
    closeAria: string;
    groups: Record<'group1' | 'group2', { name: string; qrAlt: string }>;
  };
  download: {
    button: string;
    title: string;
    lead: string;
    windows: string;
    android: string;
    closeAria: string;
  };
}
