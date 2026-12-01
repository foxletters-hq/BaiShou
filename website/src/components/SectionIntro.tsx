import type { FC, ReactNode } from 'react';

export interface SectionIntroProps {
  /** 线框图标（无实心底），通常传 lucide 图标元素 */
  icon?: ReactNode;
  eyebrow: string;
  title: string;
  lead?: string;
  badge?: string;
  align?: 'left' | 'center';
  className?: string;
  children?: ReactNode;
}

/** 各章节统一的导语头部：眉标 + 标题 + 导语，可在 children 追加要点 */
export const SectionIntro: FC<SectionIntroProps> = ({
  icon,
  eyebrow,
  title,
  lead,
  badge,
  align = 'left',
  className,
  children,
}) => (
  <header
    className={['section-intro', `section-intro--${align}`, 'reveal', className]
      .filter(Boolean)
      .join(' ')}
  >
    <div className="section-intro-meta">
      {icon && (
        <span className="section-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="section-eyebrow">{eyebrow}</span>
      {badge && <span className="feature-badge">{badge}</span>}
    </div>
    <h2 className="section-title">{title}</h2>
    {lead && <p className="section-lead">{lead}</p>}
    {children}
  </header>
);

export default SectionIntro;
