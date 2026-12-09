import { useRef, useState, type FC } from 'react';
import { PenLine, Search } from 'lucide-react';
import type { CompanionStageMessages } from '../../i18n/sections/companion';
import { ToolCallDisclosure } from './ToolCallDisclosure';
import { SearchPanel, WritePanel } from './ToolPanels';
import { CHAT_FINAL_STEP, useChatSequence } from './useChatSequence';

type ChatDemo = CompanionStageMessages['demo'];

/** 对话流步骤：1 用户气泡 / 2 Latte 开始回应 / 3 检索胶囊 / 4 写入胶囊 / 5 回复 */
const STEP_USER = 1;
const STEP_LATTE = 2;
const STEP_SEARCH = 3;
const STEP_WRITE = 4;

/** 「Latte 伙伴对话」演示窗口：情境标签 + 按序出现的对话流 */
export const CompanionChatDemo: FC<{ demo: ChatDemo }> = ({ demo }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [round, setRound] = useState(0);
  const sequenceKey = `${active}-${round}`;
  const step = useChatSequence(rootRef, sequenceKey);
  const scenario = demo.scenarios[active];
  const [search, write] = scenario.tools;
  const isTyping = step >= STEP_LATTE && step < CHAT_FINAL_STEP;

  const selectScenario = (idx: number) => {
    if (idx === active) setRound((prev) => prev + 1);
    else setActive(idx);
  };

  return (
    <div ref={rootRef} className="stage-window comp-chat-shell reveal">
      <div className="stage-window-bar">
        <span className="stage-window-title">
          <span className="stage-window-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {demo.windowTitle}
        </span>
        <span className="stage-window-status">{demo.windowStatus}</span>
      </div>

      <div className="comp-tabs" role="tablist" aria-label={demo.tabsLabel}>
        {demo.scenarios.map((item, idx) => (
          <button
            key={item.tab}
            type="button"
            role="tab"
            id={`comp-tab-${idx}`}
            aria-selected={idx === active}
            aria-controls="comp-chat-panel"
            className={['comp-tab', idx === active && 'is-active'].filter(Boolean).join(' ')}
            onClick={() => selectScenario(idx)}
          >
            {item.tab}
          </button>
        ))}
      </div>

      <div
        id="comp-chat-panel"
        role="tabpanel"
        aria-labelledby={`comp-tab-${active}`}
        className="stage-window-body comp-chat-body"
      >
        <div key={sequenceKey} className="comp-chat-log" aria-label={demo.chatLabel}>
          {step >= STEP_USER && (
            <div className="comp-turn comp-turn--user comp-enter">
              <p className="comp-bubble-user">{scenario.user}</p>
            </div>
          )}

          {step >= STEP_LATTE && (
            <div className="comp-turn comp-turn--latte comp-enter">
              <img
                className="comp-latte-avatar"
                src="/assets/images/latte-avatar.jpg"
                alt=""
                width="36"
                height="36"
                loading="lazy"
                decoding="async"
              />
              <div className="comp-latte-col">
                <span className="comp-latte-name">{demo.latteName}</span>
                {step >= STEP_SEARCH && (
                  <ToolCallDisclosure
                    tone="search"
                    icon={<Search size={14} strokeWidth={2} />}
                    title={search.title}
                    summary={search.summary}
                    expandLabel={demo.expand}
                    collapseLabel={demo.collapse}
                  >
                    <SearchPanel call={search} />
                  </ToolCallDisclosure>
                )}
                {step >= STEP_WRITE && (
                  <ToolCallDisclosure
                    tone="write"
                    icon={<PenLine size={14} strokeWidth={2} />}
                    title={write.title}
                    summary={write.summary}
                    expandLabel={demo.expand}
                    collapseLabel={demo.collapse}
                    defaultOpen
                  >
                    <WritePanel call={write} />
                  </ToolCallDisclosure>
                )}
                {isTyping && (
                  <div className="comp-typing" role="status">
                    <span className="comp-typing-dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span>{scenario.typing}</span>
                  </div>
                )}
                {step >= CHAT_FINAL_STEP && (
                  <p className="comp-bubble-latte comp-enter">{scenario.reply}</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default CompanionChatDemo;
