// Режим «Желания» ✨ (план «Желания в Задачах», 10.12.2026): отдельный режим рядом с 🏠 Задачи, свой вид и три темы.
// Вид — по живому эскизу «Эскиз желаний — экраны 10.12.html»: слева группы, в середине счётчики, фильтры и карточки;
// карточка открывается на всё место: этапы цветными блоками (шаги, описание по ▸, ссылки), кольцо процента и росток.
// Таблицы wish_groups, wishes (034_wishes.sql); нет таблиц — нет и кнопки ✨. Загружает load() в app.js, рисует render().
// Использует из app.js: S, sb, call, esc, toast, today, addDays, localGet, localSet, closeModal, $modal, $app,
// petsOf, petLate, upcoming, dateLabel, isEvent, asleep, winDays, UNDO_MS.
const WISH = { ok: false, on: null, groups: [], list: [], group: 'all', chip: null, open: null, find: null, ed: null, gone: new Set() };
const W_MARKS = { go: ['▶', 'В работе'], now: ['🟢', 'Можно сейчас'], prep: ['🟡', 'Нужна подготовка'], later: ['🔵', 'После переезда'] };
const W_THEMES = { sage: ['Шалфей', '#7d9a68'], blue: ['Синяя', '#2747a6'], night: ['Фиолетовая ночь', '#4b3a8a'] };
const W_PETS = { cat: '🐈 Кот', bird: '🐦 Птица' };
// росток растёт по отмеченным шагам и не вянет: сколько отметок нужно для каждой ступени
const W_PLANTS = ['🌰', '🌱', '🌿', '🪴', '🌳', '🌸'], W_GROW = [0, 1, 3, 6, 10, 15];

// База не ответила (null) — оставить прежнее; таблиц нет с самого начала — режима нет.
function wishLoaded(groups, list) {
  if (!groups || !list) return;
  WISH.ok = true;
  WISH.groups = groups;
  WISH.list = list.filter(w => !WISH.gone.has(w.id));
}
// on: null — ещё не читали с устройства (wishes.js грузится раньше app.js с localGet)
const wishOn = () => WISH.ok && (WISH.on ??= localGet('mode') === 'wish');
const wishTheme = () => (W_THEMES[S.user?.user_metadata?.wish_theme] ? S.user.user_metadata.wish_theme : 'sage');
// кнопка в шапке «Задач» (на месте бывшей 🏠/💼)
const wishBtn = () => (WISH.ok ? '<button class="icon mode" data-act="wi-mode" data-v="wish" aria-label="Желания">✨</button>' : '');
function wishMode(on) {
  WISH.on = on;
  localSet('mode', on ? 'wish' : 'tasks');
  WISH.open = null;
  render();
  scrollTo(0, 0);
}

// ---------- счёт ----------
const wById = id => WISH.list.find(w => w.id === id);
const wGroup = id => WISH.groups.find(g => g.id === id);
const wStages = w => (Array.isArray(w.stages) ? w.stages : []);
const wSteps = w => wStages(w).flatMap(b => b.s || []);
// процент: у постоянного — полоса по задачам; у разового — поправленный вручную или по шагам; шагов нет — null
function wPct(w) {
  if (w.kind === 'always') return wAlways(w).pct;
  if (Number.isFinite(w.percent)) return w.percent;
  const s = wSteps(w);
  return s.length ? Math.round(100 * s.filter(x => x.done).length / s.length) : null;
}
const wPlant = w => W_PLANTS[W_GROW.filter(n => (w.grown || 0) >= n).length - 1];

// Постоянное желание: как вовремя делаются задачи с пометкой (кот) за 60 дней — по образцу привычек.
// Вовремя — сделано до срока или в своё окно ⌛; пропуск, перенос, сделано позже или висит просроченной сейчас — мимо.
function wAlways(w, tasks = S.tasks, logs = S.logs, t0 = today()) {
  const mine = tasks.filter(t => w.pet && petsOf(t).includes(w.pet) && !isEvent(t));
  const byId = new Map(mine.map(t => [t.id, t])), from = addDays(t0, -60);
  let ok = 0, all = 0;
  for (const l of logs) {
    const t = byId.get(l.task_id);
    if (!t || !l.day || l.day < from || l.day > t0) continue;
    all++;
    if (l.status === 'done' && l.done_on && l.done_on <= addDays(l.day, winDays(t) || 0)) ok++;
  }
  const rows = mine.filter(t => !t.done_on && !asleep(t) && t.due_date).map(t => ({ t, late: petLate(t), due: upcoming(t) }))
    .sort((a, b) => b.late - a.late || (a.due < b.due ? -1 : 1));
  const lateNow = rows.filter(r => r.late > 0).length;
  all += lateNow;
  return { pct: all ? Math.round(100 * ok / all) : null, ok, all, rows };
}

// ---------- экраны ----------
function wRing(p, size = 58) {
  const r = 15, c = 2 * Math.PI * r, v = p ?? 0;
  return `<svg class="w-ring" width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="${r}" fill="none" stroke="var(--w-soft)" stroke-width="4"/>
  <circle cx="18" cy="18" r="${r}" fill="none" stroke="var(--w-acc)" stroke-width="4" stroke-linecap="round" stroke-dasharray="${c * v / 100} ${c}" transform="rotate(-90 18 18)"/>
  <text x="18" y="21" text-anchor="middle" font-size="8.5" font-weight="600" fill="currentColor">${p === null ? '—' : p + '%'}</text></svg>`;
}

function wishHTML() {
  if (WISH.open && !wById(WISH.open)) WISH.open = null;
  return `<div class="wish">${wSide()}<main class="w-main">${WISH.open ? wDetail(wById(WISH.open)) : wList()}</main></div>`;
}

function wSide() {
  const cnt = g => WISH.list.filter(w => (w.groups || []).includes(g)).length, th = wishTheme();
  return `<aside class="w-side">
    <div class="w-modes"><button data-act="wi-mode" data-v="tasks" aria-label="Задачи">🏠</button><button class="on" aria-label="Желания">✨</button></div>
    <button class="w-it ${WISH.group === 'all' ? 'on' : ''}" data-act="wi-group" data-v="all"><span>✨ Все</span><b>${WISH.list.length}</b></button><hr>
    ${WISH.groups.map(g => `<button class="w-it ${WISH.group === g.id ? 'on' : ''}" data-act="wi-group" data-v="${g.id}"><span>${esc(g.emoji)} ${esc(g.name)}</span><b>${cnt(g.id)}</b></button>`).join('')}
    <button class="w-it w-add" data-act="wi-group-new" aria-label="Новая группа">＋</button>
    <div class="w-themes">${Object.entries(W_THEMES).map(([k, [n, c]]) => `<button data-act="wi-theme" data-v="${k}" aria-label="${n}" style="background:${c}" class="${th === k ? 'on' : ''}"></button>`).join('')}</div>
  </aside>`;
}

// желания текущей группы (с исполненными — для счётчиков)
const wPool = () => WISH.list.filter(w => WISH.group === 'all' || (w.groups || []).includes(WISH.group));
function wShown() {
  const f = (WISH.find || '').trim().toLowerCase(), c = WISH.chip;
  return wPool().filter(w => (c === 'done' ? !!w.done_on : !w.done_on)
    && (!c || c === 'done' || (c === 'buy' ? w.buy : w.mark === c))
    && (!f || w.title.toLowerCase().includes(f)))
    .sort((a, b) => (a.position - b.position) || (a.created_at < b.created_at ? -1 : 1));
}

function wList() {
  if (WISH.group !== 'all' && !wGroup(WISH.group)) WISH.group = 'all';
  const pool = wPool(), live = pool.filter(w => !w.done_on), g = wGroup(WISH.group);
  const withP = live.filter(w => w.kind !== 'always').map(wPct).filter(p => p !== null);
  const move = withP.length ? Math.round(withP.reduce((a, b) => a + b, 0) / withP.length) : null;
  const chip = (k, txt, name) => `<button class="w-chip ${WISH.chip === k ? 'on' : ''}" data-act="wi-chip" data-v="${k}" aria-label="${name}">${txt}</button>`;
  return `<div class="w-head"><h2>${g ? esc(g.emoji + ' ' + g.name) : 'Мои желания'}</h2>
      ${g ? `<button class="w-ib" data-act="wi-group-edit" data-id="${g.id}" aria-label="Изменить группу">✎</button>` : ''}
      ${WISH.find !== null ? `<input id="wi-find" class="w-find" value="${esc(WISH.find)}" placeholder="🔍">` : ''}
      <button class="w-ib" data-act="wi-find" aria-label="Поиск">🔍</button><button class="w-ib acc" data-act="wi-new" aria-label="Новое желание">＋</button></div>
    <div class="w-stats">
      <div class="w-stat"><span>✨</span><div><b>${live.length}</b><small>всего</small></div></div>
      <div class="w-stat"><span>▶</span><div><b>${live.filter(w => w.mark === 'go').length}</b><small>в работе</small></div></div>
      <button class="w-stat ${WISH.chip === 'done' ? 'on' : ''}" data-act="wi-chip" data-v="done" aria-label="Исполненные"><span>🏆</span><div><b>${pool.length - live.length}</b><small>исполнено</small></div></button>
      <div class="w-stat w-move" aria-label="Движение: средний процент по желаниям с шагами">${wRing(move, 52)}<div><b>Движение</b><small>${withP.length} с шагами</small></div></div>
    </div>
    <div class="w-chips">${Object.entries(W_MARKS).map(([k, [e, n]]) => chip(k, `${e} ${n}`, n)).join('')}${chip('buy', '🛒 Купить', 'Только купить')}</div>
    <div class="w-grid">${wGridHTML()}</div>`;
}
function wGridHTML() {
  const items = wShown();
  return items.length ? items.map(wCard).join('') : '<div class="w-empty">🌾</div>';
}

function wCard(w, i) {
  const p = wPct(w), ft = w.kind === 'always'
    ? `<span class="w-bar"><i class="ok" style="width:${p ?? 0}%"></i></span><span>${p === null ? '—' : p + '%'}</span>`
    : p !== null ? `<span class="w-bar"><i style="width:${p}%"></i></span><span>${p}%</span>`
      : `<span>${W_MARKS[w.mark][0]}${w.buy ? ' 🛒' : ''}</span>`;
  return `<button class="w-card" data-act="wi-open" data-id="${w.id}"><span class="w-pic w-t${i % 4 + 1}">${esc(w.emoji)}${w.done_on ? '<i class="w-mk">🏆</i>' : wSteps(w).length ? `<i class="w-mk">${wPlant(w)}</i>` : ''}</span>
    <span class="w-body"><span class="w-nm">${esc(w.title)}</span><span class="w-ft">${ft}</span></span></button>`;
}

function wDetail(w) {
  const p = wPct(w), always = w.kind === 'always';
  const tags = (w.groups || []).map(wGroup).filter(Boolean).map(g => `<span class="w-tag">${esc(g.emoji + ' ' + g.name)}</span>`).join('')
    + `<span class="w-tag">${W_MARKS[w.mark].join(' ')}</span>` + (w.buy ? '<span class="w-tag">🛒 Купить</span>' : '')
    + (always ? `<span class="w-tag" aria-label="Постоянное: по задачам с пометкой">∞ ${W_PETS[w.pet] || ''}</span>` : '')
    + (w.done_on ? `<span class="w-tag">🏆 ${dateLabel(w.done_on)}</span>` : '');
  const plant = always ? '' : `<div class="w-plant" aria-label="Росток: растёт с каждым шагом, не вянет"><span id="wi-plant">${wPlant(w)}</span><small>${w.grown || 0}</small></div>`;
  let body;
  if (always) {
    const a = wAlways(w);
    body = `<div class="w-tasks">${a.rows.length ? a.rows.map(({ t, late, due }) => `<div class="w-trow ${late ? 'late' : ''}"><span>${esc(t.title)}</span>
      <span class="st">${late ? `⏳ ${late} дн.` : dateLabel(due)}</span></div>`).join('') : '<div class="w-empty">—</div>'}</div>`;
  } else {
    body = `<div class="w-stages">${wStages(w).map((b, bi) => `<section class="w-stage w-t${b.c || bi % 4 + 1}">
      <h4><button class="w-link" data-act="wi-stage" data-v="${bi}" aria-label="Изменить этап">${esc(b.h)}</button>${(b.s || []).length ? `<small>${(b.s || []).filter(s => s.done).length} / ${(b.s || []).length}</small>` : ''}${b.d ? `<button class="w-more" data-act="wi-more" aria-label="Подробнее">▸</button>` : ''}</h4>
      ${b.d ? `<div class="w-sdesc">${esc(b.d)}</div>` : ''}
      ${(b.s || []).map((s, si) => `<div class="w-step ${s.done ? 'done' : ''}"><button class="w-box" data-act="wi-tick" data-v="${bi}.${si}" aria-label="Сделано">${s.done ? '✓' : ''}</button>
        <button class="w-link t" data-act="wi-step" data-v="${bi}.${si}" aria-label="Изменить шаг">${esc(s.t)}</button>${s.d ? `<button class="w-more" data-act="wi-more" aria-label="Подробнее">▸</button><div class="w-desc">${esc(s.d)}</div>` : ''}</div>`).join('')}
      ${(b.l || []).length ? `<div class="w-links">${b.l.map((l, li) => `<span><a href="${esc(l.u)}" target="_blank" rel="noopener">↗ ${esc(l.t || l.u)}</a><button class="w-ib sm" data-act="wi-linkedit" data-v="${bi}.${li}" aria-label="Изменить ссылку">✎</button></span>`).join('')}</div>` : ''}
      <div class="w-addrow"><button class="w-ib sm" data-act="wi-step" data-v="${bi}.new" aria-label="Добавить шаг">＋</button><button class="w-ib sm" data-act="wi-linkedit" data-v="${bi}.new" aria-label="Добавить ссылку">🔗</button></div>
    </section>`).join('')}
    <button class="w-stage w-newstage" data-act="wi-stage" data-v="new" aria-label="Новый этап">＋</button></div>`;
  }
  return `<div class="w-head"><button class="w-ib" data-act="wi-back" aria-label="Назад">←</button><span class="grow"></span>
      <button class="w-ib" data-act="wi-edit" data-id="${w.id}" aria-label="Изменить">✎</button>
      <button class="w-ib ${w.done_on ? 'acc' : ''}" data-act="wi-done" data-id="${w.id}" aria-label="${w.done_on ? 'Снова не исполнено' : 'Исполнено'}">🏆</button></div>
    <div class="w-dhead"><div class="w-dpic w-t2">${esc(w.emoji)}</div>
      <div><h2>${esc(w.title)}</h2><div class="w-tags">${tags}</div>${w.note ? `<p class="w-note">${esc(w.note)}</p>` : ''}</div>
      <div class="w-rings">${p !== null || always ? wRing(p, 64) : ''}${plant}</div></div>
    ${body}`;
}

// ---------- окна ----------
function wSheet(title, body, save, del) {
  $modal.dataset.kind = 'wish';
  $modal.innerHTML = `<div class="overlay" data-act="close-bg"><div class="sheet w-sheet"><h3>${esc(title)}</h3>${body}
    <div class="actions">${del ? `<button class="btn" data-act="${del}" aria-label="Удалить">🗑</button>` : '<span></span>'}<span class="grow"></span>
    <button class="btn" data-act="close">Отмена</button><button class="btn main" data-act="${save}">Сохранить</button></div></div></div>`;
  const f = $modal.querySelector('input,textarea');
  if (f) f.focus();
  WISH.was = wFields();
}
// набранное в окне (щелчок мимо окна с изменениями — спросить, а не терять молча)
const wFields = () => [...$modal.querySelectorAll('input,textarea,select')].map(x => x.type === 'checkbox' ? x.checked : x.value).join('\u0001') + '|' + JSON.stringify(WISH.ed);
const wishChanged = () => $modal.dataset.kind === 'wish' && wFields() !== WISH.was;
const wVal = id => (document.getElementById(id)?.value || '').trim();
const wField = (label, html) => `<div class="field"><label>${label}</label>${html}</div>`;

function wOpenWish(id) {
  const w = id ? wById(id) : { title: '', emoji: '✨', groups: WISH.group !== 'all' ? [WISH.group] : [], mark: 'now', buy: false, kind: 'once', pet: null, percent: null, note: '' };
  WISH.ed = { id: id || null, groups: [...(w.groups || [])] };
  wSheet(id ? 'Желание' : 'Новое желание', `
    <div class="w-row2">${wField('Значок', `<input class="inp w-emoji" id="wi-emoji" value="${esc(w.emoji)}" maxlength="8">`)}${wField('Название', `<input class="inp" id="wi-title" value="${esc(w.title)}" maxlength="200">`)}</div>
    ${wField('Группы', `<div class="w-pick">${WISH.groups.map(g => `<button class="pill ${WISH.ed.groups.includes(g.id) ? 'on' : ''}" data-act="wi-pick" data-v="${g.id}">${esc(g.emoji + ' ' + g.name)}</button>`).join('') || '—'}</div>`)}
    <div class="w-row2">${wField('Состояние', `<select class="inp" id="wi-mark">${Object.entries(W_MARKS).map(([k, [e, n]]) => `<option value="${k}" ${w.mark === k ? 'selected' : ''}>${e} ${n}</option>`).join('')}</select>`)}
      ${wField('Купить', `<label class="w-check"><input type="checkbox" id="wi-buy" ${w.buy ? 'checked' : ''}> 🛒</label>`)}</div>
    <div class="w-row2">${wField('Вид', `<select class="inp" id="wi-kind"><option value="once">Разовое</option>${Object.entries(W_PETS).map(([k, n]) => `<option value="always:${k}" ${w.kind === 'always' && w.pet === k ? 'selected' : ''}>∞ ${n}</option>`).join('')}</select>`)}
      ${wField('Процент', `<input class="inp" id="wi-pct" type="number" min="0" max="100" value="${Number.isFinite(w.percent) ? w.percent : ''}" placeholder="по шагам">`)}</div>
    ${wField('Заметка', `<textarea class="inp" id="wi-note" rows="2">${esc(w.note || '')}</textarea>`)}`, 'wi-save', id ? 'wi-del' : null);
}

async function wSaveWish() {
  const title = wVal('wi-title');
  if (!title) return toast('Напиши желание');
  const [kind, pet] = (wVal('wi-kind') || 'once').split(':'), pctRaw = wVal('wi-pct'), pct = pctRaw === '' ? null : Math.round(+pctRaw);
  if (pct !== null && !(pct >= 0 && pct <= 100)) return toast('Процент — от 0 до 100');
  const row = { title, emoji: wVal('wi-emoji') || '✨', groups: WISH.ed.groups, mark: wVal('wi-mark'), buy: document.getElementById('wi-buy').checked, kind, pet: pet || null, percent: pct, note: wVal('wi-note') || null };
  const id = WISH.ed.id;
  if (id) {
    await call(sb.from('wishes').update(row).eq('id', id));
    Object.assign(wById(id), row);
  } else {
    const [w] = await call(sb.from('wishes').insert({ ...row, position: WISH.list.length }).select());
    WISH.list.push(w);
    WISH.open = w.id;
  }
  closeModal();
  render();
}

function wDelWish(id) {
  const w = wById(id);
  if (!w) return;
  closeModal();
  WISH.gone.add(id);
  WISH.list = WISH.list.filter(x => x !== w);
  WISH.open = null;
  render();
  const timer = setTimeout(async () => { try { await call(sb.from('wishes').delete().eq('id', id)); } finally { WISH.gone.delete(id); } }, UNDO_MS);
  toast('Желание удалено', async () => { clearTimeout(timer); WISH.gone.delete(id); WISH.list.push(w); render(); });
}

function wOpenGroup(id) {
  const g = id ? wGroup(id) : { name: '', emoji: '✨' };
  WISH.ed = { gid: id || null };
  wSheet(id ? 'Группа' : 'Новая группа', `<div class="w-row2">${wField('Значок', `<input class="inp w-emoji" id="wi-gemoji" value="${esc(g.emoji)}" maxlength="8">`)}${wField('Название', `<input class="inp" id="wi-gname" value="${esc(g.name)}" maxlength="60">`)}</div>`,
    'wi-gsave', id ? 'wi-gdel' : null);
}
async function wSaveGroup() {
  const name = wVal('wi-gname');
  if (!name) return toast('Напиши название');
  const row = { name, emoji: wVal('wi-gemoji') || '✨' }, id = WISH.ed.gid;
  if (id) { await call(sb.from('wish_groups').update(row).eq('id', id)); Object.assign(wGroup(id), row); }
  else { const [g] = await call(sb.from('wish_groups').insert({ ...row, position: WISH.groups.length }).select()); WISH.groups.push(g); WISH.group = g.id; }
  closeModal();
  render();
}
// группа уходит, желания остаются (во «Все» и в других своих группах)
async function wDelGroup(id) {
  const g = wGroup(id);
  if (!g || !confirm(`Удалить группу «${g.name}»? Желания останутся.`)) return;
  for (const w of WISH.list.filter(w => (w.groups || []).includes(id))) {
    w.groups = w.groups.filter(x => x !== id);
    await call(sb.from('wishes').update({ groups: w.groups }).eq('id', w.id));
  }
  await call(sb.from('wish_groups').delete().eq('id', id));
  WISH.groups = WISH.groups.filter(x => x !== g);
  WISH.group = 'all';
  closeModal();
  render();
}

// этапы, шаги, ссылки — внутри желания (stages), сохраняются целиком
const wCur = () => wById(WISH.open);
async function wSaveStages(w, extra = {}) {
  await call(sb.from('wishes').update({ stages: w.stages, ...extra }).eq('id', w.id));
}
function wOpenStage(v) {
  const w = wCur(), b = v === 'new' ? { h: '', c: wStages(w).length % 4 + 1 } : wStages(w)[+v];
  WISH.ed = { stage: v, c: b.c || 1 };
  wSheet(v === 'new' ? 'Новый этап' : 'Этап', `${wField('Название', `<input class="inp" id="wi-sname" value="${esc(b.h)}" maxlength="80">`)}
    ${wField('Описание', `<textarea class="inp" id="wi-sdesc" rows="4">${esc(b.d || '')}</textarea>`)}
    ${wField('Цвет', `<div class="w-pick">${[1, 2, 3, 4].map(c => `<button class="w-swatch w-t${c} ${WISH.ed.c === c ? 'on' : ''}" data-act="wi-color" data-v="${c}" aria-label="Цвет ${c}"></button>`).join('')}</div>`)}`,
    'wi-ssave', v === 'new' ? null : 'wi-sdel');
}
async function wSaveStage(del) {
  const w = wCur(), v = WISH.ed.stage, name = wVal('wi-sname');
  if (!del && !name) return toast('Напиши название');
  const st = wStages(w).slice();
  if (del) { if ((st[+v].s || []).length && !confirm('Удалить этап вместе с шагами?')) return; st.splice(+v, 1); }
  else if (v === 'new') st.push({ h: name, c: WISH.ed.c, d: wVal('wi-sdesc') || undefined, s: [], l: [] });
  else st[+v] = { ...st[+v], h: name, c: WISH.ed.c, d: wVal('wi-sdesc') || undefined };
  w.stages = st;
  closeModal();
  render();
  await wSaveStages(w);
}
function wOpenStep(v) {
  const [bi, si] = v.split('.'), s = si === 'new' ? { t: '', d: '' } : wStages(wCur())[+bi].s[+si];
  WISH.ed = { step: v };
  wSheet(si === 'new' ? 'Новый шаг' : 'Шаг', `${wField('Шаг', `<input class="inp" id="wi-step" value="${esc(s.t)}" maxlength="200">`)}${wField('Описание', `<textarea class="inp" id="wi-desc" rows="3">${esc(s.d || '')}</textarea>`)}`,
    'wi-stsave', si === 'new' ? null : 'wi-stdel');
}
async function wSaveStep(del) {
  const w = wCur(), [bi, si] = WISH.ed.step.split('.'), t = wVal('wi-step');
  if (!del && !t) return toast('Напиши шаг');
  const st = wStages(w).map(b => ({ ...b, s: [...(b.s || [])] })), list = st[+bi].s;
  if (del) list.splice(+si, 1);
  else if (si === 'new') list.push({ t, d: wVal('wi-desc') || undefined, done: false });
  else list[+si] = { ...list[+si], t, d: wVal('wi-desc') || undefined };
  w.stages = st;
  closeModal();
  render();
  await wSaveStages(w);
}
function wOpenLink(v) {
  const [bi, li] = v.split('.'), l = li === 'new' ? { t: '', u: '' } : wStages(wCur())[+bi].l[+li];
  WISH.ed = { link: v };
  wSheet(li === 'new' ? 'Новая ссылка' : 'Ссылка', `${wField('Название', `<input class="inp" id="wi-lt" value="${esc(l.t)}" maxlength="120">`)}${wField('Адрес', `<input class="inp" id="wi-lu" value="${esc(l.u)}" placeholder="https://">`)}`,
    'wi-lsave', li === 'new' ? null : 'wi-ldel');
}
async function wSaveLink(del) {
  const w = wCur(), [bi, li] = WISH.ed.link.split('.'), u = wVal('wi-lu');
  if (!del && !/^https?:\/\/\S+$/i.test(u)) return toast('Адрес начинается с https://');
  const st = wStages(w).map(b => ({ ...b, l: [...(b.l || [])] })), list = st[+bi].l, l = { t: wVal('wi-lt') || u, u };
  if (del) list.splice(+li, 1); else if (li === 'new') list.push(l); else list[+li] = l;
  w.stages = st;
  closeModal();
  render();
  await wSaveStages(w);
}

// галочка у шага: отметила — росток подрос (и не уменьшится, если снять)
async function wTick(v) {
  const w = wCur(), [bi, si] = v.split('.').map(Number);
  const st = wStages(w).map(b => ({ ...b, s: [...(b.s || [])] })), s = { ...st[bi].s[si] };
  s.done = !s.done;
  if (s.done) s.on = today(); else delete s.on;
  st[bi].s[si] = s;
  const was = wPlant(w);
  w.stages = st;
  if (s.done) w.grown = (w.grown || 0) + 1;
  render();
  if (s.done) {
    const pl = document.getElementById('wi-plant');
    if (pl) { pl.classList.add('grow'); setTimeout(() => pl.classList.remove('grow'), 450); }
    toast(wPlant(w) !== was ? `${wPlant(w)} Росток подрос!` : `${wPlant(w)} Шаг сделан`);
  }
  await wSaveStages(w, { grown: w.grown || 0 });
}

async function wDone(id) {
  const w = wById(id), on = w.done_on ? null : today();
  w.done_on = on;
  render();
  if (on) toast('🏆 Исполнено!');
  await call(sb.from('wishes').update({ done_on: on }).eq('id', id));
}

async function wSetTheme(v) {
  if (!S.user) return;
  S.user.user_metadata = { ...S.user.user_metadata, wish_theme: v };
  render();
  const { data } = await sb.auth.updateUser({ data: { wish_theme: v } });
  if (data?.user) S.user = data.user;
}

// Нажатия: true — обработано здесь. Сохранение, удаление, галочки — по одному: двойное нажатие не задваивает.
const W_ONCE = /save|del|tick|done|theme/;
async function wishAct(act, id, v, el) {
  if (!W_ONCE.test(act)) return wishDo(act, id, v, el);
  if (WISH.busy) return true;
  WISH.busy = true;
  try { return await wishDo(act, id, v, el); } finally { WISH.busy = false; }
}
async function wishDo(act, id, v, el) {
  switch (act) {
    case 'wi-mode': wishMode(v === 'wish'); return true;
    case 'wi-group': WISH.group = v; WISH.open = null; WISH.chip = null; render(); return true;
    case 'wi-chip': WISH.chip = WISH.chip === v ? null : v; render(); return true;
    case 'wi-find': WISH.find = WISH.find === null ? '' : null; render(); document.getElementById('wi-find')?.focus(); return true;
    case 'wi-open': WISH.open = id; render(); scrollTo(0, 0); return true;
    case 'wi-back': WISH.open = null; render(); return true;
    case 'wi-theme': await wSetTheme(v); return true;
    case 'wi-new': wOpenWish(null); return true;
    case 'wi-edit': wOpenWish(id); return true;
    case 'wi-pick': { const g = WISH.ed.groups, i = g.indexOf(v); if (i < 0) g.push(v); else g.splice(i, 1); el.classList.toggle('on', i < 0); return true; }
    case 'wi-save': await wSaveWish(); return true;
    case 'wi-del': if (confirm('Удалить желание?')) wDelWish(WISH.ed.id); return true;
    case 'wi-done': await wDone(id); return true;
    case 'wi-group-new': wOpenGroup(null); return true;
    case 'wi-group-edit': wOpenGroup(id); return true;
    case 'wi-gsave': await wSaveGroup(); return true;
    case 'wi-gdel': await wDelGroup(WISH.ed.gid); return true;
    case 'wi-stage': wOpenStage(v); return true;
    case 'wi-color': WISH.ed.c = +v; $modal.querySelectorAll('.w-swatch').forEach(b => b.classList.toggle('on', b === el)); return true;
    case 'wi-ssave': await wSaveStage(false); return true;
    case 'wi-sdel': await wSaveStage(true); return true;
    case 'wi-step': wOpenStep(v); return true;
    case 'wi-stsave': await wSaveStep(false); return true;
    case 'wi-stdel': await wSaveStep(true); return true;
    case 'wi-linkedit': wOpenLink(v); return true;
    case 'wi-lsave': await wSaveLink(false); return true;
    case 'wi-ldel': await wSaveLink(true); return true;
    case 'wi-tick': await wTick(v); return true;
    case 'wi-more': { const st = el.closest('.w-step, .w-stage'); st.classList.toggle('open'); el.textContent = st.classList.contains('open') ? '▾' : '▸'; return true; }
  }
  return false;
}
// поиск: перерисовать только карточки, чтобы поле не теряло фокус
document.addEventListener('input', e => {
  if (e.target.id !== 'wi-find') return;
  WISH.find = e.target.value;
  const g = document.querySelector('.w-grid');
  if (g) g.innerHTML = wGridHTML();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && $modal.dataset.kind === 'wish' && e.target.tagName === 'INPUT') {
    const b = $modal.querySelector('.btn.main');
    if (b) b.click();
  }
});
