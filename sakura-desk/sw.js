/* 逸云阁工作台 Service Worker — 页面 network-first、静态资源 cache-first，离线可用、重复打开秒开 */
const CACHE_NAME = 'yiyunge-v2.18.8';
const BRAND_CACHE = 'yiyunge-brand-icons';
/* VERSION 必须跟 index.html 里所有 ?v= 保持一致：
 * 此前硬编码成 2.13.1，导致 PRECACHE 缓存的是 ?v=2.13.1 这套 key，而页面请求 ?v=2.14.x，
 * 一是 PRECACHE 整套白缓存，二是离线首次打开资源全部 miss（会拿到 index.html 当 JS 用而白屏）。 */
const VERSION = '2.18.8';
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
  e.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.map(key => key !== CACHE_NAME && key !== BRAND_CACHE ? caches.delete(key) : null))
    ).then(() => self.clients.claim())
  );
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

  /* 页面 HTML 走 network-first：否则即使线上已发布新版本，刷新时也会优先拿到缓存里的旧
   * index.html（它引用旧 ?v= 的脚本），用户会一直跑在旧代码上，表现为「修了却没生效」。
   * 用 cache:'no-store' 绕过浏览器 HTTP 缓存（GitHub Pages 的 HTML 有缓存窗口），
   * 保证每次刷新都拿到线上最新页面；断网时回退缓存的 index.html，离线仍可用。 */
  const isPage = req.mode === 'navigate' ||
    (req.headers.get('accept') || '').includes('text/html') ||
    /\/(index\.html)?$/.test(url.pathname);
  if (isPage) {
    /* v2.18.6：页面 HTML 仍是「优先网络拿最新版」，但网络慢时不再干等——
       以前打开 App 会白屏几秒，就是因为这一句在没有超时的情况下等线上 HTML 返回。
       现在让「网络」和「本地缓存」赛跑：缓存命中后最多再等 800ms，超时就先用缓存页面顶上，
       网络结果回来后照样写入缓存（下次打开即最新）；网络出错则立刻回退缓存。 */
    e.respondWith(new Promise(resolve => {
      let settled = false;
      const done = resp => { if (!settled && resp) { settled = true; resolve(resp); } };
      const cacheP = caches.match(cacheKey)
        .then(h => h || caches.match('./index.html'))
        .then(h => h || caches.match('./'))
        .catch(() => null);
      const netP = fetch(req, { cache: 'no-store' }).then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(cacheKey, clone)).catch(() => {});
        }
        return res;
      });
      const timer = setTimeout(() => { cacheP.then(done).catch(() => {}); }, 800);
      netP.then(res => {
        clearTimeout(timer);
        if (res && res.status === 200) { done(res); return; }
        cacheP.then(h => done(h || res)).catch(() => done(res));
      }).catch(() => {
        clearTimeout(timer);
        cacheP.then(h => done(h)).catch(() => done(Response.error()));
      });
    }));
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
      if (hit) {
        fetch(req).then(res => {
          if (res && res.status === 200 && res.type === 'basic') {
            caches.open(CACHE_NAME).then(cache => cache.put(cacheKey, res.clone()));
          }
        }).catch(() => {});
        return hit;
      }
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
