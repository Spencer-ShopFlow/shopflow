// ============================================
// STUDENT PAGE TABS (Beta B17, item i621; boards D2-D7)
//  The student page (pages.studentDetail, js/pages/students.js) keeps its one entry point
//  (router.navigate('student-detail', id), viewStudent(id), openAlerts(id)) and its data load; this file
//  draws the student block above the tabs and the six tabs B17 rebuilds: Overview (D2), Assignments (D3),
//  Attendance (D4), Skills & certs (D5), Standards (D6) and Notes (D7). Alerts (D1) stays B11's
//  (js/features/studentAlerts.js). Teacher side only (i085): nothing here reaches the Hub or the widget.
//  Reads only today's records; the one new stored field is a note's atNextCheckIn (named for META).
//  Every control is wired here with addEventListener: no inline handlers (i475).
// ============================================

const studentPage = {
    LEVEL_LETTER: { Beginning: 'B', Developing: 'D', Proficient: 'P', Advanced: 'A' },

    priv: function() { return typeof privacyMode !== 'undefined' && privacyMode.isOn(); },
    idOf: function(s) { return s ? (s.anonId || `Student ${s.id}`) : ''; },
    nameOf: function(s) { return this.priv() ? this.idOf(s) : (displayName(s) || this.idOf(s)); },

    shortDate: function(ymd) {
        if (!ymd) return '';
        const d = parseDateString(String(ymd).slice(0, 10));
        return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : String(ymd);
    },
    // An ISO time read as the local day it happened (YYYY-MM-DD)
    localDay: function(iso) {
        if (!iso) return '';
        if (DATE_ONLY_RE.test(String(iso))) return String(iso);
        const d = new Date(iso);
        if (isNaN(d)) return String(iso).slice(0, 10);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },

    // ---- shared facts, from the page's own data load (pages.studentDetail._data) ----
    classOfEnrollment: function(d, e) {
        const periodMap = d.periodYearMap || {};
        const fromPeriod = periodMap[String(e.period)];
        return d.classMap.get(Number(fromPeriod)) || d.classMap.get(fromPeriod) || d.classMap.get(e.classId) || d.classMap.get(d.student.classId) || null;
    },
    currentEnrollments: function(d) { return d.enrollments.filter(e => !enrollmentEnded(e)); },
    periodsOf: function(d) {
        const ps = [...new Set(this.currentEnrollments(d).map(e => String(e.period)).filter(p => p && p !== 'undefined'))];
        return ps.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    },
    // "Year n in the program": the school years the student's enrollments name (this year counted)
    yearsInProgram: function(d) {
        const years = new Set((d.allEnrollments || []).map(e => e.schoolYear || d.activeYear).filter(Boolean));
        return years.size;
    },
    team: function(d) {
        const tm = (d.allTeamMembers || []).find(m => !m.deletedAt && String(m.studentId) === String(d.student.id));
        const t = tm ? (d.allTeams || []).find(x => x.id === tm.teamId && !x.deletedAt) : null;
        if (!t) return null;
        const members = (d.allTeamMembers || []).filter(m => !m.deletedAt && m.teamId === t.id && String(m.studentId) !== String(d.student.id));
        return { team: t, studentIds: members.map(m => m.studentId) };
    },
    classActivities: function(d) {
        return excludeDeleted(d.allActivities).filter(a => a.classId === d.student.classId);
    },

    // The engine's numbers: R5's reader (the same class the progress report opens with), once per page draw
    engine: async function(d) {
        if (d._engine) return d._engine;
        const options = await progressReport.classOptions(d.student);
        const opt = options.find(o => o.graded) || null;
        let result = null, entry = null;
        if (opt) {
            result = await masteryEngine.recomputeAll(opt.classId);
            entry = skillsSummary.entryFor(result, d.student.id);
        }
        d._engine = { opt, result, entry };
        return d._engine;
    },

    // ---- the student block, above the tabs (one block: B11's review folds the Alerts tab's into it) ----
    renderHeader: function(d) {
        const E = escapeHtml;
        const el = document.getElementById('student-detail-header');
        if (!el) return;
        const s = d.student;
        const cur = this.currentEnrollments(d);
        const first = cur[0];
        const cls = first ? this.classOfEnrollment(d, first) : (s.classId ? d.classMap.get(s.classId) : null);
        const t = this.team(d);
        const years = this.yearsInProgram(d);
        const meta = [cls ? cls.name : '', ...this.periodsOf(d).map(p => `P${p}`), t ? t.team.name : '', years ? `Year ${years} in the program` : ''].filter(Boolean);
        const initial = this.priv() ? '#' : ((displayName(s) || '?').trim().charAt(0).toUpperCase() || '?');
        el.className = 'card sp-block';
        el.innerHTML = `
            <span class="sp-block__initial" aria-hidden="true">${E(initial)}</span>
            <div class="sp-block__who">
                <h2 class="page-title sp-block__name" id="sp-student-name">${E(this.nameOf(s))}</h2>
                <p class="sp-block__meta" id="sp-student-meta">${E(meta.join(' · '))}</p>
            </div>
            <div class="sp-block__actions">
                <button type="button" class="btn btn--secondary" id="student-edit">Edit</button>
                <button type="button" class="btn btn--secondary" id="student-print-progress">${icon('printer')}Print progress report</button>
                <button type="button" class="btn btn--secondary" id="student-print-conference" data-student-id="${s.id}">${icon('printer')}Print conference sheet</button>
            </div>`;
        document.getElementById('student-edit').addEventListener('click', () => modals.showEditStudent(s.id));
        document.getElementById('student-print-progress').addEventListener('click', () => progressReport.open(s.id));
    },

    // ---- D2, Overview ----
    renderOverview: async function(d) {
        const E = escapeHtml;
        const box = document.getElementById('student-detail-content');
        if (!box) return;
        const s = d.student;
        const today = getTodayString();
        const t = this.team(d);
        const { total, absent, pct } = d.attendanceStats;
        const eng = await this.engine(d);
        const onTime = this.onTime(d);

        const about = [
            ['Student ID', s.anonId ? E(s.anonId) : 'Not set'],
            ['Progressbook number', `${s.progressbookId ? E(String(s.progressbookId)) : 'Not set'} <button type="button" class="btn btn--secondary sp-inline-btn" id="sp-pb-set" aria-label="Set the Progressbook number">Set</button>`],
            ['Wildcat', s.wildcatTeacher ? E(s.wildcatTeacher) : 'Not set'],
            ['Status', s.status === 'archived' ? 'Archived' : (s.status === 'inactive' ? 'Inactive' : 'Active')]
        ];
        const aboutHtml = `<section class="card sp-card" id="sp-about" aria-labelledby="sp-about-title">
            <h3 class="card__title" id="sp-about-title">About</h3>
            <dl class="sp-facts">${about.map(([k, v]) => `<div class="sp-facts__row"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
        </section>`;

        // Enrollment: current and ended (with End enrollment and Undo end, as today), then past years
        const label = e => { const c = this.classOfEnrollment(d, e); return `${c ? E(c.name) : 'Unknown class'} · Period ${E(String(e.period || '?'))} · ${E(e.schoolYear || d.activeYear || '')}`; };
        const cur = this.currentEnrollments(d);
        const ended = d.enrollments.filter(e => enrollmentEnded(e));
        const past = (d.allEnrollments || []).filter(e => e.schoolYear && e.schoolYear !== d.activeYear)
            .sort((a, b) => String(b.schoolYear).localeCompare(String(a.schoolYear)));
        const enrollRow = e => `<div class="sp-enroll" id="enrollment-card-${e.id}">
                <div class="sp-enroll__line">
                    <span>${label(e)} · ${e.endedOn ? `<span class="sp-warn">ends ${E(formatEndedOn(e.endedOn))}</span>` : 'now'}</span>
                    ${e.endedOn
                        ? `<button type="button" class="btn btn--secondary" id="undo-end-enrollment-${e.id}" data-undo-end="${e.id}">Undo end</button>`
                        : `<button type="button" class="btn btn--secondary" id="end-enrollment-btn-${e.id}" data-end-show="${e.id}">End enrollment</button>`}
                </div>
                <div id="end-enrollment-form-${e.id}" class="sp-enroll__form" style="display: none;">
                    <label for="end-enrollment-date-${e.id}" class="card__label">From this date on, the student is off this period's attendance, End Class and Wildcat lists. Earlier days stay as they are, and nothing is deleted.</label>
                    <div class="sp-enroll__actions">
                        <input type="date" class="form-input" id="end-enrollment-date-${e.id}" value="${today}">
                        <button type="button" class="btn btn--secondary sp-warn-btn" id="end-enrollment-confirm-${e.id}" data-end-confirm="${e.id}">End on this date</button>
                        <button type="button" class="btn btn--secondary" data-end-cancel="${e.id}">Cancel</button>
                    </div>
                </div>
            </div>`;
        const enrollHtml = `<section class="card sp-card" id="sp-enrollment" aria-labelledby="sp-enrollment-title">
            <h3 class="card__title" id="sp-enrollment-title">Enrollment</h3>
            ${cur.length ? cur.map(enrollRow).join('') : '<p class="sp-empty">No current enrollments.</p>'}
            ${ended.map(e => `<div class="sp-enroll" id="enrollment-card-${e.id}"><div class="sp-enroll__line">
                <span>${label(e)} · ended ${E(formatEndedOn(e.endedOn))}</span>
                <button type="button" class="btn btn--secondary" id="undo-end-enrollment-${e.id}" data-undo-end="${e.id}">Undo end</button></div></div>`).join('')}
            ${past.length ? `<details class="sp-past" id="sp-past-enrollments"><summary class="sp-past__summary">Past enrollments (${past.length})</summary>
                ${past.map(e => { const c = d.classMap.get(e.classId); return `<div class="sp-enroll sp-enroll--past">${c ? E(c.name) : 'Unknown class'} · Period ${E(String(e.period || '?'))} · ${E(e.schoolYear)}${e.endedOn ? ' · ended ' + E(formatEndedOn(e.endedOn)) : ''}</div>`; }).join('')}
            </details>` : ''}
        </section>`;

        const teamHtml = `<section class="card sp-card" id="sp-team" aria-labelledby="sp-team-title">
            <h3 class="card__title" id="sp-team-title">Team</h3>
            ${t ? `<button type="button" class="sp-row-btn" id="sp-team-open" aria-label="Open ${E(t.team.name)}">
                    <span class="sp-row-btn__main">${E(t.team.name)}</span>
                    <span class="sp-row-btn__sub">${t.studentIds.length ? E(t.studentIds.map(id => this.nameOf((d.allStudents || []).find(x => String(x.id) === String(id)) || { id })).join(', ')) : 'No other members'}</span>
                </button>` : '<p class="sp-empty">Not on a team.</p>'}
            <div id="student-team-history-container"></div>
        </section>`;

        const tile = (id, label, num, note) => `<div class="stat-tile" id="${id}"><span class="stat-tile__label">${label}</span><span class="stat-tile__number">${num}</span>${note ? `<span class="stat-tile__note">${note}</span>` : ''}</div>`;
        const avg = key => eng.entry ? skillsSummary.average(eng.entry[key]) : null;
        const tiles = [
            tile('sp-so-attendance', 'Attendance', total ? `${pct}%` : '—', total ? `${absent} absence${absent === 1 ? '' : 's'}` : 'No attendance taken yet'),
            onTime.of ? tile('sp-so-ontime', 'On time', `${onTime.n} of ${onTime.of}`, 'checkpoints') : '',
            eng.opt ? tile('sp-so-tech', 'Engineering skills', avg('technical') == null ? '—' : String(avg('technical')), '') : '',
            eng.opt ? tile('sp-so-prof', 'Prof. practice', avg('professional') == null ? '—' : String(avg('professional')), '') : ''
        ].join('');
        const soHtml = `<section class="card sp-card" id="sp-so-far" aria-labelledby="sp-so-far-title">
            <h3 class="card__title" id="sp-so-far-title">This year so far</h3>
            <div class="sp-tiles">${tiles}</div>
        </section>`;

        const recent = this.recent(d);
        const recentHtml = `<section class="card sp-card" id="sp-recent" aria-labelledby="sp-recent-title">
            <h3 class="card__title" id="sp-recent-title">Recent</h3>
            ${recent.length ? `<ul class="sp-list">${recent.map(r => `<li><button type="button" class="sp-row-btn" data-open-tab="${r.tab}"><span class="sp-row-btn__main">${E(r.text)}</span><span class="sp-row-btn__sub">${E(this.shortDate(r.day))}</span></button></li>`).join('')}</ul>` : '<p class="sp-empty">Nothing yet this year.</p>'}
        </section>`;

        box.innerHTML = `<div class="sp-grid">
            <div class="sp-col">${aboutHtml}${enrollHtml}${teamHtml}</div>
            <div class="sp-col">${pages.studentDetail.accommodationsHtml(s)}${soHtml}${recentHtml}</div>
        </div>`;
        pages.studentDetail.wireAccommodations(s);

        const on = (sel, fn) => box.querySelectorAll(sel).forEach(b => b.addEventListener('click', () => fn(b)));
        on('[data-end-show]', b => pages.studentDetail.showEndEnrollment(Number(b.dataset.endShow)));
        on('[data-end-cancel]', b => pages.studentDetail.hideEndEnrollment(Number(b.dataset.endCancel)));
        on('[data-end-confirm]', b => pages.studentDetail.confirmEndEnrollment(Number(b.dataset.endConfirm)));
        on('[data-undo-end]', b => pages.studentDetail.undoEndEnrollment(Number(b.dataset.undoEnd)));
        on('[data-open-tab]', b => pages.studentDetail.setTab(b.dataset.openTab));
        on('#sp-pb-set', () => this.setProgressbook(s.id));
        if (t) on('#sp-team-open', () => router.navigate('team-detail', t.team.id));
        await this.renderTeamHistory(d);
    },

    // Progressbook number "Set": the same field in the student form (row #63), focused
    setProgressbook: async function(studentId) {
        await modals.showEditStudent(studentId);
        await new Promise(r => setTimeout(r, 120));   // after the sheet's own first focus
        const f = document.getElementById('student-progressbook-id');
        if (f) f.focus();
    },

    // Team history as today (Sprint 13.1), inside the Team card
    renderTeamHistory: async function(d) {
        try {
            const recs = await db.teamHistory.where('studentId').equals(d.student.id).toArray();
            if (!recs.length) return;
            recs.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
            const teams = new Map((d.allTeams || []).map(t => [t.id, t]));
            const el = document.getElementById('student-team-history-container');
            if (!el) return;
            el.innerHTML = `<p class="card__label sp-sub">Team history</p><ul class="sp-list sp-list--plain">${recs.map(r => {
                const t = teams.get(r.teamId);
                return `<li>${r.action === 'joined' ? 'Joined' : 'Left'} ${escapeHtml(t ? t.name : 'Unknown group')} · ${escapeHtml(r.timestamp ? this.shortDate(this.localDay(r.timestamp)) : '')}</li>`;
            }).join('')}</ul>`;
        } catch (err) { console.error('Team history:', err); }
    },

    // "On time n of m": the student's completed checkpoints that carry today's stored timing (checkpointTimingFor,
    // js/core/utils.js:664; written at completion, js/pages/checkpoint.js); on time = 'ahead' or 'onTime'
    onTime: function(d) {
        const done = (d.allCompletions || []).filter(c => String(c.studentId) === String(d.student.id) && c.completed && c.timing && c.timing !== 'noDate');
        return { n: done.filter(c => c.timing === 'ahead' || c.timing === 'onTime').length, of: done.length };
    },

    // "Recent": the newest few events from records that exist (ratings, checkpoint completions, absences, her notes)
    recent: function(d) {
        const sid = String(d.student.id);
        const skills = new Map((d.allSkills || []).map(s => [s.id, s]));
        const cps = new Map((d.allCheckpoints || []).map(c => [c.id, c]));
        const out = [];
        (d.allSkillObservations || []).filter(o => String(o.studentId) === sid && !o.notCounted && skills.has(o.skillId)).forEach(o => {
            out.push({ at: o.observedAt || o.createdAt, tab: 'skills', text: `Rated ${o.rating} in ${skills.get(o.skillId).name}` });
        });
        (d.allCompletions || []).filter(c => String(c.studentId) === sid && c.completed && c.completedAt).forEach(c => {
            const cp = cps.get(c.checkpointId);
            out.push({ at: c.completedAt, tab: 'assignments', text: `Checkpoint ${cp && cp.number != null ? cp.number : ''} checked off`.replace('  ', ' ') });
        });
        (d.allAttendance || []).filter(r => String(r.studentId) === sid && (r.status || '').toLowerCase() === 'absent' && !d.isNonInstructionalDay(r.date)).forEach(r => {
            out.push({ at: r.date + 'T12:00:00', tab: 'attendance', text: r.period === 'wildcat' ? 'Absent from Wildcat' : 'Absent' });
        });
        (d.allNotes || []).filter(n => n.entityType === 'student' && String(n.entityId) === sid).forEach(n => {
            const words = String(n.content || '').trim();
            out.push({ at: n.createdAt, tab: 'notes', text: this.priv() ? 'Note' : `Note: ${words.length > 60 ? words.slice(0, 57) + '...' : words}` });
        });
        return out.filter(x => x.at).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 5)
            .map(x => ({ ...x, day: this.localDay(x.at) }));
    },

    // ---- D3, Assignments ----
    ASSIGN_FILTERS: [['all', 'All'], ['current', 'Current'], ['missing', 'Missing'], ['done', 'Done']],
    // I649 (i649): D3's Missing rule, in one place. An assignment is missing for a student when its due date for
    // that student (dueDateFor: their extension, else endDate moved on by this device's Extended time over the
    // no-school days) is before today and nothing was handed in (no submission, or one not started). D3's cards
    // and filter count read it, and so does the course page's Students table (F1, courseData.missingCount).
    isMissing: function(a, sub, student, today, niDays) {
        const due = dueDateFor(a, sub, { student, nonInstructionalDays: niDays || [] });
        return !!(due && due < today) && (!sub || sub.status === 'not-started');
    },
    // D3's "Missing (n)": the student's class's assignments (student.classId, as classActivities), their own
    // submissions (deleted ones left out, as assignmentRows)
    missingCount: function(student, activities, submissions, today, niDays) {
        const subs = new Map(submissions.filter(x => x.studentId === student.id && !x.deletedAt).map(x => [x.activityId, x]));
        return excludeDeleted(activities).filter(a => a.classId === student.classId)
            .filter(a => this.isMissing(a, subs.get(a.id) || null, student, today, niDays)).length;
    },
    assignmentRows: function(d) {
        const s = d.student;
        const today = getTodayString();
        const niDays = d.niDays || [];
        const subs = new Map(d.allSubmissions.filter(x => x.studentId === s.id && !x.deletedAt).map(x => [x.activityId, x]));
        return this.classActivities(d).sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')).map(a => {
            const sub = subs.get(a.id) || null;
            const status = sub ? sub.status : 'not-started';
            const due = dueDateFor(a, sub, { student: s, nonInstructionalDays: niDays });
            const missing = this.isMissing(a, sub, s, today, niDays);   // I649: the one rule (F1 reads it too)
            const current = !!(a.startDate && a.endDate && a.startDate <= today && today <= a.endDate);
            const done = status === 'submitted' || status === 'graded';
            const pos = current ? getSchoolDayPosition(today, a.startDate, a.endDate, niDays) : null;
            const cps = d.allCheckpoints.filter(c => c.activityId === a.id && !c.deletedAt).sort((x, y) => (x.number || 0) - (y.number || 0));
            const squares = cps.map(cp => {
                const comp = d.allCompletions.find(c => c.checkpointId === cp.id && String(c.studentId) === String(s.id));
                const n = cp.number != null ? cp.number : '';
                if (comp && comp.completed) return { id: cp.id, n, state: comp.timing === 'behind' ? 'late-done' : 'done', word: comp.timing === 'behind' ? 'Done late' : 'Done' };
                if (cp.suggestedDate && cp.suggestedDate < today) return { id: cp.id, n, state: 'late', word: 'Late' };
                return { id: cp.id, n, state: 'not-yet', word: 'Not yet' };
            });
            const chips = [];
            squares.filter(q => q.state === 'late').forEach(q => chips.push({ text: `CP${q.n} late`, warn: true }));
            if (missing) chips.push({ text: 'Missing', warn: true });
            else if (status === 'graded') chips.push({ text: 'Graded' });
            else if (status === 'submitted') chips.push({ text: 'Submitted' });
            else if (status === 'in-progress') chips.push({ text: 'In progress' });
            else chips.push({ text: 'Not submitted' });
            // Today's score and feedback columns (students.js before B17), kept as chips
            const score = this.scoreOf(d, a, sub, cps);
            if (score) chips.push({ text: score });
            const fb = (d.allNotes || []).some(n => n.entityType === 'feedback-log' && n.entityId === s.id && formImport.feedbackLogIsFor(n, a)) ? 'Sent' : (sub && sub.feedback ? 'Draft' : '—');
            if (fb !== '—') chips.push({ text: `Feedback ${fb === 'Sent' ? 'sent' : 'draft'}` });
            if (a.classroomCourseWorkId || a.classroomId || a.classroomLink) chips.push({ text: 'Classroom' });
            if (sub && sub.formScore != null) chips.push({ text: `Form ${sub.formScore}${sub.formMax != null ? ' of ' + sub.formMax : ''}` });
            const when = current && pos ? `Day ${pos.currentDay} of ${pos.totalDays} · current`
                : due ? `due ${this.shortDate(due)}` : (a.startDate ? this.shortDate(a.startDate) : '');
            return { a, sub, status, missing, current, done, when, squares, chips, feedback: fb };
        });
    },
    // Today's score rule (students.js before B17, unchanged): checkpoint-weighted final grade, points, complete/incomplete, rubric
    scoreOf: function(d, activity, sub, actCheckpoints) {
        if (!sub) return '';
        const maxPoints = activity.defaultPoints || 100;
        const status = sub.status;
        const scoringType = activity.scoringType || 'complete-incomplete';
        if ((activity.checkpointGradeWeight || 0) > 0 && actCheckpoints.length > 0) {
            const result = calculateFinalGrade(activity, d.student.id, sub, actCheckpoints, d.allCompletions);
            return `${Math.round(result.finalScore * maxPoints * 10) / 10} / ${maxPoints}`;
        }
        if (scoringType === 'points' && sub.score != null) return `${sub.score} / ${maxPoints}`;
        if (scoringType === 'complete-incomplete') return (status === 'graded' || status === 'submitted') ? `${maxPoints} / ${maxPoints}` : `0 / ${maxPoints}`;
        return '';
    },
    renderAssignments: function(d) {
        const E = escapeHtml;
        const box = document.getElementById('student-assignments-content');
        if (!box) return;
        const rows = this.assignmentRows(d);
        if (!rows.length) { box.innerHTML = '<p class="sp-empty" id="sp-assign-empty">No assignments yet for this student\'s class.</p>'; return; }
        const pick = this._assignFilter || 'all';
        const keep = { all: () => true, current: r => r.current, missing: r => r.missing, done: r => r.done };
        const shown = rows.filter(keep[pick]);
        const cls = this.classActivities(d).length ? d.classMap.get(d.student.classId) : null;
        box.innerHTML = `
            <div class="filter-switch sp-filter" role="group" aria-label="Show assignments" id="sp-assign-filter">
                ${this.ASSIGN_FILTERS.map(([k, w]) => `<button type="button" class="btn btn--secondary${k === pick ? ' active' : ''}" data-assign-filter="${k}" aria-pressed="${k === pick}">${w} (${rows.filter(keep[k]).length})</button>`).join('')}
            </div>
            <div class="sp-cards" id="sp-assign-cards">
                ${shown.length ? shown.map(r => `<article class="card sp-acard" data-activity-id="${r.a.id}" data-feedback="${E(r.feedback)}">
                    <button type="button" class="sp-acard__open" data-open-activity="${r.a.id}">
                        <span class="sp-acard__name">${E(r.a.name || '')}</span>
                        <span class="sp-acard__when">${E([cls ? cls.name : '', r.when].filter(Boolean).join(' · '))}</span>
                    </button>
                    <div class="sp-chips">${r.chips.map(c => `<span class="sp-chip${c.warn ? ' sp-chip--warn' : ''}">${E(c.text)}</span>`).join('')}</div>
                    ${r.squares.length ? `<ol class="sp-squares" aria-label="Checkpoints">${r.squares.map(q => `<li class="sp-squares__item"><button type="button" class="sp-square sp-square--${q.state}" data-open-cp="${q.id}" data-open-cp-activity="${r.a.id}" aria-label="Checkpoint ${E(String(q.n))}: ${q.word}. Open it in Checkpoints"><span class="sp-square__n">CP${E(String(q.n))}</span><span class="sp-square__w">${q.word}</span></button></li>`).join('')}</ol>` : ''}
                </article>`).join('') : `<p class="sp-empty">No ${pick} assignments.</p>`}
            </div>`;
        box.querySelectorAll('[data-assign-filter]').forEach(b => b.addEventListener('click', () => { this._assignFilter = b.dataset.assignFilter; this.renderAssignments(d); }));
        box.querySelectorAll('[data-open-activity]').forEach(b => b.addEventListener('click', () => { state.selectedActivity = Number(b.dataset.openActivity); router.navigate('activity-detail'); }));
        // Fix round (B13 in the base, task 4.3): a checkpoint square opens E2 on that assignment, this student's
        // team and that checkpoint, through B13's one entry point (pages.checkpoint.open). No team: the team cards.
        box.querySelectorAll('[data-open-cp]').forEach(b => b.addEventListener('click', () => {
            const activityId = Number(b.dataset.openCpActivity);
            const a = (d.allActivities || this.classActivities(d)).find(x => x.id === activityId);
            pages.checkpoint.open({ activityId, teamId: this.teamFor(d, a), checkpointId: Number(b.dataset.openCp) });
        }));
    },
    // The student's team on that assignment's class (today's team records); null when not on one there
    teamFor: function(d, activity) {
        const classId = activity ? activity.classId : d.student.classId;
        const mine = (d.allTeamMembers || []).filter(m => !m.deletedAt && String(m.studentId) === String(d.student.id));
        const t = mine.map(m => (d.allTeams || []).find(x => x.id === m.teamId && !x.deletedAt)).find(x => x && (x.classId == null || x.classId === classId));
        return t ? t.id : null;
    },

    // ---- D4, Attendance ----
    // The last 20 weekdays up to today; a weekday that is not a school day shows "No school"
    lastDays: function(d, n) {
        const out = [];
        let day = getTodayString();
        for (let i = 0; out.length < n && i < 60; i++) {
            const wd = parseDateString(day).getDay();
            if (wd !== 0 && wd !== 6) out.push(day);
            day = addDaysToDateString(day, -1);
        }
        return out.reverse();
    },
    attendanceFacts: function(d, period) {
        const sid = String(d.student.id);
        const recs = d.allAttendance.filter(r => String(r.studentId) === sid);
        const days = this.lastDays(d, 20).map(day => {
            if (!isSchoolDate(day, d.niDays || [])) return { day, word: 'No school', state: 'none' };
            const r = recs.find(x => x.date === day && String(x.period) === String(period));
            const st = r ? (r.status || '').toLowerCase() : '';
            return { day, state: st || 'untaken', word: st === 'present' ? 'Present' : st === 'absent' ? 'Absent' : st === 'late' ? 'Late' : 'Not taken' };
        });
        const today = getTodayString();
        const acts = this.classActivities(d);
        const actIds = new Set(acts.map(a => a.id));
        const missed = recs.filter(r => r.period !== 'wildcat' && ['absent', 'late'].includes((r.status || '').toLowerCase()) && !d.isNonInstructionalDay(r.date))
            .sort((a, b) => b.date.localeCompare(a.date)).map(r => {
                const due = d.allCheckpoints.filter(c => actIds.has(c.activityId) && !c.deletedAt && c.suggestedDate === r.date);
                const lines = due.map(cp => {
                    const comp = d.allCompletions.find(c => c.checkpointId === cp.id && String(c.studentId) === sid && c.completed);
                    return { cp, follow: comp ? 'Caught up' : (r.date < today ? 'Not made up' : '') };
                });
                return { r, lines };
            });
        const emails = (d.allNotes || []).filter(n => n.entityType === 'email-log' && String(n.entityId) === sid && /^Absence/i.test(n.content || ''))
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        const wild = recs.filter(r => r.period === 'wildcat' && (!d.activeYearStart || r.date >= d.activeYearStart));
        return { days, missed, emails, dropIns: wild.filter(r => ['present', 'late'].includes((r.status || '').toLowerCase())).length, noShows: wild.filter(r => (r.status || '').toLowerCase() === 'absent').length };
    },
    renderAttendance: function(d) {
        const E = escapeHtml;
        const box = document.getElementById('student-attendance-content');
        if (!box) return;
        const periods = this.periodsOf(d);
        const sid = String(d.student.id);
        const any = d.allAttendance.some(r => String(r.studentId) === sid);
        if (!any) { box.innerHTML = '<p class="sp-empty" id="sp-att-empty">No attendance taken yet for this student.</p>'; return; }
        const period = periods.includes(this._attPeriod) ? this._attPeriod : (periods[0] || '');
        const f = this.attendanceFacts(d, period);
        const { total, absent, late, pct } = d.attendanceStats;
        const kinds = [['present', 'Present', 'P'], ['absent', 'Absent', 'A'], ['late', 'Late', 'L'], ['none', 'No school', '–'], ['untaken', 'Not taken', '?']];
        const letter = Object.fromEntries(kinds.map(k => [k[0], k[2]]));
        box.innerHTML = `
            <section class="card sp-card" id="sp-att-days" aria-labelledby="sp-att-days-title">
                <h3 class="card__title" id="sp-att-days-title">Last 20 school days${period ? ` · Period ${E(period)} only` : ''}</h3>
                ${periods.length > 1 ? `<div class="filter-switch sp-filter" role="group" aria-label="Which period">${periods.map(p => `<button type="button" class="btn btn--secondary${p === period ? ' active' : ''}" data-att-period="${E(p)}" aria-pressed="${p === period}">Period ${E(p)}</button>`).join('')}</div>` : ''}
                <ol class="sp-days" id="sp-att-squares">${f.days.map(x => `<li class="sp-day sp-day--${x.state}" data-date="${x.day}" aria-label="${E(this.shortDate(x.day))}: ${x.word}"><span class="sp-day__mark">${letter[x.state]}</span><span class="sp-day__date">${E(this.shortDate(x.day))}</span></li>`).join('')}</ol>
                <ul class="sp-legend">${kinds.map(k => `<li><span class="sp-day__mark sp-day--${k[0]}">${k[2]}</span> ${k[1]}</li>`).join('')}</ul>
            </section>
            <section class="card sp-card" id="sp-att-missed" aria-labelledby="sp-att-missed-title">
                <h3 class="card__title" id="sp-att-missed-title">Absences and what was missed</h3>
                ${f.missed.length ? `<ul class="sp-list sp-list--plain">${f.missed.map(m => `<li>${E(this.shortDate(m.r.date))} · ${E((m.r.status || '').toLowerCase())}${m.r.period ? ` · P${E(String(m.r.period))}` : ''}${m.lines.length ? m.lines.map(l => ` · Missed CP${E(String(l.cp.number != null ? l.cp.number : ''))} ${E(l.cp.title || '')}${l.follow ? ` · ${l.follow}` : ''}`).join('') : ' · No checkpoint due that day'}</li>`).join('')}</ul>` : '<p class="sp-empty">No absences or late days.</p>'}
            </section>
            <section class="card sp-card" id="sp-att-year" aria-labelledby="sp-att-year-title">
                <h3 class="card__title" id="sp-att-year-title">This year</h3>
                <div class="sp-tiles">
                    <div class="stat-tile"><span class="stat-tile__label">Present</span><span class="stat-tile__number">${pct}%</span></div>
                    <div class="stat-tile"><span class="stat-tile__label">Absent</span><span class="stat-tile__number">${absent}</span></div>
                    <div class="stat-tile"><span class="stat-tile__label">Late</span><span class="stat-tile__number">${late}</span></div>
                    <div class="stat-tile"><span class="stat-tile__label">Days taken</span><span class="stat-tile__number">${total}</span></div>
                </div>
            </section>
            <section class="card sp-card" id="sp-att-emails" aria-labelledby="sp-att-emails-title">
                <h3 class="card__title" id="sp-att-emails-title">Emails sent</h3>
                ${f.emails.length ? `<ul class="sp-list sp-list--plain">${f.emails.map(n => { const m = /for (\d{4}-\d{2}-\d{2})/.exec(n.content || ''); return `<li>Absence notice · ${E(this.shortDate(m ? m[1] : this.localDay(n.createdAt)))}</li>`; }).join('')}</ul>` : '<p class="sp-empty">No absence notices sent.</p>'}
            </section>
            <section class="card sp-card" id="sp-att-wildcat" aria-labelledby="sp-att-wildcat-title">
                <h3 class="card__title" id="sp-att-wildcat-title">Wildcat</h3>
                <div class="sp-tiles">
                    <div class="stat-tile"><span class="stat-tile__label">Drop-ins this year</span><span class="stat-tile__number">${f.dropIns}</span></div>
                    <div class="stat-tile"><span class="stat-tile__label">No-shows</span><span class="stat-tile__number">${f.noShows}</span></div>
                </div>
            </section>`;
        box.querySelectorAll('[data-att-period]').forEach(b => b.addEventListener('click', () => { this._attPeriod = b.dataset.attPeriod; this.renderAttendance(d); }));
    },

    // ---- D5, Skills & certs: R5's reader (skillsSummary on masteryEngine.recomputeAll), restyled ----
    renderSkills: async function(d) {
        const E = escapeHtml;
        const box = document.getElementById('student-skills-portfolio');
        if (!box) return;
        const eng = await this.engine(d);
        const obsById = new Map((d.allSkillObservations || []).map(o => [String(o.id), o]));
        const acts = new Map((d.allActivities || []).map(a => [a.id, a]));
        let html = '';
        if (!eng.opt) {
            html += '<section class="sk5" id="sk5"><p class="sk5__none" id="sk5-not-graded">No class of this student is graded by skills, so there are no category numbers.</p></section>';
            // Fix round (fix 5, the golden walk): with no skills-graded class there is no engine, and today's page
            // still lists the ratings history (students.js renderSkillsPortfolio before B17): keep those facts
            html += this.ratingsHistoryHtml(d);
        } else if (!eng.entry || (!eng.entry.technical.count && !eng.entry.professional.count)) {
            html += `<section class="sk5" id="sk5"><p class="sk5__class">${E(eng.opt.name)}</p><p class="sk5__none" id="sk5-empty">No ratings yet: no skills in the opportunity set yet.</p></section>`;
        } else {
            const entry = eng.entry;
            const tile = key => {
                const cat = entry[key];
                const avg = skillsSummary.average(cat);
                const n = cat.count;
                return `<div class="sk5-card stat-tile" id="sk5-card-${key}">
                    <span class="sk5-card__label stat-tile__label">${E(skillsSummary.CATEGORY_LABELS[key])}</span>
                    <span class="sk5-card__num stat-tile__number" id="sk5-num-${key}">${avg == null ? '—' : avg}</span>
                    <span class="sk5-card__sub stat-tile__note">${n} skill${n === 1 ? '' : 's'} open so far · ${E(skillsSummary.CATEGORY_SHARE[key])} in Progressbook</span>
                </div>`;
            };
            const rowsOf = key => {
                const cat = entry[key];
                const raw = new Map(((cat && cat.skills) || []).map(s => [String(s.skillId), s]));
                const rows = skillsSummary.rows(cat);
                if (!rows.length) return `<p class="sk5__none">${E(skillsSummary.CATEGORY_LABELS[key])}: no ratings yet.</p>`;
                return `<h4 class="sp-sub">${E(skillsSummary.CATEGORY_LABELS[key])}</h4><ul class="sp-skills" id="sk5-table-${key}">${rows.map(r => {
                    const steps = (raw.get(r.skillId) || {}).steps || [];
                    const squares = steps.map(st => `<span class="sp-lsq" style="background: ${LEVEL_FILL[st.rating] || 'var(--level-none)'}; color: ${LEVEL_TEXT[st.rating] || 'var(--ink)'};" title="${E(st.rating || '')}">${E(this.LEVEL_LETTER[st.rating] || '?')}</span>`).join('');
                    const hist = steps.map(st => {
                        const o = obsById.get(String(st.id));
                        const a = o ? acts.get(o.activityId) : null;
                        return `<li>${E(this.shortDate(this.localDay(st.at)))} · ${E(st.rating || '')}${a ? ' · ' + E(a.name || a.title || '') : ''}${o && o.evidenceType ? ' · ' + E(o.evidenceType === 'migrated' ? 'Migrated' : o.evidenceType) : ''} · score after ${E(String(st.score))}</li>`;
                    }).join('');
                    return `<li class="sk5-row sp-skill${r.assessed ? '' : ' sk5-row--unshown'}" data-skill-id="${E(r.skillId)}">
                        <button type="button" class="sp-skill__btn" aria-expanded="false" aria-controls="sp-hist-${E(r.skillId)}">
                            <span class="sp-skill__name">${E(r.name)}</span>
                            <span class="sp-skill__squares" aria-label="${steps.length} rating${steps.length === 1 ? '' : 's'}">${squares}</span>
                            <span class="sp-skill__level${r.assessed ? '' : ' sk5-row__unshown'}">${r.assessed ? E(r.level) : 'Not shown yet'}</span>
                            <span class="sp-skill__score" title="${r.assessed ? 'Score after each rating: ' + E(r.stepScores.map(x => x.toFixed(1)).join(', ')) : ''}">${r.score}</span>
                            <span class="sp-skill__trend">${r.assessed ? E(r.history) : 'Counts as Beginning until shown'}</span>
                        </button>
                        <ul class="sp-skill__hist" id="sp-hist-${E(r.skillId)}" hidden>${hist || '<li>No ratings yet: it counts as Beginning until shown.</li>'}</ul>
                    </li>`;
                }).join('')}</ul>`;
            };
            const fast = skillsSummary.fastestWayUp(entry, eng.result.config, eng.result.mode, 2);
            html += `<section class="sk5" id="sk5" data-class-id="${E(String(eng.opt.classId))}">
                <p class="sk5__class">${E(eng.opt.name)}</p>
                <div class="sk5__cards sp-tiles">${tile('technical')}${tile('professional')}</div>
                <section class="card sp-card" id="sp-skills-card" aria-labelledby="sp-skills-title">
                    <h3 class="card__title" id="sp-skills-title">Skills</h3>
                    <p class="card__label">Squares show each rating, oldest first. Tap a skill for its ratings.</p>
                    ${rowsOf('technical')}${rowsOf('professional')}
                </section>
                <section class="card sp-card sk5-card--accent" id="sk5-card-fastest" aria-labelledby="sp-fast-title">
                    <h3 class="card__title" id="sp-fast-title">Fastest way up</h3>
                    ${fast.length ? `<ol class="sk5-fast">${fast.map(f => `<li class="sk5-fast__item" data-skill-id="${E(f.skillId)}"><strong>${E(f.name)}</strong>: a ${f.first ? 'first' : 'next'} Proficient moves ${E(f.categoryLabel)} <span class="sk5-fast__nums">${f.from} → ${f.to}</span></li>`).join('')}</ol>` : '<p class="sk5-fast__none" id="sk5-fast-none">No skill would move a category right now.</p>'}
                </section>
                <section class="card sp-card sk5-summary" id="sk5-summary" aria-label="Summary">
                    <h3 class="card__title">Summary</h3>
                    <ul class="sk5-summary__list">${skillsSummary.summaryFor(eng.result, d.student.id).map(t => `<li>${E(t)}</li>`).join('')}</ul>
                </section>
            </section>`;
        }
        html += this.certsHtml(d);
        box.innerHTML = html;
        box.querySelectorAll('.sp-skill__btn').forEach(b => b.addEventListener('click', () => {
            const h = document.getElementById(b.getAttribute('aria-controls'));
            const open = b.getAttribute('aria-expanded') !== 'true';
            b.setAttribute('aria-expanded', String(open));
            if (h) h.hidden = !open;
        }));
    },

    // Today's "Ratings history" (students.js renderSkillsPortfolio before B17, unchanged rules), drawn as D5 rows:
    // each skill with a stored level (skillLevels, live, not hidden), grouped by category; its stored level; its
    // ratings (skillObservations) oldest first as squares; tap for each rating's date, assignment, checkpoint,
    // rating, source and note. Shown only when no class of the student is skills-graded (no engine to read).
    ratingsHistoryHtml: function(d) {
        const E = escapeHtml;
        const sid = d.student.id;
        const levelMap = new Map((d.allSkillLevels || []).filter(l => l.studentId === sid).map(l => [l.skillId, l]));
        const skills = (d.allSkills || []).filter(k => levelMap.has(k.id));
        if (!skills.length) return '';
        const obsBy = new Map();
        (d.allSkillObservations || []).filter(o => o.studentId === sid).forEach(o => { if (!obsBy.has(o.skillId)) obsBy.set(o.skillId, []); obsBy.get(o.skillId).push(o); });
        const acts = new Map((d.allActivities || []).map(a => [a.id, a]));
        const cps = new Map((d.allCheckpoints || []).map(c => [c.id, c]));
        const cats = new Map();
        skills.forEach(k => { const c = k.category || 'Uncategorized'; if (!cats.has(c)) cats.set(c, []); cats.get(c).push(k); });
        const rows = [...cats].map(([cat, list]) => `<h4 class="sp-sub">${E(cat)}</h4><ul class="sp-skills" id="sp-hist-cat-${E(cat.replace(/[^A-Za-z0-9]+/g, '-'))}">${list.map(k => {
            const lvl = levelMap.get(k.id);
            const obs = (obsBy.get(k.id) || []).slice().sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
            const squares = obs.map(o => `<span class="sp-lsq" style="background: ${LEVEL_FILL[o.rating] || 'var(--level-none)'}; color: ${LEVEL_TEXT[o.rating] || 'var(--ink)'};" title="${E(o.rating || '')}">${E(this.LEVEL_LETTER[o.rating] || '?')}</span>`).join('');
            const hist = obs.slice().reverse().map(o => {
                const a = acts.get(o.activityId), cp = o.checkpointId ? cps.get(o.checkpointId) : null;
                return `<li>${E(this.shortDate(this.localDay(o.createdAt)))} · ${E(o.rating || '')}${a ? ' · ' + E(a.title || a.name || '') : ''}${cp ? ' · CP: ' + E(cp.title || '') : ''}${o.evidenceType ? ' · ' + E(o.evidenceType === 'migrated' ? 'Migrated' : o.evidenceType) : ''}${o.note ? ' · ' + E(o.note) : ''}</li>`;
            }).join('');
            const hid = 'sp-rh-' + k.id;
            return `<li class="sp-skill sp-rh-row" data-skill-id="${E(String(k.id))}">
                <button type="button" class="sp-skill__btn" aria-expanded="false" aria-controls="${hid}">
                    <span class="sp-skill__name">${E(k.name || '')}</span>
                    <span class="sp-skill__squares" aria-label="${obs.length} rating${obs.length === 1 ? '' : 's'}">${squares}</span>
                    <span class="sp-skill__level">${E(lvl && lvl.level ? lvl.level : '')}</span>
                    <span class="sp-skill__trend">${obs.length ? `History (${obs.length})` : ''}</span>
                </button>
                <ul class="sp-skill__hist" id="${hid}" hidden>${hist || '<li>No ratings recorded.</li>'}</ul>
            </li>`;
        }).join('')}</ul>`).join('');
        return `<section class="card sp-card" id="sp-ratings-history" aria-labelledby="sp-rh-title">
            <h3 class="card__title" id="sp-rh-title">Ratings history</h3>
            <p class="card__label">Each rated skill and its stored level. Squares show each rating, oldest first. Tap a skill for its ratings.</p>
            ${rows}
        </section>`;
    },

    // Certifications: the student's records, then "Not yet" for each tool the class's checkpoints demo
    // (checkpoint.certificationDemos) that the student has no record for
    certsHtml: function(d) {
        const E = escapeHtml;
        const sid = String(d.student.id);
        const tools = new Map((d.allInventory || []).map(i => [i.id, i]));
        const mine = (d.allCertifications || []).filter(c => String(c.studentId) === sid && !c.deletedAt);
        const have = new Set(mine.map(c => c.toolId));
        const actIds = new Set(this.classActivities(d).map(a => a.id));
        const wanted = new Set();
        (d.allCheckpoints || []).filter(c => actIds.has(c.activityId)).forEach(c => (c.certificationDemos || []).forEach(t => wanted.add(t)));
        const notYet = [...wanted].filter(t => !have.has(t) && tools.has(t));
        const rows = [
            ...mine.map(c => { const t = tools.get(c.toolId); return `<li class="sp-cert"><span>${E(t ? t.name : 'Unknown tool')}</span><span class="sp-cert__state">Certified ${E(this.shortDate(this.localDay(c.certifiedAt || c.createdAt)))}</span></li>`; }),
            ...notYet.map(t => `<li class="sp-cert sp-cert--no"><span>${E(tools.get(t).name)}</span><span class="sp-cert__state">Not yet</span></li>`)
        ];
        return `<section class="card sp-card" id="sp-certs" aria-labelledby="sp-certs-title">
            <h3 class="card__title" id="sp-certs-title">Certifications</h3>
            ${rows.length ? `<ul class="sp-list sp-list--plain">${rows.join('')}</ul>` : '<p class="sp-empty">No certifications yet.</p>'}
        </section>`;
    },

    // ---- D6, Standards: today's columns (Average, Last Activity; students.js standardsData) beside the evidence ----
    // An evidence piece: a graded submission, or a completed checkpoint, on an assignment that names the standard
    standardsFacts: function(d, standardData) {
        const sid = String(d.student.id);
        const acts = this.classActivities(d);
        const actIds = new Set(acts.map(a => a.id));
        const links = (d.allActivityStandards || []).filter(l => actIds.has(l.activityId));
        const today = getTodayString();
        const rows = (standardData || []).map(sd => {
            const ids = new Set(links.filter(l => l.standardId === sd.standard.id).map(l => l.activityId));
            const graded = d.allSubmissions.filter(s => String(s.studentId) === sid && ids.has(s.activityId) && s.status === 'graded' && !s.deletedAt).length;
            const cps = d.allCheckpoints.filter(c => ids.has(c.activityId) && !c.deletedAt);
            const done = cps.filter(cp => d.allCompletions.some(c => c.checkpointId === cp.id && String(c.studentId) === sid && c.completed)).length;
            const next = cps.filter(cp => cp.suggestedDate && cp.suggestedDate >= today && !d.allCompletions.some(c => c.checkpointId === cp.id && String(c.studentId) === sid && c.completed))
                .sort((a, b) => a.suggestedDate.localeCompare(b.suggestedDate))[0] || null;
            return { ...sd, pieces: graded + done, next };
        });
        const withEv = rows.filter(r => r.pieces > 0).length;
        const coming = rows.filter(r => !r.pieces && r.next).sort((a, b) => a.next.suggestedDate.localeCompare(b.next.suggestedDate));
        return { rows, withEv, total: rows.length, coming };
    },
    // Fix round (fix 6): today's sort links (Standard code, Average) as a working sort. Today's two rules
    // (students.js sortStandards): code (or name) A to Z; Average high to low, no average as 0. Ties keep code order.
    STD_SORTS: [['code', 'Standard code'], ['avg', 'Average']],
    sortStandardRows: function(rows, by) {
        const code = r => r.standard.code || r.standard.name || '';
        const out = rows.slice().sort((a, b) => code(a).localeCompare(code(b)));
        if (by === 'avg') out.sort((a, b) => (b.avgPercent || 0) - (a.avgPercent || 0));
        return out;
    },
    renderStandards: function(d, standardData) {
        const E = escapeHtml;
        const box = document.getElementById('student-standards-content');
        if (!box) return;
        const f = this.standardsFacts(d, standardData);
        const by = this._stdSort === 'avg' ? 'avg' : 'code';
        f.rows = this.sortStandardRows(f.rows, by);
        box.innerHTML = `
            <section class="card sp-card" id="sp-std-evidence" aria-labelledby="sp-std-title">
                <h3 class="card__title" id="sp-std-title">Standards with evidence</h3>
                <p class="card__label">From the assignments and checkpoints that name each standard. A piece is a graded assignment or a checked-off checkpoint.</p>
                <div class="filter-switch sp-filter" role="group" aria-label="Sort standards by" id="sp-std-sort">
                    ${this.STD_SORTS.map(([k, w]) => `<button type="button" class="btn btn--secondary${k === by ? ' active' : ''}" data-std-sort="${k}" aria-pressed="${k === by}">${w}</button>`).join('')}
                </div>
                <div class="sp-std-head" aria-hidden="true"><span>Standard</span><span>Evidence</span><span>Graded</span><span>Average</span><span>Last activity</span></div>
                <ul class="sp-std" id="sp-std-rows">${f.rows.map(r => `<li class="sp-std__row" data-standard-id="${r.standard.id}">
                    <span class="sp-std__name"><strong>${E(r.standard.code || '')}</strong> ${E(r.standard.name || '')}</span>
                    <span class="sp-std__pieces">${r.pieces ? `${r.pieces} piece${r.pieces === 1 ? '' : 's'}` : 'none yet'}</span>
                    <span class="sp-std__graded" aria-label="Graded assignments">${r.gradedCount} / ${r.linkedCount}</span>
                    <span class="sp-std__avg" aria-label="Average">${r.avgPercent != null ? r.avgPercent + '%' : '—'}</span>
                    <span class="sp-std__last" aria-label="Last activity">${r.lastDate ? E(parseDateString(String(r.lastDate).slice(0, 10)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) : '—'}</span>
                </li>`).join('')}</ul>
            </section>
            <section class="card sp-card" id="sp-std-coverage" aria-labelledby="sp-std-cov-title">
                <h3 class="card__title" id="sp-std-cov-title">Coverage</h3>
                <div class="sp-tiles">
                    <div class="stat-tile"><span class="stat-tile__label">With evidence</span><span class="stat-tile__number" id="sp-std-with">${f.withEv} of ${f.total}</span></div>
                    <div class="stat-tile"><span class="stat-tile__label">Not started</span><span class="stat-tile__number" id="sp-std-not">${f.total - f.withEv}</span></div>
                </div>
            </section>
            <section class="card sp-card" id="sp-std-coming" aria-labelledby="sp-std-coming-title">
                <h3 class="card__title" id="sp-std-coming-title">Coming up</h3>
                ${f.coming.length ? `<ul class="sp-list sp-list--plain">${f.coming.slice(0, 3).map(r => `<li>${E(r.standard.name || r.standard.code || '')} · CP${E(String(r.next.number != null ? r.next.number : ''))}, ${E(this.shortDate(r.next.suggestedDate))}</li>`).join('')}</ul>` : '<p class="sp-empty">No checkpoint coming up for a standard without evidence.</p>'}
            </section>`;
        box.querySelectorAll('[data-std-sort]').forEach(b => b.addEventListener('click', () => {
            this._stdSort = b.dataset.stdSort;
            this.renderStandards(d, standardData);
            const again = box.querySelector(`[data-std-sort="${this._stdSort}"]`);
            if (again) again.focus();
        }));
    },

    // ---- D7, Notes ----
    NOTE_FILTERS: [['all', 'All'], ['mine', 'My notes'], ['checkpoint', 'Checkpoint notes'], ['email', 'Emails sent'], ['contact', 'Contact']],
    kindOf: function(n) {
        if (n.entityType === 'checkpoint-observation') return 'checkpoint';
        if (n.entityType === 'email-log' || n.entityType === 'feedback-log') return 'email';
        if (typeof contactLog !== 'undefined' && contactLog.isContact(n)) return 'contact';
        return 'mine';
    },
    notesFor: async function(studentId) {
        const sid = String(studentId);
        const all = await db.notes.toArray();
        return all.filter(n => ['student', 'checkpoint-observation', 'email-log', 'feedback-log'].includes(n.entityType) && String(n.entityId) === sid && !n.deletedAt)
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    },
    // Option (b) of B33's review: a contact's follow-up reads done from its linked task (contactNoteId)
    followUpDone: function(note, tasks) {
        const t = tasks.find(x => x.contactNoteId != null && String(x.contactNoteId) === String(note.id));
        return t ? !!t.completed : !!note.followUpDoneAt;
    },
    renderNotes: async function(studentId) {
        const E = escapeHtml;
        const box = document.getElementById('notes-list-student');
        if (!box) return;
        const pick = this.NOTE_FILTERS.some(f => f[0] === pages.studentDetail._notesFilter) ? pages.studentDetail._notesFilter : 'all';
        const notes = await this.notesFor(studentId);
        const tasks = await db.tasks.toArray();
        const count = k => k === 'all' ? notes.length : notes.filter(n => this.kindOf(n) === k).length;
        const bar = document.getElementById('sp-notes-filter');
        if (bar) {
            bar.innerHTML = this.NOTE_FILTERS.map(([k, w]) => `<button type="button" class="btn btn--secondary${k === pick ? ' active' : ''}" data-notes-filter="${k}" aria-pressed="${k === pick}">${w} (${count(k)})</button>`).join('');
            bar.querySelectorAll('[data-notes-filter]').forEach(b => b.addEventListener('click', () => { pages.studentDetail._notesFilter = b.dataset.notesFilter; this.renderNotes(studentId); }));
        }
        const shown = pick === 'all' ? notes : notes.filter(n => this.kindOf(n) === pick);
        if (!shown.length) {
            box.innerHTML = `<p class="sp-empty" id="sp-notes-empty">${pick === 'contact' ? 'No contacts logged yet.' : pick === 'all' ? 'No notes yet.' : 'None of these yet.'}</p>`;
            return;
        }
        const kindWord = { mine: 'My note', checkpoint: 'Checkpoint', email: 'Email', contact: 'Contact' };
        const scrub = this.priv() ? await this.scrubber() : (t => t);
        box.innerHTML = shown.map(n => {
            const k = this.kindOf(n);
            const date = this.shortDate(this.localDay(n.createdAt));
            if (k === 'contact') {
                const done = this.followUpDone(n, tasks);
                const meta = [n.contactWho, n.contactHow, contactLog.shortDate(n.contactOn)].filter(Boolean).join(' · ') + (n.followUpOn ? (done ? ' · Follow-up done' : ` · Follow up ${contactLog.shortDate(n.followUpOn)}`) : '');
                return `<article class="card sp-note contact-log__entry" data-contact-id="${Number(n.id)}" data-kind="contact">
                    <div class="contact-log__head"><span class="chip contact-log__chip">Contact</span><span class="contact-log__meta">${E(meta)}</span></div>
                    <div class="sp-note__text">${E(scrub(n.content || ''))}</div>
                    <div class="contact-log__actions">
                        <button type="button" class="btn btn--secondary" data-contact-edit="${Number(n.id)}" aria-label="Edit contact of ${E(contactLog.shortDate(n.contactOn))}">Edit</button>
                        <button type="button" class="btn btn--ghost" data-contact-delete="${Number(n.id)}" aria-label="Delete contact of ${E(contactLog.shortDate(n.contactOn))}">Delete</button>
                    </div>
                </article>`;
            }
            return `<article class="card sp-note" data-note-id="${Number(n.id)}" data-kind="${k}">
                <div class="sp-note__head"><span class="sp-chip">${kindWord[k]}</span><span class="sp-note__date">${E(date)}</span>${n.atNextCheckIn ? '<span class="sp-chip sp-chip--accent">At next check-in</span>' : ''}</div>
                <div class="sp-note__text">${E(scrub(n.content || ''))}</div>
                ${k === 'mine' || k === 'checkpoint' ? `<div class="contact-log__actions"><button type="button" class="btn btn--ghost" data-note-delete="${Number(n.id)}" aria-label="Delete the note of ${E(date)}">Delete</button></div>` : ''}
            </article>`;
        }).join('');
        box.querySelectorAll('[data-contact-edit]').forEach(b => b.addEventListener('click', () => contactLog.openSheet(studentId, Number(b.dataset.contactEdit))));
        box.querySelectorAll('[data-contact-delete]').forEach(b => b.addEventListener('click', () => contactLog.remove(Number(b.dataset.contactDelete), studentId)));
        box.querySelectorAll('[data-note-delete]').forEach(b => b.addEventListener('click', () => this.deleteNote(Number(b.dataset.noteDelete), studentId)));
    },
    // In Privacy mode a note's words show other students' names as their ids
    scrubber: async function() {
        const list = excludeDeleted(await db.students.toArray());
        const pairs = [];
        list.forEach(s => {
            const id = this.idOf(s);
            const full = displayName(s);
            [full, s.firstName && s.lastName ? `${s.firstName} ${s.lastName}` : '', s.firstName, s.lastName].filter(x => x && String(x).trim().length > 1).forEach(n => pairs.push([String(n), id]));
        });
        pairs.sort((a, b) => b[0].length - a[0].length);
        return text => pairs.reduce((t, [n, id]) => t.split(n).join(id), String(text));
    },
    // Delete (row #89): today's confirm, then an Undo toast that puts the same record back
    deleteNote: async function(noteId, studentId) {
        const note = await db.notes.get(noteId);
        if (!note) return;
        if (!confirm('Delete this note?')) return;
        await db.notes.delete(noteId);
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        await this.renderNotes(studentId);
        ui.showUndoToast('Note deleted.', async () => {
            await db.notes.put(note);
            if (typeof driveSync !== 'undefined') driveSync.markDirty();
            await this.renderNotes(studentId);
        });
    }
};

// The tab row and Back, wired once (no inline handlers); the Alerts tab button is B11's (studentAlerts.js)
(function() {
    const wire = () => {
        document.querySelectorAll('#page-student-detail .sp-tabs .tab-btn[data-tab]').forEach(b => {
            if (b.dataset.tab === 'alerts' || b.dataset.wired) return;
            b.dataset.wired = 'true';
            b.addEventListener('click', () => pages.studentDetail.setTab(b.dataset.tab, b));
        });
        const back = document.getElementById('student-back');
        if (back && !back.dataset.wired) { back.dataset.wired = 'true'; back.addEventListener('click', () => pages.studentDetail.goBack()); }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();
})();
