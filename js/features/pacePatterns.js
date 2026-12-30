// ============================================
// Beta B31 (item i601): pace and patterns, teacher view only. Three pieces, none of which sends anything:
//   i452 Wildcat suggestions she ticks: in End Class's "next Wildcat" step, beside R4's Suggested groups
//        (B29's K1), "Behind on checkpoints" lists this period's students who are behind by the Behind
//        card's one rule (behindList.compute, rows #42 and #109; no second rule here). Nobody is ticked on
//        open; a tick adds the student to that step's own pick list (the boxes Change and Save read);
//        nothing is stored until the step's existing save. Left out: students already scheduled for Wildcat
//        in the Mon-Sun week of the day the pick is for (META's call; B14 fix 1: the target date's week,
//        modals.wildcatTargetDate), and students a ticked K1 group already put in the pick.
//   i465 Attendance patterns, counts only: absent in PATTERN_MIN or more of the last PATTERN_WINDOW
//        meetings on the same weekday, or of the same period, becomes one more alert kind in B11's
//        gathering function (studentAlerts.entryFor). Computed on the device each time; never stored.
//   i451 (app half) The guide day at End class: "Where the class got to in the guide: Day n of m",
//        prefilled from the calendar (the active assignment's school day, getSchoolDayPosition) and
//        changeable; Complete End of Class saves it for that class period and date as one db.settings row:
//          { key: 'end-class-guide-day-<period>-<YYYY-MM-DD>',
//            value: { activityId, guideDay, guideDays, date, period }, updatedAt }
//        A settings row rides Drive sync, backup, Export / Import JSON and the copy-in like every other
//        setting; no Hub or widget payload reads settings. No webhook action: W-4 (the dated pacing file)
//        comes later, after switch-over, and reads these rows.
// K0: in Privacy mode the suggestions list is not drawn at all (absent from the page, not hidden).
// No inline handlers: every control is wired with addEventListener.
// ============================================

// i465 (META's call): look at the last 4 class meetings on the same weekday, and separately the last 4
// meetings of the same period
const PATTERN_WINDOW = 4;
// i465 (META's call): absent in 3 or more of those 4 is a pattern
const PATTERN_MIN = 3;

const attendancePatterns = {
    WEEKDAY_PLURAL: ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'],

    dow: function(d) {
        const p = String(d).slice(0, 10).split('-').map(Number);
        return new Date(p[0], p[1] - 1, p[2]).getDay();
    },

    // Pure. A meeting of a period is a school day (isSchoolDate, the one school-day check) on which that
    // period's attendance was taken (any row with a mark other than 'unmarked'); Wildcat rows never count.
    // A day the class did not meet (no attendance taken) and a no-school day are skipped. Late is not absent
    // (K1's rule, dashKeepers.absenceFlags); the app has no excused status.
    // Returns { meetings: Map(period -> dates, newest first), absent: Map('student|period' -> Set of dates) }
    index: function({ attendance, niDays, today, since }) {
        const meet = new Map();
        const absent = new Map();
        for (const a of attendance || []) {
            if (!a || a.deletedAt || a.period == null || String(a.period) === 'wildcat') continue;
            if (!a.status || a.status === 'unmarked') continue;
            const d = String(a.date || '').slice(0, 10);
            if (!d || d > today || (since && d < since) || !isSchoolDate(d, niDays || [])) continue;
            const p = String(a.period);
            if (!meet.has(p)) meet.set(p, new Set());
            meet.get(p).add(d);
            if (a.status === 'absent') {
                const k = String(a.studentId) + '|' + p;
                if (!absent.has(k)) absent.set(k, new Set());
                absent.get(k).add(d);
            }
        }
        const meetings = new Map([...meet].map(([p, set]) => [p, [...set].sort().reverse()]));
        return { meetings, absent };
    },

    // Pure. One student's patterns over their class periods (strings), from index's result. Each is
    // { form: 'weekday' | 'period', period, dow (weekday form), count, of, dates (the absences, oldest first) }
    forStudent: function(studentId, periods, idx) {
        const out = [];
        for (const period of periods || []) {
            const p = String(period);
            const dates = idx.meetings.get(p) || [];
            const abs = idx.absent.get(String(studentId) + '|' + p) || new Set();
            const check = (last, extra) => {
                if (last.length < PATTERN_WINDOW) return;
                const hit = last.filter(d => abs.has(d));
                if (hit.length >= PATTERN_MIN) out.push(Object.assign({ period: p, count: hit.length, of: PATTERN_WINDOW, dates: hit.slice().sort() }, extra));
            };
            for (let w = 0; w < 7; w++) check(dates.filter(d => this.dow(d) === w).slice(0, PATTERN_WINDOW), { form: 'weekday', dow: w });
            check(dates.slice(0, PATTERN_WINDOW), { form: 'period' });
        }
        return out;
    },

    key: function(p) { return 'pattern:' + p.form + ':' + p.period + (p.form === 'weekday' ? ':' + p.dow : ''); },

    // "Absent 3 of the last 4 Mondays" / "Absent 3 of the last 4 Period 3 classes" (counts, no names)
    title: function(p) {
        return p.form === 'weekday'
            ? `Absent ${p.count} of the last ${p.of} ${this.WEEKDAY_PLURAL[p.dow]}`
            : `Absent ${p.count} of the last ${p.of} Period ${p.period} classes`;
    },

    sentence: function(p) {
        return p.form === 'weekday'
            ? `Out on ${p.count} of the last ${p.of} ${this.WEEKDAY_PLURAL[p.dow]} this class met.`
            : `Out for ${p.count} of the last ${p.of} times Period ${p.period} met.`;
    }
};

const wildcatSuggest = {
    ROOT_ID: 'end-class-behind-suggest',

    privacyOn: function() {
        return typeof privacyMode !== 'undefined' && privacyMode.isOn();
    },

    // Monday to Sunday of the week `day` is in (a Sunday ends its week: it counts with the Monday before)
    weekOf: function(day) {
        const d = attendancePatterns.dow(day);
        const mon = addDaysToDateString(day, d === 0 ? -6 : 1 - d);
        return { from: mon, to: addDaysToDateString(mon, 6) };
    },

    // Pure. entry: behindList.compute's entry for this period (or null). Returns [{ studentId, reasons }],
    // one per student, from the Behind card's own lines: a missing graded assignment, or the student's team
    // late on a checkpoint. members: Map(teamId -> [student ids]); pickable: Set of String ids (End Class's
    // pick list); scheduled: Set of String ids already scheduled for Wildcat in the week of the pick's day.
    list: function({ entry, members, pickable, scheduled }) {
        if (!entry) return [];
        const by = new Map();
        const add = (sid, reason) => {
            const k = String(sid);
            if (!pickable.has(k) || scheduled.has(k)) return;
            if (!by.has(k)) by.set(k, { studentId: k, reasons: [] });
            by.get(k).reasons.push(reason);
        };
        for (const t of entry.teams || []) {
            const why = `Checkpoint ${t.number} · ${behindList.lateText(t.daysLate)}`;
            for (const sid of members.get(String(t.teamId)) || []) add(sid, why);
        }
        for (const m of entry.missing || []) add(m.studentId, `${m.activityName} · ${m.reason} · ${behindList.lateText(m.daysLate)}`);
        return [...by.values()];
    },

    load: async function(period, pickable) {
        const today = getTodayString();
        const data = await behindList.load(today);
        const entry = data.periods.find(p => p.period === String(period)) || null;
        const members = new Map();
        for (const m of excludeDeleted(await db.teamMembers.toArray())) {
            const k = String(m.teamId);
            if (!members.has(k)) members.set(k, []);
            members.get(k).push(String(m.studentId));
        }
        // B14 fix 1: the Mon-Sun week of the day the pick is for (modals.wildcatTargetDate, the save's own rule),
        // not of today: after Friday's Wildcat the pick is for Monday, so Monday's week counts
        const target = (typeof modals !== 'undefined' && modals.wildcatTargetDate) ? await modals.wildcatTargetDate() : today;
        const wk = this.weekOf(target);
        const scheduled = new Set(excludeDeleted(await db.wildcatSchedule.toArray())
            .filter(r => r.status !== 'cancelled' && String(r.targetDate || '') >= wk.from && String(r.targetDate || '') <= wk.to)
            .map(r => String(r.studentId)));
        return this.list({ entry, members, pickable, scheduled });
    },

    clear: function() {
        const el = document.getElementById(this.ROOT_ID);
        if (el) el.remove();
    },

    // Called by End Class after B29's K1 has drawn (modals.loadEndClassTeams)
    render: async function(period) {
        const loadId = this._loadId = (this._loadId || 0) + 1;
        this.clear();
        if (!period || period === 'wildcat' || this.privacyOn()) return;   // K0: not drawn at all
        const boxes = [...document.querySelectorAll('.wildcat-student-checkbox')];
        const pickable = new Set(boxes.map(c => String(c.value)));
        const names = new Map(boxes.map(c => [String(c.value), c.parentElement ? c.parentElement.textContent.replace(/\s+/g, ' ').trim() : '']));
        const rows = await this.load(period, pickable);
        if (loadId !== this._loadId) return;
        const list = document.getElementById('end-class-wildcat-list');
        if (!list || !list.parentElement) return;
        rows.forEach(r => { r.name = names.get(r.studentId) || ''; });
        rows.sort((a, b) => a.name.localeCompare(b.name));
        list.parentElement.insertBefore(this.element(rows), list);
        this.refresh();
    },

    element: function(rows) {
        const root = document.createElement('div');
        root.id = this.ROOT_ID;
        root.className = 'wildcat-groups wildcat-suggest';
        const items = rows.map(r => {
            const more = r.reasons.length > 1 ? ` · +${r.reasons.length - 1} more` : '';
            return `
            <label class="wildcat-group wildcat-suggest__row" data-student="${escapeHtml(r.studentId)}">
                <input type="checkbox" class="wildcat-suggest-checkbox" value="${escapeHtml(r.studentId)}">
                <span class="wildcat-group__text">
                    <span class="wildcat-suggest__who">${escapeHtml(r.name)}</span>
                    <span class="wildcat-suggest__why">${escapeHtml(r.reasons[0] + more)}</span>
                </span>
            </label>`;
        }).join('');
        root.innerHTML = `
            <h5 class="wildcat-groups__title">Behind on checkpoints <span class="badge wildcat-suggest__count">${rows.length}</span></h5>
            <p class="wildcat-groups__hint">Behind by the Behind card's rule. Tick a student to add them to the next <span class="wildcat-suggest__flex"></span> pick below; nobody is scheduled until you save it.</p>
            ${rows.length ? `<div class="wildcat-groups__list">${items}</div>` : '<p class="wildcat-groups__none">Nobody behind right now.</p>'}`;
        root.querySelector('.wildcat-suggest__flex').textContent = state.flexPeriodName;
        return root;
    },

    pickBox: function(id) {
        return document.querySelector(`.wildcat-student-checkbox[value="${CSS.escape(String(id))}"]`);
    },

    // A ticked K1 group that lists this student, or null
    tickedGroupWith: function(id) {
        return [...document.querySelectorAll('.wildcat-group-checkbox:checked')]
            .find(g => String(g.dataset.students || '').split(',').includes(String(id))) || null;
    },

    // A tick adds the student to the pick (remembering it did); an untick takes off only what it added. If a
    // ticked K1 group also lists the student, the student stays in the pick and that group now owns the tick,
    // so unticking either list never takes away the other's tick.
    toggle: function(box) {
        const id = String(box.value);
        const pick = this.pickBox(id);
        if (box.checked) {
            if (pick && !pick.checked) { pick.checked = true; box.dataset.added = '1'; } else box.dataset.added = '';
        } else {
            if (box.dataset.added === '1' && pick) {
                const g = this.tickedGroupWith(id);
                if (g) g.dataset.added = String(g.dataset.added || '').split(',').filter(Boolean).concat(id).join(',');
                else pick.checked = false;
            }
            box.dataset.added = '';
        }
        if (typeof endClassKeepers !== 'undefined') endClassKeepers.updatePicked();
        this.refresh();
    },

    // A student a ticked K1 group already put in the pick is not offered twice (unless this list ticked them first)
    refresh: function() {
        const root = document.getElementById(this.ROOT_ID);
        if (!root) return;
        root.querySelectorAll('.wildcat-suggest__row').forEach(row => {
            const box = row.querySelector('.wildcat-suggest-checkbox');
            row.hidden = !box.checked && !!this.tickedGroupWith(box.value);
        });
    },

    init: function() {
        document.addEventListener('change', e => {
            const t = e.target;
            if (!(t instanceof HTMLInputElement)) return;
            if (t.classList.contains('wildcat-suggest-checkbox')) this.toggle(t);
            else if (t.classList.contains('wildcat-group-checkbox')) this.refresh();
            else if (t.classList.contains('wildcat-student-checkbox') && !t.checked) {
                // She took the student off the pick by hand: this list's tick follows
                const box = document.querySelector(`.wildcat-suggest-checkbox[value="${CSS.escape(String(t.value))}"]`);
                if (box && box.checked) { box.checked = false; box.dataset.added = ''; this.refresh(); }
            }
        });
    }
};

const guideDay = {
    PREFIX: 'end-class-guide-day-',
    ROW_ID: 'end-class-guide-day',
    _cur: null,   // { period, date, activityId, guideDay, guideDays } for the line on screen

    key: function(period, date) { return this.PREFIX + String(period) + '-' + String(date); },

    get: async function(period, date) {
        const row = await db.settings.get(this.key(period, date));
        return row && row.value ? row.value : null;
    },

    // The active assignment's school day today (B10's "Day n of m"), or what was saved today for this period
    prefill: async function(period, today) {
        if (!period || period === 'wildcat' || typeof homeView === 'undefined') return null;
        const cls = await homeView.classFor(period);
        const act = cls ? await homeView.activeAssignment(cls) : null;
        if (!act) return null;
        const pos = getSchoolDayPosition(today, act.startDate, act.endDate, await getActiveNonInstructionalDays());
        if (!pos || !pos.totalDays) return null;
        const saved = await this.get(period, today);
        const day = saved && String(saved.activityId) === String(act.id) && Number(saved.guideDay) >= 1
            ? Math.min(Number(saved.guideDay), pos.totalDays) : pos.currentDay;
        return { period: String(period), date: today, activityId: act.id, guideDay: day, guideDays: pos.totalDays };
    },

    render: async function(period) {
        const loadId = this._loadId = (this._loadId || 0) + 1;
        const row = document.getElementById(this.ROW_ID);
        if (!row) return;
        const v = await this.prefill(period, getTodayString());
        if (loadId !== this._loadId) return;
        this._cur = v;
        row.hidden = !v;
        this.draw();
    },

    draw: function() {
        const v = this._cur;
        if (!v) return;
        document.getElementById('end-class-guide-day-n').textContent = String(v.guideDay);
        document.getElementById('end-class-guide-day-m').textContent = String(v.guideDays);
        document.getElementById('end-class-guide-day-down').disabled = v.guideDay <= 1;
        document.getElementById('end-class-guide-day-up').disabled = v.guideDay >= v.guideDays;
    },

    step: function(n) {
        if (!this._cur) return;
        this._cur.guideDay = Math.max(1, Math.min(this._cur.guideDays, this._cur.guideDay + n));
        this.draw();
    },

    clear: function() {
        this._loadId = (this._loadId || 0) + 1;
        this._cur = null;
        const row = document.getElementById(this.ROW_ID);
        if (row) row.hidden = true;
    },

    // Complete End of Class: one row for this class period and date (no student data, nothing sent)
    save: async function(period) {
        const v = this._cur;
        if (!v || String(v.period) !== String(period)) return false;
        const now = new Date().toISOString();
        await db.settings.put({ key: this.key(v.period, v.date), value: { activityId: v.activityId, guideDay: v.guideDay, guideDays: v.guideDays, date: v.date, period: v.period }, updatedAt: now });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        return true;
    },

    init: function() {
        const down = document.getElementById('end-class-guide-day-down');
        const up = document.getElementById('end-class-guide-day-up');
        if (down) down.addEventListener('click', () => this.step(-1));
        if (up) up.addEventListener('click', () => this.step(1));
    }
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { wildcatSuggest.init(); guideDay.init(); });
else { wildcatSuggest.init(); guideDay.init(); }
