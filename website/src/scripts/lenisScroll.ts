function getHeaderHeight(): number {
  const header = document.querySelector<HTMLElement>('.site-header');
  return header ? header.offsetHeight : 64;
}

function isDesktopSnapViewport(): boolean {
  return (
    window.innerWidth >= 1024 &&
    window.innerHeight >= 780 &&
    window.innerWidth >= window.innerHeight &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
    !document.querySelector('[data-docs-root]')
  );
}

function revealSection(section: HTMLElement): void {
  section.querySelectorAll<HTMLElement>('.reveal').forEach((el) => {
    el.classList.add('is-visible');
  });
}

function parseAnchorTarget(event: MouseEvent): HTMLElement | null {
  const link = (event.target as HTMLElement)?.closest<HTMLAnchorElement>(
    'a[href^="#"], a[href^="/#"]',
  );
  if (!link) return null;
  const rawHref = link.getAttribute('href');
  if (!rawHref || rawHref === '#' || rawHref === '/#') return null;
  const hashIndex = rawHref.indexOf('#');
  if (hashIndex === -1) return null;
  return document.getElementById(rawHref.slice(hashIndex + 1));
}

function collectSnapStops(): { top: number; section?: HTMLElement }[] {
  const sections = Array.from(
    document.querySelectorAll<HTMLElement>('.page-main > .section'),
  );
  const stops: { top: number; section?: HTMLElement }[] = sections.map(
    (section) => ({
      top: Math.max(0, Math.round(section.offsetTop)),
      section,
    }),
  );
  const maxScroll = Math.max(
    0,
    Math.round(document.documentElement.scrollHeight - window.innerHeight),
  );
  const last = stops[stops.length - 1];
  if (last && maxScroll > last.top + 16) {
    stops.push({ top: maxScroll });
  }
  return stops;
}

function closestStopIndex(
  stops: { top: number }[],
  currentY: number,
): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  stops.forEach((stop, idx) => {
    const dist = Math.abs(stop.top - currentY);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = idx;
    }
  });
  return bestIdx;
}

/**
 * 首页原生滚动协调器：
 * - 锚点平滑跳转；
 * - 桌面端首页滚轮轻拨自动平滑居中贴合上/下一屏（与 CSS scroll-snap 协同，不干扰弹窗与 /docs）。
 */
export function initLenisScroll(): () => void {
  let lockedUntil = 0;

  const onAnchorClick = (event: MouseEvent) => {
    const section = parseAnchorTarget(event);
    if (!section) return;
    event.preventDefault();
    revealSection(section);
    const offset = isDesktopSnapViewport() ? 0 : getHeaderHeight();
    const top =
      section.id === 'hero'
        ? 0
        : section.getBoundingClientRect().top + window.scrollY - offset;
    lockedUntil = performance.now() + 650;
    window.scrollTo({ top: Math.max(0, Math.round(top)), behavior: 'smooth' });
  };

  const onWheel = (event: WheelEvent) => {
    if (!isDesktopSnapViewport()) return;
    if (event.ctrlKey || event.metaKey) return;
    if (
      document.querySelector(
        '.is-open [role="dialog"], .gallery-lightbox',
      )
    ) {
      return;
    }
    if (Math.abs(event.deltaY) < 10) return;

    const stops = collectSnapStops();
    if (stops.length < 2) return;

    const now = performance.now();
    const dir = event.deltaY > 0 ? 1 : -1;
    const cur = closestStopIndex(stops, window.scrollY);
    const next = Math.max(0, Math.min(stops.length - 1, cur + dir));
    if (next === cur) return;

    event.preventDefault();
    if (now < lockedUntil) return;

    lockedUntil = now + 680;
    const target = stops[next];
    if (target.section) revealSection(target.section);
    window.scrollTo({ top: target.top, behavior: 'smooth' });
  };

  document.addEventListener('click', onAnchorClick);
  window.addEventListener('wheel', onWheel, { passive: false });
  return () => {
    document.removeEventListener('click', onAnchorClick);
    window.removeEventListener('wheel', onWheel);
  };
}
