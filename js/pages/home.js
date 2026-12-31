// ============================================
// Beta B10 (item i586): Home follows the bell schedule (boards C1 and C2).
// During a class period (a period of today's bell schedule that has a class), home is C1 for that
// period; at any other time it is C2 (all classes). A period chip or "All classes" is a manual
// choice that holds until "Back to now" (or the day ends). The data comes from today's tables and
// helpers; the one new stored value is "Where we left off" (settings key end-class-left-off, below).
// No inline handlers: every control here is wired with addEventListener.
// ============================================
const homeView = {
    // "Where we left off" (i450; B10 shows it, B14's End class writes it). One db.settings row PER class
    // period (fix 13: settings rows merge by key in Drive sync, newest wins, so one shared row could lose a
    // period saved on the other device), so it rides the same sync, backup, export and copy-in as the other
    // settings (End class's own steps setting lives there too):
    //   { key: 'end-class-left-off-<period>', value: { note: '<text>', date: 'YYYY-MM-DD' }, updatedAt: '<ISO>' }
    // It is teacher-only: only this file names the key, and no Hub or widget payload reads settings.
    LEFT_OFF_PREFIX: 'end-class-left-off-',
    leftOffKey: function(period) { return this.LEFT_OFF_PREFIX + String(period); },

    // Now card buttons (rows #37, #288): her quick-action choice and order. The default with nothing saved
    // (META, Decisions v2 answer 8). Check Submissions lives on C2 as "Check all forms" (row #39).
    DEFAULT_ACTIONS: ['take-attendance', 'mark-checkpoints', 'end-class', 'check-inventory'],
    ACTION_LABELS: { 'take-attendance': 'Take attendance', 'mark-checkpoints': 'Checkpoints', 'end-class': 'End class', 'check-inventory': 'Inventory', 'add-task': 'Add task' },
    ACTIONS: {
        'take-attendance': () => router.navigate('attendance'),
        'mark-checkpoints': () => state.updateCurrentPage('checkpoint'),
        'end-class': () => modals.showEndClass(),
        'check-inventory': () => router.navigate('inventory'),
        'add-task': () => pages.tasks.openQuickAdd()   // Beta B22 (row #38): Tasks, with the quick-add field ready
    },

    // Beta B30 (item i600): the Start prompt at the bell (i453) and the day's close-out (i454). Both are drawn by
    // render(), which the dashboard's one-minute tick already calls (no timer of their own). The prompt never
    // switches a screen by itself (META's call): it is a line and a Start button, or a toast on another page.
    START_PROMPT_MINUTES: 15,
    CLOSEOUT_TIME: '14:55',
    CLOSEOUT_DONE_KEY: 'closeout-done-date',   // device-only (appStorage), 'YYYY-MM-DD'
    _startDismissed: {},   // 'date|period' -> true: × on the Start line (this page only)
    _bellToasted: {},      // 'date|period' -> true: the bell's prompt was shown (line or toast) once

    _manual: null,      // null, { kind: 'period', period, date } or { kind: 'all', date }
    _live: null,        // the period the bell says is now ('3', 'wildcat') or null
    _renderToken: 0,

    // ---- which screen ----
    today: function() { return getTodayString(); },

    manualChoice: function() {
        if (this._manual && this._manual.date !== this.today()) this._manual = null;   // the day ended
        return this._manual;
    },

    setLive: function(period) {
        this._live = period ? String(period) : null;
    },

    choosePeriod: function(period) {
        this._manual = { kind: 'period', period: String(period), date: this.today() };
        // The pages' period filter follows (row #7: the header picker gave way to this row)
        const sel = document.getElementById('period-select');
        if (sel) {
            if (![...sel.options].some(o => o.value === String(period))) { const o = document.createElement('option'); o.value = String(period); o.textContent = `Period ${period}`; sel.appendChild(o); }
            sel.value = String(period);
            router.handlePeriodChange();
        }
        return this.render();
    },

    chooseAll: function() {
        this._manual = { kind: 'all', date: this.today() };
        return this.render();
    },

    backToNow: async function() {
        this._manual = null;
        const onHome = !document.getElementById('page-dashboard').classList.contains('hidden');
        if (!onHome) { router.navigate('dashboard'); return; }
        await pages.dashboard.updateCurrentPeriod();
    },

    // Which screen and period to show: { screen: 'c1' | 'c2', period }
    pick: async function() {
        const m = this.manualChoice();
        if (m && m.kind === 'all') return { screen: 'c2', period: this._live, manual: true };
        if (m && m.kind === 'period') return { screen: 'c1', period: m.period, manual: true };
        const p = this._live;
        if (p && p !== 'wildcat' && await this.classFor(p)) return { screen: 'c1', period: p, manual: false };
        if (!p) {
            const next = await this.passingNext();
            if (next) return { screen: 'c1', period: next, manual: false, passing: true };
        }
        return { screen: 'c2', period: p, manual: false };
    },

    // ---- data helpers (reads only) ----
    classFor: async function(period) {
        if (period == null || period === 'wildcat') return null;
        const map = await db.settings.get('period-year-map');
        const id = map && map.value ? map.value[String(period)] : null;
        if (id != null && id !== '') {
            const cls = await db.classes.get(Number(id));
            if (cls && !cls.deletedAt) return cls;
        }
        const classes = (await db.classes.toArray()).filter(c => !c.deletedAt && c.status !== 'archived');
        return classes.find(c => (c.periods || []).map(String).includes(String(period))) || null;
    },

    bellTimes: async function() {
        const sel = document.getElementById('schedule-selector');
        const name = sel ? sel.value : 'normal';
        const bell = await db.settings.get('bell-schedules');
        const times = (bell && bell.value && bell.value[name]) || {};
        return Object.entries(times).filter(([p, t]) => p !== 'activePeriods' && t && t.start && t.end)
            .sort((a, b) => String(a[1].start).localeCompare(String(b[1].start)));
    },

    // Today's periods for the period row and today's classes: the bell schedule's, or with no bell schedule
    // set up yet, the periods that have a class (no times)
    dayPeriods: async function() {
        const times = await this.bellTimes();
        if (times.length) return times;
        const map = await db.settings.get('period-year-map');
        const ps = new Set(Object.entries((map && map.value) || {}).filter(([, id]) => id != null && id !== '').map(([p]) => String(p)));
        (await db.classes.toArray()).filter(c => !c.deletedAt && c.status !== 'archived').forEach(c => (c.periods || []).forEach(p => ps.add(String(p))));
        return [...ps].sort((a, b) => Number(a) - Number(b)).map(p => [p, { start: '', end: '' }]);
    },

    activeAssignment: async function(cls, onDate) {
        if (!cls) return null;
        const today = onDate || this.today();   // B32: the printouts ask for another school day
        return excludeDeleted(await db.activities.toArray())
            .filter(a => String(a.classId) === String(cls.id) && a.startDate && a.endDate && a.startDate <= today && today <= a.endDate && a.status !== 'archived')
            .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)))[0] || null;
    },

    // Beta B14 (i604): End class writes B10's row for its own period (put, updatedAt), and reads what was
    // written today. Kept here so home.js stays the one file that names the key (B10 test 10).
    leftOffRow: async function(period) {
        const row = await db.settings.get(this.leftOffKey(period));
        return row && row.value ? row.value : null;
    },
    writeLeftOff: async function(period, note, date) {
        await db.settings.put({ key: this.leftOffKey(period), value: { note, date }, updatedAt: new Date().toISOString() });
    },

    leftOff: async function(period) {
        const row = await db.settings.get(this.leftOffKey(period));
        const v = row && row.value ? row.value : null;
        return v && v.note ? v : null;
    },

    // Bell times in order, and where "now" sits: the live period, or a passing gap between two periods
    // (fix 16, META: between two class periods home shows C1 for the NEXT period, "Next · Period n")
    passingNext: async function() {
        const times = await this.bellTimes();
        if (!times.length) return null;
        const now = new Date();
        const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const i = times.findIndex(([, t]) => t.start > hm);
        if (i <= 0) return null;                                   // before the first period, or after the last
        const prev = times[i - 1][1];
        if (!(prev.end <= hm)) return null;                         // still inside the previous period
        const p = String(times[i][0]);
        if (p === 'wildcat' || !(await this.classFor(p))) return null;   // only a class period comes "next"
        return p;
    },

    // The period's students: enrolled this school year, enrollment not ended, not deleted
    periodStudents: async function(period) {
        const today = this.today();
        const year = await getActiveSchoolYear();
        const live = new Map(excludeDeleted(await db.students.toArray()).filter(s => (s.status || 'active') === 'active').map(s => [String(s.id), s]));
        const ids = new Set((await db.enrollments.toArray())
            .filter(e => String(e.period) === String(period) && (!e.schoolYear || e.schoolYear === year) && !enrollmentEnded(e, today))
            .map(e => String(e.studentId)).filter(id => live.has(id)));
        return [...ids].map(id => live.get(id)).sort(sortByStudentName);
    },

    periodTeams: async function(cls, period) {
        if (!cls) return [];
        return excludeDeleted(await db.teams.toArray())
            .filter(t => String(t.classId) === String(cls.id) && (t.period == null || t.period === '' || String(t.period) === String(period)))
            .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    },

    // One team's checkpoint facts, from the same rules as the checkpoint page's context card (R3)
    teamFacts: async function(activity, teams) {
        const checkpoints = (await db.checkpoints.where('activityId').equals(activity.id).toArray()).filter(c => !c.deletedAt);
        const cpIds = new Set(checkpoints.map(c => c.id));
        const completions = (await db.checkpointCompletions.toArray()).filter(c => cpIds.has(c.checkpointId) && !c.deletedAt);
        const members = await db.teamMembers.toArray();
        const memberIds = new Map(teams.map(t => [t.id, members.filter(m => m.teamId === t.id && !m.deletedAt).map(m => Number(m.studentId))]));
        const idKeys = [...new Set([].concat(...[...memberIds.values()]).flatMap(id => [id, String(id)]))];
        const data = {
            checkpoints, completions,
            skillObservations: excludeDeleted(await db.skillObservations.where('activityId').equals(activity.id).toArray()),
            attendance: idKeys.length ? (await db.attendance.where('studentId').anyOf(idKeys).toArray()).filter(a => !a.deletedAt) : [],
            notes: [], niDays: await getActiveNonInstructionalDays(), certifications: [], inventory: [], tools: []
        };
        const ctx = { _preloadedData: data, _addDays: pages.checkpoint._addDays };
        const facts = new Map();
        teams.forEach(t => facts.set(t.id, { ids: memberIds.get(t.id), st: pages.checkpoint._statusFor.call(ctx, t.id, memberIds.get(t.id)) }));
        return { checkpoints, completions, facts, niDays: data.niDays };
    },

    // ---- render ----
    render: async function() {
        const token = ++this._renderToken;
        const c1 = document.getElementById('home-c1');
        const c2 = document.getElementById('home-c2');
        if (!c1 || !c2) return;
        const pick = await this.pick();
        if (token !== this._renderToken) return;
        const page = document.getElementById('page-dashboard');
        page.dataset.home = pick.screen;
        page.dataset.homePeriod = pick.period || '';
        page.dataset.homePassing = pick.passing ? 'true' : 'false';
        this._pick = pick;
        c1.hidden = pick.screen !== 'c1';
        c2.hidden = pick.screen !== 'c2';
        this.renderHead(pick);
        await this.maybeBellToast();
        await this.renderPeriodRow(pick);
        if (pick.screen === 'c1') await this.renderC1(pick.period, token);
        else await this.renderC2(pick, token);
        this.renderToday();
        if (typeof menuSheet !== 'undefined') menuSheet.renderNow();
    },

    renderHead: function(pick) {
        const eyebrow = document.getElementById('home-eyebrow');
        const all = document.getElementById('home-all-classes');
        const label = p => (p === 'wildcat' ? (state.flexPeriodName || 'Wildcat') : `Period ${p}`);
        if (eyebrow) {
            if (pick.screen === 'c1') eyebrow.textContent = '';
            else if (pick.manual) eyebrow.textContent = 'All classes';   // she chose All classes (a class may be running)
            else eyebrow.textContent = pick.period ? `Planning · ${label(pick.period)}` : 'Planning';
            eyebrow.hidden = pick.screen === 'c1';
        }
        if (all) all.hidden = pick.screen !== 'c1';
        const print = document.getElementById('home-print');   // B32: C2's Print sheet (js/features/printouts.js)
        if (print) print.hidden = pick.screen !== 'c2';
        const nextUp = document.getElementById('home-next-up');
        if (nextUp && pick.screen === 'c1') nextUp.hidden = true;   // C2 only (renderC2 shows it when a class is next)
        if (pick.screen === 'c1') {
            const line = document.getElementById('home-c2-line');
            const sel = document.getElementById('schedule-selector');
            if (line) line.textContent = `${sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent.trim() : 'Normal'} schedule`;
        }
        const back = document.getElementById('header-back-to-now');
        if (back) back.dataset.manual = this._manual ? 'true' : 'false';
    },

    renderPeriodRow: async function(pick) {
        const row = document.getElementById('home-period-row');
        if (!row) return;
        const times = await this.dayPeriods();
        const flex = state.flexPeriodName || 'Wildcat';
        const chips = [];
        for (const [p] of times) {
            const cls = await this.classFor(p);
            const isNow = String(p) === String(this._live);
            const shown = pick.screen === 'c1' && String(p) === String(pick.period);
            chips.push({ p: String(p), cls, isNow, shown, text: (p === 'wildcat' ? flex : `P${p}`) + (isNow ? ' · now' : '') });
        }
        row.textContent = '';
        chips.forEach(c => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'period-chip' + (c.shown ? ' period-chip--shown' : '') + (c.isNow ? ' period-chip--now' : '');
            b.dataset.period = c.p;
            b.textContent = c.text;
            b.setAttribute('aria-pressed', c.shown ? 'true' : 'false');
            if (c.cls) b.style.setProperty('--chip-shade', courseShade(c.cls));
            else b.classList.add('period-chip--empty');
            if (c.p === 'wildcat' || !c.cls) b.addEventListener('click', () => this.chooseAll());
            else b.addEventListener('click', () => this.choosePeriod(c.p));
            row.appendChild(b);
        });
        const hint = document.getElementById('home-period-hint');
        if (hint) hint.hidden = pick.screen !== 'c1' || !chips.length;
    },

    // Rows #49: "Today" strip, one line of today's calendar events; nothing when there are none
    renderToday: async function() {
        const strip = document.getElementById('home-today-strip');
        if (!strip) return;
        const today = this.today();
        const events = excludeDeleted(await db.events.toArray()).filter(e => e.date === today);
        // Fix 8: on C1 the Now card sits right under the head, so the strip goes below C1's cards; on C2 it
        // stays above today's classes
        const c1 = document.getElementById('home-c1'), c2 = document.getElementById('home-c2');
        if (c1 && c2) {
            if (!c1.hidden) { if (strip.parentNode !== c1) c1.appendChild(strip); }
            else if (strip.nextElementSibling !== c2) c2.parentNode.insertBefore(strip, c2);
        }
        strip.textContent = '';
        strip.hidden = !events.length;
        if (!events.length) return;
        // Beta B22 (row #49): the strip's "Today" opens the calendar on today, in Day view
        const label = document.createElement('button');
        label.type = 'button';
        label.className = 'today-strip__label today-strip__open';
        label.textContent = 'Today';
        label.setAttribute('aria-label', 'Today: open the calendar on today');
        label.addEventListener('click', () => pages.calendar.openDay(today, 'day'));
        strip.appendChild(label);
        events.forEach(ev => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'today-strip__event';
            b.dataset.eventId = ev.id;
            b.textContent = ev.title || 'Event';
            b.addEventListener('click', () => modals.showEditEvent(ev.id));
            strip.appendChild(b);
        });
    },

    // ---- C1 ----
    renderC1: async function(period, token) {
        const cls = await this.classFor(period);
        const act = await this.activeAssignment(cls);
        if (token !== this._renderToken) return;
        await this.renderNowCard(period, cls, act);
        await this.renderLeftOff(period);
        const teams = await this.periodTeams(cls, period);
        const facts = act ? await this.teamFacts(act, teams) : null;
        const behind = await behindList.load(this.today()).catch(() => null);
        const entry = behind ? behind.periods.find(p => p.period === String(period)) : null;
        if (token !== this._renderToken) return;
        this.renderDue(cls, act, teams, facts);
        await this.renderSkills(cls, act, period, facts);
        this.renderTeamsToCheck(cls, act, teams, facts, entry);
        await this.renderCheckIns(period);
        await this.renderC1Tiles(period, entry);
    },

    quickActions: async function() {
        const setting = await db.settings.get('dashboard-quick-actions');
        let ids;
        if (setting && Array.isArray(setting.value)) {
            const saved = setting.value.filter(a => QUICK_ACTION_REGISTRY.find(r => r.id === a.id));
            QUICK_ACTION_REGISTRY.forEach(r => { if (!saved.find(a => a.id === r.id)) saved.push({ id: r.id, enabled: true }); });
            ids = saved.filter(a => a.enabled).map(a => a.id);
        } else {
            ids = this.DEFAULT_ACTIONS.slice();
        }
        return ids.filter(id => this.ACTIONS[id]);
    },

    renderNowCard: async function(period, cls, act) {
        const card = document.getElementById('dashboard-now-card');
        if (!card) return;
        const pos = act ? getSchoolDayPosition(this.today(), act.startDate, act.endDate, await getActiveNonInstructionalDays()) : null;
        const isLive = String(period) === String(this._live);
        const passing = !!(this._pick && this._pick.passing && String(this._pick.period) === String(period));
        // Fix 8: the period row sits inside the Now card, as the board draws it (kept across redraws)
        const periodRow = document.getElementById('home-period');
        if (periodRow && periodRow.parentNode) periodRow.parentNode.removeChild(periodRow);
        card.textContent = '';
        const eyebrow = document.createElement('p');
        eyebrow.className = 'now-card__label';
        eyebrow.textContent = `${isLive ? 'Now' : passing ? 'Next' : 'Looking at'} · Period ${period}`;
        const hero = document.createElement('h2');
        hero.className = 'now-card__hero';
        hero.textContent = cls ? cls.name : `Period ${period}`;
        card.append(eyebrow, hero);
        const prompt = await this.startPrompt(period);
        if (prompt) card.appendChild(this.startLine(period, prompt));
        if (act) {
            const line = document.createElement('p');
            line.className = 'now-card__line';
            line.textContent = [act.contractCode, act.name, pos ? `Day ${pos.currentDay} of ${pos.totalDays}` : ''].filter(Boolean).join(' · ');
            card.appendChild(line);
        }
        const left = document.createElement('p');
        left.className = 'now-card__left-off';
        left.id = 'home-left-off';
        left.hidden = true;
        card.appendChild(left);
        const actions = document.createElement('div');
        actions.className = 'now-card__actions';
        (await this.quickActions()).forEach((id, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `btn ${i === 0 ? 'btn--primary' : 'btn--secondary'} now-card__action`;
            b.dataset.action = id;
            b.textContent = this.ACTION_LABELS[id] || id;
            b.addEventListener('click', () => this.ACTIONS[id]());
            actions.appendChild(b);
        });
        card.appendChild(actions);
        if (periodRow) card.appendChild(periodRow);
    },

    renderLeftOff: async function(period) {
        const el = document.getElementById('home-left-off');
        if (!el) return;
        const v = await this.leftOff(period);
        el.hidden = !v;
        if (!v) { el.textContent = ''; return; }
        const [y, m, d] = String(v.date || '').split('-').map(Number);
        const when = y ? new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '';
        el.textContent = `Last time${when ? ` (${when})` : ''}: ${v.note}`;
    },

    section: function(id) {
        const el = document.getElementById(id);
        if (!el) return null;
        const body = el.querySelector('.home-card__body');
        if (body) body.textContent = '';
        return body;
    },

    empty: function(body, text) {
        const p = document.createElement('p');
        p.className = 'home-card__empty';
        p.textContent = text;
        body.appendChild(p);
    },

    // Checkpoints due today, for the active assignment: one row each, a square per team (filled = checked off)
    renderDue: function(cls, act, teams, facts) {
        const body = this.section('home-due');
        if (!body) return;
        const today = this.today();
        const due = facts ? facts.checkpoints.filter(c => String(c.suggestedDate || '').slice(0, 10) === today).sort((a, b) => a.number - b.number) : [];
        if (!due.length) { this.empty(body, act ? 'No checkpoint is due today.' : 'No active assignment.'); return; }
        due.forEach(cp => {
            const done = teams.filter(t => { const f = facts.facts.get(t.id); return f.ids.length && f.ids.every(sid => facts.completions.some(c => c.checkpointId === cp.id && Number(c.studentId) === sid && c.completed)); });
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'home-row home-due__row';
            row.dataset.checkpointId = cp.id;
            const title = document.createElement('span');
            title.className = 'home-row__title';
            title.textContent = `CP${cp.number} · ${cp.title || ''}`;
            const count = document.createElement('span');
            count.className = 'home-row__meta';
            count.textContent = `${done.length} of ${teams.length} team${teams.length === 1 ? '' : 's'}`;
            const squares = document.createElement('span');
            squares.className = 'team-squares';
            teams.forEach((t, i) => {
                const sq = document.createElement('span');
                sq.className = 'team-square' + (done.includes(t) ? ' team-square--done' : '');
                sq.textContent = `T${i + 1}`;
                sq.title = t.name;
                squares.appendChild(sq);
            });
            row.append(title, count, squares);
            row.addEventListener('click', () => pages.checkpoint.openAt(cls.id, act.id, null, cp.id));
            body.appendChild(row);
        });
        const key = document.createElement('p');
        key.className = 'home-card__note';
        key.textContent = 'Filled = team checked off';
        body.appendChild(key);
    },

    // Skills to assess today: the skills today's checkpoints rate, and how many of the period's students have no rating yet
    renderSkills: async function(cls, act, period, facts) {
        const body = this.section('home-skills');
        const start = document.getElementById('home-start-rating');
        if (!body) return;
        const today = this.today();
        const due = facts ? facts.checkpoints.filter(c => String(c.suggestedDate || '').slice(0, 10) === today) : [];
        const skillIds = [...new Set([].concat(...due.map(c => c.skillsAssessable || [])))];
        if (start) start.hidden = !skillIds.length;
        if (!skillIds.length) { this.empty(body, 'No skill is rated at today\'s checkpoints.'); return; }
        const skills = (await getVisibleSkills()).filter(s => skillIds.includes(s.id));
        const students = await this.periodStudents(period);
        const obs = excludeDeleted(await db.skillObservations.where('activityId').equals(act.id).toArray());
        skills.forEach(s => {
            const notRated = students.filter(st => !obs.some(o => Number(o.studentId) === st.id && Number(o.skillId) === s.id)).length;
            const row = document.createElement('div');
            row.className = 'home-row';
            row.dataset.skillId = s.id;
            const name = document.createElement('span');
            name.className = 'home-row__title';
            name.textContent = s.name;
            const meta = document.createElement('span');
            meta.className = 'home-row__meta';
            meta.textContent = `${notRated} not rated yet`;
            row.append(name, meta);
            body.appendChild(row);
        });
        if (start) start.onclick = null;
        if (start && !start.dataset.wired) {
            start.dataset.wired = 'true';
            start.addEventListener('click', () => { const t = this._startAt; if (t) pages.checkpoint.openAt(t.classId, t.activityId, null, t.checkpointId); });
        }
        this._startAt = { classId: cls.id, activityId: act.id, checkpointId: due[0] ? due[0].id : null };
    },

    // Teams to check on: one reason each (behind the plan, back from an absence, no checkpoint for a while, needs observation)
    renderTeamsToCheck: function(cls, act, teams, facts, entry) {
        const body = this.section('home-teams');
        if (!body) return;
        const today = this.today();
        const rows = [];
        teams.forEach((t, i) => {
            const late = entry ? entry.teams.find(x => String(x.teamId) === String(t.id)) : null;
            const f = facts ? facts.facts.get(t.id) : null;
            const st = f ? f.st : null;
            let reason = null;
            if (late) reason = late.daysLate === 1 ? 'One day behind the plan' : `${late.daysLate} school days behind the plan`;
            else if (st && st.back.length) reason = st.back.length === 1 ? 'A member back from an absence' : `${st.back.length} members back from an absence`;
            else if (facts && st && !st.allDone && st.m) {
                const last = facts.completions.filter(c => f.ids.includes(Number(c.studentId)) && c.completed).map(c => c.completedAt || '').filter(Boolean).sort().pop();
                if (last) {
                    let n = 0;
                    for (let d = formatDateString(new Date(last)); d < today && n < 60;) { d = pages.checkpoint._addDays(d, 1); if (d <= today && isSchoolDate(d, facts.niDays)) n++; }
                    if (n >= 3) reason = `No checkpoint in ${n} class days`;
                }
                if (!reason && st.needObs.length) reason = 'Needs observation';
            }
            if (reason) rows.push({ t, i, reason });
        });
        if (!rows.length) { this.empty(body, act ? 'Every team is on track.' : 'No active assignment.'); return; }
        rows.forEach(({ t, i, reason }) => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'home-row';
            row.dataset.teamId = t.id;
            const chip = document.createElement('span');
            chip.className = 'team-square';
            chip.textContent = `T${i + 1}`;
            const name = document.createElement('span');
            name.className = 'home-row__title';
            name.textContent = t.name;
            const why = document.createElement('span');
            why.className = 'home-row__meta';
            why.textContent = reason;
            row.append(chip, name, why);
            row.addEventListener('click', () => pages.checkpoint.openAt(cls.id, act.id, t.id, null));
            body.appendChild(row);
        });
    },

    // Students to check in with (C1): Beta B11 (i587), one line per student of this period with at least one
    // open alert (studentAlerts, her kinds), "n things", in today's alert order; checked-in and snoozed
    // students are left out until something new comes up
    checkInSource: async function(period) {
        const all = await studentAlerts.load(this.today());
        const p = all.periods.find(x => String(x.period) === String(period));
        // I643: under each line, the student's notes ticked "At next check-in" (studentAlerts.nextCheckInNotes)
        return (p ? p.rows : []).map(e => ({ student: e.student, things: e.things, notes: e.nextNotes || [] }));
    },

    // I643: the notes ticked "At next check-in" for one line of C1's check-in card, oldest first, each with
    // its date and its full words (never drawn in Privacy mode: the card shows a count only)
    checkInNotes: function(r) {
        const list = document.createElement('ul');
        list.className = 'home-row__notes';
        list.dataset.studentId = r.student.id;
        list.setAttribute('aria-label', `At next check-in with ${displayName(r.student)}`);
        r.notes.forEach(n => {
            const li = document.createElement('li');
            li.className = 'home-row__note';
            li.dataset.noteId = n.id;
            const when = document.createElement('span');
            when.className = 'home-row__note-when';
            when.textContent = `At next check-in · ${studentAlerts.fmtDate(n.createdAt)}`;
            const text = document.createElement('span');
            text.className = 'home-row__note-text';
            text.textContent = String(n.content || '');
            li.append(when, text);
            list.appendChild(li);
        });
        return list;
    },

    // One student line (C1's card and the Follow-ups sheet): initial, name, "n things"; opens the Alerts tab
    studentRow: function(r) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'home-row';
        row.dataset.studentId = r.student.id;
        const ini = document.createElement('span');
        ini.className = 'home-initial';
        ini.textContent = (displayName(r.student) || '?').trim().charAt(0).toUpperCase();
        const name = document.createElement('span');
        name.className = 'home-row__title';
        name.textContent = displayName(r.student);
        const meta = document.createElement('span');
        meta.className = 'home-row__meta';
        meta.textContent = `${r.things} thing${r.things === 1 ? '' : 's'}`;
        row.append(ini, name, meta);
        row.addEventListener('click', () => { this.hideFollowUps(); pages.studentDetail.openAlerts(r.student.id); });
        return row;
    },

    // M-3 (Release 14): at most 10 lines, then "n more"
    rowsWithMore: function(body, rows) {
        const top = studentAlerts.TOP;
        rows.forEach((r, i) => {
            const el = this.studentRow(r);
            if (i >= top) el.hidden = true;
            body.appendChild(el);
            if (r.notes && r.notes.length) { const ul = this.checkInNotes(r); ul.hidden = el.hidden; body.appendChild(ul); }   // I643
        });
        if (rows.length > top) {
            const more = document.createElement('button');
            more.type = 'button';
            more.className = 'btn btn--secondary home-more';
            more.textContent = `${rows.length - top} more`;
            more.addEventListener('click', () => { body.querySelectorAll('.home-row[hidden], .home-row__notes[hidden]').forEach(el => { el.hidden = false; }); more.remove(); });
            body.appendChild(more);
        }
    },

    renderCheckIns: async function(period) {
        let rows = [];
        try { rows = await this.checkInSource(period); } catch (e) { console.error('Check-in list:', e); }
        const body = this.section('home-checkins');   // cleared after the read, so overlapping renders don't both append
        if (!body) return;
        const priv = privacyMode.isOn();
        if (!rows.length) { this.empty(body, 'Nobody needs a check-in.'); return; }
        if (priv) { this.empty(body, `${privacyMode.plural(rows.length, 'student', 'students')} to check in with`); return; }
        this.rowsWithMore(body, rows);
    },

    tile: function(id, number, note) {
        const el = document.getElementById(id);
        if (!el) return;
        el.querySelector('.stat-tile__number').textContent = number;
        el.querySelector('.stat-tile__note').textContent = note;
    },

    renderC1Tiles: async function(period, entry) {
        const today = this.today();
        const students = await this.periodStudents(period);
        const ids = new Set(students.map(s => String(s.id)));
        const marks = (await db.attendance.where('[date+period]').equals([today, String(period)]).toArray())
            .filter(r => !r.deletedAt && r.status !== 'unmarked' && ids.has(String(r.studentId)));
        if (!marks.length) this.tile('home-tile-attendance', 'Not yet', `${students.length} on the roster`);
        else {
            const absent = new Set(marks.filter(r => r.status === 'absent').map(r => String(r.studentId))).size;
            this.tile('home-tile-attendance', `${students.length - absent}`, `present, ${absent} absent`);
        }
        const out = excludeDeleted(await db.checkouts.toArray()).filter(c => !c.returnedAt);
        this.tile('home-tile-tools', String(out.length), 'back by End class');
        const late = entry ? entry.counts.teams : 0;
        const missing = entry ? entry.counts.students : 0;
        this.tile('home-tile-behind', String(late + missing), [late ? `${late} team${late === 1 ? '' : 's'} late` : '', missing ? `${missing} missing work` : ''].filter(Boolean).join(', ') || 'nobody');
    },

    // ---- B30 (i453): the Start prompt at the bell ----
    hmNow: function() {
        const now = new Date();
        return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    },
    addMinutes: function(hm, n) {
        const [h, m] = String(hm).split(':').map(Number);
        const t = h * 60 + m + n;
        return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    },
    clock12: function(hm) {
        const [h, m] = String(hm).split(':').map(Number);
        return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}`;
    },
    // Attendance counts as taken for a period once any mark is saved for it today (as the C1 attendance tile)
    attendanceTaken: async function(period) {
        const marks = await db.attendance.where('[date+period]').equals([this.today(), String(period)]).toArray();
        return marks.some(r => !r.deletedAt && r.status && r.status !== 'unmarked');
    },
    // { start } when the period the bell says is now began less than START_PROMPT_MINUTES ago and still has no
    // attendance; null otherwise (not a class period, Wildcat, planning, a no-school day, dismissed with ×)
    startPrompt: async function(period) {
        if (period == null || String(period) === 'wildcat' || String(period) !== String(this._live)) return null;
        const today = this.today();
        if (this._startDismissed[`${today}|${period}`]) return null;
        if (!isSchoolDate(today, await getActiveNonInstructionalDays())) return null;
        if (!(await this.classFor(period))) return null;
        const row = (await this.bellTimes()).find(([p]) => String(p) === String(period));
        if (!row || !row[1].start) return null;
        const hm = this.hmNow();
        if (hm < row[1].start || hm >= this.addMinutes(row[1].start, this.START_PROMPT_MINUTES)) return null;
        if (await this.attendanceTaken(period)) return null;
        this._bellToasted[`${today}|${period}`] = true;
        return { start: row[1].start };
    },
    startLine: function(period, prompt) {
        const line = document.createElement('div');
        line.className = 'now-card__start';
        line.id = 'home-start-prompt';
        line.dataset.period = String(period);
        const text = document.createElement('span');
        text.className = 'now-card__start-text';
        text.textContent = `Period ${period} started ${this.clock12(prompt.start)} · Start with attendance`;
        const start = document.createElement('button');
        start.type = 'button';
        start.className = 'btn btn--secondary now-card__start-btn';
        start.textContent = 'Start';
        start.setAttribute('aria-label', `Start: take attendance for Period ${period}`);
        start.addEventListener('click', () => this.openAttendance(period));
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'now-card__start-close';
        close.textContent = '\u00d7';
        close.setAttribute('aria-label', 'Dismiss the start prompt');
        close.addEventListener('click', () => { this._startDismissed[`${this.today()}|${period}`] = true; line.remove(); });
        line.append(text, start, close);
        return line;
    },
    openAttendance: function(period) {
        pages.attendance._openPeriod = String(period);
        router.navigate('attendance');
    },
    // At the bell, on another page: one toast for 10 seconds; its button opens home for that period. Nothing
    // else happens, and no page opens by itself.
    maybeBellToast: async function() {
        const p = this._live;
        if (!p || p === 'wildcat') return;
        const home = document.getElementById('page-dashboard');
        if (!home || !home.classList.contains('hidden')) return;          // home shows the Start line itself
        const att = document.getElementById('page-attendance');
        if (att && !att.classList.contains('hidden')) return;              // already on Take attendance
        const key = `${this.today()}|${p}`;
        if (this._bellToasted[key]) return;
        if (!(await this.startPrompt(p))) return;                          // marks it shown
        ui.showActionToast(`Period ${p} started`, 'Go to it', () => this.backToNow(), 'info', 10000);
    },

    // ---- B30 (i454): "Before you go", the day's close-out on C2 ----
    // From CLOSEOUT_TIME, or on an early-dismissal day from the end of its last class period when that is
    // earlier, until midnight
    closeoutFrom: async function() {
        const sel = document.getElementById('schedule-selector');
        if (!sel || sel.value !== 'early-dismissal') return this.CLOSEOUT_TIME;
        let last = null;
        for (const [p, t] of await this.bellTimes()) {
            if (p === 'wildcat' || !t.end) continue;
            if (await this.classFor(p) && (!last || t.end > last)) last = t.end;
        }
        return last && last < this.CLOSEOUT_TIME ? last : this.CLOSEOUT_TIME;
    },
    // What is still open today, one entry per kind with something open (counts first); each opens its screen
    closeoutItems: async function() {
        const today = this.today();
        const hm = this.hmNow();
        const items = [];
        const missing = [];
        for (const [p, t] of await this.dayPeriods()) {
            if (p === 'wildcat' || (t.start && t.start > hm) || !(await this.classFor(p))) continue;
            if (!(await this.attendanceTaken(p))) missing.push(String(p));
        }
        if (missing.length) items.push({ kind: 'attendance', count: missing.length, text: missing.length === 1 ? 'period without attendance' : 'periods without attendance',
            meta: missing.map(p => `P${p}`).join(', '), open: () => this.openAttendance(missing[0]) });
        const held = typeof heldSend !== 'undefined' ? heldSend.waiting().length : 0;
        if (held) items.push({ kind: 'held', count: held, text: held === 1 ? 'email waiting to send' : 'emails waiting to send', meta: 'Send or Discard', open: () => heldSend.offerWaiting() });
        const out = excludeDeleted(await db.checkouts.toArray()).filter(c => !c.returnedAt && (!c.dueDate || String(c.dueDate).slice(0, 10) <= today));
        if (out.length) items.push({ kind: 'tools', count: out.length, text: out.length === 1 ? 'tool not back' : 'tools not back', meta: 'Inventory', open: () => router.navigate('inventory') });
        const tasks = excludeDeleted(await db.tasks.toArray()).filter(t => !t.completed && t.dueDate && String(t.dueDate).slice(0, 10) === today);
        if (tasks.length) items.push({ kind: 'tasks', count: tasks.length, text: tasks.length === 1 ? 'task due today' : 'tasks due today', meta: 'Tasks · Today',
            open: () => { router.navigate('tasks'); pages.tasks.setFilter('today'); } });
        // Beta B14 (from B30's review): the close-out lines B30 left out. End class not done reads B14's
        // per-period, per-day mark (endClassSheet.doneKey); a class period counts once its bell end has passed.
        const notDone = [];
        for (const [p, t] of await this.dayPeriods()) {
            if (p === 'wildcat' || !t.end || t.end > hm || !(await this.classFor(p))) continue;
            if (typeof endClassSheet !== 'undefined' && !(await endClassSheet.isDone(p, today))) notDone.push(String(p));
        }
        if (notDone.length) items.push({ kind: 'endclass', count: notDone.length, text: notDone.length === 1 ? 'period without End class' : 'periods without End class',
            meta: notDone.map(p => `P${p}`).join(', '), open: () => modals.showEndClass(notDone[0]) });
        // Absence emails not sent (B12's offers: the same periods C2's "were not sent · Review" lines name)
        let offers = [];
        try { offers = typeof attendanceEmails !== 'undefined' ? (await attendanceEmails.offers()).filter(o => o.kind === 'period') : []; } catch (e) { console.error('Close-out absence offers:', e); }
        const absent = offers.reduce((n, o) => n + (o.count || 0), 0);
        if (absent) items.push({ kind: 'absence', count: absent, text: absent === 1 ? 'absence email not sent' : 'absence emails not sent', meta: 'Review',
            open: () => attendanceEmails.showReview(offers[0].period, offers[0].date) });
        // Students to check in with (B11's list across today's periods, the Follow-ups count)
        let checkIns = 0;
        try {
            if (typeof studentAlerts !== 'undefined') {
                const all = await studentAlerts.load(today);
                checkIns = new Set([].concat(...all.periods.map(p => p.rows.map(e => String(e.student.id))))).size;
            }
        } catch (e) { console.error('Close-out check-ins:', e); }
        if (checkIns) items.push({ kind: 'checkins', count: checkIns, text: checkIns === 1 ? 'student to check in with' : 'students to check in with', meta: 'Follow-ups',
            open: () => this.showFollowUps('checkins') });
        return items;
    },
    closeoutDone: function() {
        try { return appStorage.local.getItem(this.CLOSEOUT_DONE_KEY) === this.today(); } catch (e) { return false; }
    },
    doneForToday: function() {
        try { appStorage.local.setItem(this.CLOSEOUT_DONE_KEY, this.today()); } catch (e) { /* device storage full: it hides for this page */ }
        const card = document.getElementById('home-closeout');
        if (card) card.hidden = true;
    },
    renderCloseout: async function(token) {
        const card = document.getElementById('home-closeout');
        if (!card) return;
        const hide = () => { card.hidden = true; };
        if (this.closeoutDone()) return hide();
        if (this.hmNow() < await this.closeoutFrom()) return hide();
        if (typeof quietDays !== 'undefined' && await quietDays.isTodayQuiet()) return hide();   // weekend, no school, her quiet grading days
        const items = await this.closeoutItems();
        if (token !== this._renderToken) return;
        if (!items.length) return hide();                                                      // nothing open: a quiet day too
        const total = items.reduce((n, it) => n + it.count, 0);
        document.getElementById('home-closeout-count').textContent = `${total} ${total === 1 ? 'thing' : 'things'}`;
        const body = card.querySelector('.home-card__body');
        body.textContent = '';
        items.forEach(it => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'home-row home-closeout__row';
            row.dataset.kind = it.kind;
            const n = document.createElement('span');
            n.className = 'home-closeout__n';
            n.textContent = String(it.count);
            const title = document.createElement('span');
            title.className = 'home-row__title';
            title.textContent = it.text;
            const meta = document.createElement('span');
            meta.className = 'home-row__meta';
            meta.textContent = it.meta;
            row.append(n, title, meta);
            row.addEventListener('click', () => it.open());
            body.appendChild(row);
        });
        card.hidden = false;
    },

    // ---- C2 ----
    renderC2: async function(pick, token) {
        await this.renderCloseout(token);
        const head = document.getElementById('home-c2-line');
        const times = await this.bellTimes();
        const now = new Date();
        const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const sel = document.getElementById('schedule-selector');
        const schedName = sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent.trim() : 'Normal';
        // Next up: the next period today that has a class (a free period is not "next up")
        let next = null, nextCls = null;
        for (const [p, t] of times) {
            if (p === 'wildcat' || !(t.start > hm)) continue;
            const c = await this.classFor(p);
            if (c) { next = [p, t]; nextCls = c; break; }
        }
        if (token !== this._renderToken) return;
        if (head) {
            const running = this._live && (await this.classFor(this._live));
            // B10 review (b): "Next up Period n · class" once only, on the Next up card (not again on this line)
            head.textContent = `${schedName} schedule${running ? '' : ' · no class right now'}`;
        }
        // Fix 8: the board's "Next up" link card: the next class today; it opens that class's C1
        const nextCard = document.getElementById('home-next-up');
        if (nextCard) {
            nextCard.hidden = !next;
            if (next) {
                const act = await this.activeAssignment(nextCls);
                nextCard.dataset.period = next[0];
                nextCard.querySelector('.home-next__title').textContent = `Period ${next[0]} · ${nextCls.name}`;
                const fmt = hhmm => { const [h, m] = String(hhmm).split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}`; };
                nextCard.querySelector('.home-next__meta').textContent = [next[1].start ? `Starts ${fmt(next[1].start)}` : '', act ? act.name : ''].filter(Boolean).join(' · ');
                nextCard.querySelector('.home-next__shade').style.background = courseShade(nextCls);
            }
        }
        await this.renderTodaysClasses(await this.dayPeriods(), hm, token);
        this.renderMorningList();
        await this.renderFollowUps();
        await this.renderWildcatTile();
        await this.renderAbsenceOffers();
    },

    // Beta B12 (B12-1): "Absence emails for Period n were not sent · Review", one dated line per period
    // (js/features/attendanceEmails.js decides which). Review opens End class's absence step for that
    // period and day (a Wildcat line opens the Wildcat list). Nothing here sends by itself.
    renderAbsenceOffers: async function() {
        const slot = document.getElementById('home-absence-offers');
        if (!slot || typeof attendanceEmails === 'undefined') return;
        let offers = [];
        try { offers = await attendanceEmails.offers(); } catch (e) { console.error('Absence email offers:', e); }
        slot.textContent = '';
        slot.hidden = !offers.length;
        const today = this.today();
        const flex = state.flexPeriodName || 'Wildcat';
        offers.forEach(o => {
            const line = document.createElement('div');
            line.className = 'home-offer';
            line.dataset.kind = o.kind;
            line.dataset.date = o.date;
            line.dataset.period = o.period;
            const text = document.createElement('span');
            text.className = 'home-offer__text';
            text.textContent = o.kind === 'wildcat' ? `No-show emails for ${flex} were not sent` : `Absence emails for Period ${o.period} were not sent`;
            const when = document.createElement('span');
            when.className = 'badge home-offer__date';
            when.textContent = o.date === today ? 'Today' : pages.attendance.dayLabel(o.date);
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn btn--secondary home-offer__review';
            b.textContent = 'Review';
            b.setAttribute('aria-label', `Review ${o.kind === 'wildcat' ? 'no-show' : 'absence'} emails for ${o.kind === 'wildcat' ? flex : 'Period ' + o.period}, ${when.textContent}`);
            b.addEventListener('click', () => (o.kind === 'wildcat' ? this.showWildcat() : attendanceEmails.showReview(o.period, o.date)));
            line.append(text, when, b);
            slot.appendChild(line);
        });
    },

    // B11 and I641: the rows are built off the page and drawn in one step, only by the newest render. A render
    // that a later one has superseded (render token) adds nothing, so two renders in flight (the minute tick and
    // an alert pass) never both append their rows
    renderTodaysClasses: async function(times, hm, token = this._renderToken) {
        const live = document.querySelector('#home-classes .home-card__body');
        if (!live) return;
        const body = document.createDocumentFragment();
        const today = this.today();
        const att = (await db.attendance.where('date').equals(today).toArray()).filter(r => !r.deletedAt);
        const nextIdx = times.findIndex(([, t]) => t.start && t.start > hm);
        const priv = privacyMode.isOn();
        let any = false;
        for (let i = 0; i < times.length; i++) {
            const [p, t] = times[i];
            const isNow = String(p) === String(this._live);
            const done = !isNow && !!t.end && hm > t.end;
            if (p === 'wildcat') {
                const n = (await this.wildcatDropIns()).length;
                const row = document.createElement('div');
                row.className = 'home-row home-class-row';
                row.dataset.period = 'wildcat';
                row.innerHTML = `<span class="home-row__title"></span><span class="home-row__meta"></span>`;
                row.querySelector('.home-row__title').textContent = state.flexPeriodName || 'Wildcat';
                row.querySelector('.home-row__meta').textContent = `${n} drop-in${n === 1 ? '' : 's'} signed up`;
                body.appendChild(row);
                any = true;
                continue;
            }
            const cls = await this.classFor(p);
            if (!cls) continue;
            any = true;
            const act = await this.activeAssignment(cls);
            const pos = act ? getSchoolDayPosition(today, act.startDate, act.endDate, await getActiveNonInstructionalDays()) : null;
            const absent = new Set(att.filter(r => String(r.period) === String(p) && r.status === 'absent').map(r => String(r.studentId))).size;
            const chip = isNow ? 'Now' : done ? `Done · ${absent} absent` : !t.start ? 'Today' : (i === nextIdx ? 'Next' : 'Later');
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'home-row home-class-row';
            row.dataset.period = p;
            const bar = document.createElement('span');
            bar.className = 'shade-bar';
            bar.style.background = courseShade(cls);
            const per = document.createElement('span');
            per.className = 'home-row__period';
            per.textContent = `P${p}`;
            const title = document.createElement('span');
            title.className = 'home-row__title';
            title.textContent = cls.name + (act ? ` · ${act.name}${pos ? ` · Day ${pos.currentDay} of ${pos.totalDays}` : ''}` : '');
            const st = document.createElement('span');
            st.className = 'badge home-state' + (isNow ? ' home-state--now' : '');
            st.textContent = chip;
            row.append(bar, per, title, st);
            row.addEventListener('click', () => this.choosePeriod(p));
            body.appendChild(row);
        }
        if (!any) this.empty(body, priv ? 'No classes today.' : 'No class periods set up yet. Add classes in Settings, then link them to periods.');
        if (token !== this._renderToken) return;
        live.textContent = '';
        live.appendChild(body);
    },

    // M-8: the Morning list card waits on the Executive project. Built as drawn, fed by one adapter that
    // returns nothing today, so the card stays out of the page. No request is made for it.
    morningList: {
        items: function() { return []; }
    },

    renderMorningList: function() {
        const slot = document.getElementById('home-morning-slot');
        if (!slot) return;
        const items = this.morningList.items() || [];
        slot.textContent = '';
        if (!items.length) return;
        const card = document.createElement('section');
        card.className = 'card home-card';
        card.id = 'home-morning';
        const h = document.createElement('h3');
        h.className = 'card__title';
        h.textContent = 'Top 3';
        const sub = document.createElement('p');
        sub.className = 'card__label';
        sub.textContent = "From this morning's list";
        card.append(h, sub);
        items.slice(0, 3).forEach(it => { const p = document.createElement('p'); p.className = 'home-row'; p.textContent = String(it.text || it); card.appendChild(p); });
        slot.appendChild(card);
    },

    // C2 Follow-ups (Decisions v2, row #39): three counts and "Check all forms". B11: the check-in count is
    // studentAlerts' students across all of today's periods; Ratings not entered yet is K4 Mirror (row #58)
    renderFollowUps: async function() {
        let checkIns = 0, ratings = 0, teams = 0;
        try {
            const all = await studentAlerts.load(this.today());
            checkIns = new Set([].concat(...all.periods.map(p => p.rows.map(e => String(e.student.id))))).size;
            ratings = all.keepers.mirrorStudents.length;
        } catch (e) { console.error('Follow-ups:', e); }
        try {
            const b = await behindList.load(this.today());
            teams = new Set([].concat(...b.periods.map(p => p.teams.map(t => String(t.teamId))))).size;
        } catch (e) { console.error('Follow-ups:', e); }
        const set = (id, n) => { const el = document.getElementById(id); if (el) el.querySelector('.follow-up__count').textContent = String(n); };
        set('home-follow-checkins', checkIns);
        set('home-follow-teams', teams);
        set('home-follow-ratings', ratings);
    },

    // ---- B11: the Follow-ups sheet (#modal-follow-ups): 'checkins' or 'ratings' ----
    showFollowUps: async function(view) {
        this._followView = view === 'ratings' ? 'ratings' : 'checkins';
        await this.renderFollowSheet();
        ui.showModal('modal-follow-ups');
    },

    hideFollowUps: function() {
        const m = document.getElementById('modal-follow-ups');
        if (m && !m.classList.contains('hidden')) ui.hideModal('modal-follow-ups');
    },

    renderFollowSheet: async function() {
        const view = this._followView || 'checkins';
        const title = document.getElementById('follow-ups-title');
        const cv = document.getElementById('follow-checkins-view');
        const rv = document.getElementById('follow-ratings-view');
        if (!title || !cv || !rv) return;
        cv.hidden = view !== 'checkins';
        rv.hidden = view !== 'ratings';
        title.textContent = view === 'ratings' ? 'Ratings not entered yet' : 'Students to check in with';
        const all = await studentAlerts.load(this.today());
        const priv = privacyMode.isOn();
        if (view === 'checkins') {
            const list = document.getElementById('follow-checkins-list');
            list.textContent = '';
            const periods = all.periods.filter(p => p.rows.length);
            if (!periods.length) this.empty(list, 'Nobody needs a check-in.');
            periods.forEach(p => {
                const sec = document.createElement('section');
                sec.className = 'follow-period';
                sec.dataset.period = p.period;
                const h = document.createElement('h4');
                h.className = 'follow-period__title';
                h.textContent = `Period ${p.period}`;
                sec.appendChild(h);
                if (priv) this.empty(sec, `${privacyMode.plural(p.rows.length, 'student', 'students')} to check in with`);
                else this.rowsWithMore(sec, p.rows.map(e => ({ student: e.student, things: e.things })));
                list.appendChild(sec);
            });
            // The snoozed list ("Remind me next week", row #56): who is snoozed, and bring one back
            const sn = document.getElementById('follow-snoozed');
            sn.textContent = '';
            if (all.snoozed.length) {
                const link = document.createElement('button');
                link.type = 'button';
                link.id = 'follow-snoozed-btn';
                link.className = 'btn btn--ghost follow-snoozed__link';
                link.textContent = `Snoozed (${all.snoozed.length})`;
                link.setAttribute('aria-expanded', this._snoozedOpen ? 'true' : 'false');
                link.addEventListener('click', () => { this._snoozedOpen = !this._snoozedOpen; this.renderFollowSheet(); });
                sn.appendChild(link);
                if (this._snoozedOpen) {
                    all.snoozed.forEach(e => {
                        const row = document.createElement('div');
                        row.className = 'home-row follow-snoozed__row';
                        row.dataset.snoozed = e.student.id;
                        const name = document.createElement('span');
                        name.className = 'home-row__title';
                        name.textContent = priv ? (e.student.anonId || `Student ${e.student.id}`) : displayName(e.student);
                        const until = document.createElement('span');
                        until.className = 'home-row__meta';
                        until.textContent = `Back ${studentAlerts.fmtDate(dashKeepers.addDays(e.snoozeUntil, 1))}`;
                        const back = document.createElement('button');
                        back.type = 'button';
                        back.className = 'btn btn--secondary';
                        back.textContent = 'Bring back';
                        back.setAttribute('aria-label', `Bring back ${name.textContent}`);
                        back.addEventListener('click', async () => { await studentAlerts.bringBack(e.student); await this.renderFollowSheet(); this.render(); });
                        row.append(name, until, back);
                        sn.appendChild(row);
                    });
                }
            }
            await pages.dashboard.loadAlerts();
        } else {
            const k = all.keepers;
            const sel = document.getElementById('for-you-mirror-days');
            const opts = [5, 10, 15, 20].concat([k.days]).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
            sel.textContent = '';
            opts.forEach(v => { const o = document.createElement('option'); o.value = String(v); o.textContent = String(v); if (v === k.days) o.selected = true; sel.appendChild(o); });
            const list = document.getElementById('follow-ratings-list');
            list.textContent = '';
            const count = document.createElement('p');
            count.className = 'follow-count';
            count.textContent = privacyMode.plural(k.mirrorStudents.length, 'student', 'students');
            list.appendChild(count);
            if (!priv) k.mirrorStudents.forEach(m => {
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'home-row';
                row.dataset.studentId = m.student.id;
                const name = document.createElement('span');
                name.className = 'home-row__title';
                name.textContent = displayName(m.student);
                const meta = document.createElement('span');
                meta.className = 'home-row__meta';
                meta.textContent = m.last ? `last ${studentAlerts.fmtDate(m.last)}` : 'never';
                row.append(name, meta);
                row.addEventListener('click', () => { this.hideFollowUps(); router.navigate('student-detail', m.student.id); });
                list.appendChild(row);
            });
            const skills = document.getElementById('follow-skills-list');
            skills.textContent = '';
            const sc = document.createElement('p');
            sc.className = 'follow-count';
            sc.textContent = privacyMode.plural(k.mirrorSkills.length, 'skill', 'skills');
            skills.appendChild(sc);
            k.mirrorSkills.forEach(s => { const p = document.createElement('p'); p.className = 'home-row'; p.textContent = `${s.category || 'Other'}: ${s.name || ''}`; skills.appendChild(p); });
        }
    },

    setMirrorDays: async function(value) {
        await dashKeepers.setMirrorDays(value);
        await this.renderFollowSheet();
        await this.renderFollowUps();
    },

    // ---- Wildcat (row #50): today's roster, the no-shows and Notify teachers, in one sheet ----
    wildcatToday: async function() {
        const today = this.today();
        return excludeDeleted(await db.wildcatSchedule.toArray()).filter(w => w.targetDate === today && w.status !== 'cancelled');
    },

    // Fix 14: the drop-ins, counted as the sheet's roster lists them (dashboard.loadWildcatRoster): today's
    // Wildcat attendance and today's open sign-ups of students NOT regularly in Wildcat, each student once
    wildcatDropIns: async function() {
        const today = this.today();
        const enrolled = await pages.dashboard.wildcatEnrolledIds();
        const ids = new Set();
        (await db.attendance.where('[date+period]').equals([today, 'wildcat']).toArray())
            .filter(r => !r.deletedAt && !enrolled.has(String(r.studentId))).forEach(r => ids.add(String(r.studentId)));
        excludeDeleted(await db.wildcatSchedule.where('targetDate').equals(today).toArray())
            .filter(r => ['pending', 'attendance-created', 'emailed'].includes(r.status) && !enrolled.has(String(r.studentId)))
            .forEach(r => ids.add(String(r.studentId)));
        return [...ids];
    },

    renderWildcatTile: async function() {
        const n = (await this.wildcatDropIns()).length;
        this.tile('home-tile-wildcat', String(n), n === 1 ? 'drop-in today' : 'drop-ins today');
    },

    showWildcat: function() {
        pages.dashboard.loadWildcatRoster();
        ui.showModal('modal-wildcat');
    },

    hideWildcat: function() {
        ui.hideModal('modal-wildcat');
    },

    // ---- Quick note (i466): a note for one student of this period, or a team, into the Notes store ----
    showQuickNote: async function() {
        const pick = await this.pick();
        const period = pick.period;
        const sel = document.getElementById('quick-note-who');
        const text = document.getElementById('quick-note-text');
        const cls = await this.classFor(period);
        const students = await this.periodStudents(period);
        const teams = await this.periodTeams(cls, period);
        const priv = privacyMode.isOn();
        sel.textContent = '';
        const add = (value, label) => { const o = document.createElement('option'); o.value = value; o.textContent = label; sel.appendChild(o); };
        add('', priv ? 'Choose a student id or team' : 'Choose a student or team');
        students.forEach(s => add(`student:${s.id}`, priv ? (s.anonId || `Student ${s.id}`) : displayName(s)));
        teams.forEach(t => add(`team:${t.id}`, `Team: ${t.name}`));
        text.value = '';
        this._quickNoteOpen = true;
        ui.showModal('modal-quick-note');
    },

    quickNoteDirty: function() {
        const text = document.getElementById('quick-note-text');
        return !!(text && text.value.trim());
    },

    hideQuickNote: function(force) {
        if (!force && this.quickNoteDirty() && !confirm('Close without saving?')) return false;
        ui.hideModal('modal-quick-note');
        this._quickNoteOpen = false;
        return true;
    },

    saveQuickNote: async function() {
        const who = document.getElementById('quick-note-who').value;
        const text = document.getElementById('quick-note-text').value.trim();
        if (!who) { ui.showToast('Choose a student or a team first.', 'error'); return; }
        if (!text) { ui.showToast('Type a note first.', 'error'); return; }
        const [type, id] = who.split(':');
        const now = new Date().toISOString();
        await db.notes.add({ entityType: type, entityId: Number(id), content: text, createdAt: now, updatedAt: now });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        this.hideQuickNote(true);
        ui.showToast('Note saved.', 'success');
    },

    // Row #6: the date line opens Settings > School year and calendar, as the school-year chip did (B23's menu)
    openCalendarSettings: function() {
        pages.settings._keepSection = true;
        pages.settings.currentSection = 'calendar';
        router.navigate('settings');
        pages.settings.openSection('calendar', { force: true });
    },

    // Decisions v2 answer 3: the Behind pop-up's on/off switch (db.settings 'behind-popup-enabled'; on unless false)
    loadBehindSwitch: async function() {
        const sw = document.getElementById('behind-popup-toggle');
        if (!sw) return;
        const row = await db.settings.get('behind-popup-enabled');
        sw.checked = !(row && row.value === false);
    },

    saveBehindSwitch: async function(on) {
        await db.settings.put({ key: 'behind-popup-enabled', value: !!on, updatedAt: new Date().toISOString() });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        ui.showToast(on ? 'The Behind pop-up is on.' : 'The Behind pop-up is off.', 'success');
    },

    // ---- wiring (once) ----
    init: function() {
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('home-all-classes', () => this.chooseAll());
        on('home-next-up', e => { const p = e.currentTarget.dataset.period; if (p) this.choosePeriod(p); });
        on('header-back-to-now', () => this.backToNow());
        const date = document.getElementById('dashboard-date');
        if (date) {
            date.addEventListener('click', () => this.openCalendarSettings());
            date.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.openCalendarSettings(); } });
        }
        const sw = document.getElementById('behind-popup-toggle');
        if (sw) sw.addEventListener('change', () => this.saveBehindSwitch(sw.checked));
        on('home-check-forms', e => pages.dashboard.checkAllFormSubmissions(e.currentTarget));
        on('home-follow-checkins', () => this.showFollowUps('checkins'));
        on('home-follow-ratings', () => this.showFollowUps('ratings'));
        on('follow-ups-close', () => this.hideFollowUps());
        const days = document.getElementById('for-you-mirror-days');
        if (days) days.addEventListener('change', () => this.setMirrorDays(days.value));
        on('home-follow-teams', () => { const el = document.getElementById('dashboard-behind-card'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' }); });
        on('home-wildcat-open', () => this.showWildcat());
        on('wildcat-sheet-close', () => this.hideWildcat());
        on('wildcat-sheet-done', () => this.hideWildcat());
        on('btn-send-roster-emails', () => pages.dashboard.sendRosterNotifications());
        on('home-quick-note', () => this.showQuickNote());
        on('home-closeout-done', () => this.doneForToday());
        on('quick-note-cancel', () => this.hideQuickNote());
        on('quick-note-close', () => this.hideQuickNote());
        on('quick-note-save', () => this.saveQuickNote());
        on('privacy-toggle', () => pages.dashboard.togglePrivacy());
        on('dashboard-sync-line', () => pages.dashboard.syncLineRetry());
        on('behind-names-btn', () => pages.dashboard.toggleBehindNames());
        const sched = document.getElementById('schedule-selector');
        if (sched) sched.addEventListener('change', () => pages.dashboard.changeSchedule());
        const modal = document.getElementById('modal-quick-note');
        if (modal) modal.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); this.hideQuickNote(); } }, true);
    }
};
