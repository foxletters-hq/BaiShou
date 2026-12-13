import type { FC } from 'react';

/**
 * 检索小狐狸徽章：干净清透的圆底描边徽章 + 居中原生 Emoji 🦊。
 * 以 (0,0) 为中心绘制，外层负责定位与游走过渡。
 */
export const FoxBadge: FC = () => (
  <g className="vec-fox-badge">
    <circle className="vec-fox-aura" r="27" />
    <circle className="vec-fox-disc" r="21" />
    <text
      className="vec-fox-emoji"
      x="0"
      y="1.5"
      textAnchor="middle"
      dominantBaseline="central"
    >
      🦊
    </text>
  </g>
);

export default FoxBadge;
