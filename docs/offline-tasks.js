// Работа без интернета: что особенного у Задач. Общий механизм — offline.js.
// Отметки считаются так же, как complete_task / miss_task / undo_last и триггеры в базе (supabase/*.sql) — меняешь там, поменяй и тут.
const OFF_TASKS = {
  store: 'tm-offline', url: CONFIG.url, key: CONFIG.key,
  uid: () => (S.user ? S.user.id : null),
  say: t => toast(t),
  reload: () => load().catch(() => { }),
  tables: ['tasks', 'task_log', 'payments', 'buys'],                                   // на них накладывается очередь
  queue: { tasks: ['insert', 'update', 'delete'], task_log: ['update'],
    payments: ['insert', 'update', 'delete'], buys: ['insert', 'update', 'delete'] }, // что можно записать без связи
  byId: ['tasks', 'payments', 'buys'],                                                 // правки — построчно, со сравнением
  links: ['wake_after'],
  marks: { complete_task: 'complete', miss_task: 'miss', undo_last: 'undo', buy_op: 'buy' },
  also: o => (o.pay ? [o.pay] : []), // правка платежа, который создаёт «купила», ждёт её
  defaults: { payments: { done_on: null, updated_at: null }, buys: { note: '', price: null, updated_at: null },
    tasks: { kind: 'task', position: 0, repeat_from: 'due', space: 'personal' } },

  // отметка: чья, за какой день, какой срок был на экране; у «Отменить» — какую именно отметку
  mark(fn, args, t, name) {
    if (name === 'buy') return { task: args.p_id, pay: args.p_pay };
    const task = args.p_task, row = t.tasks.find(x => x.id === task), op = { task, day: args.p_done_on || args.p_today || null, due: row ? row.due_date ?? null : null };
    if (name === 'undo') {
      const l = t.task_log.filter(x => x.task_id === task).sort((a, b) => b.id - a.id)[0];
      if (l) { if (l._op) op.ref = l._op; else op.log = l.id; }
    }
    return op;
  },
  // 043_offline_late.sql, у покупок — 041_buys.sql
  call: o => (o.name === 'buy' ? ['buy_op', { p_op: o.id, ...o.args }] : ['offline_op', { p_op: o.id, p_kind: o.name, p_task: o.task, p_day: o.day, p_due: o.due, p_at: new Date(o.at).toISOString(), p_ref: o.ref || null, p_log: o.log || null }]),
  // отметка будит «Следом»: update({ due_date }).eq('wake_after', задача)
  wake(set, calls) {
    const c = calls.find(c => c[0] === 'eq' && c[1][0] === 'wake_after');
    return c && Object.keys(set).join() === 'due_date' && set.due_date ? c[1][1] : null;
  },

  // stand_day (046_srok_na_meste.sql): день, на котором задача стоит, — последний перенос с этого же срока
  stand(t, x) {
    const L = t.task_log.filter(l => l.task_id === x.id), done = Math.max(0, ...L.filter(l => l.status === 'done').map(l => l.id));
    return L.filter(l => l.status === 'moved' && l.moved_to && l.day === x.due_date && l.id > done).map(l => l.moved_to).sort().pop() || x.due_date || null;
  },

  // триггеры task_monthday и task_until
  touch(table, was, t) {
    if (table !== 'tasks') return t;
    if ('repeat_monthday' in t) {
      if (['month', 'year'].includes(t.repeat_unit) && t.due_date) {
        if (!t.repeat_monthday || t.due_date !== monthDay(t.due_date, t.repeat_monthday)) t.repeat_monthday = +t.due_date.slice(8);
      } else t.repeat_monthday = null;
    }
    if (was && t.repeat_unit && t.repeat_until && !t.done_on && t.due_date && t.due_date > t.repeat_until) {
      const last = was.due_date || t.repeat_until;
      t.done_on = last < t.repeat_until ? last : t.repeat_until;
      t.due_date = last;
    }
    return t;
  },
  // «Следом» и история уходят вместе с задачей
  drop(t, table, ids) {
    const gone = new Set(ids);
    if (table === 'payments' || table === 'buys') { t[table] = (t[table] || []).filter(x => !gone.has(x.id)); return; }
    for (let n = -1; n !== gone.size;) { n = gone.size; for (const x of t.tasks) if (gone.has(x.wake_after)) gone.add(x.id); }
    t.tasks = t.tasks.filter(x => !gone.has(x.id));
    t.task_log = t.task_log.filter(l => !gone.has(l.task_id));
  },
  // buy_op: строка списка и платёж меняются только вместе
  buy(t, { p_kind, p_id, p_pay, p_day, p_price, p_item }, at) {
    const cut = (table, id) => { const x = t[table].find(y => y.id === id); t[table] = t[table].filter(y => y !== x); return x; };
    const created_at = new Date(at).toISOString();
    if (p_kind === 'done') {
      const x = cut('buys', p_id);
      if (x && !t.payments.some(y => y.id === p_pay)) t.payments.push({ id: p_pay, paid_on: p_day, amount: p_price, what: x.name, done_on: null, created_at, updated_at: null });
    } else if (cut('payments', p_pay)) t.buys.push({ id: p_id, created_at, updated_at: null, ...p_item });
  },
  rpc(t, op, logId) {
    if (op.name === 'buy') return this.buy(t, op.args, op.at);
    const i = t.tasks.findIndex(x => x.id === op.task), was = t.tasks[i];
    if (!was) return;
    const set = o => { t.tasks[i] = this.touch('tasks', was, { ...was, ...o }); };
    if (op.name === 'undo') {
      const l = t.task_log.filter(x => x.task_id === op.task).sort((a, b) => b.id - a.id)[0];
      if (!l || (op.ref && l._op !== op.ref) || (op.log && l.id !== op.log)) return;
      set({ due_date: l.prev_due || null, done_on: null });
      t.task_log = t.task_log.filter(x => x !== l);
      return;
    }
    if (was.done_on || t.task_log.some(l => l._op === op.id)) return;
    const moved = op.due && was.due_date !== op.due, log = (status, day) => t.task_log.push({ id: logId, task_id: op.task, day, status,
      done_on: status === 'done' ? op.day : null, prev_due: was.due_date || null, part: null, created_at: new Date(op.at).toISOString(), _op: op.id });
    if (op.name === 'complete') {
      if (moved && t.task_log.some(l => l.task_id === op.task && l.day === op.due && l.status === 'done')) return;
      const miss = moved && t.task_log.filter(l => l.task_id === op.task && l.day === op.due && ['missed', 'moved'].includes(l.status)).sort((a, b) => b.id - a.id)[0];
      if (miss) { // тот же раз уже отмечен «не сделано» — сделано важнее (043_offline_late.sql)
        const after = t.task_log.filter(l => l.task_id === op.task && l.id > miss.id);
        if (!after.length) {
          t.task_log = t.task_log.filter(l => l !== miss);
          t.tasks[i] = this.touch('tasks', was, { ...was, due_date: miss.prev_due || null });
          return this.rpc(t, op, logId);
        }
        if (miss.status === 'missed') { Object.assign(miss, { status: 'done', done_on: op.day, part: null, _op: op.id }); return; }
        if (after.some(l => l.status === 'done')) return;
      }
      const done = Math.max(0, ...t.task_log.filter(l => l.task_id === op.task && l.status === 'done').map(l => l.id));
      t.task_log = t.task_log.filter(l => !(l.task_id === op.task && l.status === 'moved' && l.day === was.due_date && l.moved_to > op.day && l.id > done));
      const stand = this.stand(t, was) || op.day;
      log('done', was.due_date || op.day);
      if (was.kind === 'occasion' || was.wake_after) set({ due_date: null, plan_date: null });
      else if (!was.repeat_unit) set({ done_on: op.day });
      else {
        const due = stand, days = was.repeat_unit === 'week' && (was.repeat_weekdays || []).length;
        set({ due_date: nextOf(was, was.repeat_from === 'done' ? (days && due > op.day ? due : op.day) : due) });
      }
    } else if (!moved) {
      if (was.kind === 'habit' && was.repeat_unit) { log('missed', was.due_date); set({ due_date: nextOf(was, was.due_date) }); }
      else if (!was.due_date || this.stand(t, was) < op.day) {
        log('moved', was.due_date || op.day);
        t.task_log[t.task_log.length - 1].moved_to = op.day;
        if (!was.due_date || (was.repeat_unit && was.repeat_until && was.repeat_until < op.day)) set({ due_date: op.day }); // курс закончился — закроет task_until
      }
    }
  },
};
