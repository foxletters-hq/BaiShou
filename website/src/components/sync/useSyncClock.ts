import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { SYNC_END, SYNC_LOOP } from './sync-timeline';

/** 帧间隔上限，避免切回标签页时时间轴一下子跳过整段动画 */
const MAX_FRAME_MS = 64;

/**
 * 同步演示的播放时钟：进入视口才走 rAF，离屏暂停；
 * prefers-reduced-motion 时固定在终态；播完停留片刻后自动重播。
 * SSR 与首帧均为终态，保证无脚本时也能看到完整结果。
 */
export function useSyncClock(rootRef: RefObject<HTMLElement>): {
  time: number;
  replay: () => void;
} {
  const [time, setTime] = useState(SYNC_END);
  const timeRef = useRef(SYNC_END);
  const [visible, setVisible] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = (): void => setReduced(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    timeRef.current = reduced ? SYNC_END : 0;
    setTime(timeRef.current);
  }, [reduced]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      {
        threshold: 0.25,
      },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [rootRef]);

  useEffect(() => {
    if (!visible || reduced) return undefined;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number): void => {
      const prev = timeRef.current;
      let next = prev + Math.min(now - last, MAX_FRAME_MS);
      last = now;
      if (next >= SYNC_LOOP) next = 0;
      timeRef.current = next;
      // 终态停留期间画面不变，跳过无意义的重渲染
      if (next < SYNC_END || prev < SYNC_END) setTime(Math.min(next, SYNC_END));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [visible, reduced]);

  const replay = useCallback(() => {
    timeRef.current = reduced ? SYNC_END : 0;
    setTime(timeRef.current);
  }, [reduced]);

  return { time, replay };
}
