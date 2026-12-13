import { useCallback, useEffect, useRef, useState } from 'react';

/** 手动点选后暂停自动轮播的时长 */
const MANUAL_HOLD_MS = 15000;

/**
 * 语义提问自动轮播：离屏 / 悬停 / 聚焦 / 减少动效时暂停，手动点选后稍候再恢复。
 * 所有浏览器 API 都在 useEffect 中访问，保证 SSR 安全。
 */
export function useVectorAutoplay(count: number, intervalMs: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [inView, setInView] = useState(true);
  const [manual, setManual] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = (event: MediaQueryListEvent): void => setReduced(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), {
      threshold: 0.2,
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!manual) return;
    const timer = window.setTimeout(() => setManual(false), MANUAL_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [manual, index]);

  useEffect(() => {
    if (!inView || hovered || manual || reduced) return;
    const timer = window.setInterval(() => setIndex((prev) => (prev + 1) % count), intervalMs);
    return () => window.clearInterval(timer);
  }, [count, intervalMs, inView, hovered, manual, reduced]);

  const select = useCallback((next: number) => {
    setManual(true);
    setIndex(next);
  }, []);

  const hoverOn = useCallback(() => setHovered(true), []);
  const hoverOff = useCallback(() => setHovered(false), []);

  return { ref, index, select, inView, hoverOn, hoverOff };
}
