import { useState, type FC } from 'react';
import { RefreshCw } from 'lucide-react';
import type { MascotMessages } from '../../i18n/types';

/** Latte 日常台词小剧场：点圆点或「换一句」切换台词 */
export const MascotVoice: FC<{ mascot: MascotMessages }> = ({ mascot }) => {
  const [lineIdx, setLineIdx] = useState(0);
  const lines = mascot.lines;

  return (
    <div className="mascot-voice">
      <div className="mascot-voice-top">
        <span className="mascot-voice-label">
          <img
            src="/assets/images/latte-avatar.jpg"
            alt=""
            width="22"
            height="22"
            loading="lazy"
            decoding="async"
          />
          <span>{mascot.voiceTitle}</span>
        </span>
        <div className="mascot-voice-controls">
          <div className="mascot-voice-dots" role="tablist">
            {lines.map((line, idx) => (
              <button
                key={line}
                type="button"
                role="tab"
                aria-selected={idx === lineIdx}
                aria-label={`${mascot.voiceTitle} ${idx + 1}`}
                className={idx === lineIdx ? 'mascot-voice-dot is-active' : 'mascot-voice-dot'}
                onClick={() => setLineIdx(idx)}
              />
            ))}
          </div>
          <button
            type="button"
            className="mascot-voice-next"
            onClick={() => setLineIdx((prev) => (prev + 1) % lines.length)}
          >
            <RefreshCw size={12} aria-hidden="true" />
            <span>{mascot.voiceNext}</span>
          </button>
        </div>
      </div>
      <p key={lineIdx} className="mascot-voice-text">
        {lines[lineIdx]}
      </p>
    </div>
  );
};

export default MascotVoice;
