-- Срок остаётся тем, который поставлен (решение Юли 31.12.2026): утреннее «не сделано» больше не переписывает
-- tasks.due_date на сегодня. Когда о задаче спросили и она осталась на сегодня — видно в task_log.moved_to.
--   task_log (status = 'moved'): day и prev_due — срок задачи, moved_to — день, на который она осталась.
-- Следующий раз у повторяющихся считается как раньше: от дня, на который задача осталась (stand_day).
-- В конце — уже перескочившим задачам возвращается первый срок. Повторный запуск ничего не меняет.

alter table task_log add column if not exists moved_to date;

-- День, на котором задача стоит: последний перенос с этого же срока, иначе сам срок.
create or replace function stand_day(p tasks)
returns date language sql stable security invoker set search_path = public as $$
  select coalesce((select max(l.moved_to) from task_log l
    where l.task_id = p.id and l.status = 'moved' and l.day = p.due_date
      and l.id > coalesce((select max(d.id) from task_log d where d.task_id = p.id and d.status = 'done'), 0)), p.due_date)
$$;
revoke all on function stand_day(tasks) from public, anon;
grant execute on function stand_day(tasks) to authenticated;

create or replace function complete_task(p_task uuid, p_done_on date)
returns void language plpgsql set search_path = public as $$
declare t tasks; stand date;
begin
  select * into t from tasks where id = p_task for update;
  if not found then raise exception 'task not found'; end if;
  stand := coalesce(stand_day(t), p_done_on); -- до записи «сделано»: после неё переносы уже не считаются

  insert into task_log (task_id, day, status, done_on, prev_due)
  values (t.id, coalesce(t.due_date, p_done_on), 'done', p_done_on, t.due_date);

  if t.kind = 'occasion' or t.wake_after is not null then
    -- случай и задача «Следом» не заканчиваются: засыпают до следующего раза
    update tasks set due_date = null, plan_date = null where id = t.id;
  elsif t.repeat_unit is null then
    update tasks set done_on = p_done_on where id = t.id;
  else
    update tasks set due_date = next_of(t,
      case
        when t.repeat_from = 'done' and t.repeat_unit = 'week' and coalesce(array_length(t.repeat_weekdays, 1), 0) > 0
          then greatest(p_done_on, stand)
        when t.repeat_from = 'done' then p_done_on
        else stand end)
    where id = t.id;
  end if;
end $$;

create or replace function miss_task(p_task uuid, p_today date)
returns void language plpgsql set search_path = public as $$
declare t tasks;
begin
  select * into t from tasks where id = p_task for update;
  if not found then raise exception 'task not found'; end if;

  if t.kind = 'habit' and t.repeat_unit is not null then
    insert into task_log (task_id, day, status, prev_due)
    values (t.id, t.due_date, 'missed', t.due_date);
    update tasks set due_date = next_of(t, t.due_date) where id = t.id;
  else
    if t.due_date is not null and stand_day(t) >= p_today then return; end if; -- сегодня уже спросили
    insert into task_log (task_id, day, status, prev_due, moved_to)
    values (t.id, coalesce(t.due_date, p_today), 'moved', t.due_date, p_today);
    -- срока не было — ставим; повтор закончился (курс лекарства) — task_until закроет задачу
    if t.due_date is null or (t.repeat_unit is not null and t.repeat_until < p_today) then
      update tasks set due_date = p_today where id = t.id;
    end if;
  end if;
end $$;

grant execute on function complete_task(uuid, date) to authenticated;
grant execute on function miss_task(uuid, date) to authenticated;

-- Как в 043_offline_late.sql; нового — два места с «31.12».
create or replace function offline_op(p_op uuid, p_kind text, p_task uuid, p_day date, p_due date default null,
  p_at timestamptz default null, p_ref uuid default null, p_log bigint default null)
returns text language plpgsql security invoker set search_path = public as $$
declare t tasks; l task_log; n int; last_log bigint; want bigint;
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
    -- этот же раз на другом устройстве уже отметили «не сделано»: сделано важнее, следующий раз не трогаем
    if p_due is not null and t.due_date is distinct from p_due then
      select * into l from task_log where task_id = p_task and day = p_due and status in ('missed', 'moved') order by id desc limit 1;
      if found then
        if l.id = last_log then
          perform undo_last(p_task); -- пропуск снимаем, ниже — обычное «сделано» за тот день
        elsif l.status = 'missed' then -- после него уже есть другие отметки: меняем только сам пропуск
          update task_log set status = 'done', done_on = p_day, part = null where id = l.id;
          update offline_ops set applied = true, log_id = l.id where op_id = p_op;
          return 'ok';
        elsif exists (select 1 from task_log where task_id = p_task and id > l.id and status = 'done') then return 'already';
        end if;
      end if;
    end if;
    -- 31.12: срок не двигается; сделала раньше, чем на другом устройстве ответили «не сделано», — тот перенос снимаем
    delete from task_log where task_id = p_task and status = 'moved' and day = t.due_date and moved_to > p_day
      and id > coalesce((select max(d.id) from task_log d where d.task_id = p_task and d.status = 'done'), 0);
    perform complete_task(p_task, p_day);
  elsif p_kind = 'miss' then
    if p_due is not null and t.due_date is distinct from p_due then return 'already'; end if;
    -- 31.12: на другом устройстве сегодня уже ответили
    if not (t.kind = 'habit' and t.repeat_unit is not null) and t.due_date < p_day and stand_day(t) >= p_day then return 'already'; end if;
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

-- Уже перескочившие: непрерывная цепочка переносов, которая привела к нынешнему сроку (перенос ставил срок на день,
-- когда его сделали). Срок потом меняли руками — цепочка не сходится, задачу не трогаем.
do $$
declare t record; l record; target date; orig date; ids bigint[];
begin
  for t in select x.id, x.due_date, coalesce(p.tz, 'Europe/Kyiv') tz,
      coalesce((select max(d.id) from task_log d where d.task_id = x.id and d.status = 'done'), 0) last_done
    from tasks x left join prefs p on p.user_id = x.user_id
    where x.done_on is null and x.due_date is not null and x.kind in ('task', 'habit')
  loop
    target := t.due_date; orig := null; ids := '{}';
    for l in select * from task_log where task_id = t.id and status = 'moved' and id > t.last_done order by id desc loop
      exit when l.moved_to is not null or l.prev_due is null or (l.created_at at time zone t.tz)::date <> target;
      update task_log set moved_to = target where id = l.id;
      ids := ids || l.id; orig := l.day; target := l.day;
    end loop;
    if orig is not null then
      update task_log set day = orig, prev_due = orig where id = any(ids);
      update tasks set due_date = orig where id = t.id;
    end if;
  end loop;
end $$;
