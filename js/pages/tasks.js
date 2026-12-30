// ============================================
// Beta B22 (item i598): Tasks (board I2). Hers are "Mine"; the app's are "Automatic · <reason>".
// Filters Open / Today / Overdue / Done (today's All / Today / Overdue / Completed, with the same
// data-filter values), groups Overdue / Today / This week / Later / No date, a quick-add bar
// ("order PLA filament Friday": a date word at the end sets the due date), and each row's sheet
// (today's task form, with Open linked item, Snooze and Delete). The Wildcat email to-dos (row #52)
// are read from today's to-do source (pages.dashboard.wildcatTodos) and shown as Automatic rows:
// no task record is written for them. No inline handlers: everything is wired here.
// ============================================
pages.tasks = {
    currentFilter: 'all',
    FILTERS: ['all', 'today', 'overdue', 'completed'],
    GROUPS: [['overdue', 'Overdue'], ['today', 'Today'], ['week', 'This week'], ['later', 'Later'], ['none', 'No date']],
    DAY_WORDS: { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
        thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6 },
    _token: 0,

    // ---- the reason an automatic task carries (from today's automatic-task kinds, js/features/autoTasks.js) ----
    reasonOf: function(task) {
        if (!task || task.type !== 'auto') return null;
        const key = String(task.autoKey || '');
        if (task.subtype === 'absence-followup' || key.startsWith('absence-followup-')) return 'absence';
        if (task.subtype === 'grading-needed' || key.startsWith('grading-needed-')) return 'grading';
        if (key.startsWith('low-inv-')) return 'low stock';
        if (key.startsWith('overdue-co-')) return 'tool not back';
        return 'app';
    },
    chipText: function(reason) { return reason === 'app' ? 'Automatic' : `Automatic · ${reason}`; },

    // ---- dates ----
    // The day a due date falls on ('YYYY-MM-DD'), or null
    dueDay: function(value) {
        if (value == null || value === '') return null;
        const s = String(value);
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        const d = parseDateString(s);
        return d ? formatDateString(d) : null;
    },
    // The last day of this school week (Friday; on a weekend, the coming Friday)
    weekEnd: function(today) {
        const w = parseDateString(today).getDay();
        return addDaysToDateString(today, w === 6 ? 6 : w === 0 ? 5 : 5 - w);
    },
    groupOf: function(dueDate, now, today) {
        if (!dueDate) return 'none';
        const m = dueMoment(dueDate);
        if (m && m < now) return 'overdue';
        const day = this.dueDay(dueDate);
        if (!day) return 'none';
        if (day <= today) return 'today';
        if (day <= this.weekEnd(today)) return 'week';
        return 'later';
    },
    dueText: function(dueDate, group, today) {
        const day = this.dueDay(dueDate);
        if (!day) return '';
        const d = parseDateString(day);
        if (group === 'today') return 'Today';
        if (group === 'week') return d.toLocaleDateString('en-US', { weekday: 'short' });
        if (day === addDaysToDateString(today, -1)) return 'Yesterday';
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    },

    // ---- quick-add (rows #220, #38): a date word at the end sets the due date; nothing else is parsed ----
    // "today", "tomorrow" (the next calendar day, as Snooze's Tomorrow), or a weekday name: the next such
    // school day after today (weekends and no-school days skipped). No date word: no due date.
    parseQuick: function(text, today, niDays) {
        const words = String(text || '').trim().split(/\s+/).filter(Boolean);
        if (words.length < 2) return { text: words.join(' '), dueDate: null };
        const last = words[words.length - 1].toLowerCase().replace(/[.,!?]+$/, '');
        let due = null;
        if (last === 'today') due = today;
        else if (last === 'tomorrow') due = addDaysToDateString(today, 1);
        else if (Object.prototype.hasOwnProperty.call(this.DAY_WORDS, last)) {
            const want = this.DAY_WORDS[last];
            const weekend = want === 0 || want === 6;
            let s = today;
            for (let i = 0; i < 400; i++) {
                s = addDaysToDateString(s, 1);
                if (parseDateString(s).getDay() !== want) continue;
                if (weekend || isSchoolDate(s, niDays)) { due = s; break; }
            }
        }
        if (!due) return { text: words.join(' '), dueDate: null };
        return { text: words.slice(0, -1).join(' '), dueDate: due };
    },
    quickAdd: async function() {
        const input = document.getElementById('task-quick-add-text');
        const raw = input ? input.value.trim() : '';
        if (!raw) { ui.showToast('Type a task first', 'error'); if (input) input.focus(); return null; }
        const { text, dueDate } = this.parseQuick(raw, getTodayString(), await getActiveNonInstructionalDays());
        const now = new Date().toISOString();
        const id = await db.tasks.add({ description: text, dueDate, priority: 'medium', status: 'pending', completed: false,
            type: 'manual', createdAt: now, updatedAt: now });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        logAction('create', 'task', id, text);
        input.value = '';
        ui.showToast(dueDate ? `Task added, due ${parseDateString(dueDate).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}` : 'Task added', 'success');
        await this.loadTasks();
        return id;
    },
    // The Add Task quick action (row #38): Tasks, with the quick-add field ready
    openQuickAdd: async function() {
        router.navigate('tasks');
        const input = document.getElementById('task-quick-add-text');
        if (input) setTimeout(() => input.focus(), 50);
    },

    // ---- wiring ----
    wire: function() {
        const page = document.getElementById('page-tasks');
        if (!page || page.dataset.wired) return;
        page.dataset.wired = 'true';
        page.querySelectorAll('.tasks-filters button').forEach(btn => btn.addEventListener('click', () => this.setFilter(btn.dataset.filter)));
        const form = document.getElementById('task-quick-add');
        form.addEventListener('submit', e => { e.preventDefault(); this.quickAdd(); });
        document.getElementById('add-task-btn').addEventListener('click', () => modals.showAddTask());
        const list = page.querySelector('.tasks-list');
        list.addEventListener('change', e => {
            const box = e.target.closest('input[data-task-done]');
            if (box) this.tick(Number(box.dataset.taskDone), box.checked);
            const wc = e.target.closest('input[data-wildcat-done]');
            if (wc && wc.checked) this.wildcatDone(wc.dataset.wildcatKind, Number(wc.dataset.wildcatDone));
        });
        list.addEventListener('click', e => {
            const open = e.target.closest('[data-task-open]');
            if (open) return this.openTask(Number(open.dataset.taskOpen));
            const cancel = e.target.closest('[data-wildcat-cancel]');
            if (cancel) return this.wildcatCancel(Number(cancel.dataset.wildcatCancel));
            const go = e.target.closest('[data-task-setup]');
            if (go) pages.settings.go('courses');   // Beta B24: "Set up your classes" opens Settings > Courses and periods
        });
        // Privacy mode: the task form's "Link to" student list shows ids, not names (it is refilled on each pick)
        const linkList = document.getElementById('task-link-entity-id');
        if (linkList) new MutationObserver(() => this.scrubLinkList()).observe(linkList, { childList: true });
        // The task sheet's own controls
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('task-open-linked', () => { const id = modals._taskEditingRow; modals.hideAddTask(); this.openLinked(id); });
        on('task-snooze-go', () => { const v = document.getElementById('task-snooze-date').value; if (v) this.snoozeFromSheet(v); });
        on('task-snooze-tomorrow', e => this.snoozeFromSheet(e.currentTarget.dataset.date));
        on('task-snooze-monday', e => this.snoozeFromSheet(e.currentTarget.dataset.date));
        on('task-delete-btn', async () => {
            const id = modals._taskEditingRow;
            if (id == null) return;
            const gone = await this.deleteTask(id);
            if (gone) modals.hideAddTask();
        });
    },

    render: async function() {
        this.wire();
        autoTasks.generate().then(() => this.loadTasks());   // automatic tasks are made, and close themselves, as on home
        await this.loadTasks();
    },

    setFilter: function(filter) {
        if (!this.FILTERS.includes(filter)) return;
        this.currentFilter = filter;
        document.querySelectorAll('.tasks-filters button').forEach(btn => {
            const on = btn.dataset.filter === filter;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        return this.loadTasks();
    },

    // ---- privacy mode: no student names; a task that names a student shows the student's id ----
    nameScrubber: async function() {
        if (!privacyMode.isOn()) return s => s;
        const pairs = [];
        for (const st of await db.students.toArray()) {
            const id = st.anonId || `Student #${st.id}`;
            const first = (st.firstName || '').trim(), last = (st.lastName || '').trim();
            [displayName(st), st.name, displayName(st, 'last-first'), first && last ? `${first} ${last}` : ''].filter(n => n && n.length > 1).forEach(n => pairs.push([n, id]));
            if (first.length > 1) pairs.push([first, id, true]);
            if (last.length > 1) pairs.push([last, id, true]);
        }
        pairs.sort((a, b) => b[0].length - a[0].length);
        const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return text => {
            let out = String(text || '');
            for (const [n, id, word] of pairs) out = out.replace(new RegExp(word ? `\\b${esc(n)}\\b` : esc(n), 'g'), id);
            return out;
        };
    },
    scrubLinkList: async function() {
        const list = document.getElementById('task-link-entity-id');
        if (!list || !privacyMode.isOn()) return;
        const scrub = await this.nameScrubber();
        [...list.options].forEach(o => { const t = scrub(o.textContent); if (t !== o.textContent) o.textContent = t; });
    },
    studentLabel: function(student) {
        return privacyMode.isOn() ? (student.anonId || `Student #${student.id}`) : displayName(student);
    },

    // ---- the list ----
    loadTasks: async function() {
        const token = ++this._token;
        const container = document.querySelector('.tasks-list');
        if (!container) return;
        try {
            const now = new Date();
            const today = getTodayString();
            const tasks = await db.tasks.toArray();
            const wildcat = await pages.dashboard.wildcatTodos();
            const scrub = await this.nameScrubber();
            if (token !== this._token) return;
            const open = tasks.filter(t => !t.completed && !t.deletedAt).map(t => ({ kind: 'task', task: t, group: this.groupOf(t.dueDate, now, today) }));
            wildcat.items.forEach(w => open.push({ kind: 'wildcat', w, group: this.groupOf(w.dueDate, now, today) }));
            const counts = { overdue: 0, today: 0 };
            open.forEach(r => { if (counts[r.group] != null) counts[r.group]++; });
            this.renderCounts(open.length, counts);

            container.textContent = '';
            if (this.currentFilter === 'completed') {
                const done = tasks.filter(t => t.completed && !t.deletedAt)
                    .sort((a, b) => String(b.completedAt || b.updatedAt || '').localeCompare(String(a.completedAt || a.updatedAt || '')));
                if (!done.length) { container.appendChild(this.emptyNote('Nothing done yet.')); return; }
                container.appendChild(this.groupCard('done', 'Done', done.map(t => this.taskRow(t, 'done', today, scrub))));
                return;
            }
            const groups = this.currentFilter === 'today' ? ['today'] : this.currentFilter === 'overdue' ? ['overdue'] : this.GROUPS.map(g => g[0]);
            const sortKey = r => {
                const due = r.kind === 'task' ? r.task.dueDate : r.w.dueDate;
                const m = due ? dueMoment(due) : null;
                return m ? m.getTime() : Infinity;
            };
            let any = false;
            for (const [key, label] of this.GROUPS) {
                if (!groups.includes(key)) continue;
                const rows = open.filter(r => r.group === key).sort((a, b) => sortKey(a) - sortKey(b));
                if (!rows.length) continue;
                any = true;
                container.appendChild(this.groupCard(key, label, rows.map(r => r.kind === 'task' ? this.taskRow(r.task, key, today, scrub) : this.wildcatRow(r.w, key, today))));
            }
            if (!any) {
                if (this.currentFilter === 'all') container.appendChild(this.emptyState(tasks.length));
                else container.appendChild(this.emptyNote(this.currentFilter === 'today' ? 'Nothing due today.' : 'Nothing overdue.'));
            }
        } catch (error) {
            console.error('Error loading tasks:', error);
            container.innerHTML = '<p class="tasks-empty">Failed to load tasks</p>';
        }
    },

    renderCounts: function(open, counts) {
        const labels = { all: `Open (${open})`, today: `Today (${counts.today})`, overdue: `Overdue (${counts.overdue})`, completed: 'Done' };
        document.querySelectorAll('.tasks-filters button').forEach(b => { b.textContent = labels[b.dataset.filter] || b.textContent; });
    },

    emptyNote: function(text) {
        const p = document.createElement('p');
        p.className = 'tasks-empty';
        p.textContent = text;
        return p;
    },
    // Row #46: with no tasks at all, the old "set up classes" hint is the empty state
    emptyState: function(total) {
        const box = document.createElement('div');
        box.className = 'card tasks-empty-card';
        const p = document.createElement('p');
        p.className = 'tasks-empty';
        p.textContent = 'Nothing to do. Add a task above.';
        box.appendChild(p);
        if (!total) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn btn--secondary';
            b.dataset.taskSetup = 'true';
            b.textContent = 'Set up your classes in Settings';
            box.appendChild(b);
        }
        return box;
    },

    groupCard: function(key, label, rows) {
        const card = document.createElement('section');
        card.className = `card task-group task-group--${key}`;
        card.dataset.group = key;
        const h = document.createElement('h3');
        h.className = 'card__title task-group__title';
        h.textContent = label;
        const n = document.createElement('span');
        n.className = 'task-group__count';
        n.textContent = String(rows.length);
        h.appendChild(n);
        card.setAttribute('aria-label', `${label}, ${rows.length}`);
        card.appendChild(h);
        rows.forEach(r => card.appendChild(r));
        return card;
    },

    chip: function(text, cls) {
        const c = document.createElement('span');
        c.className = 'task-chip ' + cls;
        c.textContent = text;
        return c;
    },

    taskRow: function(task, group, today, scrub) {
        const row = document.createElement('div');
        row.className = 'task-row' + (task.completed ? ' task-row--done' : '');
        row.dataset.taskId = task.id;
        const text = scrub(task.description || '(no words)');
        const tick = document.createElement('label');
        tick.className = 'task-row__tick';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = !!task.completed;
        box.dataset.taskDone = task.id;
        box.setAttribute('aria-label', (task.completed ? 'Not done: ' : 'Done: ') + text);
        tick.appendChild(box);
        row.appendChild(tick);

        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'task-row__open';
        open.dataset.taskOpen = task.id;
        const body = document.createElement('span');
        body.className = 'task-row__body';
        const words = document.createElement('span');
        words.className = 'task-row__text';
        words.textContent = text;
        body.appendChild(words);
        const chips = document.createElement('span');
        chips.className = 'task-row__chips';
        const reason = this.reasonOf(task);
        chips.appendChild(reason ? this.chip(this.chipText(reason), 'task-chip--auto') : this.chip('Mine', 'task-chip--mine'));
        if (task.priority === 'high') chips.appendChild(this.chip('High', 'task-chip--high'));
        if (task.status === 'snoozed' && !task.completed) chips.appendChild(this.chip('Snoozed', 'task-chip--plain'));
        body.appendChild(chips);
        open.appendChild(body);
        if (task.completed) {
            const done = document.createElement('span');
            done.className = 'task-row__due';
            const at = task.completedAt ? new Date(task.completedAt) : null;
            done.textContent = at && !isNaN(at) ? `Done ${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'Done';
            open.appendChild(done);
        } else if (task.dueDate) {
            const t = document.createElement('time');
            t.className = 'task-row__due' + (group === 'overdue' ? ' task-row__due--overdue' : '');
            t.dateTime = this.dueDay(task.dueDate) || '';
            t.textContent = this.dueText(task.dueDate, group, today);
            open.appendChild(t);
        }
        const chev = document.createElement('span');
        chev.className = 'task-row__chev';
        chev.setAttribute('aria-hidden', 'true');
        open.appendChild(chev);
        open.setAttribute('aria-label', `${text}. ${reason ? this.chipText(reason) : 'Mine'}${task.dueDate && !task.completed ? `, due ${this.dueText(task.dueDate, group, today)}` : ''}. Open`);
        row.appendChild(open);
        return row;
    },

    // A Wildcat email to-do (row #52), from today's to-do source; its tick and Cancel are today's
    wildcatRow: function(w, group, today) {
        const row = document.createElement('div');
        row.className = 'task-row task-row--wildcat';
        row.dataset.wildcat = `${w.kind}-${w.id}`;
        const who = this.studentLabel(w.student);
        const flex = state.flexPeriodName || 'Wildcat';
        const text = w.kind === 'signup'
            ? `Email ${w.student.wildcatTeacher || 'the teacher'}: ${who} signed up for ${flex} on ${parseDateString(w.dueDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
            : `Email ${w.student.wildcatTeacher || 'the teacher'}: ${who} did not come to ${flex}`;
        const tick = document.createElement('label');
        tick.className = 'task-row__tick';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.dataset.wildcatDone = w.id;
        box.dataset.wildcatKind = w.kind;
        box.setAttribute('aria-label', `Email sent: ${text}`);
        tick.appendChild(box);
        row.appendChild(tick);
        const body = document.createElement('div');
        body.className = 'task-row__open task-row__open--static';
        const inner = document.createElement('span');
        inner.className = 'task-row__body';
        const words = document.createElement('span');
        words.className = 'task-row__text';
        words.textContent = text;
        inner.appendChild(words);
        const chips = document.createElement('span');
        chips.className = 'task-row__chips';
        chips.appendChild(this.chip(`Automatic · ${flex}`, 'task-chip--auto'));
        chips.appendChild(this.chip(w.kind === 'signup' ? 'Sign-up email' : 'No-show email', 'task-chip--plain'));
        inner.appendChild(chips);
        body.appendChild(inner);
        const t = document.createElement('time');
        t.className = 'task-row__due' + (group === 'overdue' ? ' task-row__due--overdue' : '');
        t.dateTime = w.dueDate;
        t.textContent = this.dueText(w.dueDate, group, today);
        body.appendChild(t);
        row.appendChild(body);
        if (w.kind === 'signup') {
            const cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.className = 'btn btn--secondary task-row__cancel';
            cancel.dataset.wildcatCancel = w.id;
            cancel.textContent = 'Cancel';
            cancel.setAttribute('aria-label', `Cancel this ${flex} sign-up`);
            row.appendChild(cancel);
        }
        return row;
    },

    // ---- actions ----
    // The tick (row #223): done, with Undo (row #23); unticking a done task reopens it
    tick: async function(taskId, done) {
        try {
            const task = await db.tasks.get(taskId);
            if (!task) return;
            const set = on => db.tasks.update(taskId, { completed: on, status: on ? 'completed' : 'pending', completedAt: on ? new Date().toISOString() : null, updatedAt: new Date().toISOString() });
            await set(done);
            if (typeof driveSync !== 'undefined') driveSync.markDirty();
            if (done) {
                logAction('task-complete', 'task', taskId, task.description);
                ui.showUndoToast('Task done', async () => { await set(false); if (typeof driveSync !== 'undefined') driveSync.markDirty(); await this.loadTasks(); });
            } else ui.showToast('Task reopened', 'success');
            await this.loadTasks();
        } catch (error) {
            console.error('Error updating task:', error);
            ui.showToast('Failed to update task', 'error');
        }
    },
    // Kept name (today's toggle)
    toggleComplete: async function(taskId) {
        const task = await db.tasks.get(taskId);
        if (task) await this.tick(taskId, !task.completed);
    },

    // Delete (row #224): today's confirm; an automatic task's key is remembered so it doesn't come back
    deleteTask: async function(taskId) {
        if (!confirm('Are you sure you want to delete this task?')) return false;
        try {
            // 3-16: the dismissal and the delete happen together, or not at all
            await saveTogether(['tasks', 'settings'], async () => {
                const task = await db.tasks.get(taskId);
                if (task && task.type === 'auto' && task.autoKey) {
                    const dismissedSetting = await db.settings.get('dismissed-auto-tasks');
                    const dismissed = dismissedSetting ? dismissedSetting.value : [];
                    dismissed.push(task.autoKey);
                    await db.settings.put({ key: 'dismissed-auto-tasks', value: dismissed });
                }
                await db.tasks.delete(taskId);
            });
            ui.showToast('Task deleted', 'success');
            await this.loadTasks();
            return true;
        } catch (error) {
            console.error('Error deleting task:', error);
            ui.showToast('Failed to delete task', 'error');
            return false;
        }
    },

    // Snooze (row #225): to a date, as today
    snoozeTask: async function(taskId, newDate) {
        try {
            await db.tasks.update(taskId, { dueDate: newDate, status: 'snoozed', snoozedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
            logAction('task-snooze', 'task', taskId, `Snoozed to ${newDate}`);
            if (typeof driveSync !== 'undefined') driveSync.markDirty();
            ui.showToast(`Task snoozed to ${(parseDateString(newDate) || new Date(newDate)).toLocaleDateString()}`, 'info');
            await this.loadTasks();
        } catch (error) {
            console.error('Error snoozing task:', error);
            ui.showToast('Failed to snooze task', 'error');
        }
    },
    // Snooze's two quick days, on her calendar (s730): tomorrow, and the next Monday
    snoozeDays: function() {
        const today = getTodayString();
        const w = parseDateString(today).getDay();
        return { tomorrow: addDaysToDateString(today, 1), monday: addDaysToDateString(today, w === 0 ? 1 : 8 - w) };
    },
    snoozeFromSheet: async function(date) {
        const id = modals._taskEditingRow;
        if (id == null || !date) return;
        modals.hideAddTask();
        await this.snoozeTask(id, date);
    },
    // Today's Snooze strip (swipe left on a touch screen), with its buttons wired here
    showSnoozeUI: function(taskId, rowElement) {
        const existing = document.querySelector('.snooze-ui');
        if (existing) existing.remove();
        const { tomorrow, monday } = this.snoozeDays();
        const div = document.createElement('div');
        div.className = 'snooze-ui';
        const input = document.createElement('input');
        input.type = 'date'; input.value = tomorrow; input.min = tomorrow;
        input.setAttribute('aria-label', 'Snooze to');
        div.appendChild(input);
        const btn = (label, fn, date) => {
            const b = document.createElement('button');
            b.type = 'button'; b.textContent = label;
            if (date) b.dataset.date = date;
            b.addEventListener('click', () => { fn(); div.remove(); });
            div.appendChild(b);
        };
        btn('Snooze', () => this.snoozeTask(taskId, input.value));
        btn('Cancel', () => {});
        btn('Tomorrow', () => this.snoozeTask(taskId, tomorrow), tomorrow);
        btn('Mon', () => this.snoozeTask(taskId, monday), monday);
        rowElement.parentNode.insertBefore(div, rowElement.nextSibling);
    },

    // A row opens its sheet: today's task form, filled in, with Open linked item, Snooze and Delete
    openTask: async function(taskId) {
        const task = await db.tasks.get(taskId);
        if (!task) return;
        await modals.showEditTask(task);
        const reason = this.reasonOf(task);
        const scrub = await this.nameScrubber();
        const kind = document.getElementById('task-sheet-kind');
        if (kind) kind.textContent = reason ? `${this.chipText(reason)}: the app made this task${reason === 'grading' ? ' and closes it when the work is graded' : reason === 'low stock' ? ' and closes it when the stock is back above its reorder level' : reason === 'tool not back' ? ' and closes it when the tool is checked back in' : ''}.` : 'Mine: a task you added.';
        if (privacyMode.isOn()) {
            const shown = scrub(task.description || '');
            document.getElementById('task-description').value = shown;
            if (modals._taskEditing) modals._taskEditing._shownDescription = shown;
        }
        const linked = document.getElementById('task-open-linked');
        if (linked) linked.hidden = !(task.linkedEntityType && task.linkedEntityId != null);
        const { tomorrow, monday } = this.snoozeDays();
        const date = document.getElementById('task-snooze-date');
        date.value = tomorrow; date.min = tomorrow;
        document.getElementById('task-snooze-tomorrow').dataset.date = tomorrow;
        document.getElementById('task-snooze-monday').dataset.date = monday;
        document.getElementById('task-snooze').hidden = !!task.completed;
    },

    // "Open linked item" (row #223): where today's dashboard row went
    openLinked: function(taskId) {
        return pages.dashboard.navigateToTask(taskId);
    },

    // ---- the Wildcat email to-dos' actions: today's, on today's data ----
    wildcatDone: async function(kind, id) {
        await pages.dashboard.markWildcatDone(id, kind);
        ui.showToast('Marked as emailed', 'success');
        await this.loadTasks();
    },
    wildcatCancel: async function(scheduleId) {
        await pages.dashboard.cancelWildcatSignup(scheduleId);
        await this.loadTasks();
    }
};
