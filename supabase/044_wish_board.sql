-- Обновление 44: доска желания (Юля, 13.12.2026; эскиз «Эскиз желаний — доска 13.12.html», «да» на код — 23.12.2026).
-- Запускает Claude скриптом baza.mjs. Можно запускать повторно. Старые данные не трогает: только новая таблица.

-- Одна строка — одна вещь на доске: note — записка, pic — картинка в рамке, stk — наклейка (PNG без фона).
-- Поле доски 1200×700 точек на любом экране; x, y — левый верхний угол, r — наклон в градусах, z — кто поверх.
-- Картинка уменьшена на устройстве и записана строкой data:image/...;base64. Удалили желание — уходит и доска.
create table if not exists wish_board (
  id uuid primary key default gen_random_uuid(),
  wish_id uuid not null references wishes on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('note', 'pic', 'stk')),
  x int not null check (x between -1200 and 1200),
  y int not null check (y between -700 and 700),
  w int not null check (w between 1 and 1200),
  h int not null check (h between 1 and 700),
  r int not null default 0 check (r between -180 and 180),
  z int not null default 0,
  t text not null default '' check (length(t) <= 2000),
  c int not null default 1 check (c between 1 and 4),
  pic text check (pic like 'data:image/%' and length(pic) <= 400000),
  created_at timestamptz not null default now(),
  check ((kind = 'note') = (pic is null))
);
create index if not exists wish_board_wish on wish_board (wish_id);
create index if not exists wish_board_user on wish_board (user_id);

alter table wish_board enable row level security;
drop policy if exists own on wish_board;
create policy own on wish_board for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on wish_board to authenticated;
revoke all on wish_board from anon;
