// Доска желания 📌 (23.12.2026, эскиз «Эскиз желаний — доска 13.12.html», план «Желания в Задачах»): вкладка рядом с этапами,
// на ней записки, картинки в рамке и наклейки (PNG без фона) — где угодно. Менять — только на компьютере, на телефоне — смотреть.
// Таблица wish_board (044): строка — одна вещь. Поле 1200×700 «точек»; на экране всё в долях поля (% и cqw), поэтому раскладка везде одна.
// Сохраняется само; не получилось — вещь остаётся на экране, на доске «⚠ Не сохранено», повтор — сам и по нажатию.
// Без интернета — показать последнее из кэша устройства (IndexedDB tm-wishes, как картинки желаний), менять нельзя.
// Грузится после wishes.js; рисует wDetail(), нажатия «wi-b…» — из wishDo(), обновление — из wishLoaded().
const WB = { rows: new Map(), pics: new Map(), dirty: new Set(), fresh: new Set(), blank: new Set(), gone: new Set(), ver: 0, sel: null, edit: null, drag: null, fail: false };
const WB_UNDO = 6000; // «Отменить» на доске — 6 с, у задач 3 (её решение 23.12.2026)
const WB_W = 1200, WB_H = 700, WB_KEYS = ['x', 'y', 'w', 'h', 'r', 'z', 't', 'c'];
const wbOn = () => wishOn() && !!WISH.open && WISH.tab === 'bd';
const wbCan = () => innerWidth > 760 && matchMedia('(pointer: fine)').matches;
const wbList = () => (WB.rows.get(WISH.open) || []).filter(o => !WB.gone.has(o.id)).sort((a, b) => a.z - b.z);
const wbGet = id => (WB.rows.get(WISH.open) || []).find(o => o.id === id);
// тянут или пишут — ежеминутная перерисовка подождёт (render() в app.js)
const wbBusy = () => wbOn() && (!!WB.drag || !!document.activeElement?.matches?.('#wb textarea'));

// ---------- вид ----------
function wbTabs(w) {
  const bd = WISH.tab === 'bd', tab = (v, t) => `<button data-act="wi-tab" data-v="${v}" role="tab" aria-selected="${bd === (v === 'bd')}" class="${bd === (v === 'bd') ? 'on' : ''}">${t}</button>`;
  return `<div class="w-tabs"><div role="tablist">${tab('st', w.kind === 'always' ? '🧩 Задачи' : '🧩 Этапы')}${tab('bd', '📌 Доска')}</div>
    <div class="wb-tools"${bd ? '' : ' style="visibility:hidden"'}><button data-act="wi-badd" data-v="note">📝 Записка</button><button data-act="wi-badd" data-v="pic">🖼 Картинка</button><button data-act="wi-badd" data-v="stk">✂ Наклейка (PNG)</button></div></div>`;
}
function wbHTML() {
  if (WB.asked !== WISH.open) setTimeout(wbLoad);
  return `<div class="wb-wrap"><div class="wb${wbCan() ? ' ed' : ''}" id="wb">${wbInner()}</div></div>`;
}
const wbBox = o => `left:${o.x / 12}%;top:${o.y / 7}%;width:${o.w / 12}%;height:${o.h / 7}%`;
// ✕ у вещи, которая вылезла за правый или верхний край, — у края доски, а не за ним
const wbXAt = o => `margin-right:${Math.max(0, o.x + o.w - WB_W + 14) / 12}cqw;margin-top:${Math.max(0, 14 - o.y) / 12}cqw`;
function wbInner() {
  const list = wbList(), rows = WB.rows.has(WISH.open);
  return list.map(o => {
    const sel = o.id === WB.sel && wbCan(), src = o.kind === 'note' ? '' : WB.pics.get(o.id);
    const inner = o.kind !== 'note' ? `<img alt="" draggable="false" data-wb="${o.id}"${src ? ` src="${src}"` : ' hidden'}>`
      : sel ? `<textarea maxlength="2000" placeholder="Новая записка" aria-label="Текст записки">${esc(o.t)}</textarea>` : `<div class="tx">${esc(o.t)}</div>`;
    return `<div class="wb-it ${o.kind}${o.kind === 'note' ? ' c' + o.c : ''}${sel ? ' sel' : ''}" data-b="${o.id}" style="${wbBox(o)};transform:rotate(${o.r}deg)">${inner}${sel ? `<span class="wb-rs"></span><button class="wb-x" style="${wbXAt(o)}" data-act="wi-bdel" data-v="${o.id}" aria-label="Убрать">✕</button>` : ''}</div>`;
  }).join('') + (rows && !list.length ? `<div class="wb-hint">${wbCan() ? 'Доска пустая. Положи записку или картинку — кнопки над доской справа' : 'Доска пустая. Она наполняется на компьютере'}</div>` : '')
    + (!rows && WB.asked === WISH.open && !WB.loading ? `<button class="wb-msg" data-act="wi-bretry">${OFF.off ? 'Нет связи' : 'Доска не загрузилась'} ↻</button>` : '')
    + (WB.fail ? '<button class="wb-chip" data-act="wi-bretry">⚠ Не сохранено ↻</button>' : '');
}
function wbDraw() {
  const el = document.getElementById('wb');
  if (el && wbOn()) el.innerHTML = wbInner();
}
const wbEl = id => document.querySelector(`#wb [data-b="${id}"]`);

// ---------- загрузка ----------
const wbRow = ({ id, wish_id, kind, x, y, w, h, r, z, t, c }) => ({ id, wish_id, kind, x, y, w, h, r, z, t, c });
// сначала кэш устройства, потом база; сами картинки — отдельно и только новые (картинка у вещи не меняется)
async function wbLoad() {
  const wid = WISH.open;
  if (!wbOn()) return;
  if (WB.loading === wid) { WB.more = true; return; } // «↻» нажали, пока идёт прежняя попытка — потом ещё раз
  WB.more = false;
  WB.asked = WB.loading = wid;
  try {
    if (!WB.rows.has(wid)) {
      const c = await wIdb('get', 'bd:' + wid);
      if (c && !WB.rows.has(wid)) { WB.rows.set(wid, c); if (!wbBusy()) wbDraw(); wbPics(wid); }
    }
    const ver = WB.ver, rows = await callAll(() => sb.from('wish_board').select('id,wish_id,kind,x,y,w,h,r,z,t,c').eq('wish_id', wid).order('z').order('id'), true);
    // пока грузили, на доске что-то поменяли — ответ уже старый
    if (rows && ver === WB.ver && !WB.dirty.size && !WB.saving && !wbBusy()) {
      const old = WB.rows.get(wid) || [], now = rows.map(wbRow);
      for (const o of old) if (!now.some(x => x.id === o.id) && !WB.gone.has(o.id)) { WB.pics.delete(o.id); wIdb('del', 'bp:' + o.id); }
      WB.rows.set(wid, now);
      wIdb('put', 'bd:' + wid, now);
      if (WB.sel && !wbGet(WB.sel)) WB.sel = null;
    }
  } finally { WB.loading = null; }
  if (!wbBusy()) wbDraw();
  if (WB.more && !WB.rows.has(WISH.open)) return wbLoad();
  await wbPics(wid);
}
async function wbPics(wid) {
  if (WB.picBusy) return;
  WB.picBusy = true;
  try {
    const miss = [];
    for (const o of WB.rows.get(wid) || []) {
      if (o.kind === 'note' || WB.pics.has(o.id)) continue;
      const src = await wIdb('get', 'bp:' + o.id);
      if (src) wbPicShow(o.id, src); else miss.push(o.id);
    }
    for (let i = 0; i < miss.length; i += 10) {
      const { data, error } = await sb.from('wish_board').select('id,pic').in('id', miss.slice(i, i + 10));
      if (error) break;
      for (const r of data || []) { wbPicShow(r.id, r.pic); wIdb('put', 'bp:' + r.id, r.pic); }
    }
  } finally { WB.picBusy = false; }
}
function wbPicShow(id, src) {
  if (!W_PIC.test(src || '')) return;
  WB.pics.set(id, src);
  const i = document.querySelector(`img[data-wb="${id}"]`);
  if (i) { i.src = src; i.hidden = false; }
}
// каждую минуту и при возврате в приложение (из wishLoaded)
function wbRefresh() {
  if (WB.dirty.size) wbSave();
  if (wbOn() && !wbBusy()) wbLoad();
}

// ---------- сохранение ----------
function wbTouch(o, later) {
  WB.ver++;
  WB.dirty.add(o);
  clearTimeout(WB.timer);
  if (later) WB.timer = setTimeout(wbSave, 800); else wbSave();
}
// по одной вещи, по порядку; изменили, пока отправляли, — уйдёт ещё раз
async function wbSave() {
  clearTimeout(WB.timer);
  if (WB.saving) { WB.again = true; return; }
  WB.saving = true;
  let err = null;
  const wids = new Set();
  try {
    do {
      WB.again = false;
      for (const o of [...WB.dirty]) {
        WB.dirty.delete(o);
        if (WB.gone.has(o.id)) continue;
        const isNew = WB.fresh.has(o.id), set = Object.fromEntries(WB_KEYS.map(k => [k, o[k]]));
        // upsert: ответ потерялся и отправили снова — вещь не задвоится
        const { error } = await (isNew ? sb.from('wish_board').upsert({ id: o.id, wish_id: o.wish_id, kind: o.kind, ...set, pic: WB.pics.get(o.id) || null })
          : sb.from('wish_board').update(set).eq('id', o.id)).then(r => r, e => ({ error: e }));
        if (error) { WB.dirty.add(o); err = error; break; }
        WB.fresh.delete(o.id);
        wids.add(o.wish_id);
      }
    } while (!err && (WB.again || WB.dirty.size));
  } finally { WB.saving = false; }
  WB.ver++;
  // в кэш — только то, что база приняла
  if (!WB.dirty.size) for (const wid of wids) wIdb('put', 'bd:' + wid, (WB.rows.get(wid) || []).filter(o => !WB.gone.has(o.id)));
  const was = WB.fail;
  WB.fail = !!err;
  if (err && !was) toast(err.offline ? 'Нет связи — доска не сохранена' : 'Ошибка: ' + err.message);
  if (was === WB.fail) return;
  const el = document.getElementById('wb');
  if (el && wbOn()) { // только значок: перерисовка сбила бы набор текста
    el.querySelector('.wb-chip')?.remove();
    if (WB.fail) el.insertAdjacentHTML('beforeend', '<button class="wb-chip" data-act="wi-bretry">⚠ Не сохранено ↻</button>');
  }
}
addEventListener('beforeunload', e => { if (WB.dirty.size) { wbSave(); e.preventDefault(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden && WB.dirty.size) wbSave(); });

// ---------- изменения ----------
const wbOffline = () => { if (!OFF.off) return false; toast('Нет связи — доску можно менять только с интернетом'); return true; };
const wbTop = () => Math.max(0, ...(WB.rows.get(WISH.open) || []).map(o => o.z)) + 1;
const wbRnd = (a, b) => Math.round(a + Math.random() * (b - a));
function wbPut(o, src) {
  const list = WB.rows.get(o.wish_id);
  Object.assign(o, { id: crypto.randomUUID(), z: wbTop() });
  if (src) { WB.pics.set(o.id, src); wIdb('put', 'bp:' + o.id, src); }
  list.push(o);
  WB.fresh.add(o.id);
  WB.sel = o.id;
  wbTouch(o);
  wbDraw();
}
// новой вещи — место посвободнее: из сетки мест то, где меньше всего накроет другие
function wbSpot(w, h) {
  let best = null;
  const list = wbList();
  for (let y = 30; y <= WB_H - h - 20; y += 40) for (let x = 40; x <= WB_W - w - 30; x += 40) {
    const over = list.reduce((s, o) => s + Math.max(0, Math.min(x + w, o.x + o.w) - Math.max(x, o.x) + 16) * Math.max(0, Math.min(y + h, o.y + o.h) - Math.max(y, o.y) + 16), 0);
    if (!best || over < best.over) best = { x, y, over };
  }
  return best ? { x: best.x, y: best.y } : { x: 20, y: 0 };
}
function wbAdd(kind) {
  const wid = WISH.open;
  if (Date.now() - (WB.addAt || 0) < 600) return; // двойной щелчок — одна записка
  WB.addAt = Date.now();
  if (wbOffline()) return;
  if (!WB.rows.has(wid)) return toast('Доска ещё не загрузилась');
  const at = (w, h) => ({ ...wbSpot(w, h), w, h, r: wbRnd(-3, 3), t: '', c: 1 });
  if (kind === 'note') {
    const n = wbList().filter(o => o.kind === 'note').length;
    wbPut({ wish_id: wid, kind, ...at(240, 130), c: n % 4 + 1 });
    WB.blank.add(WB.sel);
    return wbFocus();
  }
  wPickFile(({ src, w, h }) => {
    if (WISH.open !== wid || !WB.rows.has(wid)) return;
    const f = kind === 'pic' ? 12 : 0, k = Math.min(280 / w, 280 / h); // f — белая рамка с двух сторон
    wbPut({ wish_id: wid, kind, ...at(Math.max(20, Math.round(w * k) + f), Math.max(20, Math.round(h * k) + f)) }, src);
  }, f => wbShrink(f, kind === 'stk'), kind === 'stk' ? 'image/png,image/webp' : 'image/*');
}
// уменьшить на устройстве; у наклейки прозрачность остаётся (WebP умеет), у картинки — JPEG
async function wbShrink(file, clear) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    for (let max = 900; ; max = Math.round(max * 0.75)) {
      const k = Math.min(1, max / img.naturalWidth, max / img.naturalHeight);
      const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.naturalWidth * k)), height: Math.max(1, Math.round(img.naturalHeight * k)) });
      const g = c.getContext('2d');
      if (!clear) { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
      g.drawImage(img, 0, 0, c.width, c.height);
      const src = clear ? c.toDataURL('image/webp', 0.85) : c.toDataURL('image/jpeg', 0.8);
      if (src.length <= 350000 || max < 200) return { src, w: c.width, h: c.height };
    }
  } finally { URL.revokeObjectURL(url); }
}
// убрать — сразу с экрана, из базы — через WB_UNDO; quiet — пустая новая записка: без «Отменить» и сразу
function wbDel(id, quiet) {
  const o = wbGet(id), wid = WISH.open;
  if (!o || (quiet ? OFF.off : wbOffline())) return;
  WB.ver++;
  WB.gone.add(id);
  WB.sel = null;
  wbDraw();
  const kill = async () => {
    if (WB.saving) return setTimeout(kill, 100); // запись этой же вещи ещё в пути — удаление должно прийти после неё
    try {
      await call(sb.from('wish_board').delete().eq('id', id));
      WB.rows.set(wid, (WB.rows.get(wid) || []).filter(x => x.id !== id));
      WB.dirty.delete(o); WB.fresh.delete(id); WB.pics.delete(id);
      wIdb('del', 'bp:' + id); wIdb('put', 'bd:' + wid, WB.rows.get(wid).filter(x => !WB.gone.has(x.id)));
    } catch { /* сообщение показал call(); вещь вернётся на доску */ }
    WB.ver++;
    WB.gone.delete(id);
    if (wbOn() && !wbBusy()) wbDraw();
  };
  const timer = setTimeout(kill, quiet ? 0 : WB_UNDO);
  if (quiet) return;
  toast('Убрано с доски', async () => { clearTimeout(timer); WB.gone.delete(id); WB.ver++; const l = WB.rows.get(wid); if (!l.some(x => x.id === id)) l.push(o); if (WB.dirty.size || WB.fresh.has(id)) wbTouch(o); wbDraw(); }, WB_UNDO);
}
function wbFocus() {
  const t = document.querySelector('#wb .sel textarea');
  if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
}
// записка растёт под текст, чтобы он не прятался
function wbGrow(o, el) {
  const t = el?.querySelector('textarea, .tx'), px = document.getElementById('wb').clientWidth / WB_W;
  if (o.kind !== 'note' || !t) return;
  const more = t.scrollHeight - t.clientHeight;
  if (more > 1) { o.h = Math.min(WB_H, Math.ceil(o.h + more / px)); el.style.height = o.h / 7 + '%'; }
}
document.addEventListener('input', e => {
  if (!e.target.matches?.('#wb textarea')) return;
  const el = e.target.closest('.wb-it'), o = wbGet(el.dataset.b);
  if (!o) return;
  o.t = e.target.value;
  wbGrow(o, el);
  wbTouch(o, true);
});
document.addEventListener('focusout', e => { if (e.target.matches?.('#wb textarea') && WB.dirty.size) wbSave(); });
document.addEventListener('keydown', e => {
  if (!wbOn() || !WB.sel || WB.drag || $modal.dataset.kind) return;
  if (e.key === 'Delete') { // пишет на записке — Delete стирает буквы, а не записку
    if (!wbCan() || document.activeElement?.matches?.('input, textarea, select')) return;
    e.preventDefault();
    wbDel(WB.sel);
    return;
  }
  if (e.key !== 'Escape') return;
  document.activeElement?.blur?.();
  const o = wbGet(WB.sel);
  WB.sel = null;
  if (o && WB.blank.has(o.id) && !o.t.trim()) wbDel(o.id, true); // новую записку так и не написали
  wbDraw();
});
document.addEventListener('pointerdown', e => {
  if (!wbOn() || !wbCan() || e.button || !e.target.closest('#wb') || e.target.closest('button')) return;
  const it = e.target.closest('.wb-it');
  if (!it) { document.activeElement?.blur?.(); WB.sel = null; wbDraw(); return; }
  if (e.target.matches('textarea') && document.activeElement === e.target) return; // пишет — мышь выделяет текст
  e.preventDefault();
  if (wbOffline()) return;
  const o = wbGet(it.dataset.b), rs = e.target.matches('.wb-rs'), k = document.getElementById('wb').clientWidth / WB_W;
  if (!o) return;
  document.activeElement?.blur?.();
  const top = wbList().at(-1) !== o; // нажатая вещь — наверх
  if (top) o.z = wbTop();
  WB.sel = o.id;
  WB.drag = o.id;
  WB.ver++;
  wbDraw();
  const s = { ...o }, el = wbEl(o.id), clamp = (v, a, b) => Math.round(Math.max(a, Math.min(b, v)));
  let moved = false;
  const mv = ev => {
    const dx = (ev.clientX - e.clientX) / k, dy = (ev.clientY - e.clientY) / k;
    if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
    moved = true;
    if (!rs) { o.x = clamp(s.x + dx, 40 - o.w, WB_W - 40); o.y = clamp(s.y + dy, 40 - o.h, WB_H - 40); }
    else if (o.kind === 'note') { o.w = clamp(s.w + dx, 80, WB_W); o.h = clamp(s.h + dy, 60, WB_H); }
    else { const q = Math.min(Math.max((s.w + dx) / s.w, 60 / Math.max(s.w, s.h)), WB_W / s.w, WB_H / s.h); o.w = clamp(s.w * q, 1, WB_W); o.h = clamp(s.h * q, 1, WB_H); }
    el.style.cssText = wbBox(o) + `;transform:rotate(${o.r}deg)`;
    el.querySelector('.wb-x').style.cssText = wbXAt(o);
  };
  const up = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    WB.drag = null;
    if (rs) wbGrow(o, el);
    if (moved || top) wbTouch(o);
    if (!moved && o.kind === 'note' && !rs) wbFocus();
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
});
// телефон: нажала на вещь — открылась крупно
document.addEventListener('click', e => {
  const it = !wbCan() && wbOn() && !$modal.dataset.kind && e.target.closest('#wb .wb-it'), o = it && wbGet(it.dataset.b);
  if (!o) return;
  e.stopImmediatePropagation();
  $modal.dataset.kind = 'wish';
  $modal.innerHTML = `<div class="overlay" data-act="close-bg"><div class="wb-big ${o.kind}${o.kind === 'note' ? ' c' + o.c : ''}">${o.kind === 'note' ? `<div class="tx">${esc(o.t)}</div>` : `<img alt="" data-wb="${o.id}" src="${WB.pics.get(o.id) || ''}">`}<button class="wb-x" data-act="close" aria-label="Закрыть">✕</button></div></div>`;
  WISH.was = wFields();
});
// «↻»: сначала проверить связь — сама программа проверяет её только раз в 20 с, и до того нажатие ничего не давало
async function wbRetry() {
  if (OFF.off) await OFF.wake();
  wbSave();
  wbLoad();
}
function wbAct(act, v) {
  if (act === 'wi-tab') { WISH.tab = v; WB.sel = null; if (v === 'bd') WB.asked = null; render(); }
  if (act === 'wi-badd') wbAdd(v);
  if (act === 'wi-bdel') wbDel(v);
  if (act === 'wi-bretry') wbRetry();
}
