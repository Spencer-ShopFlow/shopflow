// ============================================
// Beta B15 (i619): the numbers the course page shows, each from today's rule, in one place so the old
// pages and the course page read the same helper (no second calculation).
//   - periodsFor:            the course's periods (the menu's rule, B10: period-year-map plus cls.periods)
//   - assignmentTeamProgress: today's Assignments page "Progress Overview" team rows (row #108); that page
//                             now calls this helper too, so C4's "Teams done with each checkpoint" is the same count
//   - attendanceSummary:     the student overview's attendance rule (row #82, students.js renderStudentDetail)
//   - missingCount:          the student page's Assignments tab "Missing" count: D3's own rule (I649, i649:
//                            studentPage.missingCount, js/features/studentPage.js)
//   - alertCount:            the student's open alerts: B11's per-student list (studentAlerts.load, the Alerts tab's),
//                            or, given a plain list, today's alert list (alertOrder.collect, the dashboard's list)
//   - statusOf:              today's Active / Upcoming / Past rule (activities.js loadAssignmentProgressCards)
//   - levelCounts:           students at each level of the one engine (masteryEngine.recomputeAll through
//                            skillsSummary.entryFor / skillsSummary.rows, B16's grid's reader; B15 fix 6)
// Reads only; writes nothing.
// ============================================
/* global skillsSummary, studentPage */
const courseData = {
    LEVELS: ['Beginning', 'Developing', 'Proficient', 'Advanced'],

    periodsFor: function(cls, periodMap) {
        if (!cls) return [];
        const fromMap = Object.entries(periodMap || {}).filter(([, id]) => id != null && id !== '' && String(id) === String(cls.id)).map(([p]) => String(p));
        return [...new Set(fromMap.concat((cls.periods || []).map(String)))].filter(p => p !== 'wildcat').sort((a, b) => Number(a) - Number(b));
    },

    // Today's assignment progress section, team level (row #108). Same filters as before: the class's periods
    // from period-year-map, this school year's enrollments, active students; a team counts a checkpoint
    // when every member on it is marked complete there.
    assignmentTeamProgress: function({ activity, checkpoints, classPeriodsMap, enrollments, activeYear, teams, teamMembers, studentMap, completions }) {
        const cps = checkpoints.filter(cp => cp.activityId === activity.id).sort((a, b) => a.number - b.number);
        const totalCps = cps.length;
        const periodsForClass = Object.entries(classPeriodsMap || {})
            .filter(([, cId]) => parseInt(cId) === activity.classId)
            .map(([period]) => period);
        const enrolledStudentIds = [...new Set(
            enrollments
                .filter(e => periodsForClass.includes(String(e.period)) && (!e.schoolYear || e.schoolYear === activeYear))
                .map(e => e.studentId)
        )].filter(sid => studentMap.has(sid));
        const done = (cp, sid) => completions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed);
        const classTeams = teams.filter(t => t.classId === activity.classId);
        const teamsData = [];
        const studentsOnTeams = new Set();
        for (const team of classTeams) {
            const memberIds = teamMembers
                .filter(tm => tm.teamId === team.id)
                .map(tm => tm.studentId)
                .filter(sid => enrolledStudentIds.includes(sid) && studentMap.has(sid));
            if (memberIds.length === 0) continue;
            memberIds.forEach(sid => studentsOnTeams.add(sid));
            const memberProgress = memberIds.map(sid => ({ student: studentMap.get(sid), completed: cps.filter(cp => done(cp, sid)).length }));
            const cpDone = cps.map(cp => memberIds.every(sid => done(cp, sid)));
            const teamCompletedCps = cpDone.filter(Boolean).length;
            memberProgress.sort((a, b) => sortByStudentName(a.student, b.student));
            teamsData.push({ team, memberIds, teamCompletedCps, memberProgress, cpDone });
        }
        const unaffiliatedProgress = enrolledStudentIds.filter(sid => !studentsOnTeams.has(sid))
            .map(sid => ({ student: studentMap.get(sid), completed: cps.filter(cp => done(cp, sid)).length }))
            .filter(x => x.student)
            .sort((a, b) => sortByStudentName(a.student, b.student));
        return { checkpoints: cps, totalCps, teamsData, unaffiliatedProgress };
    },

    // Per checkpoint: how many teams are done with it (C4's "Teams done with each checkpoint")
    checkpointCounts: function(progress) {
        return progress.checkpoints.map((cp, i) => ({ checkpoint: cp, done: progress.teamsData.filter(t => t.cpDone[i]).length, of: progress.teamsData.length }));
    },

    attendanceSummary: function(studentId, attendance, niDays) {
        const recs = attendance.filter(r => String(r.studentId) === String(studentId) && !isNoSchoolDate(r.date, niDays || []));
        const total = recs.length;
        const absent = recs.filter(r => (r.status || '').toLowerCase() === 'absent').length;
        const late = recs.filter(r => (r.status || '').toLowerCase() === 'late').length;
        const present = total - absent - late;
        return { total, absent, late, present, pct: total > 0 ? Math.round((present / total) * 100) : 0 };
    },

    // I649 (i649): F1's Missing is D3's "Missing (n)", by D3's own code (dueDateFor: extensions, Extended time over
    // the no-school days; endDate, not the old dueDate field). niDays: the active no-school days, loaded once per table.
    missingCount: function(student, activities, submissions, today, niDays) {
        return studentPage.missingCount(student, activities, submissions, today, niDays);
    },

    // items: studentAlerts.load()'s result (B11: that student's own alerts, as the Alerts tab counts them),
    // or a plain alert list (today's rule: the alerts linked to that student)
    alertCount: function(studentId, items) {
        if (items && items.byStudent instanceof Map) {
            const e = items.byStudent.get(String(studentId));
            return e ? e.items.length : 0;
        }
        return (items || []).filter(it => it.linkedEntityType === 'student' && String(it.linkedEntityId) === String(studentId)).length;
    },

    statusOf: function(a, today) {
        if (!a || !a.startDate || !a.endDate) return null;
        if (today >= a.startDate && today <= a.endDate) return 'now';
        if (today < a.startDate) return 'coming';
        return 'done';
    },

    // B15 fix 6 (META, Dec 23, from B16's review): "Skills this unit" counts the one engine's levels, read the way
    // B16's grid (F4) reads them: masteryEngine.recomputeAll's result, each student's entry by skillsSummary.entryFor
    // and each skill by skillsSummary.rows (B08's R5 reader). A skill outside a student's opportunity set, or in it
    // with no evidence yet (rows() gives level null), counts as not rated. No second calculation, no db.skillLevels.
    // Until B08 (R5, js/features/skillsSummary.js) is in this tree, the same two fields are read straight from the
    // engine's entry (skillId; level only when assessed), which is what rows() returns for them.
    engineEntry: function(result, studentId) {
        if (typeof skillsSummary !== 'undefined') return skillsSummary.entryFor(result, studentId);
        return result && Array.isArray(result.students) ? (result.students.find(s => String(s.studentId) === String(studentId)) || null) : null;
    },
    engineRows: function(cat) {
        if (typeof skillsSummary !== 'undefined') return skillsSummary.rows(cat);
        return ((cat && cat.skills) || []).map(s => ({ skillId: String(s.skillId), assessed: !!s.assessed, level: s.assessed ? s.level : null }));
    },
    levelCounts: function(skillIds, studentIds, result) {
        const level = new Map();   // "student|skill" -> the engine's level (assessed skills only)
        studentIds.forEach(sid => {
            const entry = this.engineEntry(result, sid);
            if (!entry) return;
            ['technical', 'professional'].forEach(k => this.engineRows(entry[k]).forEach(r => { if (r.level) level.set(String(sid) + '|' + String(r.skillId), r.level); }));
        });
        return skillIds.map(skillId => {
            const counts = { Beginning: 0, Developing: 0, Proficient: 0, Advanced: 0, none: 0 };
            studentIds.forEach(sid => {
                const lv = level.get(String(sid) + '|' + String(skillId));
                if (lv && counts[lv] !== undefined) counts[lv]++;
                else counts.none++;
            });
            return { skillId: String(skillId), counts };
        });
    }
};
