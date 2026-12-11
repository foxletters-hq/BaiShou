import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LOCALES, messages } from '../src/i18n';
import { DOCS_LOCALES, allDocSlugs } from '../src/data/docs-nav';
import {
  DOWNLOAD_URLS,
  MASCOT_GALLERY_ITEMS,
  resolveSafePlatformDownloadUrl,
} from '../src/data/site';
import { getDocEntry, pagerFor } from '../src/lib/docs';
import { getPrerenderRoutes, renderRoute } from '../src/entry-server';

function findFilesByExt(
  dir: string,
  ext: string,
  found: string[] = [],
): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'dist') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      findFilesByExt(full, ext, found);
    } else if (name.endsWith(ext)) {
      found.push(full);
    }
  }
  return found;
}

describe('@baishou/website React & SSG architecture', () => {
  it('removes all legacy .astro files and uses @baishou/website package name', () => {
    const pkg = JSON.parse(
      readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
    ) as { name: string };
    expect(pkg.name).toBe('@baishou/website');

    const astroFiles = findFilesByExt(join(process.cwd(), 'src'), '.astro');
    expect(astroFiles).toHaveLength(0);
  });

  it('provides complete 4-locale i18n dictionaries including 4 dataflow stages, 3-tier graph, gallery, and finale', () => {
    for (const locale of LOCALES) {
      const dict = messages[locale];
      expect(dict.meta.title).toBeTruthy();
      expect(dict.hero.title).toBeTruthy();
      expect(dict.hero.ctaDownload).toBeTruthy();
      expect(dict.hero.ctaDocs).toBeTruthy();
      expect(dict.showcase.workbench.latteReply).toBeTruthy();
      expect(dict.stages.graph.demo.nodes.latte.label).toBeTruthy();
      expect(dict.stages.companion.title).toBeTruthy();
      expect(dict.stages.vector.steps).toHaveLength(3);
      expect(dict.stages.graph.legend.person).toBeTruthy();
      expect(dict.stages.sync.demo.rebuiltLabel).toBeTruthy();
      expect(dict.stages.sync.demo.channels.official.hubBadge).toBeTruthy();
      expect(dict.stages.sync.demo.channels.selfhosted.hubBadge).toBeTruthy();
      expect(dict.principles.items.local.title).toBeTruthy();
      expect(dict.principles.manifestoQuote).toBeTruthy();
      expect(dict.origin.trio.anson.name).toBeTruthy();
      expect(dict.origin.photos.snowballCaption).toBeTruthy();
      expect(dict.mascot.name).toBeTruthy();
      expect(dict.mascot.quote).toBeTruthy();
      expect(dict.mascot.lines).toHaveLength(6);
      expect(dict.finale.ctaDownload).toBeTruthy();
      expect(dict.finale.artCaption).toBeTruthy();
      for (const item of MASCOT_GALLERY_ITEMS) {
        expect(dict.mascot.gallery[item.id].title).toBeTruthy();
        expect(dict.mascot.gallery[item.id].caption).toBeTruthy();
      }
    }
  });

  it('bundles optimized local illustrations and trio avatars under public/assets/images', () => {
    const requiredImages = [
      'anson-avatar.jpg',
      'sakura-avatar.jpg',
      'akatsuki-avatar.jpg',
      'latte-avatar.jpg',
      'origin-trio-snowball.jpg',
      'origin-trio-winter.jpg',
      'latte-companion.png',
      ...MASCOT_GALLERY_ITEMS.map((item) =>
        item.src.replace('/assets/images/', ''),
      ),
    ];

    for (const imgName of requiredImages) {
      const fullPath = join(process.cwd(), 'public', 'assets', 'images', imgName);
      expect(existsSync(fullPath), `Missing image asset: ${imgName}`).toBe(true);
      const sizeBytes = statSync(fullPath).size;
      expect(sizeBytes).toBeGreaterThan(2048);
      expect(sizeBytes, `${imgName} should be web-compressed (< 600KB)`).toBeLessThan(
        600 * 1024,
      );
    }
  });
});

describe('@baishou/website docs & SSG prerendering', () => {
  it('compiles all 104 multi-language markdown docs with custom asides and table wrappers', () => {
    const slugs = allDocSlugs();
    expect(slugs.length).toBe(26);

    for (const locale of DOCS_LOCALES) {
      for (const slug of slugs) {
        const entry = getDocEntry(locale, slug);
        expect(
          entry,
          `Missing doc entry for ${locale}: ${slug}`,
        ).not.toBeNull();
        expect(entry?.title).toBeTruthy();
        expect(entry?.html.length).toBeGreaterThan(20);
      }
    }

    const latteDoc = getDocEntry('zh-CN', 'basics/latte');
    expect(latteDoc?.html).toContain('一页一页妥帖收好了');
    expect(latteDoc?.html).toContain('/assets/images/Latte-Banner-Pier.jpg');
    expect(latteDoc?.html).toContain('/assets/images/Latte-Banner-Main.jpg');
    expect(latteDoc?.html).not.toContain('骄傲归骄傲');
    expect(latteDoc?.html).not.toContain('热拿铁上的奶泡');

    const installDoc = getDocEntry('zh-CN', 'getting-started/install');
    expect(installDoc?.html).toContain('docs-table-wrap');
    expect(installDoc?.html).toContain('docs-aside docs-aside--caution');
    expect(installDoc?.headings.length).toBeGreaterThan(0);

    const pager = pagerFor('zh-CN', 'getting-started/install');
    expect(pager.prev?.href).toBe('/docs/getting-started/what-is-baishou/');
    expect(pager.next?.href).toBe('/docs/getting-started/first-launch/');
  });

  it('prerenders home page with 4 dataflow stages, galaxy graph canvas, and split finale', () => {
    const routes = getPrerenderRoutes();
    expect(routes).toHaveLength(1 + 4 + 26 * 4);

    const home = renderRoute('/');
    expect(home.htmlLang).toBe('zh-CN');
    expect(home.bodyClass).toBe('');
    expect(home.headHtml).toContain(
      '<link rel="canonical" href="https://foxletters.com/">',
    );
    expect(home.appHtml).toContain('以纯白誓约，守护彼此一生');
    expect(home.appHtml).toContain('hero-mobile-banner');
    expect(home.appHtml).toContain('/assets/images/Latte-Banner-Pier.jpg');
    expect(home.appHtml).toContain('/assets/images/Latte-Banner-Main.jpg');
    expect(home.appHtml).toContain('hero-workbench');
    expect(home.appHtml).toContain('comp-chat-shell');
    expect(home.appHtml).toContain('vec-stage-shell');
    expect(home.appHtml).toContain('graph-galaxy-canvas');
    expect(home.appHtml).toContain('sync-live-shell');
    expect(home.appHtml).toContain('mascot-pavilion');
    expect(home.appHtml).toContain('finale-stage');
    expect(home.appHtml).toContain('/assets/images/latte-avatar.jpg');
    expect(home.appHtml).toContain('/assets/images/anson-avatar.jpg');
    expect(home.appHtml).toContain('/assets/images/origin-trio-snowball.jpg');
    expect(home.appHtml).toContain('/assets/images/finale-trio-snowball.jpg');
    expect(home.appHtml).not.toContain('snap-dots');
    expect(home.appHtml).not.toContain('hero-eyebrow');
    expect(home.appHtml).toContain('site-footer--static');
    expect(home.appHtml).not.toContain('挚友老陈');
    expect(home.appHtml).not.toContain('查阅文档');
    expect(home.appHtml).not.toContain('/assets/docs/');
    expect(home.appHtml).not.toContain('/assets/images/docs/');
    expect(home.appHtml).not.toContain('avatars.githubusercontent.com');
    expect(home.appHtml).not.toContain('background-image:url(');

    const jaDoc = renderRoute('/ja/docs/getting-started/install/');
    expect(jaDoc.htmlLang).toBe('ja');
    expect(jaDoc.bodyClass).toBe('plain-bg');
    expect(jaDoc.headHtml).toContain(
      '<link rel="canonical" href="https://foxletters.com/ja/docs/getting-started/install/">',
    );
    expect(jaDoc.headHtml).toContain('hreflang="zh-CN"');
    expect(jaDoc.headHtml).toContain('property="og:locale" content="ja_JP"');
    expect(jaDoc.appHtml).toContain('docs-shell');
  });

  it('disables CSS scroll anchoring on translateY entrance classes and mobile hero to prevent reload offset drift', () => {
    const ambientCss = readFileSync(
      join(process.cwd(), 'src', 'styles', 'modules', 'ambient.css'),
      'utf8',
    );
    const heroMobileCss = readFileSync(
      join(process.cwd(), 'src', 'styles', 'modules', 'hero-mobile.css'),
      'utf8',
    );

    expect(ambientCss).toMatch(/\.reveal\s*\{[^}]*overflow-anchor:\s*none;/s);
    expect(ambientCss).toMatch(/\.animate-in\s*\{[^}]*overflow-anchor:\s*none;/s);
    expect(heroMobileCss).toMatch(/#hero\.section\s*\{[^}]*overflow-anchor:\s*none;/s);
  });

  it('points fallback download URLs to the dynamic signing gateway and normalizes legacy unsigned CDN links', () => {
    expect(DOWNLOAD_URLS.windows).toBe(
      'https://sync.foxletters.com/v1/releases/download/windows',
    );
    expect(DOWNLOAD_URLS.android).toBe(
      'https://sync.foxletters.com/v1/releases/download/android',
    );
    expect(
      resolveSafePlatformDownloadUrl(
        {
          version: '2.0.14',
          tag: 'v2.0.14',
          downloadUrl:
            'https://dl.foxletters.com/releases/download/v2.0.14/BaiShou-Windows-Setup.exe',
        },
        'windows',
      ),
    ).toBe('https://sync.foxletters.com/v1/releases/download/windows?tag=v2.0.14');
    expect(
      resolveSafePlatformDownloadUrl(
        {
          version: '1.5.21',
          tag: 'v1.5.21',
          downloadUrl:
            'https://dl.foxletters.com/releases/download/v1.5.21/BaiShou-Android.apk',
        },
        'android',
      ),
    ).toBe('https://sync.foxletters.com/v1/releases/download/android');
  });
});
