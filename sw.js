/* 逸云阁工作台 Service Worker — 页面缓存优先+后台更新、静态资源 cache-first，离线可用、重复打开秒开 */
const CACHE_NAME = 'yiyunge-v2.18.11';
const BRAND_CACHE = 'yiyunge-brand-icons';
/* VERSION 必须跟 index.html 里所有 ?v= 保持一致：
 * 此前硬编码成 2.13.1，导致 PRECACHE 缓存的是 ?v=2.13.1 这套 key，而页面请求 ?v=2.14.x，
 * 一是 PRECACHE 整套白缓存，二是离线首次打开资源全部 miss（会拿到 index.html 当 JS 用而白屏）。 */
const VERSION = '2.18.11';
/* 预缓存应用骨架。注意：html2canvas.min.js / xlsx.full.min.js 不再预缓存——
 * 这两个大库改为「按需懒加载」（方法一），仅首次用到时由 fetch 处理缓存，避免冷启动白下载约 1MB。 */
const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './apple-touch-icon.png',
  './css/style.css?v=' + VERSION,
  './js/utils.js?v=' + VERSION,
  './js/store.js?v=' + VERSION,
  './js/sync.js?v=' + VERSION,
  './js/todo.js?v=' + VERSION,
  './js/students.js?v=' + VERSION,
  './js/teachers.js?v=' + VERSION,
  './js/schedule.js?v=' + VERSION,
  './js/finance.js?v=' + VERSION,
  './js/commission-import.js?v=' + VERSION,
  './js/phrases.js?v=' + VERSION,
  './js/calendar.js?v=' + VERSION,
  './js/dashboard.js?v=' + VERSION,
  './js/settings.js?v=' + VERSION,
  './js/extra.js?v=' + VERSION,
  './js/stats.js?v=' + VERSION,
  './js/pwa.js?v=' + VERSION,
  './js/app.js?v=' + VERSION
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(PRECACHE);
    // 预缓存里的 index 可能命中浏览器 HTTP 缓存里的旧页面，这里强制 no-store 再取一次覆盖
    try {
      const r = await fetch('./index.html', { cache: 'no-store' });
      if (r && r.status === 200) {
        await cache.put(new URL('./index.html', self.location).href, r.clone());
        await cache.put(new URL('./', self.location).href, r);
      }
    } catch (_) {}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    const hadOld = keys.some(k => k !== CACHE_NAME && k !== BRAND_CACHE);
    await Promise.all(keys.map(key => (key !== CACHE_NAME && key !== BRAND_CACHE) ? caches.delete(key) : null));
    await self.clients.claim();
    // 版本升级时（不是首次安装）：自动让已打开的旧页面刷新一次，立刻用上新版本（配合页面秒开缓存）
    if (hadOld) {
      try {
        const cls = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        cls.forEach(c => { try { c.navigate(c.url); } catch (_) {} });
      } catch (_) {}
    }
  })());
});

/* cache-first（应用骨架）：命中缓存立即返回（重复打开秒开），同时后台静默刷新缓存；
 * 未命中则走网络并写入缓存；网络与缓存皆无（罕见离线 + 未预缓存资源）时回退到 index.html。
 * 缓存键使用完整 URL（含 ?v= 版本号），使每个版本互不干扰——部署新版本后旧缓存不会被错配，
 * 最坏情况只是用户多跑一次旧版本直到 index.html 后台刷新完成。
 * 跨域请求（如 GitHub Gist 云同步）不拦截，原样走网络。 */
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const cacheKey = req.url;

  const isPage = req.mode === 'navigate' ||
    (req.headers.get('accept') || '').includes('text/html') ||
    /\/(index\.html)?$/.test(url.pathname);
  if (isPage) {
    /* v2.18.10：页面 HTML 改为「缓存优先 + 后台更新」（stale-while-revalidate）。
       以前是网络优先、缓存最多等 800ms——在 GitHub Pages 慢的时候每次打开都要白等这 0.8 秒。
       现在缓存命中立即返回（秒开），同时后台 no-store 拉最新 HTML 写入缓存；下次打开即最新。
       新版本部署时：新 SW 安装阶段会用 no-store 刷新预缓存的 index，activate 时若发现旧版本缓存
       会让已打开的页面自动刷新一次，所以不用手动刷新也能立刻看到新版。 */
    const netP = fetch(req, { cache: 'no-store' }).then(res => {
      if (res && res.status === 200 && res.type === 'basic') {
        const cloneA = res.clone(), cloneB = res.clone(), cloneC = res.clone();
        caches.open(CACHE_NAME).then(cache => {
          cache.put(cacheKey, cloneA).catch(() => {});
          try {
            cache.put(new URL('./index.html', self.location).href, cloneB).catch(() => {});
            cache.put(new URL('./', self.location).href, cloneC).catch(() => {});
          } catch (_) {}
        }).catch(() => {});
      }
      return res;
    });
    e.waitUntil(netP.then(() => {}).catch(() => {}));
    e.respondWith((async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        const hit = (await cache.match(cacheKey)) || (await cache.match('./index.html')) || (await cache.match('./'));
        if (hit) return hit;                 // 秒开：直接用缓存页面，网络在后台更新
      } catch (_) {}
      try { return await netP; } catch (_) { return Response.error(); }
    })());
    return;
  }

  // 应用图标路径：若用户上传过自定义桌面图标（存在 yiyunge-brand-icons），优先返回它；
  // 否则照常走预缓存 / 网络，回退为默认花瓣图标文件。
  const isBrandPath = /\/(icon-192\.png|icon-512\.png|apple-touch-icon\.png)$/.test(url.pathname);
  const brandHit = isBrandPath
    ? caches.open(BRAND_CACHE).then(c => c.match(url.origin + url.pathname))
    : Promise.resolve(null);

  e.respondWith(brandHit.then(bh => {
    if (bh) return bh;
    return caches.match(cacheKey).then(hit => {
      if (hit) return hit;   // 带 ?v= 的静态资源按版本不可变：命中即返回，不再每次打开都后台重拉 17 个文件
      return fetch(req).then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(cacheKey, clone));
        }
        return res;
      }).catch(() => caches.match('./index.html').then(h => h || caches.match('./')));
    });
  }));
});
