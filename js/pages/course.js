// ============================================
// Beta B15 (i619): the course page (boards C4, F1, F2, F3). One page per course in her data, reached
// through one entry point, pages.course.open(classId, { tab, period }) (also window.openCoursePage).
// Header block: the course chip, the course name, "Periods 3 and 4 · 32 students · 8 teams", the period
// switch ("Which period"; none for a one-period course). Tabs: Overview, Students, Teams, Assignments,
// Skills (Skills is B16's F4: until then it opens today's Student Skills grid, data-interim="B16").
// The tab and period she chose are view state only, kept in memory here (never stored).
// Every number comes from today's rule (js/features/courseData.js, js/features/teamFlags.js).
// No inline handlers: every control is wired with addEventListener.
// ============================================
/* global courseData, teamFlags, studentAlerts */
pages.course = {
    classId: null,
    tab: 'overview',
    period: 'all',
    assignFilter: 'all',
    sort: { key: 'name', dir: 'ascending' },
    query: '',
    _token: 0,
    TABS: [['overview', 'Overview'], ['students', 'Students'], ['teams', 'Teams'], ['assignments', 'Assignments'], ['skills', 'Skills']],

    // ---------- The one way in ----------
    open: async function(classId, opts) {
        opts = opts || {};
        const id = classId == null || classId === '' ? null : Number(classId);
        if (this.classId !== id) { this.period = 'all'; this.query = ''; this.assignFilter = 'all'; }
        this.classId = id;
        this.tab = opts.tab && this.TABS.some(t => t[0] === opts.tab) ? opts.tab : 'overview';
        if (opts.period != null) this.period = String(opts.period);
        router.navigate('course');
        await this._rendering;
    },

    // B15 fix 1: a caller that knows its class (an assignment's classId) opens that course on a tab; one that
    // does not (no record, or a class that is gone) opens the header's course, or the first course (pickDefaultCourse)
    openFor: async function(classId, tab) {
        let id = classId == null || classId === '' ? null : Number(classId);
        if (id != null) { const c = await db.classes.get(id); if (!c || c.deletedAt) id = null; }
        if (id == null) id = await this.pickDefaultCourse();
        return this.open(id, { tab });
    },

    // Today's routes 'teams', 'activities' and 'progress' land here (router.navigate): Teams, Assignments, Overview
    ROUTE_TABS: { teams: 'teams', activities: 'assignments', progress: 'overview' },

    // A course for a period (the header's period, a team's or a student's): its class
    classForPeriod: async function(period) {
        if (typeof homeView !== 'undefined') return homeView.classFor(period);
        return null;
    },

    // The course of an old page's caller: the header's period if it names one, else the first course
    pickDefaultCourse: async function() {
        const sel = document.getElementById('period-select');
        const p = sel ? sel.value : '';
        if (p && p !== 'all') { const c = await this.classForPeriod(p); if (c) return c.id; }
        const classes = (await db.classes.toArray()).filter(c => !c.deletedAt && c.status !== 'archived').sort((a, b) => String(a.name).localeCompare(String(b.name)));
        return classes.length ? classes[0].id : null;
    },

    isShown: function() { const p = document.getElementById('page-course'); return !!(p && !p.classList.contains('hidden')); },

    refreshIfShown: function() { if (this.isShown()) this.render(); },

    nameOf: function(student) {
        if (!student) return 'Unknown';
        return privacyMode.isOn() ? (student.anonId || `Student #${student.id}`) : displayName(student);
    },

    el: function(tag, cls, text) {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    },

    btn: function(text, cls, fn, attrs) {
        const b = this.el('button', cls || 'btn btn--secondary', text);
        b.type = 'button';
        Object.entries(attrs || {}).forEach(([k, v]) => b.setAttribute(k, v));
        if (fn) b.addEventListener('click', fn);
        return b;
    },

    card: function(title, id) {
        const c = this.el('section', 'card course-card');
        if (id) c.id = id;
        const h = this.el('h3', 'card__title', title);
        c.appendChild(h);
        return c;
    },

    // ---------- Data ----------
    load: async function() {
        const cls = this.classId != null ? await db.classes.get(this.classId) : null;
        if (!cls || cls.deletedAt) return null;
        const mapRow = await db.settings.get('period-year-map');
        const periodMap = (mapRow && mapRow.value) || {};
        const periods = courseData.periodsFor(cls, periodMap);
        if (this.period !== 'all' && !periods.includes(this.period)) this.period = 'all';
        const shown = this.period === 'all' ? periods : [this.period];
        const today = getTodayString();
        const year = await getActiveSchoolYear();
        const live = new Map(excludeDeleted(await db.students.toArray()).filter(s => (s.status || 'active') === 'active').map(s => [String(s.id), s]));
        const enrollments = await db.enrollments.toArray();
        const studentPeriod = new Map();
        enrollments.filter(e => !e.deletedAt && shown.includes(String(e.period)) && (!e.schoolYear || e.schoolYear === year) && !enrollmentEnded(e, today) && live.has(String(e.studentId)))
            .forEach(e => { if (!studentPeriod.has(String(e.studentId))) studentPeriod.set(String(e.studentId), String(e.period)); });
        const students = [...studentPeriod.keys()].map(id => live.get(id)).sort(sortByStudentName);
        const teams = excludeDeleted(await db.teams.toArray())
            .filter(t => String(t.classId) === String(cls.id) && (this.period === 'all' || t.period == null || t.period === '' || String(t.period) === this.period))
            .sort((a, b) => String(a.name).localeCompare(String(b.name)));
        const activities = excludeDeleted(await db.activities.toArray()).filter(a => String(a.classId) === String(cls.id));
        const current = typeof homeView !== 'undefined' ? await homeView.activeAssignment(cls) : null;
        return { cls, periodMap, periods, shown, today, year, students, studentPeriod, teams, activities, current, enrollments };
    },

    // Each team's checkpoint facts on the current assignment: the checkpoint page's own _statusFor (as home's
    // teamFacts), with the certifications and tools it needs for "cert missing"; and behindList's team entries.
    teamStatus: async function(d) {
        const out = new Map();
        if (!d.current || !d.teams.length) return out;
        const act = d.current;
        const checkpoints = (await db.checkpoints.where('activityId').equals(act.id).toArray()).filter(c => !c.deletedAt);
        const cpIds = new Set(checkpoints.map(c => c.id));
        const completions = (await db.checkpointCompletions.toArray()).filter(c => cpIds.has(c.checkpointId) && !c.deletedAt);
        const members = await db.teamMembers.toArray();
        const ids = new Map(d.teams.map(t => [t.id, members.filter(m => m.teamId === t.id && !m.deletedAt).map(m => Number(m.studentId))]));
        const idKeys = [...new Set([].concat(...[...ids.values()]).flatMap(id => [id, String(id)]))];
        const data = {
            checkpoints, completions,
            skillObservations: excludeDeleted(await db.skillObservations.where('activityId').equals(act.id).toArray()),
            attendance: idKeys.length ? (await db.attendance.where('studentId').anyOf(idKeys).toArray()).filter(a => !a.deletedAt) : [],
            notes: [], niDays: await getActiveNonInstructionalDays(),
            certifications: await db.certifications.toArray(), inventory: await db.inventory.toArray(), tools: []
        };
        const ctx = { _preloadedData: data, _addDays: pages.checkpoint._addDays };
        const behind = await behindList.load(d.today).catch(() => null);
        const lateFor = teamId => {
            if (!behind) return null;
            for (const p of behind.periods || []) {
                const t = (p.teams || []).find(x => String(x.teamId) === String(teamId) && String(x.activityId) === String(act.id));
                if (t) return t;
            }
            return null;
        };
        d.teams.forEach(t => {
            const st = pages.checkpoint._statusFor.call(ctx, t.id, ids.get(t.id));
            out.set(t.id, { st, late: lateFor(t.id), flag: teamFlags.flagFor(st, lateFor(t.id)), ids: ids.get(t.id) });
        });
        return out;
    },

    // ---------- Render ----------
    render: function() {
        this._rendering = this._render();
        return this._rendering;
    },

    _render: async function() {
        const token = ++this._token;
        const page = document.getElementById('page-course');
        if (!page) return;
        if (this.classId == null) this.classId = await this.pickDefaultCourse();
        const d = await this.load();
        if (token !== this._token) return;
        const panel = document.getElementById('course-panel');
        this.renderHead(d);
        this.renderTabs();
        panel.textContent = '';
        if (!d) { panel.appendChild(this.el('p', 'course-empty', 'This course is not in your classes (Settings, Classes).')); return; }
        page.dataset.classId = d.cls.id;
        page.dataset.tab = this.tab;
        page.dataset.period = this.period;
        const fn = { overview: 'renderOverview', students: 'renderStudents', teams: 'renderTeams', assignments: 'renderAssignments', skills: 'renderSkills' }[this.tab];
        await this[fn](d, panel, token);
    },

    renderHead: function(d) {
        const chip = document.getElementById('course-chip');
        const title = document.getElementById('course-title');
        const meta = document.getElementById('course-meta');
        const sw = document.getElementById('course-period-switch');
        if (!d) { title.textContent = 'Course'; meta.textContent = ''; chip.textContent = ''; sw.hidden = true; return; }
        title.textContent = d.cls.name;
        chip.textContent = this.shortName(d.cls.name);
        chip.style.setProperty('--course-shade', courseShade(d.cls));
        const per = d.periods.length ? (d.periods.length === 1 ? `Period ${d.periods[0]}` : `Periods ${d.periods.slice(0, -1).join(', ')} and ${d.periods[d.periods.length - 1]}`) : 'No periods yet';
        const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
        meta.textContent = `${per} · ${n(d.students.length, 'student', 'students')} · ${n(d.teams.length, 'team', 'teams')}`;
        sw.textContent = '';
        sw.hidden = d.periods.length < 2;
        if (d.periods.length < 2) return;
        const opts = [['all', d.periods.length > 2 ? 'All periods' : 'Both']].concat(d.periods.map(p => [p, `P${p}`]));
        opts.forEach(([v, text]) => {
            const b = this.btn(text, 'course-switch__btn', () => { this.period = v; this.render(); }, { 'aria-pressed': this.period === v ? 'true' : 'false', 'data-period': v });
            if (this.period === v) b.classList.add('active');
            sw.appendChild(b);
        });
    },

    shortName: function(name) {
        const m = /(\d+)\s*$/.exec(String(name || ''));
        const words = String(name || '').split(/\s+/).filter(Boolean);
        return ((words[0] || '?').charAt(0).toUpperCase() + (m ? m[1] : (words[1] || '').charAt(0).toUpperCase())).slice(0, 3);
    },

    renderTabs: function() {
        document.querySelectorAll('#course-tabs [role="tab"]').forEach(b => {
            const on = b.dataset.tab === this.tab;
            b.setAttribute('aria-selected', on ? 'true' : 'false');
            b.tabIndex = on ? 0 : -1;
            b.classList.toggle('active', on);
        });
    },

    setTab: function(tab) {
        if (!this.TABS.some(t => t[0] === tab)) return;
        this.tab = tab;
        this.render();
    },

    empty: function(panel, text, label, fn) {
        const box = this.el('div', 'course-empty');
        box.appendChild(this.el('p', 'course-empty__text', text));
        if (label) box.appendChild(this.btn(label, 'btn btn--secondary', fn));
        panel.appendChild(box);
        return box;
    },

    dayLine: async function(a, today) {
        const pos = getSchoolDayPosition(today, a.startDate, a.endDate, await getActiveNonInstructionalDays());
        return pos ? `Day ${pos.currentDay} of ${pos.totalDays}` : '';
    },

    // ---------- C4: Overview ----------
    renderOverview: async function(d, panel, token) {
        const act = d.current;
        const grid = this.el('div', 'course-grid');
        panel.appendChild(grid);
        // The current assignment and "Teams done with each checkpoint" (row #108)
        const cur = this.card(act ? act.name : 'No assignment right now', 'course-current');
        if (act) {
            cur.appendChild(this.el('p', 'card__label', await this.dayLine(act, d.today)));
            const progress = await this.assignmentProgress(act);
            const counts = courseData.checkpointCounts(progress);
            cur.appendChild(this.el('h4', 'course-card__sub', 'Teams done with each checkpoint'));
            if (!counts.length) cur.appendChild(this.el('p', 'card__label', 'This assignment has no checkpoints.'));
            counts.forEach(c => {
                const row = this.btn('', 'course-row course-row--cp', () => pages.activityDetail.open(act.id), { 'data-checkpoint-id': c.checkpoint.id });
                row.append(this.el('span', 'course-row__title', `CP${c.checkpoint.number} · ${c.checkpoint.title || 'Checkpoint'}`), this.el('span', 'course-row__meta', `${c.done} of ${c.of}`));
                const bar = this.el('span', 'course-bar');
                const fill = this.el('span', 'course-bar__fill');
                fill.style.width = (c.of ? Math.round(c.done / c.of * 100) : 0) + '%';
                bar.appendChild(fill);
                bar.setAttribute('aria-hidden', 'true');
                row.appendChild(bar);
                row.setAttribute('aria-label', `Checkpoint ${c.checkpoint.number}, ${c.checkpoint.title || ''}: ${c.done} of ${c.of} teams done. Open the assignment`);
                cur.appendChild(row);
            });
        } else {
            cur.appendChild(this.el('p', 'card__label', 'No assignment is running in this course today.'));
            cur.appendChild(this.btn('New assignment', 'btn btn--secondary', () => modals.openFullEdit(null)));
        }
        grid.appendChild(cur);

        // Teams, one flag each
        const teamsCard = this.card('Teams', 'course-teams-card');
        const status = await this.teamStatus(d);
        if (token !== this._token) return;
        if (!d.teams.length) teamsCard.appendChild(this.el('p', 'card__label', 'No teams in this course yet.'));
        d.teams.forEach(t => {
            const s = status.get(t.id);
            const row = this.btn('', 'course-row', () => this.openTeam(t.id), { 'data-team-id': t.id });
            const cpText = s && s.st && s.st.m ? `Checkpoint ${s.st.n} of ${s.st.m}` : (act ? 'No checkpoints' : 'No assignment');
            row.append(this.el('span', 'course-row__title', t.name), this.el('span', 'course-row__meta', `${t.period ? 'P' + t.period + ' · ' : ''}${cpText}`));
            if (s) row.appendChild(this.flagChip(s.flag));
            teamsCard.appendChild(row);
        });
        grid.appendChild(teamsCard);

        // Skills this unit: students at each level of the one engine (fix 6: recomputeAll through skillsSummary.rows)
        const skillsCard = this.card('Skills this unit', 'course-skills-card');
        const graded = act ? isSkillsGradedMode(await getClassMasteryMode(d.cls.id)) : false;
        if (act && !graded) {
            const off = this.el('p', 'card__label', 'Skills grading is off for this course (Settings, Classes), so the grading engine gives no levels to show here.');
            off.id = 'course-skills-off';
            skillsCard.appendChild(off);
        } else if (act) {
            const snap = { activitySkills: await db.activitySkills.toArray(), checkpoints: await db.checkpoints.toArray() };
            const hidden = await getHiddenSkillIds();
            const ids = [...masteryEngine.activitySkillIds(snap, act)].filter(id => !hidden.has(Number(id)) && !hidden.has(String(id)));
            const skills = await db.skills.toArray();
            const byId = new Map(skills.map(s => [String(s.id), s]));
            const result = await masteryEngine.recomputeAll(d.cls.id, d.today);
            if (token !== this._token) return;
            const levels = courseData.levelCounts(ids.map(String), d.students.map(s => s.id), result);
            if (!levels.length) skillsCard.appendChild(this.el('p', 'card__label', 'This assignment rates no skills.'));
            else skillsCard.appendChild(this.el('p', 'card__label', 'Students at each level'));
            levels.forEach(l => {
                const sk = byId.get(String(l.skillId));
                if (!sk) return;
                const row = this.el('div', 'course-skill');
                row.dataset.skillId = l.skillId;
                row.appendChild(this.el('span', 'course-row__title', sk.name));
                const bar = this.el('span', 'course-levels');
                bar.setAttribute('role', 'img');
                const words = [];
                [['Beginning', 'b'], ['Developing', 'd'], ['Proficient', 'p'], ['Advanced', 'a'], ['none', 'none']].forEach(([k, c]) => {
                    const n = l.counts[k];
                    const label = k === 'none' ? 'not rated' : k;
                    words.push(`${n} ${label}`);
                    if (!n) return;
                    const seg = this.el('span', `course-levels__seg course-levels__seg--${c}`);
                    seg.style.flexGrow = String(n);
                    seg.dataset.level = k;
                    seg.dataset.count = String(n);
                    seg.title = `${n} ${label}`;
                    bar.appendChild(seg);
                });
                bar.setAttribute('aria-label', `${sk.name}: ${words.join(', ')}`);
                row.appendChild(bar);
                row.appendChild(this.el('span', 'course-skill__counts', words.join(' · ')));
                skillsCard.appendChild(row);
            });
            if (levels.length) skillsCard.appendChild(this.el('p', 'card__label course-legend', 'Darkest: Beginning · Lightest: Advanced · Grey: not rated'));
        } else skillsCard.appendChild(this.el('p', 'card__label', 'No assignment right now.'));
        grid.appendChild(skillsCard);

        // Coming up
        const next = d.activities.filter(a => a.startDate && a.startDate > d.today).sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))[0];
        if (next) {
            const up = this.card('Coming up', 'course-coming-up');
            const row = this.btn('', 'course-row', () => pages.activityDetail.open(next.id), { 'data-activity-id': next.id });
            const imported = guideImportTag(next) ? 'imported, ready' : 'not imported';
            row.append(this.el('span', 'course-row__title', next.name), this.el('span', 'course-row__meta', `Starts ${this.shortDate(next.startDate)} · ${imported}`));
            up.appendChild(row);
            grid.appendChild(up);
        }

        // Progress (rows #18, #227): today's Progress chart for this course
        const prog = this.card('Progress', 'course-progress');
        prog.appendChild(this.el('p', 'card__label', 'Each student, each started assignment: checkpoints done.'));
        const box = this.el('div', 'course-table-wrap');
        box.id = 'course-progress-chart';
        prog.appendChild(box);
        panel.appendChild(prog);
        await pages.progress.renderChart(d.cls, { container: box, studentIds: this.period === 'all' ? null : d.students.map(s => s.id), nameOf: s => this.nameOf(s) });
    },

    assignmentProgress: async function(act) {
        const allStudents = excludeDeleted(await db.students.toArray()).filter(s => (s.status || 'active') === 'active');
        const periodMap = await db.settings.get('period-year-map');
        return courseData.assignmentTeamProgress({
            activity: act, checkpoints: await db.checkpoints.toArray(), classPeriodsMap: (periodMap && periodMap.value) || {},
            enrollments: await db.enrollments.toArray(), activeYear: await getActiveSchoolYear(),
            teams: excludeDeleted(await db.teams.toArray()), teamMembers: await db.teamMembers.toArray(),
            studentMap: new Map(allStudents.map(s => [s.id, s])), completions: await db.checkpointCompletions.toArray()
        });
    },

    flagChip: function(flag) {
        const c = this.el('span', `badge course-flag course-flag--${flag.kind} ${flag.tone === 'ok' ? 'badge--success' : 'badge--error'}`, flag.text);
        c.dataset.flag = flag.kind;
        return c;
    },

    shortDate: function(s) {
        const [y, m, dd] = String(s).slice(0, 10).split('-').map(Number);
        return new Date(y, m - 1, dd).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    },

    // ---------- F1: Students ----------
    COLUMNS: [['name', 'Student'], ['period', 'Period'], ['team', 'Team'], ['attendance', 'Attendance'], ['eng', 'Eng. skills'], ['prof', 'Prof. pr.'], ['missing', 'Missing'], ['alerts', 'Alerts']],

    studentRows: async function(d) {
        const niDays = await getActiveNonInstructionalDays();
        const attendance = await db.attendance.toArray();
        const activities = await db.activities.toArray();
        const submissions = await db.submissions.toArray();
        // Beta 8 recipe "B11 meeting B15": F1's Alerts column counts B11's per-student alerts (studentAlerts, the
        // Alerts tab's list), loaded once for the whole table; without B11 the plain alert list keeps today's rule
        const items = typeof studentAlerts !== 'undefined'
            ? await studentAlerts.load(d.today)
            : alertOrder.collect(await db.alerts.toArray(), await db.tasks.toArray());
        const teams = excludeDeleted(await db.teams.toArray());
        const members = await db.teamMembers.toArray();
        let grades = new Map();
        const mode = await getClassMasteryMode(d.cls.id);
        if (isSkillsGradedMode(mode)) {
            const res = await masteryEngine.recomputeAll(d.cls.id, d.today);
            (res.students || []).forEach(st => grades.set(String(st.studentId), st));
        }
        const markOf = g => (g == null ? null : Math.round(g * 100) / 100);
        return d.students.map(s => {
            const tm = members.find(m => m.studentId === s.id && teams.some(t => t.id === m.teamId && String(t.classId) === String(d.cls.id)));
            const team = tm ? teams.find(t => t.id === tm.teamId) : null;
            const g = grades.get(String(s.id));
            return {
                student: s, name: this.nameOf(s), period: d.studentPeriod.get(String(s.id)) || '', team: team ? team.name : '',
                attendance: courseData.attendanceSummary(s.id, attendance, niDays),
                eng: g ? markOf(g.technical.grade) : null, prof: g ? markOf(g.professional.grade) : null,
                missing: courseData.missingCount(s, activities, submissions, d.today),
                alerts: courseData.alertCount(s.id, items)
            };
        });
    },

    sortValue: function(r, key) {
        if (key === 'attendance') return r.attendance.total ? r.attendance.pct : -1;
        if (key === 'eng' || key === 'prof') return r[key] == null ? -1 : r[key];
        if (key === 'missing' || key === 'alerts') return r[key];
        if (key === 'period') return Number(r.period) || 0;
        return String(r[key] || '').toLowerCase();
    },

    renderStudents: async function(d, panel, token) {
        const bar = this.el('div', 'course-toolbar');
        const lab = this.el('label', 'course-search');
        lab.appendChild(this.el('span', 'card__label', 'Find a student'));
        const input = this.el('input', 'form-input');
        input.type = 'search';
        input.id = 'course-student-search';
        input.value = this.query;
        input.autocomplete = 'off';
        lab.appendChild(input);
        const actions = this.el('div', 'page-header__actions');
        actions.append(
            this.btn('Import roster (CSV)', 'btn btn--secondary', () => document.getElementById('csv-file-input').click(), { id: 'course-import-roster' }),
            this.btn('Add student', 'btn btn--primary', () => this.addStudent(d), { id: 'course-add-student' })
        );
        bar.append(lab, actions);
        panel.appendChild(bar);
        if (!d.students.length) {
            this.empty(panel, 'No students in this course yet.', 'Import roster (CSV)', () => document.getElementById('csv-file-input').click());
            return;
        }
        const rows = await this.studentRows(d);
        if (token !== this._token) return;
        const wrap = this.el('div', 'course-table-wrap');
        const table = this.el('table', 'course-table');
        table.id = 'course-students-table';
        const thead = this.el('thead');
        const tr = this.el('tr');
        this.COLUMNS.forEach(([key, label]) => {
            const th = this.el('th');
            th.scope = 'col';
            th.setAttribute('aria-sort', this.sort.key === key ? this.sort.dir : 'none');
            const b = this.btn(label, 'course-sort', () => {
                this.sort = { key, dir: this.sort.key === key && this.sort.dir === 'ascending' ? 'descending' : 'ascending' };
                this.render();
            }, { 'data-sort': key });
            th.appendChild(b);
            tr.appendChild(th);
        });
        thead.appendChild(tr);
        table.appendChild(thead);
        const tbody = this.el('tbody');
        const q = this.query.trim().toLowerCase();
        let shown = rows.filter(r => !q || r.name.toLowerCase().includes(q) || String(r.student.anonId || '').toLowerCase().includes(q));
        const { key, dir } = this.sort;
        shown = shown.slice().sort((a, b) => {
            const x = this.sortValue(a, key), y = this.sortValue(b, key);
            const c = x < y ? -1 : x > y ? 1 : sortByStudentName(a.student, b.student);
            return dir === 'descending' ? -c : c;
        });
        shown.forEach(r => {
            const row = this.el('tr', 'course-table__row');
            row.dataset.studentId = r.student.id;
            const name = this.el('td');
            const open = this.btn('', 'course-student', () => window.viewStudent(r.student.id), { 'aria-label': `Open ${r.name}` });
            open.append(this.el('span', 'course-initial', r.name.charAt(0).toUpperCase()), this.el('span', '', r.name));
            name.appendChild(open);
            // Beta B33 (i467) meeting B15: the quick-look opener is a separate 44 px button on F1's rows (the row's tap still opens the student page)
            if (typeof quickLook !== 'undefined') { name.insertAdjacentHTML('beforeend', quickLook.buttonHtml(r.student)); quickLook.wire(name); }
            row.appendChild(name);
            const cell = (t, k) => { const c = this.el('td', 'course-num', t); c.dataset.col = k; return c; };
            row.append(cell(r.period ? `P${r.period}` : '', 'period'), cell(r.team, 'team'),
                cell(r.attendance.total ? `${r.attendance.pct}%` : '—', 'attendance'),
                cell(r.eng == null ? '—' : String(r.eng), 'eng'), cell(r.prof == null ? '—' : String(r.prof), 'prof'),
                cell(String(r.missing), 'missing'), cell(String(r.alerts), 'alerts'));
            row.addEventListener('click', e => { if (!e.target.closest('button')) window.viewStudent(r.student.id); });
            tbody.appendChild(row);
        });
        table.appendChild(tbody);
        wrap.appendChild(table);
        panel.appendChild(wrap);
        panel.appendChild(this.el('p', 'card__label', `Showing ${shown.length} of ${rows.length} · tap a column name to sort · tap a student for their page`));
        input.addEventListener('input', () => {
            this.query = input.value;
            const pos = input.selectionStart;
            this.render().then(() => { const f = document.getElementById('course-student-search'); if (f) { f.focus(); try { f.setSelectionRange(pos, pos); } catch (e) { /* search fields */ } } });
        });
    },

    // Add student: today's student form, with this course chosen (the form takes a class, not a period)
    addStudent: async function(d) {
        await modals.showAddStudent();
        const sel = document.getElementById('student-class-id');
        if (sel && d && d.cls) sel.value = String(d.cls.id);
    },

    // ---------- F2: Teams ----------
    renderTeams: async function(d, panel, token) {
        const bar = this.el('div', 'course-toolbar');
        bar.appendChild(this.el('p', 'course-toolbar__title', `Teams in ${d.cls.name}`));
        const actions = this.el('div', 'page-header__actions');
        const change = this.btn('Change members', 'btn btn--secondary', () => this.toggleMenu('course-change-menu', change), { id: 'course-change-members', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': 'course-change-menu' });
        const build = this.btn('Build new teams', 'btn btn--primary', () => this.toggleMenu('course-build-menu', build), { id: 'course-build-teams', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': 'course-build-menu' });
        actions.append(change, build);
        bar.appendChild(actions);
        panel.appendChild(bar);
        // Build new teams: the team builder (i460) and today's + Create Team
        const buildMenu = this.el('div', 'course-menu');
        buildMenu.id = 'course-build-menu';
        buildMenu.hidden = true;
        buildMenu.setAttribute('role', 'group');
        buildMenu.setAttribute('aria-label', 'Build new teams');
        const onePeriod = this.period !== 'all' ? this.period : (d.periods.length === 1 ? d.periods[0] : null);
        const suggest = this.btn(onePeriod ? 'Suggest teams' : 'Suggest teams (choose a period first)', 'btn btn--secondary', () => this.suggestTeams(onePeriod), { id: 'course-suggest-teams' });
        if (!onePeriod) suggest.disabled = true;
        buildMenu.append(suggest, this.btn('Add one team', 'btn btn--secondary', () => { this.closeMenus(); modals.showAddTeam().then(() => { const s = document.getElementById('team-class-id'); if (s) s.value = String(d.cls.id); }); }, { id: 'course-add-team' }));
        panel.appendChild(buildMenu);
        const changeMenu = this.el('div', 'course-menu');
        changeMenu.id = 'course-change-menu';
        changeMenu.hidden = true;
        changeMenu.setAttribute('role', 'group');
        changeMenu.setAttribute('aria-label', 'Choose the team');
        d.teams.forEach(t => changeMenu.appendChild(this.btn(t.name, 'btn btn--secondary', () => { this.closeMenus(); modals.showEditTeam(t.id); }, { 'data-team-id': t.id })));
        panel.appendChild(changeMenu);
        if (d.teams.length === 1) { change.removeAttribute('aria-haspopup'); change.removeAttribute('aria-expanded'); change.removeAttribute('aria-controls'); }
        if (!d.teams.length) change.disabled = true;
        if (!d.teams.length) {
            this.empty(panel, 'No teams in this course yet.', 'Build new teams', () => this.toggleMenu('course-build-menu', build));
            return;
        }
        const status = await this.teamStatus(d);
        if (token !== this._token) return;
        const members = await db.teamMembers.toArray();
        const students = new Map(excludeDeleted(await db.students.toArray()).map(s => [s.id, s]));
        const grid = this.el('div', 'course-team-grid');
        d.teams.forEach(t => {
            const s = status.get(t.id);
            const c = this.btn('', 'card course-team', () => this.openTeam(t.id), { 'data-team-id': t.id });
            const head = this.el('span', 'course-team__head');
            head.append(this.el('span', 'course-row__title', t.name));
            if (t.period) head.appendChild(this.el('span', 'badge', `P${t.period}`));
            c.appendChild(head);
            const st = s && s.st;
            c.appendChild(this.el('span', 'course-row__meta', st && st.m ? `CP ${st.n} of ${st.m}` : (d.current ? 'No checkpoints' : 'No assignment right now')));
            if (s) c.appendChild(this.flagChip(s.flag));
            const list = this.el('span', 'course-team__members');
            const mine = members.filter(m => m.teamId === t.id && !m.deletedAt).map(m => students.get(m.studentId)).filter(Boolean).sort(sortByStudentName);
            if (!mine.length) list.appendChild(this.el('span', 'card__label', 'No members'));
            mine.forEach(m => list.appendChild(this.el('span', 'course-team__member', this.nameOf(m))));
            c.appendChild(list);
            if (d.current) c.setAttribute('aria-label', `${t.name}${t.period ? ', period ' + t.period : ''}, ${st && st.m ? 'checkpoint ' + st.n + ' of ' + st.m : ''}, ${s ? s.flag.text : ''}. Open the team page`);
            grid.appendChild(c);
        });
        panel.appendChild(grid);
    },

    toggleMenu: function(id, opener) {
        const teams = document.querySelectorAll('#course-change-menu [data-team-id]');
        if (id === 'course-change-menu' && teams.length === 1) { teams[0].click(); return; }
        const m = document.getElementById(id);
        if (!m) return;
        const open = m.hidden;
        this.closeMenus();
        m.hidden = !open;
        if (opener && opener.hasAttribute('aria-expanded')) opener.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) { const f = m.querySelector('button:not([disabled]), select'); if (f) f.focus(); }
    },

    closeMenus: function() {
        document.querySelectorAll('#page-course .course-menu').forEach(m => { m.hidden = true; });
        document.querySelectorAll('#page-course [aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    },

    // The team builder reads the header's period (as from today's Teams page): set it to this one, then open it
    suggestTeams: async function(period) {
        this.closeMenus();
        if (!period) return;
        const sel = document.getElementById('period-select');
        if (sel) {
            if (![...sel.options].some(o => o.value === String(period))) { const o = document.createElement('option'); o.value = String(period); o.textContent = `Period ${period}`; sel.appendChild(o); }
            sel.value = String(period);
        }
        await teamBuilder.open();
    },

    // The team page: today's team detail page, through its own route (router.navigate('team-detail', id))
    openTeam: function(teamId) {
        router.navigate('team-detail', teamId);
    },

    // ---------- F3: Assignments ----------
    FILTERS: [['all', 'All'], ['now', 'Now'], ['coming', 'Coming up'], ['done', 'Done']],

    renderAssignments: async function(d, panel, token) {
        const bar = this.el('div', 'course-toolbar');
        const sw = this.el('div', 'filter-switch course-filter');
        sw.setAttribute('role', 'group');
        sw.setAttribute('aria-label', 'Which assignments');
        this.FILTERS.forEach(([v, text]) => {
            const b = this.btn(text, '', () => { this.assignFilter = v; this.render(); }, { 'aria-pressed': this.assignFilter === v ? 'true' : 'false', 'data-filter': v });
            if (this.assignFilter === v) b.classList.add('active');
            sw.appendChild(b);
        });
        const actions = this.el('div', 'page-header__actions');
        actions.append(
            this.btn('Import a contract guide', 'btn btn--secondary', () => this.openGuideImport(), { id: 'course-import-guide' }),
            this.btn('New assignment', 'btn btn--primary', () => modals.openFullEdit(null), { id: 'course-new-assignment' })
        );
        bar.append(sw, actions);
        panel.appendChild(bar);
        const all = d.activities.filter(a => a.startDate && a.endDate);
        if (!all.length) { this.empty(panel, 'No assignments in this course yet.', 'New assignment', () => modals.openFullEdit(null)); return; }
        const list = all.filter(a => this.assignFilter === 'all' || courseData.statusOf(a, d.today) === this.assignFilter)
            .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || String(a.name).localeCompare(String(b.name)));
        if (!list.length) { panel.appendChild(this.el('p', 'card__label course-empty__text', 'No assignments here.')); return; }
        const cps = await db.checkpoints.toArray();
        const niDays = await getActiveNonInstructionalDays();
        if (token !== this._token) return;
        const box = this.el('div', 'course-list');
        box.id = 'course-assignments';
        list.forEach(a => box.appendChild(this.assignmentRow(a, d, cps, niDays)));
        panel.appendChild(box);
    },

    STATUS_WORDS: { now: 'Now', coming: 'Coming up', done: 'Done' },

    hubWords: function(a) {
        return a.lastHubSync ? 'Hub: synced ' + this.shortDate(formatDateString(new Date(a.lastHubSync))) + (betaCopy.isBeta() ? ' in your live app' : '') : 'Hub: not synced yet';
    },

    assignmentRow: function(a, d, cps, niDays) {
        const row = this.el('div', 'course-assignment');
        row.dataset.activityId = a.id;
        const status = courseData.statusOf(a, d.today);
        const open = this.btn('', 'course-assignment__open', () => pages.activityDetail.open(a.id), { 'aria-label': `Open ${a.name}` });
        const n = cps.filter(c => c.activityId === a.id && !c.deletedAt).length;
        const pos = status === 'now' ? getSchoolDayPosition(d.today, a.startDate, a.endDate, niDays) : null;
        const parts = [`${this.shortDate(a.startDate)} to ${this.shortDate(a.endDate)}`];
        if (pos) parts.push(`Day ${pos.currentDay} of ${pos.totalDays}`);
        parts.push(`${n} ${n === 1 ? 'checkpoint' : 'checkpoints'}`);
        open.append(this.el('span', 'course-row__title', a.name), this.el('span', 'course-row__meta', parts.join(' · ')));
        const chips = this.el('span', 'course-chips');
        chips.append(this.el('span', 'badge' + (status === 'now' ? ' badge--info' : ''), this.STATUS_WORDS[status] || ''));
        const hub = this.el('span', 'badge', this.hubWords(a));
        hub.dataset.chip = 'hub';
        const cr = this.el('span', 'badge', behindList.hasClassroomLinks(a) ? 'Classroom: linked' : 'Classroom: not linked');
        cr.dataset.chip = 'classroom';
        chips.append(hub, cr);
        open.appendChild(chips);
        row.appendChild(open);
        // Today's card buttons, kept in "More for <assignment>" until G1 and G4 hold them (B18, B19)
        const menuId = `course-more-${a.id}`;
        const more = this.btn('More', 'btn btn--secondary course-more', null, { 'aria-label': `More for ${a.name}`, 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': menuId });
        more.addEventListener('click', () => this.toggleMenu(menuId, more));
        row.appendChild(more);
        const m = this.el('div', 'course-menu course-menu--row');
        m.id = menuId;
        m.hidden = true;
        m.setAttribute('role', 'group');
        m.setAttribute('aria-label', `More for ${a.name}`);
        const item = (text, fn, interim, cls) => { const b = this.btn(text, cls || 'btn btn--secondary', () => { this.closeMenus(); fn(b); }, { 'data-interim': interim }); m.appendChild(b); return b; };
        item('Mark Checkpoints', () => state.updateCurrentPage('checkpoint'), 'B18').dataset.action = 'checkpoints';
        item('Full Edit', () => modals.openFullEdit(a.id), 'B19').dataset.action = 'full-edit';
        if (appStorage.local.getItem('webhook_wildcat')) item('Sync to Hub', b => hubSync.syncFromCard(a.id, b), 'B18').dataset.action = 'hub';
        const behind = this.el('label', 'course-menu__field');
        behind.dataset.interim = 'B19';
        behind.appendChild(this.el('span', 'card__label', 'Behind list'));
        const sel = this.el('select', 'form-select');
        sel.dataset.action = 'behind';
        behindList.MODES.forEach(mo => { const o = this.el('option', '', behindList.MODE_LABELS[mo]); o.value = mo; if (behindList.modeOf(a) === mo) o.selected = true; sel.appendChild(o); });
        sel.addEventListener('change', async () => { await pages.activities.setBehindListMode(a.id, sel.value); this.render(); });
        behind.appendChild(sel);
        m.appendChild(behind);
        item('Delete', () => pages.activities.deleteActivity(a.id), 'B19', 'btn btn--danger').dataset.action = 'delete';
        row.appendChild(m);
        return row;
    },

    // Import a contract guide: today's Settings card itself (paste box, Import from Paste, Import from File),
    // moved into a sheet while it is open and put back when it closes, so nothing about it changes
    openGuideImport: function() {
        const cardEl = document.getElementById('import-contract-json') && document.getElementById('import-contract-json').closest('.card');
        const slot = document.getElementById('course-guide-slot');
        if (!cardEl || !slot) return;
        if (!this._guideHome) this._guideHome = { parent: cardEl.parentNode, next: cardEl.nextSibling };
        slot.appendChild(cardEl);
        ui.showModal('modal-course-guide');
    },

    closeGuideImport: function() {
        ui.hideModal('modal-course-guide');
    },

    // However the sheet closes (Done, ×, Escape), the card goes back to Settings
    returnGuideCard: function() {
        const cardEl = document.getElementById('import-contract-json') && document.getElementById('import-contract-json').closest('.card');
        const slot = document.getElementById('course-guide-slot');
        if (cardEl && this._guideHome && slot && slot.contains(cardEl)) {
            this._guideHome.parent.insertBefore(cardEl, this._guideHome.next);
            this.refreshIfShown();
        }
    },

    // ---------- Skills (B16's F4; interim) ----------
    renderSkills: async function(d, panel) {
        const c = this.card('Skills', 'course-skills-interim');
        c.appendChild(this.el('p', 'card__label', 'The skills grid for this course opens on the Skills page until this tab is built.'));
        c.appendChild(this.btn('Open the Student Skills grid', 'btn btn--secondary', () => this.openSkillsGrid(d.cls.id), { 'data-interim': 'B16', id: 'course-open-skills' }));
        panel.appendChild(c);
    },

    openSkillsGrid: function(classId) {
        pages.skills.matrixClassFilter = Number(classId);
        pages.skills.currentTab = 'matrix';
        router.navigate('skills');
        document.querySelectorAll('#page-skills .tab-btn').forEach(b => b.classList.toggle('active', /Student Skills/.test(b.textContent)));
    },

    init: function() {
        const tabs = document.getElementById('course-tabs');
        if (!tabs) return;
        tabs.addEventListener('click', e => { const b = e.target.closest('[role="tab"]'); if (b) this.setTab(b.dataset.tab); });
        tabs.addEventListener('keydown', e => {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            const list = this.TABS.map(t => t[0]);
            const i = list.indexOf(this.tab) + (e.key === 'ArrowRight' ? 1 : -1);
            this.setTab(list[(i + list.length) % list.length]);
            setTimeout(() => { const b = tabs.querySelector('[aria-selected="true"]'); if (b) b.focus(); }, 0);
        });
        // The assignment view's Back (index.html): the Assignments tab of that assignment's course
        const back = document.getElementById('activity-detail-back');
        if (back) back.addEventListener('click', async () => {
            const a = state.selectedActivity != null ? await db.activities.get(state.selectedActivity) : null;
            this.openFor(a ? a.classId : null, 'assignments');
        });
        const close = document.getElementById('course-guide-close');
        if (close) close.addEventListener('click', () => this.closeGuideImport());
        const done = document.getElementById('course-guide-done');
        if (done) done.addEventListener('click', () => this.closeGuideImport());
        const sheet = document.getElementById('modal-course-guide');
        if (sheet) new MutationObserver(() => { if (sheet.classList.contains('hidden')) this.returnGuideCard(); }).observe(sheet, { attributes: true, attributeFilter: ['class'] });
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && this.isShown()) this.closeMenus(); });
    }
};

// The one entry point, by name
window.openCoursePage = (classId, opts) => pages.course.open(classId, opts);
