/* ===== 应用主控 ===== */
const App = (() => {
  let route = 'dashboard';

  /* 逸云阁图标：内置默认头像（用户指定图片），仍可在「数据管理」上传自定义图片 */
  const BRAND_REV = '2026-12-27-avatar';
  const Brand = {
    REV: BRAND_REV,
    /* 当前生效图标：本版之后上传的自定义图标优先，否则用内置默认头像。
       旧版上传的图标没有当前 brandRev 标记，不再沿用（本版按要求直接换成新头像）。 */
    currentLogo() {
      const s = DB.data.settings || {};
      const logo = s.brandLogo;
      if (s.brandRev === BRAND_REV && logo && typeof logo === 'string' && logo.startsWith('data:image/')) return logo;
      return DEFAULT_BRAND_AVATAR;
    },
    logoHTML() {
      return `<img src="${U.esc(Brand.currentLogo())}" alt="逸云阁" style="width:100%;height:100%;border-radius:10px;object-fit:cover;display:block">`;
    },
    apply() {
      // 迁移：旧图标没带本版 brandRev → 一次性清掉旧图，换成本版默认头像；之后用户再上传仍可自定义
      const st = DB.data.settings || (DB.data.settings = {});
      if (st.brandRev !== BRAND_REV) {
        st.brandRev = BRAND_REV;
        st.brandLogo = '';
        try { DB.save({ silent: true }); } catch (_) {}
      }
      const m = U.$('.brand-mark'); if (m) m.innerHTML = Brand.logoHTML();
      // 图标缓存/标签页图标的同步放到浏览器空闲时再做，不和首屏渲染抢主线程；同步过一次后下次会直接跳过
      const run = () => { try { Brand.syncIcons(); } catch (_) {} };
      if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 1200 });
      else setTimeout(run, 30);
    },
    resize(src, size) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas'); c.width = c.height = size;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#fff4f8'; ctx.fillRect(0, 0, size, size);
          const s = Math.max(size / img.width, size / img.height);
          const w = img.width * s, h = img.height * s;
          ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
          resolve(c.toDataURL('image/png'));
        };
        img.onerror = reject;
        img.src = src;
      });
    },
    // 把当前图标同步给浏览器标签页 / 书签 / 桌面图标：图标路径保持 manifest 原样，
    // 由 Service Worker 从 Cache Storage 返回（带时间戳 query，让浏览器识别为「新图标」并刷新）
    // 快速签名：用来判断图标是否变化（避免每次打开都重新缩放 3 张图 + 写 3 次缓存，拖慢启动）
    logoKey(str) {
      let h = 2166136261;
      for (let i = 0; i < str.length; i += 7) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
      return str.length.toString(36) + '-' + (h >>> 0).toString(36);
    },
    async syncIcons() {
      const logo = Brand.currentLogo();
      const sig = BRAND_REV + ':' + Brand.logoKey(logo);
      const fav = document.querySelector('link[rel="icon"]');
      const swOn = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
      let cached = false;
      try {
        if ('caches' in window && window.isSecureContext) {
          const cache = await caches.open('yiyunge-brand-icons');
          let same = false;
          try { same = localStorage.getItem('yiyunge_brand_sig') === sig; } catch (_) {}
          if (same) {
            // 签名没变：只要缓存里三张都在，就直接跳过缩放/写入（占启动大头的开销省掉）
            try { cached = (await cache.keys()).length >= 3; } catch (_) { cached = false; }
          }
          if (!cached) {
            for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
              const dataUrl = await Brand.resize(logo, size);
              const blob = await (await fetch(dataUrl)).blob();
              await cache.put(new URL(name, location.href).href, new Response(blob, { headers: { 'Content-Type': 'image/png' } }));
            }
            cached = true;
            try { localStorage.setItem('yiyunge_brand_sig', sig); } catch (_) {}
          }
        }
      } catch (_) {}
      const token = sig.replace(/[^a-z0-9-]/gi, '');
      // 地址只在图标变化时改变（用签名而非每次 Date.now()），浏览器能命中缓存、不再每次重拉 favicon
      if (fav) fav.href = (swOn && cached) ? ('icon-192.png?b=' + token) : logo;
      let at = document.querySelector('link[rel="apple-touch-icon"]');
      if (!at) { at = document.createElement('link'); at.rel = 'apple-touch-icon'; document.head.appendChild(at); }
      at.href = cached ? ('apple-touch-icon.png?b=' + token) : logo;
    }
  };
  window.Brand = Brand;

  const isPublic = () => false;   // 已移除家长视角，内部数据始终可见

  function go(r) {
    if (!Views[r]) r = 'dashboard';
    route = r;
    DB.data.settings.route = r; DB.save({ silent: true });   // 仅记录路由，不触发云同步上传（否则每次切页都被误标「有改动」而覆盖云端）
    U.$$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.route === r));
    U.$$('.bn-item').forEach(n => n.classList.toggle('active', n.dataset.route === r));
    U.$('#pageTitle').textContent = Views[r].title;
    // v2.18.8：日历 / 提醒事项 / 我的 三个页面取消右下角悬浮加号
    document.body.classList.toggle('no-fab', r === 'calendar' || r === 'todo' || r === 'more');
    const v = U.$('#view'); v.innerHTML = ''; v.scrollTop = 0;
    U.unbindNode(v);   // 清掉上一个视图遗留的委托监听器，避免点击串台
    // 进入任何页面前统一清理「已删除 / 已跳过某天」的模板实例：
    // 否则这些残留实例只在待办页被清理，日历 / 主页照常显示，表现为「删了又冒出来、切页又消失」。
    // 注：Todo 是顶层 const（不挂 window），必须用 typeof 判断裸标识符。
    if (typeof Todo !== 'undefined' && Todo.cleanupInstances) {
      try { Todo.cleanupInstances(); } catch (_) {}
    }
    // 任何页面进入前全量展开模板实例（含指定日期 / 重复规则），保证日历 / 主页 / 待办
    // 看到同一批实例：否则日历只读 todos 不生成，指定日期模板建好后点日历没点。
    // 幂等去重 + 只在新增时保存，切页开销可忽略。
    if (typeof Todo !== 'undefined' && Todo.ensureAllTemplateInstances) {
      try { Todo.ensureAllTemplateInstances(); } catch (_) {}
    }
    Views[r].render(v);
    // 首屏渲染完成 → 撤掉 index.html 里内联的启动占位（避免打开时长时间一片空白）
    const sp = document.getElementById('bootSplash');
    if (sp && sp.parentNode) sp.parentNode.removeChild(sp);
    // 移动端切换路由后回到顶部
    if (U.isMobile()) window.scrollTo(0, 0);
  }

  function refreshBadge() {
    const n = Todo.pendingCount();
    const b = U.$('#navTodoBadge'), bb = U.$('#bnTodoBadge');
    if (b) b.textContent = n ? n : '';
    if (bb) bb.textContent = n ? n : '';
  }

  function quickAddMenu() {
    U.modal({
      title: '新建', hideFoot: true,
      body: `<div class="row" style="gap:10px">
        ${[['student', '学员档案'], ['lesson', '排课']]
          .map(([k, n]) => `<button class="btn btn-ghost" data-q="${k}"
            style="min-height:66px;font-size:15px;font-weight:600">${n}</button>`).join('')}
      </div>`
    }).body.addEventListener('click', e => {
      const b = e.target.closest('[data-q]'); if (!b) return;
      e.target.closest('.mask').remove();
      if (b.dataset.q === 'student') Students.edit(null);
      else if (b.dataset.q === 'lesson') Schedule.book(null, {}, () => go(route));
    });
  }

  /* ---------- 樱花飘落 ---------- */
  const PETAL = c => `<svg width="100%" height="100%" viewBox="0 0 20 20">
    <path d="M10 1c3 2.5 5 5.5 5 8.5S12.8 15 10 19C7.2 15 5 12.5 5 9.5S7 3.5 10 1z"
      fill="${c}" opacity=".85"/></svg>`;

  function sakura(n = 16) {
    const layer = U.$('#sakuraLayer');
    const colors = ['#ffc2d6', '#ffd6e4', '#ffb0c9', '#ffe3ec', '#ffa8c4'];
    for (let i = 0; i < n; i++) {
      const size = 8 + Math.random() * 12;
      const dur = 12 + Math.random() * 16;
      const p = U.el(`<div class="petal" style="
        left:${Math.random() * 100}%;width:${size}px;height:${size}px;
        --drift:${(Math.random() * 200 - 60).toFixed(0)}px;
        --spin:${(Math.random() * 720 - 360).toFixed(0)}deg;
        opacity:${(0.35 + Math.random() * 0.45).toFixed(2)};
        animation:fall ${dur}s linear ${(-Math.random() * dur).toFixed(1)}s infinite, sway ${(3 + Math.random() * 4).toFixed(1)}s ease-in-out infinite;
      ">${PETAL(colors[i % colors.length])}</div>`);
      layer.appendChild(p);
    }
  }

  /* ---------- 夜览模式 ---------- */
  function applyNight() {
    const on = !!(DB.data && DB.data.settings && DB.data.settings.night);
    document.body.classList.toggle('night', on);
  }

  /* ---------- 启动 ---------- */
  function boot() {
    Brand.apply();
    Todo.checkAuto();
    refreshBadge();
    const r = DB.data.settings.route || 'dashboard';
    go(Views[r] ? r : 'dashboard');
    if (window.Sync) window.Sync.startAutoPull();   // 已连接云同步则开启后台自动下载
  }

  function init() {
    applyNight();
    // 跨窗口实时同步：其他同源标签页改了数据，本页自动重渲染当前视图
    DB.setRemoteHandler(() => {
      const r = App.route;
      const v = U.$('#view');
      if (v && Views[r]) { v.innerHTML = ''; Views[r].render(v); }
      App.refreshBadge();
    });
    U.$('#todayChip').textContent = `${U.today()} ${U.wdName(U.today())}`;
    U.$$('.nav-item').forEach(n => n.onclick = () => go(n.dataset.route));
    U.$$('.bn-item').forEach(n => n.onclick = () => go(n.dataset.route));
    U.$('#quickAdd').onclick = quickAddMenu;
    const sb = U.$('#searchBtn'); if (sb) sb.onclick = () => Search.open();
    const fab = U.$('#fab'); if (fab) fab.onclick = () => (App.route === 'todo' ? Todo.addNew() : (App.route === 'calendar' ? Calendar.showAddChoice(U.today()) : quickAddMenu()));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { const m = U.$$('.mask').pop(); if (m) m.remove(); }
      if (e.key === 'n' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); quickAddMenu(); }
    });
    bootAndDemo();
    // 樱花只是装饰：等首屏渲染完、浏览器空闲时再铺，别和首屏渲染抢主线程（打开更快）；
    // 手机端花瓣数量也减半，少一堆一直在跑的动画。
    const petals = () => sakura(U.isMobile() ? 9 : 16);
    if (window.requestIdleCallback) requestIdleCallback(petals, { timeout: 900 });
    else setTimeout(petals, 80);
  }

  function backupGuard() {
    const last = DB.data.settings.lastBackupAt || 0;
    const days = (Date.now() - last) / U.MS_PER_DAY;
    // 每周自动静默备份一次（浏览器可能拦截自动下载，失败不打扰）
    if (days >= 7) {
      try {
        DB.exportJSON();
        // 若上面成功更新了 lastBackupAt，则无需提醒
        return;
      } catch (e) { /* 自动下载被拦截，继续走提醒 */ }
    }
    // 超过 7 天未备份：强提醒；超过 14 天：弹窗阻断式提醒
    if (days >= 14) {
      setTimeout(() => U.modal({
        title: '⚠️ 很久没有备份了',
        okText: '立即备份',
        cancelText: '稍后再说',
        body: `<p style="font-size:13.5px;line-height:1.8">你已经有 <b>${Math.floor(days)} 天</b> 没有导出备份了。数据只存在本机浏览器里，一旦清缓存或换设备就会丢失。</p>
          <p class="muted" style="font-size:12.5px;margin-top:8px">点「立即备份」会把全部数据下载成一个 JSON 文件，请妥善保存。</p>`,
        onOk: () => {
          const name = DB.exportJSON();
          U.toast(name ? `已备份「${name}」` : '备份失败', name ? 'ok' : 'warn');
        }
      }), 800);
    } else if (days >= 7) {
      setTimeout(() => U.toast(`你已经 ${Math.floor(days)} 天没有备份了，建议到「数据管理」点「立即备份」`, 'warn', 6000), 1000);
    }
  }

  function bootAndDemo() {
    boot();
    backupGuard();
    if (DB.data.__demo) {
      if (DB.data.__corrupt) {
        // 本地数据损坏：本次是回退的示例数据，明确告知用户真实数据已被暂存可恢复。
        setTimeout(() => U.toast('本地数据损坏，已载入示例（原数据已暂存，可在「设置→数据管理」恢复）', 'warn', 6000), 600);
        delete DB.data.__corrupt;
      } else {
        setTimeout(() => U.toast('已载入演示数据，可在「设置」中清空'), 600);
      }
      delete DB.data.__demo; DB.save();
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    get route() { return route; },
    go, boot, isPublic, refreshBadge, quickAddMenu, applyNight
  };
})();
