// Плавность Задач (образец — motion.js Питомцев): выделение вкладки переезжает, экран въезжает,
// задачи переезжают на новые места, окно открывается оттуда, где нажали, желание — из своей картинки.
// app.js каждый раз рисует экран заново: before() запоминает, где что стояло, after() двигает новое со старого места.
// Нажатий движение не держит; ошибка здесь не мешает записи данных (safe внизу); анимация в системе выключена — движения нет.
window.MO = (() => {
  const EASE = 'cubic-bezier(.22,.8,.3,1)';
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const moves = () => !calm.matches && !document.hidden;
  const inView = (top, bottom) => bottom > -100 && top < innerHeight + 100;
  const near = r => r.width > 0 && inView(r.top, r.bottom);
  const go = (el, k, duration, o) => el.animate(k, { duration, easing: EASE, ...o });

  // ---------- выделение вкладки: плашка едет, пока едет — своего фона у кнопки нет ----------
  const BARS = ['nav.bottom', 'header.top > .seg:not(.sizes)', '.side', '.w-groups', '.w-tabs > [role=tablist]'];
  const live = []; // едущая плашка каждого ряда
  const boxOf = b => ({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight });
  const chosen = bar => [...bar.children].filter(b => b.matches('button.on:not(.paused-btn)'));
  const pressed = sel => { const bar = document.querySelector(sel), e = bar && chosen(bar)[0]; return e && e.offsetWidth ? e : null; };
  function barsNow() {
    return BARS.map((sel, n) => {
      if (live[n]) { // посреди движения — откуда она сейчас
        const s = live[n].s, q = s.parentElement;
        if (q) { const a = s.getBoundingClientRect(), p = q.getBoundingClientRect(); return { x: a.left - p.left - q.clientLeft + q.scrollLeft, y: a.top - p.top - q.clientTop + q.scrollTop, w: a.width, h: a.height }; }
      }
      const e = pressed(sel); return e && boxOf(e);
    });
  }
  function slide(n, bar, b, o) {
    if (live[n]) live[n].end();
    const t = boxOf(b); if (!o || Math.abs(o.x - t.x) + Math.abs(o.y - t.y) < 2) return;
    const s = document.createElement('i'), css = getComputedStyle(b); s.className = 'slider'; s.setAttribute('aria-hidden', 'true');
    Object.assign(s.style, { width: t.w + 'px', height: t.h + 'px', transform: `translate(${t.x}px,${t.y}px)`, borderRadius: css.borderRadius, background: css.backgroundColor, border: css.border });
    b.style.background = 'none'; b.style.borderColor = 'transparent'; bar.prepend(s);
    const me = live[n] = { s, end() { s.remove(); b.style.background = b.style.borderColor = ''; if (live[n] === me) live[n] = null; } };
    setTimeout(me.end, 200);
    go(s, [{ transform: `translate(${o.x}px,${o.y}px)`, width: o.w + 'px', height: o.h + 'px' }, {}], 200);
  }

  // вкладки внутри окна меняются прямо в щелчке: до него — где стояла, после — где стоит (window ловит последним)
  const WBARS = '#modal :is(.seg:not(.wds), .help-nav, .board-tabs, .pay-kinds)';
  const PANES = '.e-pane:not([hidden]), .board-list, .pay-list, .help-list';
  let seg = null;
  document.addEventListener('click', e => {
    const bar = e.target.closest?.(WBARS), on = bar ? chosen(bar) : [];
    seg = on.length === 1 ? { bar, v: on[0].dataset.v, o: boxOf(on[0]) } : null;
  }, true);
  const wins = f => { try { f(); } catch (e) { console.error(e); } };
  window.addEventListener('click', () => wins(() => {
    const s = seg; seg = null; if (!s || !moves()) return;
    // окно платежей рисует себя целиком — ищем тот же ряд заново
    const bar = s.bar.isConnected ? s.bar : document.querySelector('#modal .' + s.bar.className.trim().split(/\s+/).join('.'));
    const on = bar ? chosen(bar) : [], b = on[0]; if (on.length !== 1 || b.dataset.v === s.v) return;
    slide(BARS.length, bar, b, s.o);
    if (!bar.matches('.e-tabs, .help-nav, .board-tabs, .pay-tabs')) return; // остальные ряды — выбор, а не вкладки
    const ix = v => [...bar.querySelectorAll('button')].findIndex(x => x.dataset.v === v), d = ix(b.dataset.v) < ix(s.v) ? -16 : 16;
    document.querySelectorAll(`#modal .sheet :is(${PANES})`).forEach(p => go(p, [{ transform: `translateX(${d}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], 200));
  }));

  // ---------- кто есть кто на экране ----------
  const PARTS = '.task,.scell,h2:not(:is(.w-head,.w-dhead) h2),.group-sep,.free,.empty,.hcard,.rd-row,.rd-tile,.meter-card.top,.w-card,.w-stage,.w-step,.w-recent';
  const isHead = el => el.matches('h2,.group-sep');
  function idOf(el) {
    if (el.matches('.w-stage,.w-step,.w-recent')) return (el.querySelector('.w-link,h4') || el).textContent;
    if (isHead(el) || el.matches('.empty,.free')) return el.textContent.trim() + (el.closest('.period')?.dataset.sdrop || '');
    return el.dataset.id || el.dataset.drag || el.dataset.sdrag || el.dataset.rdrag || el.querySelector('[data-id]')?.dataset.id || el.className;
  }
  function keyed(app) {
    const m = new Map(), n = new Map();
    app.querySelectorAll(PARTS).forEach(el => {
      const k = el.classList[0] + ':' + idOf(el), i = n.get(k) || 0; n.set(k, i + 1); // одно и то же два раза — по порядку
      m.set(k + '#' + i, el);
    });
    return m;
  }
  const over = el => el.parentElement && el.parentElement.closest(PARTS);

  // ---------- до и после рисования ----------
  let last = null, from = null, card = null;
  // откуда откроется окно: кружок задачи или то, на что нажали; желание — из картинки плитки
  document.addEventListener('click', e => {
    const a = e.target.closest?.('[data-act]'), p = a && !a.closest('#modal') && (a.closest('.task')?.querySelector('.check') || a), c = a?.closest('.w-card')?.querySelector('.w-pic');
    from = p ? { r: p.getBoundingClientRect(), t: Date.now() } : null;
    card = c ? { r: c.getBoundingClientRect(), t: Date.now() } : null;
  }, true);
  const fresh = x => x && Date.now() - x.t < 600 ? x : null;

  function before(app) {
    if (!moves()) return null;
    const w = { bars: barsNow(), at: new Map(), sides: app.querySelector('.side,.w-groups')?.children.length };
    keyed(app).forEach((el, k) => { const r = el.getBoundingClientRect(); if (near(r)) w.at.set(k, { r, el }); });
    return w;
  }
  const VIEWS = ['today', 'calendar', 'sections', 'habits', 'read'];
  const nth = (app, act, v) => [...app.querySelectorAll(`[data-act="${act}"]`)].findIndex(b => (b.dataset.id ?? b.dataset.v ?? '') === (v ?? ''));
  function after(app, w, ctx) {
    const was = last; last = ctx;
    if (!w || !was || !moves()) return;
    BARS.forEach((sel, n) => { const e = pressed(sel); if (e) slide(n, e.parentElement, e, w.bars[n]); else if (live[n]) live[n].end(); });
    if (ctx.typing) return; // набирают в поле — экран не двигается
    const main = [...(app.querySelector('.w-main, .main') || app).children], diff = k => was[k] !== ctx[k];
    if (diff('wish')) { const s = app.querySelector('.w-side'); if (s) go(s, [{ opacity: 0 }, {}], 200); return enter(ctx.wish ? main : [...app.children], ctx.wish ? 1 : -1); }
    if (ctx.wish) {
      if (diff('open')) return ctx.open ? grow(main) : enter(main, -1);
      if (diff('group')) return enter(main, nth(app, 'wi-group', ctx.group) - nth(app, 'wi-group', was.group));
      if (diff('tab')) { const i = main.findIndex(x => x.matches('.w-tabs')); return enter(main.slice(i + 1), ctx.tab === 'bd' ? 1 : -1); }
    } else {
      if (diff('view')) return enter([...app.children], VIEWS.indexOf(ctx.view) - VIEWS.indexOf(was.view));
      if (diff('section')) return enter(main, nth(app, 'section', ctx.section) - nth(app, 'section', was.section));
      if (diff('folder')) return enter(main.filter(x => !x.matches('.rd-add')), nth(app, 'rsel', ctx.folder) - nth(app, 'rsel', was.folder));
      if (diff('tiles')) return fade(main.filter(x => !x.matches('.rd-add')));
      if (diff('calMode')) return fade([...app.children].filter(x => !x.matches('header,.chips')));
      if (diff('cal')) return enter([...app.children].filter(x => !x.matches('header,.chips,.cal-head')), ctx.cal < was.cal ? -1 : 1);
      if (diff('range')) return fade([...app.querySelectorAll('.hnums,.hgrid')]);
    }
    const now = keyed(app), rects = new Map(), shift = new Map(), fades = new Set();
    now.forEach((el, k) => rects.set(k, el.getBoundingClientRect()));
    now.forEach((el, k) => { // сверху вниз: этап желания едет целиком, шаг — относительно него
      const r = rects.get(k), up = over(el), [px, py] = shift.get(up) || [0, 0], o = near(r) && w.at.get(k);
      shift.set(el, [px, py]);
      if (!near(r)) return;
      const d = o && [o.r.left - r.left, o.r.top - r.top];
      if (!d || Math.hypot(...d) >= 900) { if (!fades.has(up)) go(el, [{ opacity: 0 }, {}], 180); fades.add(el); return; }
      const x = d[0] - px, y = d[1] - py;
      if (Math.hypot(x, y) > 3) { go(el, [{ transform: `translate(${x}px,${y}px)` }, { transform: 'none' }], 240); shift.set(el, d); }
    });
    if (diff('day')) return; // другой день — другой список: прежний просто сменяется
    const gone = new Set(); let n = 0;
    w.at.forEach((o, k) => { // часть ушедшей карточки тает вместе с ней
      if (now.has(k) || isHead(o.el)) return; const up = over(o.el); gone.add(o.el); if (!gone.has(up) && n++ < 14) melt.push(o);
    });
    melt.splice(0).forEach(ghost);
  }
  const melt = [];
  const fade = els => els.forEach(el => near(el.getBoundingClientRect()) && go(el, [{ opacity: .15 }, {}], 200));
  // шапка, нижнее меню, «+» и фон стоят на месте: въезжает содержимое. Экран после смены прокручен вверх — считаем от верха страницы
  function enter(els, d) {
    from = card = null;
    const k = [{ transform: `translateX(${d < 0 ? -32 : 32}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }];
    els.map(el => [el, el.getBoundingClientRect()]).forEach(([el, r]) => {
      if (!near(r) && !inView(r.top + scrollY, r.bottom + scrollY)) return;
      if (el.matches('header')) go(el.querySelector('h1'), [{ opacity: 0 }, {}], 200);
      else if (getComputedStyle(el).position === 'fixed') { if (el.matches('.w-bg')) go(el, [{ opacity: 0 }, {}], 200); }
      else go(el, k, 200);
    });
  }
  // желание открывается из картинки своей плитки: шапка вырастает из неё, остальное проявляется
  function grow(main) {
    const c = fresh(card), b = main.find(x => x.matches('.w-bwrap'))?.querySelector('.w-banner');
    if (!c || !b) return enter(main, 1);
    from = card = null;
    main.forEach(el => el.matches('.w-bwrap') || go(el, [{ opacity: 0 }, {}], 260));
    const r = b.getBoundingClientRect(), s = Math.max(c.r.width / r.width, c.r.height / r.height);
    const x = c.r.left + c.r.width / 2 - r.left - r.width / 2, y = c.r.top + c.r.height / 2 - (r.top + scrollY) - r.height / 2;
    go(b, [{ transform: `translate(${x}px,${y}px) scale(${s})`, opacity: .4 }, { transform: 'none', opacity: 1 }], 260);
  }

  // ушедшая строка тает на своём месте, остальные съезжаются
  const plain = root => { root.querySelectorAll('*').forEach(x => [...x.attributes].forEach(a => { if (/^(id|name|for|data-)/.test(a.name)) x.removeAttribute(a.name); })); root.inert = true; root.setAttribute('aria-hidden', 'true'); return root; };
  function ghost(o) {
    const g = document.createElement('div'), el = o.el; g.className = 'melt' + (el.matches('[class^="w-"]') ? ' wish' : ''); g.append(el); plain(g);
    Object.assign(g.style, { left: o.r.left + 'px', top: o.r.top + 'px', width: o.r.width + 'px', height: o.r.height + 'px' });
    document.body.append(g); bye(g, [{}, { opacity: 0, transform: 'scale(.96)' }], 160);
  }
  function bye(el, k, duration) {
    setTimeout(() => el.remove(), duration); // не по концу анимации: в свёрнутом окне она стоит
    el.animate(k, { duration, easing: 'ease-out', fill: 'forwards' });
  }

  // ---------- окна ----------
  // окна рисуют сами себя в #modal из многих мест — смотрим за ним: появилось, ушло, сменилось другим, перерисовало себя
  function windows(box) {
    let cur = null, kind = '', y = 0;
    box.addEventListener('scroll', e => { if (e.target.matches?.('.sheet')) y = e.target.scrollTop; }, { capture: true, passive: true });
    new MutationObserver(() => wins(() => {
      const was = cur, k = kind; cur = box.firstElementChild; kind = box.dataset.kind || '';
      if (cur === was) return;
      const y0 = y; if (!cur || k !== kind) y = 0;
      if (!moves()) return;
      if (!cur) return closed(was, y0);
      if (!was) return opened(cur);
      if (k !== kind) { from = null; go(cur.firstElementChild, [{ opacity: .3 }, {}], 160); }
    })).observe(box, { childList: true });
  }
  function opened(ov) {
    const f = fresh(from), m = ov.firstElementChild; from = null; hurry();
    go(ov, [{ backgroundColor: 'rgba(0,0,0,0)' }, {}], 200);
    if (f) {
      const r = m.getBoundingClientRect(); m.style.transformOrigin = `${f.r.left + f.r.width / 2 - r.left}px ${f.r.top + f.r.height / 2 - r.top}px`;
      go(m, [{ opacity: 0, transform: 'scale(.8)' }, { opacity: 1, transform: 'none' }], 260);
    } else go(m, [{ opacity: 0, transform: 'translateY(48px)' }, { opacity: 1, transform: 'none' }], 260);
  }
  const hurry = () => document.querySelectorAll('.leaving').forEach(x => x.remove()); // открывают новое — прежнее уже не тает
  // тает копия окна, само окно убрано сразу: под копией всё нажимается
  function closed(ov, y) {
    hurry();
    const c = ov.cloneNode(true), F = 'input,select,textarea', a = ov.querySelectorAll(F);
    c.querySelectorAll(F).forEach((x, n) => { if (x.type !== 'file') x.value = a[n].value; x.checked = a[n].checked; x.autofocus = false; });
    plain(c).classList.add('leaving'); document.body.append(c); c.firstElementChild.scrollTop = y;
    bye(c, [{}, { backgroundColor: 'rgba(0,0,0,0)' }], 190);
    go(c.firstElementChild, [{}, { opacity: 0, transform: 'translateY(48px)' }], 190, { easing: 'ease-in', fill: 'forwards' });
  }

  // ---------- картинки проявляются, когда загрузились впервые; перерисовка экрана их не мигает ----------
  const seen = new Set();
  const pic = im => { if (moves()) go(im, [{ opacity: 0 }, {}], 220); };
  document.addEventListener('load', e => wins(() => {
    const im = e.target; if (!im.matches?.('.rd-img img') || seen.has(im.src)) return; seen.add(im.src); pic(im);
  }), true);

  const safe = f => (...a) => { try { return f(...a); } catch (e) { console.error(e); return null; } };
  return { before: safe(before), after: safe(after), windows: safe(windows), pic: safe(pic) };
})();
