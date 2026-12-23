-- 045: «Подарок: …» — срок в сам день рождения, «начать с» — день, когда задача появилась (просьба Юли 23.12.2026).
-- Раньше срок был днём появления, и на следующий день подарок уже считался просроченным. Можно запускать повторно.
create or replace function bday_gen() returns void language plpgsql security definer set search_path = public as $$
declare r record; loc date; d date; y int; n int;
begin
  for r in select t.*, coalesce(p.tz, 'Europe/Kyiv') as tzz from tasks t left join prefs p on p.user_id = t.user_id
           where t.bday and t.due_date is not null loop
    loc := (now() at time zone r.tzz)::date;
    d := bday_next(r.due_date, loc);
    y := extract(year from d)::int;
    -- поздравить — в сам день
    if d = loc then
      insert into bday_done (user_id, bday_id, year, kind) values (r.user_id, r.id, y, 'hi') on conflict do nothing;
      get diagnostics n = row_count;
      if n > 0 then
        insert into tasks (user_id, title, kind, due_date, remind_at, size, decor, section_id, space, bday_of, bday_year, bday_kind)
        values (r.user_id, 'Поздравить: ' || r.title, 'task', loc, null, 'quick', 'cake', r.section_id, r.space, r.id, y, 'hi')
        on conflict do nothing;
      end if;
    end if;
    -- подарок — за gift_days дней: «начать с» — день появления, срок — сам день рождения (если день рождения добавили позже — сразу)
    if r.gift_days is not null and loc >= d - r.gift_days then
      insert into bday_done (user_id, bday_id, year, kind) values (r.user_id, r.id, y, 'gift') on conflict do nothing;
      get diagnostics n = row_count;
      if n > 0 then
        insert into tasks (user_id, title, kind, start_date, due_date, remind_at, size, section_id, space, bday_of, bday_year, bday_kind)
        values (r.user_id, 'Подарок: ' || r.title, 'task', loc, d, null, 'mid', r.section_id, r.space, r.id, y, 'gift')
        on conflict do nothing;
      end if;
    end if;
  end loop;
end $$;

-- уже появившиеся и не сделанные подарки — так же (срок, который позже или равен дню рождения, не трогаем)
update tasks g set start_date = x.born, due_date = x.day
from (select t.id, (t.created_at at time zone coalesce(p.tz, 'Europe/Kyiv'))::date as born,
        bday_next(b.due_date, (t.created_at at time zone coalesce(p.tz, 'Europe/Kyiv'))::date) as day
      from tasks t join tasks b on b.id = t.bday_of left join prefs p on p.user_id = t.user_id
      where t.bday_kind = 'gift' and t.done_on is null and t.start_date is null and b.due_date is not null) x
where g.id = x.id and g.due_date < x.day;
