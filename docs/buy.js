// Список покупок 🛍 — вторая вкладка окна платежей 💳 (041_buys.sql). Грузится перед app.js.
// Разовые вещи «купить, когда будут деньги». ✓ — купила: строка уходит в платежи с сегодняшней датой и ценой, одним действием базы (buy_op).
const BUY = { list: [], edit: null, msg: null, undo: null, draft: {} }; // draft — цена, которую печатают в строке и ещё не сохранили

const newBuys = (a, b) => String(b.created_at).localeCompare(String(a.created_at)); // новые сверху
const price = s => { const n = parseMoney(s); return n > 0 ? n : null; };
const priceText = n => (n == null ? '' : String(+n).replace('.', ','));
const buySum = () => { const s = BUY.list.reduce((a, x) => a + ((x.id in BUY.draft ? price(BUY.draft[x.id]) : +x.price) || 0), 0); return `Осталось: ${BUY.list.length}${s ? ' · ' + money(s) : ''}`; };
// номер платежа придумывает устройство: повторная отправка не запишет его дважды
const payId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);

const payTabs = tab => `<div class="pay-kinds"><button class="pill ${tab === 'buy' ? '' : 'on'}" data-act="buy-tab" data-v="">💳 Платежи</button><button class="pill ${tab === 'buy' ? 'on' : ''}" data-act="buy-tab" data-v="buy">🛍 Купить</button></div>`;

// из общей загрузки и при открытии окна. Печатают в поле — не перерисовываем: пропал бы курсор
function payLoaded(pays, buys) {
  if (pays) Object.assign(S.pay, { list: pays, on: true, loaded: true, net: false });
  if (buys) BUY.list = buys.sort(newBuys);
  if ($modal.dataset.kind === 'pay' && !(document.activeElement && document.activeElement.closest('#modal input'))) renderPay();
}

function renderBuy(reset) {
  const p = S.pay, val = id => (reset ? null : document.getElementById(id)?.value);
  const kept = { n: val('buy-n'), p: val('buy-p'), t: val('buy-t') };
  const e = BUY.list.find(x => x.id === BUY.edit) || null;
  const row = x => `<div class="pay-row buy-row${x === e ? ' picked' : ''}" data-act="buy-edit" data-id="${x.id}">
      <span class="pay-w">${esc(x.name)}${x.note ? `<small>${esc(x.note)}</small>` : ''}</span>
      <input class="inp buy-price" data-act="buy-price" data-id="${x.id}" inputmode="decimal" placeholder="Цена" aria-label="Цена: ${esc(x.name)}" value="${esc(BUY.draft[x.id] ?? priceText(x.price))}">
      <button class="btn yes" data-act="buy-done" data-id="${x.id}" aria-label="Купила">✓</button></div>`;
  const list = !p.loaded ? '<div class="empty small">Загружаю…</div>'
    : p.net ? '<div class="empty small">Нет связи</div>'
    : BUY.list.map(row).join('') || '<div class="empty small">Пока пусто</div>';
  $modal.innerHTML = `<div class="overlay" data-act="close-bg"><div class="sheet pay">
    ${payTabs('buy')}
    <div class="buy-form${e ? ' editing' : ''}">
      <input class="inp" id="buy-n" placeholder="Что купить" aria-label="Что купить" value="${esc(kept.n ?? (e ? e.name : ''))}">
      <input class="inp" id="buy-p" inputmode="decimal" placeholder="Цена" aria-label="Цена" value="${esc(kept.p ?? (e ? priceText(e.price) : ''))}">
      <button class="btn main" data-act="buy-save" aria-label="${e ? 'Сохранить' : 'Записать'}">${e ? '✓' : '+'}</button>
    </div>
    <div class="buy-line">${e ? `<input class="inp" id="buy-t" placeholder="Заметка" aria-label="Заметка" value="${esc(kept.t ?? e.note)}">
      <button class="icon" data-act="buy-cancel" aria-label="Не менять">✕</button><button class="icon" data-act="buy-del" aria-label="Удалить">🗑</button>`
      : `<span id="buy-sum">${buySum()}</span>`}</div>
    <div class="pay-list">${list}</div>
    <div class="actions"><span class="buy-msg">${BUY.msg ? `<span>${esc(BUY.msg)}</span>` : ''}${BUY.undo ? '<button class="btn" data-act="buy-undo">Отменить</button>' : ''}</span><button class="btn" data-act="close">Закрыть</button></div>
  </div></div>`;
}
const buyMsg = (msg = null, undo = null) => { BUY.msg = msg; BUY.undo = undo; };
const buyShow = reset => { if ($modal.dataset.kind === 'pay') renderPay(reset); };
// база отказала — показать, как там на самом деле
const buyTry = async p => { const r = await p; if (r.error) { buyMsg(); loadPay(); await call(r); } return r; };

let buyBusy = false; // двойной Enter — одна строка
async function saveBuy() {
  if (buyBusy) return;
  buyBusy = true;
  try { await saveBuyGo(); } finally { buyBusy = false; }
}
async function saveBuyGo() {
  const row = { name: document.getElementById('buy-n').value.trim(), price: price(document.getElementById('buy-p').value) };
  if (!row.name) return toast('Напиши, что купить');
  const e = BUY.list.find(x => x.id === BUY.edit);
  buyMsg();
  if (e) {
    row.note = document.getElementById('buy-t').value.trim();
    await buyTry(sb.from('buys').update(row).eq('id', e.id));
    Object.assign(BUY.list.find(x => x.id === e.id) || {}, row);
    BUY.edit = null;
  } else {
    const [x] = (await buyTry(sb.from('buys').insert(row).select())).data;
    if (!BUY.list.some(y => y.id === x.id)) BUY.list.push(x);
    BUY.list.sort(newBuys);
  }
  buyShow(true);
  document.getElementById('buy-n')?.focus();
}

// Цена в строке. Окно не перерисовываем: иначе нажатие ✓ сразу после цифр ушло бы в пустоту.
async function buyPrice(el) {
  const x = BUY.list.find(y => y.id === el.dataset.id), n = price(el.value);
  delete BUY.draft[el.dataset.id];
  if (!x || (x.price == null ? null : +x.price) === n) return;
  x.price = n;
  const f = document.getElementById('buy-p');
  if (f && BUY.edit === x.id) f.value = priceText(n);
  await buyTry(sb.from('buys').update({ price: n }).eq('id', x.id));
}

async function buyDone(id) {
  const x = BUY.list.find(y => y.id === id), el = $modal.querySelector(`.buy-price[data-id="${id}"]`);
  if (!x || !el) return;
  const n = price(el.value);
  if (!n) {
    buyMsg('Впиши, сколько заплатила, и нажми ✓');
    renderPay();
    const f = $modal.querySelector(`.buy-price[data-id="${id}"]`);
    f.classList.add('need'); f.focus();
    return;
  }
  delete BUY.draft[id];
  const pay = { id: payId(), paid_on: today(), amount: n, what: x.name, done_on: null, created_at: new Date().toISOString() };
  const item = { name: x.name, note: x.note, price: n, created_at: x.created_at };
  BUY.list = BUY.list.filter(y => y !== x);
  S.pay.list.push(pay);
  const edited = BUY.edit === id; // была открыта на правку — поля вверху очистить, иначе запишется ещё раз
  if (edited) BUY.edit = null;
  buyMsg(`Записано в платежи: ${x.name}, ${money(n)}`, { x: { ...x, ...item }, item, pay });
  renderPay(edited);
  const r = await buyTry(sb.rpc('buy_op', { p_kind: 'done', p_id: id, p_pay: pay.id, p_day: pay.paid_on, p_price: n, p_item: null }));
  if (r.skipped) { buyMsg('Уже нет в списке: купила или удалила на другом устройстве'); await loadPay(); }
}

async function buyUndo() {
  const u = BUY.undo;
  if (!u) return;
  buyMsg();
  S.pay.list = S.pay.list.filter(y => y.id !== u.pay.id);
  BUY.list = [...BUY.list, u.x].sort(newBuys);
  renderPay();
  const r = await buyTry(sb.rpc('buy_op', { p_kind: 'undo', p_id: u.x.id, p_pay: u.pay.id, p_day: null, p_price: null, p_item: u.item }));
  if (r.skipped) await loadPay();
}

async function buyDelete() {
  const x = BUY.list.find(y => y.id === BUY.edit);
  if (!x || !confirm(`Удалить «${x.name}» из списка? Вернуть не получится.`)) return;
  await buyTry(sb.from('buys').delete().eq('id', x.id));
  BUY.list = BUY.list.filter(y => y.id !== x.id);
  BUY.edit = null; buyMsg();
  renderPay(true);
}

async function buyAct(act, id, v) {
  if (act === 'buy-tab') { S.pay.tab = v; S.pay.edit = BUY.edit = null; buyMsg(); renderPay(true); }
  else if (act === 'buy-save') await saveBuy();
  else if (act === 'buy-done') { if (!tooSoon()) await buyDone(id); } // двойной щелчок не должен попасть в соседнюю строку, которая встала на это место
  else if (act === 'buy-undo') await buyUndo();
  else if (act === 'buy-del') await buyDelete();
  else if (act === 'buy-edit') { BUY.edit = BUY.edit === id ? null : id; buyMsg(); renderPay(true); }
  else if (act === 'buy-cancel') { BUY.edit = null; renderPay(true); }
  else if (act !== 'buy-price') return false; // щелчок по полю цены — просто печатать
  return true;
}

document.addEventListener('input', ev => {
  if (!ev.target.matches('.buy-price')) return;
  ev.target.classList.remove('need');
  BUY.draft[ev.target.dataset.id] = ev.target.value;
  const s = document.getElementById('buy-sum');
  if (s) s.textContent = buySum();
});
document.addEventListener('change', ev => { if (ev.target.matches('.buy-price')) buyPrice(ev.target).catch(() => { }); });
document.addEventListener('keydown', ev => {
  const el = ev.target;
  if (ev.key === 'Enter' && (el.id === 'buy-n' || el.id === 'buy-p' || el.id === 'buy-t')) saveBuy().catch(() => { });
  if ((ev.key === 'Enter' || ev.key === 'Escape') && el.matches && el.matches('.buy-price')) el.blur(); // сохранить цену, пока окно не закрылось
}, true);
document.addEventListener('visibilitychange', () => { // свернула приложение, не выйдя из поля
  const el = document.activeElement;
  if (document.hidden && el && el.matches('.buy-price') && el.dataset.id in BUY.draft) buyPrice(el).catch(() => { });
});
