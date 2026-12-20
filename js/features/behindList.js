// ============================================
// BEHIND LIST (i335 / i375a) — who is behind, per class period, and on what
// Her request: "I often learn a few days late that students are behind."
// Two kinds of entry, computed from the tables the app already keeps. This file writes nothing to
// the database and adds no alerts; the only thing it stores is, in this device's localStorage,
// which periods' pop-ups were already shown today (device-only, never synced or backed up).
//  missing   a GRADED assignment past its due date (endDate) and no turn-in recorded in the app (no
//            submission, or one still 'not-started' / 'in-progress'), or, on an assignment with a
//            Google Form (conclusion questions), no form response imported by Check Submissions
//  team      a team whose checkpoint target date (suggestedDate) has passed with no tick: no member
//            has that checkpoint marked complete (checkpointCompletions). Open assignments only;
//            once an assignment is past due its missing work shows instead.
// Lateness counts school days only (getSchoolDayPosition and the no-school calendar), so a
// checkpoint due Friday is 1 school day late on Monday. Students absent today (attendance) and
// archived students are skipped. An attendance status of 'excused' is skipped too, should one ever
// be recorded. i435: a student marked Excused for an assignment (submission.excused, Grading tab)
// is left out of that assignment's missing work only.
// i396 (her request, Nov 19): an assignment counts only while it is active (status missing or
// 'active'; never 'archived' or 'completed', never deleted) and, by default, only up to and
// including WINDOW_SCHOOL_DAYS school days after its due date (endDate). Each assignment can
// override that with behindListMode: 'auto' (missing means auto), 'always' (no day limit while
// active) or 'off' (never on the Behind card or the pop-up).
// ============================================

const behindList = {
    POPUP_KEY: 'behind-popup-shown',   // localStorage: { date, periods: [...] } — this device only
    WINDOW_SCHOOL_DAYS: 10,             // i396: two school weeks after the due date
    MODES: ['auto', 'always', 'off'],
    MODE_LABELS: { auto: 'Automatic (2 school weeks)', always: 'Keep until turned in', off: 'Leave off' },

    // i396: the assignment's Behind list choice ('auto' when missing or unknown)
    modeOf: function(a) {
        const m = a && a.behindListMode;
        return this.MODES.includes(m) ? m : 'auto';
    },

    // i396: active = not deleted, and status missing or 'active' (the app writes 'active'; 'archived'
    // and 'completed' are the ones that end it)
    isActiveActivity: function(a) {
        return !!a && !a.deletedAt && (a.status == null || a.status === '' || a.status === 'active');
    },

    // i396: may this assignment be on the list, `late` school days after its due date?
    inWindow: function(a, late) {
        const mode = this.modeOf(a);
        if (mode === 'off') return false;
        if (mode === 'always') return true;
        return late <= this.WINDOW_SCHOOL_DAYS;
    },

    // A graded assignment: one with points, a rubric, a Google Form or a Classroom link. A
    // complete/incomplete in-class activity with none of these is not graded and never listed.
    isGradedActivity: function(a) {
        if (!a || a.deletedAt || a.status === 'archived') return false;
        if (a.scoringType === 'points' || a.scoringType === 'rubric') return true;
        if (Number(a.defaultPoints) > 0) return true;
        if (this.hasForm(a)) return true;
        return this.hasClassroomLinks(a);
    },

    hasClassroomLinks: function(a) {
        return !!(a && a.classroomLinks && Object.keys(a.classroomLinks).length > 0);
    },

    hasForm: function(a) {
        return !!(a && (a.formUrl || a.formSpreadsheetId));
    },

    // School days after `due`, up to and including today (0 when not late)
    schoolDaysLate: function(due, today, niDays) {
        if (!due || String(due) >= today) return 0;
        const p = String(due).slice(0, 10).split('-');
        const next = addDaysToDateString(p.join('-'), 1);   // s730: the one date helper
        if (next > today) return 0;
        const pos = getSchoolDayPosition(today, next, today, niDays || []);
        return pos ? pos.currentDay : 0;
    },

    isSchoolDay: function(day, niDays) {
        return isSchoolDate(day, niDays || []);   // s730: the one school-day check
    },

    // ── i435 (B11): the missing-work plan for the webhook (spec ShopFlow_Spec_MissingWorkEmail_v2 §1, §3, §5) ──
    // Pure: no db reads or writes. d: { classes, students, activities, submissions }. One entry per live class
    // with its assignments that count (the Behind card's rule: active, graded, a Classroom link or a Form, not
    // "Leave off"). Each carries the assignment's uid, due date, Classroom course + coursework ids, its Form
    // reference, the switch value and the school emails of students marked Excused for it. No names, no
    // attendance, no grades. The app stores no class-to-Classroom-course link, so formCourse is always null
    // (the webhook logs a Form-only assignment as "no roster", spec §5).
    buildMissingPlan: function(d, pushedAt) {
        const S = x => String(x);
        const live = r => r && !r.deletedAt;
        const emailOf = new Map((d.students || []).filter(live).map(s => [S(s.id), String(s.email || '').trim().toLowerCase()]));
        const excusedBy = new Map();   // activity id -> Set of emails
        for (const sub of (d.submissions || [])) {
            if (!live(sub) || !sub.excused) continue;
            const email = emailOf.get(S(sub.studentId));
            if (!email) continue;
            if (!excusedBy.has(S(sub.activityId))) excusedBy.set(S(sub.activityId), new Set());
            excusedBy.get(S(sub.activityId)).add(email);
        }
        const classes = (d.classes || []).filter(c => live(c) && c.status !== 'archived').map(cls => {
            const assignments = (d.activities || [])
                .filter(a => S(a.classId) === S(cls.id) && this.isActiveActivity(a) && this.isGradedActivity(a)
                    && (this.hasClassroomLinks(a) || this.hasForm(a)) && this.modeOf(a) !== 'off')
                .sort((x, y) => S(x.endDate || '').localeCompare(S(y.endDate || '')) || S(x.uid || x.id).localeCompare(S(y.uid || y.id)))
                .map(a => ({
                    uid: a.uid || null,
                    dueDate: a.endDate ? S(a.endDate).slice(0, 10) : null,
                    classroom: Object.entries(a.classroomLinks || {})
                        .filter(([course, work]) => course && work && work !== 'PENDING_CREATE')
                        .map(([course, work]) => ({ courseId: S(course), courseWorkId: S(work) })),
                    form: this.hasForm(a) ? { formUrl: a.formUrl || null, formSpreadsheetId: a.formSpreadsheetId || null } : null,
                    formCourse: null,
                    mode: this.modeOf(a),
                    excusedEmails: [...(excusedBy.get(S(a.id)) || [])].sort()
                }));
            return { classUid: cls.uid || null, pushedAt, assignments };
        });
        return { pushedAt, classes };
    },

    // i435: send the plan (action queue_missing_plan). One request for all classes, each class stamped
    // with pushedAt (the webhook's staleness rule is per class). Quiet: never a toast, a banner or a wait
    // for the caller; one counts-only line in the activity log. `why` is 'end-class', 'assignment-save' or 'excused'.
    // Excused ticks come in runs (a row of students), so they share one push: each tick restarts a short
    // wait, and the plan goes once the ticks stop. It reads the database when it sends, so it carries every tick.
    _excusedPushTimer: null,
    _excusedPushWhy: null,
    pushMissingPlanSoon: function(why, waitMs) {
        if (this._excusedPushTimer) clearTimeout(this._excusedPushTimer);
        this._excusedPushWhy = why;
        this._excusedPushTimer = setTimeout(() => { this._excusedPushTimer = null; this.pushMissingPlan(why); }, waitMs || 1500);
    },

    // i435 fix 1 (META, Dec 15): a waiting push must not be lost when the tab closes or the iPad
    // suspends inside the wait (the morning run could then email an Excused student). On pagehide and
    // on visibilitychange to hidden, the waiting push goes at once (keepalive, so it can outlive the page).
    flushMissingPlanSoon: function() {
        if (!this._excusedPushTimer) return false;
        clearTimeout(this._excusedPushTimer);
        this._excusedPushTimer = null;
        this.pushMissingPlan(this._excusedPushWhy || 'excused', { keepalive: true });
        return true;
    },

    pushMissingPlan: async function(why, opts) {
        try {
            const url = appStorage.local.getItem('webhook_wildcat');
            if (appStorage.local.getItem('automations-enabled') !== 'true' || !url) return 'off';
            const [classes, students, activities, submissions] = await Promise.all([
                db.classes.toArray(), db.students.toArray(), db.activities.toArray(), db.submissions.toArray()
            ]);
            const plan = this.buildMissingPlan({ classes, students, activities, submissions }, new Date().toISOString());
            const nA = plan.classes.reduce((n, c) => n + c.assignments.length, 0);
            const nE = plan.classes.reduce((n, c) => n + c.assignments.reduce((m, a) => m + a.excusedEmails.length, 0), 0);
            let answer = 'lost';
            try {
                const body = JSON.stringify({ action: 'queue_missing_plan', token: appStorage.local.getItem('webhook_token') || '', ...plan });
                // keepalive only on a page-hide flush, and only under the browser's 64 KB keepalive limit
                const keepalive = !!(opts && opts.keepalive) && body.length < 60000;
                // betaAutomatic (B08, for the beta's send-blocker B02): every plan push is started by the app, not a
                // tap, so in the beta it is logged in the would-send log with no sheet. Ignored before B02.
                const opts2 = { method: 'POST', body, betaAutomatic: true };
                if (keepalive) opts2.keepalive = true;
                const res = await webhookFetch(url, opts2);
                const reply = await res.json();
                answer = reply && reply.replyLost ? 'lost' : (reply && reply.beta_would_send ? 'not sent (beta: sending is off)'
                    : (reply && reply.status === 'success' ? 'stored' : 'not stored'));
            } catch (e) { answer = 'lost'; }
            // Before her webhook stores plans it answers "not stored" every time: log that once a day per device,
            // so a run of Excused ticks doesn't fill the activity log. Every other answer is logged each time.
            let logIt = true;
            if (answer === 'not stored') {
                const today = getTodayString();
                if (appStorage.local.getItem('missing-plan-not-stored-day') === today) logIt = false;
                else appStorage.local.setItem('missing-plan-not-stored-day', today);
            }
            if (logIt) await logAction('sync', 'missingWorkPlan', null, `Missing-work plan (${why}): ${plan.classes.length} classes, ${nA} assignments, ${nE} excused; ${answer}`);
            return answer;
        } catch (e) {
            console.warn('Missing-work plan not sent:', e && e.message);
            return 'error';
        }
    },

    // Pure. d: { periodYearMap, classes, students, enrollments, activities, checkpoints, completions,
    // submissions, teams, teamMembers, attendanceToday, activeYear, yearStart? }
    // Returns one entry per class period that has a class, in period order:
    // { period, classId, className, missing: [...], teams: [...], counts: { missing, students, teams } }
    compute: function(d, today, niDays) {
        const S = x => String(x);
        const live = r => r && !r.deletedAt;
        const classById = new Map((d.classes || []).filter(live).map(c => [S(c.id), c]));
        const studentById = new Map((d.students || []).filter(s => live(s) && (s.status || 'active') !== 'archived').map(s => [S(s.id), s]));
        const away = new Set((d.attendanceToday || [])
            .filter(a => live(a) && a.date === today && a.period !== 'wildcat' && (a.status === 'absent' || a.status === 'excused'))
            .map(a => S(a.studentId)));
        const subBy = new Map();   // "activity|student" → the latest live submission
        for (const s of (d.submissions || [])) {
            if (!live(s)) continue;
            const k = S(s.activityId) + '|' + S(s.studentId);
            const prev = subBy.get(k);
            if (!prev || String(s.updatedAt || s.submittedAt || '') > String(prev.updatedAt || prev.submittedAt || '')) subBy.set(k, s);
        }
        const turnedIn = sub => !!sub && (sub.status === 'submitted' || sub.status === 'graded');
        const ticked = new Set((d.completions || []).filter(c => live(c) && c.completed).map(c => S(c.checkpointId) + '|' + S(c.studentId)));
        const name = s => (typeof displayName === 'function' ? displayName(s) : `${s.firstName || ''} ${s.lastName || ''}`.trim());
        const periods = Object.keys(d.periodYearMap || {}).filter(p => p !== 'wildcat' && classById.has(S(d.periodYearMap[p])))
            .sort((a, b) => (Number(a) || 0) - (Number(b) || 0) || a.localeCompare(b));
        const out = [];
        for (const period of periods) {
            const cls = classById.get(S(d.periodYearMap[period]));
            const seen = new Set();
            const roster = [];
            for (const e of (d.enrollments || [])) {
                if (!live(e) || S(e.period) !== S(period) || (e.schoolYear && d.activeYear && e.schoolYear !== d.activeYear)) continue;
                if (e.endedOn && S(e.endedOn).slice(0, 10) <= today) continue;   // i430: ended (the enrollmentEnded rule, kept pure)
                const s = studentById.get(S(e.studentId));
                if (!s || seen.has(S(s.id))) continue;
                seen.add(S(s.id));
                roster.push(s);
            }
            roster.sort(sortByStudentName);
            const acts = (d.activities || []).filter(a => this.isActiveActivity(a) && this.modeOf(a) !== 'off' && S(a.classId) === S(cls.id));

            // 1. Missing graded work
            const missing = [];
            // i445: each student's own due date (dueDateFor: an extension, else endDate, moved on by this device's
            // "Extended time" accommodation, B28) decides late and how late
            const graded = acts.filter(a => this.isGradedActivity(a) && a.endDate && (!d.yearStart || a.endDate >= d.yearStart))
                .sort((x, y) => S(x.endDate).localeCompare(S(y.endDate)) || S(x.name).localeCompare(S(y.name)));
            for (const s of roster) {
                if (away.has(S(s.id))) continue;
                for (const a of graded) {
                    const sub = subBy.get(S(a.id) + '|' + S(s.id));
                    if (sub && sub.excused) continue;   // i435: Excused for this assignment
                    const due = dueDateFor(a, sub, { student: s, nonInstructionalDays: niDays });   // B28: and this device's Extended time
                    const late = this.schoolDaysLate(due, today, niDays);
                    if (!(late > 0 && this.inWindow(a, late))) continue;
                    let reason = null;
                    // The app can't see Classroom turn-ins, so the words say what it knows: no turn-in
                    // recorded here. A Classroom-only assignment (links, no Form) says Classroom wasn't checked.
                    if (!turnedIn(sub)) reason = 'no turn-in recorded' + (this.hasClassroomLinks(a) && !this.hasForm(a) ? ' (Classroom not checked)' : '');
                    else if (this.hasForm(a) && sub.status !== 'graded' && !sub.formResponses) reason = 'no form response';
                    if (!reason) continue;
                    missing.push({ studentId: s.id, name: name(s), activityId: a.id, activityName: a.name || 'Assignment', dueDate: due, daysLate: late, reason, extended: due !== S(a.endDate).slice(0, 10) });
                }
            }

            // 2. Teams late on a checkpoint (open assignments only)
            const teams = [];
            const periodTeams = (d.teams || []).filter(t => live(t) && S(t.classId) === S(cls.id) && (t.period == null || t.period === '' || S(t.period) === S(period)))
                .sort((x, y) => S(x.name).localeCompare(S(y.name)));
            for (const a of acts) {
                if (a.endDate && a.endDate < today) continue;
                // i396: the same rule, keyed to the assignment's due date (always 0 days here: open only)
                if (!this.inWindow(a, this.schoolDaysLate(a.endDate, today, niDays))) continue;
                const cps = (d.checkpoints || []).filter(c => live(c) && S(c.activityId) === S(a.id) && c.suggestedDate)
                    .map(c => ({ c, late: this.schoolDaysLate(String(c.suggestedDate).slice(0, 10), today, niDays) }))
                    .filter(x => x.late > 0)
                    .sort((x, y) => (Number(x.c.number) || 0) - (Number(y.c.number) || 0));
                if (!cps.length) continue;
                for (const t of periodTeams) {
                    const members = (d.teamMembers || []).filter(m => live(m) && S(m.teamId) === S(t.id))
                        .map(m => studentById.get(S(m.studentId))).filter(Boolean);
                    const here = members.filter(s => !away.has(S(s.id)));
                    if (!here.length) continue;   // the whole team is away today
                    if (members.every(s => turnedIn(subBy.get(S(a.id) + '|' + S(s.id))))) continue;   // work is in
                    const lateCps = cps.filter(x => !members.some(s => ticked.has(S(x.c.id) + '|' + S(s.id))));
                    if (!lateCps.length) continue;
                    const first = lateCps[0];
                    teams.push({
                        teamId: t.id, teamName: t.name || 'Team', activityId: a.id, activityName: a.name || 'Assignment',
                        checkpointId: first.c.id, number: first.c.number, title: first.c.title || '',
                        dueDate: String(first.c.suggestedDate).slice(0, 10), daysLate: first.late, moreLate: lateCps.length - 1
                    });
                }
            }
            out.push({
                period: S(period), classId: cls.id, className: cls.name || '',
                missing, teams,
                counts: { missing: missing.length, students: new Set(missing.map(m => S(m.studentId))).size, teams: new Set(teams.map(t => S(t.teamId))).size }
            });
        }
        return out;
    },

    // Reads the tables and runs compute (reads only)
    load: async function(today) {
        today = today || getTodayString();
        const [periodMap, classes, students, enrollments, activities, checkpoints, completions, submissions, teams, teamMembers, attendanceToday, activeYear, niDays, yearSetting] = await Promise.all([
            db.settings.get('period-year-map'), db.classes.toArray(), db.students.toArray(), db.enrollments.toArray(),
            db.activities.toArray(), db.checkpoints.toArray(), db.checkpointCompletions.toArray(), db.submissions.toArray(),
            db.teams.toArray(), db.teamMembers.toArray(), db.attendance.where('date').equals(today).toArray(),
            getActiveSchoolYear(), getActiveNonInstructionalDays(), db.settings.get('school-year')
        ]);
        const yearStart = yearSetting && yearSetting.value && yearSetting.value.start ? String(yearSetting.value.start).slice(0, 10) : null;
        const d = { periodYearMap: (periodMap && periodMap.value) || {}, classes, students, enrollments, activities, checkpoints, completions, submissions, teams, teamMembers, attendanceToday, activeYear, yearStart };
        return { today, niDays, periods: this.compute(d, today, niDays) };
    },

    // ---- Words ----
    plural: function(n, one, many) { return `${n} ${n === 1 ? one : many}`; },

    countsText: function(p) {
        const parts = [];
        if (p.counts.missing) parts.push(`${p.counts.missing} missing`);
        if (p.counts.teams) parts.push(this.plural(p.counts.teams, 'team late', 'teams late'));
        return parts.length ? parts.join(', ') : 'nobody behind';
    },

    // "Tue" within the last week, else "Oct 28"
    dayLabel: function(dateStr, today) {
        const p = String(dateStr).split('-');
        const d = new Date(p[0], p[1] - 1, p[2]);
        const t = String(today).split('-');
        const days = Math.round((new Date(t[0], t[1] - 1, t[2]) - d) / 86400000);
        return days >= 0 && days < 7
            ? d.toLocaleDateString('en-US', { weekday: 'short' })
            : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    },

    lateText: function(n) { return this.plural(n, 'school day late', 'school days late'); },

    missingLine: function(m, today) {
        return `${m.name}: ${m.activityName} (${m.reason}; due ${this.dayLabel(m.dueDate, today)}, ${this.lateText(m.daysLate)})`;
    },

    teamLine: function(t, today) {
        const more = t.moreLate ? ` (+${t.moreLate} more late)` : '';
        return `${t.teamName}: ${t.activityName}, CP ${t.number}${t.title ? ' ' + t.title : ''} was due ${this.dayLabel(t.dueDate, today)}: ${this.lateText(t.daysLate)}${more}`;
    },

    // One period's block. Names only when showNames (her screen may be projected).
    periodHtml: function(p, today, showNames) {
        const head = `<div class="behind-period__head"><strong>Period ${escapeHtml(p.period)}</strong>${p.className ? ' · ' + escapeHtml(p.className) : ''}: <span class="behind-period__counts">${escapeHtml(this.countsText(p))}</span></div>`;
        if (!showNames || (!p.missing.length && !p.teams.length)) return `<div class="behind-period" data-period="${escapeHtml(p.period)}">${head}</div>`;
        const items = [
            ...p.missing.map(m => `<li class="behind-item behind-item--missing">${escapeHtml(this.missingLine(m, today))}</li>`),
            ...p.teams.map(t => `<li class="behind-item behind-item--team">${escapeHtml(this.teamLine(t, today))}</li>`)
        ].join('');
        return `<div class="behind-period" data-period="${escapeHtml(p.period)}">${head}<ul class="behind-period__list">${items}</ul></div>`;
    },

    // ---- Pop-up memory (this device only) ----
    popupShown: function(today, period) {
        try {
            const v = JSON.parse(appStorage.local.getItem(this.POPUP_KEY) || 'null');
            return !!(v && v.date === today && Array.isArray(v.periods) && v.periods.includes(String(period)));
        } catch (e) { return false; }
    },

    markPopupShown: function(today, period) {
        let v = null;
        try { v = JSON.parse(appStorage.local.getItem(this.POPUP_KEY) || 'null'); } catch (e) { v = null; }
        if (!v || v.date !== today || !Array.isArray(v.periods)) v = { date: today, periods: [] };
        if (!v.periods.includes(String(period))) v.periods.push(String(period));
        try { appStorage.local.setItem(this.POPUP_KEY, JSON.stringify(v)); } catch (e) { /* storage full: shows again */ }
    }
};

// i435 fix 1 (META, Dec 15): send a waiting Excused push at once when the page is hidden or closed
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.addEventListener('pagehide', () => behindList.flushMissingPlanSoon());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') behindList.flushMissingPlanSoon(); });
}
