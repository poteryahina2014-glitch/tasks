-- Опоздавшая отметка (23.12.2026): вчера на телефоне без связи — «сделано», утром на ПК за тот же день — «не сделано».
-- Раньше отметка с телефона засчитывалась следующему разу (сегодня). Теперь заменяет «не сделано» за свой день.
-- Меняется только функция offline_op (040_offline.sql); имеющиеся данные не трогает.

-- p_kind: complete / miss / undo. p_day — день отметки, p_due — срок, который был на экране, p_at — когда нажали.
-- Для undo: p_ref — номер отметки, которую отменяют, или p_log — её строка в task_log.
-- Ответ: ok — сделано; repeat — эта же отметка уже принята; already — уже отмечено или перенесено в другом месте; gone — задачи нет.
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
