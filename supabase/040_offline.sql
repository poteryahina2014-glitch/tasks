-- Работа без интернета (карточка «Работа без интернета», 22.12.2026). Имеющиеся данные не меняет: один новый столбец
-- (у старых задач пустой), новая служебная таблица и новая функция. Приложение работает и без этого файла.
-- 1) tasks.updated_at — когда задачу правили: при споре «телефон без связи / ПК» побеждает более новая правка.
-- 2) offline_ops — какие отметки уже приняты: повторная отправка той же отметки ничего не делает.
-- 3) offline_op — отметка «сделано / не сделано / отменить» с номером от устройства.

alter table tasks add column if not exists updated_at timestamptz;

-- Служебные поля (напоминания) правкой не считаются. Время отложенной правки приходит с устройства:
-- в самом поле updated_at или в настройке tm.at (её ставит offline_op); из будущего — обрезается до «сейчас».
create or replace function task_zz_touch() returns trigger language plpgsql as $$
declare v timestamptz := nullif(current_setting('tm.at', true), '')::timestamptz;
begin
  if new.updated_at is distinct from old.updated_at then v := new.updated_at; end if;
  if (to_jsonb(new) - 'updated_at' - 'reminded_on' - 'early_on') is distinct from (to_jsonb(old) - 'updated_at' - 'reminded_on' - 'early_on') then
    new.updated_at := greatest(old.updated_at, least(coalesce(v, now()), now()));
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end $$;
drop trigger if exists task_zz_touch on tasks; -- имя на zz: после остальных триггеров tasks
create trigger task_zz_touch before update on tasks for each row execute function task_zz_touch();

create table if not exists offline_ops (
  op_id uuid primary key,          -- номер придумывает устройство
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  applied boolean not null default false, -- false: принято, но делать было нечего (уже отмечено на другом устройстве)
  log_id bigint,                   -- какую строку task_log создала отметка (для «Отменить»)
  created_at timestamptz not null default now()
);
create index if not exists offline_ops_user on offline_ops (user_id);
alter table offline_ops enable row level security;
drop policy if exists own on offline_ops;
create policy own on offline_ops for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on offline_ops from anon;
grant select, insert, update on offline_ops to authenticated;

-- p_kind: complete / miss / undo. p_day — день отметки, p_due — срок, который был на экране, p_at — когда нажали.
-- Для undo: p_ref — номер отметки, которую отменяют, или p_log — её строка в task_log.
-- Ответ: ok — сделано; repeat — эта же отметка уже принята; already — уже отмечено или перенесено в другом месте; gone — задачи нет.
create or replace function offline_op(p_op uuid, p_kind text, p_task uuid, p_day date, p_due date default null,
  p_at timestamptz default null, p_ref uuid default null, p_log bigint default null)
returns text language plpgsql security invoker set search_path = public as $$
declare t tasks; n int; last_log bigint; want bigint;
begin
  insert into offline_ops (op_id) values (p_op) on conflict (op_id) do nothing;
  get diagnostics n = row_count;
  if n = 0 then return 'repeat'; end if;

  select * into t from tasks where id = p_task for update;
  if not found then return 'gone'; end if;
  if p_at is not null then perform set_config('tm.at', p_at::text, true); end if;
  select max(id) into last_log from task_log where task_id = p_task;

  if p_kind = 'undo' then
    want := p_log;
    if p_ref is not null then
      select log_id into want from offline_ops where op_id = p_ref;
      if want is null then return 'already'; end if;
    end if;
    if last_log is null or (want is not null and want <> last_log) then return 'already'; end if;
    perform undo_last(p_task);
    update offline_ops set applied = true where op_id = p_op;
    return 'ok';
  end if;

  if t.done_on is not null then return 'already'; end if;
  if p_kind = 'complete' then
    if p_due is not null and t.due_date is distinct from p_due
       and exists (select 1 from task_log where task_id = p_task and day = p_due and status = 'done') then return 'already'; end if;
    perform complete_task(p_task, p_day);
  elsif p_kind = 'miss' then
    if p_due is not null and t.due_date is distinct from p_due then return 'already'; end if;
    perform miss_task(p_task, p_day);
  else
    raise exception 'offline_op: %', p_kind;
  end if;
  select max(id) into last_log from task_log where task_id = p_task;
  update offline_ops set applied = true, log_id = last_log where op_id = p_op;
  return 'ok';
end $$;
revoke all on function offline_op(uuid, text, uuid, date, date, timestamptz, uuid, bigint) from public, anon;
grant execute on function offline_op(uuid, text, uuid, date, date, timestamptz, uuid, bigint) to authenticated;
