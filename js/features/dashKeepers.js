// ============================================
// R2 DASHBOARD KEEPERS (K1-K4), teacher view only
// Her rulings, Oct 31 dream session (ShopFlow_Task_ClaudeCode_R2_v1.md). Everything here is built
// from data the app already holds on this device. The only writes are K2's per-student snooze rows
// and K4's mirrorDays row, both in the synced natural-key settings table (no new table, no Dexie
// version). Nothing is ever deleted: Undo and expiry write or ignore, never remove (Q1).
// The section is never drawn in privacy mode (s920, K0): it is absent from the DOM, not hidden.
// ============================================

// K2: Checked in hides a student for the check-in day plus the next 3 school days (META's reading)
const SNOOZE_SCHOOL_DAYS = 3;
// K3: the tier lines are the engine's own Developing and Proficient level values (70, 85), and the
// labels use the engine's level names (Q4): "below Developing", "below Proficient"
const REGRESSION_TIER_LINES = [MASTERY_DEFAULTS.levelValues.developing, MASTERY_DEFAULTS.levelValues.proficient];
const REGRESSION_TIER_LABELS = {
    [MASTERY_DEFAULTS.levelValues.developing]: 'below ' + masteryEngine.LEVEL_NAMES.developing,
    [MASTERY_DEFAULTS.levelValues.proficient]: 'below ' + masteryEngine.LEVEL_NAMES.proficient
};
// K4: "Students I haven't rated or noted in X school days", X by default
const MIRROR_DAYS_DEFAULT = 10;

const dashKeepers = {
    ABSENCE_WINDOW: 10,   // K1: the last 10 school days
    ABSENCE_MIN: 2,       // K1: 2 or more absences
    TOP_PER_PERIOD: 3,    // K2

    // ---- school days (the app's own helpers: weekends and no-school days skipped, Q10) ----
    // TODO (merge note, R7): once s730 (#133) is in this branch's base, point isSchoolDay and addDays at
    // s730's isSchoolDate and addDaysToDateString (R2 Q10: never a second helper). Same results today.
    addDays: function(d, n) {
        const p = String(d).split('-');
        return formatDateString(new Date(p[0], p[1] - 1, Number(p[2]) + n));
    },

    isSchoolDay: function(d, niDays) {
        return !!getSchoolDayPosition(d, d, d, niDays || []);
    },

    // The last n school days ending on or before `end`, newest first
    lastSchoolDays: function(end, n, niDays) {
        const out = [];
        let d = end;
        for (let guard = 0; out.length < n && guard < 800; guard++) {
            if (this.isSchoolDay(d, niDays)) out.push(d);
            d = this.addDays(d, -1);
        }
        return out;
    },

    // The school day n after `from` (n >= 1), `from` itself not counted
    schoolDayAfter: function(from, n, niDays) {
        return nthSchoolDayDate(this.addDays(from, 1), n, niDays || []);
    },

    dateOf: function(x) { return String(x || '').slice(0, 10); },

    // ---- K1: 2+ absences in the last 10 school days ----
    // Class periods only (Wildcat marks don't count); late is not absent; there is no excused status (Q3).
    // Today is in the window once attendance has been taken today (any class-period mark).
    absenceFlags: function({ today, niDays, students, attendance }) {
        const takenToday = attendance.some(a => a.date === today && a.period !== 'wildcat' && a.status && a.status !== 'unmarked');
        const end = takenToday ? today : this.addDays(today, -1);
        const days = new Set(this.lastSchoolDays(end, this.ABSENCE_WINDOW, niDays));
        const live = new Map(students.map(s => [String(s.id), s]));
        const per = new Map();
        for (const a of attendance) {
            if (a.status !== 'absent' || a.period === 'wildcat' || !days.has(a.date)) continue;
            const k = String(a.studentId);
            if (!live.has(k)) continue;
            if (!per.has(k)) per.set(k, new Set());
            per.get(k).add(a.date);
        }
        return [...per].filter(([, set]) => set.size >= this.ABSENCE_MIN)
            .map(([k, set]) => ({ student: live.get(k), count: set.size, of: this.ABSENCE_WINDOW }))
            .sort((a, b) => b.count - a.count || sortByStudentName(a.student, b.student));
    },

    // ---- K2: top 3 per period in s910's order, with the snooze ----
    snoozeKey: function(uid) { return 'dashSnooze:' + uid; },

    isSnoozed: function(value, today) {
        return !!(value && value.until && today <= value.until);
    },

    snoozeUntil: function(today, niDays, days) {
        return this.schoolDayAfter(today, days == null ? SNOOZE_SCHOOL_DAYS : days, niDays);
    },

    // periods: [{ period, studentIds: Set of String ids }]; items: alertOrder-sorted items
    topPerPeriod: function({ periods, items, snoozed, n }) {
        const top = n || this.TOP_PER_PERIOD;
        return periods.map(p => {
            const ranked = [];
            const seen = new Set();
            for (const it of items) {
                if (it.linkedEntityType !== 'student' || it.linkedEntityId == null) continue;
                const id = String(it.linkedEntityId);
                if (!p.studentIds.has(id) || seen.has(id)) continue;
                seen.add(id);
                ranked.push({ studentId: id, item: it });
            }
            return {
                period: p.period,
                top: ranked.filter(r => !snoozed.has(r.studentId)).slice(0, top),
                snoozed: ranked.filter(r => snoozed.has(r.studentId))
            };
        });
    },

    checkIn: async function(student, today, niDays) {
        if (!student || !student.uid) throw new Error('This student has no uid yet');
        const until = this.snoozeUntil(today, niDays);
        await db.settings.put({ key: this.snoozeKey(student.uid), value: { until, setAt: new Date().toISOString() } });
    },

    // Undo never deletes (deletion sync doesn't cover settings): it writes a cleared value
    undoCheckIn: async function(student) {
        if (!student || !student.uid) return;
        const now = new Date().toISOString();
        await db.settings.put({ key: this.snoozeKey(student.uid), value: { until: null, setAt: now, clearedAt: now } });
    },

    // ---- K3: the regression flag, from the engine's own scores (never recomputed here) ----
    // observations: one student's ratings on one skill. Returns { label, before, after } or null.
    regressionFlag: function(observations, cfg, mode) {
        const ordered = masteryEngine.ordered(observations);
        if (ordered.length < 2) return null;
        const now = masteryEngine.scoreHistory(ordered, cfg, mode).raw;
        const prev = masteryEngine.scoreHistory(ordered.slice(0, -1), cfg, mode).raw;
        const lines = REGRESSION_TIER_LINES.slice().sort((a, b) => a - b);
        const crossed = lines.filter(line => prev >= line && now < line);
        if (crossed.length) {
            return { label: REGRESSION_TIER_LABELS[crossed[0]], before: masteryEngine.round1(prev), after: masteryEngine.round1(now) };
        }
        if (ordered.length >= 3) {
            const prev2 = masteryEngine.scoreHistory(ordered.slice(0, -2), cfg, mode).raw;
            if (now < prev && prev < prev2) return { label: 'two drops in a row', before: masteryEngine.round1(prev), after: masteryEngine.round1(now) };
        }
        return null;
    },

    // ---- K4: MIRROR v1 ----
    // Students with no skill observation and no note (student notes, checkpoint quick notes) in the
    // last X school days (today counted), oldest first; never-touched students first of all.
    mirrorStudents: function({ today, niDays, days, students, observations, notes }) {
        const window = this.lastSchoolDays(today, days, niDays);
        const start = window.length ? window[window.length - 1] : today;
        const last = new Map();
        const touch = (sid, d) => {
            const k = String(sid);
            if (!d) return;
            if (!last.has(k) || last.get(k) < d) last.set(k, d);
        };
        for (const o of observations) if (!o.deletedAt) touch(o.studentId, this.dateOf(o.observedAt || o.createdAt));
        for (const n of notes) {
            if (n.entityType === 'student' || n.entityType === 'checkpoint-observation') touch(n.entityId, this.dateOf(n.createdAt));
        }
        return students.filter(s => !(last.get(String(s.id)) >= start))
            .map(s => ({ student: s, last: last.get(String(s.id)) || null }))
            .sort((a, b) => (a.last || '').localeCompare(b.last || '') || sortByStudentName(a.student, b.student));
    },

    // Skills assessable in her skills-graded classes (activities' skill links) with no rating since `since`
    mirrorSkills: function({ since, skills, activities, activitySkills, checkpoints, gradedClassIds, observations }) {
        const S = x => String(x);
        const graded = new Set([...gradedClassIds].map(S));
        const acts = activities.filter(a => !a.deletedAt && graded.has(S(a.classId)));
        const actIds = new Set(acts.map(a => S(a.id)));
        const assessable = new Set();
        for (const a of acts) for (const e of (Array.isArray(a.skillsAssessed) ? a.skillsAssessed : [])) if (e && e.skillId != null) assessable.add(S(e.skillId));
        for (const l of activitySkills) if (!l.deletedAt && actIds.has(S(l.activityId))) assessable.add(S(l.skillId));
        for (const c of checkpoints) if (!c.deletedAt && actIds.has(S(c.activityId))) for (const id of (c.skillsAssessable || [])) assessable.add(S(id));
        const rated = new Set(observations.filter(o => !o.deletedAt && this.dateOf(o.observedAt || o.createdAt) >= since).map(o => S(o.skillId)));
        return skills.filter(k => !k.deletedAt && !k.retired && !k.mergedInto && assessable.has(S(k.id)) && !rated.has(S(k.id)))
            .sort((a, b) => String(a.category || '').localeCompare(String(b.category || '')) || String(a.name || '').localeCompare(String(b.name || '')));
    },

    mirrorDays: async function() {
        const row = await db.settings.get('mirrorDays');
        const n = row ? parseInt(row.value, 10) : NaN;
        return Number.isInteger(n) && n > 0 ? n : MIRROR_DAYS_DEFAULT;
    },

    setMirrorDays: async function(n) {
        const v = parseInt(n, 10);
        if (!Number.isInteger(v) || v < 1 || v > 60) return;
        await db.settings.put({ key: 'mirrorDays', value: v });
    },

    // ---- Loading (reads only) ----
    load: async function(today) {
        today = today || getTodayString();
        const niDays = await getActiveNonInstructionalDays();
        const activeYear = await getActiveSchoolYear();
        const mapRow = await db.settings.get('period-year-map');
        const periodMap = (mapRow && mapRow.value) || {};
        const students = excludeDeleted(await db.students.toArray()).filter(s => (s.status || 'active') === 'active');
        const live = new Map(students.map(s => [String(s.id), s]));
        // TODO (merge note, R7): once i430 (#128) is in this branch's base, add && !enrollmentEnded(e, today)
        const enrollments = (await db.enrollments.toArray()).filter(e => !e.deletedAt && (!e.schoolYear || e.schoolYear === activeYear) && String(e.period) !== 'wildcat');
        const classPeriods = Object.keys(periodMap).filter(p => p !== 'wildcat' && periodMap[p] != null)
            .sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0) || a.localeCompare(b));
        const periods = classPeriods.map(p => ({
            period: p,
            classId: periodMap[p],
            studentIds: new Set(enrollments.filter(e => String(e.period) === p && live.has(String(e.studentId))).map(e => String(e.studentId)))
        }));
        const current = new Set();
        periods.forEach(p => p.studentIds.forEach(id => current.add(id)));
        const myStudents = students.filter(s => current.has(String(s.id)));

        const attendance = (await db.attendance.toArray());
        const items = alertOrder.sort(alertOrder.collect(await db.alerts.toArray(), await db.tasks.toArray()));
        const settings = await db.settings.toArray();
        const snoozed = new Set();
        const snoozeRows = new Map(settings.filter(r => String(r.key).startsWith('dashSnooze:')).map(r => [String(r.key).slice('dashSnooze:'.length), r.value]));
        for (const s of myStudents) if (s.uid && this.isSnoozed(snoozeRows.get(s.uid), today)) snoozed.add(String(s.id));
        const missingUid = myStudents.filter(s => !s.uid).length;

        const observations = excludeDeleted(await db.skillObservations.toArray());
        const activities = excludeDeleted(await db.activities.toArray());
        const actClass = new Map(activities.map(a => [String(a.id), a.classId]));
        const classIds = [...new Set(periods.map(p => String(p.classId)))];
        const gradedClassIds = new Set();
        const classCfg = new Map();
        for (const c of classIds) {
            const mode = await getClassMasteryMode(c);
            if (isSkillsGradedMode(mode)) {
                gradedClassIds.add(c);
                classCfg.set(c, { cfg: await masteryEngine.configFor(c), mode });
            }
        }
        const skills = excludeDeleted(await db.skills.toArray());
        const skillMap = new Map(skills.map(k => [String(k.id), k]));

        // K3: one flag per student/skill pair, skills-graded classes only
        const pairs = new Map();
        for (const o of observations) {
            const cls = String(actClass.get(String(o.activityId)));
            if (!classCfg.has(cls) || !current.has(String(o.studentId))) continue;
            const k = `${o.studentId}|${o.skillId}|${cls}`;
            if (!pairs.has(k)) pairs.set(k, []);
            pairs.get(k).push(o);
        }
        const regressions = [];
        for (const [k, obs] of pairs) {
            const [sid, skillId, cls] = k.split('|');
            const { cfg, mode } = classCfg.get(cls);
            const flag = this.regressionFlag(obs, cfg, mode);
            if (flag) regressions.push({ student: live.get(sid), skill: skillMap.get(skillId) || { name: 'Skill ' + skillId }, ...flag });
        }
        regressions.sort((a, b) => sortByStudentName(a.student, b.student) || String(a.skill.name).localeCompare(String(b.skill.name)));

        const days = await this.mirrorDays();
        const notes = await db.notes.toArray();
        const yearRow = await db.settings.get('school-year');
        const since = (yearRow && yearRow.value && yearRow.value.start) || `${String(activeYear).slice(0, 4)}-07-01`;

        return {
            today, niDays, days, missingUid, periods,
            absences: this.absenceFlags({ today, niDays, students: myStudents, attendance }),
            top: this.topPerPeriod({ periods, items, snoozed }),
            snoozedStudents: myStudents.filter(s => snoozed.has(String(s.id))),
            live,
            regressions,
            mirrorStudents: this.mirrorStudents({ today, niDays, days, students: myStudents, observations, notes }),
            mirrorSkills: this.mirrorSkills({ since, skills, activities, activitySkills: await db.activitySkills.toArray(), checkpoints: await db.checkpoints.toArray(), gradedClassIds, observations }),
            semesterStart: since
        };
    }
};
