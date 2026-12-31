// Автотест напоминаний (supabase/functions/notify): рабочие задачи не напоминаются, личные и Корзинка — как были.
// Запуск: node tools/test_notify.mjs (Node 22.18+). Ничего не отправляет: база и рассылка подставные, функция — настоящая.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'functions', 'notify', 'index.ts');
let src = fs.readFileSync(SRC, 'utf8');
for (const [a, b] of [[/^import \{ createClient \}.*$/m, 'const createClient = () => globalThis.FAKE.db;'], [/^import webpush.*$/m, 'const webpush = globalThis.FAKE.push;']]) {
  if (!a.test(src)) { console.log('ПЛОХО строки import поменялись — поправь тест'); process.exit(1); }
  src = src.replace(a, b);
}

// 15:00 по Гринвичу, пояс UTC: время не зависит от часа запуска
const NOW = Date.parse('2026-12-24T15:00:00Z'), RealDate = Date;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
const D = '2026-12-24', U = 'u1';

let DB, sent, writes, handler;
const from = table => {
  let rows = DB[table] || [], one = false, wr = null;
  const q = {
    select: () => q, eq: (k, v) => { rows = rows.filter(r => r[k] === v); return q; }, is: (k, v) => { rows = rows.filter(r => (r[k] ?? null) === v); return q; },
    gt: (k, v) => { rows = rows.filter(r => r[k] > v); return q; }, maybeSingle: () => { one = true; return q; },
    update: row => { wr = row; return q; }, upsert: row => { writes.push([table, row]); return q; }, delete: () => { throw new Error('delete ' + table); },
    then: (ok, no) => { if (wr) rows.forEach(r => writes.push([table, r.id, wr])); return Promise.resolve({ data: one ? rows[0] || null : rows }).then(ok, no); },
  };
  return q;
};
globalThis.FAKE = { db: { from }, push: { setVapidDetails() {}, async sendNotification(sub, msg) { sent.push({ to: sub.endpoint, ...JSON.parse(msg) }); } } };
globalThis.Deno = { env: { get: () => 'x' }, serve: f => { handler = f; } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-')), file = path.join(dir, 'notify.ts');
fs.writeFileSync(file, src);
await import(pathToFileURL(file).href);

const run = async (tasks, o = {}) => {
  sent = []; writes = [];
  DB = { tasks: tasks.map(t => ({ user_id: U, kind: 'task', done_on: null, section_id: null, space: 'personal', id: t.title, ...t })),
    sections: [['дом', 'personal'], ['работа', 'work'], ['пауза', 'personal', true]].map(([id, space, paused]) => ({ id, space, paused: !!paused, user_id: U })),
    push_subs: [{ id: 1, user_id: U, endpoint: 'tasks', app: 'tasks' }, { id: 2, user_id: U, endpoint: 'korz', app: 'korzinka' }],
    prefs: [{ user_id: U, tz: 'UTC', daily_on: false, daily_time: '15:00:00', last_daily: null, korz_time: '10:00:00', korz_last: null, ...o.prefs }], k_items: o.items || [], task_log: o.logs || [] };
  await handler(new Request('http://x', { method: 'POST', body: '{}' }));
};
let bad = 0, n = 0;
const eq = (name, got, want) => { n++; const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log((ok ? 'ok   ' : 'ПЛОХО ') + name + (ok ? '' : ' — получилось: ' + JSON.stringify(got))); };

// одинаковый набор для всех трёх видов напоминаний
const set = o => [{ title: 'Л дом', section_id: 'дом' }, { title: 'Л без раздела' }, { title: 'Л пометка', section_id: 'дом', space: 'work' }, { title: 'Л кот', pet: 'cat' },
  { title: 'Р раздел', section_id: 'работа', space: 'work' }, { title: 'Р пометка', space: 'work' }, { title: 'Р раздел, поле личное', section_id: 'работа' }, { title: 'На паузе', section_id: 'пауза' }].map(t => ({ ...o, ...t }));
const MINE = ['Л дом', 'Л без раздела', 'Л пометка', 'Л кот'];

await run(set({ due_date: D, remind_at: '15:00:00' }));
eq('в назначенное время — только личные', sent.map(s => s.title), MINE);
eq('рабочие строки в базе не тронуты', writes.map(w => w[1]), MINE);
await run(set({ due_date: D, remind_at: '15:00:00', kind: 'event', start_time: '16:00:00' }));
eq('встречи — только личные', sent.map(s => s.title + ' ' + s.body), MINE.map(t => t + ' Сегодня в 16:00'));
await run(set({ due_date: '2026-12-26', remind_days: 3 }));
eq('заранее — только личные', sent.map(s => s.title), MINE);
await run(set({ due_date: D }), { prefs: { daily_on: true } });
eq('вечерний список — только личные', sent.map(s => [s.title, s.body]), [['Не сделано сегодня: 4', MINE.map(t => '• ' + t).join('\n')]]);
await run(set({ due_date: D }).filter(t => t.title.startsWith('Р')), { prefs: { daily_on: true } });
eq('остались одни рабочие — вечером тишина', sent, []);
const held = (day, moved_to) => ({ user_id: U, task_id: 'долг', day, status: 'moved', moved_to });
for (const [name, log, want] of [['осталась на сегодня', held('2026-12-20', D), ['долг']], ['оставалась вчера, сегодня не спрашивали', held('2026-12-20', '2026-12-23'), []], ['срок потом поменяли', held('2026-12-19', D), []]]) {
  await run([{ title: 'долг', due_date: '2026-12-20', remind_at: '15:00:00' }], { logs: [log] });
  eq('просроченная: ' + name, sent.map(s => s.title), want);
}
await run([], { prefs: { korz_time: '15:00:00' }, items: [{ user_id: U, name: 'Рис', norm: 2, check_every: 14, checked_at: null }] });
eq('Корзинка напоминает как раньше', sent.map(s => [s.to, s.title]), [['korz', 'Пора пересчитать запасы: 1']]);

console.log(bad ? `\nНе прошло: ${bad} из ${n}` : `\nВсё прошло: ${n}`);
process.exit(bad ? 1 : 0);
