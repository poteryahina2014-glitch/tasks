// Функция notify: каждые 5 минут её вызывает база (pg_cron, см. 005_push.sql).
// Шлёт на телефон:
//  — напоминания о задачах, у которых задано «Напомнить в …» и срок сегодня;
//  — вечером (по умолчанию в 20:00) — список того, что сегодня ещё не сделано.
// Отправляет каждое напоминание один раз и только в течение часа после назначенного времени,
// поэтому лишний вызов ничего не испортит.
// Секреты (Edge Functions → Secrets): VAPID_PUBLIC, VAPID_PRIVATE. SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY Supabase даёт сам.
import { createClient } from 'npm:@supabase/supabase-js@2.76.1';
import webpush from 'npm:web-push@3.6.7';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
webpush.setVapidDetails('https://poteryahina2014-glitch.github.io/tasks/', Deno.env.get('VAPID_PUBLIC')!, Deno.env.get('VAPID_PRIVATE')!);

const WINDOW = 60; // минут после назначенного времени, в которые ещё можно прислать

// ---------- даты (строки 'YYYY-MM-DD', как в приложении) ----------
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const addDays = (s: string, n: number) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const isodow = (s: string) => (parse(s).getUTCDay() + 6) % 7 + 1;
const weekStart = (s: string) => addDays(s, 1 - isodow(s));
const daysBetween = (a: string, b: string) => Math.round((+parse(b) - +parse(a)) / 864e5);
function addMonths(s: string, n: number) {
  const d = parse(s);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d.getUTCDate(), last));
  return iso(t);
}
// то же, что next_due в базе и nextDue в приложении
// mday — исходный день месяца (repeat_monthday): 31 янв → 28 фев → 31 мар
function nextDue(from: string, every: number, unit: string, weekdays: number[] | null, mday?: number | null) {
  every = every || 1;
  if (unit === 'week' && weekdays && weekdays.length) {
    const w0 = weekStart(from);
    let d = addDays(from, 1);
    for (let i = 0; i < 400; i++) {
      if (weekdays.includes(isodow(d)) && (daysBetween(w0, weekStart(d)) / 7) % every === 0) return d;
      d = addDays(d, 1);
    }
  }
  if (unit === 'day') return addDays(from, every);
  if (unit === 'week') return addDays(from, 7 * every);
  const r = addMonths(from, unit === 'month' ? every : 12 * every);
  if (!mday) return r;
  const [y, m] = r.split('-').map(Number);
  return r.slice(0, 8) + String(Math.min(mday, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, '0');
}

// Есть ли задача на день d. У событий срок не сдвигается — повторы считаем от первой даты.
// Несделанная вчера осталась на сегодня (task_log.moved_to), срок при этом прежний — held: её номер.
function onDay(t: any, d: string, held: Set<string>) {
  if (!t.due_date) return false;
  if (t.due_date === d || held.has(t.id + t.due_date)) return true;
  if (t.kind !== 'event' || !t.repeat_unit || t.due_date > d) return false;
  let x = t.due_date;
  for (let i = 0; i < 5000 && x < d; i++) x = nextDue(x, t.repeat_every, t.repeat_unit, t.repeat_weekdays, t.repeat_monthday || +t.due_date.slice(8));
  return x === d;
}

// Местные дата и время пользователя.
function localNow(tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}
const minutes = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const due = (at: string, now: number) => now >= minutes(at) && now < minutes(at) + WINDOW;

async function send(subs: any[], msg: object) {
  for (const s of subs) {
    try {
      // urgency high — Android будит телефон сразу (с обычной срочностью копит до открытия приложения);
      // TTL час — если телефон был выключен, старые напоминания потом не сыплются пачкой
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg),
        { urgency: 'high', TTL: 3600 });
    } catch (e: any) {
      // устройство отписалось или приложение удалено — подписка больше не нужна
      if (e.statusCode === 404 || e.statusCode === 410) await db.from('push_subs').delete().eq('id', s.id);
      else console.error('push', e.statusCode, e.body || e.message);
    }
  }
}

// приложение зовёт функцию с другого адреса (кнопка «Прислать проверочное уведомление»)
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, apikey' };
const reply = (body: object) => new Response(JSON.stringify(body), { headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const input = await req.json().catch(() => ({}));
  if (input.test) {
    // проверка: только на уже подписанное устройство
    const { data } = await db.from('push_subs').select('*').eq('endpoint', input.test);
    await send(data || [], { title: 'Проверка', body: 'Уведомления работают 🎉', tag: 'test' });
    return reply({ test: (data || []).length });
  }
  const { data: subs } = await db.from('push_subs').select('*');
  const users = [...new Set((subs || []).map(s => s.user_id))];
  let sent = 0;
  for (const uid of users) {
    // подписки «Задач» и «Корзинки» разные (app в push_subs, у старых — 'tasks')
    const mySubs = subs!.filter(s => s.user_id === uid && (s.app || 'tasks') === 'tasks');
    const korzSubs = subs!.filter(s => s.user_id === uid && s.app === 'korzinka');
    const { data: pref } = await db.from('prefs').select('*').eq('user_id', uid).maybeSingle();
    const p = pref || { tz: 'Europe/Kyiv', daily_on: true, daily_time: '20:00:00', last_daily: null, korz_time: '10:00:00', korz_last: null };
    const now = localNow(p.tz);
    const [{ data: tasks }, { data: secs }, { data: moved }] = await Promise.all([
      db.from('tasks').select('*').eq('user_id', uid).is('done_on', null),
      db.from('sections').select('id,paused,space').eq('user_id', uid),
      db.from('task_log').select('task_id,day').eq('user_id', uid).eq('status', 'moved').eq('moved_to', now.day),
    ]);
    const paused = new Set((secs || []).filter(s => s.paused).map(s => s.id));
    // рабочие задачи не напоминаем (24.12.2026: для работы другое приложение). Раздел важнее поля задачи — как isWork в docs/app.js
    const space = new Map((secs || []).map(s => [s.id, s.space]));
    const isWork = (t: any) => (space.has(t.section_id) ? space.get(t.section_id) : t.space) === 'work';
    const live = (tasks || []).filter(t => !paused.has(t.section_id) && !isWork(t));

    const held = new Set<string>((moved || []).map(l => l.task_id + l.day));
    // напоминания о конкретных задачах
    for (const t of live) {
      if (!t.remind_at || t.reminded_on === now.day || !onDay(t, now.day, held) || !due(t.remind_at, now.min)) continue;
      await db.from('tasks').update({ reminded_on: now.day }).eq('id', t.id);
      const time = t.start_time ? ` в ${t.start_time.slice(0, 5)}` : '';
      await send(mySubs, { title: t.title, body: t.kind === 'event' ? `Сегодня${time}` : 'Напоминание', tag: 'task-' + t.id });
      sent++;
    }

    // заранее: за remind_days дней до срока (в remind_at или в 10:00), один раз (early_on); пропустили время — пришлём позже в тот же период
    for (const t of live) {
      if (!t.remind_days || !t.due_date || t.kind === 'event' || t.early_on) continue;
      const from = addDays(t.due_date, -t.remind_days);
      if (now.day < from || now.day >= t.due_date || now.min < minutes(t.remind_at || '10:00')) continue;
      await db.from('tasks').update({ early_on: now.day }).eq('id', t.id);
      const left = daysBetween(now.day, t.due_date);
      await send(mySubs, { title: t.title, body: left === 1 ? 'Завтра' : `Через ${left} дн. (${t.due_date.slice(8, 10)}.${t.due_date.slice(5, 7)})`, tag: 'early-' + t.id });
      sent++;
    }

    // вечером — что сегодня ещё не сделано
    if (p.daily_on && p.last_daily !== now.day && due(p.daily_time, now.min)) {
      await db.from('prefs').upsert({ user_id: uid, last_daily: now.day });
      const left = live.filter(t => t.kind !== 'event' && t.due_date && t.due_date <= now.day);
      if (left.length) {
        const names = left.slice(0, 6).map(t => '• ' + t.title).join('\n') + (left.length > 6 ? `\nи ещё ${left.length - 6}` : '');
        await send(mySubs, { title: `Не сделано сегодня: ${left.length}`, body: names, tag: 'daily' });
        sent++;
      }
    }

    // Корзинка: раз в день — что в заначке пора пересчитать
    if (korzSubs.length && p.korz_last !== now.day && due((p as any).korz_time || '10:00', now.min)) {
      await db.from('prefs').upsert({ user_id: uid, korz_last: now.day });
      const { data: items } = await db.from('k_items').select('name,norm,check_every,checked_at').eq('user_id', uid).gt('norm', 0);
      const late = (items || []).filter(i => !i.checked_at || Date.now() - Date.parse(i.checked_at) > (i.check_every || 14) * 864e5);
      if (late.length) {
        const names = late.slice(0, 6).map(i => '• ' + i.name).join('\n') + (late.length > 6 ? `\nи ещё ${late.length - 6}` : '');
        await send(korzSubs, { title: `Пора пересчитать запасы: ${late.length}`, body: names, tag: 'korz-stock' });
        sent++;
      }
    }
  }
  return reply({ users: users.length, sent });
});
