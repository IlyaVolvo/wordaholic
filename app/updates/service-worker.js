/* Wordaholic service worker — cache shell + requested wordsets */
const CACHE_SHELL = 'wordaholic-shell-v80';
const CACHE_DATA = 'wordaholic-data-v4';

const PRECACHE = [
  '/',
  '/index.html',
  '/app.css',
  '/app/main.js',
  '/app/games-contract.js',
  '/app/storage/idb.js',
  '/app/storage/export-records.js',
  '/app/daily/variantVisit.js',
  '/app/i18n-prefs/favorites.js',
  '/app/shell/languages.js',
  '/app/shell/map.js',
  '/app/shell/game-icons.js',
  '/app/shell/country-languages.js',
  '/app/shell/offline-prep.js',
  '/app/shell/update-ui.js',
  '/app/shell/announcements.js',
  '/app/announcements.json',
  '/app/commit-order.json',
  '/app/shell/author.js',
  '/app/shell/site-backup.js',
  '/app/shell/auto-export.js',
  '/app/shell/word-report.js',
  '/app/help/dialog.js',
  '/app/help/help.css',
  '/app/help/site/topic.js',
  '/app/play/portrait-gate.css',
  '/app/play/portrait-gate.js',
  '/app/play/header-chrome.css',
  '/app/play/header-chrome.js',
  '/app/play/game-config.js',
  '/app/play/keyboard-layout.js',
  '/app/words/loader.js',
  '/app/updates/manifest.js',
  '/app/updates/reload-latest.js',
  '/app/stats/report.js',
  '/brand/wordaholic-mark.svg',
  '/brand/wordaholic-logo.png',
  '/brand/word-report.png',
  '/icons/help.svg',
  '/icons/statistics.svg',
  '/icons/settings.svg',
  '/icons/alert.svg',
  '/icons/arrow.svg',
  '/icons/close.svg',
  '/icons/check.svg',
  '/icons/win.svg',
  '/icons/play.svg',
  '/styles/index.css',
  '/styles/foundation/tokens.css',
  '/styles/foundation/base.css',
  '/styles/foundation/layout.css',
  '/styles/components/header.css',
  '/styles/components/keyboard.css',
  '/styles/components/board.css',
  '/styles/components/results.css',
  '/styles/components/controls.css',
  '/styles/components/modals.css',
  '/styles/components/language-selector.css',
  '/styles/components/calendar.css',
  '/styles/components/calendar-modal.css',
  '/styles/components/statistics.css',
  '/styles/components/tutorial.css',
  '/styles/components/auth.css',
  '/styles/components/feedback.css',
  '/site.webmanifest',
  '/deployment-manifest.json',
  '/data/languages.json',
  '/map/world.svg',
  '/games/g1/polywordlot/index.html',
  '/games/g1/polyhydra/index.html',
  '/games/g3/letterix/index.html',
  '/games/g2/transword/index.html',
  '/games/g2/transword/game.js',
  '/games/g2/transword/game.css',
  '/games/g2/transword/styles/base.css',
  '/games/g2/transword/styles/header.css',
  '/games/g2/transword/styles/panels.css',
  '/games/g2/transword/styles/board.css',
  '/games/g2/transword/styles/controls.css',
  '/games/g2/transword/styles/results.css',
  '/games/g2/transword/styles/responsive.css',
  '/games/g2/transword/graph.js',
  '/games/g2/transword/solver.js',
  '/games/g2/transword/dailyPuzzle.js',
  '/games/g2/transword/daily-store.js',
  '/games/g2/shared/wordset.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_SHELL);
      for (const url of PRECACHE) {
        try {
          await cache.add(url);
        } catch {
          /* optional during partial builds */
        }
      }
      self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith('wordaholic-') && k !== CACHE_SHELL && k !== CACHE_DATA)
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'cache-urls' && Array.isArray(data.urls)) {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE_DATA);
        for (const url of data.urls) {
          try {
            await cache.add(url);
          } catch {
            /* ignore */
          }
        }
      })()
    );
  }
  if (data.type === 'activate-update') {
    event.waitUntil(self.skipWaiting());
  }
});

function canonicalPath(pathname) {
  const p = pathname.replace(/\/+$/, '');
  return p || '/';
}

/** Stats HTML — network only; never fall back to the home map. */
function isStatsPagePath(pathname) {
  return canonicalPath(pathname) === '/stats';
}

/** Game index.html / folder navigations. Hashed bundles change; stale HTML 404s the JS. */
function isGameShellPath(pathname) {
  const p = canonicalPath(pathname);
  return /^\/games\/g\d+\/(?!data$|shared$)[^/]+(?:\/index\.html)?$/.test(p);
}

/**
 * Cache-first except the hash manifest. Reload should hit Cache Storage, not the network.
 * Navigations include ?lang= and often omit index.html; HEAD must reuse GET entries.
 */
async function matchFromCache(request) {
  const exact = await caches.match(request);
  if (exact) return exact;

  const url = new URL(request.url);

  if (request.method === 'HEAD') {
    const asGet = await caches.match(new Request(url.href, { method: 'GET' }));
    if (asGet) {
      return new Response(null, {
        status: asGet.status,
        statusText: asGet.statusText,
        headers: asGet.headers,
      });
    }
  }

  const isDocument = request.mode === 'navigate' || request.destination === 'document';
  if (isDocument && !isStatsPagePath(url.pathname)) {
    let path = url.pathname;
    if (path.endsWith('/')) path += 'index.html';
    const indexHit = await caches.match(`${url.origin}${path}`);
    if (indexHit) return indexHit;
    const noSearch = await caches.match(request, { ignoreSearch: true });
    if (noSearch) return noSearch;
  }

  return caches.match(request, { ignoreSearch: true });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' && req.method !== 'HEAD') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (isStatsPagePath(url.pathname)) {
    event.respondWith(
      fetch(req, { cache: 'no-store' }).catch(
        () =>
          new Response(req.method === 'HEAD' ? null : 'Stats are not available when offline', {
            status: 503,
            statusText: 'Offline',
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          })
      )
    );
    return;
  }

  if (
    url.pathname === '/deployment-manifest.json' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/games/g2/transword/admin')
  ) {
    event.respondWith(fetch(req, { cache: 'no-store' }).catch(() => matchFromCache(req)));
    return;
  }

  if (url.pathname.startsWith('/games/') && !url.pathname.startsWith('/games/g2/transword/admin')) {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req, { cache: 'no-store' });
          if (req.method === 'GET' && res.ok) {
            const cache = await caches.open(
              url.pathname.includes('/data/') ? CACHE_DATA : CACHE_SHELL
            );
            if (isGameShellPath(url.pathname)) {
              const indexPath = url.pathname.endsWith('index.html')
                ? url.pathname
                : `${canonicalPath(url.pathname)}/index.html`;
              await cache.put(new Request(`${url.origin}${indexPath}`), res.clone());
            } else {
              await cache.put(req, res.clone());
            }
          }
          return res;
        } catch {
          const cached = await matchFromCache(req);
          if (cached) return cached;
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        }
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cached = await matchFromCache(req);
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (
          req.method === 'GET' &&
          res.ok &&
          (url.pathname.startsWith('/data/') ||
            url.pathname.startsWith('/word-data/') ||
            url.pathname.startsWith('/games/') ||
            url.pathname.startsWith('/app/') ||
            url.pathname.startsWith('/help/'))
        ) {
          const cache = await caches.open(
            url.pathname.startsWith('/data/') || url.pathname.startsWith('/word-data/') ? CACHE_DATA : CACHE_SHELL
          );
          cache.put(req, res.clone());
        }
        return res;
      } catch {
        if (req.mode === 'navigate' && !isStatsPagePath(url.pathname) && !isGameShellPath(url.pathname)) {
          const fallback = await caches.match('/index.html');
          if (fallback) return fallback;
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      }
    })()
  );
});
