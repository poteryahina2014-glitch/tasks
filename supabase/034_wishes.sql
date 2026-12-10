-- Обновление 34: режим «Желания» (план «Желания в Задачах»).
-- Запускает Claude скриптом baza.mjs. Можно запускать повторно. Старые таблицы не трогает.

-- группы желаний слева (Дом, Книги, Кот…): значок, название, порядок
create table if not exists wish_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (length(name) between 1 and 60),
  emoji text not null default '✨' check (length(emoji) <= 16),
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists wish_groups_user on wish_groups (user_id);

-- желание:
--   groups  — в каких группах (одно желание может быть в нескольких);
--   mark    — go в работе / now можно сейчас / prep нужна подготовка / later после переезда;
--   buy     — «только купить»;
--   kind    — once разовое (процент по шагам) / always постоянное (полоса по задачам с пометкой pet);
--   percent — процент, поправленный вручную (пусто — считать по шагам);
--   stages  — этапы: [{h название, c цвет 1–4, s шаги [{t, d описание, done, on}], l ссылки [{t, u}]}];
--   grown   — сколько раз отмечали шаги: росток только растёт, снятая галочка его не уменьшает;
--   done_on — день, когда исполнилось 🏆.
create table if not exists wishes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null check (length(title) between 1 and 200),
  emoji text not null default '✨' check (length(emoji) <= 16),
  groups uuid[] not null default '{}',
  mark text not null default 'now' check (mark in ('go', 'now', 'prep', 'later')),
  buy boolean not null default false,
  kind text not null default 'once' check (kind in ('once', 'always')),
  pet text check (pet in ('cat', 'bird')),
  percent int check (percent between 0 and 100),
  stages jsonb not null default '[]' check (jsonb_typeof(stages) = 'array'),
  grown int not null default 0 check (grown >= 0),
  note text,
  done_on date,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists wishes_user on wishes (user_id);

alter table wish_groups enable row level security;
drop policy if exists own on wish_groups;
create policy own on wish_groups for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
alter table wishes enable row level security;
drop policy if exists own on wishes;
create policy own on wishes for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on wish_groups, wishes to authenticated;
revoke all on wish_groups, wishes from anon;
