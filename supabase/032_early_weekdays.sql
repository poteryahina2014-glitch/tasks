-- Повтор по дням недели «от выполнения», отмеченный раньше срока, снова получал тот же срок
-- (срок среда, сделала во вторник → опять эта же среда). Теперь отсчёт — от более позднего из срока и дня отметки.
-- Только для повтора по дням недели: у «раз в N дней/недель» отсчёт от дня отметки верный, его не трогаем.
-- Остальное — как в 015_wake.sql.

create or replace function complete_task(p_task uuid, p_done_on date)
returns void language plpgsql as $$
declare t tasks;
begin
  select * into t from tasks where id = p_task for update;
  if not found then raise exception 'task not found'; end if;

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
          then greatest(p_done_on, coalesce(t.due_date, p_done_on))
        when t.repeat_from = 'done' then p_done_on
        else coalesce(t.due_date, p_done_on) end)
    where id = t.id;
  end if;
end $$;

grant execute on function complete_task(uuid, date) to authenticated;
