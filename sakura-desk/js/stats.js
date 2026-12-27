/* 完成统计（独立页）：按关键词搜待办，用日历式格子展示完成次数，周 / 月 / 年切换。
 * 口径（用户拍板 2026-12-13）：
 *   - 匹配：标题含关键词（手动输入 / 模板生成都算，不区分来源）
 *   - 完成：打勾即完成；取消打勾即减掉。重复任务看 completedDates 是否含那天，
 *           一次性任务看 status==='done'。
 *   - 算哪天：一律按「事情归属日」——重复任务按被勾掉的那天，
 *           一次性任务按它原本的 date（哪怕今天才补勾，也算原本那天）。
 *   - 周=本周一~周日；月=自然月；年=自然年。
 * 布局参考日历页：顶部工具栏（周/月/年胶囊 + 标题 + 左右翻页），下面日历式格子。 */
const Stats = (() => {
  const MODE = { week: '周', month: '月', year: '年' };
  let mode = 'week';
  let anchor = null;        // 当前查看周期的锚点日期
  let keyword = '';
  let searchOpen = false;   // 搜索框默认收起，点右上角放大镜才展开（不再留一个空输入框占位）

  /* 一条待办所有「完成日」的日期数组。重复任务=completedDates；一次性=完成态取它原本的 date。 */
  function doneDates(t) {
    if (!t) return [];
    const r = U.recurRuleOf(t.repeat, t.date);
    if (r.type !== 'never') {
      return Array.isArray(t.completedDates) ? t.completedDates.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
    }
    return t.status === 'done' ? [t.date] : [];
  }
  function matchTodos(kw) {
    const k = String(kw == null ? '' : kw).trim().toLowerCase();
    const all = (DB.data.todos || []).filter(t => t && typeof t.title === 'string');
    // 没输关键词时统计全部待办，避免一进页面满屏 0、误以为没做完
    if (!k) return all;
    return all.filter(t => t.title.toLowerCase().indexOf(k) >= 0);
  }
  /* 关键词在给定日期集合里的完成次数 */
  function countOn(todos, dates) {
    const set = new Set(dates);
    let n = 0;
    todos.forEach(t => doneDates(t).forEach(d => { if (set.has(d)) n++; }));
    return n;
  }
  /* 格子里的完成事项：按标题合并，同一条完成多次显示 ×N */
  function itemsOf(todos, dates) {
    const set = new Set(dates), map = new Map();
    todos.forEach(t => doneDates(t).forEach(d => {
      if (!set.has(d)) return;
      const title = t.title;
      const hit = map.get(title) || { title, n: 0 };
      hit.n++; map.set(title, hit);
    }));
    return Array.from(map.values()).sort((a, b) => b.n - a.n || a.title.localeCompare(b.title));
  }

  /* 周期范围（countAll 兼容 + 汇总用） */
  function spanOf(m, at) {
    if (m === 'week') {
      const days = U.weekDays(at);
      return { label: days[0].slice(5).replace('-', '/') + ' - ' + days[6].slice(5).replace('-', '/'),
        all: days, buckets: days.map(d => ({ label: U.wdName(d), from: d, to: d, dates: [d] })) };
    }
    if (m === 'month') {
      const first = U.monthFirst(at), last = U.monthLast(first);
      const all = []; for (let d = first; d <= last; d = U.addDays(d, 1)) all.push(d);
      return { label: at.slice(0, 7).replace('-', '年') + '月', all,
        buckets: all.map(d => ({ label: String(+d.slice(8)), from: d, to: d, dates: [d] })) };
    }
    const year = at.slice(0, 4);
    const all = []; for (let d = year + '-01-01'; d <= year + '-12-31'; d = U.addDays(d, 1)) all.push(d);
    const buckets = [];
    for (let mm = 1; mm <= 12; mm++) {
      const mk = year + '-' + U.pad(mm), from = mk + '-01', to = U.monthLast(from);
      const dates = []; for (let d = from; d <= to; d = U.addDays(d, 1)) dates.push(d);
      buckets.push({ label: mm + '月', from, to, dates });
    }
    return { label: year + '年', all, buckets };
  }
  /* 兼容旧调用：测试用 */
  function countAll(kw, m, at) {
    m = MODE[m] ? m : 'week'; at = at || U.today();
    const todos = matchTodos(kw);
    const span = spanOf(m, at);
    const total = countOn(todos, span.all);
    const buckets = span.buckets.map(b => ({ label: b.label, from: b.from, to: b.to,
      count: countOn(todos, b.dates) }));
    return { mode: m, periodLabel: span.label, total, matched: todos.length, buckets, items: todos };
  }

  /* 日历式格子：每周=7个日格，每月=当月日历(6行×7)，每年=12个月格；格子里列出完成事项 */
  function cellsOf(m, at, todos) {
    const cells = [];
    function pack(key, label, dates, extra) {
      return Object.assign({ key, label, sub: '', dates,
        count: countOn(todos, dates), items: itemsOf(todos, dates) }, extra || {});
    }
    if (m === 'week') {
      U.weekDays(at).forEach(d => cells.push(pack(d, String(+d.slice(8)), [d], { isToday: d === U.today() })));
    } else if (m === 'month') {
      const first = U.monthFirst(at);
      const startDow = (U.dow(first) + 6) % 7;   // 周一=0
      const gridStart = U.addDays(first, -startDow);
      for (let i = 0; i < 42; i++) {
        const d = U.addDays(gridStart, i);
        cells.push(pack(d, String(+d.slice(8)), [d], {
          out: d.slice(0, 7) !== at.slice(0, 7), isToday: d === U.today()
        }));
      }
    } else {
      const year = at.slice(0, 4);
      for (let mm = 1; mm <= 12; mm++) {
        const mk = year + '-' + U.pad(mm), from = mk + '-01', to = U.monthLast(from);
        const dates = []; for (let d = from; d <= to; d = U.addDays(d, 1)) dates.push(d);
        cells.push(pack(mk, mm + '月', dates, { isCurrent: mk === U.today().slice(0, 7) }));
      }
    }
    return cells;
  }
  function titleOf(m, at) {
    if (m === 'week') { const d = U.weekDays(at); return d[0].slice(5).replace('-', '/') + ' - ' + d[6].slice(5).replace('-', '/'); }
    if (m === 'month') return at.slice(0, 7).replace('-', '年') + '月';
    return at.slice(0, 4) + '年';
  }
  function shift(dir) {
    if (mode === 'week') anchor = U.addDays(anchor, 7 * dir);
    else if (mode === 'month') anchor = U.addMonths(U.monthFirst(anchor), dir).slice(0, 7) + '-01';
    else anchor = (parseInt(anchor.slice(0, 4), 10) + dir) + '-01-01';
    render();
  }

  /* 格子里显示用的标题：用户常把「17:00」「12.26」这种时间/日期写在最前面，
     格子窄会只显示成 17:00… ，所以显示前先剥掉开头的时间/日期前缀，优先露出后面的文字
     （如「17:00-19:00 数学白班」→「数学白班」）；剥完为空则原样显示。
     完整原标题在点开格子的弹窗里看（openDay 用 it.title 原文）。 */
  const TIME_PREFIX = /^\s*\d{1,2}\s*[:：]\s*\d{2}(?:\s*[-~—–至]\s*\d{1,2}\s*[:：]\s*\d{2})?\s*/;
  const DATE_PREFIX = /^\s*(?:\d{4}\s*[-/.年.]\s*\d{1,2}\s*[-/.月.]\s*\d{1,2}\s*[日号]?|\d{1,2}\s*[./月.]\s*\d{1,2}\s*[日号]?|\d{1,2}\s*[日号])[\s，,、.。:：\-—~·]+/;
  function shownTitle(title) {
    const raw = String(title == null ? '' : title).trim();
    let t = raw;
    for (let i = 0; i < 2; i++) {
      const m = t.match(TIME_PREFIX) || t.match(DATE_PREFIX);
      if (!m) break;
      const rest = t.slice(m[0].length).replace(/^[\s，,、.。:：\-—~·]+/, '').trim();
      if (!rest) break;
      t = rest;
    }
    return t || raw;
  }

  /* 周视图：一天一行卡片（左边周几+日期，中间当天完成的事项，右边次数） */
  function weekRowHTML(d, todos) {
    const items = itemsOf(todos, [d]);
    const count = countOn(todos, [d]);
    const isToday = d === U.today();
    const cls = ['st-week-row', count > 0 ? 'done' : '', isToday ? 'today' : ''].filter(Boolean).join(' ');
    const max = 3;
    const chips = items.slice(0, max).map(it =>
      `<span class="st-chip"><span>${U.esc(shownTitle(it.title))}</span>${it.n > 1 ? `<b>×${it.n}</b>` : ''}</span>`).join('')
      + (items.length > max ? `<span class="st-chip">+${items.length - max}</span>` : '');
    return `<div class="${cls}" data-day="${d}">
      <div class="st-wr-date"><b>${U.wdName(d)}</b><span>${d.slice(5).replace('-', '/')}</span></div>
      <div class="st-wr-items">${chips || '<span class="st-wr-none">没有完成</span>'}</div>
      <div class="st-wr-n"><b>${count}</b>次</div>
    </div>`;
  }

  /* 月视图（v2.18.8）：不再画小格子，只把「有完成事项」的日期一行一行列出来（同周视图行样式） */
  function monthListHTML(todos) {
    const first = U.monthFirst(anchor), last = U.monthLast(first);
    const days = [];
    for (let d = first; d <= last; d = U.addDays(d, 1)) {
      if (countOn(todos, [d]) > 0) days.push(d);
    }
    if (!days.length) return '<div class="st-empty">本月没有完成事项</div>';
    return `<div class="st-week-list">${days.map(d => weekRowHTML(d, todos)).join('')}</div>`;
  }

  /* 年视图（v2.18.8）：同样一行一个月，只列有完成事项的月份；点一行进入该月的月视图列表 */
  function yearListHTML(todos) {
    const year = anchor.slice(0, 4);
    const rows = [];
    for (let mm = 1; mm <= 12; mm++) {
      const mk = year + '-' + U.pad(mm), from = mk + '-01', to = U.monthLast(from);
      const dates = []; for (let d = from; d <= to; d = U.addDays(d, 1)) dates.push(d);
      const count = countOn(todos, dates);
      if (!count) continue;
      const doneDays = dates.filter(d => countOn(todos, [d]) > 0).length;
      const items = itemsOf(todos, dates);
      const max = 2;
      const chips = items.slice(0, max).map(it =>
        `<span class="st-chip"><span>${U.esc(shownTitle(it.title))}</span>${it.n > 1 ? `<b>×${it.n}</b>` : ''}</span>`).join('')
        + (items.length > max ? `<span class="st-chip">+${items.length - max}</span>` : '');
      const cls = ['st-week-row st-year-row', 'done', mk === U.today().slice(0, 7) ? 'today' : ''].filter(Boolean).join(' ');
      rows.push(`<div class="${cls}" data-month="${mk}">
        <div class="st-wr-date"><b>${mm}月</b><span>${doneDays}天</span></div>
        <div class="st-wr-items">${chips}</div>
        <div class="st-wr-n"><b>${count}</b>次</div>
      </div>`);
    }
    if (!rows.length) return '<div class="st-empty">今年没有完成事项</div>';
    return `<div class="st-week-list">${rows.join('')}</div>`;
  }

  /* 月 / 年格子：等高、固定条数（月 2 条、年 3 条），多余的收进点开的弹窗里，不再写「还有 N 条」 */
  function cellHTML(c) {
    const done = c.count > 0;
    const cls = ['st-cell', done ? 'done' : '', (c.isToday || c.isCurrent) ? 'today' : '', c.out ? 'out' : ''].filter(Boolean).join(' ');
    const max = 2;   // 月 / 年均最多 2 条（更长的点格子看全部；年格子再点进月视图）
    const listed = c.items.slice(0, max).map(it =>
      `<div class="st-item" title="${U.esc(it.title)}"><i></i><span>${U.esc(shownTitle(it.title))}${it.n > 1 ? ' ×' + it.n : ''}</span></div>`).join('');
    return `<div class="${cls}" data-day="${c.key}">
      <div class="st-cell-n">${c.sub ? `<span class="st-cell-wd">${U.esc(c.sub)}</span>` : ''}${c.label}${done ? `<span class="st-cell-badge">${c.count}</span>` : ''}</div>
      <div class="st-items">${listed}</div>
    </div>`;
  }

  /* 点格子 / 周行 → 看这一天完成的全部事项（格子只放得下前几条） */
  function openDay(d) {
    const todos = matchTodos(keyword);
    const items = itemsOf(todos, [d]);
    if (!items.length) return;
    const total = countOn(todos, [d]);
    U.modal({
      title: `${U.cnDate(d)} ${U.wdName(d)} · 完成 ${total} 次`, hideFoot: true,
      body: `<div class="st-day-list">${items.map(it =>
        `<div class="st-day-row"><i></i><span>${U.esc(it.title)}</span>${it.n > 1 ? `<b>×${it.n}</b>` : ''}</div>`).join('')}</div>`
    });
  }

  /* 只重画结果区，绝不重建搜索框——否则输入法合成结束时会把刚打的字再插一遍（h 变 hh） */
  function resultsHTML() {
    const todos = matchTodos(keyword);
    const total = countOn(todos, spanOf(mode, anchor).all);
    const head = `<div class="st-summary">本${MODE[mode]}完成 <b>${total}</b> 次</div>`;
    if (mode === 'week') {
      return head + `<div class="st-week-list">${U.weekDays(anchor).map(d => weekRowHTML(d, todos)).join('')}</div>`;
    }
    if (mode === 'month') return head + monthListHTML(todos);
    return head + yearListHTML(todos);
  }
  function paintResults() {
    const box = U.$('#stResults'); if (!box) return;
    box.innerHTML = resultsHTML();
    const clr = U.$('#stClear'); if (clr) clr.style.display = keyword ? '' : 'none';
  }

  function render() {
    const root = U.$('#view');
    if (!root || App.route !== 'stats') return;
    anchor = anchor || U.today();
    const tabs = Object.keys(MODE).map(k =>
      `<button class="${mode === k ? 'on' : ''}" data-st-mode="${k}">${MODE[k]}</button>`).join('');
    const isCur = titleOf(mode, anchor) === titleOf(mode, U.today());
    root.innerHTML = `
    <div class="cal-wrap st-page">
      <div class="st-head">
        <div class="st-tabs-row">
          <div class="st-tabs">${tabs}</div>
          <button class="st-find${(searchOpen || keyword) ? ' on' : ''}" data-act="stFind" aria-label="搜索事项关键词" title="搜索事项关键词"><svg class="ico"><use href="#i-search"/></svg></button>
        </div>
        <div class="st-nav">
          <button class="cal-navbtn" data-act="stPrev" aria-label="上一段">&#8249;</button>
          <div class="st-period">${U.esc(titleOf(mode, anchor))}</div>
          <button class="cal-navbtn" data-act="stNext" aria-label="下一段">&#8250;</button>
          ${isCur ? '' : '<button class="cal-today" data-act="stToday">回到今天</button>'}
        </div>
      </div>
      <div class="st-search" style="${(searchOpen || keyword) ? '' : 'display:none'}">
        <input class="input" id="stKw" placeholder="" aria-label="搜索事项关键词" value="${U.esc(keyword)}">
        <button class="btn btn-ghost btn-sm" id="stClear" data-act="stClear" style="${keyword ? '' : 'display:none'}">清空</button>
      </div>
      <div id="stResults">${resultsHTML()}</div>
    </div>`;
    root.querySelectorAll('[data-st-mode]').forEach(b => b.onclick = () => {
      mode = b.dataset.stMode; anchor = U.today(); render();
    });
    U.rebind(root, 'stats', e => {
      const a = e.target.closest('[data-act]');
      if (!a) {
        // 年视图：点某个月那一行 → 进该月的月视图列表
        const mrow = e.target.closest('[data-month]');
        if (mrow) { mode = 'month'; anchor = mrow.dataset.month + '-01'; render(); return; }
        // 周 / 月视图：点某一天那一行 → 弹窗看这一天完成的全部事项
        const cell = e.target.closest('[data-day]');
        if (cell) openDay(cell.dataset.day);
        return;
      }
      const act = a.dataset.act;
      if (act === 'stPrev') shift(-1);
      else if (act === 'stNext') shift(1);
      else if (act === 'stToday') { anchor = U.today(); render(); }
      else if (act === 'stFind') {
        searchOpen = !searchOpen;
        if (!searchOpen) keyword = '';
        render();
        if (searchOpen) { const el = U.$('#stKw'); if (el) { try { el.focus(); } catch (_) {} } }
      }
      else if (act === 'stClear') {
        keyword = '';
        const el = U.$('#stKw'); if (el) el.value = '';
        paintResults();
      }
    });
    const kwEl = U.$('#stKw', root);
    if (kwEl) {
      let composing = false;
      kwEl.addEventListener('compositionstart', () => { composing = true; });
      kwEl.addEventListener('compositionend', () => {
        composing = false; keyword = kwEl.value.trim(); paintResults();
      });
      kwEl.addEventListener('input', () => {
        if (composing || kwEl.isComposing) return;   // 输入法合成中不动，等合成结束一次性算
        keyword = kwEl.value.trim();
        paintResults();
      });
    }
  }

  /* 手机从提醒事项放大镜进入独立统计页 */
  function open() { anchor = U.today(); App.go('stats'); }

  window.Views = window.Views || {};
  window.Views.stats = {
    title: '完成统计',
    sub: '按关键词看一段时间里完成了多少次',
    render(root) { anchor = anchor || U.today(); render(); }
  };

  return { open, render, countAll, doneDates, matchTodos, cellsOf, shownTitle };
})();
window.Stats = Stats;
