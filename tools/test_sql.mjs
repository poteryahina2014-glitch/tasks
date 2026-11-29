// Автотест базы Задач: как complete_task считает новый срок.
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
const FILES = ['schema.sql', '012_cycle.sql', '015_wake.sql', '032_early_weekdays.sql'];
for (const f of FILES) {
  try { await db.exec(sqlFile(f)); } catch (e) { console.log('ПЛОХО загрузка ' + f + ': ' + e.message); process.exit(1); }
}

const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
let bad = 0, n = 0;
const t = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'ok   ' : 'ПЛОХО ') + name + (ok ? '' : ' — получилось: ' + JSON.stringify(got))); };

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

console.log(bad ? `\nПЛОХО: ${bad} из ${n}` : `\nВсё хорошо: ${n} из ${n}`);
process.exit(bad ? 1 : 0);
