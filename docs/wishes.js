// Режим «Желания» ✨ (план «Желания в Задачах», 10.12.2026): отдельный режим рядом с 🏠 Задачи, свой вид и три темы.
// Вид — по живому эскизу «Эскиз желаний — экраны 10.12.html»: слева группы, в середине счётчики, фильтры и карточки;
// карточка открывается на всё место: шапка с картинкой, этапы цветными блоками (шаги, описания открыты, сделанные шаги свёрнуты), кольцо и росток.
// Картинки (13.12.2026, эскиз «Эскиз желаний — картинки 13.12.html», вариант А): таблица wish_pics (038), в wishes — только номер pic_v,
// чтобы ежеминутная загрузка оставалась лёгкой; сами картинки — по запросу и в кэше устройства (IndexedDB).
// Таблицы wish_groups, wishes (034_wishes.sql); нет таблиц — нет и кнопки ✨. Загружает load() в app.js, рисует render().
// Использует из app.js: S, sb, call, esc, toast, today, addDays, localGet, localSet, closeModal, $modal, $app,
// petsOf, petLate, upcoming, dateLabel, isEvent, asleep, winDays, UNDO_MS.
// on: режим не запоминается — приложение всегда открывается в 🏠 Задачах на «Сегодня» (её решение 13.12.2026)
const WISH = { ok: false, on: false, groups: [], list: [], group: 'all', chip: null, open: null, find: null, ed: null, gone: new Set(), pics: new Map(), tried: new Set(), folds: new Set() };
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
  wbRefresh(); // доска (wish-board.js)
}
const wishOn = () => WISH.ok && WISH.on;
const wishTheme = () => (W_THEMES[S.user?.user_metadata?.wish_theme] ? S.user.user_metadata.wish_theme : 'sage');
// кнопка в шапке «Задач»
const wishBtn = () => (WISH.ok ? '<button class="icon mode" data-act="wi-mode" data-v="wish" aria-label="Желания">✨</button>' : '');
function wishMode(on) {
  WISH.on = on;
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
// «в работе» — отмечено ▶ или уже есть сделанные шаги (её ответ 13.12.2026)
const wGo = w => w.mark === 'go' || (w.kind !== 'always' && wSteps(w).some(s => s.done));
// цвет плитки и шапки — свой у каждого желания, не зависит от фильтра
const wTone = w => [...String(w.id)].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 4 + 1;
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

// полоса групп на телефоне остаётся, где была, а выбранная группа — на виду (проверяльщик 23.12)
function wishDraw() {
  const x = document.querySelector('.w-groups')?.scrollLeft || 0;
  $app.innerHTML = wishHTML();
  const g = document.querySelector('.w-groups'), on = g.querySelector('.on');
  g.scrollLeft = x;
  if (!on || g.scrollWidth <= g.clientWidth) return;
  const a = g.getBoundingClientRect(), b = on.getBoundingClientRect();
  if (b.left < a.left) g.scrollLeft += b.left - a.left; else if (b.right > a.right) g.scrollLeft += b.right - a.right;
}
function wishHTML() {
  if (WISH.open && !wById(WISH.open)) WISH.open = null;
  if (WISH.move && WISH.move.id !== WISH.open) WISH.move = null;
  const w = WISH.open && wById(WISH.open), bg = w && w.pic_v && w.pic_bg !== false;
  // картинка на фон открытого желания — вариант А эскиза «фон и сдвиг 13.12»: на всю страницу, затемнена (её выбор 13.12.2026)
  return `<div class="wish${bg ? ' w-onbg' : ''}">${wSide()}<main class="w-main">${bg ? `<div class="w-bg">${wImg(w)}</div>` : ''}${w ? wDetail(w) : wList()}</main></div>`;
}

function wSide() {
  const live = WISH.list.filter(w => !w.done_on), cnt = g => live.filter(w => (w.groups || []).includes(g)).length, th = wishTheme();
  const none = live.filter(w => !(w.groups || []).length).length; // желания без группы — иначе их видно только во «Все» (проверяльщик 13.12)
  return `<aside class="w-side">
    <div class="w-top"><div class="w-modes"><button data-act="wi-mode" data-v="tasks" aria-label="Задачи">🏠</button><button class="on" aria-label="Желания">✨</button></div><button class="w-help" data-act="help" aria-label="Справка">?</button></div>
    <div class="w-groups"><button class="w-it ${WISH.group === 'all' ? 'on' : ''}" data-act="wi-group" data-v="all"><span>✨ Все</span><b>${live.length}</b></button><hr>
    ${WISH.groups.map(g => `<button class="w-it ${WISH.group === g.id ? 'on' : ''}" data-act="wi-group" data-v="${g.id}"><span>${esc(g.emoji)} ${esc(g.name)}</span><b>${cnt(g.id)}</b></button>`).join('')}
    ${none || WISH.group === 'none' ? `<button class="w-it ${WISH.group === 'none' ? 'on' : ''}" data-act="wi-group" data-v="none"><span>📂 Без группы</span><b>${none}</b></button>` : ''}
    <button class="w-it w-add" data-act="wi-group-new" aria-label="Новая группа">＋</button></div>
    <div class="w-themes">${Object.entries(W_THEMES).map(([k, [n, c]]) => `<button data-act="wi-theme" data-v="${k}" aria-label="${n}" style="background:${c}" class="${th === k ? 'on' : ''}"></button>`).join('')}</div>
  </aside>`;
}

// желания текущей группы (с исполненными — для счётчиков)
const wPool = () => WISH.list.filter(w => WISH.group === 'all' || (WISH.group === 'none' ? !(w.groups || []).length : (w.groups || []).includes(WISH.group)));
function wShown() {
  const f = (WISH.find || '').trim().toLowerCase(), c = WISH.chip;
  return wPool().filter(w => (c === 'done' ? !!w.done_on : !w.done_on)
    && (!c || c === 'done' || (c === 'buy' ? w.buy : c === 'go' ? wGo(w) : w.mark === c))
    && (!f || w.title.toLowerCase().includes(f)))
    .sort((a, b) => (a.position - b.position) || (a.created_at < b.created_at ? -1 : 1));
}

function wList() {
  if (WISH.group !== 'all' && WISH.group !== 'none' && !wGroup(WISH.group)) WISH.group = 'all';
  const pool = wPool(), live = pool.filter(w => !w.done_on), g = wGroup(WISH.group);
  const withP = live.filter(w => w.kind !== 'always').map(wPct).filter(p => p !== null);
  const move = withP.length ? Math.round(withP.reduce((a, b) => a + b, 0) / withP.length) : null;
  const chip = (k, txt, name) => `<button class="w-chip ${WISH.chip === k ? 'on' : ''}" data-act="wi-chip" data-v="${k}" aria-label="${name}">${txt}</button>`;
  return `<div class="w-head"><h2>${g ? esc(g.emoji + ' ' + g.name) : WISH.group === 'none' ? '📂 Без группы' : 'Мои желания'}</h2>
      ${g ? `<button class="w-ib" data-act="wi-group-edit" data-id="${g.id}" aria-label="Изменить группу">✎</button>` : ''}
      ${WISH.find !== null ? `<input id="wi-find" class="w-find" value="${esc(WISH.find)}" placeholder="Поиск">` : ''}
      <button class="w-ib" data-act="wi-find" aria-label="${WISH.find !== null ? 'Закрыть поиск' : 'Поиск'}">${WISH.find !== null ? '✕' : '🔍'}</button><button class="w-ib acc" data-act="wi-new" aria-label="Новое желание">＋</button></div>
    <div class="w-stats">
      <div class="w-stat"><span>✨</span><div><b>${live.length}</b><small>всего</small></div></div>
      <div class="w-stat"><span>▶</span><div><b>${live.filter(wGo).length}</b><small>в работе</small></div></div>
      <button class="w-stat ${WISH.chip === 'done' ? 'on' : ''}" data-act="wi-chip" data-v="done" aria-label="Исполненные"><span>🏆</span><div><b>${pool.length - live.length}</b><small>исполнено</small></div></button>
      <div class="w-stat w-move" aria-label="Движение: средний процент по желаниям с шагами">${wRing(move, 52)}<div><b>Движение</b><small>${withP.length} с шагами</small></div></div>
    </div>
    <div class="w-chips">${Object.entries(W_MARKS).map(([k, [e, n]]) => chip(k, `${e} ${n}`, n)).join('')}${chip('buy', '🛒 Купить', 'Только купить')}</div>
    <div class="w-grid">${wGridHTML()}</div>`;
}
function wGridHTML() {
  const items = wShown();
  return items.length ? items.map(wCard).join('') : '<div class="w-empty">🌾<small>Здесь пока пусто</small></div>';
}

function wCard(w) {
  const p = wPct(w), ft = w.kind === 'always'
    ? `<span class="w-bar"><i class="ok" style="width:${p ?? 0}%"></i></span><span>${p === null ? '—' : p + '%'}</span>`
    : p !== null ? `<span class="w-bar"><i style="width:${p}%"></i></span><span>${p}%</span>`
      : `<span>${W_MARKS[w.mark][0]}${w.buy ? ' 🛒' : ''}</span>`;
  return `<button class="w-card" data-act="wi-open" data-id="${w.id}"><span class="w-pic w-t${wTone(w)}">${esc(w.emoji)}${wImg(w)}${w.done_on ? '<i class="w-mk">🏆</i>' : wSteps(w).length ? `<i class="w-mk">${wPlant(w)}</i>` : ''}</span>
    <span class="w-body"><span class="w-nm">${esc(w.title)}</span><span class="w-ft">${ft}</span></span></button>`;
}

function wDetail(w) {
  const p = wPct(w), always = w.kind === 'always';
  const tags = (w.groups || []).map(wGroup).filter(Boolean).map(g => `<span class="w-tag">${esc(g.emoji + ' ' + g.name)}</span>`).join('')
    + `<span class="w-tag">${W_MARKS[w.mark].join(' ')}</span>` + (w.buy ? '<span class="w-tag">🛒 Купить</span>' : '')
    + (always ? `<span class="w-tag" aria-label="Постоянное: по задачам с пометкой">∞ постоянное</span>` : '')
    + (w.done_on ? `<span class="w-tag">🏆 ${dateLabel(w.done_on)}</span>` : '');
  const plant = always ? '' : `<div class="w-plant" aria-label="Росток: растёт с каждым шагом, не вянет"><span id="wi-plant">${wPlant(w)}</span><small>${w.grown || 0}</small></div>`;
  let body;
  if (WISH.tab === 'bd') body = wbHTML();
  else if (always) body = wAlwaysHTML(w);
  else {
    const stepHTML = ([s, si], bi) => `<div class="w-step ${s.done ? 'done' : ''}"><button class="w-box" data-act="wi-tick" data-v="${bi}.${si}" aria-label="Сделано">${s.done ? '✓' : ''}</button>
        <button class="w-link t" data-act="wi-step" data-v="${bi}.${si}" aria-label="Изменить шаг">${esc(s.t)}</button>${s.d ? `<div class="w-desc">${esc(s.d)}</div>` : ''}</div>`;
    body = `<div class="w-stages">${wStages(w).map((b, bi) => {
      // сделанные шаги — одной строкой «✓ N сделано», по нажатию раскрываются (её «да» 13.12.2026); описания открыты всегда
      const steps = (b.s || []).map((s, si) => [s, si]), done = steps.filter(([s]) => s.done), key = w.id + '.' + bi, open = WISH.folds.has(key);
      return `<section class="w-stage w-t${b.c || bi % 4 + 1}">
      <h4><button class="w-link" data-act="wi-stage" data-v="${bi}" aria-label="Изменить этап">${esc(b.h)}</button>${steps.length ? `<small>${done.length} / ${steps.length}</small>` : ''}</h4>
      ${b.d ? `<div class="w-sdesc">${esc(b.d)}</div>` : ''}
      ${done.length ? `<button class="w-fold" data-act="wi-fold" data-v="${key}" aria-expanded="${open}">✓ ${done.length} сделано ${open ? '▾' : '▸'}</button>${open ? done.map(x => stepHTML(x, bi)).join('') : ''}` : ''}
      ${steps.filter(([s]) => !s.done).map(x => stepHTML(x, bi)).join('')}
      ${(b.l || []).length ? `<div class="w-links">${b.l.map((l, li) => `<span><a href="${esc(l.u)}" target="_blank" rel="noopener">↗ ${esc(l.t || l.u)}</a><button class="w-ib sm" data-act="wi-linkedit" data-v="${bi}.${li}" aria-label="Изменить ссылку">✎</button></span>`).join('')}</div>` : ''}
      <div class="w-addrow"><button class="w-add2" data-act="wi-step" data-v="${bi}.new" aria-label="Добавить шаг">＋ шаг</button><button class="w-add2" data-act="wi-linkedit" data-v="${bi}.new" aria-label="Добавить ссылку">🔗 ссылка</button></div>
    </section>`; }).join('')}
    <button class="w-stage w-newstage" data-act="wi-stage" data-v="new" aria-label="Новый этап">＋ этап</button></div>`;
  }
  return `<div class="w-head"><button class="w-ib" data-act="wi-back" aria-label="Назад">←</button><span class="grow"></span>
      <button class="w-ib" data-act="wi-edit" data-id="${w.id}" aria-label="Изменить">✎</button>
      <button class="w-ib ${w.done_on ? 'acc' : ''}" data-act="wi-done" data-id="${w.id}" aria-label="${w.done_on ? 'Снова не исполнено' : 'Исполнено'}">🏆</button></div>
    ${wBanner(w)}
    <div class="w-dhead"><div><h2>${esc(w.title)}</h2><div class="w-tags">${tags}</div>${w.note ? `<p class="w-note">${esc(w.note)}</p>` : ''}</div>
      <div class="w-rings">${p !== null || always ? wRing(p, 64) : ''}${plant}</div></div>
    ${wbTabs(w)}${body}`;
}

// Постоянное желание: задачи блоками «⏳ Просрочено / 🔁 Регулярно / 📌 Разовые» и «Недавно сделано» (её «да» 13.12.2026)
function wAlwaysHTML(w) {
  // строка задачи открывает её окно — отметить или поправить, не уходя в Задачи (проверяльщик 13.12)
  const a = wAlways(w), row = (t, d, cls = '') => `<button class="w-trow ${cls}" data-act="edit" data-id="${t.id}"><span>${esc(t.title)}</span><span class="st">${d}</span></button>`;
  const blocks = [['⏳ Просрочено', 2, a.rows.filter(r => r.late > 0)], ['🔁 Регулярно', 1, a.rows.filter(r => !(r.late > 0) && r.t.repeat_unit)],
    ['📌 Разовые', 3, a.rows.filter(r => !(r.late > 0) && !r.t.repeat_unit)]].filter(b => b[2].length);
  const recent = wRecent(w);
  return `<div class="w-stages">${blocks.map(([h, c, rows]) => `<section class="w-stage w-t${c}"><h4><span>${h}</span><small>${rows.length}</small></h4>
      ${rows.map(({ t, late, due }) => row(t, late > 0 ? `⏳ ${late} дн.` : dateLabel(due), late > 0 ? 'late' : '')).join('')}</section>`).join('')
    || '<div class="w-empty">—</div>'}</div>
    ${recent.length ? `<section class="w-recent"><h4>✓ Недавно сделано</h4>${recent.map(([t, d]) => row(t, dateLabel(d))).join('')}</section>` : ''}`;
}
// последние 5 выполненных задач с пометкой (по журналу отметок)
function wRecent(w, tasks = S.tasks, logs = S.logs) {
  const byId = new Map(tasks.filter(t => w.pet && petsOf(t).includes(w.pet) && !isEvent(t)).map(t => [t.id, t]));
  return logs.filter(l => l.status === 'done' && l.done_on && byId.has(l.task_id))
    .sort((a, b) => (a.done_on < b.done_on ? 1 : a.done_on > b.done_on ? -1 : (b.id || 0) - (a.id || 0))).slice(0, 5).map(l => [byId.get(l.task_id), l.done_on]);
}

// ---------- картинки ----------
// какая часть картинки видна (сдвиг, 13.12.2026): одна позиция на шапку, фон и плитку; пока тянут — живая
const wXY = w => (WISH.move?.id === w.id ? WISH.move : { x: w.pic_x ?? 50, y: w.pic_y ?? 50 });
const wPos = w => { const p = wXY(w); return `${p.x}% ${p.y}%`; };
// шапка: 🖼 — меню картинки (без картинки — сразу выбор файла); в сдвиге вместо него ✓
function wBanner(w) {
  const mv = WISH.move?.id === w.id, bg = w.pic_bg !== false;
  const menu = WISH.menu === w.id && w.pic_v ? `<div class="w-menu" role="menu">
      <button data-act="wi-move" data-id="${w.id}">✥ Сдвинуть картинку</button><button data-act="wi-picfile" data-id="${w.id}">📁 Другая картинка</button>
      <button data-act="wi-picbg" data-id="${w.id}">🌄 Картинка на фон: ${bg ? 'вкл' : 'выкл'}</button><button data-act="wi-picdel" data-id="${w.id}">✕ Убрать картинку</button></div>` : '';
  return `<div class="w-bwrap"><div class="w-banner w-t${wTone(w)}${mv ? ' move' : ''}" id="wi-banner">${esc(w.emoji)}${wImg(w)}
    ${mv ? '<button class="w-ib w-chg" data-act="wi-moveok" aria-label="Готово">✓</button>' : `<button class="w-ib w-chg" data-act="wi-pic" data-id="${w.id}" aria-label="Картинка">🖼</button>`}</div>${menu}</div>`;
}
async function wSavePos(w) {
  const { x, y } = WISH.move;
  WISH.move = null;
  w.pic_x = x; w.pic_y = y;
  render();
  await call(sb.from('wishes').update({ pic_x: x, pic_y: y }).eq('id', w.id));
}
// тянуть картинку мышью или пальцем: сдвиг в точках → проценты object-position (сколько картинка выступает за рамку)
document.addEventListener('pointerdown', e => {
  if (WISH.menu && !e.target.closest('.w-menu, [data-act="wi-pic"]')) { WISH.menu = null; document.querySelector('.w-menu')?.remove(); }
  const b = WISH.move && e.target.closest('.w-banner.move');
  if (!b || e.target.closest('button')) return;
  const img = b.querySelector('img.w-img');
  if (!img || !img.naturalWidth) return;
  e.preventDefault();
  const r = b.getBoundingClientRect(), k = Math.max(r.width / img.naturalWidth, r.height / img.naturalHeight);
  const ox = img.naturalWidth * k - r.width, oy = img.naturalHeight * k - r.height, x0 = WISH.move.x, y0 = WISH.move.y, sx = e.clientX, sy = e.clientY;
  const lim = v => Math.max(0, Math.min(100, Math.round(v)));
  const mv = ev => {
    if (!WISH.move) return;
    if (ox > 1) WISH.move.x = lim(x0 - (ev.clientX - sx) / ox * 100);
    if (oy > 1) WISH.move.y = lim(y0 - (ev.clientY - sy) / oy * 100);
    document.querySelectorAll(`img[data-pic="${WISH.move.id}"]`).forEach(i => { i.style.objectPosition = `${WISH.move.x}% ${WISH.move.y}%`; });
  };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
});
const W_PIC = /^data:image\/[\w+.-]+;base64,[\w+/=]+$/;
const wSrc = w => { const p = WISH.pics.get(w.id); return p && p.v === w.pic_v ? p.src : ''; };
// картинка поверх эмодзи; пока грузится — эмодзи на цветном фоне, размер плитки тот же
function wImg(w) {
  if (!w.pic_v) return '';
  const s = wSrc(w);
  if (!s) setTimeout(wPicsLoad);
  return `<img class="w-img" data-pic="${w.id}" alt="" style="object-position:${wPos(w)}"${s ? ` src="${s}"` : ' hidden'}>`;
}
function wPicShow(id, v, src) {
  if (!W_PIC.test(src)) return;
  WISH.pics.set(id, { v, src });
  document.querySelectorAll(`img[data-pic="${id}"]`).forEach(i => { const first = i.hidden; i.src = src; i.hidden = false; if (first) MO.pic(i); });
}
// кэш картинок на устройстве: заново из базы — только новые и поменянные
function wIdb(op, k, v) {
  WISH.idb ??= new Promise(res => {
    try { const r = indexedDB.open('tm-wishes', 1); r.onupgradeneeded = () => r.result.createObjectStore('pics'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch { res(null); }
  });
  return WISH.idb.then(db => db && new Promise(res => {
    try {
      const st = db.transaction('pics', op === 'get' ? 'readonly' : 'readwrite').objectStore('pics');
      const q = op === 'get' ? st.get(k) : op === 'put' ? st.put(v, k) : st.delete(k);
      q.onsuccess = () => res(q.result); q.onerror = () => res(null);
    } catch { res(null); }
  }));
}
async function wPicsLoad() {
  if (WISH.picBusy) return;
  const need = WISH.list.filter(w => w.pic_v && !wSrc(w) && !WISH.tried.has(w.id + ':' + w.pic_v));
  if (!need.length) return;
  WISH.picBusy = true;
  try {
    const miss = [];
    for (const w of need) {
      WISH.tried.add(w.id + ':' + w.pic_v);
      const c = await wIdb('get', w.id);
      if (c && c.v === w.pic_v) wPicShow(w.id, c.v, c.src); else miss.push(w);
    }
    for (let i = 0; i < miss.length; i += 20) {
      const { data, error } = await sb.from('wish_pics').select('wish_id,pic').in('wish_id', miss.slice(i, i + 20).map(w => w.id));
      if (error) break;
      for (const r of data || []) {
        const w = wById(r.wish_id);
        if (w) { wPicShow(w.id, w.pic_v, r.pic); wIdb('put', w.id, { v: w.pic_v, src: r.pic }); }
      }
    }
  } finally { WISH.picBusy = false; }
}
// файл с телефона или компьютера → уменьшить на устройстве (до 800×600, JPEG), чтобы база и загрузка оставались лёгкими
function wPickFile(cb, shrink = wShrink, accept = 'image/*') {
  const inp = Object.assign(document.createElement('input'), { type: 'file', accept, hidden: true });
  inp.onchange = async () => {
    const f = inp.files[0];
    inp.remove();
    if (!f) return;
    try { cb(await shrink(f)); } catch { toast('Не получилось открыть картинку'); }
  };
  document.body.append(inp);
  inp.click();
}
async function wShrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, 800 / img.naturalWidth, 600 / img.naturalHeight);
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    let src = c.toDataURL('image/jpeg', 0.8);
    if (src.length > 350000) src = c.toDataURL('image/jpeg', 0.55);
    return src;
  } finally { URL.revokeObjectURL(url); }
}
// src — новая картинка, null — убрать
async function wSavePic(id, src) {
  const w = wById(id);
  if (!w) return;
  const v = src ? (w.pic_v || 0) + 1 : null;
  if (src) await call(sb.from('wish_pics').upsert({ wish_id: id, pic: src }));
  else await call(sb.from('wish_pics').delete().eq('wish_id', id));
  await call(sb.from('wishes').update({ pic_v: v, pic_x: null, pic_y: null }).eq('id', id)); // новая картинка — с середины
  w.pic_v = v; w.pic_x = w.pic_y = null;
  if (src) { WISH.pics.set(id, { v, src }); wIdb('put', id, { v, src }); } else { WISH.pics.delete(id); wIdb('del', id); }
  render();
}
const wPrevHTML = (emoji, src) => `${esc(emoji)}${src ? `<img class="w-img" alt="" src="${src}">` : ''}`;

// ---------- окна ----------
function wSheet(title, body, save, del) {
  $modal.dataset.kind = 'wish';
  $modal.innerHTML = `<div class="overlay" data-act="close-bg"><div class="sheet w-sheet"><h3>${esc(title)}</h3>${body}
    <div class="actions">${del ? `<button class="btn" data-act="${del}" aria-label="Удалить">🗑</button>` : '<span></span>'}<span class="grow"></span>
    <button class="btn" data-act="close">Отмена</button><button class="btn main" data-act="${save}">Сохранить</button></div></div></div>`;
  const f = $modal.querySelector('[data-first]') || $modal.querySelector('input,textarea');
  if (f) f.focus();
  WISH.was = wFields();
}
// набранное в окне (щелчок мимо окна с изменениями — спросить, а не терять молча)
const wFields = () => [...$modal.querySelectorAll('input,textarea,select')].map(x => x.type === 'checkbox' ? x.checked : x.value).join('\u0001') + '|' + JSON.stringify(WISH.ed);
const wishChanged = () => $modal.dataset.kind === 'wish' && wFields() !== WISH.was;
const wVal = id => (document.getElementById(id)?.value || '').trim();
const wField = (label, html) => `<div class="field"><label>${label}</label>${html}</div>`;

function wOpenWish(id) {
  const w = id ? wById(id) : { title: '', emoji: '✨', groups: wGroup(WISH.group) ? [WISH.group] : [], mark: 'now', buy: false, kind: 'once', pet: null, percent: null, note: '' };
  WISH.ed = { id: id || null, groups: [...(w.groups || [])], emoji: w.emoji };
  wSheet(id ? 'Желание' : 'Новое желание', `
    <div class="w-row2">${wField('Значок', `<input class="inp w-emoji" id="wi-emoji" value="${esc(w.emoji)}" maxlength="8">`)}${wField('Название', `<input class="inp" id="wi-title" value="${esc(w.title)}" maxlength="200"${id ? '' : ' data-first'}>`)}</div>
    ${wField('Картинка', `<div class="w-picfield"><div class="w-picprev w-t${id ? wTone(w) : 1}" id="wi-picprev">${wPrevHTML(w.emoji, id ? wSrc(w) : '')}</div>
      <button class="btn" data-act="wi-file">📁 Выбрать</button><button class="btn" data-act="wi-picoff">✕ Убрать</button></div>`)}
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
  let id = WISH.ed.id;
  const pic = WISH.ed.pic;
  if (id) {
    await call(sb.from('wishes').update(row).eq('id', id));
    Object.assign(wById(id), row);
  } else {
    const [w] = await call(sb.from('wishes').insert({ ...row, position: WISH.list.length }).select());
    WISH.list.push(w);
    WISH.open = id = w.id; WISH.tab = 'st';
  }
  closeModal();
  render();
  if (pic !== undefined && (pic || wById(id)?.pic_v)) await wSavePic(id, pic);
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
  const before = wStages(w), st = before.map(b => ({ ...b, s: [...(b.s || [])] })), list = st[+bi].s;
  if (del) list.splice(+si, 1);
  else if (si === 'new') list.push({ t, d: wVal('wi-desc') || undefined, done: false });
  else list[+si] = { ...list[+si], t, d: wVal('wi-desc') || undefined };
  w.stages = st;
  closeModal();
  render();
  await wSaveStages(w);
  // шаг удаляется сразу, как задачи, — с «Отменить»
  if (del) toast('Шаг удалён', async () => { w.stages = before; render(); await wSaveStages(w); });
}
function wOpenLink(v) {
  const [bi, li] = v.split('.'), l = li === 'new' ? { t: '', u: '' } : wStages(wCur())[+bi].l[+li];
  WISH.ed = { link: v };
  wSheet(li === 'new' ? 'Новая ссылка' : 'Ссылка', `${wField('Название', `<input class="inp" id="wi-lt" value="${esc(l.t)}" maxlength="120">`)}${wField('Адрес', `<input class="inp" id="wi-lu" value="${esc(l.u)}" placeholder="https://">`)}`,
    'wi-lsave', li === 'new' ? null : 'wi-ldel');
}
async function wSaveLink(del) {
  const w = wCur(), [bi, li] = WISH.ed.link.split('.'), raw = wVal('wi-lu');
  const u = raw && !/^[a-z][\w+.-]*:/i.test(raw) ? 'https://' + raw : raw; // «example.com/hleb» → https://example.com/hleb
  if (!del && !/^https?:\/\/\S+\.\S+$/i.test(u)) return toast(raw ? 'Это не похоже на адрес сайта' : 'Напиши адрес');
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
  const job = call(sb.from('wishes').update({ done_on: on }).eq('id', id));
  // нажала случайно — вернуть; сначала дождаться первой записи, иначе она может прийти в базу второй
  if (on) toast('🏆 Исполнено!', async () => {
    const back = () => { const x = wById(id); if (x) x.done_on = null; render(); }; // список за это время могли загрузить заново
    back();
    await job.catch(() => {});
    await call(sb.from('wishes').update({ done_on: null }).eq('id', id));
    back();
  });
  await job;
}

async function wSetTheme(v) {
  if (!S.user) return;
  S.user.user_metadata = { ...S.user.user_metadata, wish_theme: v };
  render();
  const { data } = await sb.auth.updateUser({ data: { wish_theme: v } });
  if (data?.user) S.user = data.user;
}

// Нажатия: true — обработано здесь. Сохранение, удаление, галочки — по одному: двойное нажатие не задваивает.
const W_ONCE = /save|del|tick|done|theme|picbg|moveok/; // wi-picsave — тоже по одному
// Второе касание двойного «Сохранить» попадает в то, что оказалось под закрывшимся окном (проверяльщик 13.12: открывался чужой шаг) —
// полсекунды после закрытия окна нажатия по экрану желаний не открывают окна и не ставят галочки.
const W_AFTER = /^wi-(step|stage|linkedit|edit|open|tick|new|group-new|group-edit|pic|fold|move)$/;
async function wishAct(act, id, v, el) {
  if (el && W_AFTER.test(act) && Date.now() - (WISH.shut || 0) < 500) return true;
  if (!W_ONCE.test(act)) return wishDo(act, id, v, el);
  if (WISH.busy) return true;
  WISH.busy = true;
  const had = $modal.dataset.kind === 'wish'; // защита — только когда закрылось окно желания
  try { return await wishDo(act, id, v, el); } finally { WISH.busy = false; if (had && $modal.dataset.kind !== 'wish') WISH.shut = Date.now(); }
}
async function wishDo(act, id, v, el) {
  switch (act) {
    case 'wi-mode': wishMode(v === 'wish'); return true;
    case 'wi-group': WISH.group = v; WISH.open = null; WISH.chip = null; render(); return true;
    case 'wi-chip': WISH.chip = WISH.chip === v ? null : v; render(); return true;
    case 'wi-find': WISH.find = WISH.find === null ? '' : null; render(); document.getElementById('wi-find')?.focus(); return true;
    case 'wi-open': WISH.open = id; WISH.tab = 'st'; render(); scrollTo(0, 0); return true;
    case 'wi-back': WISH.open = null; WISH.move = null; render(); return true;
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
    case 'wi-fold': if (!WISH.folds.delete(v)) WISH.folds.add(v); render(); return true;
    case 'wi-tab': case 'wi-badd': case 'wi-bdel': case 'wi-bretry': wbAct(act, v); return true; // доска
    case 'wi-pic': { const w = wById(id); if (!w?.pic_v) wPickFile(src => wishAct('wi-picsave', id, src)); else { WISH.menu = WISH.menu === id ? null : id; render(); } return true; }
    case 'wi-picfile': WISH.menu = null; render(); wPickFile(src => wishAct('wi-picsave', id, src)); return true;
    case 'wi-move': { const w = wById(id); WISH.menu = null; WISH.move = { id, x: w.pic_x ?? 50, y: w.pic_y ?? 50 }; render(); return true; }
    case 'wi-moveok': if (WISH.move) await wSavePos(wById(WISH.move.id)); return true;
    case 'wi-picbg': { const w = wById(id); WISH.menu = null; w.pic_bg = w.pic_bg === false; render(); await call(sb.from('wishes').update({ pic_bg: w.pic_bg }).eq('id', id)); return true; }
    case 'wi-picdel': WISH.menu = null; render(); if (confirm('Убрать картинку?')) await wSavePic(id, null); return true;
    case 'wi-picsave': await wSavePic(id, v); return true;
    case 'wi-file': wPickFile(src => { WISH.ed.pic = src; wPrev(); }); return true;
    case 'wi-picoff': WISH.ed.pic = null; wPrev(); return true;
  }
  return false;
}
function wPrev() {
  const el = document.getElementById('wi-picprev'), w = WISH.ed.id ? wById(WISH.ed.id) : null;
  if (el) el.innerHTML = wPrevHTML(wVal('wi-emoji') || WISH.ed.emoji, WISH.ed.pic === undefined ? (w ? wSrc(w) : '') : WISH.ed.pic || '');
}
// поиск: перерисовать только карточки, чтобы поле не теряло фокус
document.addEventListener('input', e => {
  if (e.target.id !== 'wi-find') return;
  WISH.find = e.target.value;
  const g = document.querySelector('.w-grid');
  if (g) g.innerHTML = wGridHTML();
});
// очищенное поле поиска закрывается, когда из него ушли (не висит открытым)
document.addEventListener('focusout', e => {
  if (e.target.id !== 'wi-find') return;
  setTimeout(() => { if (WISH.find !== null && !WISH.find.trim() && document.activeElement?.id !== 'wi-find') { WISH.find = null; render(); } }, 150);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && (WISH.move || WISH.menu) && !$modal.dataset.kind) { WISH.move = WISH.menu = null; render(); }
  if (e.key === 'Enter' && $modal.dataset.kind === 'wish' && e.target.tagName === 'INPUT') {
    const b = $modal.querySelector('.btn.main');
    if (b) b.click();
  }
});
