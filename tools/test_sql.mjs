// Автотест базы Задач: как complete_task считает новый срок; отметки без интернета (offline_op); список покупок (buy_op); доска желания.
// Запуск: node tools/test_sql.mjs (из папки проекта; PGlite — в tools/node_modules, `npm i` в tools).
// Настоящую базу не трогает: Postgres в памяти, SQL из supabase/ по порядку, заглушки Supabase (auth, роли).
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'supabase');
const sqlFile = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const db = new PGlite();
await db.exec(`create schema auth; create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb);
insert into auth.users values ('00000000-0000-0000-0000-0000000000aa', 'a@a', '{}');
create function auth.uid() returns uuid language sql stable as $$ select '00000000-0000-0000-0000-0000000000aa'::uuid $$;
create role authenticated; create role anon; create publication supabase_realtime;`);
// только файлы, нужные для отметки задачи; номера — по порядку
const FILES = ['schema.sql', '012_cycle.sql', '015_wake.sql', '016_early.sql', '027_monthday.sql', '032_early_weekdays.sql', '013_part.sql', '040_offline.sql', '040_offline.sql', '043_offline_late.sql', '043_offline_late.sql', '020_payments_howto.sql', '041_buys.sql', '041_buys.sql'];
// offline_touch() живёт в Корзинке — берём её настоящий текст
const touch = fs.readFileSync(path.join(ROOT, '..', '..', 'Purchases', 'supabase', '004_offline.sql'), 'utf8').match(/create or replace function offline_touch[\s\S]*?end \$\$;/)[0];
await db.exec(touch + 'create table templates(id uuid);');
for (const f of FILES) {
  try { await db.exec(sqlFile(f)); } catch (e) { console.log('ПЛОХО загрузка ' + f + ': ' + e.message); process.exit(1); }
}

const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
let bad = 0, n = 0;
const t = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'ok   ' : 'ПЛОХО ') + name + (ok ? '' : ' — получилось: ' + JSON.stringify(got))); };

await db.exec('alter table tasks add column if not exists reminded_on date'); // из 005_push.sql (сам файл не грузится: pg_cron)

// задача, отметка, новый срок
const run = async (o, doneOn) => {
  const id = (await one(`insert into tasks(user_id, title, due_date, repeat_every, repeat_unit, repeat_weekdays, repeat_from)
    values (auth.uid(), 'т', $1, $2, $3, $4, $5) returning id`, [o.due, o.every || 1, o.unit || null, o.wd || null, o.from || 'due'])).id;
  await db.query(`select complete_task($1, $2)`, [id, doneOn]);
  return (await one(`select due_date::text d, done_on::text dn from tasks where id = $1`, [id]));
};

// 2026-12-02 — среда, 2026-12-01 — вторник, 2026-12-04 — пятница
let r = await run({ due: '2026-12-02', unit: 'week', wd: [3], from: 'done' }, '2026-12-01');
t('дни недели «от выполнения», сделала раньше срока — новый срок позже старого', r.d === '2026-12-09', r.d);
r = await run({ due: '2026-12-02', unit: 'week', wd: [3, 5], from: 'done' }, '2026-12-01');
t('дни недели ср+пт, сделала во вторник — следующий пятница', r.d === '2026-12-04', r.d);
r = await run({ due: '2026-12-02', unit: 'week', wd: [3], from: 'done' }, '2026-12-04');
t('дни недели, сделала позже срока — от дня отметки', r.d === '2026-12-09', r.d);
r = await run({ due: '2026-12-02', unit: 'day', every: 3, from: 'done' }, '2026-12-01');
t('«раз в 3 дня от выполнения» — от дня отметки, как было', r.d === '2026-12-04', r.d);
r = await run({ due: '2026-12-02', unit: 'week', every: 1, from: 'done' }, '2026-12-01');
t('«раз в неделю от выполнения» без дней недели — от дня отметки, как было', r.d === '2026-12-08', r.d);
r = await run({ due: '2026-12-02', unit: 'week', wd: [3], from: 'due' }, '2026-12-01');
t('дни недели «от срока» — как было', r.d === '2026-12-09', r.d);
r = await run({ due: '2026-12-02' }, '2026-12-01');
t('без повтора — сделана', r.dn === '2026-12-01' && r.d === '2026-12-02', r);

await db.exec('create table if not exists prefs(user_id uuid primary key, tz text)');
for (let i = 0; i < 2; i++) await db.exec(sqlFile('046_srok_na_meste.sql')); // дальше всё проверяется уже с ней

// ---------- отметки без интернета (040_offline.sql) ----------
const U = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const add = async (due, unit = null, extra = {}) => (await one(`insert into tasks(user_id, title, due_date, repeat_every, repeat_unit, kind) values (auth.uid(), 'т', $1, 1, $2, $3) returning id`, [due, unit, extra.kind || 'task'])).id;
const op = async (n, kind, id, day, due = null, x = {}) => (await one(`select offline_op($1, $2, $3, $4, $5, $6, $7, $8) r`, [U(n), kind, id, day, due, x.at || null, x.ref ? U(x.ref) : null, x.log || null])).r;
const row = id => one(`select due_date::text d, done_on::text dn, title, updated_at u from tasks where id = $1`, [id]);
const logs = async id => (await one(`select count(*)::int n from task_log where task_id = $1`, [id])).n;

let id = await add('2026-12-20', 'day');
t('отметка с номером: срок сдвинулся', await op(1, 'complete', id, '2026-12-20', '2026-12-20') === 'ok' && (await row(id)).d === '2026-12-21', await row(id));
t('повторная отправка той же отметки — ничего', await op(1, 'complete', id, '2026-12-20', '2026-12-20') === 'repeat' && (await row(id)).d === '2026-12-21' && await logs(id) === 1, await row(id));
t('тот же раз отметили на другом устройстве — второй раз не считается', await op(2, 'complete', id, '2026-12-20', '2026-12-20') === 'already' && (await row(id)).d === '2026-12-21' && await logs(id) === 1, await row(id));
t('отмена неприменённой отметки не трогает чужую', await op(3, 'undo', id, '2026-12-20', null, { ref: 2 }) === 'already' && await logs(id) === 1, await row(id));
t('отмена своей отметки', await op(4, 'undo', id, '2026-12-20', null, { ref: 1 }) === 'ok' && (await row(id)).d === '2026-12-20' && await logs(id) === 0, await row(id));
t('повтор отмены — ничего', await op(4, 'undo', id, '2026-12-20', null, { ref: 1 }) === 'repeat' && (await row(id)).d === '2026-12-20', await row(id));
id = await add('2026-12-20', 'day');
await db.query(`update tasks set due_date = '2026-12-22' where id = $1`, [id]);
t('срок перенесли на другом устройстве, отметка не теряется', await op(5, 'complete', id, '2026-12-20', '2026-12-20') === 'ok' && (await row(id)).d === '2026-12-23', await row(id));
id = await add('2026-12-20');
t('обычная задача: сделана один раз', await op(6, 'complete', id, '2026-12-20', '2026-12-20') === 'ok' && await op(7, 'complete', id, '2026-12-21', '2026-12-20') === 'already' && (await row(id)).dn === '2026-12-20' && await logs(id) === 1, await row(id));
id = await add('2026-12-20', 'day', { kind: 'habit' });
t('«не сделала» дважды — один пропуск', await op(8, 'miss', id, '2026-12-21', '2026-12-20') === 'ok' && await op(9, 'miss', id, '2026-12-21', '2026-12-20') === 'already' && (await row(id)).d === '2026-12-21' && await logs(id) === 1, await row(id));
// опоздавшее «сделано» с телефона после «не сделано» на ПК (043_offline_late.sql)
const hist = async id => (await q(`select day::text d, status s, done_on::text o from task_log where task_id = $1 order by id`, [id])).map(l => [l.d, l.s, l.o].join(' ')).join('; ');
for (const [name, unit, kind, d, dn, n] of [['привычка', 'day', 'habit', '2026-12-21', null, 30], ['повторяющаяся', 'day', 'task', '2026-12-21', null, 40], ['разовая', null, 'task', '2026-12-20', '2026-12-20', 50]]) {
  id = await add('2026-12-20', unit, { kind });
  await op(n, 'miss', id, '2026-12-21', '2026-12-20');
  const a = await op(n + 1, 'complete', id, '2026-12-20', '2026-12-20', { at: '2026-12-20T20:00:00Z' }), r = await row(id), h = await hist(id);
  t(`${name}: опоздавшее «сделано» заменяет «не сделано», следующий раз на месте`, a === 'ok' && r.d === d && r.dn === dn && h === '2026-12-20 done 2026-12-20', { a, r, h });
}
id = await add('2026-12-20', 'day', { kind: 'habit' });
await op(60, 'miss', id, '2026-12-21', '2026-12-20'); await op(61, 'complete', id, '2026-12-21', '2026-12-21');
await op(62, 'complete', id, '2026-12-20', '2026-12-20');
t('привычка: следующий день уже отмечен — меняется только пропуск', (await row(id)).d === '2026-12-22' && await hist(id) === '2026-12-20 done 2026-12-20; 2026-12-21 done 2026-12-21', await hist(id));
id = await add('2026-12-20', 'day');
await op(63, 'miss', id, '2026-12-21', '2026-12-20'); await op(64, 'complete', id, '2026-12-21', '2026-12-21');
t('повторяющаяся: перенесли и уже сделали — второй раз не считается', await op(65, 'complete', id, '2026-12-20', '2026-12-20') === 'already' && (await row(id)).d === '2026-12-22', await row(id));
// срок на месте (046_srok_na_meste.sql)
const mv = async id => (await q(`select day::text d, status s, moved_to::text m from task_log where task_id = $1 order by id`, [id])).map(l => [l.d, l.s, l.m].filter(Boolean).join(' ')).join('; ');
id = await add('2026-12-20');
await op(70, 'miss', id, '2026-12-21', '2026-12-20');
t('«не сделано»: срок прежний', (await row(id)).d === '2026-12-20' && await mv(id) === '2026-12-20 moved 2026-12-21', await mv(id));
t('второй раз за день — не считается', await op(71, 'miss', id, '2026-12-21', '2026-12-20') === 'already' && await logs(id) === 1, await mv(id));
await db.query(`select miss_task($1, '2026-12-21')`, [id]);
t('и напрямую — тоже', await logs(id) === 1, await mv(id));
t('на следующий день — считается', await op(72, 'miss', id, '2026-12-22', '2026-12-20') === 'ok' && await logs(id) === 2 && (await row(id)).d === '2026-12-20', await mv(id));
for (const [name, set, day, want] of [
  ['раз в неделю от срока', `repeat_unit='week'`, '2026-12-22', '2026-12-29'], ['каждый день — второй дозы сегодня нет', `repeat_unit='day'`, '2026-12-22', '2026-12-23'],
  ['от выполнения', `repeat_unit='day', repeat_every=3, repeat_from='done'`, '2026-12-22', '2026-12-25']]) {
  id = await add('2026-12-20');
  await db.query(`update tasks set ${set} where id = $1`, [id]);
  await db.query(`select miss_task($1, '2026-12-21')`, [id]); await db.query(`select miss_task($1, '2026-12-22')`, [id]);
  await db.query(`select complete_task($1, $2)`, [id, day]);
  t(`повтор после переносов (${name}) — как раньше, от дня, где стояла`, (await row(id)).d === want, await row(id));
  await db.query(`select undo_last($1)`, [id]);
  t(`отмена (${name}) — вернулся первый срок`, (await row(id)).d === '2026-12-20', await row(id));
}
id = await add('2026-12-20', 'day');
await db.query(`update tasks set repeat_until = '2026-12-20' where id = $1`, [id]);
await db.query(`select miss_task($1, '2026-12-21')`, [id]);
t('курс закончился — после «не сделано» закрыт', (await row(id)).dn === '2026-12-20', await row(id));
// уже перескочившие: [переносы: день, когда], срок сейчас, что должно стать
const old = async (moves, due) => { const id = await add(due); for (const [d, at] of moves) await db.query(`insert into task_log(user_id, task_id, day, status, prev_due, created_at) values (auth.uid(), $1, $2, 'moved', $2, $3)`, [id, d, at]); return id; };
const A = await old([['2026-12-28', '2026-12-29T06:00Z'], ['2026-12-29', '2026-12-29T22:30Z'], ['2026-12-30', '2026-12-31T06:00Z']], '2026-12-31');
const B1 = await old([['2026-12-21', '2026-12-22T06:00Z']], '2027-01-18'), C1 = await old([['2026-12-01', '2026-12-02T06:00Z'], ['2026-12-29', '2026-12-30T06:00Z']], '2026-12-30');
for (let i = 0; i < 2; i++) await db.exec(sqlFile('046_srok_na_meste.sql'));
t('перескочившая: вернулся первый срок (и ночная отметка по местному времени)', (await row(A)).d === '2026-12-28' && await mv(A) === '2026-12-28 moved 2026-12-29; 2026-12-28 moved 2026-12-30; 2026-12-28 moved 2026-12-31', await mv(A));
t('срок потом поставили сами — не тронута', (await row(B1)).d === '2027-01-18' && await mv(B1) === '2026-12-21 moved', await mv(B1));
t('старая цепочка оборвана — вернулся срок последней', (await row(C1)).d === '2026-12-29', await mv(C1));
t('задачи уже нет', await op(10, 'complete', U(999), '2026-12-20') === 'gone');
// время правки
id = await add('2026-12-20');
t('у новой задачи времени правки нет', (await row(id)).u === null);
await db.query(`update tasks set reminded_on = '2026-12-20' where id = $1`, [id]);
t('напоминание — не правка', (await row(id)).u === null);
await db.query(`update tasks set title = 'а', updated_at = '2026-12-01T10:00:00Z' where id = $1`, [id]);
t('отложенная правка — со своим временем', (await row(id)).u?.toISOString() === '2026-12-01T10:00:00.000Z', await row(id));
await db.query(`update tasks set title = 'б', updated_at = '2999-01-01T10:00:00Z' where id = $1`, [id]);
t('время из будущего обрезается', (await row(id)).u.getTime() <= Date.now() + 1000, await row(id));
id = await add('2026-12-20', 'day');
await op(11, 'complete', id, '2026-12-20', '2026-12-20', { at: '2026-12-02T10:00:00Z' });
t('отложенная отметка — со своим временем', (await row(id)).u?.toISOString() === '2026-12-02T10:00:00.000Z', await row(id));
await db.query(`update tasks set title = 'в' where id = $1`, [id]);
t('обычная правка — сейчас', Date.now() - (await row(id)).u.getTime() < 60000, await row(id));

// ---------- список покупок (041_buys.sql) ----------
const buys = () => q(`select name, note, price::float p from buys order by created_at`);
const pays = () => q(`select id::text id, paid_on::text d, amount::float a, what, done_on from payments order by id`);
const buy = async (n, kind, id, pay, x = {}) => (await one(`select buy_op($1, $2, $3, $4, $5, $6, $7) r`, [U(n), kind, id, pay, x.day || '2026-12-22', x.price ?? null, x.item ? JSON.stringify(x.item) : null])).r;
await db.query(`insert into payments (paid_on, amount, what) values ('2026-12-01', 5, 'старым способом, без номера')`);
const B = U(500), P = 1790000000000123;
await db.query(`insert into buys (id, name, note, created_at) values ($1, 'Чайник', 'белый', '2026-12-01T10:00:00Z')`, [B]);
let res = await buy(20, 'done', B, P, { price: 1500.5 });
let ps = await pays();
t('«купила»: строка ушла, платёж с датой, названием и ценой', res === 'ok' && !(await buys()).length && ps.length === 2 && ps[1].id === String(P) && ps[1].d === '2026-12-22' && ps[1].a === 1500.5 && ps[1].what === 'Чайник' && !ps[1].done_on, ps);
t('та же отправка второй раз — ничего', await buy(20, 'done', B, P, { price: 1500.5 }) === 'repeat' && (await pays()).length === 2);
t('купила и на другом устройстве — второго платежа нет', await buy(21, 'done', B, P + 1, { price: 9 }) === 'gone' && (await pays()).length === 2);
const item = { name: 'Чайник', note: 'белый', price: 1500.5, created_at: '2026-12-01T10:00:00Z' };
res = await buy(22, 'undo', B, P, { item });
t('«отменить»: платёж ушёл, строка вернулась', res === 'ok' && (await pays()).length === 1 && JSON.stringify(await buys()) === '[{"name":"Чайник","note":"белый","p":1500.5}]', await buys());
t('«отменить» второй раз — ничего', await buy(22, 'undo', B, P, { item }) === 'repeat' && await buy(23, 'undo', B, P, { item }) === 'gone' && (await buys()).length === 1);
t('опоздавший повтор «купила» после «отменить» — ничего', await buy(20, 'done', B, P, { price: 1 }) === 'repeat' && (await buys()).length === 1 && (await pays()).length === 1);
await db.query(`insert into payments (id, what) values ($1, 'занят')`, [P + 5]);
let fail = ''; try { await buy(24, 'done', B, P + 5, { price: 1 }); } catch (e) { fail = e.message; }
t('платёж не записался — строка осталась в списке', !!fail && (await buys()).length === 1, fail);
await db.query(`update buys set price = 7, updated_at = '2026-12-02T10:00:00Z' where id = $1`, [B]);
t('у покупок есть время правки', (await one(`select updated_at u from buys where id = $1`, [B])).u?.toISOString() === '2026-12-02T10:00:00.000Z');
await db.exec('set role authenticated');
t('чужого не видно, правила строк включены', (await one(`select relrowsecurity r from pg_class where relname = 'buys'`)).r === true);
await db.exec('reset role');

// доска желания (044_wish_board.sql): что база принимает, чужого не видно, удалили желание — ушла и доска
for (const f of ['034_wishes.sql', '044_wish_board.sql', '044_wish_board.sql']) await db.exec(sqlFile(f));
const ME = '00000000-0000-0000-0000-0000000000aa', OTHER = '00000000-0000-0000-0000-0000000000bb';
await db.exec(`insert into auth.users values ('${OTHER}', 'b@b', '{}')`);
const wish = async u => (await one(`insert into wishes(user_id, title) values ($1, 'ж') returning id`, [u])).id;
const W1 = await wish(ME), W2 = await wish(OTHER), PNG = 'data:image/png;base64,AAAA';
const put = async (o = {}) => { const v = { wish_id: W1, user_id: ME, kind: 'note', x: 0, y: 0, w: 200, h: 100, pic: null, t: '', ...o };
  try { await db.query(`insert into wish_board(${Object.keys(v)}) values (${Object.keys(v).map((_, i) => '$' + (i + 1))})`, Object.values(v)); return 'ok'; } catch (e) { return 'нет'; } };
t('доска: записка, картинка, наклейка записались', (await put({ t: 'привет' })) + (await put({ kind: 'pic', pic: PNG })) + (await put({ kind: 'stk', pic: PNG })) === 'okokok');
t('доска: картинка без файла, записка с файлом, чужой адрес, слишком большая и слишком длинная — не принимаются',
  [await put({ kind: 'pic' }), await put({ pic: PNG }), await put({ kind: 'pic', pic: 'https://a.b/c.png' }), await put({ kind: 'pic', pic: PNG + 'A'.repeat(400000) }), await put({ t: 'я'.repeat(2001) }), await put({ w: 1201 })].every(x => x === 'нет'));
await put({ wish_id: W2, user_id: OTHER });
await db.exec('grant usage on schema auth to authenticated; set role authenticated');
t('доска: видно только своё', (await one('select count(*)::int n from wish_board')).n === 3);
t('доска: под чужим именем не записать', (await put({ user_id: OTHER })) === 'нет');
await db.exec('reset role');
await db.query('delete from wishes where id = $1', [W1]);
t('удалили желание — ушла его доска, чужая осталась', (await one('select count(*)::int n from wish_board')).n === 1);

// подарок ко дню рождения (045_gift_due.sql): «начать с» — день появления, срок — день рождения
await db.exec(sqlFile('024_bdays.sql'));
await db.exec(sqlFile('025_bday_cron.sql').match(/create table if not exists bday_done[\s\S]*?\n\);/)[0]);
await db.exec(sqlFile('025_bday_cron.sql').match(/create or replace function bday_next[\s\S]*?\$\$;/)[0]);
await db.exec('create table if not exists prefs(user_id uuid primary key, tz text); alter table tasks add column if not exists start_date date, add column if not exists remind_at time, add column if not exists space text, add column if not exists decor text, add column if not exists size text');
const KY = `(now() at time zone 'Europe/Kyiv')::date`;
const bday = async (title, inDays) => (await one(`insert into tasks(user_id, title, kind, bday, gift_days, due_date, repeat_unit, repeat_every)
  values (auth.uid(), $1, 'event', true, 28, ((${KY} + $2::int) - interval '4 years')::date, 'year', 1) returning id`, [title, inDays])).id;
const oldB = await bday('Старый', 20);
await db.query(`insert into tasks(user_id, title, kind, due_date, bday_of, bday_kind, created_at) values (auth.uid(), 'Подарок: Старый', 'task', ${KY}, $1, 'gift', now() - interval '3 days')`, [oldB]);
await db.query(`insert into bday_done select auth.uid(), $1, extract(year from bday_next(due_date, ${KY}))::int, 'gift' from tasks where id = $1`, [oldB]);
for (let i = 0; i < 2; i++) await db.exec(sqlFile('045_gift_due.sql'));
await bday('Новый', 10); await bday('Сегодня', 0); await bday('Нескоро', 40);
await db.exec('select bday_gen(); select bday_gen();');
const gifts = Object.fromEntries((await q(`select g.title, g.start_date - ${KY} s, g.due_date = bday_next(b.due_date, ${KY}) d from tasks g join tasks b on b.id = g.bday_of where g.bday_kind = 'gift'`)).map(r => [r.title.slice(9), [r.s, r.d]]));
t('подарок: появился сегодня, срок — день рождения; рано — не появляется, дважды — тоже', JSON.stringify([gifts['Новый'], gifts['Сегодня'], gifts['Нескоро'] || 0, Object.keys(gifts).length]) === '[[0,true],[0,true],0,3]', gifts);
t('подарок, появившийся раньше: «начать с» — день появления, срок — день рождения', JSON.stringify(gifts['Старый']) === '[-3,true]', gifts);

console.log(bad ? `\nПЛОХО: ${bad} из ${n}` : `\nВсё хорошо: ${n} из ${n}`);
process.exit(bad ? 1 : 0);
