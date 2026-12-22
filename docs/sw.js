// Нужен, чтобы приложение устанавливалось и открывалось без интернета.
// Свои файлы — сначала из сети, мимо кэша браузера (GitHub Pages кэширует на 10 минут), без сети — из кэша.
// Запросы к Supabase не трогаем.
const CACHE = 'tasks-v4';
const SHELL = ['./', 'index.html', 'style.css', 'errlog.js', 'limit.js', 'memo.js', 'wishes.js', 'wishes.css', 'buy.js', 'board.js', 'help.js', 'offline.js', 'offline-tasks.js', 'app.js', 'config.js', 'version.js', 'manifest.json', 'icons/icon-192.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.76.1/dist/umd/supabase.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

// Удаляем только СВОИ старые кэши: адрес сайта общий, чужой кэш — это другое приложение без интернета.
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('tasks-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Связь «есть, но не отвечает»: ждём 4 с и берём из кэша; следующие 15 с остальные файлы — сразу из кэша
// (не висеть на каждом и не смешать старые файлы с новыми).
const WAIT_MS = 4000;
let slowUntil = 0;
async function own(req) {
  const saved = () => caches.match(req, { ignoreSearch: true });
  if (Date.now() < slowUntil) { const c = await saved(); if (c) return c; }
  const web = fetch(req, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return r;
  });
  web.catch(() => { });
  try {
    const r = await Promise.race([web, new Promise((ok, no) => setTimeout(() => no(new Error('долго')), WAIT_MS))]);
    if (r.status < 500) return r;
    return (await saved()) || r;
  } catch (err) {
    slowUntil = Date.now() + 15000;
    return (await saved()) || web;
  }
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin) {
    e.respondWith(own(e.request));
  } else if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
  }
});

// Уведомления с сервера (функция notify в Supabase).
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data.json(); } catch { m = { title: 'Задачи', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Задачи', {
    body: m.body || '', tag: m.tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
  }));
});

// Нажатие на уведомление — открыть приложение (или переключиться на открытое).
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const w = list.find(c => c.url.startsWith(self.registration.scope));
    return w ? w.focus() : self.clients.openWindow('./');
  }));
});
