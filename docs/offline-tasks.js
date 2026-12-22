// Работа без интернета: что особенного у Задач. Общий механизм — offline.js.
// Отметки считаются так же, как complete_task / miss_task / undo_last и триггеры в базе (supabase/*.sql) — меняешь там, поменяй и тут.
const OFF_TASKS = {
  store: 'tm-offline', url: CONFIG.url, key: CONFIG.key,
  uid: () => (S.user ? S.user.id : null),
  say: t => toast(t),
  reload: () => load().catch(() => { }),
  tables: ['tasks', 'task_log'],                                   // на них накладывается очередь
  queue: { tasks: ['insert', 'update', 'delete'], task_log: ['update'] }, // что можно записать без связи
  byId: ['tasks'],                                                 // правки — построчно, со сравнением
  marks: { complete_task: 'complete', miss_task: 'miss', undo_last: 'undo' },
  defaults: { tasks: { kind: 'task', position: 0, repeat_from: 'due', space: 'personal' } },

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
    for (let n = -1; n !== gone.size;) { n = gone.size; for (const x of t.tasks) if (gone.has(x.wake_after)) gone.add(x.id); }
    t.tasks = t.tasks.filter(x => !gone.has(x.id));
    t.task_log = t.task_log.filter(l => !gone.has(l.task_id));
  },
  rpc(t, op, logId) {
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
      log('done', was.due_date || op.day);
      if (was.kind === 'occasion' || was.wake_after) set({ due_date: null, plan_date: null });
      else if (!was.repeat_unit) set({ done_on: op.day });
      else {
        const due = was.due_date || op.day, days = was.repeat_unit === 'week' && (was.repeat_weekdays || []).length;
        set({ due_date: nextOf(was, was.repeat_from === 'done' ? (days && due > op.day ? due : op.day) : due) });
      }
    } else if (!moved) {
      if (was.kind === 'habit' && was.repeat_unit) { log('missed', was.due_date); set({ due_date: nextOf(was, was.due_date) }); }
      else { log('moved', was.due_date || op.day); set({ due_date: op.day }); }
    }
  },
};
