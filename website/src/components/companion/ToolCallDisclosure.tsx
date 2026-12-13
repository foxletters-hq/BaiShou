import { useId, useState, type FC, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface ToolCallDisclosureProps {
  icon: ReactNode;
  title: string;
  summary: string;
  tone: 'search' | 'write';
  expandLabel: string;
  collapseLabel: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

/** 可点击展开 / 收起的工具调用胶囊（Tool Call Disclosure） */
export const ToolCallDisclosure: FC<ToolCallDisclosureProps> = ({
  icon,
  title,
  summary,
  tone,
  expandLabel,
  collapseLabel,
  defaultOpen = false,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();

  return (
    <div
      className={['comp-tool', `comp-tool--${tone}`, open && 'is-open', 'comp-enter']
        .filter(Boolean)
        .join(' ')}
    >
      <button
        type="button"
        className="comp-tool-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="comp-tool-icon" aria-hidden="true">
          {icon}
        </span>
        <span className="comp-tool-label">
          <strong>{title}</strong>
          <span className="comp-tool-sep" aria-hidden="true">
            ·
          </span>
          <span className="comp-tool-summary">{summary}</span>
        </span>
        <span className="comp-tool-done" aria-hidden="true">
          <Check size={12} strokeWidth={2.6} />
        </span>
        <span className="comp-tool-hint">
          <span>{open ? collapseLabel : expandLabel}</span>
          <ChevronDown className="comp-tool-chevron" size={15} strokeWidth={2} aria-hidden="true" />
        </span>
      </button>
      <div className="comp-tool-panel" id={panelId} role="region" aria-hidden={!open}>
        <div className="comp-tool-panel-inner">{children}</div>
      </div>
    </div>
  );
};

export default ToolCallDisclosure;
