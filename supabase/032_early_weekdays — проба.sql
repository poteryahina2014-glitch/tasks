-- ПРОБА 032: делает всё по-настоящему на пробной задаче, показывает итог красной «ошибкой» и всё отменяет.
-- Красный текст «ПРОБА …» — это не поломка, а итог. Пришли его Claude.

begin;

-- 1. Тот же SQL, что в 032_early_weekdays.sql
create or replace function complete_task(p_task uuid, p_done_on date)
returns void language plpgsql as $$
declare t tasks;
begin
  select * into t from tasks where id = p_task for update;
  if not found then raise exception 'task not found'; end if;

  insert into task_log (task_id, day, status, done_on, prev_due)
  values (t.id, coalesce(t.due_date, p_done_on), 'done', p_done_on, t.due_date);

  if t.kind = 'occasion' or t.wake_after is not null then
    update tasks set due_date = null, plan_date = null where id = t.id;
  elsif t.repeat_unit is null then
    update tasks set done_on = p_done_on where id = t.id;
  else
    update tasks set due_date = next_of(t,
      case
        when t.repeat_from = 'done' and t.repeat_unit = 'week' and coalesce(array_length(t.repeat_weekdays, 1), 0) > 0
          then greatest(p_done_on, coalesce(t.due_date, p_done_on))
        when t.repeat_from = 'done' then p_done_on
        else coalesce(t.due_date, p_done_on) end)
    where id = t.id;
  end if;
end $$;

grant execute on function complete_task(uuid, date) to authenticated;

-- 2. Пробные задачи (исчезнут вместе с отменой) и итог
do $$
declare u uuid; a uuid; b uuid; c uuid; da text; db text; dc text;
begin
  select user_id into u from tasks order by created_at limit 1;
  -- как будто вошла она: auth.uid() в SQL Editor пустой, а task_log берёт хозяина из него
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  insert into tasks(user_id, title, due_date, repeat_every, repeat_unit, repeat_weekdays, repeat_from)
    values (u, 'ПРОБА ср', '2026-12-02', 1, 'week', array[3], 'done') returning id into a;
  insert into tasks(user_id, title, due_date, repeat_every, repeat_unit, repeat_weekdays, repeat_from)
    values (u, 'ПРОБА 3 дня', '2026-12-02', 3, 'day', null, 'done') returning id into b;
  insert into tasks(user_id, title, due_date, repeat_every, repeat_unit, repeat_weekdays, repeat_from)
    values (u, 'ПРОБА ср от срока', '2026-12-02', 1, 'week', array[3], 'due') returning id into c;
  perform complete_task(a, '2026-12-01');
  perform complete_task(b, '2026-12-01');
  perform complete_task(c, '2026-12-01');
  select due_date::text into da from tasks where id = a;
  select due_date::text into db from tasks where id = b;
  select due_date::text into dc from tasks where id = c;
  raise exception 'ПРОБА окончена, всё отменено. Среда «от выполнения», сделала во вторник: % (ждём 2026-12-09). Раз в 3 дня: % (ждём 2026-12-04). Среда «от срока»: % (ждём 2026-12-09).', da, db, dc;
end $$;
