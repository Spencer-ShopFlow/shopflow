// ============================================
// Beta B15 (i619): the numbers the course page shows, each from today's rule, in one place so the old
// pages and the course page read the same helper (no second calculation).
//   - periodsFor:            the course's periods (the menu's rule, B10: period-year-map plus cls.periods)
//   - assignmentTeamProgress: today's Assignments page "Progress Overview" team rows (row #108); that page
//                             now calls this helper too, so C4's "Teams done with each checkpoint" is the same count
//   - attendanceSummary:     the student overview's attendance rule (row #82, students.js renderStudentDetail)
//   - missingCount:          the student page's Assignments tab "Missing" count (students.js renderAssignmentsTab)
//   - alertCount:            the student's open alerts in today's alert list (alertOrder.collect, the dashboard's list)
//   - statusOf:              today's Active / Upcoming / Past rule (activities.js loadAssignmentProgressCards)
//   - levelCounts:           students at each stored level (db.skillLevels, isLevelLive), the Skills page's read
// Reads only; writes nothing.
// ============================================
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

    missingCount: function(student, activities, submissions, today) {
        const subs = new Map(submissions.filter(s => s.studentId === student.id).map(s => [s.activityId, s]));
        return excludeDeleted(activities).filter(a => a.classId === student.classId).filter(a => {
            const sub = subs.get(a.id);
            return a.dueDate && a.dueDate < today && (!sub || sub.status === 'not-started');
        }).length;
    },

    alertCount: function(studentId, items) {
        return (items || []).filter(it => it.linkedEntityType === 'student' && String(it.linkedEntityId) === String(studentId)).length;
    },

    statusOf: function(a, today) {
        if (!a || !a.startDate || !a.endDate) return null;
        if (today >= a.startDate && today <= a.endDate) return 'now';
        if (today < a.startDate) return 'coming';
        return 'done';
    },

    levelCounts: function(skillIds, studentIds, skillLevels) {
        const ids = new Set(studentIds.map(String));
        return skillIds.map(skillId => {
            const counts = { Beginning: 0, Developing: 0, Proficient: 0, Advanced: 0, none: 0 };
            const by = new Map();
            skillLevels.filter(l => isLevelLive(l) && String(l.skillId) === String(skillId) && ids.has(String(l.studentId)))
                .forEach(l => by.set(String(l.studentId), l.level));
            ids.forEach(sid => {
                const lv = by.get(sid);
                if (lv && counts[lv] !== undefined) counts[lv]++;
                else counts.none++;
            });
            return { skillId, counts };
        });
    }
};
