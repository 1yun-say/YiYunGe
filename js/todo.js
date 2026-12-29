/* ===== 提醒事项（原「待办」） ===== */
window.Views = window.Views || {};

const Todo = (() => {
  // 优先级（原四象限「重要紧急」分类）自 v2.13.0 起改为纯可选：记录里没有该字段即「不选」，
  // 各处色值统一回退为中性灰，不再有四色条 / 彩色小点。
  const P = [
    { v: 0, name: '紧急重要', short: '立刻做', color: '#ef6f6f' },
    { v: 1, name: '重要不紧急', short: '计划做', color: '#f2b544' },
    { v: 2, name: '紧急不重要', short: '快速做', color: '#8fb8f0' },
    { v: 3, name: '不紧急不重要', short: '有空做', color: '#a8899a' }
  ];
  // 无效值（undefined/null/越界）→ 中性灰 + 空名，UI 上等同于「不选」
  const pInfo = v => (v === 0 || v === 1 || v === 2 || v === 3) ? P[v] : { v: null, name: '', short: '', color: 'var(--ink-3)' };
  const STATUS = {
    pending: { name: '未完成', color: 'var(--pink-500)', next: 'done' },
    done:    { name: '已完成', color: 'var(--leaf)',      next: 'blocked' },
    blocked: { name: '今日无法完成', color: '#a8899a',    next: 'pending' }
  };
  const sInfo = s => STATUS[s] || STATUS.pending;
  const cycle = s => STATUS[s]?.next || 'done';
  /* 行内输入「标题｜备注」语法：拆出标题与备注（支持半角/全角竖线，取首个分隔符） */
  function splitTitleNote(raw) {
    const v = (raw || '').trim();
    if (!v) return { title: '', note: '' };
    const m = v.split(/[|｜]/);
    return { title: m[0].trim(), note: m.length > 1 ? m.slice(1).join('|').trim() : '' };
  }
  let curDate = U.today();
  /* 手机端：每天「添加事项…」输入框默认不显示（v2.18.6 用户要求「点击再显示」），
     记录当前点开了哪一天的输入框；渲染后靠它把该天的输入框显示出来并聚焦。 */
  let quickOpenDay = '';
  /* 输入草稿：输入框在每次 render() 时会被整体重建，切页（go()）又会直接清空 #view。
     只打了字、还没回车提交的内容若不单独留一份，就会「明明输入了，切个页面就没了」。
     key：桌面快速添加栏 'quick'；移动端每天行内框 'day:YYYY-MM-DD'。
     只留在内存里（刷新页面才清空），不写进业务数据——绝不擅自替用户新增待办。 */
  const inputDrafts = new Map();
  const draftSet = (k, v) => { if (v) inputDrafts.set(k, v); else inputDrafts.delete(k); };
  const draftGet = k => inputDrafts.get(k) || '';
  let lastUndone = [];             // 当前渲染的未完成列表，用于上下排序
  let lastTemplates = [];          // 当前渲染的模板顺序，用于模板上下排序
  let tplSelMode = false;          // 每日模板库「批量删除」选择模式
  const tplSel = new Set();        // 已选中的模板 id 集合

  /* --- 数据迁移：旧版 done 布尔值 → 三态 status；补齐 order 字段用于手动排序 --- */
  function migrate() {
    DB.data.todos.forEach(t => {
      if (t.status === 'pending' || t.status === 'done' || t.status === 'blocked') return;
      t.status = t.done ? 'done' : 'pending';
      if (!t.doneAt && t.status === 'done') t.doneAt = Date.now();
    });
    DB.data.todos.forEach((t, idx) => {
      if (typeof t.order === 'number') return;
      t.order = (t.createdAt || Date.now()) + idx;
    });
    (DB.data.templates || []).forEach((tpl, idx) => {
      if (typeof tpl.order === 'number') return;
      tpl.order = idx;
    });
    normalizeTemplateTodoIds();   // 跨端统一模板实例 id，消除重复待办（见下方定义）
  }

  /* 把「带 tplId 的待办」统一成确定性 id「tpli_<tplId>_<date>」，并按 id 去重合并。
   * 必须在所有设备启动期运行（migrate 调用），不能只跑在移动端：
   * 否则桌面端创建的 td_xxx 与移动端生成的 tpli_... 在云同步时因 id 不同而被判为两条不同记录
   * → 同一模板同一天出现重复待办（主页显示 2 个、排序时两条孪生条目互换像“跳顶”）。 */
  function normalizeTemplateTodoIds() {
    const byNew = {};
    const drops = new Set();
    const out = [];
    let changed = false;
    for (const t of DB.data.todos) {
      if (!t || !t.tplId || !t.date) { out.push(t); continue; }
      const nid = 'tpli_' + t.tplId + '_' + t.date;
      if (t.id !== nid) { t.id = nid; changed = true; }
      if (byNew[nid]) {
        const a = byNew[nid];
        const keep = (a._mt || 0) >= (t._mt || 0) ? a : t;
        drops.add(keep === a ? t : a); byNew[nid] = keep; changed = true;
      } else byNew[nid] = t;
      out.push(t);
    }
    DB.data.todos = out.filter(o => !drops.has(o));
    if (changed) DB.save();
    return changed;
  }

  /* --- 自动任务：试课回访 --- */
  function checkAuto() {
    migrate();
    const t = U.today();
    let added = 0;
    DB.data.students.forEach(s => {
      if (s.status !== 'trial' || !s.trialDate) return;
      const due = U.addDays(s.trialDate, 1);
      if (t < due) return;                          // 还没到回访日
      const key = `trial:${s.id}:${s.trialDate}`;
      if (DB.data.todos.some(x => x.autoKey === key)) return;
      DB.data.todos.push({
        id: U.uid('td'), title: `回访${s.parentName}试课体验（${s.grade}${s.subject}）`,
        note: '确认孩子和老师是否匹配、是否愿意转正式课；不合适则立即换老师。',
        tag: '试课跟进', date: due > t ? due : t, status: 'pending', doneAt: null,
        autoKey: key, studentId: s.id, createdAt: Date.now()
      });
      added++;
    });
    if (added) { DB.save(); U.toast(`自动生成 ${added} 条试课回访提醒`); }
    return added;
  }

  /* 某条待办在某天是否出现（含重复展开 + 单次完成裁剪） */
  function occursOnDate(t, d) {
    const rule = U.recurRuleOf(t.repeat, t.date);
    if (!U.recurOccursOn(d, rule)) return false;
    if (Array.isArray(t.completedDates) && t.completedDates.includes(d)) return false;
    return true;
  }
  const ofDate = d => DB.data.todos.filter(t => occursOnDate(t, d));
  const pendingCount = () => {
    const t = U.today();
    return DB.data.todos.filter(x => occursOnDate(x, t) && x.status !== 'done').length;
  };

  function add(t) {
    DB.data.todos.push(Object.assign({
      id: U.uid('td'), title: '', note: '', tag: '', date: curDate,
      time: '', status: 'pending', doneAt: null, createdAt: Date.now(), order: Date.now()
    }, t));
    DB.save();
  }

  function importTemplates(ids) {
    let n = 0, past = 0, exists = 0, auto = 0, restored = 0;
    const base = Date.now();
    sortTemplates().forEach((tpl, i) => {
      if (ids && !ids.includes(tpl.id)) return;
      // 指定日期模板：点「＋ 导入这条」时，一次性生成所有选定日期（只生成≥今天，过去的不生成）
      const isDates = tpl.repeat && typeof tpl.repeat === 'object' && tpl.repeat.type === 'custom' && tpl.repeat.unit === 'dates';
      if (isDates) {
        const dates = Array.isArray(tpl.repeat.dates) ? tpl.repeat.dates.slice().sort() : [];
        const todayStr = U.today();
        let added = 0;
        dates.forEach((d, j) => {
          if (d < todayStr) { past++; return; }            // 过去的不生成
          const instId = 'tpli_' + tpl.id + '_' + d;
          if (DB.data.todos.some(t => t.id === instId || (t.tplId === tpl.id && t.date === d))) { exists++; return; }
          // 用户主动点「导入」＝明确要恢复这一天。此前若因删除/拖拽把它记进了「跳过名单」，
          // 这里解除该日期的跳过标记，否则会永远导不回来（v2.16.6 修复）。自动展开仍尊重跳过名单。
          if (Array.isArray(DB.data.skippedTemplateDays)) {
            const before = DB.data.skippedTemplateDays.length;
            DB.data.skippedTemplateDays = DB.data.skippedTemplateDays.filter(s => !(s.tplId === tpl.id && s.date === d));
            if (DB.data.skippedTemplateDays.length !== before) restored++;
          }
          add({ id: instId, title: tpl.title, tag: tpl.tag, tplId: tpl.id, date: d, time: tpl.time || '', slot: slotOfTemplate(tpl), order: base + i * 100 + j });
          added++;
        });
        n += added;
        return;
      }
      if (tpl.repeat && tpl.repeat !== 'never') { auto++; return; }  // 设了重复的模板会自动生成，无需手动导入
      // 确定性 id「tpli_<tplId>_<date>」：跨端一致，导入与自动实例共用同一 id → 不会重复；
      // 双重去重：按 id 或按 tplId+date，兼容旧版随机 id 的遗留数据。
      const instId = 'tpli_' + tpl.id + '_' + curDate;
      if (DB.data.todos.some(t => t.id === instId || (t.tplId === tpl.id && t.date === curDate))) { exists++; return; }
      // 同上：主动导入即恢复这一天
      if (Array.isArray(DB.data.skippedTemplateDays)) {
        const before = DB.data.skippedTemplateDays.length;
        DB.data.skippedTemplateDays = DB.data.skippedTemplateDays.filter(s => !(s.tplId === tpl.id && s.date === curDate));
        if (DB.data.skippedTemplateDays.length !== before) restored++;
      }
      add({ id: instId, title: tpl.title, tag: tpl.tag, tplId: tpl.id, date: curDate, time: tpl.time || '', slot: slotOfTemplate(tpl), order: base + i });
      n++;
    });
    // 说清楚为什么没导入，别再用一句含糊的「今天已经导入过了」糊弄人
    let msg;
    if (n) msg = `已导入 ${n} 条${restored ? `（其中 ${restored} 条是找回来的）` : ''}`;
    else if (auto && !past && !exists) msg = '这些模板设了重复，到日期会自动出现，不用手动导入';
    else if (past && !exists) msg = '所选日期都在今天以前，过去的不生成';
    else if (exists) msg = '这些事项已经在列表里了，没有重复添加';
    else msg = '暂时没有可导入的日期';
    U.toast(msg, n ? 'ok' : 'warn');
    render();
  }

  /* 删除模板时可选清除「今天及以后由它生成的、未完成」待办。
   * 已完成的、过去的一律保留；逐条走 removeRecord 登记墓碑，避免跨端同步后又被拉回来。 */
  function removeTplFutureItems(ids) {
    const set = Array.isArray(ids) ? new Set(ids.map(String)) : new Set([String(ids)]);
    const today = U.today();
    const doomed = (DB.data.todos || []).filter(t =>
      t && t.tplId && set.has(String(t.tplId)) && t.date >= today && !isDoneOnDay(t, t.date)
    );
    if (!doomed.length) return 0;
    doomed.forEach(t => DB.removeRecord('todos', t.id));
    // 模板都没了，它的跳过记录也一起清掉，免得留垃圾
    if (Array.isArray(DB.data.skippedTemplateDays)) {
      DB.data.skippedTemplateDays = DB.data.skippedTemplateDays.filter(s => !set.has(String(s.tplId)));
    }
    return doomed.length;
  }

  /* 某条待办在某天是否已被标记为完成（重复任务按 completedDates 判定，普通任务按 status） */
  function isDoneOnDay(t, d) {
    const r = U.recurRuleOf(t.repeat, t.date);
    if (r.type !== 'never') return Array.isArray(t.completedDates) && t.completedDates.includes(d);
    return t.status === 'done';
  }

  /* ---------- 上午 / 下午分栏（默认每天都分，可逐天取消） ---------- */
  const SPLIT_AT = '12:00';                       // 中午 12 点为界
  function daySplitOn(d) {
    const off = DB.data.settings && DB.data.settings.daySplitOff;
    return !(Array.isArray(off) && off.indexOf(d) >= 0);
  }
  function setDaySplit(d, on) {
    DB.data.settings = DB.data.settings || {};
    const off = Array.isArray(DB.data.settings.daySplitOff) ? DB.data.settings.daySplitOff.slice() : [];
    const i = off.indexOf(d);
    if (on && i >= 0) off.splice(i, 1);
    else if (!on && i < 0) off.push(d);
    DB.data.settings.daySplitOff = off;
    DB.save();
  }
  // 归属上午还是下午：优先用记录自带的 slot（手动拖过就以它为准），没设过则按时间；
  // 没写时间的默认上午。注意只影响「归到哪一栏」，绝不改动事项原本的时间。
  function slotOf(it) {
    if (!it) return 'am';
    if (it.slot === 'am' || it.slot === 'pm') return it.slot;
    const tm = String(it.time || it.startTime || '');
    if (!tm) return 'am';
    return tm < SPLIT_AT ? 'am' : 'pm';
  }
  // 模板库导入归栏：
  //   amPm='am' → 强制上午；amPm='pm' → 强制下午；
  //   amPm='auto'（或没设）→ 按模板时间以 12:00 为界（没时间默认上午）。
  // 注意：amPm 只决定「归到哪一栏」，绝不改动事项原本的时间。
  function slotOfTemplate(tpl) {
    if (!tpl) return 'am';
    if (tpl.amPm === 'am') return 'am';
    if (tpl.amPm === 'pm') return 'pm';
    const tm = String((tpl && tpl.time) || '');
    return (tm && tm >= SPLIT_AT) ? 'pm' : 'am';
  }
  // 是否过中午 12 点（本地时间）
  function pastNoon() { return new Date().getHours() >= 12; }
  // 新建事项的默认归属：按当前时刻——12:00 及以后归下午，其余（含凌晨 0-6 点）归上午。
  // 只在「没显式选归属」时把 slot 一次性定下来并存库，不会随渲染时刻变化。
  function defaultSlot() { const h = new Date().getHours(); return h >= 12 ? 'pm' : 'am'; }

  /* 过午搬迁（需求3）：仅「今天」、已过 12:00、且当天开了上下午分栏时生效。
   * 把上午栏里「未完成」的待办 slot 改为 'pm' 并排到下午最前面，持久化（刷新/跨端都生效）；
   * 已完成的随上午栏一起隐藏。幂等：上午栏已无未完成项时自然不再改动。 */
  function autoRollAmToPm(d) {
    if (d !== U.today()) return;            // 只对今天
    if (!pastNoon()) return;                // 必须过 12:00
    if (!daySplitOn(d)) return;             // 当天没开分栏则不动
    const list = ofDate(d);
    const moved = list.filter(t => t.status !== 'done' && slotOf(t) === 'am');
    if (!moved.length) return;
    const now = Date.now();
    const pmMin = (function () {
      const pm = list.filter(t => slotOf(t) === 'pm');
      return pm.length ? Math.min.apply(null, pm.map(t => t.order || 0)) : 0;
    })();
    moved.sort((a, b) => (a.order || 0) - (b.order || 0));   // 彼此保持原序
    moved.forEach((t, i) => {
      t.slot = 'pm'; t._mt = now;
      t.order = pmMin - (moved.length - i) * 1000;            // 排到下午最前面
    });
    DB.save();
  }

  // 把当天混排按上午 / 下午拆成两个列表；data-day / data-slot 供跨天、跨栏拖动识别落点；
  // hideAm=true（过午搬迁后）：上午栏只保留「日程」——上午的待办已由 autoRollAmToPm 搬到下午，
  // 而上午的日程（如上午的课）不过午消失，仍留在当天列表里可回看；上午只剩待办时该栏为空、不渲染。
  // 某一栏为空时该栏整体不渲染（不显示「上午（暂无）」这种空壳）；
  // 当天完全无事项时由调用方走「不分栏的空列表」分支，不会进来这里。
  function splitDayHTML(d, mixed, hideAm) {
    const am = mixed.filter(it => slotOf(it.ref) === 'am' && (!hideAm || it.kind === 'event'));
    const pm = mixed.filter(it => slotOf(it.ref) === 'pm');
    const one = (slot, label, arr) => `<div class="slot-h">${label}（${arr.length}）</div>
      <div class="todo-list" data-day="${d}" data-slot="${slot}">
        ${arr.map(it => it.kind === 'event' ? eventRowHTML(it.ref, d) : rowHTML(it.ref, d)).join('')}
      </div>`;
    let html = '';
    if (am.length) html += one('am', '上午', am);
    if (pm.length) html += one('pm', '下午', pm);
    return html;
  }

  /* 清理「已标记跳过某天」的模板实例。
   * 关键：必须**任何页面进入前**都跑一次（由 app.js 的 go() 统一调用），不能只在待办页跑。
   * 否则被跳过、却仍残留在库里的实例会在日历 / 主页照常显示，表现就是「删掉了又冒出来、
   * 切到提醒事项页再回来又没了」——因为只有待办页渲染时会清理，其它页面不清理。 */
  function cleanupSkippedInstances() {
    if (!Array.isArray(DB.data.skippedTemplateDays) || !DB.data.skippedTemplateDays.length) return false;
    const before = DB.data.todos.length;
    DB.data.todos = DB.data.todos.filter(t => {
      if (!t || !t.tplId) return true;
      return !DB.data.skippedTemplateDays.some(s => s.tplId === t.tplId && s.date === t.date);
    });
    if (DB.data.todos.length !== before) { DB.save(); return true; }
    return false;
  }

  /* 移动端：按可见的若干天，把「设置了重复规则的模板」幂等展开成具体待办实例。
   * 每天只生成一次（tplId+date 去重），不重复堆积。 */
  function ensureTemplateInstances(days) {
    let changed = false;
    // 先清理：被「跳过某天」的模板实例（含跨端同步过来的 skip），确保删除某天模板实例在本机/他端都彻底消失
    if (cleanupSkippedInstances()) changed = true;
    // 注：模板实例的「确定性 id + 去重合并」已统一移到 migrate() → normalizeTemplateTodoIds()，
    // 在所有设备启动期运行（不再只在移动端），从根本上消除跨端重复待办。此处不再处理。
    (DB.data.templates || []).forEach(tpl => {
      if (!tpl.repeat || tpl.repeat === 'never') return;
      const start = tpl.startDate || U.today();
      const rule = U.recurRuleOf(tpl.repeat, start);
      if (rule.type === 'never') return;
      const isDates = (rule.type === 'custom' && rule.unit === 'dates');
      const todayStr = U.today();
      days.forEach(d => {
        if (isDates && d < todayStr) return;   // 指定日期：过去的不自动生成（用户拍板，只读未来的）
        if (!U.recurOccursOn(d, rule)) return;
        if (DB.data.skippedTemplateDays && DB.data.skippedTemplateDays.some(s => s.tplId === tpl.id && s.date === d)) return; // 用户删除过的某天不再生成
        if (DB.data.todos.some(t => t.tplId === tpl.id && t.date === d)) return;
        DB.data.todos.push({
          id: 'tpli_' + tpl.id + '_' + d, title: tpl.title, note: '',
          tag: tpl.tag || '', date: d, time: tpl.time || '', status: 'pending', doneAt: null,
          slot: slotOfTemplate(tpl), tplId: tpl.id, createdAt: Date.now(), order: Date.now()
        });
        changed = true;
      });
    });
    if (changed) DB.save();
  }

  /* 全量展开模板实例：任何页面进入前调用，保证日历 / 主页 / 待办看到同一批实例。
   * 根因背景（v2.16.4 之前）：实例只在移动待办页按「可见 7 天」生成，日历页只读 todos
   * 不生成 → 指定日期模板建好后点日历没点，必须先把提醒事项切到那天才出现。
   * - 指定日期模板：生成所有 >= 今天的选定日（选了哪天就该有哪天，不受窗口限制）
   * - 重复模板：生成 [今天, 今天+60 天] 内的发生日，覆盖日历翻月查看
   * 幂等：按 tplId+date 去重、跳过日不生成；只在真的新增时保存。 */
  function ensureAllTemplateInstances() {
    let changed = false;
    if (cleanupSkippedInstances()) changed = true;
    const todayStr = U.today();
    const horizon = U.addDays(todayStr, 60);
    (DB.data.templates || []).forEach(tpl => {
      if (!tpl.repeat || tpl.repeat === 'never') return;
      const start = tpl.startDate || todayStr;
      const rule = U.recurRuleOf(tpl.repeat, start);
      if (rule.type === 'never') return;
      const isDates = (rule.type === 'custom' && rule.unit === 'dates');
      let days;
      if (isDates) {
        days = (rule.dates || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= todayStr);
      } else {
        days = U.recurOccurrencesBetween(rule, todayStr, horizon);
      }
      days.forEach(d => {
        if (d < todayStr) return;
        if (DB.data.skippedTemplateDays && DB.data.skippedTemplateDays.some(s => s.tplId === tpl.id && s.date === d)) return;
        if (DB.data.todos.some(t => t.tplId === tpl.id && t.date === d)) return;
        DB.data.todos.push({
          id: 'tpli_' + tpl.id + '_' + d, title: tpl.title, note: '',
          tag: tpl.tag || '', date: d, time: tpl.time || '', status: 'pending', doneAt: null,
          slot: slotOfTemplate(tpl), tplId: tpl.id, createdAt: Date.now(), order: Date.now()
        });
        changed = true;
      });
    });
    if (changed) DB.save();
    return changed;
  }

  /* 移动端：在指定日期的行内输入框回车，生成一条待办（备忘录式，无弹窗） */
  function quickAddDay(d, value) {
    const { title, note } = splitTitleNote(value);
    if (!title) return;
    add({ title, note, date: d, status: 'pending', slot: defaultSlot() });
    draftSet('day:' + d, '');     // 已提交：清掉这一天的草稿，别在重建后回填成重复内容
    quickOpenDay = d;             // 连续录入：留住这一天的输入框（默认是收起的）
    render(); App.refreshBadge();
    // 立即把焦点交还给新输入框：原先延时 30ms，连续快速输入时这几个字会打在已被销毁的旧框上而丢失
    const n = U.$('.day-quick[data-date="' + d + '"]');
    if (n) n.focus();
  }

  /* --- 渲染 --- */
  function computeOverdue() {
    const today = U.today();
    return DB.data.todos.filter(t => {
      if (t.status !== 'pending') return false;     // 仅待处理才算遗留；blocked/done 不再显示
      const r = U.recurRuleOf(t.repeat, t.date);
      if (r && r.type !== 'never') return false;    // 重复任务不进遗留
      return t.date < today;
    });
  }
  /* 清理旧事项：列「今天以前 / 还没打勾 / 非重复」的一次性事项。
     含被「拉到今天」或「忽略」后留在旧日期上的 blocked 记录——它们仍会在日历上画点，
     往往是「昨天没有遗留、日历却好几天都有点」的真正来源。
     默认一条不勾，支持逐条挑或一键全选；确认后逐条走 DB.removeRecord 登记墓碑，
     防止云同步后又被拉回来。重复任务、已完成、今天的、日程、模板本身都不碰。 */
  function openCleanupPast() {
    const today = U.today();
    const list = DB.data.todos.filter(t => {
      if (!t || t.date >= today) return false;
      if (t.status !== 'pending' && t.status !== 'blocked') return false;
      const r = U.recurRuleOf(t.repeat, t.date);
      if (r && r.type !== 'never') return false;
      return !isDoneOnDay(t, t.date);
    }).sort((a, b) => b.date.localeCompare(a.date) || (a.order || 0) - (b.order || 0));
    if (!list.length) { U.toast('没有需要清理的旧事项', 'warn'); return; }
    const groups = [];
    list.forEach(t => {
      let g = groups.find(x => x.date === t.date);
      if (!g) { g = { date: t.date, items: [] }; groups.push(g); }
      g.items.push(t);
    });
    const body = `<div class="cl-wrap">
      <div class="cl-bar">
        <span class="cl-count" id="clCount">共 ${list.length} 条，已选 0 条</span>
        <div style="display:flex;gap:6px">
          <button class="btn btn-sm btn-ghost" data-cl="all">全选</button>
          <button class="btn btn-sm btn-ghost" data-cl="none">全不选</button>
        </div>
      </div>
      <div class="cl-list">${groups.map(g => `
        <div class="cl-day">
          <div class="cl-day-h"><span>${U.cnDate(g.date)} ${U.wdName(g.date)}</span><span>${g.items.length} 条</span></div>
          ${g.items.map(t => `<label class="cl-row">
            <input type="checkbox" class="cl-chk" value="${U.esc(t.id)}">
            <span class="cl-txt">${U.esc(t.title)}</span>
            ${t.time ? `<span class="cl-time">${U.esc(t.time)}</span>` : ''}
          </label>`).join('')}
        </div>`).join('')}</div>
    </div>`;
    const m = U.modal({
      title: '清理旧事项', body, okText: '删除选中', wide: true,
      onOk: b => {
        const checked = Array.from(b.querySelectorAll('.cl-chk:checked')).map(c => c.value);
        if (!checked.length) { U.toast('先勾上要删的事项', 'warn'); return false; }
        const set = new Set(checked);
        list.filter(t => set.has(t.id)).forEach(t => DB.removeRecord('todos', t.id));
        render(); App.refreshBadge();
        U.toast(`已清理 ${checked.length} 条旧事项`, 'ok');
      }
    });
    const upd = () => {
      const n = m.body.querySelectorAll('.cl-chk:checked').length;
      const c = m.body.querySelector('#clCount');
      if (c) c.textContent = `共 ${list.length} 条，已选 ${n} 条`;
      const ok = m.mask.querySelector('[data-ok]');
      if (ok) ok.textContent = n ? `删除选中 ${n} 条` : '删除选中';
    };
    m.body.addEventListener('change', upd);
    m.body.querySelectorAll('[data-cl]').forEach(btn => btn.onclick = () => {
      const on = btn.dataset.cl === 'all';
      m.body.querySelectorAll('.cl-chk').forEach(c => { c.checked = on; });
      upd();
    });
    upd();
  }
  /* 每日模板库：单条模板 chip（支持批量删除选择模式） */
  function tplChipHTML(tpl, selMode, selected) {
    const color = 'var(--ink-3)';   // 优先级分类已改为可选：模板卡圆点统一中性灰
    // 模板卡只显示标题（有标签时附带标签），不再标注重复天数，保持列表干净
    if (selMode) {
      return `<div class="tpl-chip sel" data-tpl="${tpl.id}" data-act="tplToggle" role="button" tabindex="0">
        <span class="tpl-check ${selected ? 'on' : ''}">${selected ? '✓' : ''}</span>
        <span class="pdot" style="background:${color}"></span>
        <div style="flex:1;min-width:0">
          <div style="font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${U.esc(tpl.title)}</div>
          ${tpl.tag ? `<span class="tag gray" style="margin-top:3px">${U.esc(tpl.tag)}</span>` : ''}
        </div>
      </div>`;
    }
    return `<div class="tpl-chip" data-tpl="${tpl.id}">
      <span class="pdot" style="background:${color}"></span>
      <div style="flex:1;min-width:0">
        <div style="font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${U.esc(tpl.title)}</div>
        ${tpl.tag ? `<span class="tag gray" style="margin-top:3px">${U.esc(tpl.tag)}</span>` : ''}
      </div>
      <button class="btn btn-icon" data-act="tplUp" title="上移">↑</button>
      <button class="btn btn-icon" data-act="tplDown" title="下移">↓</button>
      <button class="btn btn-icon" data-act="useTpl" title="导入这条"><svg class="ico"><use href="#i-plus"/></svg></button>
      <button class="btn btn-icon" data-act="editTpl" title="编辑"><svg class="ico"><use href="#i-edit"/></svg></button>
      <button class="btn btn-icon" data-act="delTpl" title="删除"><svg class="ico"><use href="#i-trash"/></svg></button>
    </div>`;
  }

  const sortTemplates = () => {
    const arr = (DB.data.templates || []).slice();
    arr.sort((a, b) => (a.order || 0) - (b.order || 0));
    return arr;
  };

  /* 每日模板库：批量删除操作条 */
  function tplBatchBarHTML() {
    const total = DB.data.templates.length;
    const n = tplSel.size;
    return `<div class="tpl-batch-bar">
      <button class="btn btn-sm btn-ghost" data-act="tplSelAll">${n === total && total ? '取消全选' : '全选'}</button>
      <span class="tpl-sel-count">已选 ${n} 项</span>
      <button class="btn btn-sm btn-danger" data-act="tplDelSel" ${n ? '' : 'disabled'}>删除选中</button>
      <button class="btn btn-sm btn-ghost" data-act="tplSelCancel">退出</button>
    </div>`;
  }

  function buildRightColHTML(isM) {
    if (isM) return '';
    lastTemplates = sortTemplates();
    return `<div style="display:flex;flex-direction:column;gap:16px">
        <div class="card">
          <div class="card-h"><h3>每日模板库</h3>
            <div class="ch-acts">
              <button class="btn btn-icon ${tplSelMode ? 'on' : ''}" data-act="tplBatch" title="${tplSelMode ? '退出批量删除' : '批量删除'}"><svg class="ico"><use href="#i-check"/></svg></button>
              <button class="btn btn-icon" data-act="addTpl" title="新增模板"><svg class="ico"><use href="#i-plus"/></svg></button>
            </div>
          </div>
          <button class="btn btn-primary" style="width:100%;justify-content:center;margin-bottom:11px" data-act="importAll">
            一键导入全部到${curDate === U.today() ? '今天' : U.cnDate(curDate)}
          </button>
          <div style="display:flex;flex-direction:column;gap:7px">
            ${lastTemplates.length ? lastTemplates.map(tpl => tplChipHTML(tpl, tplSelMode, tplSel.has(tpl.id))).join('') : `<p class="muted" style="font-size:12px">还没有模板，点右上角 + 添加</p>`}
          </div>
          ${tplSelMode ? tplBatchBarHTML() : ''}
        </div>
      </div>`;
  }
  function buildMobileTplHTML(isM) {
    if (!isM) return '';
    lastTemplates = sortTemplates();
    return `      <div class="card">
        <div class="card-h"><h3>每日模板库</h3>
          <div class="ch-acts">
            <button class="btn btn-icon ${tplSelMode ? 'on' : ''}" data-act="tplBatch" title="${tplSelMode ? '退出批量删除' : '批量删除'}"><svg class="ico"><use href="#i-check"/></svg></button>
            <button class="btn btn-icon" data-act="addTpl" title="新增模板"><svg class="ico"><use href="#i-plus"/></svg></button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:7px">
          ${lastTemplates.length ? lastTemplates.map(tpl => tplChipHTML(tpl, tplSelMode, tplSel.has(tpl.id))).join('') : `<p class="muted" style="font-size:12px">还没有模板，点右上角 + 添加</p>`}
        </div>
        ${tplSelMode ? tplBatchBarHTML() : ''}
        <button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:11px" data-act="importAll">一键导入全部模板</button>
      </div>`;
  }

  function render() {
    if (U.isMobile()) { renderMobile(); return; }
    const root = U.$('#view');
    if (!root || App.route !== 'todo') return;
    autoRollAmToPm(curDate);   // 过午搬迁：今天过 12:00 且开了分栏时，上午未完成项沉到下午最前
    const list = ofDate(curDate);
    const sortFn = (a, b) => (b.flag ? 1 : 0) - (a.flag ? 1 : 0)   // 旗标置顶
      || (a.order || 0) - (b.order || 0)                           // 手动排序
      || (a.time || '99:59').localeCompare(b.time || '99:59')
      || a.createdAt - b.createdAt;
    const undone = list.filter(t => t.status !== 'done').sort(sortFn);
    const done = list.filter(t => t.status === 'done').sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
    lastUndone = undone;                                           // 给上下排序用
    const dayMix = dayItems(curDate);                              // 当天日程 + 未完成待办（混排）
    const overdue = computeOverdue();
    const isM = U.isMobile();
    const isToday = curDate === U.today();
    const rightColHTML = buildRightColHTML(isM);

    const mobileTplHTML = buildMobileTplHTML(isM);

    root.innerHTML = `
    <div class="grid todo-view" style="grid-template-columns:minmax(0,1fr) 320px">
      <div style="display:flex;flex-direction:column;gap:16px">

        ${isToday && overdue.length ? `<div class="card" style="border-color:#ffd0d0;background:#fff8f8">
          <div class="card-h"><h3 style="color:#cf5252">遗留未完成 ${overdue.length} 条</h3>
            <div style="display:flex;gap:6px">
              <button class="btn btn-sm btn-ghost" data-act="ignoreOverdue">忽略全部</button>
              <button class="btn btn-sm btn-ghost" data-act="pullOverdue">全部拉到今天</button>
            </div></div>
          <div class="todo-list">${overdue.map(t => overdueRowHTML(t)).join('')}</div>
        </div>` : ''}

        <div class="card">
          <div class="card-h">
            <h3>${isToday ? '今日提醒事项' : U.cnDate(curDate) + ' 提醒事项'}</h3>
            <div style="display:flex;gap:6px;align-items:center">
              <button class="btn btn-icon" data-act="prevDay" title="前一天">&#8249;</button>
              <input type="date" class="input" style="width:150px;padding:5px 8px" id="tdDate" value="${curDate}">
              <button class="btn btn-icon" data-act="nextDay" title="后一天">&#8250;</button>
              ${dayMix.length ? `<label class="split-sw" title="按上午 / 下午分开显示"><input type="checkbox" data-act="toggleSplit" data-day="${curDate}" ${daySplitOn(curDate) ? 'checked' : ''}> 上下午分栏</label>` : ''}
            </div>
          </div>

          ${isM ? '' : `<div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">
            <input class="input" id="quickTitle" style="flex:1;min-width:140px" value="${U.esc(draftGet('quick'))}" placeholder="输入任务后回车，例如：给王妈妈发本周课表（标题｜备注 可带备注）">
            <input type="time" class="input" id="quickTime" style="width:120px" title="可选的具体时间，如 19:00">
            <select class="input" id="quickSlot" style="width:124px" title="归属上午 / 下午；不选则按当前时间（12 点后归下午）">
              <option value="">不选（按时间）</option>
              <option value="am">上午</option>
              <option value="pm">下午</option>
            </select>
            <button class="btn btn-primary" data-act="quickAdd">添加</button>
          </div>`}

          ${(daySplitOn(curDate) && dayMix.length)
            ? splitDayHTML(curDate, dayMix, curDate === U.today() && pastNoon())
            : `<div class="todo-list" data-day="${curDate}" data-slot="all">
            ${dayMix.length ? dayMix.map(it => it.kind === 'event' ? eventRowHTML(it.ref, curDate) : rowHTML(it.ref)).join('')
        : `<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><use href="#i-flower"/></svg>
                 <p>${isM ? '这一天很清爽，点右下角 + 新建一件吧' : '这一天很清爽，从右侧模板一键导入日常提醒吧'}</p></div>`}
          </div>`}

          ${done.length ? `<div class="divider"></div>
            <div class="archive-head" data-act="toggleArch">
              <span class="caret">&#9656;</span> 已完成提醒（${done.length}）
            </div>
            <div class="todo-list" id="archBox" style="display:none">${done.map(t => rowHTML(t)).join('')}</div>` : ''}
        </div>
      </div>

      ${mobileTplHTML}

      ${rightColHTML}
    </div>`;

    bind(root);
  }

  function rowHTML(t, viewDate, showDate) {
    viewDate = viewDate || curDate;
    const st = sInfo(t.status);
    const stu = t.studentId ? DB.student(t.studentId) : null;
    // 重复任务在「当前展示日」被勾掉时（写进 completedDates 而非改 status），也要显示为已勾选态
    const doneOnCur = (t.repeat && t.repeat !== 'never')
      ? (Array.isArray(t.completedDates) && t.completedDates.includes(viewDate))
      : (t.status === 'done');
    const blockedOnCur = (t.repeat && t.repeat !== 'never')
      ? false
      : (t.status === 'blocked');
    const chkIcon = doneOnCur
      ? '<svg viewBox="0 0 24 24" class="ico"><path d="M5 12.5 10 17 19 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
      : blockedOnCur
        ? '<svg viewBox="0 0 24 24" class="ico"><path d="M6 12h12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>'
        : '';
    const chkCls = doneOnCur ? 'done' : (blockedOnCur ? 'blocked' : 'pending');
    // 重复任务勾掉（写进 completedDates）的完成态用绿色语义，而非「未完成」粉色。
    const chkColor = doneOnCur ? 'var(--leaf, #38a169)' : st.color;
    // 注意：「已完成」与「完成于 xx:xx」不再放在这里（原本会在标题下方另起一行 .t-meta），
    // 已改为紧跟标题内联显示（见下方 .t-title），避免已完成事项下面多出一行。
    const metaInner = [
      ((t.status !== 'pending' && t.status !== 'done') ? `<span class="tag" style="background:${st.color}1f;color:${st.color}">${st.name}</span>` : ''),
      (t.tag ? `<span class="tag gray">${U.esc(t.tag)}</span>` : ''),
      (t.flag ? `<span class="tag" style="background:#ffd9d9;color:#cf5252">🚩 标记</span>` : ''),
      (t.autoKey ? `<span class="tag gold">自动生成</span>` : ''),
      (stu ? `<span class="tag sky">${U.esc(DB.studentLabel(stu))}</span>` : ''),
      (() => { const r = U.recurRuleOf(t.repeat, t.date); const d = U.recurDescribe(r); return (d && d !== '不重复') ? `<span class="tag" style="background:#e8f1ff;color:#3a6ea5">🔁 ${U.esc(d)}</span>` : ''; })(),
      (showDate ? `<span class="tag alert">${U.cnDate(t.date)}</span>` : '')
    ].join('');
    return `<div class="todo-item ${doneOnCur ? 'done' : ''} ${blockedOnCur ? 'blocked' : ''}" data-id="${t.id}" data-view="${viewDate}">
      <div class="chk chk-${chkCls}" data-act="toggle" title="${doneOnCur ? '已完成' : (blockedOnCur ? '今日无法完成' : '未完成')}" style="color:#fff;border-color:${chkColor};${doneOnCur || blockedOnCur ? 'background:' + chkColor : ''}">${chkIcon}</div>
      <div class="t-body">
        <div class="t-title">
          ${t.time ? `<span class="t-time">${U.esc(t.time)}</span>` : ''}${U.esc(t.title)}${t.note ? `<span class="t-note"> ${U.esc(t.note)}</span>` : ''}${doneOnCur ? `<span class="t-note" style="color:var(--leaf,#38a169)"> ${U.esc(t.status === 'done' ? st.name : '已完成')}</span>` : ''}${doneOnCur && t.doneAt ? `<span class="t-note"> 完成于 ${new Date(t.doneAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>` : ''}
        </div>
        ${metaInner ? `<div class="t-meta">${metaInner}</div>` : ''}
      </div>
      <div class="t-actions">
        <button class="btn btn-icon" data-act="edit" title="编辑"><svg class="ico"><use href="#i-edit"/></svg></button>
        <button class="btn btn-icon" data-act="del" title="删除"><svg class="ico"><use href="#i-trash"/></svg></button>
      </div>
    </div>`;
  }

  /* ---------- 当天条目混排：日程 + 未完成待办（共用一套顺序，可交叉调序） ----------
     默认日程排在该天待办上方；一旦手动调过序（写入 order），就严格按 order 交叉排列。 */
  function dayItems(d) {
    // 注意：calendar.js 是 const Calendar = ... 声明，顶层 const 不挂 window，
    // 必须用 typeof 判断裸标识符；写 window.Calendar 会恒为 undefined 导致日程一条都不显示。
    const evs = (typeof Calendar !== 'undefined' && Calendar.eventsOf) ? Calendar.eventsOf(d) : [];
    const todos = DB.data.todos.filter(t => {
      if (occursOnDate(t, d)) return true;
      if (t.repeat && t.repeat !== 'never' && Array.isArray(t.completedDates) && t.completedDates.includes(d)) return true;
      return false;
    }).filter(t => !isDoneOnDay(t, d));

    const mk = (kind, ref, ord, time, extra) => Object.assign(
      { kind, ref, ord, time: time || '99:59', createdAt: ref.createdAt || 0 }, extra || {});
    const all = evs.map(e => mk('event', e, (typeof e.order === 'number') ? e.order : null,
      e.allDay ? '00:00' : (e.startTime || '00:00')))
      .concat(todos.map(t => mk('todo', t, (typeof t.order === 'number') ? t.order : null,
        t.time || '99:59', { flag: t.flag ? 1 : 0 })));

    all.sort((a, b) => {
      const oa = a.ord, ob = b.ord;
      if (oa !== null && ob !== null) return oa - ob;            // 都手动排过序：按 order
      if (oa !== null && ob === null) return -1;                 // 排过序的靠前
      if (oa === null && ob !== null) return 1;
      if (a.kind !== b.kind) return a.kind === 'event' ? -1 : 1; // 默认：日程在上
      if (a.kind === 'todo' && (b.flag - a.flag)) return b.flag - a.flag;
      return a.time.localeCompare(b.time) || a.createdAt - b.createdAt;
    });
    return all;
  }

  /* 待办页里的日程行：左侧用日历同色条（日程无完成态，不做勾选框），点击打开日程编辑弹窗 */
  function eventRowHTML(e, viewDate) {
    const c = (typeof Calendar !== 'undefined' && Calendar.eventColor) ? Calendar.eventColor(e.calendar) : '#ff8fb3';
    const timeText = e.allDay ? '全天' : `${e.startTime || '--:--'}${e.endTime ? ' — ' + e.endTime : ''}`;
    return `<div class="todo-item ev-item" data-eid="${e.id}" data-view="${viewDate}">
      <div class="ev-bar" style="background:${c}"></div>
      <div class="t-body" data-act="editEvent" title="点击编辑这条日程">
        <div class="t-title"><span class="t-time">${U.esc(timeText)}</span>${U.esc(e.title)}${e.location ? `<span class="t-note"> 📍${U.esc(e.location)}</span>` : ''}</div>
      </div>
    </div>`;
  }

  /* 遗留卡片专用行：每条可单独「拉到今天 / 忽略 / 删除」，不再强制批量拉到今天 */
  function overdueRowHTML(t) {
    const stu = t.studentId ? DB.student(t.studentId) : null;
    return `<div class="todo-item overdue" data-id="${t.id}">
      <div class="t-body">
        <div class="t-title">${U.esc(t.title)}${t.note ? `<span class="t-note"> ${U.esc(t.note)}</span>` : ''}</div>
        <div class="t-meta">
          ${t.tag ? `<span class="tag gray">${U.esc(t.tag)}</span>` : ''}
          ${stu ? `<span class="tag sky">${U.esc(DB.studentLabel(stu))}</span>` : ''}
          <span class="tag alert">${U.cnDate(t.date)}</span>
        </div>
      </div>
      <div class="t-actions">
        <button class="btn btn-sm btn-ghost" data-act="pullOne" title="拉到今天">拉到今天</button>
        <button class="btn btn-sm btn-ghost" data-act="ignoreOne" title="忽略">忽略</button>
        <button class="btn btn-icon" data-act="del" title="删除"><svg class="ico"><use href="#i-trash"/></svg></button>
      </div>
    </div>`;
  }

  /* 移动端（≤820px）：以 curDate 为起点展示连续 7 天，每天一个分组；行内回车新增；支持跳到任意一天 */
  function renderMobile() {
    const root = U.$('#view');
    if (!root || App.route !== 'todo') return;
    const today = U.today();
    const isToday = curDate === today;
    const days = Array.from({ length: 7 }, (_, i) => U.addDays(curDate, i));
    ensureTemplateInstances(days);                 // 把可见 7 天里符合规则的模板自动展开成待办
    autoRollAmToPm(today);                         // 过午搬迁：仅今天，上午未完成项沉到下午最前
    const overdue = isToday ? computeOverdue() : [];

    const groupsHTML = days.map(d => {
      const isDayToday = d === today;
      const dayTodos = DB.data.todos.filter(t => {
        if (occursOnDate(t, d)) return true;
        // 已完成（含重复任务当天被勾掉）也显示在该日下，便于回看
        if (t.repeat && t.repeat !== 'never' && Array.isArray(t.completedDates) && t.completedDates.includes(d)) return true;
        return false;
      });
      const done = dayTodos.filter(t => isDoneOnDay(t, d)).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
      const mixed = dayItems(d);                       // 当天日程 + 未完成待办（混排，日程默认在上）
      const splitOn = daySplitOn(d) && mixed.length > 0;   // 该天按上午 / 下午分栏（默认分、可逐天关）；当天无事项时不走分栏
      const itemsHTML = splitOn
        ? splitDayHTML(d, mixed, d === today && pastNoon())
        : `<div class="todo-list" data-day="${d}" data-slot="all">${mixed.map(it => it.kind === 'event' ? eventRowHTML(it.ref, d) : rowHTML(it.ref, d, false)).join('')}</div>`;
      // 与桌面端一致：已完成的收进当天「已完成(n)」折叠区，默认收起，点标题行才展开
      const doneHTML = done.length
        ? `<div class="divider"></div>
           <div class="archive-head" data-act="toggleArch"><span class="caret">&#9656;</span> 已完成（${done.length}）</div>
           <div class="todo-list" style="display:none">${done.map(t => rowHTML(t, d, false)).join('')}</div>`
        : '';
      const header = `${U.cnDate(d)} <span class="wd">${U.wdName(d)}</span>${isDayToday ? '<span class="tag today-pill">今天</span>' : ''}`;
      return `<section class="day-group${isDayToday ? ' today' : ''}${quickOpenDay === d ? ' quick-open' : ''}">
        <div class="day-h">${header}${mixed.length ? `<label class="split-sw" title="按上午 / 下午分开显示"><input type="checkbox" data-act="toggleSplit" data-day="${d}" ${splitOn ? 'checked' : ''}> 上下午分栏</label>` : ''}</div>
        ${itemsHTML}
        ${doneHTML}
        <input class="input day-quick" data-date="${d}" value="${U.esc(draftGet('day:' + d))}" placeholder="添加事项，回车确认（标题｜备注）">
      </section>`;
    }).join('');

    root.innerHTML = `
    <div class="todo-mobile">
      <div class="todo-mbar">
        <div class="todo-mbar-top">
          <h3>${isToday ? '今日提醒事项' : U.cnDate(curDate) + ' 起'}</h3>
          <button class="btn btn-icon" data-act="openStats" title="查找统计"><svg class="ico"><use href="#i-search"/></svg></button>
        </div>
        <div class="todo-mbar-date">
          <button class="navbtn" data-act="prevDay" title="前一天">&#8249;</button>
          <input type="date" class="input" id="tdDate" value="${curDate}">
          <button class="navbtn" data-act="nextDay" title="后一天">&#8250;</button>
          ${isToday ? '' : '<button class="go-today" data-act="backToday">今天</button>'}
        </div>
      </div>

      ${overdue.length ? `<div class="card" style="border-color:#ffd0d0;background:#fff8f8">
        <div class="card-h"><h3 style="color:#cf5252">遗留未完成 ${overdue.length} 条</h3>
          <div style="display:flex;gap:6px">
            <button class="btn btn-sm btn-ghost" data-act="ignoreOverdue">忽略全部</button>
            <button class="btn btn-sm btn-ghost" data-act="pullOverdue">全部拉到今天</button>
          </div></div>
        <div class="todo-list">${overdue.map(t => overdueRowHTML(t)).join('')}</div>
      </div>` : ''}

      ${groupsHTML}
      ${buildMobileTplHTML(true)}
    </div>`;

    bind(root);   // 复用桌面端绑定（含 #tdDate、所有 data-act 的 switch）
    // 行内回车新增：备忘录式，不弹窗
    root.querySelectorAll('.day-quick').forEach(inp => {
      inp.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const d = inp.dataset.date, val = inp.value;
        if (!val.trim()) { U.toast('还没输入内容，输入后再按回车', 'warn'); return; }
        inp.value = '';                       // 先清掉输入框，避免重建前残留
        draftSet('day:' + d, '');
        quickAddDay(d, val);                  // 内部已立即把焦点交还新输入框
      });
    });
  }

  /* 切换一条待办的完成状态：点勾选框、点行任意处，共用同一套逻辑 */
  function toggleTodo(t, item) {
    if (!t) return;
    const vd = item && item.dataset.view ? item.dataset.view : curDate; // 当前事项所属视图日期（移动端为所在天）
    const rule = U.recurRuleOf(t.repeat, t.date);
    // 仅「真正重复」的任务(type!=='never' 且当前展示日确为发生日)才走「按日期单独勾选」分支；
    // 非重复任务(never)必须改 status，否则在到期日当天点击时只写 completedDates、
    // 而渲染/未读数都按 status 判定，导致对勾不显示、未读数不减。
    if (rule.type !== 'never' && U.recurOccursOn(vd, rule)) {
      // 重复任务：按「被点击的那一天」单独勾选完成。
      // 注意必须用 vd（该行所属日期）而不是 curDate：手机端 7 日视图一次显示 7 天，
      // 点明天分组里的那条若记成今天完成，今天分组里那条就会凭空消失（v2.14.3 修复）。
      // 电脑端只显示一天，vd 恒等于 curDate，行为不变。
      t.completedDates = Array.isArray(t.completedDates) ? t.completedDates : [];
      const i = t.completedDates.indexOf(vd);
      if (i >= 0) { t.completedDates.splice(i, 1); t.doneAt = null; U.toast('已恢复为未完成'); }
      else { t.completedDates.push(vd); t.doneAt = Date.now(); U.toast('完成一件，很好'); }
    } else {
      t.status = cycle(t.status);
      t.doneAt = t.status === 'done' ? Date.now() : (t.status === 'pending' ? null : t.doneAt);
      if (t.status === 'done') U.toast('完成一件，很好');
    }
    t._mt = Date.now();   // 关键：打勾/取消打勾都要刷新修改时间，否则平板下载同步时判定旧数据更新、会把完成状态打回去
    DB.save(); render(); App.refreshBadge();
  }

  /* 输入草稿委托：输入框每次 render 都会重建，用冒泡的 input 事件在根节点上统一记录。
     root(#view) 本身不变，必须先 remove 再 add，避免多次 render 累积监听。 */
  function onInputDraft(e) {
    const el = e.target;
    if (!el || !el.classList) return;
    if (el.id === 'quickTitle') draftSet('quick', el.value);
    else if (el.classList.contains('day-quick') && el.dataset.date) draftSet('day:' + el.dataset.date, el.value);
  }
  function bind(root) {
    root.removeEventListener('input', onInputDraft);
    root.addEventListener('input', onInputDraft);
    U.$('#tdDate', root).onchange = e => { curDate = e.target.value; render(); };

    U.rebind(root, 'todo', e => {
      const btn0 = e.target.closest('[data-act]');
      // 点行任意处即可打勾：编辑 / 删除 / 拖拽手柄都有自己的 data-act，不会被这里截获；
      // 日程行（data-eid）没有完成态，保持「点行=编辑日程」。
      if (!btn0) {
        if (_suppressClickUntil > Date.now()) return;   // 刚拖拽完：屏蔽这次 click，避免误触打勾 / 编辑
        const rowEl = e.target.closest('.todo-item');
        if (rowEl && rowEl.dataset.id && !rowEl.dataset.eid) {
          const rowTodo = DB.data.todos.find(x => x.id === rowEl.dataset.id);
          if (rowTodo) toggleTodo(rowTodo, rowEl);
          return;
        }
        if (rowEl) return;                              // 点在日程行上：不当作「添加事项」
        if (e.target.closest('.split-sw') || e.target.classList.contains('day-quick')) return;
        // 手机端：每天「添加事项…」输入框默认收起，点当天卡片（或日期头）空白处展开并聚焦；
        // 再点一下同一处收起（v2.18.7 用户要求「能再点回去隐藏」）。
        const grp = e.target.closest('.day-group');
        if (grp) {
          const inp = grp.querySelector('.day-quick');
          if (inp) {
            if (grp.classList.contains('quick-open')) {
              grp.classList.remove('quick-open');
              if (quickOpenDay === (inp.dataset.date || '')) quickOpenDay = '';
              try { inp.blur(); } catch (_) {}
            } else {
              // 一次只展开一天：先把其它天已展开的输入框收起
              U.$$('.day-group.quick-open').forEach(g => g.classList.remove('quick-open'));
              quickOpenDay = inp.dataset.date || '';
              grp.classList.add('quick-open');
              setTimeout(() => { try { inp.focus(); } catch (_) {} }, 0);
            }
          }
        }
        return;
      }
      const btn = btn0;
      const act = btn.dataset.act;
      const item = btn.closest('.todo-item');
      const tid = item && item.dataset.id;
      const t = tid && DB.data.todos.find(x => x.id === tid);
      const tplEl = btn.closest('[data-tpl]');
      const tpl = tplEl && DB.data.templates.find(x => x.id === tplEl.dataset.tpl);

      switch (act) {
        case 'toggleSplit': {
          // 日期行右侧的「上下午分栏」开关：checkbox 的勾选态浏览器已切好，按当前值存即可
          const d = btn.dataset.day;
          if (d) { setDaySplit(d, !!btn.checked); render(); }
          break;
        }
        case 'prevDay': curDate = U.addDays(curDate, -1); render(); break;
        case 'nextDay': curDate = U.addDays(curDate, 1); render(); break;
        case 'openStats': if (window.Stats) window.Stats.open(); break;
        case 'backToday': curDate = U.today(); render(); break;
        case 'quickAdd': doQuickAdd(root); break;
        case 'toggle': toggleTodo(t, item); break;
        case 'edit': editTodo(t); break;
        case 'del': {
          if (t && t.tplId) {
            // 实例本身不携带 repeat 字段，需回查所属模板是否带重复规则，才能正确识别「重复模板实例」
            const tplDef = DB.data.templates.find(x => x.id === t.tplId);
            const tplRepeat = tplDef && tplDef.repeat;
            const isRecurringTpl = !!(tplRepeat && tplRepeat !== 'never');
            if (isRecurringTpl) {
              // 重复模板自动生成的实例：删除=仅跳过这一天，不影响其他天（记到模板排除日，避免下次渲染重生）
              DB.data.skippedTemplateDays = Array.isArray(DB.data.skippedTemplateDays) ? DB.data.skippedTemplateDays : [];
              if (!DB.data.skippedTemplateDays.some(s => s.tplId === t.tplId && s.date === t.date)) {
                DB.data.skippedTemplateDays.push({ tplId: t.tplId, date: t.date });
              }
              DB.removeRecord('todos', tid);
              DB.save(); render(); App.refreshBadge(); U.toast('已删除该天，不影响其他天');
              break;
            }
          }
          DB.removeRecord('todos', tid); DB.save(); render(); App.refreshBadge();
          break;
        }
        case 'editEvent': {
          // 待办页里点日程：直接打开日历的日程编辑弹窗，保存后回到待办页刷新
          const eid = item && item.dataset.eid;
          const ev = eid && DB.data.events.find(x => x.id === eid);
          if (ev && typeof Calendar !== 'undefined') Calendar.editEvent(ev, () => render());
          break;
        }
        case 'pullOne': {
          // 单条遗留：「拉到今天」——保留原任务（标为今日无法完成），克隆一条新的到今天
          if (!t || t.status !== 'pending') break;
          const r = U.recurRuleOf(t.repeat, t.date);
          if (r && r.type !== 'never') break;          // 重复任务以 repeat 为锚点，不拉
          const today = U.today();
          if (t.date >= today) break;
          // 克隆新任务到今天
          const clone = Object.assign({}, t, {
            id: U.uid('td'),
            date: today,
            status: 'pending',
            order: Date.now(),
            createdAt: Date.now(),
            doneAt: null,
            completedDates: []
          });
          // 关键：克隆体是「今天的一次性任务」，不能再带模板实例标记 tplId。
          // 否则当这条模板「今天那一档」早先被删过/拖走过（skippedTemplateDays 里留着
          // {tplId, 今天}），克隆体会被 cleanupSkippedInstances 判定为「该跳过的模板实例」
          // 直接删掉——表现为「点了拉到今天，这条却不见了」（v2.14.3 修复）。
          delete clone.tplId;
          t.status = 'blocked';                         // 原任务保留在原日期，标记为已处理
          DB.data.todos.push(clone);
          DB.save(); render(); App.refreshBadge(); U.toast('已拉到今天');
          break;
        }
        case 'ignoreOne':
          // 单条遗留：「忽略」——标记为今日无法完成，不再出现于遗留卡片
          if (t && t.status !== 'done') { t.status = 'blocked'; DB.save(); render(); App.refreshBadge(); U.toast('已标记今日无法完成'); }
          break;
        case 'pullOverdue': {
          // 批量拉到今天：保留原任务（标 blocked），为每条非重复遗留克隆一条今天的新任务
          const today = U.today();
          let n = 0;
          DB.data.todos.forEach(x => {
            if (x.status !== 'pending') return;
            const r = U.recurRuleOf(x.repeat, x.date);
            if (r && r.type !== 'never') return;
            if (x.date >= today) return;
            const clone = Object.assign({}, x, {
              id: U.uid('td'),
              date: today,
              status: 'pending',
              order: Date.now() + n,
              createdAt: Date.now(),
              doneAt: null,
              completedDates: []
            });
            // 同 pullOne：克隆体不能再带 tplId，否则会被当成「该跳过的模板实例」清掉
            delete clone.tplId;
            DB.data.todos.push(clone);
            x.status = 'blocked';
            n++;
          });
          DB.save(); curDate = today; render(); U.toast(`已拉 ${n} 条到今天`);
          break;
        }
        case 'cleanupPast': openCleanupPast(); break;
        case 'ignoreOverdue': {
          // 一键忽略全部遗留：批量标记为今日无法完成（带确认，防止误点）
          const before = computeOverdue().length;
          if (!before) break;
          U.confirm(`忽略全部 ${before} 条遗留未完成？它们会被标记为今日无法完成`, () => {
            DB.data.todos.forEach(x => {
              if (x.status !== 'pending') return;
              const r = U.recurRuleOf(x.repeat, x.date);
              if (r && r.type !== 'never') return;
              if (x.date < U.today()) x.status = 'blocked';
            });
            DB.save(); render(); App.refreshBadge(); U.toast(`已标记 ${before} 条今日无法完成`, 'ok');
          }, '忽略');
          break;
        }
        case 'toggleArch': {
          // 手机端每天各有一个「已完成」折叠区，id 会重复，不能再用 #archBox 全局查找；
          // 统一改为「取紧跟在标题行后面的那个列表」，桌面端与手机端都适用。
          const box = (btn.nextElementSibling && btn.nextElementSibling.classList.contains('todo-list'))
            ? btn.nextElementSibling
            : U.$('#archBox', root);
          if (!box) break;
          const open = box.style.display === 'none';
          box.style.display = open ? 'flex' : 'none'; btn.classList.toggle('open', open); break;
        }
        case 'importAll': importTemplates(); break;
        case 'useTpl': importTemplates([tpl.id]); break;
        case 'editTpl': editTpl(tpl); break;
        case 'delTpl':
          U.confirm(`删除模板「${tpl.title}」？`, (withFuture) => {
            DB.removeRecord('templates', tpl.id);
            const n = withFuture ? removeTplFutureItems([tpl.id]) : 0;
            DB.save(); render();
            U.toast(n ? `已删除模板及 ${n} 条未来事项` : '已删除模板', 'ok');
          }, '删除', { checkbox: '同时删除今天及以后由它生成的、未完成的事项' });
          break;
        case 'addTpl': editTpl(null); break;
        /* ---- 每日模板库：批量删除 ---- */
        case 'tplBatch': tplSelMode = !tplSelMode; if (!tplSelMode) tplSel.clear(); render(); break;
        case 'tplToggle': {
          const id = btn.closest('[data-tpl]').dataset.tpl;
          if (tplSel.has(id)) tplSel.delete(id); else tplSel.add(id);
          render(); break;
        }
        case 'tplSelAll': {
          if (tplSel.size === DB.data.templates.length) tplSel.clear();
          else DB.data.templates.forEach(t => tplSel.add(t.id));
          render(); break;
        }
        case 'tplSelCancel': tplSelMode = false; tplSel.clear(); render(); break;
        case 'tplDelSel': {
          const ids = [...tplSel];
          if (!ids.length) break;
          U.confirm(`确定删除选中的 ${ids.length} 个模板？删除会跨端同步到其他设备`, (withFuture) => {
            ids.forEach(id => DB.removeRecord('templates', id));
            const n = withFuture ? removeTplFutureItems(ids) : 0;
            DB.save();
            tplSel.clear(); tplSelMode = false;
            render();
            U.toast(n ? `已删除 ${ids.length} 个模板及 ${n} 条未来事项` : `已删除 ${ids.length} 个模板`, 'ok');
          }, '删除', { checkbox: '同时删除这些模板今天及以后生成的、未完成的事项' });
          break;
        }
        case 'tplUp':
        case 'tplDown': {
          const ids = lastTemplates.map(x => x.id);
          const idx = ids.indexOf(tpl.id);
          if (idx < 0) break;
          const swap = act === 'tplUp' ? idx - 1 : idx + 1;
          if (swap < 0 || swap >= ids.length) break;
          [ids[idx], ids[swap]] = [ids[swap], ids[idx]];
          ids.forEach((id, i) => {
            const x = DB.data.templates.find(z => z.id === id);
            if (x) x.order = (i + 1) * 1000;
          });
          DB.save(); render();
          break;
        }
      }
    });

    const quickTitle = U.$('#quickTitle', root);
    if (quickTitle) quickTitle.addEventListener('keydown', e => { if (e.key === 'Enter') doQuickAdd(root); });
    bindDrag(root);
  }

  /* ---------- 拖拽排序（鼠标 + 触屏通用，Pointer Events）----------
     仅在「未完成」列表里给每行加一个拖拽手柄（置于行尾最右）；从手柄按下并移动才开始拖，
     不干扰勾选框点击、编辑/删除按钮，也不触发页面滚动。落下后按最终 DOM 顺序重写
     该天每条记录的 order + _mt（持久化，跨端同步不变）。 */
  function bindDrag(root) {
    if (!root._dragBound) {
      root.addEventListener('pointerdown', onDragPointerDown);
      root._dragBound = true;
    }
    // 给当天「未完成」列表里的每行插入手柄；已完成/遗留列表不加
    root.querySelectorAll('.todo-list').forEach(listEl => {
      if (listEl.id === 'archBox') return;
      if (listEl.style.display === 'none') return;                          // 移动端「已完成」折叠区
      if (listEl.previousElementSibling && listEl.previousElementSibling.classList.contains('archive-head')) return; // 桌面端已完成区
      Array.prototype.forEach.call(listEl.children, el => {
        if (!el.classList || !el.classList.contains('todo-item')) return;
        if (!el.hasAttribute('data-view')) return;                         // 仅当天发生的事项（排除遗留卡片）
        if (el.querySelector(':scope > .drag-handle')) return;
        const h = document.createElement('span');
        h.className = 'drag-handle';
        h.title = '拖动排序（也可长按本条拖动）';
        h.setAttribute('aria-label', '拖动排序');
        h.innerHTML = '<svg viewBox="0 0 24 24" class="grip"><circle cx="9" cy="6" r="1.7"/><circle cx="15" cy="6" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="18" r="1.7"/><circle cx="15" cy="18" r="1.7"/></svg>';
        h.addEventListener('click', e => e.stopPropagation());             // 防止误触冒泡到 rebind 的 click 委托
        el.appendChild(h);                                                // 手柄置于行尾（最右），与操作按钮分离
      });
    });
  }

  let _drag = null, _dragRaf = 0, _dragPt = null;
  let _suppressClickUntil = 0;                 // 拖拽结束后一小段时间内屏蔽 click（防止松手误触打勾 / 编辑）
  const LONGPRESS_MS = 220;                    // 长按起拖的按住时长
  let _lpTimer = 0, _lpItem = null, _lpStart = null;

  /* 起拖前的公共准备：记录起始状态 + 抢占指针 + 挂 move/up 监听 */
  function beginDragSetup(item, e) {
    const list = item.closest('.todo-list');
    if (!list || list.id === 'archBox' || list.style.display === 'none') return;
    if (!item.hasAttribute('data-view')) return;
    const rect = item.getBoundingClientRect();
    _drag = { item, list, pid: e.pointerId,
      startX: e.clientX, startY: e.clientY,
      offX: e.clientX - rect.left, offY: e.clientY - rect.top,
      moved: false, crossOk: false, ghost: null, rects: null, zones: null, w: rect.width,
      homeDay: item.dataset.view || '', isEvent: !!item.dataset.eid, dirty: false };
    try { item.setPointerCapture(e.pointerId); } catch (_) {}
    window.addEventListener('pointermove', onDragPointerMove);
    window.addEventListener('pointerup', onDragPointerEnd);
    window.addEventListener('pointercancel', onDragPointerEnd);
  }
  /* 正式「抬起」进入拖拽态：生成跟随指针的影子，并量一次布局（读一次，下面只写不读） */
  function liftGhost() {
    if (!_drag || _drag.moved) return;
    _drag.moved = true;
    const g = _drag.item.cloneNode(true);
    g.classList.add('drag-ghost');
    g.style.width = _drag.w + 'px';
    g.style.left = '0px'; g.style.top = '0px';
    // 关键：抬起瞬间就把影子摆到「事项原位置」。影子的定位基准是 (startX-offX, startY-offY)，
    // 恰好事项的 left/top。若少了这一句，影子会以 left/top=0 一直挂在屏幕左上角，
    // 直到第一次 pointermove 才归位——长按起拖时「按住还没挪」的这几百毫秒里，
    // 用户看到的就是「我按住的那条一下子跑到最上面了」（v2.14.2 修复）。
    g.style.transform = 'translate3d(' + (_drag.startX - _drag.offX) + 'px,' + (_drag.startY - _drag.offY) + 'px,0)';
    document.body.appendChild(g);
    _drag.ghost = g;
    _drag.item.classList.add('dragging');
    revealEmptySplitZones();
    measureDropZones(); measureDragRects();
    _drag.dirty = false;
  }
  function onDragPointerDown(e) {
    if (_drag) return;                                   // 已在拖拽中，忽略新手势
    if (e.button !== undefined && e.button !== 0) return; // 仅主键
    // ① 抓住行尾手柄：立即进入待拖（位移过 4px 即抬起）
    const handle = e.target.closest('.drag-handle');
    if (handle) {
      const item = handle.closest('.todo-item');
      if (item && item.hasAttribute('data-view')) { e.preventDefault(); beginDragSetup(item, e); }
      return;
    }
    // ② 长按事项行任意处起拖（避开勾选框 / 编辑 / 删除 / 有 data-act 的区域 / 日程行）——
    //    符合「按住这条直接挪」的直觉，不必非得瞄准行尾小图标。未触发长按则仍是普通点击（打勾）。
    const item = e.target.closest('.todo-item');
    if (!item || !item.hasAttribute('data-view') || item.dataset.eid) return;
    if (e.target.closest('.chk, .btn, [data-act]')) return;
    if (e.pointerType === 'mouse') e.preventDefault();   // 桌面：避免长按选中文字；触屏不拦，保留滚动
    // 不 preventDefault（触屏）：长按未触发时仍可正常滚动页面
    _lpItem = item;
    _lpStart = { x: e.clientX, y: e.clientY, pid: e.pointerId };
    clearTimeout(_lpTimer);
    _lpTimer = setTimeout(onLongPressFire, LONGPRESS_MS);
    window.addEventListener('pointermove', onLongPressMove);
    window.addEventListener('pointerup', onLongPressUp);
    window.addEventListener('pointercancel', onLongPressUp);
  }
  function removeLongPressListeners() {
    window.removeEventListener('pointermove', onLongPressMove);
    window.removeEventListener('pointerup', onLongPressUp);
    window.removeEventListener('pointercancel', onLongPressUp);
  }
  function cancelLongPress() {
    clearTimeout(_lpTimer); _lpTimer = 0;
    removeLongPressListeners();
    _lpItem = null; _lpStart = null;
  }
  // 长按监听期间手指挪动超过 ~10px：判定为用户想滚动 / 只是点一下，取消长按
  function onLongPressMove(e) {
    if (!_lpItem || !_lpStart) return;
    const dx = e.clientX - _lpStart.x, dy = e.clientY - _lpStart.y;
    if (dx * dx + dy * dy > 100) cancelLongPress();
  }
  // 长按计时到点：正式起拖（无需再等位移，长按本身即是「确认」）
  function onLongPressFire() {
    if (!_lpItem) return;
    const item = _lpItem, st = _lpStart;
    cancelLongPress();
    try { item.style.touchAction = 'none'; } catch (_) {}   // 起拖后禁止触摸滚动抢走手势
    beginDragSetup(item, { clientX: st.x, clientY: st.y, pointerId: st.pid });
    liftGhost();
  }
  function onLongPressUp() { cancelLongPress(); }           // 抬手早于长按 → 当作普通点击，交给 click 打勾
  /* 性能优化：pointermove 在手机上可高达 100+ 次/秒，若每次都读 getBoundingClientRect
     会反复强制同步布局（layout thrashing）造成卡顿。这里每帧只处理一次（rAF 节流），
     并且把各行位置缓存起来——只有真正发生插入、DOM 顺序变了才重新量一次。 */
  function onDragPointerMove(e) {
    if (!_drag) return;
    _dragPt = { x: e.clientX, y: e.clientY };
    if (_dragRaf) return;
    _dragRaf = requestAnimationFrame(() => { _dragRaf = 0; applyDragMove(); });
  }
  function applyDragMove() {
    const p = _dragPt;
    if (!_drag || !p) return;
    const dx = p.x - _drag.startX, dy = p.y - _drag.startY;
    if (!_drag.moved) {
      if (dx * dx + dy * dy < 16) return;                                 // 启动阈值 ~4px，跟手
      // 首帧位移就已超过 20px：用户一上来就是大幅度拖拽，直接允许跨栏 / 跨天；
      // 首帧小位移（贴边微移）则先在本栏内跟手，等确认真拖拽（后续超过 20px）才允许跨。
      _drag.crossOk = dx * dx + dy * dy > 400;
      liftGhost();                                                        // 抬起：建影子 + 量一次布局
    } else if (!_drag.crossOk && dx * dx + dy * dy > 400) {
      _drag.crossOk = true;                                               // 位移超 20px：确认真拖拽，解除贴边误触保护
    }
    // ghost 用 transform 移动：只走合成层，不触发重排
    _drag.ghost.style.transform = 'translate3d(' + (p.x - _drag.offX) + 'px,' + (p.y - _drag.offY) + 'px,0)';
    autoScrollOnDrag(p.y);                                                // 拖到视口边缘时自动滚页（跨天拖得更顺）
    // 读-写分离：上一帧若改过 DOM（换栏 / 调序），先集中读一次布局；下面只写、不读，
    // 杜绝「写→读→写→读」反复强制同步重排（layout thrashing，手感卡的元凶）。
    if (_drag.dirty) { measureDropZones(); measureDragRects(); _drag.dirty = false; }
    // 跨天 / 跨栏：先判断落点属于哪个列表（日程没有「归属日」可改，只允许在本天内调顺序）。
    // crossOk 保护是关键：启动瞬间指针若贴在栏边界，±8px 容差会误判跨栏、item 瞬移到他栏，
    // 表现为「一开始拖动先跑到上面，然后才被拖动」——启动后先在本栏内跟手，确认真拖拽才允许跨。
    let changedList = false;
    if (_drag.crossOk) {
      const z = dropZoneAt(p.y);
      if (z && z !== _drag.list && !(_drag.isEvent && z.dataset.day !== _drag.homeDay)) {
        _drag.item.dataset.view = z.dataset.day || _drag.item.dataset.view;
        _drag.list = z;
        z.appendChild(_drag.item);
        changedList = true;
        _drag.dirty = true;          // 换了列表：本帧不再精排（rects 还是旧列表的），下帧读新布局再精排
      }
    }
    if (!changedList) {
      const target = cachedInsertTarget(p.y);
      // 已在期望位置（自己 / 自己的下一个兄弟）则不动，避免无谓跳动。
      // 注意：target 为 null（插末尾）时不可与 nextElementSibling 比较——
      // item 在末尾时 nextElementSibling 也是 null，会误判「已在位」，导致 zones 不更新、跨栏 / 跨天失效。
      if (target !== _drag.item && !(target && target === _drag.item.nextElementSibling)) {
        if (target) _drag.list.insertBefore(_drag.item, target);
        else if (_drag.list.lastElementChild !== _drag.item) _drag.list.appendChild(_drag.item);
        _drag.dirty = true;          // 顺序变了：下帧重新量
      }
    }
  }
  // 拖拽边缘自动滚动：指针距视口上 / 下边缘 60px 内时，按接近程度比例滚动
  let _dragScrollRaf = 0;
  function autoScrollOnDrag(y) {
    if (_dragScrollRaf || !_drag) return;
    const M = 60, vh = window.innerHeight || 800;
    const up = y < M ? (M - y) / M : 0;
    const down = y > vh - M ? (y - (vh - M)) / M : 0;
    if (!up && !down) return;
    _dragScrollRaf = requestAnimationFrame(() => {
      _dragScrollRaf = 0;
      if (!_drag) return;
      window.scrollBy(0, Math.round((down - up) * 14));
      _drag.dirty = true;               // 视口滚了，行位置变，交给主循环下帧重新量（不在此处读，避免额外重排）
    });
  }
  /* 拖拽开始时补全缺失的空分栏：例如当天只有上午事项、下午栏因「空栏不显示」而未渲染，
   * 此时 afternoon 的 .todo-list[data-slot="pm"] 根本不存在，measureDropZones 收集不到它，
   * 结果事项永远拖不到下午。这里在拖拽启动、measureDropZones 之前，把缺失的那一栏
   * （含 slot-h 标题 + 一个带最小高度的空 .todo-list）临时插进 DOM 作为落点；
   * 拖完 persistDayOrder → render 会重新生成，空栏按正常逻辑不渲染，恢复「空栏不显示」的整洁。 */
  function revealEmptySplitZones() {
    if (!_drag) return;
    const d = _drag.homeDay;                       // 拖拽项所属日期
    if (!d || !daySplitOn(d)) return;              // 当天没开分栏就不补（无上下午概念）
    const root = U.$('#view'); if (!root) return;
    const lists = Array.prototype.filter.call(
      root.querySelectorAll('.todo-list[data-day="' + d + '"]'),
      el => el.id !== 'archBox' && el.dataset.slot && el.dataset.slot !== 'all'
    );
    const hasAm = lists.some(l => l.dataset.slot === 'am');
    const hasPm = lists.some(l => l.dataset.slot === 'pm');
    if (hasAm && hasPm) return;                    // 两栏都在，无需补
    // 处于分栏模式（已有 am 或已有 pm）但缺另一栏 → 补全缺失那栏
    const wantSlot = hasAm ? 'pm' : 'am';
    const wantLabel = hasAm ? '下午' : '上午';
    const head = document.createElement('div');
    head.className = 'slot-h';
    head.textContent = wantLabel + '（0）';
    const box = document.createElement('div');
    box.className = 'todo-list drag-empty-slot';
    box.dataset.day = d;
    box.dataset.slot = wantSlot;
    const frag = document.createDocumentFragment();
    frag.appendChild(head); frag.appendChild(box);
    if (hasAm) {
      const amList = lists.find(l => l.dataset.slot === 'am');
      if (!amList) return;                       // 防御：理论上不可达，避免 undefined 崩溃
      amList.parentNode.insertBefore(frag, amList.nextSibling);
    } else {
      const pmList = lists.find(l => l.dataset.slot === 'pm');
      if (!pmList) return;                       // 防御：分栏开但当天只有空列表时不会走到这，兜底
      pmList.parentNode.insertBefore(frag, pmList);
    }
  }
  // 所有可放置的列表（每天 / 每栏一个）：拖拽期间缓存上下边界，用于跨天跨栏判断落点
  function measureDropZones() {
    if (!_drag) return;
    _drag.zones = Array.prototype.filter.call(document.querySelectorAll('.todo-list[data-day]'), el =>
      el.id !== 'archBox' && el.style.display !== 'none'
    ).map(el => { const r = el.getBoundingClientRect(); return { el: el, top: r.top, bottom: r.bottom }; });
  }
  function dropZoneAt(y) {
    if (!_drag.zones || !_drag.zones.length) return null;
    // 命中某个列表本身（含原本 8px 容差）直接返回，避免贴边抖动
    for (const z of _drag.zones) if (y >= z.top - 8 && y <= z.bottom + 8) return z.el;
    // 落点正好在两栏之间的缝隙：取中线最近的列表，杜绝「返回 null → 留在旧栏 → 跳回页面顶端」
    let best = _drag.zones[0], bestD = Infinity;
    for (const z of _drag.zones) {
      const mid = (z.top + z.bottom) / 2;
      const d = Math.abs(y - mid);
      if (d < bestD) { bestD = d; best = z; }
    }
    return best.el;
  }
  // 缓存列表内各行的中线位置（拖拽期间复用，避免每帧读取布局）
  function measureDragRects() {
    if (!_drag) return;
    _drag.rects = Array.prototype.filter.call(_drag.list.children, el =>
      el.classList && el.classList.contains('todo-item') && el !== _drag.item && el.hasAttribute('data-view')
    ).map(el => { const r = el.getBoundingClientRect(); return { el: el, mid: r.top + r.height / 2 }; });
  }
  function cachedInsertTarget(y) {
    if (!_drag.rects) measureDragRects();
    for (const it of _drag.rects) if (y < it.mid) return it.el;
    return null;
  }
  function onDragPointerEnd() {
    if (!_drag) return;
    if (_dragRaf) { cancelAnimationFrame(_dragRaf); _dragRaf = 0; applyDragMove(); }  // 补上最后一帧，避免落点差一帧
    if (_dragScrollRaf) { cancelAnimationFrame(_dragScrollRaf); _dragScrollRaf = 0; } // 停掉边缘自动滚动
    window.removeEventListener('pointermove', onDragPointerMove);
    window.removeEventListener('pointerup', onDragPointerEnd);
    window.removeEventListener('pointercancel', onDragPointerEnd);
    if (_drag.ghost) _drag.ghost.remove();
    _drag.item.classList.remove('dragging');
    if (_drag.moved) { persistDayOrder(); _suppressClickUntil = Date.now() + 400; }   // 拖过：写回并屏蔽随后的 click，防止松手误触打勾
    cancelLongPress();                                                // 清掉可能残留的长按计时 / 监听
    _drag = null; _dragPt = null;
  }
  /* 落下后统一写回：按每个列表的最终顺序重写 order，并把跨天 / 跨栏的结果落到记录上。
     跨天 → 改归属日期（若这条是模板自动生成的，先把原日记为「跳过」，免得下次又生成一条）；
     跨栏 → 只写 slot（属于上午还是下午），**绝不改动事项原本设置的时间**。 */
  function persistDayOrder() {
    const lists = Array.prototype.filter.call(document.querySelectorAll('.todo-list[data-day]'), el => el.id !== 'archBox');
    if (!lists.length) return;
    const now = Date.now();
    const byDay = {};
    lists.forEach(L => { const d = L.dataset.day; (byDay[d] = byDay[d] || []).push(L); });
    Object.keys(byDay).forEach(d => {
      let i = 0;                                    // 同一天内的序号保持连续（上午栏 + 下午栏依次递增）
      byDay[d].forEach(L => {
        const slot = L.dataset.slot;
        Array.prototype.filter.call(L.children, el =>
          el.classList && el.classList.contains('todo-item') && el.hasAttribute('data-view')
        ).forEach(el => {
          const ord = (++i) * 1000;
          if (el.dataset.eid) {
            const x = DB.data.events.find(z => z.id === el.dataset.eid);
            if (x) { x.order = ord; x._mt = now; if (slot && slot !== 'all') x.slot = slot; }
          } else if (el.dataset.id) {
            const x = DB.data.todos.find(z => z.id === el.dataset.id);
            if (x) {
              if (x.date !== d) {
                if (x.tplId) {
                  DB.data.skippedTemplateDays = Array.isArray(DB.data.skippedTemplateDays) ? DB.data.skippedTemplateDays : [];
                  if (!DB.data.skippedTemplateDays.some(s => s.tplId === x.tplId && s.date === x.date))
                    DB.data.skippedTemplateDays.push({ tplId: x.tplId, date: x.date });
                  // 关键：跨天拖走的模板实例已脱离模板管理，必须删掉 tplId，
                  // 否则若目标日期 d 恰好在 skippedTemplateDays 里（此前删过那天的模板实例），
                  // cleanupSkippedInstances 会把刚拖过来的这条当成「该跳过的模板实例」删掉 →
                  // 表现为「昨天的未完成事项拉到今天突然消失」（v2.16.5 修复，同 pullOne）。
                  delete x.tplId;
                }
                x.date = d;
              }
              x.order = ord; x._mt = now;
              if (slot && slot !== 'all') x.slot = slot;
            }
          }
        });
      });
    });
    DB.save(); render(); App.refreshBadge();
  }

  function doQuickAdd(root) {
    const i = U.$('#quickTitle', root);
    if (!i) return;
    const { title, note } = splitTitleNote(i.value);
    // 空回车必须给反馈：连续快速输入时若焦点短暂丢失，字没进输入框、回车提交的是空内容，
    // 旧版静默 return，用户以为「我明明回车了」却什么都没加上，还以为事项凭空消失。
    if (!title) { U.toast('还没输入内容，输入后再按回车', 'warn'); return; }
    const tIn = U.$('#quickTime', root);
    const time = tIn ? (tIn.value || '') : '';
    const sIn = U.$('#quickSlot', root);
    const slot = sIn ? sIn.value : '';                      // 归属：空=按当前时间，am/pm=强制
    add({ title, note, date: curDate, time, slot: slot || defaultSlot() });
    i.value = ''; if (tIn) tIn.value = ''; if (sIn) sIn.value = '';
    draftSet('quick', '');                    // 已提交：清掉草稿，别在重建后回填成重复内容
    render(); App.refreshBadge();
    const el = U.$('#quickTitle'); if (el) el.focus();   // 立即聚焦，连续输入不丢字
  }

  function editTodo(t, after) {
    // 打开时的原始值快照：供「还原」一键恢复（含时间、归属、日期、重复日期）
    const orig = {
      title: t.title, note: t.note || '', status: t.status, priority: t.priority,
      time: t.time || '', slot: t.slot || '', repeat: t.repeat, flag: !!t.flag, date: t.date
    };
    const repVal = (typeof orig.repeat === 'string' || (orig.repeat && orig.repeat.type === 'custom'))
      ? orig.repeat : (orig.repeat && orig.repeat.type) || 'never';

    // v2.18.12：短字段两两并排（时间|归属、重复|日期），不再每项各占一整行；
    // 用固定两列 grid + minmax(0,1fr) + min-width:0 保证窄屏也不重叠、不超屏。
    // 仍保留：无标签、时间可清空、底部「还原」。
    const repFull = U.buildRepeatControl(repVal);
    const repCut = repFull.indexOf('<div id="repCustom"');
    const repField = repCut >= 0 ? repFull.slice(0, repCut) : repFull;
    const repPanel = repCut >= 0 ? repFull.slice(repCut) : '';
    const buildBody = x => `<div class="field"><label>任务内容</label><input class="input" id="f_t" value="${U.esc(x.title)}"></div>
      <div class="field"><label>备注</label><textarea class="input et-note" id="f_n">${U.esc(x.note || '')}</textarea></div>
      <div class="et-compact">
        <div class="field"><label>状态</label><select class="input" id="f_s">
          <option value="pending" ${x.status === 'pending' ? 'selected' : ''}>未完成</option>
          <option value="done" ${x.status === 'done' ? 'selected' : ''}>已完成</option>
          <option value="blocked" ${x.status === 'blocked' ? 'selected' : ''}>今日无法完成</option></select></div>
        <div class="field"><label>优先级</label><select class="input" id="f_p">
          <option value="" ${x.priority == null ? 'selected' : ''}>不选</option>
          ${P.map(p => `<option value="${p.v}" ${p.v === x.priority ? 'selected' : ''}>${p.name}</option>`).join('')}</select></div>
        <div class="field"><label>时间</label>
          <div class="et-time-row">
            <input type="time" class="input" id="f_m" value="${U.esc(x.time || '')}">
            <button type="button" class="btn btn-ghost btn-sm et-clear" id="btnClearTime" title="清空时间">清空</button>
          </div></div>
        <div class="field"><label>归属</label><select class="input" id="f_slot">
          <option value="" ${!x.slot ? 'selected' : ''}>按时间自动</option>
          <option value="am" ${x.slot === 'am' ? 'selected' : ''}>上午</option>
          <option value="pm" ${x.slot === 'pm' ? 'selected' : ''}>下午</option></select></div>
        ${repField}
        <div class="field"><label>日期</label><input type="date" class="input" id="f_d" value="${U.esc(x.date || '')}"></div>
      </div>
      ${repPanel}
      <div class="field et-flag">
        <label>标记（旗标，置顶高亮）</label>
        <div class="switch ${x.flag ? 'on' : ''}" id="f_flag_sw"></div>
        <input type="checkbox" id="f_flag" ${x.flag ? 'checked' : ''} style="display:none">
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-ghost btn-sm" id="btnRestore">还原</button>
        <button type="button" class="btn btn-ghost btn-sm" id="btnToggleDone">${x.status === 'done' ? '标记为未完成' : '标记为完成'}</button>
      </div>`;

    const mm = U.modal({
      title: '编辑任务',
      body: buildBody(orig),
      onOk: b => {
        t.title = U.$('#f_t', b).value.trim() || t.title;
        t.note = U.$('#f_n', b).value.trim();
        t.status = U.$('#f_s', b).value;
        t.doneAt = t.status === 'done' ? (t.doneAt || Date.now()) : (t.status === 'pending' ? null : t.doneAt);
        const pv = U.$('#f_p', b).value;
        t.priority = pv === '' ? null : +pv;
        // 归属：选了就改；「不选」时新件（原来没有 slot）按当前时刻定档，老件保持原样
        const sv = U.$('#f_slot', b).value;
        if (sv) t.slot = sv;
        else if (!t.slot) t.slot = defaultSlot();
        t.time = U.$('#f_m', b).value || '';
        t.repeat = U.readRepeatControl(b);
        t.flag = U.$('#f_flag', b).checked;
        t.date = U.$('#f_d', b).value || t.date;
        DB.save();
        if (after) after(); else { render(); App.refreshBadge(); }
      }
    });
    const wire = () => {
      U.wireRepeatControl(mm.body, repVal);
      const flagSw = U.$('#f_flag_sw', mm.body);
      if (flagSw) flagSw.onclick = () => {
        const cb = U.$('#f_flag', mm.body);
        cb.checked = !cb.checked;
        flagSw.classList.toggle('on', cb.checked);
      };
    };
    wire();
    mm.body.addEventListener('click', e => {
      if (e.target.closest('#btnClearTime')) {
        const el = U.$('#f_m', mm.body);
        if (el) { el.value = ''; el.dispatchEvent(new Event('change', { bubbles: true })); }
        U.toast('已清空时间');
        return;
      }
      if (e.target.closest('#btnRestore')) {
        mm.body.innerHTML = buildBody(orig);
        wire();
        U.toast('已还原');
        return;
      }
      if (e.target.closest('#btnToggleDone')) {
        t.status = t.status === 'done' ? 'pending' : 'done';
        t.doneAt = t.status === 'done' ? Date.now() : null; DB.save();
        if (after) after(); else { render(); App.refreshBadge(); }
        U.toast(t.status === 'done' ? '已标记完成' : '已恢复为未完成');
        e.target.closest('.mask').remove();
      }
    });
  }

  function addNew() {
    const mm = U.modal({
      title: '新建提醒事项',
      body: `<div class="field"><label>任务内容</label><input class="input" id="f_t" placeholder="例如：给王妈妈发本周课表" autofocus></div>
        <div class="row">
          <div class="field"><label>时间（可选）</label><input type="time" class="input" id="f_m"></div>
          <div class="field"><label>归属</label><select class="input" id="f_slot">
            <option value="">不选（按时间）</option>
            <option value="am">上午</option>
            <option value="pm">下午</option></select></div>
          <div class="field"><label>优先级（可选）</label><select class="input" id="f_p">
            <option value="" selected>不选</option>
            ${P.map(p => `<option value="${p.v}">${p.name}</option>`).join('')}</select></div>
        </div>
        ${U.buildRepeatControl('never')}
        <div class="field" style="display:flex;align-items:center;justify-content:space-between">
          <label>标记（旗标，置顶高亮）</label>
          <div class="switch" id="f_flag_sw"></div>
          <input type="checkbox" id="f_flag" style="display:none">
        </div>`,
      onOk: b => {
        const title = U.$('#f_t', b).value.trim();
        if (!title) { U.toast('请填写内容', 'warn'); return false; }
        const sv = U.$('#f_slot', b).value;
        add({
          title, time: U.$('#f_m', b).value || '', date: curDate, status: 'pending',
          slot: sv || defaultSlot(),
          priority: (() => { const pv = U.$('#f_p', b).value; return pv === '' ? null : +pv; })(),
          repeat: U.readRepeatControl(b), flag: U.$('#f_flag', b).checked
        });
        render(); App.refreshBadge();
      }
    });
    U.wireRepeatControl(mm.body, 'never');
    const flagSw = U.$('#f_flag_sw', mm.body);
    flagSw.onclick = () => {
      const cb = U.$('#f_flag', mm.body);
      cb.checked = !cb.checked; flagSw.classList.toggle('on', cb.checked);
    };
  }

  function editTpl(tpl, after) {
    const isNew = !tpl;
    tpl = tpl || { title: '' };
    const amPm = tpl.amPm || 'auto';
    // 折叠行平时只显示「更多设置」；老模板若已设过归属/时间/开始日期，把当前值写在小字里提示，免得以为丢了
    const moreParts = [];
    if (tpl.startDate) moreParts.push(tpl.startDate + ' 起');
    if (amPm === 'am' || amPm === 'pm') moreParts.push(amPm === 'am' ? '上午' : '下午');
    if (tpl.time) moreParts.push(tpl.time);
    const moreLabel = moreParts.length ? '更多设置（' + moreParts.join(' · ') + '）' : '更多设置';
    const mm = U.modal({
      title: isNew ? '新增每日模板' : '编辑模板',
      body: `<div class="tpl-form"><div class="field"><label>模板内容</label>
          <input class="input" id="f_t" value="${U.esc(tpl.title)}" placeholder="例如：给今天上课的家长发提醒"></div>
        ${U.buildTplRepeatControl(tpl.repeat || 'never')}
        <details class="tpl-more">
          <summary>${U.esc(moreLabel)}</summary>
          <div class="field"><label>开始日期</label><input type="date" class="input" id="f_from" value="${tpl.startDate || ''}"></div>
          <div class="field tpl-more-row"><label>归属 / 时间</label>
            <div class="rep-inline"><select class="input" id="f_amPm">
              <option value="auto" ${amPm === 'auto' ? 'selected' : ''}>按时间自动</option>
              <option value="am" ${amPm === 'am' ? 'selected' : ''}>上午</option>
              <option value="pm" ${amPm === 'pm' ? 'selected' : ''}>下午</option>
            </select><input type="time" class="input" id="f_time" value="${U.esc(tpl.time || '')}"></div></div>
          <button type="button" class="btn btn-sm btn-ghost" id="tplCalClear">清空已选日期</button>
        </details></div>`,
      onOk: b => {
        const title = U.$('#f_t', b).value.trim();
        if (!title) { U.toast('请填写模板内容', 'warn'); return false; }
        // 优先级/标签等老字段不写回，原样保留；归属/时间恢复为可编辑
        const o = {
          title, repeat: U.readTplRepeatControl(b), startDate: U.$('#f_from', b).value || '',
          amPm: U.$('#f_amPm', b).value || 'auto',
          time: U.$('#f_time', b).value || ''
        };
        if (isNew) {
          const maxOrder = (DB.data.templates || []).reduce((m, x) => Math.max(m, x.order || 0), -1);
          DB.data.templates.push(Object.assign({ id: U.uid('tpl'), order: maxOrder + 1 }, o));
        } else Object.assign(tpl, o);
        DB.save();
        // 存完模板立即全量展开：保证紧接着点日历时，指定日期 / 重复规则的实例已经落库，
        // 不必先手动把提醒事项切到那天才生成（v2.16.5 修复「日历没点」）。
        ensureAllTemplateInstances();
        if (after) after(); else render();
      }
    });
    U.wireTplRepeatControl(mm.body, tpl.repeat || 'never');
  }

  Views.todo = {
    title: '提醒事项',
    sub: '模板化管理每日重复提醒，别再手打第二遍',
    // 不再无条件把 curDate 重置为今天：从「我的」等页面返回时若强行跳回今天，
    // 刚刚在别的日期添加的事项就不在当前视图里，看着像「凭空消失」。
    // curDate 初始即为今天（模块加载时求值），冷启动/刷新自然回到今天；
    // 用户可用「回到今天」按钮或日期选择器主动跳。仅做异常值兜底。
    render(root) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(curDate)) curDate = U.today();
      render();
    }
  };

  return { checkAuto, pendingCount, P, pInfo, STATUS, sInfo, cycle, add, addNew, ofDate, render, editTodo, importTemplates, editTpl, openCleanupPast, slotOfTemplate, defaultSlot, cleanupInstances: cleanupSkippedInstances, ensureAllTemplateInstances };
})();
