// ============================================
// Beta B22 (item i598): Calendar (board I1) with i466's calendar views (Month / Week / Day).
// School days only (Mon-Fri). Each day: a bar per assignment active that day in its course's shade
// (courseShade, never hard-coded), "CPn" on days a checkpoint is due, a chip for a schedule that is not
// Normal (the non-instructional day types delay-2hr, delay-3hr and early-dismissal, and today's manual
// override), and no-school days dimmed with their name. The day panel lists the day's schedule, events,
// what is due, one row per period of that day's bell schedule with its course and "Day n of m", and the
// Wildcat row with that day's drop-in count. "Change this day" opens today's non-instructional day form
// (its Save offers the snow-day shift exactly as Settings' Add Day does). "Add event" opens today's
// event form. Reads only; the one new stored value is this device's view choice (calendar-view).
// No inline handlers: one delegated click listener on the page.
// ============================================
pages.calendar = {
    VIEW_KEY: 'calendar-view',
    VIEWS: ['month', 'week', 'day'],
    // The schedule types a non-instructional row can carry (Settings' form) and the bell schedule each uses
    SCHEDULE_TYPES: { 'delay-2hr': '2-hour delay', 'delay-3hr': '3-hour delay', 'early-dismissal': 'Early dismissal' },
    SCHEDULE_KEYS: { 'delay-2hr': '2-hour-delay', 'delay-3hr': '3-hour-delay', 'early-dismissal': 'early-dismissal' },
    SCHEDULE_NAMES: { 'normal': 'Normal schedule', '2-hour-delay': '2-hour delay', '3-hour-delay': '3-hour delay', 'early-dismissal': 'Early dismissal' },
    MONTHS: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    MAX_BARS: 4,

    currentMonth: new Date().getMonth(),
    currentYear: new Date().getFullYear(),
    selected: null,       // 'YYYY-MM-DD', always a weekday
    view: null,
    _data: null,
    _token: 0,

    // ---- the view, remembered on this device ----
    getView: function() {
        if (!this.view) {
            let v = null;
            try { v = appStorage.local.getItem(this.VIEW_KEY); } catch (e) { v = null; }
            this.view = this.VIEWS.includes(v) ? v : 'month';
        }
        return this.view;
    },
    setView: function(v) {
        if (!this.VIEWS.includes(v)) return Promise.resolve();
        this.view = v;
        try { appStorage.local.setItem(this.VIEW_KEY, v); } catch (e) { /* storage unavailable: this visit only */ }
        return this.renderCalendar();
    },

    // ---- dates ----
    ymd: function(y, m, d) { return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`; },
    dow: function(s) { const d = parseDateString(s); return d ? d.getDay() : 0; },
    // A weekday: Sat and Sun move on to Monday
    weekday: function(s) { const w = this.dow(s); return w === 6 ? addDaysToDateString(s, 2) : w === 0 ? addDaysToDateString(s, 1) : s; },
    mondayOf: function(s) { const w = this.dow(s); return addDaysToDateString(s, w === 0 ? -6 : 1 - w); },
    longDate: function(s) { const d = parseDateString(s); return d ? d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : s; },
    shortDate: function(s) { const d = parseDateString(s); return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : s; },
    syncMonth: function() {
        const d = parseDateString(this.selected);
        this.currentYear = d.getFullYear();
        this.currentMonth = d.getMonth();
    },
    // The selected day inside the shown month: today if it is in it, else the month's first weekday
    fitSelected: function() {
        const inMonth = s => s && s.slice(0, 7) === this.ymd(this.currentYear, this.currentMonth, 1).slice(0, 7);
        if (inMonth(this.selected)) return;
        const today = this.weekday(getTodayString());
        this.selected = inMonth(today) ? today : this.weekday(this.ymd(this.currentYear, this.currentMonth, 1));
        if (!inMonth(this.selected)) this.selected = this.ymd(this.currentYear, this.currentMonth, 1);
    },

    // ---- moving (row #216): a month, a week or a school day ----
    previous: function() { return this.move(-1); },
    next: function() { return this.move(1); },
    move: function(step) {
        const v = this.getView();
        if (v === 'month') {
            this.currentMonth += step;
            if (this.currentMonth < 0) { this.currentMonth = 11; this.currentYear--; }
            if (this.currentMonth > 11) { this.currentMonth = 0; this.currentYear++; }
            this.selected = null;
            this.fitSelected();
        } else if (v === 'week') {
            this.selected = addDaysToDateString(this.selected || this.weekday(getTodayString()), 7 * step);
            this.syncMonth();
        } else {
            let s = this.selected || this.weekday(getTodayString());
            do { s = addDaysToDateString(s, step); } while ([0, 6].includes(this.dow(s)));
            this.selected = s;
            this.syncMonth();
        }
        return this.renderCalendar();
    },
    // Kept names (today's buttons called these)
    previousMonth: function() { return this.move(-1); },
    nextMonth: function() { return this.move(1); },
    goToToday: function() {
        this.selected = this.weekday(getTodayString());
        this.syncMonth();
        return this.renderCalendar();
    },
    // From elsewhere (home's Today strip): open the calendar on a day, in a view
    openDay: function(date, view) {
        this.selected = this.weekday(date || getTodayString());
        this.syncMonth();
        if (view && this.VIEWS.includes(view)) {
            this.view = view;
            try { appStorage.local.setItem(this.VIEW_KEY, view); } catch (e) { /* this visit only */ }
        }
        router.navigate('calendar');
    },
    selectDay: function(date) {
        this.selected = this.weekday(date);
        if (this.getView() === 'week') return this.setView('day');
        this.syncMonth();
        return this.renderCalendar();
    },

    navigateToActivity: function(activityId) {
        state.selectedActivity = activityId;
        router.navigate('activity-detail');
    },

    // "Change this day" (rows #248-#250): today's non-instructional day form, for that day. A day that already
    // has a row opens it to edit or delete; otherwise a new row starts on that day. Save, Delete and the
    // snow-day shift's offer are Settings' own (saveNonInstructionalDay offers the shift on a new no-school day).
    changeDay: async function(date) {
        const all = ((await db.settings.get('non-instructional-days')) || {}).value || [];
        const year = await getActiveSchoolYear();
        const at = all.findIndex(d => d && (!d.schoolYear || d.schoolYear === year) && nonInstructionalDayOn(date, [d]));
        if (at >= 0) {
            await pages.settings.renderNonInstructionalDays();
            await pages.settings.editNonInstructionalDay(at);
        } else {
            pages.settings.showAddNonInstructionalDay();
            document.getElementById('non-instructional-start').value = date;
        }
    },

    // ---- data (reads only) ----
    load: async function() {
        const classes = (await db.classes.toArray()).filter(c => !c.deletedAt);
        const map = ((await db.settings.get('period-year-map')) || {}).value || {};
        const bell = ((await db.settings.get('bell-schedules')) || {}).value || {};
        const year = ((await db.settings.get('school-year')) || {}).value || null;
        const enrolled = await pages.dashboard.wildcatEnrolledIds();
        return {
            activities: excludeDeleted(await db.activities.toArray()).filter(a => a.status !== 'archived'),
            checkpoints: (await db.checkpoints.toArray()).filter(c => !c.deletedAt),
            events: excludeDeleted(await db.events.toArray()),
            classes, classMap: new Map(classes.map(c => [String(c.id), c])), map, bell, year,
            niDays: await getActiveNonInstructionalDays(),
            override: pages.dashboard.manualScheduleOverride ? pages.dashboard.manualScheduleOverride() : null,
            wildcatSchedule: excludeDeleted(await db.wildcatSchedule.toArray()),
            wildcatAttendance: (await db.attendance.where('period').equals('wildcat').toArray()).filter(r => !r.deletedAt),
            enrolled
        };
    },

    // Everything one day shows
    dayInfo: function(date) {
        const D = this._data;
        const ni = D.niDays.filter(n => nonInstructionalDayOn(date, [n]));
        const noSchool = ni.filter(n => NO_SCHOOL_DAY_TYPES.includes(n.type));
        const outside = !!(D.year && D.year.start && D.year.end && (date < D.year.start || date > D.year.end));
        const schoolDay = isSchoolDate(date, D.niDays) && !outside;
        const sched = ni.find(n => this.SCHEDULE_KEYS[n.type]);
        let scheduleKey = sched ? this.SCHEDULE_KEYS[sched.type] : 'normal';
        if (date === getTodayString() && D.override) scheduleKey = D.override;   // her pick for today (row #33)
        const active = !schoolDay ? [] : D.activities.filter(a => {
            if (a.startDate && a.endDate) return a.startDate <= date && date <= a.endDate;
            return a.startDate === date || a.endDate === date;
        }).sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || '')) || String(a.name).localeCompare(String(b.name)));
        const actIds = new Map(D.activities.map(a => [a.id, a]));
        const cps = D.checkpoints.filter(c => c.suggestedDate === date && actIds.has(c.activityId))
            .sort((a, b) => (a.number || 0) - (b.number || 0));
        const events = D.events.filter(e => e.date === date);
        return { date, ni, noSchool, outside, schoolDay, scheduleKey, scheduleRow: sched || null, active, cps, events, actIds };
    },

    shadeOf: function(activity) { return courseShade(this._data.classMap.get(String(activity.classId))); },
    courseName: function(activity) { const c = this._data.classMap.get(String(activity.classId)); return c ? c.name : 'No course'; },
    cpLabel: function(cps) {
        if (!cps.length) return '';
        if (cps.length <= 2) return cps.map(c => `CP${c.number}`).join(' · ');
        return `${cps.length} CPs`;
    },
    scheduleChip: function(info) { return info.scheduleKey === 'normal' ? '' : (this.SCHEDULE_NAMES[info.scheduleKey] || info.scheduleKey); },

    // The class in a period: the period mapping first (row #254), then a class that lists the period
    classFor: function(period) {
        const D = this._data;
        const id = D.map[String(period)];
        if (id != null && id !== '' && D.classMap.has(String(id))) return D.classMap.get(String(id));
        return D.classes.find(c => c.status !== 'archived' && (c.periods || []).map(String).includes(String(period))) || null;
    },
    // The day's periods: that day's bell schedule (Normal when it has none of its own), or with no bell schedule
    // the periods that have a class. The Wildcat row always shows.
    periodsOf: function(info) {
        const D = this._data;
        const times = D.bell[info.scheduleKey] || D.bell.normal || {};
        let list = Object.entries(times).filter(([p, t]) => p !== 'activePeriods' && t && t.start && t.end)
            .sort((a, b) => String(a[1].start).localeCompare(String(b[1].start))).map(([p]) => String(p));
        if (!list.length) {
            const ps = new Set(Object.entries(D.map).filter(([, id]) => id != null && id !== '').map(([p]) => String(p)));
            D.classes.filter(c => c.status !== 'archived').forEach(c => (c.periods || []).forEach(p => ps.add(String(p))));
            list = [...ps].filter(p => p !== 'wildcat').sort((a, b) => Number(a) - Number(b));
        }
        if (!list.includes('wildcat')) list.push('wildcat');
        return list;
    },
    // A class's assignment on a day: the one active that day, newest start first
    assignmentFor: function(cls, date) {
        if (!cls) return null;
        return this._data.activities.filter(a => String(a.classId) === String(cls.id) && a.startDate && a.endDate && a.startDate <= date && date <= a.endDate)
            .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)))[0] || null;
    },
    // Wildcat drop-ins that day, counted as home's Wildcat tile counts today (homeView.wildcatDropIns)
    dropIns: function(date) {
        const D = this._data;
        const ids = new Set();
        D.wildcatAttendance.filter(r => r.date === date && !D.enrolled.has(String(r.studentId))).forEach(r => ids.add(String(r.studentId)));
        D.wildcatSchedule.filter(r => r.targetDate === date && ['pending', 'attendance-created', 'emailed'].includes(r.status) && !D.enrolled.has(String(r.studentId)))
            .forEach(r => ids.add(String(r.studentId)));
        return ids.size;
    },
    periodRows: function(info) {
        if (!info.schoolDay) return [];
        return this.periodsOf(info).map(p => {
            if (p === 'wildcat') {
                const n = this.dropIns(info.date);
                return { p, label: 'WC', kind: 'wildcat', course: state.flexPeriodName || 'Wildcat', work: `${n} drop-in${n === 1 ? '' : 's'}`, n };
            }
            const cls = this.classFor(p);
            if (!cls) return { p, label: `P${p}`, kind: 'planning', course: 'Planning', work: '' };
            const a = this.assignmentFor(cls, info.date);
            const pos = a ? getSchoolDayPosition(info.date, a.startDate, a.endDate, this._data.niDays) : null;
            return { p, label: `P${p}`, kind: 'class', cls, shade: courseShade(cls), course: cls.name, activity: a,
                work: a ? `${a.name}${pos ? ` · Day ${pos.currentDay} of ${pos.totalDays}` : ''}` : 'No assignment today' };
        });
    },

    // ---- render ----
    wire: function() {
        const page = document.getElementById('page-calendar');
        if (!page || page.dataset.wired) return;
        page.dataset.wired = 'true';
        page.addEventListener('click', e => {
            const t = e.target.closest('[data-cal]');
            if (!t || !page.contains(t)) return;
            const act = t.dataset.cal;
            if (act === 'view') this.setView(t.dataset.view);
            else if (act === 'prev') this.previous();
            else if (act === 'next') this.next();
            else if (act === 'today') this.goToToday();
            else if (act === 'add-event') modals.showAddEvent(t.dataset.date || this.selected || getTodayString());
            else if (act === 'day') this.selectDay(t.dataset.date);
            else if (act === 'event') modals.showEditEvent(Number(t.dataset.id));
            else if (act === 'activity') this.navigateToActivity(Number(t.dataset.id));
            else if (act === 'change-day') this.changeDay(t.dataset.date);
        });
        // A saved or deleted event or day, and an approved date shift, show at once
        const redraw = () => { if (!page.classList.contains('hidden')) this.renderCalendar(); };
        ['modal-event', 'modal-non-instructional-day', 'modal-snow-day-ripple'].forEach(id => {
            const m = document.getElementById(id);
            if (!m) return;
            new MutationObserver(() => { if (m.classList.contains('hidden')) redraw(); }).observe(m, { attributes: true, attributeFilter: ['class'] });
        });
    },

    render: async function() {
        this.wire();
        await this.renderCalendar();
    },

    renderCalendar: async function() {
        const token = ++this._token;
        const data = await this.load();
        if (token !== this._token) return;
        this._data = data;
        if (!this.selected) { this.selected = this.weekday(getTodayString()); }
        const v = this.getView();
        if (v === 'month') this.fitSelected(); else this.syncMonth();

        // Title row: the month (or the week, or the day), the view switch
        const title = document.getElementById('calendar-month-year');
        if (title) {
            title.textContent = v === 'month' ? `${this.MONTHS[this.currentMonth]} ${this.currentYear}`
                : v === 'week' ? `Week of ${this.shortDate(this.mondayOf(this.selected))}, ${parseDateString(this.selected).getFullYear()}`
                    : this.longDate(this.selected);
        }
        document.querySelectorAll('#calendar-views [data-view]').forEach(b => {
            const on = b.dataset.view === v;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        const nav = { prev: { month: 'Previous month', week: 'Previous week', day: 'Previous school day' }, next: { month: 'Next month', week: 'Next week', day: 'Next school day' } };
        const prev = document.getElementById('calendar-prev'), next = document.getElementById('calendar-next');
        if (prev) prev.setAttribute('aria-label', nav.prev[v]);
        if (next) next.setAttribute('aria-label', nav.next[v]);
        const add = document.getElementById('calendar-add-event');
        if (add) add.dataset.date = this.selected;

        const grid = document.getElementById('calendar-grid');
        const panel = document.getElementById('calendar-day-panel');
        const layout = document.getElementById('calendar-layout');
        layout.dataset.view = v;
        if (v === 'month') { grid.hidden = false; grid.innerHTML = this.monthHtml(); }
        else if (v === 'week') { grid.hidden = false; grid.innerHTML = this.weekHtml(); }
        else { grid.hidden = true; grid.innerHTML = ''; }
        panel.hidden = v === 'week';
        if (v !== 'week') panel.innerHTML = this.panelHtml(this.dayInfo(this.selected));
        const legend = document.getElementById('calendar-legend');
        if (legend) legend.hidden = v === 'day';
    },

    cellLabel: function(info) {
        const parts = [this.longDate(info.date)];
        if (info.noSchool.length) parts.push(`no school: ${info.noSchool.map(n => n.name).join(', ')}`);
        else if (info.outside) parts.push('outside the school year');
        else {
            parts.push(`${info.active.length} assignment${info.active.length === 1 ? '' : 's'}`);
            info.cps.forEach(c => parts.push(`checkpoint ${c.number} due`));
            const chip = this.scheduleChip(info);
            if (chip) parts.push(info.scheduleRow && info.scheduleRow.name ? `${chip}: ${info.scheduleRow.name}` : chip);
            if (info.events.length) parts.push(`${info.events.length} event${info.events.length === 1 ? '' : 's'}`);
        }
        if (info.date === getTodayString()) parts.push('today');
        return parts.join(', ');
    },

    barsHtml: function(info) {
        const shown = info.active.slice(0, this.MAX_BARS);
        const more = info.active.length - shown.length;
        return `<span class="cal-bars">${shown.map(a => `<span class="cal-bar" role="img" aria-label="${escapeHtml(a.name)}" style="--bar: ${this.shadeOf(a)}"><span class="cal-bar__label">${escapeHtml(a.name)}</span></span>`).join('')}${more > 0 ? `<span class="cal-more">+${more}</span>` : ''}</span>`;
    },

    monthHtml: function() {
        const first = this.ymd(this.currentYear, this.currentMonth, 1);
        const last = this.ymd(this.currentYear, this.currentMonth, new Date(this.currentYear, this.currentMonth + 1, 0).getDate());
        let start = this.mondayOf(this.weekday(first));
        if ([0, 6].includes(this.dow(first))) start = this.weekday(first);
        let end = last;
        const lw = this.dow(last);
        if (lw === 6) end = addDaysToDateString(last, -1); else if (lw === 0) end = addDaysToDateString(last, -2);
        else end = addDaysToDateString(last, 5 - lw);
        const today = getTodayString();
        let html = '<div class="cal-month" role="grid" aria-label="School days">';
        html += '<div class="cal-month__head" role="row">' + ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map(d => `<span role="columnheader">${d}</span>`).join('') + '</div>';
        let first2 = true;
        for (let s = start; s <= end; s = addDaysToDateString(s, 1)) {
            const w = this.dow(s);
            if (w === 0 || w === 6) continue;
            if (w === 1) html += '<div class="cal-month__row" role="row">';
            const info = this.dayInfo(s);
            const d = parseDateString(s);
            const num = (first2 || d.getDate() === 1) ? this.shortDate(s) : String(d.getDate());
            first2 = false;
            const cls = ['cal-day'];
            if (!info.schoolDay) cls.push('cal-day--off');
            if (s.slice(0, 7) !== first.slice(0, 7)) cls.push('cal-day--other');
            if (s === today) cls.push('cal-day--today');
            if (s === this.selected) cls.push('cal-day--selected');
            const chips = [];
            if (info.noSchool.length) chips.push(`<span class="cal-chip cal-chip--off">${escapeHtml(info.noSchool[0].name || 'Break')}</span>`);
            const sch = info.schoolDay ? this.scheduleChip(info) : '';
            if (sch) chips.push(`<span class="cal-chip cal-chip--schedule">${escapeHtml(sch)}</span>`);
            if (info.events.length && info.schoolDay) chips.push(`<span class="cal-chip">${info.events.length === 1 ? escapeHtml(info.events[0].title || 'Event') : `${info.events.length} events`}</span>`);
            if (!info.schoolDay && !info.noSchool.length && info.events.length) chips.push(`<span class="cal-chip">${info.events.length === 1 ? escapeHtml(info.events[0].title || 'Event') : `${info.events.length} events`}</span>`);
            html += `<button type="button" role="gridcell" class="${cls.join(' ')}" data-cal="day" data-date="${s}" aria-label="${escapeHtml(this.cellLabel(info))}"${s === today ? ' aria-current="date"' : ''}${s === this.selected ? ' aria-selected="true"' : ''}>
                <span class="cal-day__top"><span class="cal-day__num">${escapeHtml(num)}</span>${info.cps.length ? `<span class="cal-cp">${escapeHtml(this.cpLabel(info.cps))}</span>` : ''}</span>
                ${chips.length ? `<span class="cal-day__chips">${chips.join('')}</span>` : ''}
                ${this.barsHtml(info)}
            </button>`;
            if (w === 5) html += '</div>';
        }
        html += '</div>';
        return html;
    },

    weekHtml: function() {
        const mon = this.mondayOf(this.selected);
        const today = getTodayString();
        let html = '<div class="cal-week">';
        for (let i = 0; i < 5; i++) {
            const s = addDaysToDateString(mon, i);
            const info = this.dayInfo(s);
            const d = parseDateString(s);
            const head = `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${this.shortDate(s)}`;
            html += `<section class="cal-week__day${info.schoolDay ? '' : ' cal-day--off'}${s === today ? ' cal-week__day--today' : ''}" aria-label="${escapeHtml(this.longDate(s))}">
                <button type="button" class="cal-week__head" data-cal="day" data-date="${s}" aria-label="${escapeHtml(this.cellLabel(info))}. Open this day"${s === today ? ' aria-current="date"' : ''}>
                    <span>${escapeHtml(head)}</span>${info.cps.length ? `<span class="cal-cp">${escapeHtml(this.cpLabel(info.cps))}</span>` : ''}
                </button>
                ${this.dayBodyHtml(info, true)}
            </section>`;
        }
        return html + '</div>';
    },

    // The day's schedule, events, what is due and the period rows (the panel, and each Week column)
    dayBodyHtml: function(info, compact) {
        let h = '';
        if (info.noSchool.length) h += `<p class="cal-panel__line"><span class="cal-chip cal-chip--off">${escapeHtml(info.noSchool.map(n => n.name || 'Break').join(', '))}</span> No school</p>`;
        else if (info.outside) h += '<p class="cal-panel__line">Outside the school year</p>';
        else {
            const sch = this.scheduleChip(info);
            if (compact) { if (sch) h += `<p class="cal-panel__line"><span class="cal-chip cal-chip--schedule">${escapeHtml(sch)}</span></p>`; }
        }
        if (!compact) {
            const due = info.cps.length;
            const summary = [info.events.length ? `${info.events.length} event${info.events.length === 1 ? '' : 's'}` : 'No events', due ? `${due} checkpoint${due === 1 ? '' : 's'} due` : 'nothing due'].join(' · ');
            h += `<p class="cal-panel__line">${escapeHtml(summary)}</p>`;
        }
        if (info.events.length) {
            h += `<ul class="cal-list" aria-label="Events">${info.events.map(e => `<li><button type="button" class="cal-item" data-cal="event" data-id="${e.id}"><span class="cal-item__what">${escapeHtml(e.title || 'Event')}</span>${!compact && e.category && e.category !== 'general' ? `<span class="cal-item__note">${escapeHtml(this.categoryName(e.category))}</span>` : ''}</button></li>`).join('')}</ul>`;
        }
        if (info.cps.length) {
            h += `<ul class="cal-list" aria-label="Checkpoints due">${info.cps.map(c => {
                const a = info.actIds.get(c.activityId);
                return `<li><button type="button" class="cal-item" data-cal="activity" data-id="${c.activityId}"><span class="cal-item__what">CP${c.number}${c.title ? ' · ' + escapeHtml(c.title) : ''}</span><span class="cal-item__note">${escapeHtml(a ? a.name : '')}</span></button></li>`;
            }).join('')}</ul>`;
        }
        // Events over the weekend show on Friday (never lost)
        if (this.dow(info.date) === 5) {
            const wk = [addDaysToDateString(info.date, 1), addDaysToDateString(info.date, 2)];
            const we = this._data.events.filter(e => wk.includes(e.date));
            if (we.length) h += `<p class="cal-panel__sub">Over the weekend</p><ul class="cal-list" aria-label="Over the weekend">${we.map(e => `<li><button type="button" class="cal-item" data-cal="event" data-id="${e.id}"><span class="cal-item__what">${escapeHtml(e.title || 'Event')}</span><span class="cal-item__note">${escapeHtml(this.shortDate(e.date))}</span></button></li>`).join('')}</ul>`;
        }
        const rows = this.periodRows(info);
        if (rows.length) {
            h += `<div class="cal-periods" role="list" aria-label="Periods">${rows.map(r => {
                const inner = `<span class="cal-period__p">${escapeHtml(r.label)}</span>${r.kind === 'class' ? `<span class="cal-period__mark" style="--bar: ${r.shade}" aria-hidden="true"></span>` : '<span class="cal-period__mark cal-period__mark--none" aria-hidden="true"></span>'}<span class="cal-period__text"><span class="cal-period__course">${escapeHtml(r.course)}</span>${r.work ? `<span class="cal-period__work">${escapeHtml(r.work)}</span>` : ''}</span>`;
                if (r.kind === 'class' && r.activity) return `<button type="button" role="listitem" class="cal-period" data-cal="activity" data-id="${r.activity.id}" aria-label="${escapeHtml(`${r.label} ${r.course}: ${r.work}. Open the assignment`)}">${inner}</button>`;
                return `<div role="listitem" class="cal-period cal-period--plain">${inner}</div>`;
            }).join('')}</div>`;
        }
        return h;
    },

    categoryName: function(c) {
        return ({ 'field-trip': 'Field trip', assembly: 'Assembly', testing: 'Testing', 'no-school': 'No school', holiday: 'Holiday', other: 'Other', general: 'General' })[c] || c;
    },

    panelHtml: function(info) {
        const schedName = info.noSchool.length ? 'No school' : (this.SCHEDULE_NAMES[info.scheduleKey] || info.scheduleKey);
        const rowName = info.scheduleRow && info.scheduleRow.name && !info.noSchool.length ? ` · ${info.scheduleRow.name}` : '';
        return `<h3 class="cal-panel__day">${escapeHtml(this.longDate(info.date))}</h3>
            <h4 class="card__title cal-panel__schedule">${escapeHtml(schedName + rowName)}</h4>
            ${this.dayBodyHtml(info, false)}
            <div class="cal-panel__actions">
                <button type="button" class="btn btn--secondary" data-cal="change-day" data-date="${info.date}" id="calendar-change-day">Change this day</button>
                <button type="button" class="btn btn--secondary" data-cal="add-event" data-date="${info.date}" id="calendar-panel-add-event">Add event</button>
            </div>`;
    }
};
