import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * 对话流每一步出现前的等待毫秒：
 * 1 用户气泡 → 2 Latte 输入中 → 3 检索胶囊 → 4 写入胶囊 → 5 Latte 回复
 */
const STEP_DELAYS = [240, 560, 820, 760, 1000] as const;

/** 对话流终态（全部消息可见） */
export const CHAT_FINAL_STEP = STEP_DELAYS.length;

/**
 * 驱动伙伴对话按序出现。
 * - SSR 与首帧直接给终态，保证预渲染 HTML 内容完整；
 * - 客户端挂载后（非减弱动效）回到第 0 步，进入视口才播放，离屏即暂停；
 * - `prefers-reduced-motion` 时始终停在终态。
 */
export function useChatSequence(
  rootRef: RefObject<HTMLElement>,
  sequenceKey: string,
): number {
  const [step, setStep] = useState<number>(CHAT_FINAL_STEP);
  const [inView, setInView] = useState(false);
  const reducedRef = useRef(false);

  useEffect(() => {
    reducedRef.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { threshold: 0.25 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [rootRef]);

  useEffect(() => {
    setStep(reducedRef.current ? CHAT_FINAL_STEP : 0);
  }, [sequenceKey]);

  useEffect(() => {
    if (!inView || step >= CHAT_FINAL_STEP) return undefined;
    const timer = window.setTimeout(() => setStep((prev) => prev + 1), STEP_DELAYS[step]);
    return () => window.clearTimeout(timer);
  }, [inView, step]);

  return step;
}
