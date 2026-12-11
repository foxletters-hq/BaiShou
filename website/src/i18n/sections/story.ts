/** 产品理念 / 起源 / 终章文案类型（归属：editorial 章节组） */
export type PrincipleId = 'local' | 'open' | 'ai' | 'pure';

export interface PrinciplesMessages {
  eyebrow: string;
  title: string;
  lead: string;
  manifestoLabel: string;
  manifestoQuote: string;
  artAlt: string;
  artCaption: string;
  items: Record<PrincipleId, { title: string; desc: string; badge?: string }>;
}

export interface OriginMessages {
  eyebrow: string;
  title: string;
  lead: string;
  photos: {
    snowballAlt: string;
    snowballCaption: string;
    winterAlt: string;
    winterCaption: string;
    zoomHint: string;
  };
  /** 起源故事三段，各自带一枚时间刻度 */
  story: { p1: string; p2: string; p3: string; quote: string };
  timeline: Record<'t1' | 't2' | 't3', { date: string; title: string }>;
  trioLabel: string;
  trio: Record<
    'anson' | 'sakura' | 'akatsuki',
    { name: string; role: string; desc: string }
  >;
}

export interface FinaleMessages {
  eyebrow: string;
  slogan: string;
  lead: string;
  ctaDownload: string;
  ctaCommunity: string;
  ctaBilibili: string;
  ctaGithub: string;
  artAlt: string;
  artCaption: string;
  zoomHint: string;
}

export interface StoryMessages {
  principles: PrinciplesMessages;
  origin: OriginMessages;
  finale: FinaleMessages;
}
