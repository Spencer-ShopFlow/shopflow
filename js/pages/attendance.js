// ----------------------------------------
// ATTENDANCE PAGE
// Beta B12 (item i597; i438's app half): board E1, Take attendance. Each tap saves that student's
// attendance row at once (the same table and fields as before; no new table, index or Dexie version).
// There is no Save button and nothing is ever unsaved. Absence emails for a class period still go out
// at End class's absence step (unchanged); the Wildcat drop-ins' remove (x) and no-show email step live
// on home's Wildcat sheet (#modal-wildcat). No inline handlers: every control is wired here.
// ----------------------------------------
pages.attendance = {
    _shownPeriod: null,
    _shownDate: null,
    _bellPeriod: null,       // the period the bell (or the default-period setting) gives; "Back to now" returns here
    _wired: false,
    _rows: new Map(),        // studentId -> the saved attendance row on screen (period and date shown)
    _tiles: new Map(),       // studentId -> { student, kind: 'enrolled' | 'other', permanent }
    _chain: Promise.resolve(),
    _wildcatTouched: false,  // a Wildcat drop-in mark changed today since the no-show step last ran
    _failed: null,           // the last write that failed: { sid, status, period, date }
    _renderToken: 0,
    VIEW_KEY: 'attendance-view',
    STATUS_WORDS: { present: 'Present', absent: 'Absent', late: 'Late', unmarked: 'Not marked' },

    // Row #95: each tap saves, so there are never unsaved marks. Kept (always false) because the update
    // bar (row #22) and the router still ask.
    hasUnsavedChanges: function() {
        return false;
    },

    confirmDiscard: function() {
        return true;
    },

    // Helper to keep date fetching DRY
    getToday: function() {
        return getTodayString();
    },

    // Helper to securely handle the Webhook URL without GitHub seeing it
    getGoogleScriptUrl: function() {
        // Check automations are enabled before returning the URL
        const automationsEnabled = appStorage.local.getItem('automations-enabled') === 'true';
        if (!automationsEnabled) return null;

        let url = appStorage.local.getItem('webhook_wildcat');
        if (!url) {
            ui.showToast('Missing Webhook URL — add it in Settings → Email Automations.', 'error');
            return null;
        }
        return url;
    },

    periodSelect: function() { return document.getElementById('attendance-period'); },
    dateInput: function() { return document.getElementById('attendance-date'); },

    shownPeriod: function() {
        const sel = this.periodSelect();
        return sel ? sel.value : '';
    },

    shownDate: function() {
        const d = this.dateInput();
        if (d && !d.value) d.value = this.getToday();
        return d ? d.value : this.getToday();
    },

    // The bell's class period now, else the default period for Attendance (row #284)
    nowPeriod: async function() {
        await pages.dashboard.updateCurrentPeriod();
        if (state.currentPeriod && state.currentPeriod !== 'wildcat') return String(state.currentPeriod);
        const def = await db.settings.get('default-period');
        return def && def.value ? String(def.value) : '';
    },

    init: async function() {
        this.wire();
        this.dateInput().value = this.getToday();
        this._bellPeriod = await this.nowPeriod();
        if (this._bellPeriod) this.periodSelect().value = this._bellPeriod;
        // Beta B30 (i453, i454): home's Start button and "Before you go" open this page for one period, once;
        // otherwise the bell (B12's nowPeriod) decides
        if (this._openPeriod) {
            const sel = this.periodSelect();
            if (sel && [...sel.options].some(o => o.value === this._openPeriod)) sel.value = this._openPeriod;
            this._openPeriod = null;
        }
        await this.render();
    },

    // ---- wiring (once) ----
    wire: function() {
        if (this._wired) return;
        this._wired = true;
        const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
        on('attendance-period', 'change', () => { this.leaving(); this.render(); });
        on('attendance-date', 'change', () => { this.leaving(); this.render(); });
        on('attendance-period-btn', 'click', () => ui.showModal('modal-attendance-period'));
        on('attendance-period-done', 'click', () => ui.hideModal('modal-attendance-period'));
        on('attendance-period-close', 'click', () => ui.hideModal('modal-attendance-period'));
        on('attendance-date-chip', 'click', () => ui.showModal('modal-attendance-date'));
        on('attendance-date-done', 'click', () => ui.hideModal('modal-attendance-date'));
        on('attendance-date-close', 'click', () => ui.hideModal('modal-attendance-date'));
        on('attendance-date-today', 'click', () => { ui.hideModal('modal-attendance-date'); this.backToToday(); });
        on('attendance-back-today', 'click', () => this.backToToday());
        on('attendance-back-now', 'click', () => this.backToNow());
        on('attendance-view-team', 'click', () => this.setView('team'));
        on('attendance-view-az', 'click', () => this.setView('az'));
        on('attendance-mark-rest', 'click', () => this.markRestPresent());
        on('attendance-more-btn', 'click', () => this.openMore());
        on('attendance-more-close', 'click', () => ui.hideModal('modal-attendance-more'));
        on('attendance-more-cancel', 'click', () => ui.hideModal('modal-attendance-more'));
        on('attendance-export-daily', 'click', () => { ui.hideModal('modal-attendance-more'); exportManager.prompt((ferpa) => this.exportAttendanceCSV('daily', ferpa)); });
        on('attendance-export-summary', 'click', () => { ui.hideModal('modal-attendance-more'); exportManager.prompt((ferpa) => this.exportAttendanceCSV('summary', ferpa)); });
        on('attendance-clear-today', 'click', () => this.askClear());
        on('attendance-clear-cancel', 'click', () => ui.hideModal('modal-attendance-clear'));
        on('attendance-clear-close', 'click', () => ui.hideModal('modal-attendance-clear'));
        on('attendance-clear-confirm', 'click', () => this.clearPeriodToday());
        on('attendance-retry', 'click', () => this.retryFailed());
        on('attendance-open-wildcat', 'click', () => { if (typeof homeView !== 'undefined') homeView.showWildcat(); });
        // Tiles are drawn often; one listener on each list
        ['attendance-student-list', 'attendance-others-list'].forEach(id => on(id, 'click', e => {
            const tile = e.target.closest('.att-tile');
            if (!tile || (tile._gestureState && tile._gestureState.swipeOccurred)) return;
            this.tap(tile.dataset.studentId);
        }));
        // Leaving the page or the app: the Wildcat no-show step runs as Save ran it (B12-1, section 4.3)
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.leaving(); });
    },

    onPage: function() {
        const el = document.getElementById('page-attendance');
        return !!el && !el.classList.contains('hidden');
    },

    // ---- the header: period, date chip, Back to now / Back to today ----
    renderHeader: async function(period, date) {
        const btn = document.getElementById('attendance-period-btn');
        const shade = document.getElementById('attendance-shade');
        const cls = (period && period !== 'wildcat' && typeof homeView !== 'undefined') ? await homeView.classFor(period) : null;
        const flex = state.flexPeriodName || 'Wildcat';
        if (btn) {
            btn.textContent = !period ? 'Choose a period' : period === 'wildcat' ? flex : `Period ${period}${cls ? ' · ' + cls.name : ''}`;
            btn.setAttribute('aria-label', `${btn.textContent}. Choose another period`);
        }
        if (shade) { shade.style.background = cls ? courseShade(cls) : 'var(--line-strong)'; }
        const isToday = date === this.getToday();
        const chip = document.getElementById('attendance-date-chip');
        if (chip) {
            chip.textContent = isToday ? 'Today' : this.dayLabel(date);
            chip.classList.toggle('att-date-chip--other', !isToday);
            chip.setAttribute('aria-label', `${isToday ? 'Today' : this.dayLabel(date)}. Take or fix attendance for another day`);
        }
        const backToday = document.getElementById('attendance-back-today');
        if (backToday) backToday.hidden = isToday;
        const backNow = document.getElementById('attendance-back-now');
        if (backNow) backNow.hidden = !this._bellPeriod || String(period) === String(this._bellPeriod);
        const clear = document.getElementById('attendance-clear-today');
        if (clear) clear.hidden = !isToday || !period;
    },

    dayLabel: function(date) {
        const d = new Date(date + 'T12:00:00');
        return isNaN(d.getTime()) ? String(date) : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    },

    backToToday: async function() {
        this.leaving();
        this.dateInput().value = this.getToday();
        await this.render();
    },

    backToNow: async function() {
        this.leaving();
        this._bellPeriod = await this.nowPeriod();
        if (this._bellPeriod) this.periodSelect().value = this._bellPeriod;
        this.dateInput().value = this.getToday();
        await this.render();
    },

    view: function() {
        if (this._view) return this._view;
        let v = null;
        try { v = appStorage.local.getItem(this.VIEW_KEY); } catch (e) { v = null; }
        return v === 'az' ? 'az' : 'team';
    },

    setView: function(v) {
        this._view = v === 'az' ? 'az' : 'team';
        try { appStorage.local.setItem(this.VIEW_KEY, this._view); } catch (e) { /* this visit only */ }
        return this.render();
    },

    // Privacy mode (s920, row #35): the student's id in place of the name; counts stay
    nameOf: function(student) {
        if (privacyMode.isOn()) return student.anonId ? String(student.anonId) : `Student ${student.id}`;
        return displayName(student);
    },

    // ---- the page ----
    render: async function() {
        this.wire();
        const token = ++this._renderToken;
        const studentList = document.getElementById('attendance-student-list');
        const selectedPeriod = this.shownPeriod();
        const selectedDate = this.shownDate();
        this._shownPeriod = selectedPeriod;
        this._shownDate = selectedDate;
        await this.renderHeader(selectedPeriod, selectedDate);
        if (token !== this._renderToken) return;
        this._rows = new Map();
        this._tiles = new Map();
        this.renderFoot(selectedPeriod, selectedDate);

        if (!selectedPeriod) {
            const map = await db.settings.get('period-year-map');
            const anyPeriod = !!(map && map.value && Object.values(map.value).some(v => v != null && v !== ''));
            this.renderEmpty(anyPeriod ? 'Choose a class period to take attendance.' : 'No class periods are set up yet.',
                anyPeriod ? ['period', 'Choose a period'] : ['periods', 'Set up periods']);
            return;
        }

        try {
            // Fetch Database Records
            const allStudents = excludeDeleted(await db.students.toArray());
            if (allStudents.length === 0) {
                this.renderEmpty('No students added yet.', ['students', 'Go to Students'], ['import', 'Import a CSV (Settings, Data)']);
                return;
            }

            const activeYear = await getActiveSchoolYear();
            // i430: an enrollment ended on or before the shown date leaves the list (earlier dates keep it)
            const enrollments = (await db.enrollments
                .filter(e => String(e.period) === String(selectedPeriod) && (e.schoolYear === activeYear || !e.schoolYear) && !enrollmentEnded(e, selectedDate))
                .toArray());
            const enrolledIds = [];
            enrollments.forEach(e => { const sid = String(e.studentId); if (!enrolledIds.includes(sid)) enrolledIds.push(sid); });

            // Wildcat Pre-Processing: create attendance records from wildcatSchedule
            if (selectedPeriod === 'wildcat') await modals.createWildcatAttendanceRecords(selectedDate);
            const records = await db.attendance.filter(r => r.date === selectedDate && String(r.period) === String(selectedPeriod)).toArray();
            if (token !== this._renderToken) return;
            records.forEach(r => this._rows.set(String(r.studentId), r));

            // Wildcat: everyone permanently enrolled, plus anyone with a Wildcat row that day (the drop-ins)
            const expectedIds = new Set(enrolledIds);
            if (selectedPeriod === 'wildcat') records.forEach(r => expectedIds.add(String(r.studentId)));
            const expected = allStudents.filter(s => expectedIds.has(String(s.id))).sort(sortByStudentName);
            const others = allStudents.filter(s => !expectedIds.has(String(s.id))).sort(sortByStudentName);
            expected.forEach(s => this._tiles.set(String(s.id), { student: s, kind: 'enrolled', permanent: enrolledIds.includes(String(s.id)) }));
            others.forEach(s => this._tiles.set(String(s.id), { student: s, kind: 'other', permanent: false }));

            studentList.innerHTML = '';
            if (expected.length === 0) {
                this.renderEmpty(`No students in ${selectedPeriod === 'wildcat' ? (state.flexPeriodName || 'Wildcat') : 'Period ' + selectedPeriod} yet.`, ['students', 'Go to Students']);
            } else {
                const groups = this.view() === 'az' ? [{ name: '', students: expected }] : await this.teamGroups(selectedPeriod, expected);
                if (token !== this._renderToken) return;
                for (const g of groups) {
                    if (g.name) {
                        const h = document.createElement('h3');
                        h.className = 'att-group__title';
                        h.textContent = g.name;
                        studentList.appendChild(h);
                    }
                    const grid = document.createElement('div');
                    grid.className = 'att-grid';
                    g.students.forEach(s => grid.appendChild(this.createTile(s)));
                    studentList.appendChild(grid);
                }
            }
            this.renderOthers(others);
            this.renderCounts();
            this.renderViewSwitch();
            const rest = document.getElementById('attendance-mark-rest');
            if (rest) rest.disabled = expected.length === 0;
        } catch (error) {
            console.error('Error loading attendance:', error);
            studentList.innerHTML = '<p class="att-empty__text">Failed to load students. Check console for details.</p>';
        }
    },

    // By team: today's team membership for this period's class; students with no team last, under "No team"
    teamGroups: async function(period, students) {
        const cls = (period !== 'wildcat' && typeof homeView !== 'undefined') ? await homeView.classFor(period) : null;
        const teams = cls ? await homeView.periodTeams(cls, period) : [];
        const members = (await db.teamMembers.toArray()).filter(m => !m.deletedAt);
        const placed = new Set();
        const groups = [];
        for (const t of teams) {
            const ids = new Set(members.filter(m => m.teamId === t.id).map(m => String(m.studentId)));
            const list = students.filter(s => ids.has(String(s.id)) && !placed.has(String(s.id)));
            list.forEach(s => placed.add(String(s.id)));
            if (list.length) groups.push({ name: t.name, students: list });
        }
        const rest = students.filter(s => !placed.has(String(s.id)));
        if (rest.length) groups.push({ name: groups.length ? 'No team' : '', students: rest });
        return groups;
    },

    renderViewSwitch: function() {
        const v = this.view();
        [['attendance-view-team', 'team'], ['attendance-view-az', 'az']].forEach(([id, key]) => {
            const b = document.getElementById(id);
            if (!b) return;
            b.classList.toggle('active', v === key);
            b.setAttribute('aria-pressed', v === key ? 'true' : 'false');
        });
    },

    renderEmpty: function(text, ...actions) {
        const list = document.getElementById('attendance-student-list');
        list.innerHTML = '';
        const box = document.createElement('div');
        box.className = 'att-empty';
        const p = document.createElement('p');
        p.className = 'att-empty__text';
        p.textContent = text;
        box.appendChild(p);
        actions.forEach(([go, label]) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn btn--secondary att-empty__action';
            b.dataset.go = go;
            b.textContent = label;
            b.addEventListener('click', () => this.emptyAction(go));
            box.appendChild(b);
        });
        list.appendChild(box);
        this.renderOthers([]);
        this.renderCounts();
        const rest = document.getElementById('attendance-mark-rest');
        if (rest) rest.disabled = true;
    },

    // Row #97: the empty states' links, as today's (Students; Settings > Data; set up periods)
    emptyAction: function(go) {
        if (go === 'students') router.navigate('students');
        else if (go === 'period') ui.showModal('modal-attendance-period');
        else if (go === 'import' || go === 'periods') {
            // Settings > Data or Settings > Classes (today's links looked for a [data-tab] that no tab has)
            router.navigate('settings');
            const tabName = go === 'import' ? 'data' : 'classes';
            const tab = [...document.querySelectorAll('#page-settings .tabs .tab-btn')].find(b => (b.getAttribute('onclick') || '').includes(`'${tabName}'`));
            if (tab) pages.settings.setTab(tabName, tab);
        }
    },

    statusOf: function(sid) {
        const r = this._rows.get(String(sid));
        return r ? (r.status || 'unmarked') : 'unmarked';
    },

    chipText: function(row) {
        const status = row ? (row.status || 'unmarked') : 'unmarked';
        if (status === 'late' && row && row.lateTime) {
            const t = new Date(row.lateTime);
            if (!isNaN(t.getTime())) return `Late · ${t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/, '')}`;
        }
        return this.STATUS_WORDS[status] || 'Not marked';
    },

    createTile: function(student, small) {
        const sid = String(student.id);
        const info = this._tiles.get(sid) || {};
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'att-tile' + (small ? ' att-tile--other' : '');
        tile.dataset.studentId = sid;
        const ini = document.createElement('span');
        ini.className = 'att-tile__initial';
        ini.setAttribute('aria-hidden', 'true');
        const name = document.createElement('span');
        name.className = 'att-tile__name';
        const chip = document.createElement('span');
        chip.className = 'att-chip';
        tile.append(ini, name, chip);
        if (this._shownPeriod === 'wildcat' && info.kind === 'enrolled' && !info.permanent) {
            const tag = document.createElement('span');
            tag.className = 'att-tile__tag';
            tag.textContent = 'Drop-in';
            tile.appendChild(tag);
        }
        this.paintTile(tile, student);
        // Swipe (touch only, as before): right for Late, left for Absent
        gestures.makeSwipeable(tile, {
            onSwipeRight: () => this.mark(sid, 'late'),
            onSwipeLeft: () => this.mark(sid, 'absent'),
            rightColor: 'var(--color-warning)',
            leftColor: 'var(--color-error)',
            rightIcon: icon('clock'),
            leftIcon: '✗'
        });
        return tile;
    },

    paintTile: function(tile, student) {
        const sid = tile.dataset.studentId;
        const row = this._rows.get(sid) || null;
        const status = row ? (row.status || 'unmarked') : 'unmarked';
        const shown = this.nameOf(student);
        tile.dataset.status = status;
        tile.className = tile.className.replace(/\batt-tile--(present|absent|late|unmarked)\b/g, '').replace(/\s+/g, ' ').trim() + ` att-tile--${status}`;
        const ini = tile.querySelector('.att-tile__initial');
        if (ini) ini.textContent = (shown || '?').trim().charAt(0).toUpperCase();
        const name = tile.querySelector('.att-tile__name');
        if (name) name.textContent = shown;
        const chip = tile.querySelector('.att-chip');
        if (chip) { chip.className = `att-chip att-chip--${status}`; chip.textContent = this.chipText(row); }
        tile.setAttribute('aria-label', `${shown}, ${this.chipText(row)}. Tap to change.`);
    },

    repaint: function(sid) {
        const info = this._tiles.get(String(sid));
        const tile = document.querySelector(`#page-attendance .att-tile[data-student-id="${String(sid)}"]`);
        if (info && tile) this.paintTile(tile, info.student);
        this.renderCounts();
    },

    // Not marked, others (students not in this period; today's drop-in cycle), folded under the grid
    renderOthers: function(others) {
        const box = document.getElementById('attendance-others');
        const list = document.getElementById('attendance-others-list');
        const count = document.getElementById('attendance-others-count');
        if (!box || !list) return;
        list.innerHTML = '';
        box.hidden = !others.length;
        if (count) count.textContent = String(others.length);
        const grid = document.createElement('div');
        grid.className = 'att-grid att-grid--others';
        others.forEach(s => grid.appendChild(this.createTile(s, true)));
        list.appendChild(grid);
    },

    counts: function() {
        const c = { present: 0, absent: 0, late: 0, unmarked: 0 };
        for (const [sid, info] of this._tiles) {
            if (info.kind !== 'enrolled') continue;
            const s = this.statusOf(sid);
            c[s in c ? s : 'unmarked']++;
        }
        return c;
    },

    renderCounts: function() {
        const c = this.counts();
        document.querySelectorAll('#attendance-counts [data-count]').forEach(t => {
            const n = t.querySelector('.stat-tile__number');
            if (n) n.textContent = String(c[t.dataset.count] || 0);
        });
    },

    // ---- the status bar: "Saved <time>" after each write; a failed write says so with Try again ----
    renderFoot: function(period, date) {
        const wild = document.getElementById('attendance-open-wildcat');
        if (wild) wild.hidden = !(period === 'wildcat' && date === this.getToday());
        if (!this._failed) this.setStatusLine(this._lastSaved ? `Saved ${this._lastSaved}` : 'Each tap saves', 'ok');
    },

    setStatusLine: function(text, kind) {
        const line = document.getElementById('attendance-status');
        const t = document.getElementById('attendance-status-text');
        const retry = document.getElementById('attendance-retry');
        if (line) line.dataset.kind = kind;
        if (t) t.textContent = text;
        if (retry) retry.hidden = kind !== 'warn';
    },

    // ---- the cycle (row #94) ----
    // Class period: Not marked -> Present -> Absent -> Late -> Present (today's order; a student with no
    // mark used to show Present by default, and now shows Not marked until a tap or "Mark the rest present").
    // Wildcat: today's Not marked -> Present -> Absent -> Late -> Not marked. Students not in this period:
    // today's Not marked -> Present -> Late -> Not marked (Absent -> Not marked).
    nextStatus: function(sid, current) {
        const info = this._tiles.get(String(sid)) || {};
        let cycle;
        if (this._shownPeriod === 'wildcat') cycle = { unmarked: 'present', present: 'absent', absent: 'late', late: 'unmarked' };
        else if (info.kind === 'enrolled') cycle = { present: 'absent', absent: 'late', late: 'present', unmarked: 'present' };
        else cycle = { unmarked: 'present', present: 'late', late: 'unmarked', absent: 'unmarked' };
        return cycle[current] || 'present';
    },

    // One tap: queued behind any write still running, so two quick taps cycle twice, in order
    tap: function(sid) {
        return this.enqueue(async () => {
            const next = this.nextStatus(sid, this.statusOf(sid));
            await this.writeMark(String(sid), next, this._shownPeriod, this._shownDate);
        });
    },

    cycleStatus: function(studentId) {
        return this.tap(studentId);
    },

    // Swipe, and the tests: set one student's status (one write)
    mark: function(sid, status) {
        return this.enqueue(() => this.writeMark(String(sid), status, this._shownPeriod, this._shownDate));
    },

    setStatus: function(studentId, newStatus) {
        return this.mark(studentId, newStatus);
    },

    enqueue: function(fn) {
        const run = this._chain.then(fn, fn);
        this._chain = run.catch(() => {});
        return run;
    },

    // Writes one student's row in today's attendance table and fields; returns true when saved
    writeMark: async function(sid, status, period, date) {
        if (!period || !date) return false;
        const ts = new Date().toISOString();
        const isWildcat = String(period) === 'wildcat';
        const prev = this._rows.get(sid) || null;
        let saved = null, removedNotified = null;
        try {
            // 3-16: the row and its Wildcat schedule status change together, or not at all
            await saveTogether(['attendance', 'wildcatSchedule'], async () => {
                const existing = await db.attendance.where('[studentId+date+period]').equals([sid, date, String(period)]).first();
                if (status === 'unmarked') {
                    if (existing) {
                        if (isWildcat) removedNotified = ('absenceNotified' in existing) ? existing.absenceNotified : (existing.status === 'absent' ? 'legacy' : null);
                        await db.attendance.delete(existing.id);
                    }
                    saved = null;
                } else {
                    const data = { status, lateTime: status === 'late' ? ts : null, updatedAt: ts };
                    // A Wildcat absence the app has not emailed yet says so, so the no-show step sends it
                    // (a row with no field and status absent is read as "already emailed", as before)
                    if (isWildcat && status === 'absent' && (!existing || (existing.status !== 'absent' && !('absenceNotified' in existing)))) data.absenceNotified = null;
                    if (existing) {
                        await db.attendance.update(existing.id, data);
                        saved = Object.assign({}, existing, data);
                    } else {
                        const row = { studentId: sid, date, period, createdAt: ts, ...data };
                        row.id = await db.attendance.add(row);
                        saved = row;
                    }
                }
                // Wildcat sign-ups follow the mark, as Save did (showed up / no-show)
                if (isWildcat && status !== 'unmarked') {
                    const scheduled = await db.wildcatSchedule.where('targetDate').equals(date)
                        .filter(r => String(r.studentId) === sid && ['attendance-created', 'emailed', 'showed', 'noshow'].includes(r.status)).toArray();
                    for (const r of scheduled) await db.wildcatSchedule.update(r.id, { status: status === 'absent' ? 'noshow' : 'showed', updatedAt: ts });
                }
            });
        } catch (error) {
            console.error('Attendance mark not saved:', error);
            this._failed = { sid, status, period, date };
            this.setStatusLine("Couldn't save the last mark. The tile shows what is saved.", 'warn');
            this.repaint(sid);
            return false;
        }
        if (String(period) === String(this._shownPeriod) && date === this._shownDate) {
            if (saved) this._rows.set(sid, saved); else this._rows.delete(sid);
            this.repaint(sid);
        }
        this._failed = null;
        this._lastSaved = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        this.setStatusLine(`Saved ${this._lastSaved}`, 'ok');
        logAction('attendance-change', 'student', sid, `${period} ${date}: → ${status}`);
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        const info = this._tiles.get(sid) || {};
        if (isWildcat && date === this.getToday() && !info.permanent) {
            this._wildcatTouched = true;
            // A queued no-show email for a student taken off the list is cancelled now (Save did it)
            if (status === 'unmarked' && removedNotified && removedNotified !== 'sent') this.cancelWildcatEmail(sid, date);
        }
        if (typeof attendanceEmails !== 'undefined') await attendanceEmails.onMark({ studentId: sid, period: String(period), date, before: prev ? prev.status : 'unmarked', after: status, row: saved });
        return true;
    },

    retryFailed: function() {
        const f = this._failed;
        if (!f) return;
        return this.enqueue(() => this.writeMark(f.sid, f.status, f.period, f.date));
    },

    // "Mark the rest present": every Not marked student of this period, one write each; Undo puts them back
    markRestPresent: function() {
        return this.enqueue(async () => {
            const period = this._shownPeriod, date = this._shownDate;
            const ids = [...this._tiles].filter(([sid, info]) => info.kind === 'enrolled' && this.statusOf(sid) === 'unmarked').map(([sid]) => sid);
            const done = [];
            for (const sid of ids) { if (await this.writeMark(sid, 'present', period, date)) done.push(sid); }
            if (!done.length) { ui.showToast('Everyone is already marked.', 'info'); return done; }
            ui.showUndoToast(`Marked ${done.length} present.`, async () => {
                for (const sid of done) await this.enqueue(() => this.writeMark(sid, 'unmarked', period, date));
                if (this.onPage()) await this.render();
            });
            return done;
        });
    },

    // ---- More menu (rows #90, #91, #281; Decisions v2) ----
    openMore: function() {
        ui.showModal('modal-attendance-more');
    },

    marksToClear: async function() {
        const period = this._shownPeriod, today = this.getToday();
        if (!period) return [];
        return db.attendance.where('[date+period]').equals([today, String(period)]).toArray();
    },

    askClear: async function() {
        ui.hideModal('modal-attendance-more');
        const rows = await this.marksToClear();
        const period = this._shownPeriod;
        const label = period === 'wildcat' ? (state.flexPeriodName || 'Wildcat') : `Period ${period}`;
        const text = document.getElementById('attendance-clear-text');
        const go = document.getElementById('attendance-clear-confirm');
        if (text) text.textContent = rows.length
            ? `Clear ${rows.length} mark${rows.length === 1 ? '' : 's'} for ${label} today? This cannot be undone.`
            : `${label} has no marks today. Nothing to clear.`;
        if (go) { go.hidden = !rows.length; go.textContent = `Clear ${rows.length} mark${rows.length === 1 ? '' : 's'}`; }
        ui.showModal('modal-attendance-clear');
        // Cancel is the safe choice: it takes the focus (after the sheet's own first-control focus)
        const cancel = document.getElementById('attendance-clear-cancel');
        if (cancel) setTimeout(() => cancel.focus(), 80);
    },

    clearPeriodToday: async function() {
        const rows = await this.marksToClear();
        ui.hideModal('modal-attendance-clear');
        if (!rows.length) return 0;
        try {
            await db.attendance.bulkDelete(rows.map(r => r.id));
        } catch (e) {
            console.error('Clear attendance failed:', e);
            ui.showToast("Couldn't clear the marks: " + (e && e.message ? e.message : 'unknown error'), 'error', 8000);
            return 0;
        }
        logAction('attendance', 'attendance', null, `Cleared ${rows.length} marks for ${this._shownPeriod} on ${this.getToday()}`);
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        ui.showToast(`Cleared ${rows.length} mark${rows.length === 1 ? '' : 's'}.`, 'success');
        await this.render();
        return rows.length;
    },

    // ---- Wildcat drop-ins (row #96): remove and the no-show email step, on home's Wildcat sheet ----
    // Leaving the page, the day or the period after marking Wildcat drop-ins today runs the no-show step,
    // as Save did when she finished (B12-1: never later than today's moment). A reload before that leaves
    // them to C2's "not sent" line (attendanceEmails.offers).
    leaving: function() {
        if (!this._wildcatTouched) return;
        this._wildcatTouched = false;
        this.sendWildcatNoShows({ automatic: true }).catch(e => console.error('Wildcat no-show step failed:', e));
    },

    removeWildcatStudent: async function(studentId, dateStr) {
        const selectedDate = dateStr || this.getToday();
        let removedNotified = null;
        try {
            // 3-16: the schedule cancel and the attendance removal happen together, or not at all
            await saveTogether(['wildcatSchedule', 'attendance'], async () => {
            const records = await db.wildcatSchedule
                .filter(r => String(r.studentId) === String(studentId) && r.targetDate === selectedDate && r.status !== 'cancelled')
                .toArray();
            for (const record of records) {
                await db.wildcatSchedule.update(record.id, { status: 'cancelled', updatedAt: new Date().toISOString() });
            }

            // The student leaves today's Wildcat list: their row goes (a queued no-show email is cancelled below)
            const att = await db.attendance
                .where('[studentId+date+period]')
                .equals([String(studentId), selectedDate, 'wildcat'])
                .first();
            if (att) {
                removedNotified = ('absenceNotified' in att) ? att.absenceNotified : (att.status === 'absent' ? 'legacy' : null);
                await db.attendance.delete(att.id);
            }
            });
        } catch (e) {
            // 2-05 (X5): say so instead of reporting success
            console.error('Remove from Wildcat list failed:', e);
            ui.showToast("Couldn't remove the student from the Wildcat list: " + (e && e.message ? e.message : 'unknown error'), 'error', 8000);
            if (pages.dashboard && pages.dashboard.loadWildcatRoster) pages.dashboard.loadWildcatRoster();
            return false;
        }
        if (removedNotified && removedNotified !== 'sent' && selectedDate === this.getToday()) await this.cancelWildcatEmail(String(studentId), selectedDate);
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        if (pages.dashboard && pages.dashboard.loadWildcatRoster) await pages.dashboard.loadWildcatRoster();
        if (typeof homeView !== 'undefined') homeView.renderWildcatTile();
        if (this.onPage()) this.render();
        ui.showToast("Student removed from Wildcat list.", "success");
        return true;
    },

    cancelWildcatEmail: async function(sid, date) {
        const url = this.getGoogleScriptUrl();
        if (!url) return;
        await this.postWildcatEmail(url, { action: 'cancel_absence', studentId: String(sid), date }, { automatic: true });
    },

    // 2-05 (X1): which no-show email call the no-show step needs for one Wildcat drop-in.
    // "Notified" is stored on the attendance record (absenceNotified: 'queued' | 'sent' | null),
    // so a second run never queues or sends again. A record saved before this release has no
    // absenceNotified field; if it was already absent, the old code had already queued or sent it.
    // Present, late or unmarked always sends cancel_absence unless the email has already gone:
    // cancel is idempotent, and this covers an email queued from the other device.
    wildcatEmailAction: function(existing, status, isToday, afterCutoff) {
        let notified = null;
        if (existing) {
            if ('absenceNotified' in existing) notified = existing.absenceNotified || null;
            else if (existing.status === 'absent') notified = 'legacy';
        }
        if (status === 'absent') {
            if (notified || !isToday) return null;
            return afterCutoff ? 'send_immediate' : 'queue_absence';
        }
        return notified === 'sent' ? null : 'cancel_absence';
    },

    // opts.automatic: the app started this call by itself (leaving the page), not a tap (B02's log only)
    postWildcatEmail: async function(webhookUrl, body, opts = {}) {
        try {
            const response = await webhookFetch(webhookUrl, {
                method: 'POST',
                body: JSON.stringify(Object.assign({}, body, { token: appStorage.local.getItem('webhook_token') || '' })),
                betaAutomatic: !!opts.automatic
            });
            const result = await response.json();
            if (betaSend.stopped(result)) return 'stopped';   // B2W (i615): nothing queued or sent
            return result && result.status !== 'error';
        } catch (err) {
            console.error('Wildcat webhook call failed:', body.action, err);
            return false;
        }
    },


    // The no-show email step that Save ran for a Wildcat day (2-05 X1, B2W), now run from the Wildcat
    // sheet's "Send no-show emails" and, by itself, when she leaves the page after marking drop-ins today.
    // The same actions (queue_absence before 10:50, send_immediate after, cancel_absence otherwise), the
    // same fields and the same once-per-day rule (absenceNotified on the row) as Save.
    sendWildcatNoShows: async function(opts = {}) {
        if (this._sendingNoShows) return null;
        this._sendingNoShows = true;
        try {
            const selectedDate = opts.date || this.getToday();
            const webhookUrl = opts.automatic
                ? (appStorage.local.getItem('automations-enabled') === 'true' ? appStorage.local.getItem('webhook_wildcat') : null)
                : this.getGoogleScriptUrl();
            if (!webhookUrl) return null;
            const activeYear = await getActiveSchoolYear();
            const enrollments = (await db.enrollments
                .filter(e => String(e.period) === 'wildcat' && (e.schoolYear === activeYear || !e.schoolYear) && !enrollmentEnded(e, selectedDate))
                .toArray());
            const isToday = (selectedDate === getTodayString());
            const cutoff = new Date();
            cutoff.setHours(10, 50, 0, 0);
            const afterCutoff = Date.now() > cutoff.getTime();
            const emailCalls = [];  // { recordId, action, body, promise }
            const rows = await db.attendance.filter(r => r.date === selectedDate && String(r.period) === 'wildcat').toArray();
            for (const existing of rows) {
                const studentId = String(existing.studentId);
                // Wildcat drop-ins (not permanently enrolled) get no-show emails
                if (enrollments.some(e => String(e.studentId) === studentId)) continue;
                const status = existing.status || 'unmarked';
                const emailAction = this.wildcatEmailAction(existing, status, isToday, afterCutoff);
                if (!emailAction) continue;
                if (emailAction === 'cancel_absence') {
                    emailCalls.push({ recordId: status === 'unmarked' ? null : existing.id, action: emailAction, body: {
                        action: 'cancel_absence', studentId, date: selectedDate
                    } });
                    continue;
                }
                const student = await db.students.get(parseInt(studentId));
                if (!student) continue;
                emailCalls.push({ recordId: existing.id, action: emailAction, body: {
                    action: emailAction,
                    studentId,
                    studentName: displayName(student),
                    studentEmail: student.email,
                    teacherEmail: student.wildcatTeacherEmail,
                    date: selectedDate
                } });
            }

            // The emails go out together (all at once, as before)
            for (const call of emailCalls) call.promise = this.postWildcatEmail(webhookUrl, call.body, { automatic: !!opts.automatic });

            // Record what each email call did, so the next run doesn't repeat it.
            // A queue that failed is left to retry on the next run (the script ignores
            // repeats); cancel is sent on every run anyway. A direct send is never retried:
            // it may have gone out.
            let queueFailed = 0, sendUnsure = 0, cancelFailed = 0;
            for (const call of emailCalls) {
                const ok = await call.promise;
                if (ok === 'stopped') continue;   // B2W (i615): a stopped send stores no "queued" or "sent"
                let notified;
                if (call.action === 'queue_absence') { notified = ok ? 'queued' : null; if (!ok) queueFailed++; }
                else if (call.action === 'send_immediate') { notified = 'sent'; if (!ok) sendUnsure++; }
                else { notified = null; if (!ok) cancelFailed++; }
                if (call.recordId != null && !(call.action === 'cancel_absence' && !ok)) {
                    await db.attendance.update(call.recordId, { absenceNotified: notified });
                }
            }
            // The failure banner's words (i438): the email failed, the marks did not
            if (queueFailed) ui.showToast(`${queueFailed} no-show email(s) couldn't be queued. Attendance itself is saved. Tap Send no-show emails on the Wildcat list to retry.`, 'error', 8000);
            if (sendUnsure) ui.showToast(`${sendUnsure} no-show email(s) may not have sent, or may have. Attendance itself is saved. Check your Sent mail before sending again; the app won't resend them.`, 'error', 10000);
            if (cancelFailed) ui.showToast(`${cancelFailed} no-show email cancel(s) didn't go through. Attendance itself is saved. Tap Send no-show emails on the Wildcat list to retry.`, 'error', 8000);
            if (emailCalls.length) {
                if (typeof driveSync !== 'undefined') driveSync.markDirty();
                await logAction('attendance', 'attendance', null, `Wildcat no-show emails for ${selectedDate}: ${emailCalls.length} call(s)`);
            }
            this._wildcatTouched = false;
            return { calls: emailCalls.length, queueFailed, sendUnsure, cancelFailed };
        } finally {
            this._sendingNoShows = false;
        }
    },

    exportAttendanceCSV: async function(mode, ferpa) {
        try {
            const activeYear = await getActiveSchoolYear();
            const niData = await getActiveNonInstructionalDays();
            const niDays = niData || [];
            // i429 (H3): no-school days are stored as a start-end range; this read ni.date, so the
            // export never left a no-school day out. isNoSchoolDate (js/core/utils.js) checks the range.
            const isNonInstructionalDay = (dateStr) => isNoSchoolDate(dateStr, niDays);

            const selectedPeriod = document.getElementById('attendance-period').value;
            const selectedDate = document.getElementById('attendance-date').value || getTodayString();

            const allEnrollments = await db.enrollments.toArray();
            const yearEnrollments = allEnrollments.filter(e =>
                (e.schoolYear === activeYear || !e.schoolYear) &&
                (!selectedPeriod || String(e.period) === String(selectedPeriod))
            );
            const studentIds = [...new Set(yearEnrollments.map(e => e.studentId))];

            const allStudents = excludeDeleted(await db.students.toArray());
            const studentMap = new Map(allStudents.map(s => [s.id, s]));

            const allAttendance = await db.attendance.toArray();
            const filteredAttendance = allAttendance.filter(r =>
                !isNonInstructionalDay(r.date) &&
                (!selectedPeriod || String(r.period) === String(selectedPeriod))
            );

            if (mode === 'daily') {
                const dateRecords = filteredAttendance.filter(r => r.date === selectedDate);
                const recordMap = new Map(dateRecords.map(r => [String(r.studentId), r]));

                const rows = [];
                studentIds.forEach(sid => {
                    const student = studentMap.get(sid);
                    if (!student) return;
                    const record = recordMap.get(String(sid));
                    // i430: a day on or after every one of the student's enrollments here ended, with no
                    // record that day, isn't a row (days before the end, and the summary, still count)
                    if (!record && yearEnrollments.filter(e => e.studentId === sid).every(e => enrollmentEnded(e, selectedDate))) return;
                    const enrollment = yearEnrollments.find(e => e.studentId === sid);
                    rows.push({
                        lastName: student.lastName || '',
                        firstName: student.firstName || '',
                        anonId: student.anonId || '',
                        period: enrollment ? enrollment.period : '',
                        date: selectedDate,
                        status: record ? record.status : 'no-record',
                        notes: record ? (record.notes || '') : ''
                    });
                });

                rows.sort((a, b) => sortByStudentName(a, b));

                let csv;
                if (ferpa) {
                    csv = 'Anonymous ID,Period,Date,Status,Notes\n';
                } else {
                    csv = 'Last Name,First Name,Period,Date,Status,Notes\n';
                }

                rows.forEach(r => {
                    if (ferpa) {
                        csv += `${csvEscape(r.anonId)},${csvEscape(r.period)},${r.date},${csvEscape(r.status)},${csvEscape(r.notes)}\n`;
                    } else {
                        csv += `${csvEscape(r.lastName)},${csvEscape(r.firstName)},${csvEscape(r.period)},${r.date},${csvEscape(r.status)},${csvEscape(r.notes)}\n`;
                    }
                });

                const periodLabel = selectedPeriod ? `P${selectedPeriod}` : 'AllPeriods';
                const suffix = ferpa ? '_FERPA' : '';
                downloadCSV(csv, `Attendance_Daily_${periodLabel}_${selectedDate}${suffix}`);
                ui.showToast('Daily attendance exported.', 'success');

            } else if (mode === 'summary') {
                const statsMap = new Map();
                filteredAttendance.forEach(r => {
                    const key = String(r.studentId);
                    if (!statsMap.has(key)) {
                        statsMap.set(key, { present: 0, absent: 0, late: 0, total: 0 });
                    }
                    const s = statsMap.get(key);
                    s.total++;
                    const status = (r.status || '').toLowerCase();
                    if (status === 'absent') s.absent++;
                    else if (status === 'late') s.late++;
                    else s.present++;
                });

                const rows = [];
                studentIds.forEach(sid => {
                    const student = studentMap.get(sid);
                    if (!student) return;
                    const stats = statsMap.get(String(sid)) || { present: 0, absent: 0, late: 0, total: 0 };
                    const enrollment = yearEnrollments.find(e => e.studentId === sid);
                    const pct = stats.total > 0 ? Math.round((stats.present / stats.total) * 1000) / 10 : 0;
                    rows.push({
                        lastName: student.lastName || '',
                        firstName: student.firstName || '',
                        anonId: student.anonId || '',
                        period: enrollment ? enrollment.period : '',
                        present: stats.present,
                        absent: stats.absent,
                        late: stats.late,
                        total: stats.total,
                        pct: pct
                    });
                });

                rows.sort((a, b) => sortByStudentName(a, b));

                let csv;
                if (ferpa) {
                    csv = 'Anonymous ID,Period,Days Present,Days Absent,Days Late,Total Days,% Present\n';
                } else {
                    csv = 'Last Name,First Name,Period,Days Present,Days Absent,Days Late,Total Days,% Present\n';
                }

                rows.forEach(r => {
                    if (ferpa) {
                        csv += `${csvEscape(r.anonId)},${csvEscape(r.period)},${r.present},${r.absent},${r.late},${r.total},${r.pct}%\n`;
                    } else {
                        csv += `${csvEscape(r.lastName)},${csvEscape(r.firstName)},${csvEscape(r.period)},${r.present},${r.absent},${r.late},${r.total},${r.pct}%\n`;
                    }
                });

                const periodLabel = selectedPeriod ? `P${selectedPeriod}` : 'AllPeriods';
                const suffix = ferpa ? '_FERPA' : '';
                downloadCSV(csv, `Attendance_Summary_${periodLabel}_${activeYear}${suffix}`);
                ui.showToast('Attendance summary exported.', 'success');
            }
        } catch (error) {
            console.error('Attendance export error:', error);
            ui.showToast('Failed to export attendance data.', 'error');
        }
    },

};
