// Автотест скрипта «Список желаний в Obsidian» (zhelaniya_obsidian.mjs): node tools/test_zhelaniya.mjs
import { parseList, buildList, pct, HAND } from './zhelaniya_obsidian.mjs';

const bad = [];
const eq = (a, b, n) => { if (JSON.stringify(a) !== JSON.stringify(b)) bad.push(`${n}: ${JSON.stringify(a)}, ждём ${JSON.stringify(b)}`); };

// «Новые»: только строки этого раздела, пустая «- » не считается, галочка и звёздочка — тоже строки
const md = `# Список\n\n## Новые\n- \n- Флорариум побольше\n* [ ] Сходить в музей\n\n## 🏠 Дом\n- 🟢 🏡 Старое\n\n---\n\n${HAND}\n\n## Не хочу\n- автобусные туры\n`;
const p = parseList(md);
eq(p.fresh, ['Флорариум побольше', 'Сходить в музей'], 'строки из «Новых»');
eq(p.hand, '## Не хочу\n- автобусные туры', 'ручная часть');
eq(parseList('# Список\n## Новые\n- что-то\n').hand, null, 'нет «Ниже — моё» — null');
eq(parseList(md.replace(/\n/g, '\r\n')).fresh.length, 2, 'переводы строк Windows');

// процент: вручную, по шагам, без шагов
eq(pct({ percent: 40, stages: [] }), 40, 'вручную');
eq(pct({ percent: null, stages: [{ s: [{ done: true }, { done: false }, { done: false }, { done: false }] }] }), 25, 'по шагам');
eq(pct({ percent: null, stages: [{ h: 'текст', s: [] }] }), null, 'без шагов');

// сборка: группы по порядку, желание в двух группах, без группы, исполненные отдельно, ручная часть в конце
const G = [{ id: 'b', name: 'Книги', emoji: '📚', position: 1 }, { id: 'a', name: 'Дом', emoji: '🏠', position: 0 }, { id: 'c', name: 'Пусто', emoji: '•', position: 2 }];
const W = [
  { id: 1, title: 'Библиотека', emoji: '📖', groups: ['a', 'b'], mark: 'later', buy: false, kind: 'once', percent: null, stages: [], position: 0 },
  { id: 2, title: 'LEGO', emoji: '🧱', groups: ['a'], mark: 'now', buy: true, kind: 'once', percent: 50, stages: [], position: 1 },
  { id: 3, title: 'Кот', emoji: '🐈', groups: [], mark: 'go', buy: false, kind: 'always', percent: null, stages: [], position: 2 },
  { id: 4, title: 'Флорариум', emoji: '🪴', groups: ['a'], mark: 'now', buy: true, kind: 'once', percent: null, stages: [], position: 3, done_on: '2026-12-12' }
];
const out = buildList(G, W, '## Не хочу\n- автобусные туры');
const sec = n => (out.split(`## ${n}\n`)[1] || '').split('\n\n')[0];
eq(sec('🏠 Дом'), '- 🔵 📖 Библиотека\n- 🟢 🧱 LEGO 🛒 — 50%', 'группа Дом');
eq(sec('📚 Книги'), '- 🔵 📖 Библиотека', 'желание и во второй группе');
eq(out.includes('Пусто'), false, 'пустая группа не выводится');
eq(sec('Без группы'), '- ▶ 🐈 Кот — ∞', 'без группы, постоянное');
eq(sec('🏆 Исполнено'), '- 🪴 Флорариум (12.12.2026)', 'исполненные отдельно и не в группах');
eq(out.indexOf('## 🏠 Дом') < out.indexOf('## 📚 Книги'), true, 'группы по порядку');
eq(out.trimEnd().endsWith(`${HAND}\n\n## Не хочу\n- автобусные туры`), true, 'ручная часть в конце');
// круг: собранный файл снова читается — «Новые» пусты, ручная часть та же, повторная сборка не меняет текст
const again = parseList(out);
eq(again.fresh, [], 'в собранном «Новые» пусты');
eq(buildList(G, W, again.hand), out, 'повторная сборка без изменений');
eq(/^# /m.test(out), false, 'нет заголовка «# …» — имя файла Obsidian показывает сам');

console.log(bad.length ? '✗ ' + bad.join('\n✗ ') : '✓ Список желаний в Obsidian — все проверки прошли');
process.exit(bad.length ? 1 : 0);
