// Список желаний в Obsidian — сам из «Задач» ✨ (план «Желания в Задачах», пункт i20261210-09, 12.12.2026).
// Раз в час (планировщик, задача «Желания в Obsidian» → «Желания в Obsidian.ps1»):
//   1) строки «- текст» из раздела «## Новые» файла списка → новые желания в базе (такое же название уже есть — не задваивает);
//   2) файл собирается заново из базы: группы, состояние, процент, исполненные 🏆;
//   3) всё ниже «## Ниже — моё» — её ручная часть, переносится как есть. Нет этой строки — файл не трогаем (ошибка).
// Файл пишется под временным именем и заменяется, только если текст изменился; если файл поменяли, пока скрипт работал, —
// не пишем (следующий запуск). Журнал — «Журнал желаний Obsidian.txt» в папке проекта. Автотест — test_zhelaniya.mjs.
// Связь с базой — как у «1. Общее\База\baza.mjs» (пароль базы из файла вне git).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const LIST = 'K:\\Мой диск\\Obsidian\\Личное\\Желания\\Мои желания — общий список.md';
const KEY = 'D:\\Юля\\.secrets\\supabase-db.txt';
const ADDRESS = 'postgresql://postgres.iagqsddhahpzwojxcagq:ПАРОЛЬ@aws-0-eu-north-1.pooler.supabase.com:5432/postgres';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOG = path.join(HERE, '..', 'Журнал желаний Obsidian.txt');
export const HAND = '## Ниже — моё';
const MARK = { go: '▶', now: '🟢', prep: '🟡', later: '🔵' };

// ---------- чистые функции (их проверяет test_zhelaniya.mjs) ----------
// Разделы файла: строки из «## Новые» и ручная часть. hand === null — строки «## Ниже — моё» нет.
export function parseList(md) {
  const text = md.replace(/\r/g, '');
  const at = text.split('\n').findIndex(l => l.trim() === HAND);
  const lines = text.split('\n');
  const top = at < 0 ? lines : lines.slice(0, at);
  const hand = at < 0 ? null : lines.slice(at + 1).join('\n').replace(/^\n+/, '').replace(/\s+$/, '');
  const fresh = []; let inNew = false;
  for (const l of top) {
    if (/^## /.test(l)) { inNew = /^## Новые\s*$/.test(l); continue; }
    if (!inNew) continue;
    const m = l.match(/^\s*[-*]\s+(?:\[[ xX]\]\s+)?(.+?)\s*$/);
    if (m && m[1]) fresh.push(m[1].slice(0, 200));
  }
  return { fresh, hand };
}

// процент разового желания: вручную или по шагам; нет шагов — null
export function pct(w) {
  if (Number.isFinite(w.percent)) return w.percent;
  const s = (Array.isArray(w.stages) ? w.stages : []).flatMap(b => b.s || []);
  return s.length ? Math.round(100 * s.filter(x => x.done).length / s.length) : null;
}
const line = w => {
  const p = w.kind === 'always' ? ' — ∞' : (pct(w) === null ? '' : ` — ${pct(w)}%`);
  return `- ${MARK[w.mark] || '🟢'} ${w.emoji || '✨'} ${w.title}${w.buy ? ' 🛒' : ''}${p}`;
};
const ddmmyyyy = d => d.split('-').reverse().join('.');

export function buildList(groups, wishes, hand) {
  const live = wishes.filter(w => !w.done_on), done = wishes.filter(w => w.done_on);
  const byPos = (a, b) => (a.position - b.position) || String(a.created_at).localeCompare(String(b.created_at));
  // без заголовка «# …»: Obsidian сам показывает имя файла сверху (иначе название дважды)
  const out = [
    '> [!info]- Info',
    '> Собирается сам из «Задач» ✨ раз в час, править — в приложении. Новое — строкой «- текст» в «Новые»: уйдёт в приложение.',
    '> ▶ в работе · 🟢 можно сейчас · 🟡 нужна подготовка · 🔵 после переезда · 🛒 только купить · ∞ постоянное', '',
    '## Новые', '- ', ''];
  for (const g of [...groups].sort(byPos)) {
    const mine = live.filter(w => (w.groups || []).includes(g.id)).sort(byPos);
    if (!mine.length) continue;
    out.push(`## ${g.emoji} ${g.name}`, ...mine.map(line), '');
  }
  const ids = new Set(groups.map(g => g.id));
  const loose = live.filter(w => !(w.groups || []).some(id => ids.has(id))).sort(byPos);
  if (loose.length) out.push('## Без группы', ...loose.map(line), '');
  if (done.length) out.push('## 🏆 Исполнено', ...done.sort((a, b) => b.done_on.localeCompare(a.done_on)).map(w => `- ${w.emoji || '✨'} ${w.title} (${ddmmyyyy(w.done_on)})`), '');
  out.push('---', '', HAND, '', hand || '', '');
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

// ---------- запуск ----------
const stamp = () => new Date().toLocaleString('sv-SE').slice(0, 16);
const log = msg => fs.appendFileSync(LOG, `${stamp()}  ${msg}\n`, 'utf8');

async function main() {
  const pg = (await import('pg')).default;
  const before = fs.statSync(LIST).mtimeMs;
  const md = fs.readFileSync(LIST, 'utf8');
  const { fresh, hand } = parseList(md);
  if (hand === null) throw new Error(`в файле нет строки «${HAND}» — файл не тронут (вернуть строку, и всё ниже неё снова будет «моё»)`);
  const pw = fs.readFileSync(KEY, 'utf8').trim();
  const db = new pg.Client({ connectionString: ADDRESS.replace('ПАРОЛЬ', encodeURIComponent(pw)), ssl: { rejectUnauthorized: false }, statement_timeout: 30000, connectionTimeoutMillis: 30000 });
  await db.connect();
  let added = [];
  try {
    const { rows: [who] } = await db.query('select user_id from wish_groups group by 1 order by count(*) desc limit 1');
    if (!who) throw new Error('в базе нет групп желаний — не понять, чьи это желания');
    const u = who.user_id;
    if (fresh.length) {
      await db.query('begin');
      const { rows: have } = await db.query('select lower(title) t from wishes where user_id = $1', [u]);
      const seen = new Set(have.map(r => r.t));
      const { rows: [{ p }] } = await db.query('select coalesce(max(position), -1) + 1 p from wishes where user_id = $1', [u]);
      for (const t of fresh) {
        if (seen.has(t.toLowerCase())) continue;
        seen.add(t.toLowerCase());
        await db.query(`insert into wishes (user_id, title, position) values ($1, $2, $3)`, [u, t, p + added.length]);
        added.push(t);
      }
      await db.query('commit');
    }
    const groups = (await db.query('select id, name, emoji, position, created_at from wish_groups where user_id = $1', [u])).rows;
    const wishes = (await db.query(`select id, title, emoji, groups, mark, buy, kind, percent, stages, to_char(done_on, 'YYYY-MM-DD') done_on, position, created_at
      from wishes where user_id = $1`, [u])).rows;
    const text = buildList(groups, wishes, hand);
    if (text === md.replace(/\r/g, '')) { log(`без изменений; желаний ${wishes.length}`); return; }
    if (fs.statSync(LIST).mtimeMs !== before) { log(`файл менялся во время работы — не переписан (будет в следующий раз); из «Новых» добавлено ${added.length}`); return; }
    const tmp = LIST + '.tmp';
    fs.writeFileSync(tmp, text, 'utf8');
    if (fs.readFileSync(tmp, 'utf8') !== text) throw new Error('временный файл записался не целиком');
    fs.renameSync(tmp, LIST);
    log(`список обновлён; желаний ${wishes.length}${added.length ? `; из «Новых» добавлено: ${added.join(', ')}` : ''}`);
  } catch (e) {
    try { await db.query('rollback'); } catch { } // откатывать нечего (уже сохранено или связи нет) — главная ошибка ниже
    throw e;
  } finally { await db.end(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(0), e => { log('ОШИБКА: ' + (e.message || e)); console.error(e.message || e); process.exit(1); });
}
