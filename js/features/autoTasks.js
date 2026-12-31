// ============================================
// AUTO-TASKS ENGINE
// Generates tasks automatically based on data.
// Runs on dashboard load and after key actions.
// ============================================

// ============================================
// ALERTS ENGINE (Live Status Board - auto-resolving)
// ============================================
// Alerts represent CONDITIONS that are currently true.
// They auto-delete when the condition clears.
// They do NOT go into the Tasks list.
const alertsEngine = {
    // The dashboard's "behind on checkpoints" rule (alert types 1 and 2), pure: reads only what it is given.
    // d: { activities (active), checkpoints, completions, teamMembers, studentMap (id -> active student),
    //      teams, submissions, todayStr, skipStudents (type 1 skips these: today's absences on the dashboard) }
    // Returns, in the rule's own order (type 1 first, then type 2; activities, teams and members in the
    // order given):
    //   students: [{ studentId, student, team, activity, highest, pace, since }]  a student behind their team
    //   teams:    [{ team, members (student ids), activity, highest, expected, since }]  a team behind the others
    // highest is the highest checkpoint number ticked (by the student; for a team, by more than half of it).
    checkpointBehind(d) {
        const { activities, checkpoints: allCheckpoints, completions: allCompletions, teamMembers: allTeamMembers,
            studentMap, teams: allTeams, submissions: allSubmissions, todayStr } = d;
        const skip = d.skipStudents || new Set();
        // Helper: returns true if this student has submitted/graded for this activity
        const hasSubmitted = (studentId, activityId) => {
            const sub = allSubmissions.find(s => s.studentId === studentId && s.activityId === activityId);
            return sub && (sub.status === 'submitted' || sub.status === 'graded');
        };
        const out = { students: [], teams: [] };

        // --- ALERT TYPE 1: Students behind their team on checkpoints ---
        for (const activity of activities) {
            const checkpoints = allCheckpoints.filter(cp => cp.activityId === activity.id).sort((a, b) => a.number - b.number);
            if (checkpoints.length === 0) continue;
            const teams = allTeams.filter(t => t.classId === activity.classId);

            for (const team of teams) {
                const members = allTeamMembers.filter(tm => tm.teamId === team.id)
                    .map(tm => tm.studentId).filter(id => studentMap.has(id));
                if (members.length < 2) continue;

                // Team pace = highest checkpoint where >50% complete
                let teamPace = 0;
                for (const cp of checkpoints) {
                    const doneCount = members.filter(sid =>
                        allCompletions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed)
                    ).length;
                    if (doneCount > members.length / 2) teamPace = cp.number;
                }
                if (teamPace === 0) continue;

                for (const studentId of members) {
                    // Skip students who are absent today — they get handled by absence follow-up tasks
                    if (skip.has(studentId)) continue;
                    // Skip students who have already submitted/been graded — grade reflects what they did
                    if (hasSubmitted(studentId, activity.id)) continue;

                    let studentHighest = 0;
                    for (const cp of checkpoints) {
                        if (allCompletions.some(c => c.checkpointId === cp.id && c.studentId === studentId && c.completed)) {
                            studentHighest = cp.number;
                        }
                    }
                    if (studentHighest < teamPace) {
                        const student = studentMap.get(studentId);
                        if (!student) continue;
                        // s910: "since" = when the team reached its pace (the newest tick on that checkpoint)
                        const paceCp = checkpoints.find(cp => cp.number === teamPace);
                        const since = allCompletions
                            .filter(c => paceCp && c.checkpointId === paceCp.id && c.completed && members.includes(c.studentId))
                            .map(c => String(c.completedAt || c.updatedAt || c.createdAt || ''))
                            .sort().pop() || '';
                        out.students.push({ studentId, student, team, activity, highest: studentHighest, pace: teamPace, since });
                    }
                }
            }
        }

        // --- ALERT TYPE 2: Teams behind other teams on activities ---
        for (const activity of activities) {
            const checkpoints = allCheckpoints.filter(cp => cp.activityId === activity.id).sort((a, b) => a.number - b.number);
            if (checkpoints.length === 0) continue;
            const teams = allTeams.filter(t => t.classId === activity.classId);
            if (teams.length < 2) continue;

            // Determine highest "expected" checkpoint
            let highestExpected = 0;
            let expectedSince = '';
            for (const cp of checkpoints) {
                const isPastSuggestedDate = cp.suggestedDate && cp.suggestedDate <= todayStr;
                let anyTeamCompleted = false;
                for (const team of teams) {
                    const members = allTeamMembers.filter(tm => tm.teamId === team.id)
                        .map(tm => tm.studentId).filter(id => studentMap.has(id));
                    if (members.length === 0) continue;
                    const doneCount = members.filter(sid =>
                        allCompletions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed)
                    ).length;
                    if (doneCount > members.length / 2) { anyTeamCompleted = true; break; }
                }
                if (isPastSuggestedDate && anyTeamCompleted) { highestExpected = cp.number; expectedSince = String(cp.suggestedDate).slice(0, 10); }
            }
            if (highestExpected === 0) continue;

            for (const team of teams) {
                const members = allTeamMembers.filter(tm => tm.teamId === team.id)
                    .map(tm => tm.studentId).filter(id => studentMap.has(id));
                if (members.length === 0) continue;
                // Skip if all team members have submitted/been graded
                if (members.every(sid => hasSubmitted(sid, activity.id))) continue;
                let teamHighest = 0;
                for (const cp of checkpoints) {
                    const doneCount = members.filter(sid =>
                        allCompletions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed)
                    ).length;
                    if (doneCount > members.length / 2) teamHighest = cp.number;
                }
                if (teamHighest < highestExpected) {
                    out.teams.push({ team, members, activity, highest: teamHighest, expected: highestExpected, since: expectedSince });
                }
            }
        }
        return out;
    },

    async refresh() {
        try {
            const now = new Date();
            const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

            // Gather all data we need
            const activities = excludeDeleted(await db.activities.toArray()).filter(a => a.status === 'active');
            const allCheckpoints = await db.checkpoints.toArray();
            const allCompletions = await db.checkpointCompletions.toArray();
            const allTeamMembers = await db.teamMembers.toArray();
            const allStudents = excludeDeleted(await db.students.toArray()).filter(s => (s.status || 'active') === 'active');
            const studentMap = new Map(allStudents.map(s => [s.id, s]));
            const allTeams = excludeDeleted(await db.teams.toArray());
            const periodMap = await db.settings.get('period-year-map');
            const classPeriodsMap = periodMap?.value || {};
            const activeYear = await getActiveSchoolYear();
            const allEnrollments = await db.enrollments.toArray();

            // Get today's absences (to EXCLUDE absent students from checkpoint alerts)
            const todayAttendance = await db.attendance.where('date').equals(todayStr).toArray();
            const absentTodayStudentIds = new Set(
                todayAttendance.filter(a => a.status === 'absent' && a.period !== 'wildcat').map(a => parseInt(a.studentId) || a.studentId)
            );

            // Get all submissions — students who have submitted or been graded don't need alerts
            const allSubmissions = await db.submissions.toArray();
            // Helper: returns true if this student has submitted/graded for this activity
            const hasSubmitted = (studentId, activityId) => {
                const sub = allSubmissions.find(s => s.studentId === studentId && s.activityId === activityId);
                return sub && (sub.status === 'submitted' || sub.status === 'graded');
            };

            // Build fresh alerts list
            const freshAlerts = [];

            // --- ALERT TYPES 1 and 2: students behind their team, teams behind other teams (checkpoints) ---
            // B29 (R4 K1): the rule itself is checkpointBehind below, so End Class's Suggested groups use the same one
            const behind = this.checkpointBehind({
                activities, checkpoints: allCheckpoints, completions: allCompletions, teamMembers: allTeamMembers,
                studentMap, teams: allTeams, submissions: allSubmissions, todayStr, skipStudents: absentTodayStudentIds
            });
            for (const e of behind.students) {
                freshAlerts.push({
                    alertKey: `cp-behind-${e.studentId}-${e.activity.id}`,
                    type: 'checkpoint',
                    since: e.since,
                    title: `${displayName(e.student)} is behind ${e.team.name}`,
                    detail: `At Checkpoint ${e.highest}, team is at ${e.pace} in ${e.activity.name}`,
                    linkedEntityType: 'student',
                    linkedEntityId: e.studentId
                });
            }
            for (const e of behind.teams) {
                freshAlerts.push({
                    alertKey: `team-behind-${e.team.id}-${e.activity.id}`,
                    type: 'team',
                    since: e.since,
                    title: `${e.team.name} is behind`,
                    detail: `At Checkpoint ${e.highest}, should be at ${e.expected} in ${e.activity.name}`,
                    linkedEntityType: 'team',
                    linkedEntityId: e.team.id
                });
            }

            // --- ALERT TYPE 3: Students with incomplete checkpoints on past-due activities ---
            const overdueActivities = excludeDeleted(await db.activities.toArray())
                .filter(a => a.status === 'active' && a.endDate && a.endDate < todayStr);
            const overdueNiDays = overdueActivities.length ? await getActiveNonInstructionalDays() : [];   // B28: school days for Extended time

            for (const activity of overdueActivities) {
                const activityCheckpoints = allCheckpoints.filter(cp => cp.activityId === activity.id);
                if (activityCheckpoints.length === 0) continue;

                const periodsForClass = Object.entries(classPeriodsMap)
                    .filter(([period, classId]) => parseInt(classId) === activity.classId)
                    .map(([period]) => period);
                const enrolledStudentIds = new Set(
                    allEnrollments
                        .filter(e => periodsForClass.includes(String(e.period)) && (!e.schoolYear || e.schoolYear === activeYear))
                        .map(e => e.studentId)
                );
                const classStudents = allStudents.filter(s => s.classId === activity.classId || enrolledStudentIds.has(s.id));

                for (const student of classStudents) {
                    // Skip absent students
                    if (absentTodayStudentIds.has(student.id)) continue;
                    // Skip students who have submitted/been graded — grade reflects what they did
                    if (hasSubmitted(student.id, activity.id)) continue;
                    // i445: a student with an extension is overdue only after their own date
                    const own = dueDateFor(activity, allSubmissions.find(s => s.studentId === student.id && s.activityId === activity.id && !s.deletedAt),
                        { student, nonInstructionalDays: overdueNiDays });   // B28: and this device's Extended time
                    if (!own || own >= todayStr) continue;
                    const completedCount = activityCheckpoints.filter(cp =>
                        allCompletions.some(c => c.checkpointId === cp.id && c.studentId === student.id && c.completed)
                    ).length;
                    if (completedCount < activityCheckpoints.length) {
                        const remaining = activityCheckpoints.length - completedCount;
                        freshAlerts.push({
                            alertKey: `overdue-${student.id}-${activity.id}`,
                            type: 'overdue',
                            since: own,
                            title: `${displayName(student)} — ${activity.name} overdue`,
                            detail: `${remaining} incomplete checkpoint${remaining > 1 ? 's' : ''} (due ${own}${own !== activity.endDate ? ', extended' : ''})`,
                            linkedEntityType: 'student',
                            linkedEntityId: student.id
                        });
                    }
                }
            }

            // --- ALERT TYPE 4 (s910): early warning, two class days before a team misses its next checkpoint ---
            await this.addEarlyWarnings(freshAlerts, {
                todayStr, activities, allCheckpoints, allCompletions, allTeamMembers, allTeams, studentMap, hasSubmitted
            });

            // --- SYNC TO DB: Replace all alerts with fresh ones ---
            await db.alerts.clear();
            if (freshAlerts.length > 0) {
                const toStore = freshAlerts.map(a => ({
                    ...a,
                    createdAt: new Date().toISOString()
                }));
                await db.alerts.bulkAdd(toStore);
            }
            console.log(`Alerts: ${freshAlerts.length} active alert(s)`);
        } catch (err) {
            console.error('Alerts refresh failed:', err);
        }
    },

    // s910 early warning. For each active assignment and team: the team's next checkpoint is the
    // lowest-numbered one that more than half the team hasn't ticked (the same team rule as the
    // alerts above). If it has a target date (suggestedDate) that is today or later, and at most
    // alertOrder.EARLY_WARNING_CLASS_DAYS school days are left before it (school days after today,
    // up to and including the target day; weekends and no-school days skipped by the app's own
    // getSchoolDayPosition), the team is flagged. Class days used (day N of the assignment) and
    // checkpoints done are shown beside it. A missed date is left to the team-behind alert and the
    // Behind card. Local only, like every alert (i261).
    async addEarlyWarnings(freshAlerts, d) {
        const niDays = await getActiveNonInstructionalDays();
        for (const activity of d.activities) {
            const checkpoints = d.allCheckpoints.filter(cp => cp.activityId === activity.id).sort((a, b) => a.number - b.number);
            if (checkpoints.length === 0) continue;
            if (activity.startDate && activity.startDate > d.todayStr) continue;
            const teams = d.allTeams.filter(t => t.classId === activity.classId);
            for (const team of teams) {
                const members = d.allTeamMembers.filter(tm => tm.teamId === team.id)
                    .map(tm => tm.studentId).filter(id => d.studentMap.has(id));
                if (members.length === 0) continue;
                if (members.every(sid => d.hasSubmitted(sid, activity.id))) continue;
                const teamDone = cp => members.filter(sid =>
                    d.allCompletions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed)
                ).length > members.length / 2;
                const doneCount = checkpoints.filter(teamDone).length;
                const next = checkpoints.find(cp => !teamDone(cp));
                if (!next || !next.suggestedDate) continue;
                const due = String(next.suggestedDate).slice(0, 10);
                if (due < d.todayStr) continue;
                const left = alertOrder.schoolDaysUntil(d.todayStr, due, niDays);
                if (left > alertOrder.EARLY_WARNING_CLASS_DAYS) continue;
                const used = alertOrder.classDaysUsed(activity, d.todayStr, niDays);
                const leftText = left === 0 ? 'due today' : `due in ${left} class day${left === 1 ? '' : 's'}`;
                freshAlerts.push({
                    alertKey: `early-${team.id}-${activity.id}`,
                    type: 'early',
                    since: due,
                    title: `${team.name}: Checkpoint ${next.number} ${leftText}`,
                    detail: `${used ? `Class day ${used.currentDay} of ${used.totalDays}, ` : ''}${doneCount} of ${checkpoints.length} checkpoints done in ${activity.name} (target ${due})`,
                    linkedEntityType: 'team',
                    linkedEntityId: team.id
                });
            }
        }
    }
};

// ============================================
// s910: HER ALERT ORDER (D16), one comparator for every list that ranks alerts
// ============================================
// D16: behind on checkpoints and absence follow-ups first, then missing work, then inventory and
// checkouts; newest first within each. The early warning (a forecast, nothing missed yet) comes
// after them. Works on alert rows (db.alerts, device-only) and open auto tasks (db.tasks); it only
// reads them and never writes. R2's "Needs you today" and K2 use alertOrder.compare, never their own.
const alertOrder = {
    EARLY_WARNING_CLASS_DAYS: 2,   // s910: flag a team two class days before it misses a checkpoint date
    TOP_COUNT: 5,                  // s910: rows shown before "Show n more"

    // kind -> D16 rank (lower comes first)
    RANK: {
        'behind-student': 0, 'behind-team': 0, 'absence': 0,
        'missing-work': 1,
        'inventory': 2, 'checkout': 2,
        'early-warning': 3
    },

    // kind -> priority group (headers on the dashboard)
    GROUP: {
        'behind-student': 'critical', 'behind-team': 'critical', 'absence': 'critical',
        'missing-work': 'today', 'inventory': 'today', 'checkout': 'today',
        'early-warning': 'upcoming'
    },
    GROUPS: [
        { id: 'critical', label: 'Critical' },
        { id: 'today', label: 'Today' },
        { id: 'upcoming', label: 'Upcoming' }
    ],
    LABEL: {
        'behind-student': 'Behind team', 'behind-team': 'Team behind', 'absence': 'Absence follow-up',
        'missing-work': 'Missing work', 'inventory': 'Low stock', 'checkout': 'Checkout overdue',
        'early-warning': 'Coming up'
    },

    kindOfAlert(a) {
        return ({ checkpoint: 'behind-student', team: 'behind-team', overdue: 'missing-work', early: 'early-warning' })[a && a.type] || null;
    },

    kindOfTask(t) {
        if (!t || t.type !== 'auto' || t.completed) return null;
        if (t.subtype === 'absence-followup') return 'absence';
        const key = String(t.autoKey || '');
        if (key.startsWith('low-inv-')) return 'inventory';
        if (key.startsWith('overdue-co-')) return 'checkout';
        return null;
    },

    // One list of plain items from alert rows and task rows. Tasks that aren't in D16 (manual
    // tasks, grading-needed) stay in the task list only.
    collect(alerts, tasks) {
        const items = [];
        for (const a of alerts || []) {
            const kind = this.kindOfAlert(a);
            if (!kind) continue;
            items.push({ source: 'alert', kind, key: a.alertKey, title: a.title || '', detail: a.detail || '',
                since: String(a.since || ''), linkedEntityType: a.linkedEntityType, linkedEntityId: a.linkedEntityId, row: a });
        }
        for (const t of tasks || []) {
            const kind = this.kindOfTask(t);
            if (!kind) continue;
            const dates = Array.isArray(t.absenceDates) ? t.absenceDates.slice().sort() : [];
            items.push({ source: 'task', kind, key: t.autoKey, title: t.description || '', detail: '',
                since: String(dates.length ? dates[dates.length - 1] : (t.createdAt || '')),
                linkedEntityType: t.linkedEntityType, linkedEntityId: t.linkedEntityId, row: t });
        }
        for (const it of items) { it.rank = this.RANK[it.kind]; it.group = this.GROUP[it.kind]; }
        return items;
    },

    // The D16 comparator: rank, then newest first (by date, then full time), then title.
    // Early warnings, which look ahead, put the nearest target date first.
    compare(a, b) {
        const ra = alertOrder.RANK[a.kind] ?? 9, rb = alertOrder.RANK[b.kind] ?? 9;
        if (ra !== rb) return ra - rb;
        const sa = String(a.since || ''), sb = String(b.since || '');
        if (sa !== sb) {
            if (!sa) return 1;
            if (!sb) return -1;
            if (a.kind === 'early-warning' && b.kind === 'early-warning') return sa < sb ? -1 : 1;
            return sa < sb ? 1 : -1;
        }
        return String(a.title || '').localeCompare(String(b.title || ''));
    },

    sort(items) {
        return (items || []).slice().sort(this.compare);
    },

    // School days after `today`, up to and including `due` (0 when due is today or earlier)
    schoolDaysUntil(today, due, niDays) {
        if (!due || due <= today) return 0;
        const p = today.split('-');
        const next = formatDateString(new Date(p[0], p[1] - 1, Number(p[2]) + 1));
        if (next > due) return 0;
        const pos = getSchoolDayPosition(due, next, due, niDays || []);
        return pos ? pos.currentDay : 0;
    },

    // { currentDay, totalDays } of the assignment's school days, or null
    classDaysUsed(activity, today, niDays) {
        if (!activity || !activity.startDate || !activity.endDate) return null;
        return getSchoolDayPosition(today, activity.startDate, activity.endDate, niDays || []);
    }
};


// ============================================
// q40 (i448): QUIET DAYS
// ============================================
// A quiet day is a weekend, a no-school day (the calendar's non-instructional days, start/end ranges,
// counted by s730's isSchoolDate) or a grading day she marks in Settings. On a quiet day the
// dashboard shows only the urgent group (alertOrder.GROUP 'critical'); the rest is folded under
// "Held until the next school day", never dismissed, snoozed or deleted. Her grading days are one
// settings row, 'quiet-grading-days' = [{ start, end }] (end null for one day); it syncs like
// 'non-instructional-days' (not in syncHooks.DEVICE_SETTINGS). Teacher-only; no email change.
const quietDays = {
    KEY: 'quiet-grading-days',
    URGENT_GROUP: 'critical',
    _date: /^\d{4}-\d{2}-\d{2}$/,

    isGradingDay(day, ranges) {
        return (ranges || []).some(r => r && r.start && (r.end ? day >= r.start && day <= r.end : day === r.start));
    },

    isQuiet(day, niDays, ranges) {
        return !isSchoolDate(day, niDays || []) || this.isGradingDay(day, ranges);
    },

    async load() {
        const row = await db.settings.get(this.KEY);
        return Array.isArray(row && row.value) ? row.value : [];
    },

    async isTodayQuiet() {
        const [niDays, ranges] = await Promise.all([getActiveNonInstructionalDays(), this.load()]);
        return this.isQuiet(getTodayString(), niDays, ranges);
    },

    // { shown, held }: on a quiet day only the urgent group is shown
    split(items, quiet) {
        if (!quiet) return { shown: items || [], held: [] };
        return {
            shown: (items || []).filter(it => it.group === this.URGENT_GROUP),
            held: (items || []).filter(it => it.group !== this.URGENT_GROUP)
        };
    },

    // Adds a day or range (end blank for one day); returns false and changes nothing for a bad date
    async add(start, end) {
        start = String(start || ''); end = String(end || '');
        if (!this._date.test(start) || (end && (!this._date.test(end) || end < start))) return false;
        const ranges = await this.load();
        const range = { start, end: end && end !== start ? end : null };
        if (!ranges.some(r => r.start === range.start && (r.end || null) === range.end)) ranges.push(range);
        ranges.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
        await db.settings.put({ key: this.KEY, value: ranges });
        driveSync.markDirty();
        return true;
    },

    // Removes one day or range; the row stays (an empty list), so the removal syncs
    async remove(range) {
        const ranges = await this.load();
        const keep = ranges.filter(r => !(r.start === range.start && (r.end || null) === (range.end || null)));
        await db.settings.put({ key: this.KEY, value: keep });
        driveSync.markDirty();
    }
};

// ============================================
// AUTO-TASKS (Actionable items — persist until you act)
// ============================================
// Now only generates: absence follow-up tasks, low inventory, overdue checkouts.
// Checkpoint/team/overdue-assignment alerts have moved to alertsEngine.

// q12 (i458): one rule for "low", shared by the low-stock task below, the Inventory page's
// Low Stock filter and badge, and its Shopping list, so the three always agree. An item is low
// when it has a reorder-at number (threshold) above 0 and what is available (quantity minus
// its active, unreturned checkouts) is at or below it. `checkouts` may hold any checkouts:
// only this item's unreturned ones count.
function inventoryAvailable(item, checkouts) {
    const out = (checkouts || []).filter(co => co.itemId === item.id && !co.returnedAt).length;
    return (Number(item.quantity) || 0) - out;
}
function inventoryLow(item, checkouts) {
    const reorderAt = Number(item.threshold);
    if (!(reorderAt > 0)) return false;
    return inventoryAvailable(item, checkouts) <= reorderAt;
}

const autoTasks = {
    async generate() {
        try {
            const now = new Date();
            const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            const existingTasks = await db.tasks.toArray();
            const existingAutoKeys = new Set(
                existingTasks.filter(t => t.type === 'auto' && t.autoKey).map(t => t.autoKey)
            );
            const completedAutoKeys = new Set(
                existingTasks.filter(t => t.type === 'auto' && t.autoKey && t.completed).map(t => t.autoKey)
            );
            const dismissedSetting = await db.settings.get('dismissed-auto-tasks');
            const dismissedKeys = dismissedSetting ? dismissedSetting.value : [];
            const dismissedAutoKeys = new Set(dismissedKeys);

            const tasksToAdd = [];
            const shouldAdd = (key) => !existingAutoKeys.has(key) && !dismissedAutoKeys.has(key);

            // --- CHECK 1: Low inventory ---
            await this.checkLowInventory(tasksToAdd, shouldAdd);

            // --- CHECK 2: Overdue checkouts ---
            await this.checkOverdueCheckouts(tasksToAdd, shouldAdd, todayStr);

            // --- CHECK 3: Absence follow-up tasks ---
            await this.generateAbsenceFollowUps(todayStr, existingTasks);

            // --- CHECK 4: Grading needed (submitted but ungraded) ---
            await this.checkGradingNeeded(existingTasks);

            // --- Beta B22 (I2): low-stock and tool-not-back tasks close themselves when fixed, as grading's do ---
            await this.closeFixed(existingTasks);

            // --- Initialize submissions for active assignments ---
            await this.initializeSubmissions();

            // Add all new tasks
            if (tasksToAdd.length > 0) {
                await db.tasks.bulkAdd(tasksToAdd);
                console.log(`✓ Auto-tasks: generated ${tasksToAdd.length} new task(s)`);
            }
        } catch (err) {
            console.error('Auto-tasks generation failed:', err);
        }
    },

    // ---- Absence Follow-Up System ----
    // Creates a task on the FIRST day of absence, UPDATES it on consecutive days.
    // Excludes Wildcat period. Never auto-deletes — only cleared by teacher.
    async generateAbsenceFollowUps(todayStr, existingTasks) {
        try {
            const allStudents = excludeDeleted(await db.students.toArray())
                .filter(s => (s.status || 'active') === 'active');
            const studentMap = new Map(allStudents.map(s => [s.id, s]));

            // Get today's attendance — only non-wildcat periods
            const todayAttendance = await db.attendance.where('date').equals(todayStr).toArray();
            const absentToday = todayAttendance.filter(a => a.status === 'absent' && a.period !== 'wildcat');
            if (absentToday.length === 0) return;

            // Unique students absent today (across any non-wildcat period)
            const absentStudentIds = [...new Set(absentToday.map(a => parseInt(a.studentId) || a.studentId))];

            // Gather what each student missed today (activities with checkpoints completed by teammates)
            const activities = excludeDeleted(await db.activities.toArray()).filter(a => a.status === 'active');
            const allCheckpoints = await db.checkpoints.toArray();
            const allCompletions = await db.checkpointCompletions.toArray();
            const allTeamMembers = await db.teamMembers.toArray();
            const allTeams = excludeDeleted(await db.teams.toArray());
            const periodMap = await db.settings.get('period-year-map');
            const classPeriodsMap = periodMap?.value || {};
            const niDays = await getActiveNonInstructionalDays();

            // Build "what was missed" per student
            const missedWork = new Map(); // studentId -> array of strings

            for (const activity of activities) {
                const checkpoints = allCheckpoints.filter(cp => cp.activityId === activity.id).sort((a, b) => a.number - b.number);
                if (checkpoints.length === 0) continue;

                const periodsForClass = Object.entries(classPeriodsMap)
                    .filter(([period, classId]) => parseInt(classId) === activity.classId)
                    .map(([period]) => period);

                const teams = allTeams.filter(t => t.classId === activity.classId);

                // Find completions made today
                const todayCompletions = allCompletions.filter(c =>
                    c.completed && c.createdAt && c.createdAt.startsWith(todayStr)
                );
                const completedTodayCpIds = new Set(todayCompletions.map(c => c.checkpointId));

                for (const team of teams) {
                    const members = allTeamMembers.filter(tm => tm.teamId === team.id)
                        .map(tm => tm.studentId).filter(id => studentMap.has(id));

                    // Which checkpoints did this team complete today?
                    const teamCpsToday = checkpoints.filter(cp =>
                        completedTodayCpIds.has(cp.id) &&
                        todayCompletions.some(c => c.checkpointId === cp.id && members.includes(c.studentId))
                    );
                    if (teamCpsToday.length === 0) continue;

                    for (const studentId of members) {
                        if (!absentStudentIds.includes(studentId)) continue;
                        // Check this student was absent in a period for this class
                        const wasAbsentForClass = periodsForClass.some(period =>
                            absentToday.some(a => (parseInt(a.studentId) || a.studentId) === studentId && a.period === period)
                        );
                        if (!wasAbsentForClass) continue;

                        const cpNumbers = teamCpsToday.map(cp => `CP${cp.number}`).join(', ');
                        const dayPos = (activity.startDate && activity.endDate)
                            ? getSchoolDayPosition(todayStr, activity.startDate, activity.endDate, niDays)
                            : null;
                        const dayLabel = dayPos ? ` (Day ${dayPos.currentDay} of ${dayPos.totalDays})` : '';
                        if (!missedWork.has(studentId)) missedWork.set(studentId, []);
                        missedWork.get(studentId).push(`${activity.name}${dayLabel}: ${cpNumbers}`);
                    }
                }
            }

            // For each absent student, create or update their absence follow-up task
            for (const studentId of absentStudentIds) {
                const student = studentMap.get(studentId);
                if (!student) continue;

                // The autoKey for absence follow-ups uses a STABLE key per student (no date)
                // so consecutive absences UPDATE the same task
                const absenceKey = `absence-followup-${studentId}`;

                // Check for existing absence follow-up task for this student (pending OR completed)
                const existingTask = existingTasks.find(t =>
                    t.autoKey === absenceKey
                );

                const missedItems = missedWork.get(studentId) || [];
                const missedStr = missedItems.length > 0 ? ` | Missed: ${missedItems.join('; ')}` : '';

                if (existingTask) {
                    if (existingTask.completed) {
                        // Completed task exists. If today is already in its dates, skip (don't resurrect).
                        // If today is a NEW absence, delete the stale completed task and fall through to create fresh.
                        if (existingTask.absenceDates && existingTask.absenceDates.includes(todayStr)) {
                            continue;
                        }
                        await db.tasks.delete(existingTask.id);
                        console.log(`Removed stale completed absence task for student ${studentId}, creating fresh one`);
                        // Fall through to create new task below
                    } else {
                        // UPDATE the existing pending task: add today's date to the absence streak
                        let absenceDates = existingTask.absenceDates || [];
                        if (!absenceDates.includes(todayStr)) {
                            absenceDates.push(todayStr);
                            absenceDates.sort();

                            // Rebuild the description with all dates
                            const dateRange = this.formatAbsenceDates(absenceDates);
                            const periods = [...new Set(absentToday.filter(a => (parseInt(a.studentId) || a.studentId) === studentId).map(a => a.period))].join(', ');

                            // Append new missed work to existing
                            let allMissed = existingTask.missedWork || [];
                            if (missedItems.length > 0) {
                                allMissed.push(`${todayStr}: ${missedItems.join('; ')}`);
                            }

                            const missedSummary = allMissed.length > 0 ? ` | Missed: ${allMissed.join(' / ')}` : '';
                            const newDesc = `${displayName(student)} was absent ${dateRange} (${absenceDates.length} day${absenceDates.length > 1 ? 's' : ''})${missedSummary}`;

                            await db.tasks.update(existingTask.id, {
                                description: newDesc,
                                absenceDates: absenceDates,
                                missedWork: allMissed,
                                updatedAt: new Date().toISOString()
                            });
                            console.log(`Absence follow-up updated: student ${studentId} (${absenceDates.length} days)`);
                        }
                        continue; // Already handled — skip the create block
                    }
                }

                // CREATE a new absence follow-up task
                const periods = [...new Set(absentToday.filter(a => (parseInt(a.studentId) || a.studentId) === studentId).map(a => a.period))].join(', ');
                const desc = `${displayName(student)} was absent ${todayStr}${missedStr}`;

                await db.tasks.add({
                    description: desc,
                    dueDate: null,
                    priority: 'high',
                    status: 'pending',
                    completed: false,
                    type: 'auto',
                    subtype: 'absence-followup',
                    autoKey: absenceKey,
                    linkedEntityType: 'student',
                    linkedEntityId: studentId,
                    absenceDates: [todayStr],
                    missedWork: missedItems.length > 0 ? [`${todayStr}: ${missedItems.join('; ')}`] : [],
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                });
                driveSync.markDirty();
                console.log(`Absence follow-up created: student ${studentId}`);
            }
        } catch (err) {
            console.error('Absence follow-up generation failed:', err);
        }
    },

    formatAbsenceDates(dates) {
        if (dates.length === 1) return dates[0];
        if (dates.length === 2) return `${dates[0]} & ${dates[1]}`;
        // Check if consecutive
        const sorted = [...dates].sort();
        return `${sorted[0]} – ${sorted[sorted.length - 1]}`;
    },

    async checkLowInventory(tasksToAdd, shouldAdd) {
        const items = excludeDeleted(await db.inventory.toArray());
        const allCheckouts = await db.checkouts.toArray();

        for (const item of items) {
            // q12 (i458): the shared rule (same as before: reorder-at above 0, available at or below it)
            if (inventoryLow(item, allCheckouts)) {
                const available = inventoryAvailable(item, allCheckouts);
                const key = `low-inv-${item.id}`;
                if (shouldAdd(key)) {
                    tasksToAdd.push({
                        description: `Reorder ${item.name} — only ${available} available (threshold: ${item.threshold})`,
                        dueDate: null,
                        priority: 'medium',
                        status: 'pending',
                        completed: false,
                        type: 'auto',
                        autoKey: key,
                        linkedEntityType: 'inventory',
                        linkedEntityId: item.id,
                        createdAt: new Date().toISOString()
                    });
                }
            }
        }
    },

    async checkOverdueCheckouts(tasksToAdd, shouldAdd, todayStr) {
        const allCheckouts = await db.checkouts.toArray();
        const allStudents = excludeDeleted(await db.students.toArray());
        const studentMap = new Map(allStudents.map(s => [s.id, s]));
        const allItems = excludeDeleted(await db.inventory.toArray());
        const itemMap = new Map(allItems.map(i => [i.id, i]));

        const threeDaysAgo = new Date();
        threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
        const threeDaysAgoStr = threeDaysAgo.toISOString();

        for (const co of allCheckouts) {
            if (co.returnedAt) continue;
            if (!co.checkedOutAt || co.checkedOutAt > threeDaysAgoStr) continue;

            const student = studentMap.get(co.studentId);
            const item = itemMap.get(co.itemId);
            if (!student || !item) continue;

            const daysOut = Math.floor((new Date() - new Date(co.checkedOutAt)) / (1000 * 60 * 60 * 24));
            const key = `overdue-co-${co.id}`;
            if (shouldAdd(key)) {
                tasksToAdd.push({
                    description: `${displayName(student)} has had ${item.name} checked out for ${daysOut} days`,
                    dueDate: todayStr,
                    priority: 'low',
                    status: 'pending',
                    completed: false,
                    type: 'auto',
                    autoKey: key,
                    linkedEntityType: 'inventory',
                    linkedEntityId: item.id,
                    createdAt: new Date().toISOString()
                });
            }
        }
    },

    // Beta B22 (i598, board I2: "Automatic ones close themselves when the problem is fixed"). An open
    // low-stock task goes when its item is no longer low (or is gone); an open tool-not-back task goes when
    // its check-out is returned (or is gone). Removed, as a graded assignment's task is, so the same problem
    // coming back makes a fresh task. Absence follow-ups still close only by her hand (unchanged).
    async closeFixed(existingTasks) {
        try {
            const items = new Map(excludeDeleted(await db.inventory.toArray()).map(i => [String(i.id), i]));
            const checkouts = await db.checkouts.toArray();
            const coById = new Map(checkouts.map(c => [String(c.id), c]));
            for (const t of existingTasks) {
                if (t.type !== 'auto' || t.completed || !t.autoKey) continue;
                const key = String(t.autoKey);
                let fixed = false;
                if (key.startsWith('low-inv-')) {
                    const item = items.get(key.slice('low-inv-'.length));
                    fixed = !item || !inventoryLow(item, checkouts);
                } else if (key.startsWith('overdue-co-')) {
                    const co = coById.get(key.slice('overdue-co-'.length));
                    fixed = !co || !!co.returnedAt;
                }
                if (fixed) {
                    await db.tasks.delete(t.id);
                    console.log(`Auto-task closed itself: ${key}`);
                }
            }
        } catch (err) {
            console.error('Closing fixed auto-tasks failed:', err);
        }
    },

    async checkGradingNeeded(existingTasks) {
        try {
            const activities = excludeDeleted(await db.activities.toArray())
                .filter(a => a.status === 'active');
            const allSubmissions = await db.submissions.toArray();

            // Get class info for period display
            const periodMap = await db.settings.get('period-year-map');
            const classPeriodsMap = periodMap?.value || {};
            // Invert: classId -> period(s)
            const classToPeriodsMap = {};
            for (const [period, classId] of Object.entries(classPeriodsMap)) {
                const cid = parseInt(classId);
                if (!classToPeriodsMap[cid]) classToPeriodsMap[cid] = [];
                classToPeriodsMap[cid].push(period);
            }

            for (const activity of activities) {
                const submittedCount = allSubmissions.filter(
                    s => s.activityId === activity.id && s.status === 'submitted'
                ).length;

                const autoKey = `grading-needed-${activity.id}`;

                // Find existing task for this activity (pending or not)
                const existingTask = existingTasks.find(t => t.autoKey === autoKey);

                if (submittedCount > 0) {
                    // Build description
                    // Beta I645 (i645): the 'wildcat' key reads as the flex period name, no "P"; left out when there is no flex name
                    const periods = (classToPeriodsMap[activity.classId] || []).filter(p => p !== 'wildcat' || state.flexPeriodName);
                    const periodStr = periods.length > 0
                        ? ` (${periods.map(p => p === 'wildcat' ? state.flexPeriodName : 'P' + p).join(', ')})`
                        : '';
                    const desc = `Grade: ${activity.name} — ${submittedCount} submission${submittedCount !== 1 ? 's' : ''} ready${periodStr}`;

                    if (existingTask && !existingTask.completed) {
                        // UPDATE existing task with new count
                        if (existingTask.description !== desc) {
                            await db.tasks.update(existingTask.id, {
                                description: desc,
                                updatedAt: new Date().toISOString()
                            });
                            console.log(`Grading task updated: assignment ${activity.id} (${submittedCount} submitted)`);
                        }
                    } else if (!existingTask) {
                        // CREATE new task
                        await db.tasks.add({
                            description: desc,
                            dueDate: null,
                            priority: 'normal',
                            status: 'pending',
                            completed: false,
                            type: 'auto',
                            subtype: 'grading-needed',
                            autoKey: autoKey,
                            linkedEntityType: 'activity',
                            linkedEntityId: activity.id,
                            createdAt: new Date().toISOString(),
                            updatedAt: new Date().toISOString()
                        });
                        console.log(`Grading task created: assignment ${activity.id} (${submittedCount} submitted)`);
                    }
                    // If existingTask is completed but new submissions came in,
                    // delete the completed one so a fresh one can be created
                    else if (existingTask && existingTask.completed) {
                        await db.tasks.delete(existingTask.id);
                        await db.tasks.add({
                            description: desc,
                            dueDate: null,
                            priority: 'normal',
                            status: 'pending',
                            completed: false,
                            type: 'auto',
                            subtype: 'grading-needed',
                            autoKey: autoKey,
                            linkedEntityType: 'activity',
                            linkedEntityId: activity.id,
                            createdAt: new Date().toISOString(),
                            updatedAt: new Date().toISOString()
                        });
                        console.log(`Grading task regenerated: assignment ${activity.id} (${submittedCount} new submissions after previous grading)`);
                    }
                } else {
                    // No submitted work — remove the task if it exists and isn't completed
                    if (existingTask && !existingTask.completed) {
                        await db.tasks.delete(existingTask.id);
                        console.log(`Grading task auto-resolved: assignment ${activity.id} (all graded)`);
                    }
                }
            }
        } catch (err) {
            console.error('Grading-needed check failed:', err);
        }
    },

    async initializeSubmissions() {
        try {
            const today = new Date();
            const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

            const activities = excludeDeleted(await db.activities.toArray())
                .filter(a => a.status === 'active' && a.startDate && a.startDate <= todayStr);

            if (activities.length === 0) return;

            const periodMap = await db.settings.get('period-year-map');
            const classPeriodsMap = periodMap?.value || {};
            const activeYear = await getActiveSchoolYear();

            // Scope queries to current-year data only
            const activeActivityIds = new Set(activities.map(a => a.id));
            const allSubmissions = (await db.submissions.toArray())
                .filter(s => activeActivityIds.has(s.activityId));

            const startDates = [...new Set(activities.map(a => a.startDate).filter(Boolean))];
            const allAttendance = (await db.attendance.toArray())
                .filter(a => startDates.includes(a.date));

            const allEnrollments = (await db.enrollments.toArray())
                .filter(e => !e.schoolYear || e.schoolYear === activeYear);
            const allStudents = excludeDeleted(await db.students.toArray())
                .filter(s => (s.status || 'active') === 'active');

            let created = 0;

            for (const activity of activities) {
                const periodsForClass = Object.entries(classPeriodsMap)
                    .filter(([period, classId]) => parseInt(classId) === activity.classId)
                    .map(([period]) => period);

                const enrolledStudentIds = new Set(
                    allEnrollments
                        .filter(e => periodsForClass.includes(String(e.period)) && (!e.schoolYear || e.schoolYear === activeYear))
                        .map(e => e.studentId)
                );

                const classStudents = allStudents.filter(s =>
                    s.classId === activity.classId || enrolledStudentIds.has(s.id)
                );

                for (const student of classStudents) {
                    const existing = allSubmissions.find(
                        s => s.activityId === activity.id && s.studentId === student.id
                    );
                    // i435: a placeholder row (markOnly: an Excused mark or an extension) still not started counts
                    // as no row: it gets the status a new row would, so the Hub sees what it sees for any student
                    const placeholder = !!(existing && existing.markOnly && !existing.deletedAt && (existing.status || 'not-started') === 'not-started');
                    if (existing && !placeholder) continue;

                    // Beta I645 (i645): an absence at Wildcat is not an absence on start (as absentToday drops it)
                    const wasAbsentOnStart = periodsForClass.filter(period => period !== 'wildcat').some(period =>
                        allAttendance.some(a =>
                            a.studentId === String(student.id) &&
                            a.date === activity.startDate &&
                            a.period === period &&
                            a.status === 'absent'
                        )
                    );

                    if (placeholder) {
                        await db.submissions.update(existing.id, {
                            status: wasAbsentOnStart ? 'not-started' : 'in-progress', markOnly: false,
                            submittedAt: new Date().toISOString(), updatedAt: new Date().toISOString()
                        });
                        created++;
                        continue;
                    }
                    await db.submissions.add({
                        activityId: activity.id,
                        studentId: student.id,
                        status: wasAbsentOnStart ? 'not-started' : 'in-progress',
                        submittedAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString()
                    });
                    created++;
                }
            }

            if (created > 0) {
                console.log(`✓ Auto-submissions: initialized ${created} submission record(s)`);
            }
        } catch (err) {
            console.error('Auto-submission initialization failed:', err);
        }
    },
    
};
