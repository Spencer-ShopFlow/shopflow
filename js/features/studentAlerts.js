// ============================================
// Beta B11 (item i587): one alert list per student (board D1, her words Dec 15-16).
// One function gathers, for one student, every open alert of her kinds, with today's rules and
// thresholds (none is changed here):
//   missing work   - a checkpoint behind the team (alertsEngine type 'checkpoint', autoTasks.js), an
//                    assignment past its end date with checkpoints not done and no form submission
//                    (type 'overdue'); a rating not given (K4 Mirror, dashKeepers.mirrorStudents) is
//                    listed on the tab as her own to-do, not as a thing to talk about
//   absences       - K1, absent 2 or more of the last 10 school days (dashKeepers.absenceFlags), and
//                    today's absence follow-up task (autoTasks absence-followup), and (Beta B31, i465) an
//                    attendance pattern, absent 3 of the last 4 meetings on a weekday or of a period
//                    (attendancePatterns in js/features/pacePatterns.js; counts only, never stored)
//   a skill down   - K3 (dashKeepers.regressionFlag, the engine's own scores)
//   tools          - an active check-out past its return date (the check-out sheet's own rule:
//                    dueDate set and dueMoment(dueDate) < now, js/ui/modals.js)
//   her notes      - a student note written in the last 10 school days and after the last check-in,
//                    except the notes she writes in the Alerts tab's "After you talk" box
// Beta I643 (i643): a note ticked "At next check-in" (B17's atNextCheckIn: true) is listed on C1's check-in
//   card under the student's line until a check-in for that student is completed after the tick (META,
//   Dec 26): the tick is written only when the note is saved, so a ticked note waits while its createdAt is
//   after the dashCheckIn:<uid> row's at (none, or Undo's cleared value, counts as no check-in). It keeps
//   the student on the lists until then. No new stored field: atNextCheckIn and the check-in row are read.
// Reads only, except the check-in and "Remind me next week" rows below, which are device settings
// rows that sync as today's K2 rows do (natural key, never deleted: Undo writes a cleared value):
//   dashCheckIn:<uid> = { date, at, keys }  keys = the alerts open at the check-in; a key not in it is
//                                           "something new" and brings the student back
//   dashSnooze:<uid>  = { until, setAt }     today's K2 snooze row; "Remind me next week" sets 7 days
// Teacher only: nothing here reaches a Hub, widget or email payload.
// ============================================
const studentAlerts = {
    CHECKIN_PREFIX: 'dashCheckIn:',
    REMIND_DAYS: 7,          // "Remind me next week": off the lists for 7 days (today and the next 6)
    NOTE_SOURCE: 'check-in', // notes saved from "After you talk" carry source: 'check-in'
    NOTE_WINDOW: 10,         // her notes: the last 10 school days (the K1 window)
    TOP: 10,                 // M-3 (Release 14): at most 10 lines, then "n more"
    KIND_LABEL: { missing: 'Missing work', attendance: 'Attendance', skill: 'Skill went down', tools: 'Tools not returned', note: 'Your note', rating: 'Rating not entered' },
    KIND_RANK: { missing: 1, attendance: 0, skill: 1, tools: 2, note: 3, rating: 4 },

    checkInKey: function(uid) { return this.CHECKIN_PREFIX + uid; },

    fmtDate: function(d) {
        // A full timestamp (a note's createdAt) is shown on this device's own date; a plain date as written
        if (/T\d/.test(String(d || ''))) { const t = new Date(d); if (!isNaN(t)) return t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); }
        const p = String(d || '').slice(0, 10).split('-').map(Number);
        if (!p[0]) return '';
        return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    },

    // The whole picture for today, from today's data. Returns
    //   { today, niDays, keepers, byStudent: Map(id -> entry), periods: [{ period, rows }], snoozed, other }
    // entry: { student, items (talk), rating, checkIn, snoozed, open (on the lists), lead (first item) }
    load: async function(today) {
        today = today || getTodayString();
        const k = await dashKeepers.load(today);
        const niDays = k.niDays;
        const items = alertOrder.sort(alertOrder.collect(excludeDeleted(await db.alerts.toArray()), excludeDeleted(await db.tasks.toArray())));
        const settings = await db.settings.toArray();
        const rows = new Map(settings.map(r => [String(r.key), r.value]));
        const checkouts = excludeDeleted(await db.checkouts.toArray());
        const inventory = new Map(excludeDeleted(await db.inventory.toArray()).map(i => [String(i.id), i]));
        const notes = excludeDeleted(await db.notes.toArray()).filter(n => n.entityType === 'student');
        const activities = new Map(excludeDeleted(await db.activities.toArray()).map(a => [String(a.id), a]));
        const checkpoints = excludeDeleted(await db.checkpoints.toArray());
        const completions = excludeDeleted(await db.checkpointCompletions.toArray());
        const members = excludeDeleted(await db.teamMembers.toArray());
        const noteStart = dashKeepers.lastSchoolDays(today, this.NOTE_WINDOW, niDays).pop() || today;
        const now = new Date();
        // B31 (i465): attendance patterns, from today's attendance records, computed here each time (never stored)
        const patternIdx = attendancePatterns.index({ attendance: await db.attendance.toArray(), niDays, today, since: k.semesterStart });
        const periodsOf = new Map();
        k.periods.forEach(p => p.studentIds.forEach(id => { if (!periodsOf.has(id)) periodsOf.set(id, []); periodsOf.get(id).push(String(p.period)); }));
        const ctx = { today, niDays, k, items, rows, checkouts, inventory, notes, activities, checkpoints, completions, members, noteStart, now, patternIdx, periodsOf };

        const byStudent = new Map();
        const mine = new Set();
        k.periods.forEach(p => p.studentIds.forEach(id => mine.add(id)));
        for (const id of mine) {
            const student = k.live.get(id);
            if (student) byStudent.set(id, this.entryFor(student, ctx));
        }
        const periods = k.periods.map(p => ({
            period: p.period,
            rows: [...p.studentIds].map(id => byStudent.get(id)).filter(e => e && e.open).sort((a, b) => this.compareEntries(a, b))
        }));
        const snoozed = [...byStudent.values()].filter(e => e.snoozed).sort((a, b) => sortByStudentName(a.student, b.student));
        const other = items.filter(it => it.linkedEntityType !== 'student');
        return { today, niDays, keepers: k, byStudent, periods, snoozed, other };
    },

    // One student's open alerts (the one function the check-in card, Follow-ups and the Alerts tab read)
    entryFor: function(student, ctx) {
        const id = String(student.id);
        const out = [];
        const add = it => out.push(Object.assign({ facts: [], detail: '', since: '' }, it));
        // Missing work, and today's absence follow-up: the alert list's own rows for this student
        for (const it of ctx.items) {
            if (it.linkedEntityType !== 'student' || String(it.linkedEntityId) !== id) continue;
            if (it.kind === 'behind-student' || it.kind === 'missing-work') add(Object.assign(this.missingItem(student, it, ctx), { rank: it.rank }));
            else if (it.kind === 'absence') {
                const dates = Array.isArray(it.row.absenceDates) ? it.row.absenceDates.slice().sort() : [];
                add({ key: 'alert:' + it.key, kind: 'attendance', title: 'Absence follow-up', detail: 'Catch up on what was missed while away.',
                    facts: dates.map(d => this.fmtDate(d)).concat((it.row.missedWork || []).length ? ['Missed work to make up'] : []), since: it.since, rank: it.rank });
            }
        }
        // K1
        const abs = ctx.k.absences.find(a => String(a.student.id) === id);
        // B31 (i465): an attendance pattern is one more item (K1 and a pattern say different things: both count)
        if (ctx.patternIdx) attendancePatterns.forStudent(id, ctx.periodsOf.get(id) || [], ctx.patternIdx).forEach(p => add({
            key: attendancePatterns.key(p), kind: 'attendance', title: attendancePatterns.title(p), detail: attendancePatterns.sentence(p),
            facts: p.dates.map(d => this.fmtDate(d)), since: p.dates[p.dates.length - 1]
        }));
        if (abs) add({ key: 'k1', kind: 'attendance', title: `Absent ${abs.count} of the last ${abs.of} days`, detail: `${abs.count} absences in the last ${abs.of} school days.`, facts: [`${abs.count} of ${abs.of} days`], since: ctx.today });
        // K3
        ctx.k.regressions.filter(r => r.student && String(r.student.id) === id).forEach(r => add({
            key: 'k3:' + (r.skill.id != null ? r.skill.id : r.skill.name), kind: 'skill', title: `${r.skill.name || 'A skill'}: ${r.label}`,
            detail: `The score went from ${r.before.toFixed(1)} to ${r.after.toFixed(1)}.`, facts: [r.before.toFixed(1), r.after.toFixed(1)], since: ctx.today
        }));
        // Tools past their return date
        ctx.checkouts.filter(c => String(c.studentId) === id && !c.returnedAt && c.dueDate && dueMoment(c.dueDate) < ctx.now).forEach(c => {
            const item = ctx.inventory.get(String(c.itemId));
            add({ key: 'tool:' + c.id, kind: 'tools', title: item ? item.name : 'A tool', detail: 'Checked out and not back by its return date.',
                facts: [`Due ${this.fmtDate(c.dueDate)}`], since: String(c.dueDate).slice(0, 10) });
        });
        // Her notes
        const checkIn = this.checkInState(student, ctx.rows);
        const after = checkIn && checkIn.at ? checkIn.at : '';
        ctx.notes.filter(n => Number(n.entityId) === Number(student.id) && n.source !== this.NOTE_SOURCE && dashKeepers.dateOf(n.createdAt) >= ctx.noteStart && String(n.createdAt || '') > after)
            .forEach(n => add({ key: 'note:' + n.id, kind: 'note', title: 'A note you wrote', detail: String(n.content || ''), facts: [this.fmtDate(n.createdAt)], since: dashKeepers.dateOf(n.createdAt) }));
        // Today's alert order (D16): an alert-list row keeps its own rank (behind and absences 0, missing work 1);
        // the kinds the list doesn't carry take the rank of their nearest D16 kind (K1 0, tools 2 as checkouts)
        out.forEach(it => { it.kindLabel = this.KIND_LABEL[it.kind]; if (it.rank == null) it.rank = this.KIND_RANK[it.kind]; });
        out.sort((a, b) => a.rank - b.rank || (String(b.since) < String(a.since) ? -1 : String(b.since) > String(a.since) ? 1 : 0) || String(a.title).localeCompare(String(b.title)));
        const mirror = ctx.k.mirrorStudents.find(m => String(m.student.id) === id);
        const rating = mirror ? { key: 'k4', kind: 'rating', kindLabel: this.KIND_LABEL.rating, title: `No rating or note in ${ctx.k.days} school days`, detail: mirror.last ? `Last rated or noted ${this.fmtDate(mirror.last)}.` : 'Not rated or noted yet.', facts: [] } : null;
        const snoozeRow = student.uid ? ctx.rows.get(dashKeepers.snoozeKey(student.uid)) : null;
        const snoozed = dashKeepers.isSnoozed(snoozeRow, ctx.today);
        const keys = new Set(checkIn && checkIn.date ? checkIn.keys || [] : []);
        const fresh = out.filter(it => !keys.has(it.key));
        const checkedIn = !!(checkIn && checkIn.date);
        // I643: the notes ticked "At next check-in" that no completed check-in has come after, oldest first
        const nextNotes = this.nextCheckInNotes(student, ctx.notes, after);
        const extra = nextNotes.filter(n => !out.some(it => it.key === 'note:' + n.id)).length;
        return {
            student, items: out, rating, checkIn: checkedIn ? checkIn : null, checkedInToday: checkedIn && checkIn.date === ctx.today,
            snoozed, snoozeUntil: snoozed ? snoozeRow.until : null,
            open: !snoozed && ((checkedIn ? fresh.length > 0 : out.length > 0) || nextNotes.length > 0),
            lead: out[0] || null,
            nextNotes, things: out.length + extra
        };
    },

    // A missing checkpoint: which assignment, which checkpoint (the first one the student has not done),
    // the team, and how many class days late
    missingItem: function(student, it, ctx) {
        const m = String(it.key || '').match(/-(\d+)$/);
        const act = m ? ctx.activities.get(m[1]) : null;
        const sid = Number(student.id);
        let cp = null;
        if (act) {
            cp = ctx.checkpoints.filter(c => String(c.activityId) === String(act.id)).sort((a, b) => a.number - b.number)
                .find(c => !ctx.completions.some(x => x.checkpointId === c.id && Number(x.studentId) === sid && x.completed)) || null;
        }
        const team = act ? ctx.members.map(x => x).find(x => Number(x.studentId) === sid) : null;
        const facts = [];
        if (cp && cp.suggestedDate && String(cp.suggestedDate).slice(0, 10) < ctx.today) {
            const pos = getSchoolDayPosition(ctx.today, dashKeepers.addDays(String(cp.suggestedDate).slice(0, 10), 1), ctx.today, ctx.niDays);
            const n = pos ? pos.currentDay : 0;
            if (n) facts.push(`${n} class day${n === 1 ? '' : 's'} late`);
        }
        if (act) facts.push(act.name);
        const overdue = it.kind === 'missing-work';
        return {
            key: 'alert:' + it.key, kind: 'missing',
            title: cp ? `Checkpoint ${cp.number}${cp.title ? ' · ' + cp.title : ''}` : (act ? act.name : 'Missing work'),
            detail: overdue ? `The assignment ended ${this.fmtDate(act && act.endDate)} with checkpoints not done and no form handed in.` : 'Behind the team on checkpoints.',
            facts, since: it.since,
            open: act ? { classId: act.classId, activityId: act.id, teamId: team ? team.teamId : null, checkpointId: cp ? cp.id : null, number: cp ? cp.number : null } : null
        };
    },

    // The lists' order: today's alert order (M-3/D16) by each student's first alert, then the name
    compareEntries: function(a, b) {
        const x = a.lead, y = b.lead;
        if (x && y && x.rank !== y.rank) return x.rank - y.rank;
        const sx = String(x ? x.since : ''), sy = String(y ? y.since : '');
        if (sx !== sy) return sx < sy ? 1 : -1;
        return b.items.length - a.items.length || sortByStudentName(a.student, b.student);
    },

    // I643: one student's notes ticked "At next check-in" (atNextCheckIn true) written after `after` (the
    // last completed check-in's at, '' for none); deleted notes are already left out of `notes`
    nextCheckInNotes: function(student, notes, after) {
        return notes.filter(n => n.atNextCheckIn === true && Number(n.entityId) === Number(student.id) && String(n.createdAt || '') > String(after || ''))
            .sort((a, b) => String(a.createdAt || '') < String(b.createdAt || '') ? -1 : String(a.createdAt || '') > String(b.createdAt || '') ? 1 : Number(a.id) - Number(b.id));
    },

    checkInState: function(student, rows) {
        if (!student || !student.uid) return null;
        const v = rows.get(this.checkInKey(student.uid));
        return v && typeof v === 'object' ? v : null;
    },

    forStudent: async function(studentId, today) {
        const all = await this.load(today);
        const e = all.byStudent.get(String(studentId));
        if (e) return Object.assign({ today: all.today, days: all.keepers.days }, e);
        // A student not in a current class period: still their own alerts
        const s = await db.students.get(Number(studentId));
        if (!s) return null;
        return null;
    },

    // ---- writes (device data that syncs as today's K2 rows) ----
    checkIn: async function(student, entry, today) {
        if (!student || !student.uid) throw new Error('This student has no uid yet');
        const keys = (entry && entry.items || []).map(it => it.key);
        await db.settings.put({ key: this.checkInKey(student.uid), value: { date: today || getTodayString(), at: new Date().toISOString(), keys }, updatedAt: new Date().toISOString() });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
    },

    // Undo never deletes (deletion sync doesn't cover settings): it writes a cleared value
    undoCheckIn: async function(student) {
        if (!student || !student.uid) return;
        const now = new Date().toISOString();
        await db.settings.put({ key: this.checkInKey(student.uid), value: { date: null, at: null, keys: [], clearedAt: now }, updatedAt: now });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
    },

    remindNextWeek: async function(student, today) {
        if (!student || !student.uid) throw new Error('This student has no uid yet');
        const until = dashKeepers.addDays(today || getTodayString(), this.REMIND_DAYS - 1);
        await db.settings.put({ key: dashKeepers.snoozeKey(student.uid), value: { until, setAt: new Date().toISOString() }, updatedAt: new Date().toISOString() });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
    },

    bringBack: async function(student) {
        await dashKeepers.undoCheckIn(student);   // today's K2 Undo: a cleared dashSnooze row
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
    }
};

// ============================================
// The student page's Alerts tab (board D1). Report style: "n things to talk about", "Good news to start
// with" (only when there is some), "At a glance", "Last note", "After you talk", Checked in today (with
// Undo), Remind me next week, Print one page. Built with DOM calls; no inline handlers.
// Privacy mode: the student's id in place of the name.
// ============================================
const studentAlertsTab = {
    _entry: null,
    _student: null,

    el: function(tag, cls, text) {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    },

    who: function(s) {
        return privacyMode.isOn() ? (s.anonId || `Student ${s.id}`) : displayName(s);
    },

    // The count chip on the tab button, drawn when the student page opens
    renderCount: async function(studentId) {
        const chip = document.getElementById('sd-alerts-count');
        if (!chip) return;
        let n = 0;
        try { const e = await studentAlerts.forStudent(studentId); n = e ? e.items.length : 0; } catch (err) { console.error('Alerts count:', err); }
        chip.textContent = n ? String(n) : '';
        chip.hidden = n === 0;
        const btn = document.getElementById('sd-tab-btn-alerts');
        if (btn) btn.setAttribute('aria-label', `Alerts, ${n} open`);
    },

    // The two grade numbers from today's engine (row #237), for the student's class, when skills grading is on
    grades: async function(student) {
        const out = { technical: null, professional: null };
        try {
            const k = await dashKeepers.load();
            const p = k.periods.find(x => x.studentIds.has(String(student.id)));
            const classId = p ? p.classId : student.classId;
            if (classId == null || !isSkillsGradedMode(await getClassMasteryMode(classId))) return out;
            const res = await masteryEngine.recomputeAll(Number(classId));
            const st = res.students.find(x => String(x.studentId) === String(student.id));
            if (st) { out.technical = st.technical.grade; out.professional = st.professional.grade; }
        } catch (e) { console.error('At a glance grades:', e); }
        return out;
    },

    render: async function(student) {
        const box = document.getElementById('student-alerts-content');
        if (!box || !student) return;
        this._student = student;
        const today = getTodayString();
        const entry = await studentAlerts.forStudent(student.id, today);
        this._entry = entry;
        const items = entry ? entry.items : [];
        box.textContent = '';
        const priv = privacyMode.isOn();

        // The student block and Print one page
        const head = this.el('div', 'card alerts-head');
        const ini = this.el('span', 'home-initial', priv ? '#' : (displayName(student) || '?').trim().charAt(0).toUpperCase());
        const name = this.el('div', 'alerts-head__who');
        name.appendChild(this.el('p', 'alerts-head__name', this.who(student)));
        const k = await dashKeepers.load(today);
        const p = k.periods.find(x => x.studentIds.has(String(student.id)));
        const cls = p ? await db.classes.get(Number(p.classId)) : null;
        const tm = (await db.teamMembers.toArray()).find(m => !m.deletedAt && Number(m.studentId) === Number(student.id));
        const team = tm ? await db.teams.get(tm.teamId) : null;
        name.appendChild(this.el('p', 'alerts-head__meta', [cls ? cls.name : '', p ? `P${p.period}` : '', team && !team.deletedAt ? team.name : ''].filter(Boolean).join(' · ')));
        const print = this.el('button', 'btn btn--secondary', 'Print one page');
        print.type = 'button';
        print.id = 'sd-alert-print';
        print.addEventListener('click', () => this.print());
        head.append(ini, name, print);
        box.appendChild(head);

        // n things to talk about
        const things = this.el('section', 'card alerts-card');
        things.id = 'sd-alert-things';
        const h = this.el('h3', 'card__title', items.length ? `${items.length} thing${items.length === 1 ? '' : 's'} to talk about` : 'Nothing to talk about');
        things.appendChild(h);
        things.appendChild(this.el('p', 'card__label', `As of today, ${new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`));
        if (!items.length) things.appendChild(this.el('p', 'home-card__empty', 'No open alerts for this student.'));
        const ol = this.el('ol', 'alert-items');
        items.forEach((it, i) => {
            const li = this.el('li', 'alert-item');
            li.dataset.kind = it.kind;
            li.dataset.key = it.key;
            li.appendChild(this.el('span', 'alert-item__n', String(i + 1)));
            const body = this.el('div', 'alert-item__body');
            body.appendChild(this.el('span', 'alert-item__kind', it.kindLabel));
            body.appendChild(this.el('p', 'alert-item__title', it.title));
            if (it.detail) body.appendChild(this.el('p', 'alert-item__detail', it.detail));
            const facts = this.el('div', 'alert-item__facts');
            it.facts.filter(Boolean).forEach(f => facts.appendChild(this.el('span', 'fact-chip', f)));
            if (it.facts.length) body.appendChild(facts);
            if (it.open) {
                const b = this.el('button', 'btn btn--secondary alert-item__open', it.open.number ? `Open Checkpoint ${it.open.number}` : 'Open the checkpoints');
                b.type = 'button';
                b.addEventListener('click', () => pages.checkpoint.openAt(it.open.classId, it.open.activityId, it.open.teamId, it.open.checkpointId));
                body.appendChild(b);
            }
            li.appendChild(body);
            ol.appendChild(li);
        });
        if (items.length) things.appendChild(ol);
        box.appendChild(things);

        // Her own to-do: a rating not entered (K4), not a thing to talk about
        if (entry && entry.rating) {
            const r = this.el('section', 'card alerts-card alerts-card--quiet');
            r.id = 'sd-alert-rating';
            r.appendChild(this.el('span', 'alert-item__kind', entry.rating.kindLabel));
            r.appendChild(this.el('p', 'alert-item__title', entry.rating.title));
            r.appendChild(this.el('p', 'alert-item__detail', entry.rating.detail));
            box.appendChild(r);
        }

        // Good news to start with: a skill that went up, checkpoints on time (from the same data)
        const good = await this.goodNews(student);
        if (good.length) {
            const g = this.el('section', 'card alerts-card alerts-card--good');
            g.id = 'sd-alert-good';
            g.appendChild(this.el('h3', 'card__title', 'Good news to start with'));
            good.forEach(t => g.appendChild(this.el('p', 'alerts-good__line', t)));
            box.appendChild(g);
        }

        // At a glance
        const grades = await this.grades(student);
        const absent = k.absences.find(a => String(a.student.id) === String(student.id));
        const missing = items.filter(it => it.kind === 'missing').length;
        const glance = this.el('section', 'card alerts-card');
        glance.id = 'sd-alert-glance';
        glance.appendChild(this.el('h3', 'card__title', 'At a glance'));
        const grid = this.el('div', 'alerts-glance');
        const fmt = g => (g == null ? '-' : String(Math.round(g)));
        [['Engineering skills', fmt(grades.technical), 'technical'], ['Prof. practice', fmt(grades.professional), 'professional'],
            [`Absences, ${dashKeepers.ABSENCE_WINDOW} days`, String(absent ? absent.count : await this.absences(student, k)), 'absences'], ['Missing work', String(missing), 'missing']].forEach(([label, n, key]) => {
            const t = this.el('div', 'stat-tile');
            t.dataset.glance = key;
            t.append(this.el('span', 'stat-tile__label', label), this.el('span', 'stat-tile__number', n));
            grid.appendChild(t);
        });
        glance.appendChild(grid);
        box.appendChild(glance);

        // Last note
        const notes = excludeDeleted(await db.notes.toArray()).filter(n => n.entityType === 'student' && Number(n.entityId) === Number(student.id))
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const last = this.el('section', 'card alerts-card');
        last.id = 'sd-alert-last-note';
        last.appendChild(this.el('h3', 'card__title', 'Last note'));
        if (notes[0]) {
            last.appendChild(this.el('p', 'card__label', `${studentAlerts.fmtDate(notes[0].createdAt)} · ${notes[0].source === studentAlerts.NOTE_SOURCE ? 'check-in note' : 'note'}`));
            last.appendChild(this.el('p', 'alerts-note__text', String(notes[0].content || '')));
        } else last.appendChild(this.el('p', 'home-card__empty', 'No notes yet.'));
        box.appendChild(last);

        // After you talk
        const after = this.el('section', 'card alerts-card');
        after.id = 'sd-alert-after';
        after.appendChild(this.el('h3', 'card__title', 'After you talk'));
        const label = this.el('label', 'form-label', 'A note from today');
        label.setAttribute('for', 'sd-alert-note');
        const ta = this.el('textarea', 'form-textarea');
        ta.id = 'sd-alert-note';
        ta.rows = 3;
        const save = this.el('button', 'btn btn--secondary', 'Save note');
        save.type = 'button';
        save.id = 'sd-alert-note-save';
        save.addEventListener('click', () => this.saveNote());
        after.append(label, ta, save);
        box.appendChild(after);

        // Checked in today / Remind me next week
        const acts = this.el('div', 'alerts-actions');
        const checkin = this.el('button', 'btn btn--primary', 'Checked in today');
        checkin.type = 'button';
        checkin.id = 'sd-alert-checkin';
        checkin.addEventListener('click', () => this.checkIn());
        const remind = this.el('button', 'btn btn--secondary', 'Remind me next week');
        remind.type = 'button';
        remind.id = 'sd-alert-remind';
        remind.addEventListener('click', () => this.remind());
        acts.append(checkin, remind);
        if (entry && entry.checkedInToday) {
            const undo = this.el('button', 'btn btn--ghost', 'Undo check-in');
            undo.type = 'button';
            undo.id = 'sd-alert-undo';
            undo.addEventListener('click', () => this.undo());
            acts.appendChild(undo);
        }
        if (!student.uid) { checkin.disabled = true; remind.disabled = true; }
        box.appendChild(acts);
        const state = entry && entry.checkedInToday ? 'Checked in today.' : entry && entry.snoozed ? `Off the check-in lists until ${studentAlerts.fmtDate(dashKeepers.addDays(entry.snoozeUntil, 1))}.` : '';
        const hint = this.el('p', 'home-card__note', `${state ? state + ' ' : ''}"Checked in" takes them off the check-in list until something new comes up.`);
        hint.id = 'sd-alert-hint';
        box.appendChild(hint);
    },

    absences: async function(student, k) {
        const days = new Set(dashKeepers.lastSchoolDays(k.today, dashKeepers.ABSENCE_WINDOW, k.niDays));
        return new Set((await db.attendance.where('studentId').anyOf([student.id, String(student.id)]).toArray())
            .filter(a => !a.deletedAt && a.status === 'absent' && a.period !== 'wildcat' && days.has(a.date)).map(a => a.date)).size;
    },

    // A skill whose latest rating raised the engine's score, and checkpoints ticked by their dates
    goodNews: async function(student) {
        const out = [];
        try {
            const obs = excludeDeleted(await db.skillObservations.toArray()).filter(o => Number(o.studentId) === Number(student.id));
            const skills = new Map(excludeDeleted(await db.skills.toArray()).map(s => [String(s.id), s]));
            const bySkill = new Map();
            obs.forEach(o => { const k = String(o.skillId); if (!bySkill.has(k)) bySkill.set(k, []); bySkill.get(k).push(o); });
            const cfg = await masteryEngine.configFor(student.classId);
            const mode = await getClassMasteryMode(student.classId);
            for (const [sid, list] of bySkill) {
                const ordered = masteryEngine.ordered(list);
                if (ordered.length < 2) continue;
                const now = masteryEngine.scoreHistory(ordered, cfg, mode).raw;
                const prev = masteryEngine.scoreHistory(ordered.slice(0, -1), cfg, mode).raw;
                if (now > prev && skills.get(sid)) out.push(`${skills.get(sid).name} went up, from ${masteryEngine.round1(prev).toFixed(1)} to ${masteryEngine.round1(now).toFixed(1)}.`);
            }
            const cps = new Map(excludeDeleted(await db.checkpoints.toArray()).map(c => [c.id, c]));
            const onTime = excludeDeleted(await db.checkpointCompletions.toArray()).filter(c => Number(c.studentId) === Number(student.id) && c.completed && cps.get(c.checkpointId) && cps.get(c.checkpointId).suggestedDate && String(c.completedAt || '').slice(0, 10) <= String(cps.get(c.checkpointId).suggestedDate).slice(0, 10)).length;
            if (onTime) out.push(`${onTime} checkpoint${onTime === 1 ? '' : 's'} done on time.`);
        } catch (e) { console.error('Good news:', e); }
        return out;
    },

    refresh: async function() {
        if (!this._student) return;
        const s = await db.students.get(this._student.id);
        await this.render(s || this._student);
        await this.renderCount(this._student.id);
        if (typeof homeView !== 'undefined' && !document.getElementById('page-dashboard').classList.contains('hidden')) homeView.render();
    },

    checkIn: async function() {
        const s = this._student;
        try { await studentAlerts.checkIn(s, this._entry); } catch (e) { ui.showToast('Could not check in: ' + e.message, 'error'); return; }
        await this.refresh();
        ui.showUndoToast('Checked in today.', async () => { await studentAlerts.undoCheckIn(s); await this.refresh(); });
    },

    undo: async function() {
        await studentAlerts.undoCheckIn(this._student);
        await this.refresh();
        ui.showToast('Check-in undone.', 'success');
    },

    remind: async function() {
        try { await studentAlerts.remindNextWeek(this._student); } catch (e) { ui.showToast('Could not set the reminder: ' + e.message, 'error'); return; }
        await this.refresh();
        ui.showToast('Off the check-in lists for a week.', 'success');
    },

    // Writes to the same notes store as the Notes tab (row #88), so it shows there
    saveNote: async function() {
        const ta = document.getElementById('sd-alert-note');
        const text = ta ? ta.value.trim() : '';
        if (!text) { ui.showToast('Type a note first.', 'error'); return; }
        const now = new Date().toISOString();
        await db.notes.add({ entityType: 'student', entityId: this._student.id, content: text, source: studentAlerts.NOTE_SOURCE, createdAt: now, updatedAt: now });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        if (pages.studentDetail && pages.studentDetail._tabsRendered) pages.studentDetail._tabsRendered.notes = false;
        await this.render(this._student);
        ui.showToast('Note saved.', 'success');
    },

    // Row #80's approach: window.print() with a print stylesheet; only the Alerts tab prints
    print: function() {
        document.body.classList.add('alerts-print-open');
        const done = () => { document.body.classList.remove('alerts-print-open'); window.removeEventListener('afterprint', done); };
        window.addEventListener('afterprint', done);
        window.print();
    }
};

(function wireAlertsTab() {
    const wire = () => {
        const b = document.getElementById('sd-tab-btn-alerts');
        if (b && !b.dataset.wired) { b.dataset.wired = 'true'; b.addEventListener('click', () => pages.studentDetail.setTab('alerts', b)); }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();
})();
