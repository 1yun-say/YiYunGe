/* ===== iOS 风格个人日历：日 / 周 / 月 / 年，同时显示「日程」与「提醒事项」 ===== */
window.Views = window.Views || {};

const Calendar = (() => {
  let view = U.isMobile() ? 'day' : 'month';   // day | week | month | year
  let anchor = U.today();                       // 当前聚焦的日期

  const EVENT_COLORS = {
    '考研课程': '#f2b544', '工作': '#f9709d', '个人': '#8fb8f0', '家庭': '#7fc8a9',
    '健康': '#65c7c0', '社交': '#b48ce0', '其它': '#c0a3b2'
  };
  const REPEAT_OPTIONS = [
    { v: 'never', name: '永不' }, { v: 'daily', name: '每天' }, { v: 'weekdays', name: '工作日' },
    { v: 'weekly', name: '每周' }, { v: 'biweekly', name: '每两周' }, { v: 'monthly', name: '每月' }, { v: 'yearly', name: '每年' }
  ];
  const ALERT_OPTIONS = [
    { v: '0', name: '事件发生时' }, { v: '5', name: '5 分钟前' }, { v: '15', name: '15 分钟前' },
    { v: '30', name: '30 分钟前' }, { v: '60', name: '1 小时前' }, { v: 'none', name: '无' }
  ];

  function eventColor(name) { return EVENT_COLORS[name] || EVENT_COLORS['其它']; }

  /* ---------- 视图切换 ---------- */
  function setView(v, keepAnchor) {
    view = v;
    DB.data.settings.calendarView = v; DB.save();
    if (!keepAnchor) anchor = U.today();
    render();
  }
  function shift(delta) {
    if (view === 'day') anchor = U.addDays(anchor, delta);
    else if (view === 'week') anchor = U.addDays(anchor, delta * 7);
    else if (view === 'month') anchor = U.addMonths(U.monthFirst(anchor), delta);
    else anchor = U.addMonths(anchor, delta * 12);
    render();
  }

  /* ---------- 标题 / 当天 ---------- */
  function titleBig() {
    if (view === 'day') return `${anchor.slice(0, 4)}年${+anchor.slice(5, 7)}月${+anchor.slice(8)}日`;
    if (view === 'month') return `${anchor.slice(0, 4)}年${+anchor.slice(5, 7)}月`;
    if (view === 'year') return `${anchor.slice(0, 4)}年`;
    const d = U.weekDays(anchor);
    const fmt = x => x.slice(5).replace('-', '.');
    const head = d[0].slice(0, 4) === d[6].slice(0, 4) ? fmt(d[0]) : d[0].slice(0, 4) + '.' + fmt(d[0]);
    return `${head} — ${fmt(d[6])}`;
  }

  /* ---------- 按日期聚合提醒事项 ---------- */
  /* ---------- 按日期聚合提醒事项（含重复展开） ---------- */
  function todosOf(dt) {
    const out = [];
    for (const x of DB.data.todos) {
      const rule = U.recurRuleOf(x.repeat, x.date);
      if (!U.recurOccursOn(dt, rule)) continue;
      out.push(x);
    }
    // 排序口径与「提醒事项」页面保持一致（🚩置顶 → 手动 order → 时间 → 创建时间）；
    // 「优先级」一键已随四象限分类取消而移除（v2.13.0，旧字段为 null 时不会再参与排序）
    out.sort((a, b) => (a.status === 'done') - (b.status === 'done')
      || ((b.flag ? 1 : 0) - (a.flag ? 1 : 0))
      || (a.order || 0) - (b.order || 0)
      || (a.time || '99:59').localeCompare(b.time || '99:59')
      || a.createdAt - b.createdAt);
    return out;
  }

  /* ---------- 按日期聚合日程（发生在该天的日程，含重复展开） ---------- */
  function eventsOf(dt) {
    const out = [];
    for (const e of DB.data.events) {
      const rule = U.recurRuleOf(e.repeat, e.startDate);
      if (!U.recurOccursOn(dt, rule)) continue;
      // 复制一份并把日期偏移到该发生日，保证全天区间 / 时间块正确
      const off = U.daysDiff(e.startDate, dt);
      const inst = Object.assign({}, e);
      if (off) {
        inst.startDate = dt;
        inst.endDate = U.addDays(e.endDate, off);
      }
      out.push(inst);
    }
    out.sort((a, b) => (a.startTime || '00:00').localeCompare(b.startTime || '00:00') || a.createdAt - b.createdAt);
    return out;
  }

  function todoHTML(x, day) {
    const p = Todo.pInfo(x.priority);
    const st = Todo.sInfo(x.status);
    // 重复任务在某天被勾掉（completedDates 含该日）→ 视为已完成态，与 todo 视图一致。
    const r = U.recurRuleOf(x.repeat, x.date);
    const doneOnDay = (r && r.type !== 'never')
      ? (Array.isArray(x.completedDates) && x.completedDates.includes(day))
      : (x.status === 'done');
    const chkColor = doneOnDay ? 'var(--leaf, #38a169)' : st.color;
    const chkIcon = doneOnDay
      ? '<svg viewBox="0 0 24 24" class="ico"><path d="M5 12.5 10 17 19 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
      : x.status === 'blocked'
        ? '<svg viewBox="0 0 24 24" class="ico"><path d="M6 12h12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>'
        : '';
    return `<div class="cal-event cal-todo ${doneOnDay ? 'done' : ''} ${x.status === 'blocked' ? 'blocked' : ''}" data-tid="${x.id}">
      <button class="cal-check" data-act="toggleTodo" aria-label="${doneOnDay ? '已完成' : st.name}" style="border-color:${chkColor};${doneOnDay || x.status !== 'pending' ? 'background:' + chkColor : ''}">
        ${chkIcon}
      </button>
      <div class="cal-ev-body" data-act="openTodo">
        <div class="cal-ev-bar" style="background:${p.color}"></div>
        <div class="cal-ev-main">
          ${x.time ? `<span class="cal-ev-time">${U.esc(x.time)}</span>` : ''}
          <span class="cal-ev-title">${U.esc(x.title)}</span>
        </div>
        <div class="cal-ev-meta">${(doneOnDay ? '已完成' : st.name)}${(x.status === 'pending' && !doneOnDay && p.name) ? ' · ' + p.name : ''}${x.tag ? ' · ' + U.esc(x.tag) : ''}${x.autoKey ? ' · 自动生成' : ''}</div>
      </div>
    </div>`;
  }

  function eventHTML(x) {
    const c = eventColor(x.calendar);
    const timeText = x.allDay
      ? '全天'
      : `${x.startTime || '--:--'}${x.endTime ? ' — ' + x.endTime : ''}`;
    return `<div class="cal-event cal-event-block" data-eid="${x.id}" style="--ev-color:${c}">
      <div class="cal-ev-dot" style="background:${c}"></div>
      <div class="cal-ev-body" data-act="openEvent">
        <div class="cal-ev-main">
          <span class="cal-ev-time">${U.esc(timeText)}</span>
          <span class="cal-ev-title">${U.esc(x.title)}</span>
        </div>
        ${x.location ? `<div class="cal-ev-meta">📍 ${U.esc(x.location)}</div>` : ''}
      </div>
    </div>`;
  }

  /* ---------- 新建选择：日程 or 提醒事项 ---------- */
  function showAddChoice(dt) {
    U.modal({
      title: '新建项目',
      hideFoot: true,
      body: `<div class="grid g2" style="gap:12px">
        <button class="btn btn-ghost" data-type="event" style="flex-direction:column;align-items:flex-start;padding:16px;height:auto;text-align:left">
          <b style="font-size:14px">日程</b><span class="muted" style="font-size:12px">有开始/结束时间的安排，如上课、会议</span></button>
        <button class="btn btn-ghost" data-type="todo" style="flex-direction:column;align-items:flex-start;padding:16px;height:auto;text-align:left">
          <b style="font-size:14px">提醒事项</b><span class="muted" style="font-size:12px">需要打勾完成的事项，如回访、备课</span></button>
      </div>`
    }).body.addEventListener('click', e => {
      const b = e.target.closest('[data-type]'); if (!b) return;
      e.target.closest('.mask').remove();
      if (b.dataset.type === 'event') editEvent({ startDate: dt, endDate: dt }, render);
      else {
        const nt = { id: U.uid('td'), title: '', note: '', tag: '', date: dt, status: 'pending', doneAt: null, createdAt: Date.now() };
        DB.data.todos.push(nt); DB.save(); Todo.editTodo(nt, render); App.refreshBadge();
      }
    });
  }

  /* ---------- 日程编辑 ---------- */
  function editEvent(ev, after) {
    const isNew = !ev.id;
    ev = Object.assign({
      id: U.uid('ev'), title: '', location: '', allDay: false,
      startDate: U.today(), endDate: U.today(), startTime: '09:00', endTime: '10:00',
      repeat: 'never', alert: '15', calendar: '其它', note: '', createdAt: Date.now()
    }, ev);
    // 保证 allDay 时时间字段干净
    if (ev.allDay) { ev.startTime = ''; ev.endTime = ''; }

    const calOpts = Object.keys(EVENT_COLORS).map(k => `<option value="${k}" ${ev.calendar === k ? 'selected' : ''}>${k}</option>`).join('');
    const alertOpts = ALERT_OPTIONS.map(a => `<option value="${a.v}" ${String(ev.alert) === String(a.v) ? 'selected' : ''}>${a.name}</option>`).join('');
    const startVal = ev.startDate || ev.sd || U.today();

    const mm = U.modal({
      title: isNew ? '新建日程' : '编辑日程',
      okText: '保存',
      body: `<div class="field"><label>标题</label><input class="input" id="ev_title" value="${U.esc(ev.title)}" placeholder="例如：考研数学课"></div>
        <div class="field"><label>位置或视频通话</label><input class="input" id="ev_loc" value="${U.esc(ev.location)}" placeholder="例如：腾讯会议 123-456"></div>
        <div class="field" style="display:flex;align-items:center;justify-content:space-between">
          <label>全天</label>
          <div class="switch ${ev.allDay ? 'on' : ''}" id="ev_allday_sw"></div>
          <input type="checkbox" id="ev_allday" ${ev.allDay ? 'checked' : ''} style="display:none">
        </div>
        <div class="row">
          <div class="field"><label>开始</label><input type="date" class="input" id="ev_sd" value="${startVal}"></div>
          <div class="field ev-time ${ev.allDay ? 'hide' : ''}"><label>&nbsp;</label><input type="time" class="input" id="ev_st" value="${ev.startTime}"></div>
        </div>
        <div class="row">
          <div class="field"><label>结束</label><input type="date" class="input" id="ev_ed" value="${ev.endDate || startVal}"></div>
          <div class="field ev-time ${ev.allDay ? 'hide' : ''}"><label>&nbsp;</label><input type="time" class="input" id="ev_et" value="${ev.endTime}"></div>
        </div>
        ${U.buildRepeatControl(ev.repeat && typeof ev.repeat === 'string' ? ev.repeat : (ev.repeat && ev.repeat.type === 'custom' ? 'custom' : (ev.repeat && ev.repeat.type) || 'never'))}
        <div class="row">
          <div class="field"><label>提醒</label><select class="input" id="ev_alert">${alertOpts}</select></div>
          <div class="field"><label>日历</label><select class="input" id="ev_cal">${calOpts}</select></div>
        </div>
        <div class="field"><label>备注</label><textarea class="input" id="ev_note" rows="2">${U.esc(ev.note)}</textarea></div>
        ${isNew ? '' : `<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line);display:flex;justify-content:flex-end">
          <button class="btn btn-icon btn-del-soft" id="ev_del" title="删除这条日程"><svg class="ico"><use href="#i-trash"/></svg></button>
        </div>`}`,
      onOk: b => {
        ev.title = U.$('#ev_title', b).value.trim();
        if (!ev.title) { U.toast('请填写日程标题', 'warn'); return false; }
        ev.location = U.$('#ev_loc', b).value.trim();
        ev.allDay = U.$('#ev_allday', b).checked;
        ev.startDate = U.$('#ev_sd', b).value || ev.startDate;
        ev.endDate = U.$('#ev_ed', b).value || ev.endDate;
        ev.startTime = ev.allDay ? '' : (U.$('#ev_st', b).value || '00:00');
        ev.endTime = ev.allDay ? '' : (U.$('#ev_et', b).value || '00:00');
        ev.repeat = U.readRepeatControl(b);
        ev.alert = U.$('#ev_alert', b).value;
        ev.calendar = U.$('#ev_cal', b).value;
        ev.note = U.$('#ev_note', b).value.trim();
        if (ev.endDate < ev.startDate) { U.toast('结束日期不能早于开始日期', 'warn'); return false; }
        if (!ev.allDay && ev.endDate === ev.startDate && ev.endTime < ev.startTime) { U.toast('结束时间不能早于开始时间', 'warn'); return false; }
        if (isNew) DB.data.events.push(ev);
        else {
          // 关键：ev 是上面 Object.assign 产生的副本（不是数组里的原对象），
          // 必须按 id 写回原数组，否则「编辑已有日程」改的是副本、永远不生效。
          const i = DB.data.events.findIndex(x => x.id === ev.id);
          if (i >= 0) DB.data.events[i] = ev;
        }
        DB.save();
        if (after) after(); else render();
        U.toast(isNew ? '已添加日程' : '已保存日程', 'ok');
      }
    });

    const delBtn = U.$('#ev_del', mm.body);
    if (delBtn) delBtn.onclick = () => {
      U.confirm('删除这条日程？删除后无法恢复。', () => {
        DB.removeRecord('events', ev.id); DB.save();
        mm.close();
        if (after) after(); else render();
        U.toast('已删除日程');
      }, '删除');
    };

    const sw = U.$('#ev_allday_sw', mm.body);
    sw.onclick = () => {
      const cb = U.$('#ev_allday', mm.body);
      cb.checked = !cb.checked;
      sw.classList.toggle('on', cb.checked);
      mm.body.querySelectorAll('.ev-time').forEach(el => el.classList.toggle('hide', cb.checked));
    };
    U.wireRepeatControl(mm.body, (typeof ev.repeat === 'string' || (ev.repeat && ev.repeat.type === 'custom'))
      ? ev.repeat : (ev.repeat && ev.repeat.type) || 'never');
  }

  /* ---------- 主渲染 ---------- */
  function render() {
    const root = U.$('#view');
    if (!root || App.route !== 'calendar') return;
    const t = U.today();

    root.innerHTML = `
    <div class="cal-wrap">
      <div class="cal-bar">
        <div class="cal-tabs">
          ${[['day','日'],['week','周'],['month','月'],['year','年']]
            .map(([k, n]) => `<button class="cal-tab ${view===k?'on':''}" data-v="${k}">${n}</button>`).join('')}
        </div>
        <div class="cal-nav">
          <button class="cal-navbtn" data-act="prev" aria-label="上一段">&#8249;</button>
          <div class="cal-title-wrap">
            <div class="cal-title">${titleBig()}</div>
          </div>
          <button class="cal-navbtn" data-act="next" aria-label="下一段">&#8250;</button>
          <button class="cal-today" data-act="today">今天</button>
        </div>
        <button class="btn btn-primary btn-sm" data-act="add" data-day="${anchor}">
          <svg class="ico"><use href="#i-plus"/></svg>新建</button>
        <button class="btn btn-ghost btn-sm" data-act="exportICS" title="导出到手机日历">
          <svg class="ico"><use href="#i-download"/></svg>导出日历</button>
      </div>
      <div class="cal-body" id="calBody"></div>
    </div>`;

    const body = U.$('#calBody', root);
    if (view === 'day')   renderDay(body, t);
    if (view === 'week')  renderWeek(body, t);
    if (view === 'month') renderMonth(body, t);
    if (view === 'year')  renderYear(body, t);

    root.querySelectorAll('[data-v]').forEach(b => b.onclick = () => setView(b.dataset.v));
    U.rebind(root, 'cal', e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'prev') shift(-1);
      else if (a.dataset.act === 'next') shift(1);
      else if (a.dataset.act === 'today') { anchor = U.today(); render(); }
      else if (a.dataset.act === 'add') showAddChoice(a.dataset.day || U.today());
      else if (a.dataset.act === 'exportICS') openExportDialog();
      else if (a.dataset.act === 'toggleTodo') {
        const x = DB.data.todos.find(y => y.id === a.closest('[data-tid]').dataset.tid);
        if (!x) return;
        // 取被点击单元格的真实发生日（周/月视图列携带 data-day），而非整周焦点 anchor，
        // 否则在周三列勾掉重复实例会被记成 anchor（周一），导致跨视图与今日统计错位。
        const day = a.closest('[data-day]')?.dataset.day || anchor;
        const rule = U.recurRuleOf(x.repeat, x.date);
        const occursHere = rule.type !== 'never' && U.recurOccursOn(day, rule);   // 仅真正重复任务走「按日期勾选」；非重复任务(never)走 status 分支
        if (occursHere) {
          // 重复任务：按发生日单独勾选完成
          x.completedDates = Array.isArray(x.completedDates) ? x.completedDates : [];
          const i = x.completedDates.indexOf(day);
          if (i >= 0) x.completedDates.splice(i, 1);
          else x.completedDates.push(day);
          x.doneAt = i >= 0 ? null : Date.now();
        } else {
          x.status = Todo.cycle(x.status);
          x.doneAt = x.status === 'done' ? Date.now() : (x.status === 'pending' ? null : x.doneAt);
        }
        DB.save(); render(); App.refreshBadge();
      }
      else if (a.dataset.act === 'openTodo') {
        const x = DB.data.todos.find(y => y.id === a.closest('[data-tid]').dataset.tid);
        if (x) Todo.editTodo(x, render);
      }
      else if (a.dataset.act === 'openEvent') {
        const x = DB.data.events.find(y => y.id === a.closest('[data-eid]').dataset.eid);
        if (x) editEvent(x, render);
      }
      else if (a.dataset.act === 'delEvent') {
        const id = a.closest('[data-eid]').dataset.eid;
        U.confirm('删除这条日程？', () => {
          DB.removeRecord('events', id); DB.save(); render(); U.toast('已删除日程');
        }, '删除');
      }
    });
  }

  function dayListHTML(dt) {
    const evs = eventsOf(dt);
    const tds = todosOf(dt);
    const parts = [];
    if (evs.length) parts.push(`<div class="cal-seg-h">日程 · ${evs.length}</div>` + evs.map(eventHTML).join(''));
    if (tds.length) parts.push(`<div class="cal-seg-h">提醒事项 · ${tds.length}</div>` + tds.map(x => todoHTML(x, dt)).join(''));
    return parts.length ? parts.join('') : `<div class="cal-empty">这一天还没有日程和提醒事项，点上方按钮添加</div>`;
  }

  /* ---------- 日视图 ---------- */
  function renderDay(body, today) {
    const list = dayListHTML(anchor);
    body.innerHTML = `
      <div class="cal-day">
        <div class="cal-day-head ${anchor === today ? 'today' : ''}">
          <div class="cal-day-name">${U.wdName(anchor)}</div>
          <div class="cal-day-date">${+anchor.slice(8)}</div>
        </div>
        <div class="cal-day-list">${list}</div>
      </div>`;
  }

  /* ---------- 周视图 ---------- */
  function renderWeek(body, today) {
    const days = U.weekDays(anchor);
    if (U.isMobile()) return renderWeekMobile(body, today, days);
    body.innerHTML = `
      <div class="cal-week-view">
        <div class="cal-week-head">
          ${days.map(d => `<div class="cal-week-hcell ${d===today?'today':''} ${d===anchor?'sel':''}">
            <div class="cal-week-wd">${U.wdName(d).slice(1)}</div>
            <div class="cal-week-dn">${+d.slice(8)}</div>
          </div>`).join('')}
        </div>
        <div class="cal-week-cols">
          ${days.map(d => {
            const evs = eventsOf(d), tds = todosOf(d);
            return `<div class="cal-week-col ${d===anchor?'sel':''}" data-day="${d}">
              <div class="cal-week-col-h">${evs.length ? evs.length + ' 个日程' : ''}${evs.length && tds.length ? ' · ' : ''}${tds.length ? tds.length + ' 个提醒' : ''}</div>
              ${evs.map(eventHTML).join('')}
              ${tds.map(x => todoHTML(x, d)).join('')}
              ${!evs.length && !tds.length ? '<div class="cal-empty-mini">无</div>' : ''}
              <button class="cal-add-mini" data-act="add" data-day="${d}" aria-label="添加">+</button>
            </div>`;
          }).join('')}
        </div>
      </div>`;
    body.querySelectorAll('.cal-week-col').forEach(c => c.addEventListener('click', e => {
      if (e.target.closest('[data-act]') || e.target.closest('[data-tid]') || e.target.closest('[data-eid]')) return;
      anchor = c.dataset.day; setView('day', true);
    }));
  }
  function renderWeekMobile(body, today, days) {
    body.innerHTML = `<div class="cal-week-list">${days.map(d => {
      const evs = eventsOf(d), tds = todosOf(d);
      const isToday = d === today, isSel = d === anchor;
      return `<div class="cal-week-row">
        <div class="cal-week-dayhead ${isToday?'today':''} ${isSel?'sel':''}" data-day="${d}">
          <span class="wd">${U.wdName(d)}</span><span class="dn">${+d.slice(8)}</span>
          <span class="cnt">${evs.length || tds.length ? (evs.length + tds.length) + ' 项' : '无'}</span>
        </div>
        ${evs.map(eventHTML).join('')}
        ${tds.map(x => todoHTML(x, d)).join('')}
        ${!evs.length && !tds.length ? '<div class="cal-empty-mini">这一天还没有安排</div>' : ''}
      </div>`;
    }).join('')}</div>`;
    body.querySelectorAll('.cal-week-dayhead').forEach(h => h.addEventListener('click', e => {
      if (e.target.closest('.cal-event') || e.target.closest('[data-act]')) return;
      anchor = h.dataset.day; setView('day', true);
    }));
  }

  /* ---------- 月视图 ---------- */
  function renderMonth(body, today) {
    const first = U.monthFirst(anchor);
    const start = U.dow(first);
    const cells = [];
    for (let i = start; i > 0; i--) cells.push(U.addDays(first, -i));
    let d = first;
    while (d.slice(0, 7) === first.slice(0, 7) || cells.length % 7 !== 0) {
      cells.push(d); d = U.addDays(d, 1);
      if (cells.length > 42) break;
    }
    const mm = first.slice(0, 7);
    const isM = U.isMobile();
    const cellEvents = (evs, tds, dt) => {
      if (isM) {
        const dots = [];
        evs.slice(0, 3).forEach(x => dots.push(`<i style="background:${eventColor(x.calendar)}"></i>`));
        tds.slice(0, Math.max(0, 4 - dots.length)).forEach(x => {
          const st = Todo.sInfo(x.status);
          dots.push(`<i style="background:${x.status==='pending'?Todo.pInfo(x.priority).color:st.color};border-radius:50%"></i>`);
        });
        const total = evs.length + tds.length;
        return `<div class="cal-month-dots">${dots.join('')}${total > 4 ? `<span>+${total - 4}</span>` : ''}</div>`;
      }
      let html = '';
      html += evs.slice(0, 2).map(x => `<div class="cal-month-ev cal-month-ev-block" data-eid="${x.id}" title="${U.esc(x.title)}" style="--ev-color:${eventColor(x.calendar)}">
        <i></i><span>${U.esc(x.title)}</span></div>`).join('');
      html += tds.slice(0, Math.max(0, 3 - evs.length)).map(x => {
        const p = Todo.pInfo(x.priority);
        const st = Todo.sInfo(x.status);
        const r = U.recurRuleOf(x.repeat, x.date);
        const doneOnDay = (r && r.type !== 'never')
          ? (Array.isArray(x.completedDates) && x.completedDates.includes(dt))
          : (x.status === 'done');
        const dotColor = doneOnDay ? 'var(--leaf, #38a169)' : (x.status === 'pending' ? p.color : st.color);
        return `<div class="cal-month-ev ${doneOnDay?'done':''} ${x.status==='blocked'?'blocked':''}" data-tid="${x.id}" title="${U.esc(x.title)}">
          <i style="background:${dotColor}"></i>
          <span>${x.time ? `<b class="cal-month-ev-time">${U.esc(x.time)}</b>` : ''}${U.esc(x.title)}</span>
        </div>`;
      }).join('');
      const total = evs.length + tds.length;
      if (total > 3) html += `<div class="cal-month-more">+${total - 3} 更多</div>`;
      return html;
    };
    body.innerHTML = `
      <div class="cal-month">
        <div class="cal-month-head">
          ${['日','一','二','三','四','五','六'].map(w => `<div class="cal-month-wd">${w}</div>`).join('')}
        </div>
        <div class="cal-month-grid">
          ${cells.map(dt => {
            const evs = eventsOf(dt);
            // 已拉到今天 / 已忽略后留在旧日期上的 blocked 记录，不再在月视图画点；
            // 否则「昨天没遗留」但日历上还是好几天都挂着小点，越攒越多。
            const tds = todosOf(dt).filter(x => !(x.status === 'blocked' && dt < today));
            const out = dt.slice(0, 7) !== mm;
            return `<div class="cal-month-cell ${out?'out':''} ${dt===today?'today':''} ${dt===anchor?'sel':''}" data-day="${dt}">
              <div class="cal-month-dn">${+dt.slice(8)}</div>
              <div class="cal-month-events">${cellEvents(evs, tds, dt)}</div>
              <button class="cal-month-add" data-act="add" data-day="${dt}" aria-label="添加">+</button>
            </div>`;
          }).join('')}
        </div>
      </div>`;
    body.querySelectorAll('.cal-month-cell').forEach(c => c.addEventListener('click', e => {
      if (e.target.closest('[data-act]')) return;
      if (e.target.closest('[data-tid]')) {
        const x = DB.data.todos.find(y => y.id === e.target.closest('[data-tid]').dataset.tid);
        if (x) Todo.editTodo(x, render);
        return;
      }
      if (e.target.closest('[data-eid]')) {
        const x = DB.data.events.find(y => y.id === e.target.closest('[data-eid]').dataset.eid);
        if (x) editEvent(x, render);
        return;
      }
      anchor = c.dataset.day; setView('day', true);
    }));
  }

  /* ---------- 年视图 ---------- */
  function renderYear(body, today) {
    const y = anchor.slice(0, 4);
    const months = Array.from({ length: 12 }, (_, i) => `${y}-${U.pad(i + 1)}-01`);
    const data = months.map(m => {
      const a = m, b = U.monthLast(m);
      // 展开重复：某条 todo/event 只要在当月任一天发生且未在该天完成，即计入当月
      const tds = DB.data.todos.filter(x => {
        const rule = U.recurRuleOf(x.repeat, x.date);
        // 在当月内任一天发生（且当天没被完成）则计入
        for (let d = a; d <= b; d = U.addDays(d, 1)) {
          if (U.recurOccursOn(d, rule) && !(Array.isArray(x.completedDates) && x.completedDates.includes(d))) return true;
        }
        return false;
      }).length;
      const evs = DB.data.events.filter(x => {
        const rule = U.recurRuleOf(x.repeat, x.startDate);
        for (let d = a; d <= b; d = U.addDays(d, 1)) { if (U.recurOccursOn(d, rule)) return true; }
        return false;
      }).length;
      return { m, label: +m.slice(5, 7) + '月', count: tds + evs, events: evs, reminders: tds, a, b };
    });
    const max = Math.max(...data.map(d => d.count), 1);
    body.innerHTML = `
      <div class="cal-year">
        <div class="cal-year-grid">
          ${data.map(d => `
            <div class="cal-year-cell ${d.m.slice(0,7)===today.slice(0,7)?'today':''}" data-m="${d.m}">
              <div class="cal-year-h">${d.label}</div>
              <div class="cal-year-bar" style="height:${Math.max(4, d.count / max * 64)}px"></div>
              <div class="cal-year-meta">${d.count} 项</div>
              <div class="cal-year-sub">${d.events ? d.events + ' 日程 · ' : ''}${d.reminders} 提醒</div>
            </div>`).join('')}
        </div>
      </div>`;
    body.querySelectorAll('.cal-year-cell').forEach(c => c.onclick = () => {
      anchor = c.dataset.m; setView('month', true);
    });
  }

  /* ---------- 导出日程到系统日历（.ics） ---------- */
  function alertTrigger(a) {
    // 映射逸云阁提醒设置 → iCalendar VALARM TRIGGER
    if (a === '0') return 'PT0S';      // 事件发生时
    if (a === '5') return '-PT5M';     // 5 分钟前
    if (a === '15') return '-PT15M';   // 15 分钟前
    if (a === '30') return '-PT30M';   // 30 分钟前
    if (a === '60') return '-PT1H';    // 1 小时前
    return null;                       // 'none' 不生成提醒
  }
  function escICS(s) {
    // RFC 5545 TEXT 转义：反斜杠、换行、分号、逗号
    return String(s == null ? '' : s)
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n/g, '\\n')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,');
  }
  function utf8len(ch) { return new TextEncoder().encode(ch).length; }
  function foldICS(line) {
    // 按 73 字节折行，不切断多字节字符（兼容中文），续行以单个空格开头
    const out = []; let cur = ''; let n = 0;
    for (const ch of line) {
      const bl = utf8len(ch);
      if (n && n + bl > 73) { out.push(cur); cur = ' ' + ch; n = 1 + bl; }
      else { cur += ch; n += bl; }
    }
    if (cur) out.push(cur);
    return out.join('\r\n');
  }
  function icsUTCNow() {
    const d = new Date();
    const p = x => String(x).padStart(2, '0');
    return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate())
      + 'T' + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + 'Z';
  }
  function veventLines(e, sd, ed) {
    // 兜底：老数据 / 导入备份 / 同步合并可能缺 endDate，或 endDate 早于本次发生日（历史脏数据）。
    // 缺了会让 DTEND 取到 undefined、直接抛 TypeError 炸掉整个导出（连正常日程一起导不出）；
    // ed 早于 sd 则会生成 DTEND<DTSTART 的非法 VEVENT，手机日历会拒收该条。统一回退并夹紧。
    const ED = (ed && ed >= sd) ? ed : sd;
    const col = eventColor(e.calendar);
    const L = ['BEGIN:VEVENT'];
    L.push('UID:' + (e.id + '-' + sd));
    L.push('DTSTAMP:' + icsUTCNow());
    L.push('SUMMARY:' + escICS(e.title || '(无标题)'));
    if (e.location) L.push('LOCATION:' + escICS(e.location));
    if (e.calendar) L.push('CATEGORIES:' + escICS(e.calendar));
    L.push('COLOR:' + col);
    L.push('X-APPLE-CALENDAR-COLOR:' + col);
    L.push('TRANSP:OPAQUE');
    if (e.allDay) {
      // 全天事件：DTEND 取排他结束日（结束日 + 1）
      L.push('DTSTART;VALUE=DATE:' + sd.replace(/-/g, ''));
      L.push('DTEND;VALUE=DATE:' + U.addDays(ED, 1).replace(/-/g, ''));
    } else {
      // 带时间的事件：本地浮动时间（无时区，设备按本地解释）
      const st = (e.startTime || '00:00').replace(':', '');
      let et = (e.endTime || '00:00').replace(':', '');
      if (et < st) et = st;   // 脏数据：结束时间早于开始时间时回退，避免 DTEND<DTSTART 被拒收
      L.push('DTSTART:' + sd.replace(/-/g, '') + 'T' + st + '00');
      L.push('DTEND:' + ED.replace(/-/g, '') + 'T' + et + '00');
    }
    if (e.note) L.push('DESCRIPTION:' + escICS(e.note));
    const trig = alertTrigger(e.alert);
    if (trig) {
      L.push('BEGIN:VALARM');
      L.push('TRIGGER:' + trig);
      L.push('ACTION:DISPLAY');
      L.push('DESCRIPTION:' + escICS(e.title || '(无标题)'));
      L.push('END:VALARM');
    }
    L.push('END:VEVENT');
    return L.map(foldICS).join('\r\n');
  }
  // 提醒事项 → VEVENT：有 time 的按当天时刻生成（瞬时事件，DTEND=DTSTART），
  // 没 time 的按全天事件；待办没有「提醒(alert)」设置，故不生成 VALARM。
  // 完成态过滤（整条 done / 重复任务当天已勾掉）由调用方负责。
  function todoVeventLines(t, d) {
    const L = ['BEGIN:VEVENT'];
    L.push('UID:todo-' + (t.id + '-' + d));
    L.push('DTSTAMP:' + icsUTCNow());
    L.push('SUMMARY:' + escICS(t.title || '(无标题)'));
    if (t.tag) L.push('CATEGORIES:' + escICS(t.tag));
    L.push('TRANSP:OPAQUE');
    const tm = (t.time && /^\d{1,2}:\d{2}$/.test(t.time)) ? t.time.replace(':', '') : '';
    if (tm) {
      L.push('DTSTART:' + d.replace(/-/g, '') + 'T' + tm + '00');
      L.push('DTEND:' + d.replace(/-/g, '') + 'T' + tm + '00');
    } else {
      L.push('DTSTART;VALUE=DATE:' + d.replace(/-/g, ''));
      L.push('DTEND;VALUE=DATE:' + U.addDays(d, 1).replace(/-/g, ''));
    }
    const desc = ['来自逸云阁 · 提醒事项' + (t.tag ? '（' + t.tag + '）' : '')];
    if (t.note) desc.push(escICS(t.note));
    L.push('DESCRIPTION:' + desc.join('\n'));
    L.push('END:VEVENT');
    return L.map(foldICS).join('\r\n');
  }
  // ids 为弹窗勾选的条目 id（日程 'e:'+id / 提醒事项 't:'+id，两类 id 命名空间可能相同故加前缀区分）
  function exportEventsICS(ids) {
    const evs = DB.data.events || [];
    const tds = DB.data.todos || [];
    if (!evs.length && !tds.length) { U.toast('还没有任何日程可以导出', 'warn'); return; }
    const idSet = (ids && ids.size) ? ids : null;
    const t0 = U.today();
    const horizon = U.addDays(t0, 365); // 仅导出今天起未来 365 天内的发生
    const blocks = [];
    let count = 0;
    for (const e of evs) {
      if (idSet && !idSet.has('e:' + e.id)) continue;
      const rule = U.recurRuleOf(e.repeat, e.startDate);
      for (let d = t0; d <= horizon; d = U.addDays(d, 1)) {
        if (!U.recurOccursOn(d, rule)) continue;
        const off = U.daysDiff(e.startDate, d);
        const sd = d;
        const ed = off ? U.addDays(e.endDate, off) : e.endDate;
        blocks.push(veventLines(e, sd, ed));
        count++;
      }
    }
    for (const t of tds) {
      if (idSet && !idSet.has('t:' + t.id)) continue;
      // 注意：done 的待办也能出现在清单里（重复任务的未来发生），用户显式勾了就该导，
      // 不再按 status 跳过——否则「勾了却不导」会表现为选了多条只导入一个。
      const rule = U.recurRuleOf(t.repeat, t.date);
      for (let d = t0; d <= horizon; d = U.addDays(d, 1)) {
        if (!U.recurOccursOn(d, rule)) continue;
        // 重复待办：当天已单独勾掉完成的不导
        if (Array.isArray(t.completedDates) && t.completedDates.indexOf(d) >= 0) continue;
        blocks.push(todoVeventLines(t, d));
        count++;
      }
    }
    if (!count) { U.toast('所选内容在未来 365 天内没有可导出项', 'warn'); return; }
    // UID 唯一化：脏数据（两条记录同 id）会产生重复 UID，而手机日历按 UID 去重只显示一条，
    // 表现为「勾了好几个只导入一个」。重复的追加 -2/-3 后缀，保证每条都能进日历。
    const seenUid = new Map();
    const uniqBlocks = blocks.map(b => {
      const m = b.match(/^UID:([^\r\n]+)/m);
      if (!m) return b;
      const uid = m[1], n = seenUid.get(uid) || 0;
      seenUid.set(uid, n + 1);
      return n ? b.replace(/^UID:[^\r\n]+/m, 'UID:' + uid + '-' + (n + 1)) : b;
    });
    // 注意：blocks 里每个 VEVENT 已在 todoVeventLines/veventLines 内按 73 字节折好行，
    // 顶层不能再 map(foldICS)（会把多行块在任意字符中间二次折断，虽 RFC 客户端能拼回，但属无谓兼容性风险）
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0',
      'PRODID:-//YiYunGe//Calendar Export//CN',
      'CALSCALE:GREGORIAN', 'METHOD:PUBLISH']
      .concat(uniqBlocks).concat(['END:VCALENDAR'])
      .join('\r\n') + '\r\n';
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = '逸云阁日程.ics';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    // 同时报「清单勾选数」与「实际导出数」：两者不一致时（有条目未产生事件）一眼可辨，便于定位
    const picked = idSet ? idSet.size : (evs.length + tds.length);
    U.toast(`已导出 ${uniqBlocks.length} 条到「逸云阁日程.ics」（清单勾选 ${picked} 条），导入手机日历即可提醒`, 'ok');
  }

  // 列出未来 365 天内每个日程 / 提醒事项的「首次发生日 + 发生次数」，用于勾选导出。
  // includeTodos=true 时把提醒事项并进清单：未完成的默认勾选；已完成的也列出但默认不勾，由用户逐条决定。
  function buildExportList(includeTodos) {
    const evs = DB.data.events || [];
    const t0 = U.today(), horizon = U.addDays(t0, 365);
    const list = [];
    for (const e of evs) {
      const rule = U.recurRuleOf(e.repeat, e.startDate);
      let first = null, n = 0;
      for (let d = t0; d <= horizon; d = U.addDays(d, 1)) {
        if (!U.recurOccursOn(d, rule)) continue;
        if (!first) first = d;
        n++;
      }
      if (first) list.push({ kind: 'event', ref: e, first, count: n, done: false });
    }
    if (includeTodos) {
      for (const t of (DB.data.todos || [])) {
        const rule = U.recurRuleOf(t.repeat, t.date);
        let first = null, n = 0;
        for (let d = t0; d <= horizon; d = U.addDays(d, 1)) {
          if (!U.recurOccursOn(d, rule)) continue;
          if (!first) first = d;
          n++;
        }
        if (first) list.push({ kind: 'todo', ref: t, first, count: n, done: t.status === 'done' });
      }
    }
    list.sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0));
    return list;
  }

  // 勾选导出弹窗：默认全选，可逐条取消，支持按分类/标题过滤 + 全选/全不选/反选；
  // 「包含提醒事项」开关（默认不勾）——勾上后把待办也并进清单，逐条可勾（已完成的待办列出但默认不选）
  function openExportDialog() {
    const todoCount = (DB.data.todos || []).length;
    let list = buildExportList(false);
    if (!list.length && !todoCount) { U.toast('未来 365 天内没有可导出的日程', 'warn'); return; }
    const mm = U.modal({
      title: '选择要导出的内容', okText: '导出选中',
      body: `<div class="exp-toolbar">
          <input class="input exp-search" placeholder="搜索标题…">
          <select class="input exp-cat"></select></div>
        <div class="exp-acts">
          <button class="btn btn-ghost btn-sm" data-exp="all">全选</button>
          <button class="btn btn-ghost btn-sm" data-exp="none">全不选</button>
          <button class="btn btn-ghost btn-sm" data-exp="inv">反选</button>
          ${todoCount ? '<label class="exp-inc" title="把「提醒事项」也加进下面的清单，逐条勾选"><input type="checkbox" class="exp-inc-chk"> 包含提醒事项</label>' : ''}
          <span class="exp-count muted" style="margin-left:auto"></span></div>
        <div class="exp-list"></div>`,
      onOk: (bd) => {
        const ids = new Set([...bd.querySelectorAll('.exp-chk:checked')]
          .map(c => c.closest('.exp-row').dataset.id));
        if (!ids.size) { U.toast('请至少选择一条内容', 'warn'); return false; }
        exportEventsICS(ids);
      }
    });
    const bd = mm.body;
    const listEl = bd.querySelector('.exp-list');
    const catEl = bd.querySelector('.exp-cat');
    const refreshCount = () => {
      const n = bd.querySelectorAll('.exp-chk:checked').length;
      bd.querySelector('.exp-count').textContent = `已选 ${n} / ${list.length}`;
    };
    const applyFilter = () => {
      const kw = bd.querySelector('.exp-search').value.trim().toLowerCase();
      const cat = catEl.value;
      bd.querySelectorAll('.exp-row').forEach(r => {
        const ok = (!cat || r.dataset.cat === cat) && (!kw || r.dataset.title.includes(kw));
        r.classList.toggle('hidden', !ok);
      });
    };
    const renderList = () => {
      const cats = [...new Set(list.map(x => x.kind === 'todo' ? (x.ref.tag || '提醒事项') : x.ref.calendar))];
      const curCat = catEl.value;
      catEl.innerHTML = '<option value="">全部分类</option>' + cats.map(c => `<option value="${U.esc(c)}">${U.esc(c)}</option>`).join('');
      catEl.value = cats.indexOf(curCat) >= 0 ? curCat : '';
      listEl.innerHTML = list.map(x => {
        const isT = x.kind === 'todo';
        const col = isT ? '#a89cc4' : eventColor(x.ref.calendar);
        const cat = isT ? (x.ref.tag || '提醒事项') : x.ref.calendar;
        const sub = U.esc(cat) + ' · 下次 ' + x.first + (x.count > 1 ? ' · 共 ' + x.count + ' 次' : '') + (x.done ? ' · 已完成（默认不选）' : '');
        return `<label class="exp-row" data-id="${isT ? 't:' : 'e:'}${x.ref.id}" data-cat="${U.esc(cat)}" data-title="${U.esc((x.ref.title || '').toLowerCase())}">
          <input type="checkbox" class="exp-chk" ${x.done ? '' : 'checked'}>
          <span class="dot" style="background:${col}"></span>
          <span class="exp-main"><span class="exp-title">${isT ? '<i class="exp-todo-flag">待办</i>' : ''}${U.esc(x.ref.title || '(无标题)')}</span>
          <span class="exp-sub">${sub}</span></span></label>`;
      }).join('');
      applyFilter(); refreshCount();
    };
    bd.addEventListener('click', e => {
      const b = e.target.closest('[data-exp]'); if (!b) return;
      const chk = [...bd.querySelectorAll('.exp-chk')];
      if (b.dataset.exp === 'all') chk.forEach(c => c.checked = true);
      else if (b.dataset.exp === 'none') chk.forEach(c => c.checked = false);
      else chk.forEach(c => c.checked = !c.checked);
      refreshCount();
    });
    bd.addEventListener('input', applyFilter);
    bd.addEventListener('change', e => {
      if (e.target.classList && e.target.classList.contains('exp-inc-chk')) {
        list = buildExportList(!!e.target.checked);   // 勾选后把待办并进清单
        renderList();
        return;
      }
      applyFilter();
    });
    if (!list.length) {
      U.toast(todoCount ? '未来 365 天内没有可导出的日程，可勾选「包含提醒事项」再试' : '未来 365 天内没有可导出的日程', 'warn');
    }
    renderList();
  }

  /* ---------- 启动 ---------- */
  Views.calendar = {
    title: '日历',
    sub: '个人日程：日 / 周 / 月 / 年视图，同时管理日程与提醒事项',
    render() {
      const saved = DB.data.settings.calendarView;
      if (saved && saved !== view) view = saved;
      anchor = U.today();
      render();
    }
  };
  return { render, setView, editEvent, showAddChoice, eventsOf, eventColor, exportEventsICS };
})();
