/* ===== 工具库 ===== */
const U = (() => {
  const pad = n => String(n).padStart(2, '0');

  // 常量（避免散落魔法数字，便于统一维护）
  const MS_PER_DAY = 86400000;   // 一天的毫秒数
  const EXCEL_EPOCH = 25569;     // Excel 日期序列号的 Unix 纪元偏移（1900 伪闰年，序号>60 需减 1 天）

  /* --- 日期 --- */
  const today = () => fmt(new Date());
  const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => {
    if (s == null || s === '') return new Date(NaN);   // 空值守卫：避免 s.split 崩溃拖垮整页
    const [y, m, d] = String(s).split('-').map(Number);
    if (!y || !m) return new Date(NaN);
    return new Date(y, m - 1, d);
  };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return fmt(d); };
  const addMonths = (s, n) => { const d = parse(s); d.setMonth(d.getMonth() + n); return fmt(d); };
  const dow = s => parse(s).getDay();                    // 0=周日
  const mondayOf = s => addDays(s, -((dow(s) + 6) % 7));  // 本周一
  const weekDays = s => { const m = mondayOf(s); return Array.from({ length: 7 }, (_, i) => addDays(m, i)); };
  const monthFirst = s => s.slice(0, 8) + '01';
  const monthLast = s => { const d = parse(s); return fmt(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
  const yearFirst = s => s.slice(0, 4) + '-01-01';
  const yearLast = s => s.slice(0, 4) + '-12-31';
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const wdName = s => WD[dow(s)];
  const cnDate = s => { const d = parse(s); return `${d.getMonth() + 1}月${d.getDate()}日`; };
  const between = (s, a, b) => s >= a && s <= b;
  const daysDiff = (a, b) => Math.round((parse(b) - parse(a)) / MS_PER_DAY);

  /* --- 时间(分钟) --- */
  const t2m = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const m2t = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  // 安全版：课时 start 缺失/格式非法时回退 8:00(480)，避免首页今日课程整页崩溃
  const validTime = t => typeof t === 'string' && /^\d{1,2}:\d{2}$/.test(t);
  const safeT2m = l => validTime(l && l.start) ? t2m(l.start) : 8 * 60;

  /* --- 通用 --- */
  const uid = p => (p || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const money = n => '¥' + ((isFinite(n) ? Math.round(n * 100) / 100 : 0).toLocaleString('zh-CN'));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  /* 动态加载脚本（懒加载大库：xlsx / html2canvas）。
   * - 按 src 缓存 Promise，保证同一库只下载一次；
   * - 首次加载时弹「正在加载…」提示，加载完自动消失；
   * - 返回 Promise，调用方 await 后即可使用全局变量（XLSX / html2canvas）。
   * 离线单文件（file://）已内联这两个库，调用方会先用 typeof 判断，已存在则跳过本函数。 */
  const _scriptCache = {};
  function loadScript(src, label) {
    if (_scriptCache[src]) return _scriptCache[src];
    const loading = label ? toast('正在加载' + label + '…', 'ok', 999999) : null;
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = () => { if (loading) loading.remove(); resolve(); };
      s.onerror = () => { if (loading) loading.remove(); reject(new Error('脚本加载失败：' + src)); };
      document.head.appendChild(s);
    });
    // 失败时清除缓存，允许下次重试
    _scriptCache[src] = p.catch(err => { delete _scriptCache[src]; throw err; });
    return _scriptCache[src];
  }

  /* 学科配色 */
  const SUBJECT_COLORS = {
    '数学': '#f9709d', '语文': '#7fc8a9', '英语': '#8fb8f0', '物理': '#f2b544',
    '化学': '#b48ce0', '生物': '#65c7c0', '历史': '#e2a06a', '地理': '#79b36b',
    '政治': '#ef8ea4', '科学': '#6fb7d8', '编程': '#7c8cf0', '其它': '#c0a3b2'
  };
  /* 周视图课块用的淡色映射（固定莫兰迪淡色，不随主题切换），让周视图更轻盈通透 */
  const WEEK_MUTED = {
    '数学': '#c98b94', '语文': '#9fb39a', '英语': '#9fabc4', '物理': '#c9b083',
    '化学': '#b3a0c4', '生物': '#94bdb6', '历史': '#c4a585', '地理': '#a3b290',
    '政治': '#c79aa6', '科学': '#9bb6c4', '编程': '#a3a9c4', '其它': '#b6a8ac'
  };
  const subColor = s => SUBJECT_COLORS[s] || SUBJECT_COLORS['其它'];

  /* 重复渲染时避免事件监听器堆叠 */
  function rebind(node, key, fn, type = 'click') {
    const k = '__h_' + key;
    if (node[k]) node.removeEventListener(type, node[k]);
    node[k] = fn;
    node.addEventListener(type, fn);
  }

  /* 移除某节点上由 rebind 注册的全部委托监听器（切换视图时调用，避免多视图监听器串台） */
  function unbindNode(node) {
    if (!node) return;
    Object.keys(node).forEach(k => {
      if (k.indexOf('__h_') === 0 && typeof node[k] === 'function') {
        node.removeEventListener('click', node[k]);
        delete node[k];
      }
    });
  }

  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;

  /* 时间戳 -> 友好显示 */
  const fmtTime = ts => {
    if (!ts) return '暂无记录';
    const d = new Date(ts), now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const p2 = n => String(n).padStart(2, '0');
    const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
    if (sameDay) return `今天 ${hm}`;
    const y = new Date(now - MS_PER_DAY);
    if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${hm}`;
  };

  const isMobile = () => window.matchMedia('(max-width: 820px)').matches;

  /* --- Toast --- */
  function toast(msg, type = 'ok', dur = 2000) {
    const t = el(`<div class="toast ${type}">${esc(msg)}</div>`);
    $('#toastRoot').appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateY(-8px)'; t.style.transition = '.3s'; }, Math.max(800, dur - 400));
    setTimeout(() => t.remove(), Math.max(1200, dur));
  }

  /* --- Modal --- */
  function modal({ title, body, okText = '保存', cancelText = '取消', wide = false, onOk, hideFoot = false }) {
    const mask = el(`<div class="mask">
      <div class="modal ${wide ? 'wide' : ''}">
        <div class="modal-h"><h3>${esc(title)}</h3>
          <button class="btn btn-icon" data-x><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </div>
        <div class="modal-b"></div>
        ${hideFoot ? '' : `<div class="modal-f">
          <button class="btn btn-ghost" data-cancel>${esc(cancelText)}</button>
          <button class="btn btn-primary" data-ok>${esc(okText)}</button></div>`}
      </div></div>`);
    const bodyEl = $('.modal-b', mask);
    if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.appendChild(body);
    const close = () => mask.remove();
    $('[data-x]', mask).onclick = close;
    if (!hideFoot) {
      $('[data-cancel]', mask).onclick = close;
      $('[data-ok]', mask).onclick = () => { if (!onOk || onOk(bodyEl, close) !== false) close(); };
    }
    mask.addEventListener('mousedown', e => { if (e.target === mask) close(); });
    document.getElementById('modalRoot').appendChild(mask);
    setTimeout(() => { const f = bodyEl.querySelector('input,textarea,select'); if (f) f.focus(); }, 60);
    return { mask, body: bodyEl, close };
  }

  // opts.checkbox：可选附加勾选框（默认不勾），回调第一个参数为是否勾选。
  // 不传 opts 时行为与原来完全一致，所有老调用不受影响。
  function confirm(msg, onOk, okText = '确定', opts) {
    const chkText = opts && opts.checkbox;
    const extra = chkText
      ? `<label class="conf-check"><input type="checkbox" id="confChk"><span>${esc(chkText)}</span></label>`
      : '';
    modal({
      title: '请确认',
      body: `<p style="font-size:13.5px;line-height:1.8">${esc(msg)}</p>${extra}`,
      okText,
      onOk: b => {
        const checked = chkText ? !!(b.querySelector('#confChk') && b.querySelector('#confChk').checked) : false;
        return onOk(checked);
      }
    });
  }

  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => toast('已复制到剪贴板'));
    } else {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('已复制到剪贴板'); } catch (e) { toast('复制失败，请手动选择', 'warn'); }
      ta.remove();
    }
  }

  /* --- SVG 图表 --- */
  function pie(data, size = 190) {
    const total = data.reduce((s, d) => s + d.value, 0);
    if (!total) return `<div class="empty" style="padding:26px"><p>暂无数据</p></div>`;
    const R = size / 2, r = R * 0.56;
    let a = -Math.PI / 2, paths = '';
    data.forEach(d => {
      const ang = d.value / total * Math.PI * 2, b = a + ang;
      const big = ang > Math.PI ? 1 : 0;
      const p = (rad, ang2) => [R + rad * Math.cos(ang2), R + rad * Math.sin(ang2)];
      if (ang > 6.28) {
        paths += `<circle cx="${R}" cy="${R}" r="${(R + r) / 2}" fill="none" stroke="${d.color}" stroke-width="${R - r}"/>`;
      } else {
        const [x1, y1] = p(R - 2, a), [x2, y2] = p(R - 2, b), [x3, y3] = p(r, b), [x4, y4] = p(r, a);
        paths += `<path d="M${x1} ${y1} A${R - 2} ${R - 2} 0 ${big} 1 ${x2} ${y2} L${x3} ${y3} A${r} ${r} 0 ${big} 0 ${x4} ${y4} Z" fill="${d.color}" stroke="#fff" stroke-width="1.5"/>`;
      }
      a = b;
    });
    const top = data[0];
    return `<svg viewBox="0 0 ${size} ${size}" style="width:${size}px;height:${size}px;max-width:100%">
      ${paths}
      <text x="${R}" y="${R - 4}" text-anchor="middle" font-size="11" fill="#a8899a">${esc(top.label)}</text>
      <text x="${R}" y="${R + 15}" text-anchor="middle" font-size="17" font-weight="700" fill="#4a2c3c">${Math.round(top.value / total * 100)}%</text>
    </svg>`;
  }

  function bars(data, opt = {}) {
    if (!data.length || !data.some(d => d.value)) return `<div class="empty" style="padding:26px"><p>暂无数据</p></div>`;
    const max = Math.max(...data.map(d => d.value)) || 1;
    return data.map(d => `<div class="bar-row">
      <div class="bl" title="${esc(d.label)}">${esc(d.label)}</div>
      <div class="bt"><i style="width:${(d.value / max * 100).toFixed(1)}%;background:${d.color || 'linear-gradient(90deg,#ffb6ce,#f9709d)'}"></i></div>
      <div class="bv">${opt.money ? money(d.value) : d.value + (opt.unit || '')}</div>
    </div>`).join('');
  }

  function columns(data, opt = {}) {
    if (!data || !data.length || !data.some(d => d.value))
      return `<div class="empty" style="padding:26px"><p>暂无数据</p></div>`;
    const max = Math.max(...data.map(d => d.value)) || 1;
    const H = 138;
    // 移动端（窄屏）下 12 根柱子挤在一起，柱顶金额（如 ¥12,345）与月份标签（如 12月）会溢出压到邻柱。
    // 处理思路：把文字「压短」本身塞得下，而不是截断成残影——
    //   金额 ≥1万 → "1.2万"（去掉 ¥ 与千位逗号）；<1万 → 纯整数；月份 → 只留数字（"12月"→"12"）。
    //   字号收紧、列间距收紧；不再用 overflow:hidden/ellipsis，避免数字被截成 "3…"。
    const mob = isMobile();
    const vFs = mob ? 9 : 10, lFs = mob ? 9 : 10, gap = mob ? 3 : 6, maxW = mob ? 26 : 34;
    const fmtVal = v => {
      if (!v) return '';
      if (mob && Math.abs(v) >= 10000) {
        const w = Math.round(v / 1000) / 10;              // 万，保留 1 位小数
        return (w % 1 === 0 ? w : w.toFixed(1)) + '万';
      }
      if (mob) return String(Math.round(v));
      return opt.money ? money(v) : v;
    };
    const fmtLabel = d => mob ? d.label.replace('月', '') : d.label;
    const valStyle = `font-size:${vFs}px;color:var(--pink-600);font-weight:700;white-space:nowrap`;
    const labStyle = `font-size:${lFs}px;color:#a8899a;white-space:nowrap`;
    return `<div style="display:flex;align-items:flex-end;gap:${gap}px;height:${H + 34}px;padding-top:6px;width:100%">
      ${data.map(d => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0">
        <div style="${valStyle}">${d.value ? fmtVal(d.value) : ''}</div>
        <div title="${esc(d.label)}: ${opt.money ? money(d.value) : d.value}"
          style="width:100%;max-width:${maxW}px;height:${Math.max(2, d.value / max * H)}px;border-radius:6px 6px 3px 3px;
          background:${d.hl ? 'linear-gradient(180deg,var(--pink-400),var(--pink-600))' : 'linear-gradient(180deg,var(--pink-200),var(--pink-300))'};transition:height .5s"></div>
        <div style="${labStyle}">${esc(fmtLabel(d))}</div>
      </div>`).join('')}
    </div>`;
  }

  /* 可编辑副标题：每个页面顶部那行字都可以自己改 */
function editableSub(node, viewKey, fallback) {
    const getCustom = () => ((DB.data.settings.customSub || {})[viewKey] || '').trim();
    const renderText = () => {
      const v = getCustom() || fallback || '';
      node.classList.toggle('placeholder', !v);
      node.textContent = v || '点击编辑副标题…';
    };
    renderText();
    node.title = '点击编辑这行说明';
    let saved = false;
    const save = () => {
      if (saved) return; saved = true;
      const txt = node.textContent.trim();
      DB.data.settings.customSub = DB.data.settings.customSub || {};
      if (txt === (fallback || '')) delete DB.data.settings.customSub[viewKey];
      else DB.data.settings.customSub[viewKey] = txt;
      DB.save();
      renderText();
    };
    node.addEventListener('click', () => {
      if (node.contentEditable === 'true') return;
      saved = false;
      node.contentEditable = 'true';
      node.classList.remove('placeholder');
      node.focus();
      const sel = window.getSelection(), r = document.createRange();
      r.selectNodeContents(node); sel.removeAllRanges(); sel.addRange(r);
    });
    node.addEventListener('blur', save);
    node.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); node.blur(); }
      if (e.key === 'Escape') { node.textContent = getCustom() || fallback || ''; node.blur(); }
    });
  }

  /* 拖动排序：给容器下直接子项启用 HTML5 drag&drop；onChange(newOrder) */
  function draggableSortable(container, itemSelector, onChange) {
    if (!container) return;
    const items = () => Array.from(container.querySelectorAll(itemSelector));
    let dragEl = null, afterEl = null;

    items().forEach(el => {
      el.setAttribute('draggable', 'true');
      el.addEventListener('dragstart', e => {
        dragEl = el;
        el.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', el.dataset.key || ''); } catch (_) {}
      });
      el.addEventListener('dragend', () => {
        el.classList.remove('dragging');
        items().forEach(n => n.classList.remove('drop-before', 'drop-after'));
        dragEl = afterEl = null;
      });
      el.addEventListener('dragover', e => {
        if (!dragEl || dragEl === el) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        items().forEach(n => n.classList.remove('drop-before', 'drop-after'));
        const r = el.getBoundingClientRect();
        const before = (e.clientY - r.top) < r.height / 2;
        el.classList.add(before ? 'drop-before' : 'drop-after');
        afterEl = el;
        afterEl._before = before;
      });
    });
    container.addEventListener('drop', e => {
      if (!dragEl || !afterEl) return;
      e.preventDefault();
      const before = afterEl._before;
      container.insertBefore(dragEl, before ? afterEl : afterEl.nextSibling);
      items().forEach(n => n.classList.remove('drop-before', 'drop-after'));
      const order = items().map(n => n.dataset.key || n.dataset.mod || n.dataset.sec).filter(Boolean);
      onChange && onChange(order);
    });
  }

  /* ============ 通用重复规则引擎 ============
   * 兼容两种存储形态：
   *  - 旧版预设字符串：'never'|'daily'|'weekdays'|'weekly'|'biweekly'|'monthly'|'yearly'
   *  - 新版自定义对象：{ type:'custom', unit:'day|week|month|year', every:N,
   *                      weekdays:[0..6]|null, end:'never|until|count', until:'YYYY-MM-DD', count:N }
   * 规则统一规整为带 start（起始日期）的对象，便于计算「某天是否发生」。
   */
  function monthDay(y, m, day) {
    const last = new Date(y, m, 0).getDate();   // m 为自然月(1-12)，0 日为上月最后一天
    const d = Math.min(day, last);
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  function recurRuleOf(v, start) {
    const base = { start: start || null };
    if (typeof v === 'string') {
      const map = {
        never: { type: 'never' }, daily: { type: 'daily' }, weekdays: { type: 'weekdays' },
        weekly: { type: 'weekly' }, biweekly: { type: 'biweekly' },
        monthly: { type: 'monthly' }, yearly: { type: 'yearly' }
      };
      return Object.assign({}, base, map[v] || { type: 'never' });
    }
    if (v && typeof v === 'object') {
      if (v.type === 'custom') {
        // 单位=dates：指定具体日期（不循环），dates 为 ISO 字符串数组
        if (v.unit === 'dates') {
          return Object.assign({}, base, {
            type: 'custom', unit: 'dates',
            dates: Array.isArray(v.dates) ? v.dates.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : [],
            end: 'never', until: '', count: 1
          });
        }
        return Object.assign({}, base, {
          type: 'custom',
          unit: v.unit || 'week',
          every: Math.max(1, +v.every || 1),
          weekdays: Array.isArray(v.weekdays) ? v.weekdays.map(Number) : null,
          end: v.end || 'never',
          until: v.until || '',
          count: Math.max(1, +v.count || 1)
        });
      }
      return Object.assign({}, base, {
        type: v.type || 'never', unit: v.unit, every: v.every,
        weekdays: Array.isArray(v.weekdays) ? v.weekdays.map(Number) : null,
        end: v.end, until: v.until, count: v.count
      });
    }
    return Object.assign({}, base, { type: 'never' });
  }

  /* 枚举 [from,to] 区间内所有「发生日」(anchor 日期)，含 end 条件裁剪。
   * 起始日恒为 rule.start；所有发生日都 >= start。 */
  function recurOccurrencesBetween(rule, from, to) {
    const S = rule.start;
    const r = rule;
    // 指定日期不依赖 start（用户可只点日历、不填开始日期）
    if (r.type === 'custom' && r.unit === 'dates') {
      if (!Array.isArray(r.dates) || !r.dates.length) return [];
      return r.dates.filter(d => d >= from && d <= to).slice(0, 4000);
    }
    if (!S) return [];
    if (r.type === 'never') return (S >= from && S <= to) ? [S] : [];

    const out = [];
    const LIMIT = 4000;
    let idx = 0;                 // 从 start 起算的发生序号（含被 from 裁掉的）
    const pushIf = d => {
      if (r.end === 'count') {
        if (r.unit === 'week' && r.weekdays && r.weekdays.length) {
          const wk = Math.floor(daysDiff(S, d) / 7);
          if (wk >= r.count) return false;   // 选了「星期多选 + 共N周」时，count 解释为周数而非发生次数
        } else if (idx >= r.count) return false;   // 其他情形（无星期多选/按天）仍按发生次数裁剪
      }
      if (r.end === 'until' && r.until && d > r.until) return false; // 已超过截止日
      if (d >= from && d <= to) out.push(d);
      idx++;
      return true;
    };

    if (r.type === 'daily' || r.type === 'weekdays' || (r.type === 'custom' && r.unit === 'day')) {
      const step = (r.type === 'custom') ? r.every : 1;
      const wdOnly = r.type === 'weekdays';
      let d = S, i = 0;
      while (d <= to && i < LIMIT) {
        if (!wdOnly || [1, 2, 3, 4, 5].includes(dow(d))) { if (!pushIf(d)) break; }
        d = addDays(d, step); i++;
      }
    } else if (r.type === 'weekly' || r.type === 'biweekly') {
      const step = (r.type === 'weekly') ? 7 : 14;
      let d = S, i = 0;
      while (d <= to && i < LIMIT) { if (!pushIf(d)) break; d = addDays(d, step); i++; }
    } else if (r.type === 'custom' && r.unit === 'week') {
      if (r.weekdays && r.weekdays.length) {
        // 每 N 周、且只在该周指定的星期几发生（可多选，如周一/周四/周五）
        let d = S, i = 0;
        while (d <= to && i < LIMIT) {
          const wk = Math.floor(daysDiff(S, d) / 7);
          if (wk >= 0 && wk % r.every === 0 && r.weekdays.includes(dow(d))) { if (!pushIf(d)) break; }
          d = addDays(d, 1); i++;
        }
      } else {
        // 每 N 周、同一星期几（start 的星期）
        let d = S, i = 0;
        while (d <= to && i < LIMIT) { if (!pushIf(d)) break; d = addDays(d, r.every * 7); i++; }
      }
    } else if (r.type === 'monthly') {
      const day = +S.slice(8);
      let y = +S.slice(0, 4), m = +S.slice(5, 7), i = 0;
      while (i < LIMIT) {
        const cur = monthDay(y, m, day);   // 锚定到目标月的 day 日，自动 clamp 到月末；避免 31 日锚点在短月被 addMonths 溢出丢失
        if (cur > to) break;
        if (!pushIf(cur)) break;
        m++; if (m > 12) { m = 1; y++; }
        i++;
      }
    } else if (r.type === 'yearly') {
      let y = +S.slice(0, 4); const mm = +S.slice(5, 7), dd = +S.slice(8); let i = 0;
      while (i < LIMIT) { const cur = monthDay(y, mm, dd); if (cur > to) break; if (!pushIf(cur)) break; y++; i++; }
    } else if (r.type === 'custom' && r.unit === 'month') {
      const day = +S.slice(8);
      let y = +S.slice(0, 4), m = +S.slice(5, 7), i = 0;
      while (i < LIMIT) {
        const cur = monthDay(y, m, day);   // 同上：逐月锚定，避免 addMonths 跨短月溢出丢失
        if (cur > to) break;
        if (!pushIf(cur)) break;
        m += r.every; while (m > 12) { m -= 12; y++; }
        i++;
      }
    } else if (r.type === 'custom' && r.unit === 'year') {
      let y = +S.slice(0, 4); const mm = +S.slice(5, 7), dd = +S.slice(8); let i = 0;
      while (i < LIMIT) { const cur = monthDay(y, mm, dd); if (cur > to) break; if (!pushIf(cur)) break; y += r.every; i++; }
    }
    return out;
  }

  /* 指定日期是否发生（已含 end 裁剪）。 */
  function recurOccursOn(d, rule) {
    if (!d || !rule || !rule.start) return false;
    if (d < rule.start) return false;
    return recurOccurrencesBetween(rule, d, d).length > 0;
  }

  /* 人类可读描述。 */
  function recurDescribe(rule) {
    const r = rule || { type: 'never' };
    const wn = ['日', '一', '二', '三', '四', '五', '六'];
    switch (r.type) {
      case 'daily': return '每天';
      case 'weekdays': return '每个工作日';
      case 'weekly': return '每周（同一星期几）';
      case 'biweekly': return '每两周';
      case 'monthly': return '每月（同日期）';
      case 'yearly': return '每年（同月日）';
      case 'custom': {
        let s = '';
        if (r.unit === 'dates') {
          const ds = Array.isArray(r.dates) ? r.dates.slice().sort() : [];
          return `指定 ${ds.length} 天` + (ds.length ? `（${ds.slice(0, 3).map(d => d.slice(5)).join('、')}${ds.length > 3 ? '…' : ''}）` : '');
        }
        if (r.unit === 'day') s = `每 ${r.every} 天`;
        else if (r.unit === 'week') s = `每 ${r.every} 周` + ((r.weekdays && r.weekdays.length) ? (' ' + r.weekdays.map(w => '周' + wn[w]).join('、')) : '');
        else if (r.unit === 'month') s = `每 ${r.every} 个月`;
        else if (r.unit === 'year') s = `每 ${r.every} 年`;
        if (r.end === 'until' && r.until) s += `，至 ${r.until}`;
        if (r.end === 'count') s += (r.unit === 'week' && r.weekdays && r.weekdays.length) ? `，共 ${r.count} 周` : `，共 ${r.count} 次`;
        return s;
      }
      default: return '不重复';
    }
  }

  /* ============ 重复控件（日程 / 提醒事项共用） ============ */
  // 返回一段 HTML：预设下拉 + 自定义面板。value 可为旧字符串或新对象。
  function buildRepeatControl(value) {
    const presetKey = (typeof value === 'string') ? value
      : (value && value.type === 'custom') ? 'custom'
        : (value && value.type) || 'never';
    const opt = (k, n) => `<option value="${k}" ${presetKey === k ? 'selected' : ''}>${n}</option>`;
    const wdChips = [1, 2, 3, 4, 5, 6, 0].map(w =>
      `<button type="button" class="wd-chip" data-w="${w}">${WD[w].slice(1)}</button>`).join('');
    const isDates = (value && value.type === 'custom' && value.unit === 'dates');
    return `<div class="field"><label>重复</label>
        <select class="input" id="repPreset">
          ${opt('never', '永不')}${opt('daily', '每天')}${opt('weekdays', '工作日')}
          ${opt('weekly', '每周')}${opt('biweekly', '每两周')}${opt('monthly', '每月')}${opt('yearly', '每年')}
          ${opt('custom', '自定义…')}
        </select></div>
      <div id="repCustom" style="display:${presetKey === 'custom' ? 'block' : 'none'};border-left:3px solid var(--pink-200);padding-left:12px;margin:4px 0 10px">
        <div class="row">
          <div class="field"><label>每</label><input type="number" class="input" id="repEvery" min="1" value="1" style="width:78px"></div>
          <div class="field"><label>单位</label><select class="input" id="repUnit">
            <option value="day">天</option><option value="week">周</option>
            <option value="month">个月</option><option value="year">年</option>
            <option value="dates" ${isDates ? 'selected' : ''}>指定日期（日历多选）</option></select></div>
        </div>
        <div class="field" id="repWeekdaysWrap" style="display:none"><label>在星期（可多选）</label>
          <div class="wd-pick">${wdChips}</div></div>
        <div class="field" id="repDatesWrap" style="display:none"><label>在日历上点选具体日期（可翻月多选）</label>
          <div class="rep-cal" id="repCal">
            <div class="rep-cal-head">
              <button type="button" class="rep-cal-nav" data-nav="-1" title="上个月">‹</button>
              <span class="rep-cal-title" id="repCalTitle"></span>
              <button type="button" class="rep-cal-nav" data-nav="1" title="下个月">›</button>
            </div>
            <div class="rep-cal-grid" id="repCalGrid"></div>
          </div>
          <div class="rep-cal-picked" id="repCalPicked"></div>
          <button type="button" class="btn btn-sm btn-ghost" id="repCalClear" style="margin-top:6px">清空已选</button>
        </div>
        <div class="row" id="repEndRow">
          <div class="field"><label>结束</label><select class="input" id="repEnd">
            <option value="never">永不</option><option value="until">直到某天</option><option value="count">重复次数</option></select></div>
          <div class="field" id="repUntilWrap" style="display:none"><label>结束日期</label><input type="date" class="input" id="repUntil"></div>
          <div class="field" id="repCountWrap" style="display:none"><label>次数</label><input type="number" class="input" id="repCount" min="1" value="10" style="width:88px"></div>
        </div>
      </div>`;
  }

  // 把已存值回填到控件并绑定联动。
  function wireRepeatControl(b, value) {
    const preset = $('#repPreset', b);
    const custom = $('#repCustom', b);
    const every = $('#repEvery', b), unit = $('#repUnit', b);
    const wdWrap = $('#repWeekdaysWrap', b), untilWrap = $('#repUntilWrap', b), countWrap = $('#repCountWrap', b);
    const datesWrap = $('#repDatesWrap', b), endRow = $('#repEndRow', b);
    const endSel = $('#repEnd', b), until = $('#repUntil', b), count = $('#repCount', b);
    const calTitle = $('#repCalTitle', b), calGrid = $('#repCalGrid', b), calPicked = $('#repCalPicked', b);

    // 已选日期（ISO 数组），从回填值初始化
    let picked = (value && value.type === 'custom' && value.unit === 'dates' && Array.isArray(value.dates))
      ? value.dates.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice().sort() : [];
    // 日历当前显示的年月：默认今天所在月（用户拍板）
    let calY, calM;
    if (picked.length) { calY = +picked[picked.length - 1].slice(0, 4); calM = +picked[picked.length - 1].slice(5, 7); }
    else { const t = new Date(); calY = t.getFullYear(); calM = t.getMonth() + 1; }

    const KEY = '__repDates';   // 固定属性名：wire/read 两个函数靠它交接已选日期
    const setPicked = arr => { picked = arr.slice().sort(); };

    function renderCal() {
      calTitle.textContent = `${calY} 年 ${calM} 月`;
      const first = new Date(calY, calM - 1, 1);
      const startWd = (first.getDay() + 6) % 7;               // 周一=0 … 周日=6
      const dim = new Date(calY, calM, 0).getDate();          // 当月天数
      let html = ['一', '二', '三', '四', '五', '六', '日'].map(w => `<span class="rep-cal-wd">${w}</span>`).join('');
      for (let i = 0; i < startWd; i++) html += '<span class="rep-cal-cell empty"></span>';
      for (let d = 1; d <= dim; d++) {
        const iso = `${calY}-${pad(calM)}-${pad(d)}`;
        const on = picked.indexOf(iso) >= 0;
        html += `<button type="button" class="rep-cal-cell${on ? ' on' : ''}" data-date="${iso}" title="${iso}">${d}${on ? '<i></i>' : ''}</button>`;
      }
      calGrid.innerHTML = html;
      // 已选清单
      calPicked.innerHTML = picked.length
        ? `已选 ${picked.length} 天：${picked.join('、')}` : '还没选日期';
    }

    const sync = () => {
      const isCustom = preset.value === 'custom';
      const isDates = isCustom && unit.value === 'dates';
      custom.style.display = isCustom ? 'block' : 'none';
      wdWrap.style.display = (isCustom && unit.value === 'week') ? 'block' : 'none';
      datesWrap.style.display = isDates ? 'block' : 'none';
      // 选具体日期时结束条件没意义 → 整行隐藏（用户拍板）
      if (endRow) endRow.style.display = isDates ? 'none' : '';
      if (endSel) {
        untilWrap.style.display = (!isDates && endSel.value === 'until') ? 'block' : 'none';
        countWrap.style.display = (!isDates && endSel.value === 'count') ? 'block' : 'none';
      }
    };
    preset.onchange = sync;
    unit.onchange = sync;
    endSel.onchange = sync;
    // 日历交互：翻月 + 点选
    if (datesWrap) {
      datesWrap.querySelectorAll('.rep-cal-nav').forEach(btn => {
        btn.onclick = () => {
          calM += +btn.dataset.nav;
          if (calM > 12) { calM = 1; calY++; }
          if (calM < 1) { calM = 12; calY--; }
          renderCal();
        };
      });
      calGrid.onclick = e => {
        const cell = e.target.closest('.rep-cal-cell[data-date]');
        if (!cell) return;
        const iso = cell.dataset.date;
        const i = picked.indexOf(iso);
        if (i >= 0) {
          picked.splice(i, 1);
          cell.classList.remove('on');
          const dot = cell.querySelector('i'); if (dot) dot.remove();
        } else {
          picked.push(iso);
          cell.classList.add('on');
          cell.insertAdjacentHTML('beforeend', '<i></i>');
        }
        setPicked(picked);
        // 只更新已选清单，不重绘 grid——否则当前点击的 cell 会被替换，后续点击落空
        calPicked.textContent = picked.length ? `已选 ${picked.length} 天：${picked.join('、')}` : '还没选日期';
      };
      const clearBtn = $('#repCalClear', b);
      if (clearBtn) clearBtn.onclick = () => { setPicked([]); renderCal(); };
    }

    if (value && typeof value === 'object' && value.type === 'custom') {
      every.value = value.every || 1;
      if (value.unit === 'dates') {
        unit.value = 'dates';
        endSel.value = 'never';                 // 选具体日期时强制永不
      } else {
        unit.value = value.unit || 'week';
        endSel.value = value.end || 'never';
        if (value.until) until.value = value.until;
        if (value.count) count.value = value.count;
      }
      if (Array.isArray(value.weekdays)) {
        custom.querySelectorAll('.wd-chip').forEach(c => c.classList.toggle('on', value.weekdays.map(Number).includes(+c.dataset.w)));
      }
    } else {
      every.value = 1; unit.value = 'week'; endSel.value = 'never'; count.value = 10;
    }
    custom.querySelectorAll('.wd-chip').forEach(c => c.onclick = () => c.classList.toggle('on'));
    renderCal();
    sync();
    // 暴露给 readRepeatControl 取日期（挂在控件容器上，避免全局状态）
    b[KEY] = () => picked.slice();
  }

  // 读取控件当前值，返回字符串(预设)或对象(自定义)。
  function readRepeatControl(b) {
    const preset = $('#repPreset', b).value;
    if (preset !== 'custom') return preset;
    const every = Math.max(1, +$('#repEvery', b).value || 1);
    const unit = $('#repUnit', b).value;
    if (unit === 'dates') {
      const get = b['__repDates'];
      return { type: 'custom', unit: 'dates', dates: typeof get === 'function' ? get() : [], end: 'never' };
    }
    const weekdays = (unit === 'week')
      ? Array.from(b.querySelectorAll('#repWeekdaysWrap .wd-chip.on')).map(x => +x.dataset.w)
      : null;
    const end = $('#repEnd', b).value;
    const until = (end === 'until') ? ($('#repUntil', b).value || '') : '';
    const count = (end === 'count') ? Math.max(1, +$('#repCount', b).value || 1) : 1;
    return { type: 'custom', unit, every, weekdays, end, until, count };
  }

  /* ============ 每日模板库专用重复控件 ============
   * 只保留两种：按星期重复（每 N 周 + 星期多选 + 结束条件）/ 指定日期（日历多选）。
   * 与日程、提醒事项本体共用的完整重复控件彼此独立，互不影响。 */
  const TPL_WD = [1, 2, 3, 4, 5, 6, 0];

  function tplRepeatMode(v) {
    // never 落在「指定日期」且一个都不选：读回仍是 never，老模板不会被误改成每周重复
    if (v && v.type === 'custom' && v.unit === 'dates') return 'dates';
    if (!v || v === 'never' || v.type === 'never') return 'dates';
    return 'week';
  }

  function buildTplRepeatControl(value) {
    const mode = tplRepeatMode(value);
    const wdChips = TPL_WD.map(w => `<button type="button" class="wd-chip" data-w="${w}">${WD[w].slice(1)}</button>`).join('');
    return `<div class="field"><label>重复</label>
        <div class="rep-mode" id="tplRepMode">
          <label class="rep-mode-opt"><input type="radio" name="tplRepMode" value="week" ${mode !== 'dates' ? 'checked' : ''}><span>按星期重复</span></label>
          <label class="rep-mode-opt"><input type="radio" name="tplRepMode" value="dates" ${mode === 'dates' ? 'checked' : ''}><span>指定日期</span></label>
        </div></div>
      <div id="tplRepWeek" style="display:none">
        <div class="row">
          <div class="field"><label>每</label><input type="number" class="input" id="tplEvery" min="1" value="1" style="width:78px"></div>
          <div class="field"><label>&nbsp;</label><span class="rep-unit-txt">周</span></div>
        </div>
        <div class="field"><label>在星期（可多选）</label><div class="wd-pick" id="tplWd">${wdChips}</div></div>
        <div class="row">
          <div class="field"><label>结束</label><select class="input" id="tplEnd">
            <option value="never">永不</option><option value="until">直到某天</option><option value="count">共几次</option></select></div>
          <div class="field" id="tplUntilWrap" style="display:none"><label>结束日期</label><input type="date" class="input" id="tplUntil"></div>
          <div class="field" id="tplCountWrap" style="display:none"><label>次数</label><input type="number" class="input" id="tplCount" min="1" value="10" style="width:88px"></div>
        </div>
      </div>
      <div id="tplRepDates" style="display:none">
        <div class="rep-cal">
          <div class="rep-cal-head">
            <button type="button" class="rep-cal-nav" data-nav="-1" title="上个月">‹</button>
            <span class="rep-cal-title" id="tplCalTitle"></span>
            <button type="button" class="rep-cal-nav" data-nav="1" title="下个月">›</button>
          </div>
          <div class="rep-cal-grid" id="tplCalGrid"></div>
        </div>
        <div class="rep-cal-picked" id="tplPicked"></div>
        <button type="button" class="btn btn-sm btn-ghost" id="tplCalClear" style="margin-top:6px">清空已选</button>
      </div>`;
  }

  function wireTplRepeatControl(b, value) {
    const modeWrap = $('#tplRepMode', b);
    if (!modeWrap) return;
    const weekBox = $('#tplRepWeek', b), datesBox = $('#tplRepDates', b);
    const every = $('#tplEvery', b), wdBox = $('#tplWd', b);
    const endSel = $('#tplEnd', b), untilWrap = $('#tplUntilWrap', b), countWrap = $('#tplCountWrap', b);
    const until = $('#tplUntil', b), count = $('#tplCount', b);
    const calTitle = $('#tplCalTitle', b), calGrid = $('#tplCalGrid', b), pickedBox = $('#tplPicked', b);

    let picked = (value && value.type === 'custom' && value.unit === 'dates' && Array.isArray(value.dates))
      ? value.dates.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice().sort() : [];
    let calY, calM;
    if (picked.length) { calY = +picked[picked.length - 1].slice(0, 4); calM = +picked[picked.length - 1].slice(5, 7); }
    else { const t = new Date(); calY = t.getFullYear(); calM = t.getMonth() + 1; }

    // 旧规则降级为「按星期重复」；never 落在「指定日期」且不选日期 → 读回 never，保持原状
    const mode = tplRepeatMode(value);
    const radio = modeWrap.querySelector('input[name="tplRepMode"][value="' + mode + '"]');
    if (radio) radio.checked = true;

    let wds = [];
    if (mode === 'week') {
      if (value && value.type === 'custom') {
        if (Array.isArray(value.weekdays)) wds = value.weekdays.map(Number);
        every.value = Math.max(1, +value.every || 1);
        endSel.value = value.end || 'never';
        if (value.until) until.value = value.until;
        if (value.count) count.value = value.count;
      } else {
        const sv = typeof value === 'string' ? value : (value && value.type) || 'never';
        if (sv === 'weekdays') wds = [1, 2, 3, 4, 5];
        else if (sv === 'daily') wds = [0, 1, 2, 3, 4, 5, 6];
        else { wds = [new Date().getDay()]; every.value = sv === 'biweekly' ? 2 : 1; }
      }
      if (!wds.length) wds = [new Date().getDay()];
    }

    const setPickText = () => { pickedBox.textContent = picked.length ? `已选 ${picked.length} 天：${picked.join('、')}` : '还没选日期'; };
    function renderCal() {
      calTitle.textContent = `${calY} 年 ${calM} 月`;
      const first = new Date(calY, calM - 1, 1);
      const startWd = (first.getDay() + 6) % 7;               // 周一=0 … 周日=6
      const dim = new Date(calY, calM, 0).getDate();
      let html = ['一', '二', '三', '四', '五', '六', '日'].map(w => `<span class="rep-cal-wd">${w}</span>`).join('');
      for (let i = 0; i < startWd; i++) html += '<span class="rep-cal-cell empty"></span>';
      for (let d = 1; d <= dim; d++) {
        const iso = `${calY}-${pad(calM)}-${pad(d)}`;
        const on = picked.indexOf(iso) >= 0;
        html += `<button type="button" class="rep-cal-cell${on ? ' on' : ''}" data-date="${iso}" title="${iso}">${d}${on ? '<i></i>' : ''}</button>`;
      }
      calGrid.innerHTML = html;
      setPickText();
    }

    function sync() {
      const cur = modeWrap.querySelector('input[name="tplRepMode"]:checked');
      const isDates = cur && cur.value === 'dates';
      // 不用 :has()，老浏览器也能正确高亮当前选中项
      modeWrap.querySelectorAll('.rep-mode-opt').forEach(l => {
        const r = l.querySelector('input');
        l.classList.toggle('on', !!(r && r.checked));
      });
      weekBox.style.display = isDates ? 'none' : 'block';
      datesBox.style.display = isDates ? 'block' : 'none';
      if (isDates) { untilWrap.style.display = 'none'; countWrap.style.display = 'none'; }
      else {
        untilWrap.style.display = endSel.value === 'until' ? 'block' : 'none';
        countWrap.style.display = endSel.value === 'count' ? 'block' : 'none';
      }
    }
    modeWrap.querySelectorAll('input[name="tplRepMode"]').forEach(r => { r.onchange = sync; });
    endSel.onchange = sync;
    wdBox.querySelectorAll('.wd-chip').forEach(c => {
      c.classList.toggle('on', wds.indexOf(+c.dataset.w) >= 0);
      c.onclick = () => c.classList.toggle('on');
    });
    datesBox.querySelectorAll('.rep-cal-nav').forEach(btn => {
      btn.onclick = () => {
        calM += +btn.dataset.nav;
        if (calM > 12) { calM = 1; calY++; }
        if (calM < 1) { calM = 12; calY--; }
        renderCal();
      };
    });
    calGrid.onclick = e => {
      const cell = e.target.closest('.rep-cal-cell[data-date]');
      if (!cell) return;
      const iso = cell.dataset.date;
      const i = picked.indexOf(iso);
      if (i >= 0) { picked.splice(i, 1); cell.classList.remove('on'); const dot = cell.querySelector('i'); if (dot) dot.remove(); }
      else { picked.push(iso); cell.classList.add('on'); cell.insertAdjacentHTML('beforeend', '<i></i>'); }
      picked.sort();
      setPickText();   // 只更新清单，不重绘 grid——否则当前点击的 cell 被替换，后续点击落空
    };
    const clearBtn = $('#tplCalClear', b);
    if (clearBtn) clearBtn.onclick = () => { picked = []; renderCal(); };
    renderCal();
    sync();
    b.__tplPicked = () => picked.slice();
  }

  function readTplRepeatControl(b) {
    const m = $('#tplRepMode', b).querySelector('input[name="tplRepMode"]:checked');
    if (m && m.value === 'dates') {
      const get = b.__tplPicked;
      const dates = typeof get === 'function' ? get() : [];
      return dates.length ? { type: 'custom', unit: 'dates', dates: dates, end: 'never' } : 'never';
    }
    const every = Math.max(1, +$('#tplEvery', b).value || 1);
    let weekdays = Array.from(b.querySelectorAll('#tplWd .wd-chip.on')).map(x => +x.dataset.w);
    if (!weekdays.length) weekdays = [new Date().getDay()];
    const end = $('#tplEnd', b).value;
    const until = end === 'until' ? ($('#tplUntil', b).value || '') : '';
    const count = end === 'count' ? Math.max(1, +$('#tplCount', b).value || 1) : 1;
    return { type: 'custom', unit: 'week', every: every, weekdays: weekdays, end: end, until: until, count: count };
  }

  return {
    pad, today, fmt, parse, addDays, addMonths, dow, mondayOf, weekDays, monthFirst, monthLast,
    yearFirst, yearLast, wdName, cnDate, between, daysDiff, t2m, m2t, safeT2m, uid, money, esc, el, $, $$,
    toast, modal, confirm, copy, pie, bars, columns, subColor, SUBJECT_COLORS, WEEK_MUTED, WD, rebind, unbindNode, pct, fmtTime, isMobile, loadScript,
    editableSub, draggableSortable,
    monthDay, recurRuleOf, recurOccurrencesBetween, recurOccursOn, recurDescribe,
    buildRepeatControl, wireRepeatControl, readRepeatControl,
    buildTplRepeatControl, wireTplRepeatControl, readTplRepeatControl,
    MS_PER_DAY, EXCEL_EPOCH
  };
})();
