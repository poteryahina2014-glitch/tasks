-- Обновление 38: своя картинка у желания (Юля, 13.12.2026; эскиз «Эскиз желаний — картинки 13.12.html», вариант А).
-- Запускает Claude скриптом baza.mjs. Можно запускать повторно. Старые данные не трогает: только новая колонка и новая таблица.

-- В самом желании — только номер картинки (pic_v): строки wishes грузятся каждую минуту и должны оставаться лёгкими.
-- Пусто — картинки нет (на плитке большой эмодзи). Номер растёт при каждой замене: по нему устройство понимает, что кэш устарел.
alter table wishes add column if not exists pic_v int check (pic_v > 0);

-- Сама картинка — отдельно, уменьшенная на устройстве (до 800×600, JPEG) и записанная строкой data:image/...;base64.
-- Удалили желание — уходит и картинка.
create table if not exists wish_pics (
  wish_id uuid primary key references wishes on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  pic text not null check (pic like 'data:image/%' and length(pic) <= 400000),
  updated_at timestamptz not null default now()
);
create index if not exists wish_pics_user on wish_pics (user_id);

alter table wish_pics enable row level security;
drop policy if exists own on wish_pics;
create policy own on wish_pics for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on wish_pics to authenticated;
revoke all on wish_pics from anon;
