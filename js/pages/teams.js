// ----------------------------------------
// TEAMS PAGE
// ----------------------------------------
pages.teams = {
    render: async function() {
        if (pages.course) pages.course.refreshIfShown();   // Beta B15: a save from the course page redraws it
        const grid = document.getElementById('teams-grid');
        grid.innerHTML = '';
        
        try {
            // Load all teams
            let teams = excludeDeleted(await db.teams.toArray());
            
            // Filter by period if selected
            const headerPeriod = document.getElementById('period-select')?.value;
            teamBuilder.updateButton(headerPeriod);   // i460: one period chosen, or "Choose a period first"
            if (headerPeriod && headerPeriod !== 'all') {
                teams = teams.filter(t => t.period === headerPeriod);
            }
            
            if (teams.length === 0) {
                grid.innerHTML = '<p style="grid-column: 1/-1; text-align: center; color: var(--color-text-tertiary); padding: var(--space-2xl);">No teams found. Click "+ Create Team" to get started.</p>';
                return;
            }
            
            // Load team members for all teams
            const teamMembers = await db.teamMembers.toArray();
            const allStudents = excludeDeleted(await db.students.toArray());
            
            // Create map of studentId to student
            const studentMap = {};
            allStudents.forEach(s => studentMap[s.id] = s);
            
            // Attach members to each team
            teams = teams.map(team => ({
                ...team,
                members: teamMembers
                    .filter(tm => tm.teamId === team.id)
                    .map(tm => studentMap[tm.studentId])
                    .filter(s => s) // Remove any undefined students
            }));
            
            // Sort teams alphabetically
            teams.sort((a, b) => a.name.localeCompare(b.name));
            
            // Render team cards
            teams.forEach(team => {
                const card = this.createTeamCard(team);
                grid.appendChild(card);
            });
            
        } catch (error) {
            console.error('Error loading teams:', error);
            grid.innerHTML = '<p style="color: var(--color-error);">Failed to load groups.</p>';
        }
    },
    
    createTeamCard: function(team) {
        const card = document.createElement('div');
        card.className = 'card';

        const membersList = team.members.length > 0
            ? team.members.map(m => m.name).join(', ')
            : 'No members';

        card.innerHTML = `
            <div class="card__header">
                <h3 class="card__title">${escapeHtml(team.name)}</h3>
                <span class="badge" id="team-class-badge-${team.id}" style="background-color: var(--surface-2); color: var(--ink);">Loading...</span>
            </div>
            <div class="card__body">
                <p><strong>Members (${escapeHtml(team.members.length)}):</strong></p>
                <p style="margin-top: var(--space-xs); color: var(--color-text-secondary);">${escapeHtml(membersList)}</p>
            </div>
            <div class="card__footer">
                <button class="btn btn--secondary" onclick="modals.showEditTeam(${team.id})">Edit</button>
                <button class="btn btn--secondary" onclick="router.navigate('team-detail', ${team.id});">View Details</button>
                <button class="btn btn--danger" onclick="pages.teams.deleteTeam(${team.id})">Delete</button>
            </div>
        `;

        // Load class name and color asynchronously
        if (team.classId) {
            db.classes.get(team.classId).then(cls => {
                const badge = document.getElementById(`team-class-badge-${team.id}`);
                if (badge && cls) {
                    badge.textContent = cls.name;
                    badge.style.backgroundColor = 'var(--surface-2)';
                    badge.style.color = 'var(--ink)';
                    badge.style.borderLeft = '4px solid ' + courseShade(cls);
                }
            });
        }

        return card;
    },
    
    deleteTeam: async function(id) {
        try {
            const team = await db.teams.get(id);
            if (!team) return;
            // 3-15 (X16): ask first; Undo and Settings → Deleted Items still bring it back
            if (!confirm(`Delete the team "${team.name}"? Undo appears for a few seconds, and Settings → Deleted Items can restore it later.`)) return;

            await db.teams.update(id, { deletedAt: new Date().toISOString() });
            driveSync.markDirty(); await logAction('delete', 'team', id, `Deleted group ${id}`);
            this.render();

            ui.showUndoToast(`Team "${team.name}" deleted`, async () => {
                await db.teams.update(id, { deletedAt: null });
                driveSync.markDirty(); await logAction('undo', 'team', id, `Undid delete of group ${id}`);
                this.render();
            });
        } catch (error) {
            console.error('Error deleting team:', error);
            ui.showToast('Failed to delete team', 'error');
        }
    },
};

// ----------------------------------------
// TEAM DETAIL PAGE
// ----------------------------------------
pages.teamDetail = {
    wirePage: function(team) {
        const back = document.getElementById('team-detail-back');
        if (back) back.onclick = null;
        if (back && !back.dataset.wired) {
            back.dataset.wired = 'true';
            back.addEventListener('click', () => {
                const t = this._team;
                if (t && t.classId != null) pages.course.open(t.classId, { tab: 'teams' });
                else router.navigate('teams');
            });
        }
        const del = document.getElementById('team-detail-delete');
        if (del && !del.dataset.wired) {
            del.dataset.wired = 'true';
            del.addEventListener('click', async () => {
                const t = this._team;
                if (!t) return;
                await pages.teams.deleteTeam(t.id);
                const after = await db.teams.get(t.id);
                if (after && after.deletedAt) { if (t.classId != null) pages.course.open(t.classId, { tab: 'teams' }); else router.navigate('teams'); }
            });
        }
        this._team = team;
        const meta = document.getElementById('team-detail-meta');
        if (meta) {
            meta.textContent = team.period ? `Period ${team.period}` : '';
            db.classes.get(team.classId).then(cls => { if (cls && this._team === team) meta.textContent = [team.period ? `Period ${team.period}` : '', cls.name].filter(Boolean).join(' · '); });
        }
    },

    render: async function(teamId) {
        // Grab the containers from the HTML
        const titleEl = document.getElementById('team-detail-title');
        const membersListEl = document.getElementById('team-detail-members-list');
        const progressContentEl = document.getElementById('team-detail-progress-content');
        
        if (!titleEl || !membersListEl || !progressContentEl) return;
        
        // Show loading states
        titleEl.textContent = 'Loading...';
        membersListEl.innerHTML = '<p style="color: var(--color-text-tertiary);">Loading members...</p>';
        progressContentEl.innerHTML = '';

        try {
            // Fetch the Team
            const id = parseInt(teamId);
            const team = await db.teams.get(id);

            if (!team) {
                titleEl.textContent = 'Team Not Found';
                membersListEl.innerHTML = '<p class="error">Could not load team data.</p>';
                return;
            }

            // Set the Header & Edit Button
            titleEl.textContent = team.name;
            // Beta B15 (i619): the team page keeps this route as its one way in; Back goes to the course's Teams
            // tab, and Delete (row #103) is today's delete (to Deleted items), then back to the course
            this.wirePage(team);
            
            const editBtn = document.getElementById('edit-team-btn');
            if (editBtn) {
                // Assuming you have a modal to edit teams (like modals.showEditTeam)
                editBtn.onclick = () => {
                    if (typeof modals !== 'undefined' && typeof modals.showEditTeam === 'function') {
                        modals.showEditTeam(team.id);
                    } else {
                        ui.showToast('Edit team function not linked yet.', 'warning');
                    }
                };
            }

            // Beta B33 (i608, i464): Email the team
            const emailBtn = document.getElementById('team-email-btn');
            if (emailBtn) emailBtn.onclick = () => teamEmail.open(team.id);

            // Fetch and Draw the Team Members
            const memberships = await db.teamMembers.where('teamId').equals(id).toArray();
            const studentIds = memberships.map(m => m.studentId);
            
            // Fetch all the actual student records at once
            const students = await Promise.all(
                studentIds.map(studentId => db.students.get(studentId))
            );
            
            // Filter out undefined in case a student was deleted but the membership wasn't
            const validStudents = students.filter(s => s);

            if (validStudents.length === 0) {
                membersListEl.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No students assigned to this group yet.</p>';
            } else {
                // Draw nice little cards for each student
                membersListEl.innerHTML = validStudents.map(student => `
                    <div class="card student-badge" style="padding: 10px 15px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-background-secondary); display: flex; align-items: center; gap: 10px; cursor: pointer; transition: transform 0.1s ease;" 
                        onmouseover="this.style.transform='translateY(-2px)'" 
                        onmouseout="this.style.transform='translateY(0)'"
                        onclick="router.navigate('student-detail', ${student.id})">
                        <div style="width: 32px; height: 32px; border-radius: 50%; background: var(--color-primary); color: var(--accent-ink); display: flex; align-items: center; justify-content: center; font-weight: bold; font-size: 1.1em;">
                            ${escapeHtml(pages.course.nameOf(student)).charAt(0).toUpperCase()}
                        </div>
                        <div>
                            <strong style="display: block; color: var(--color-text-primary); font-size: var(--type-label-size);">${escapeHtml(pages.course.nameOf(student))}</strong>
                            <span style="font-size: var(--type-label-size); color: var(--color-text-tertiary);" id="team-student-class-${student.id}">Loading...</span>
                        </div>
                        ${typeof quickLook !== 'undefined' ? quickLook.buttonHtml(student) : ''}
                    </div>
                `).join('');
                if (typeof quickLook !== 'undefined') quickLook.wire(membersListEl);   // Beta B33 (i467): its own button; the badge's tap still opens the page

                // Load class names for each student badge
                validStudents.forEach(student => {
                    if (student.classId) {
                        db.classes.get(student.classId).then(cls => {
                            const el = document.getElementById(`team-student-class-${student.id}`);
                            if (el && cls) el.textContent = cls.name;
                        });
                    }
                });
            }

            // --- START ACTIVITY PROGRESS LOGIC ---
            const now = getTodayString();
            
            // Find the current activity for this team's Eng Year
            const allActivities = await db.activities.toArray();
            const activities = allActivities.filter(a => a.classId === team.classId);
                
            // Find activity where 'today' is between start and end date
            const currentActivity = activities.find(a => now >= a.startDate && now <= a.endDate) || activities[activities.length - 1];

            if (!currentActivity) {
                progressContentEl.innerHTML = `<p class="text-center p-4 tertiary">No active activity found for this class.</p>`;
            } else {
                // Get Checkpoints for this activity
                const checkpoints = await db.checkpoints
                    .where('activityId').equals(currentActivity.id)
                    .sortBy('number');

                // Get all completions for these students on these checkpoints
                const completions = await db.checkpointCompletions
                    .where('studentId').anyOf(studentIds)
                    .toArray();

                // Calculate Group Progress
                // A checkpoint is "Group Complete" only if EVERY member has finished it.
                let completedCheckpoints = 0;
                const checklistHtml = checkpoints.map(cp => {
                    const studentCompletions = completions.filter(c => c.checkpointId === cp.id && c.completed);
                    const isFullyDone = studentCompletions.length === validStudents.length;
                    
                    if (isFullyDone) completedCheckpoints++;
                    
                    return `
                        <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px; opacity: ${isFullyDone ? '1' : '0.6'}">
                            <span style="font-size: 1.2em;">${isFullyDone ? '' + icon('check') + '' : '' + icon('square') + ''}</span>
                            <div style="flex-grow: 1;">
                                <div style="font-weight: 500; font-size: var(--type-label-size);">CP ${escapeHtml(cp.number)}: ${escapeHtml(cp.title)}</div>
                                ${!isFullyDone ? `<small style="color: var(--color-text-tertiary);">${studentCompletions.length}/${validStudents.length} members finished</small>` : ''}
                            </div>
                        </div>
                    `;
                }).join('');

                const percent = checkpoints.length > 0 ? Math.round((completedCheckpoints / checkpoints.length) * 100) : 0;

                // Render the UI
                progressContentEl.innerHTML = `
                    <div class="progress-container">
                        <div style="display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 10px;">
                            <div>
                                <h4 style="margin: 0; color: var(--color-primary);">${escapeHtml(currentActivity.name)}</h4>
                                <p style="margin: 0; font-size: var(--type-label-size); color: var(--color-text-tertiary);">Team Completion: ${percent}%</p>
                            </div>
                            <span class="badge" style="background: ${percent === 100 ? 'var(--ok-bg)' : 'var(--accent-soft)'}; color: ${percent === 100 ? 'var(--ok)' : 'var(--accent-text)'}; padding: 4px 8px; border-radius: var(--radius-sm); font-size: var(--type-label-size);">
                                ${percent === 100 ? 'COMPLETED' : 'IN PROGRESS'}
                            </span>
                        </div>
                        
                        <div class="progress" style="margin-bottom: 20px;">
                            <div class="progress-bar">
                                <div class="progress-bar__fill" style="width: ${escapeHtml(percent)}%; transition: width 0.5s ease;"></div>
                            </div>
                            <span class="progress__pct">${escapeHtml(percent)}%</span>
                        </div>

                        <div class="checkpoint-list" style="background: var(--color-background-secondary); padding: 15px; border-radius: var(--radius-sm);">
                            ${checklistHtml}
                        </div>
                    </div>
                `;
            }

            // Hook up the Notes System!
            notesManager.loadNotes('team', id, 'notes-list-team');
            
            const saveBtn = document.getElementById('save-note-btn-team');
            if (saveBtn) {
                saveBtn.onclick = () => notesManager.addNote('team', id, 'note-input-team');
            }

            // --- Team History (Sprint 13.1) ---
            const historyListEl = document.getElementById('team-detail-history-list');
            if (historyListEl) {
                try {
                    const history = await db.teamHistory.where('teamId').equals(id).toArray();
                    if (history.length === 0) {
                        historyListEl.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No history recorded yet.</p>';
                    } else {
                        history.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
                        const allStudentsForHistory = await db.students.toArray();
                        const studentMapForHistory = new Map(allStudentsForHistory.map(s => [s.id, s]));
                        historyListEl.innerHTML = history.map(record => {
                            const student = studentMapForHistory.get(record.studentId);
                            const name = student ? escapeHtml(pages.course.nameOf(student)) : 'Unknown Student';   // B15: ids in Privacy mode
                            const color = record.action === 'joined' ? 'var(--color-success)' : 'var(--color-error)';
                            const dateStr = record.timestamp ? new Date(record.timestamp).toLocaleDateString() : '';
                            return `<div style="display: flex; justify-content: space-between; align-items: center; padding: var(--space-xs) 0; border-bottom: 1px solid var(--color-border);">
                                <span><strong>${name}</strong> <span style="color: ${color};">${escapeHtml(record.action)}</span></span>
                                <span style="color: var(--color-text-tertiary);">${dateStr}</span>
                            </div>`;
                        }).join('');
                    }
                } catch (err) {
                    console.error('Error loading team history:', err);
                    historyListEl.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">Could not load history.</p>';
                }
            }

        } catch (error) {
            console.error("Error loading team details:", error);
            titleEl.textContent = 'Error';
            membersListEl.innerHTML = '<p class="error">There was an error loading the team data.</p>';
        }
    }
};

// ----------------------------------------
// TEAM BUILDER (q08, i460): the app suggests teams for one period; she edits, then saves
// through the normal team save. Teacher-only. META's rules (Master Plan v7 B.6): no pair
// repeated from the class's last 3 assignments, mixed levels, frequent absentees spread.
// The panel shows names only: no level, absence count or tag is ever shown, stored on a team,
// or sent to the Hub. Nothing is saved until she presses "Save these teams".
// ----------------------------------------
/* global privacyMode */
const teamBuilder = {
    LEVEL_VALUES: { Beginning: 1, Developing: 2, Proficient: 3, Advanced: 4 },
    RECENT_ASSIGNMENTS: 3,      // "the last 3 assignments" (META, B.6)
    ABSENCE_DAYS: 20,           // a frequent absentee: absent 3 or more times in the period's
    ABSENCE_THRESHOLD: 3,       //   last 20 school days (the Reviewer's default; META confirmed)
    LEVEL_TOLERANCE: 0.5,       // a team's level mean within this of the period's mean
    MIN_SIZE: 2,
    MAX_SIZE: 6,
    DEFAULT_SIZE: 4,
    RESTARTS: 8,

    // ---------- Pure helpers (no database, no page; the tests call them directly) ----------

    idOrder: function(a, b) {
        const na = Number(a), nb = Number(b);
        if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
        return String(a).localeCompare(String(b));
    },

    pairKey: function(a, b) {
        return this.idOrder(a, b) <= 0 ? `${a}|${b}` : `${b}|${a}`;
    },

    // A small seeded generator (mulberry32): the same seed gives the same suggestion
    rng: function(seed) {
        let t = (Number(seed) >>> 0) || 1;
        return function() {
            t = (t + 0x6D2B79F5) >>> 0;
            let r = Math.imul(t ^ (t >>> 15), 1 | t);
            r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
            return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
        };
    },

    shuffled: function(list, rand) {
        const out = list.slice();
        for (let i = out.length - 1; i > 0; i--) {
            const j = Math.floor(rand() * (i + 1));
            [out[i], out[j]] = [out[j], out[i]];
        }
        return out;
    },

    // Team sizes for n students at a chosen size: a remainder makes some teams one larger; when
    // that can't absorb it, one more team and some teams one smaller (never below size - 1).
    teamSizes: function(n, size) {
        size = Math.max(this.MIN_SIZE, Math.min(this.MAX_SIZE, parseInt(size) || this.DEFAULT_SIZE));
        if (n <= 0) return [];
        const k = Math.floor(n / size);
        const r = n - k * size;
        if (k === 0) return [n];
        if (r === 0) return Array(k).fill(size);
        if (r <= k) return Array(k).fill(size).map((s, i) => (i < r ? s + 1 : s));
        const d = (k + 1) * size - n;   // teams one smaller, in k + 1 teams
        if (d <= k + 1) return Array(k + 1).fill(size).map((s, i) => (i >= k + 1 - d ? s - 1 : s));
        // Neither fits (e.g. 9 at size 6): as even as k + 1 teams allow
        const base = Math.floor(n / (k + 1)), extra = n % (k + 1);
        return Array(k + 1).fill(base).map((s, i) => (i < extra ? s + 1 : s));
    },

    // This year's roster of a period: i392's rule (loadEndClassTeams): live enrollments of this
    // school year (no school year counts as this year) of students that exist and aren't deleted,
    // leaving out an enrollment she ended (i430's enrollmentEnded: endedOn today or earlier), so a
    // student who moved periods is offered only in the new one (B07, the #145 follow-up).
    roster: function({ period, enrollments, students, activeYear }) {
        const p = String(period);
        const live = new Set((students || []).filter(s => s && !s.deletedAt && s.status !== 'deleted').map(s => s.id));
        const ids = (enrollments || [])
            .filter(e => e && String(e.period) === p && !e.deletedAt && !enrollmentEnded(e) && (!e.schoolYear || e.schoolYear === activeYear) && live.has(e.studentId))
            .map(e => e.studentId);
        return [...new Set(ids)].sort((a, b) => this.idOrder(a, b));
    },

    // The class's last 3 assignments: live activities of the class that started on or before
    // today, newest first.
    recentAssignments: function(activities, classId, today) {
        return (activities || [])
            .filter(a => a && !a.deletedAt && a.classId != null && String(a.classId) === String(classId) && a.startDate && String(a.startDate).slice(0, 10) <= today)
            .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)) || this.idOrder(b.id, a.id))
            .slice(0, this.RECENT_ASSIGNMENTS);
    },

    // 'YYYY-MM-DD' → local midnight in ms
    dayStartMs: function(day) {
        const p = String(day).slice(0, 10).split('-').map(Number);
        return new Date(p[0], p[1] - 1, p[2]).getTime();
    },

    timeMs: function(t) {
        if (t == null || t === '') return null;
        const ms = typeof t === 'number' ? t : Date.parse(t);
        return isNaN(ms) ? null : ms;
    },

    // Who was on which team when: from teamHistory (joined → left, or until now) and, for members
    // with no history row on that team, from the teamMembers row's createdAt (or always, with none)
    // until now. Returns [{ teamId, studentId, from, to }] in ms (from -Infinity when unknown).
    memberIntervals: function(teamMembers, teamHistory, nowMs) {
        const out = [];
        const byKey = new Map();
        const rows = (teamHistory || []).filter(h => h && !h.deletedAt && (h.action === 'joined' || h.action === 'left'))
            .map(h => ({ h, t: this.timeMs(h.timestamp) }))
            .filter(x => x.t != null)
            .sort((a, b) => a.t - b.t || this.idOrder(a.h.id || 0, b.h.id || 0));
        for (const { h, t } of rows) {
            const key = `${h.teamId}|${h.studentId}`;
            if (!byKey.has(key)) byKey.set(key, { teamId: h.teamId, studentId: h.studentId, open: null, seen: false });
            const k = byKey.get(key);
            if (h.action === 'joined') {
                if (k.open == null) k.open = t;
            } else {
                // A "left" with no "joined" before it: a member from before history was kept
                out.push({ teamId: h.teamId, studentId: h.studentId, from: k.open != null ? k.open : (k.seen ? t : -Infinity), to: t });
                k.open = null;
            }
            k.seen = true;
        }
        const current = new Set();
        for (const m of (teamMembers || [])) {
            if (!m || m.deletedAt) continue;
            const key = `${m.teamId}|${m.studentId}`;
            current.add(key);
            const k = byKey.get(key);
            if (k && k.open != null) continue;   // its open "joined" interval runs until now
            if (k && k.seen) {
                // History says they left, yet they are a member: count them from the row's createdAt
                const c = this.timeMs(m.createdAt);
                out.push({ teamId: m.teamId, studentId: m.studentId, from: c != null ? c : -Infinity, to: nowMs });
                continue;
            }
            const c = this.timeMs(m.createdAt);
            out.push({ teamId: m.teamId, studentId: m.studentId, from: c != null ? c : -Infinity, to: nowMs });
        }
        // An open "joined" lasts until now only while they are still a member
        for (const [key, k] of byKey) {
            if (k.open != null) out.push({ teamId: k.teamId, studentId: k.studentId, from: k.open, to: current.has(key) ? nowMs : k.open });
        }
        return out;
    },

    // Pairs of roster students who were on the same team at some moment between an assignment's
    // startDate and endDate, for the class's last 3 assignments. Returns { assignments (their ids), pairs }
    // with pairs as [a, b] (a < b), sorted.
    recentPairs: function({ activities, classId, today, nowMs, teamMembers, teamHistory, rosterIds }) {
        const recent = this.recentAssignments(activities, classId, today);
        const windows = recent.map(a => {
            const from = this.dayStartMs(a.startDate);
            const endDay = a.endDate ? String(a.endDate).slice(0, 10) : null;
            const to = endDay ? this.dayStartMs(endDay) + 86400000 : nowMs;   // to the end of endDate
            return [from, Math.max(from, to)];
        });
        const roster = rosterIds ? new Set(rosterIds.map(String)) : null;
        const byTeam = new Map();
        for (const iv of this.memberIntervals(teamMembers, teamHistory, nowMs)) {
            if (roster && !roster.has(String(iv.studentId))) continue;
            if (!(iv.to > iv.from)) continue;
            if (!byTeam.has(iv.teamId)) byTeam.set(iv.teamId, []);
            byTeam.get(iv.teamId).push(iv);
        }
        const pairs = new Map();
        for (const list of byTeam.values()) {
            for (let i = 0; i < list.length; i++) {
                for (let j = i + 1; j < list.length; j++) {
                    const a = list[i], b = list[j];
                    if (String(a.studentId) === String(b.studentId)) continue;
                    const from = Math.max(a.from, b.from), to = Math.min(a.to, b.to);
                    if (!(to > from)) continue;
                    if (windows.some(([ws, we]) => Math.min(to, we) > Math.max(from, ws))) {
                        const key = this.pairKey(a.studentId, b.studentId);
                        if (!pairs.has(key)) pairs.set(key, this.idOrder(a.studentId, b.studentId) <= 0 ? [a.studentId, b.studentId] : [b.studentId, a.studentId]);
                    }
                }
            }
        }
        const list = [...pairs.values()].sort((x, y) => this.idOrder(x[0], y[0]) || this.idOrder(x[1], y[1]));
        return { assignments: recent.map(a => a.id), pairs: list };
    },

    // The last n school days up to today (weekends and no-school days skipped), newest first
    lastSchoolDays: function(today, n, niDays) {
        const out = [];
        const p = String(today).slice(0, 10).split('-').map(Number);
        const cursor = new Date(p[0], p[1] - 1, p[2]);
        for (let guard = 0; out.length < n && guard < 400; guard++) {
            const day = formatDateString(cursor);
            if (behindList.isSchoolDay(day, niDays || [])) out.push(day);
            cursor.setDate(cursor.getDate() - 1);
        }
        return out;
    },

    // Roster students absent 3 or more times in this period over the given school days
    frequentAbsentees: function({ attendance, period, rosterIds, days, threshold }) {
        const p = String(period);
        const daySet = new Set(days || []);
        const roster = new Set((rosterIds || []).map(String));
        const seen = new Set();
        const counts = new Map();
        for (const a of (attendance || [])) {
            if (!a || a.deletedAt || a.status !== 'absent' || String(a.period) !== p || !daySet.has(a.date)) continue;
            const sid = String(a.studentId);
            if (!roster.has(sid) || seen.has(`${sid}|${a.date}`)) continue;
            seen.add(`${sid}|${a.date}`);
            counts.set(sid, (counts.get(sid) || 0) + 1);
        }
        const min = threshold || this.ABSENCE_THRESHOLD;
        return (rosterIds || []).filter(id => (counts.get(String(id)) || 0) >= min);
    },

    // Each roster student's level number: the mean of their live levels (Beginning 1 … Advanced 4)
    // on the skills linked to the class's last 3 assignments, or all their live levels when those
    // give none. A student with no level counts as the period's mean. Never shown or stored.
    levelNumbers: function({ rosterIds, skillLevels, recentSkillIds, hiddenSkills }) {
        const recent = new Set((recentSkillIds || []).map(String));
        const hidden = new Set((hiddenSkills || []).map(String));
        const bySid = new Map();
        for (const l of (skillLevels || [])) {
            if (!isLevelLive(l) || hidden.has(String(l.skillId))) continue;
            const v = this.LEVEL_VALUES[l.level];
            if (!v) continue;
            const sid = String(l.studentId);
            if (!bySid.has(sid)) bySid.set(sid, []);
            bySid.get(sid).push({ skillId: String(l.skillId), v });
        }
        const mean = xs => xs.reduce((s, x) => s + x, 0) / xs.length;
        const raw = {};
        for (const id of (rosterIds || [])) {
            const all = bySid.get(String(id)) || [];
            const onRecent = all.filter(x => recent.has(x.skillId));
            const use = onRecent.length ? onRecent : all;
            raw[id] = use.length ? mean(use.map(x => x.v)) : null;
        }
        const known = Object.values(raw).filter(v => v != null);
        const fill = known.length ? mean(known) : 2.5;
        const out = {};
        for (const id of (rosterIds || [])) out[id] = raw[id] != null ? raw[id] : fill;
        return out;
    },

    // The checks for a set of teams: repeated pairs (overall and per team), absentee spread and
    // level mix, per team and as a cost [repeats, absentee excess, level spread] (lower is better).
    evaluate: function(teams, input) {
        const pairSet = new Set((input.recentPairs || []).map(([a, b]) => this.pairKey(a, b)));
        const absent = new Set((input.absentees || []).map(String));
        const levels = input.levels || {};
        const all = teams.flat();
        const lv = id => (levels[id] != null ? levels[id] : 0);
        const overall = all.length ? all.reduce((s, id) => s + lv(id), 0) / all.length : 0;
        const absCounts = teams.map(t => t.filter(id => absent.has(String(id))).length);
        const minAbs = absCounts.length ? Math.min(...absCounts) : 0;
        const A = absCounts.reduce((s, x) => s + x, 0), T = teams.length || 1;
        const base = Math.floor(A / T), extra = A % T;
        const minSq = extra * (base + 1) * (base + 1) + (T - extra) * base * base;
        let levelCost = 0;
        const repeats = [];
        const perTeam = teams.map((t, i) => {
            const own = [];
            for (let x = 0; x < t.length; x++) {
                for (let y = x + 1; y < t.length; y++) {
                    if (pairSet.has(this.pairKey(t[x], t[y]))) own.push(this.idOrder(t[x], t[y]) <= 0 ? [t[x], t[y]] : [t[y], t[x]]);
                }
            }
            repeats.push(...own);
            const m = t.length ? t.reduce((s, id) => s + lv(id), 0) / t.length : overall;
            levelCost += (m - overall) * (m - overall) * t.length;
            return {
                repeats: own,
                absencesSpread: absCounts[i] - minAbs <= 1,
                levelsMixed: !t.length || Math.abs(m - overall) <= this.LEVEL_TOLERANCE + 1e-9
            };
        });
        repeats.sort((p, q) => this.idOrder(p[0], q[0]) || this.idOrder(p[1], q[1]));
        const absExcess = absCounts.reduce((s, x) => s + x * x, 0) - minSq;
        return { repeats, perTeam, cost: [repeats.length, absExcess, levelCost] };
    },

    better: function(a, b) {
        for (let i = 0; i < a.length; i++) {
            if (a[i] < b[i] - 1e-9) return true;
            if (a[i] > b[i] + 1e-9) return false;
        }
        return false;
    },

    // The suggestion. input: { studentIds, levels: { id: number }, absentees: [id], recentPairs:
    // [[a, b]] }; opts: { size, seed }. Pure and deterministic: the same input and seed give the
    // same teams. Snake draft by level, then swaps between teams while any check improves (no
    // repeated pair first, then absentees spread, then level means close), from several seeded
    // starts; the best is kept. Returns { teams: [[id]], repeats: [[a, b]], perTeam, summary }.
    suggest: function(input, opts) {
        opts = opts || {};
        const ids = [...new Set((input.studentIds || []))].sort((a, b) => this.idOrder(a, b));
        const sizes = this.teamSizes(ids.length, opts.size || this.DEFAULT_SIZE);
        if (!sizes.length) return { teams: [], repeats: [], perTeam: [], summary: this.summaryText([]) };
        const rand = this.rng(opts.seed == null ? 1 : opts.seed);
        const levels = input.levels || {};
        const lv = id => (levels[id] != null ? levels[id] : 0);
        let best = null;
        for (let r = 0; r < this.RESTARTS; r++) {
            const order = this.shuffled(ids, rand);
            const teams = sizes.map(() => []);
            if (r === 0) {
                // Snake draft: highest level first, back and forth across the teams
                order.sort((a, b) => lv(b) - lv(a));
                let t = 0, dir = 1;
                for (const id of order) {
                    let guard = 0;
                    while (teams[t].length >= sizes[t] && guard++ < sizes.length * 2) {
                        t += dir;
                        if (t >= sizes.length || t < 0) { dir = -dir; t += dir; }
                    }
                    teams[t].push(id);
                    t += dir;
                    if (t >= sizes.length || t < 0) { dir = -dir; t += dir; }
                }
            } else {
                let k = 0;
                sizes.forEach((s, t) => { for (let i = 0; i < s; i++) teams[t].push(order[k++]); });
            }
            const result = this.improve(teams, input);
            if (!best || this.better(result.cost, best.cost)) best = { teams: result.teams, cost: result.cost };
            if (best.cost[0] === 0 && best.cost[1] === 0 && r >= 2) break;
        }
        const teams = best.teams.map(t => t.slice().sort((a, b) => this.idOrder(a, b)));
        const ev = this.evaluate(teams, input);
        return { teams, repeats: ev.repeats, perTeam: ev.perTeam, summary: this.summaryText(ev.repeats) };
    },

    // Swaps between teams while one lowers the cost (first improvement, in a fixed order)
    improve: function(teams, input) {
        teams = teams.map(t => t.slice());
        let cost = this.evaluate(teams, input).cost;
        for (let pass = 0; pass < 200; pass++) {
            let improved = false;
            for (let a = 0; a < teams.length; a++) {
                for (let b = a + 1; b < teams.length; b++) {
                    for (let i = 0; i < teams[a].length; i++) {
                        for (let j = 0; j < teams[b].length; j++) {
                            const x = teams[a][i], y = teams[b][j];
                            teams[a][i] = y; teams[b][j] = x;
                            const c = this.evaluate(teams, input).cost;
                            if (this.better(c, cost)) { cost = c; improved = true; }
                            else { teams[a][i] = x; teams[b][j] = y; }
                        }
                    }
                }
            }
            if (!improved) break;
        }
        return { teams, cost };
    },

    summaryText: function(repeats) {
        const n = repeats.length;
        if (!n) return 'No pair repeats from the last 3 assignments';
        return `${n} ${n === 1 ? 'pair repeats' : 'pairs repeat'} from recent assignments`;
    },

    teamCheckWords: function(check) {
        const n = check.repeats.length;
        return [
            n === 0 ? 'No repeated pairs' : `${n} ${n === 1 ? 'pair repeats' : 'pairs repeat'}`,
            check.absencesSpread ? 'Absences spread' : 'Absences not spread',
            check.levelsMixed ? 'Levels mixed' : 'Levels uneven'
        ];
    },

    // s920 (#123): privacy mode's own flag, once that PR is in; until then, off
    privacyOn: function() {
        try { return typeof privacyMode !== 'undefined' && !!privacyMode.isOn(); } catch (e) { return false; }
    },

    // The names the teams will be saved under: the period's live teams in name order, then
    // "Team n" (n = its place, or the next free number) for any more
    plannedNames: function(existingNames, count) {
        const out = [];
        const used = new Set(existingNames);
        for (let i = 0; i < count; i++) {
            if (i < existingNames.length) { out.push(existingNames[i]); continue; }
            let n = i + 1;
            while (used.has(`Team ${n}`)) n++;
            used.add(`Team ${n}`);
            out.push(`Team ${n}`);
        }
        return out;
    },

    existingTeams: function(teams, period) {
        const p = String(period);
        return excludeDeleted(teams || [])
            .filter(t => String(t.period) === p)
            .sort((a, b) => (a.name || '').localeCompare(b.name || '') || this.idOrder(a.id, b.id));
    },

    // ---------- Data (reads only) ----------

    // Everything suggest() needs for one period, read from the database
    gather: async function(period) {
        const p = String(period);
        const map = (await db.settings.get('period-year-map'))?.value || {};
        const classId = map[p] != null && map[p] !== '' ? parseInt(map[p]) : null;
        const cls = classId ? await db.classes.get(classId) : null;
        const activeYear = await getActiveSchoolYear();
        const students = await db.students.toArray();
        const rosterIds = this.roster({ period: p, enrollments: await db.enrollments.toArray(), students, activeYear });
        const today = getTodayString();
        const nowMs = Date.now();
        const activities = await db.activities.toArray();
        const { assignments, pairs } = this.recentPairs({
            activities, classId, today, nowMs, rosterIds,
            teamMembers: await db.teamMembers.toArray(), teamHistory: await db.teamHistory.toArray()
        });
        const hidden = await getHiddenSkillIds();
        const recentSkillIds = (await db.activitySkills.toArray())
            .filter(l => !l.deletedAt && assignments.includes(l.activityId) && !hidden.has(l.skillId))
            .map(l => l.skillId);
        const levels = this.levelNumbers({ rosterIds, skillLevels: await db.skillLevels.toArray(), recentSkillIds, hiddenSkills: [...hidden] });
        const days = this.lastSchoolDays(today, this.ABSENCE_DAYS, await getActiveNonInstructionalDays());
        const absentees = this.frequentAbsentees({ attendance: await db.attendance.toArray(), period: p, rosterIds, days, threshold: this.ABSENCE_THRESHOLD });
        const byId = new Map(students.map(s => [s.id, s]));
        const names = {};
        for (const id of rosterIds) names[id] = displayName(byId.get(id));
        const existingNames = this.existingTeams(await db.teams.toArray(), p).map(t => t.name);
        return {
            period: p, classId, className: cls ? cls.name : '', names, existingNames,
            input: { studentIds: rosterIds, levels, absentees, recentPairs: pairs }
        };
    },

    // ---------- The panel ----------

    // The Teams page button: one period chosen, or "Choose a period first"
    updateButton: function(period) {
        const btn = document.getElementById('suggest-teams-btn');
        if (!btn) return;
        const ok = !!period && /^\d+$/.test(String(period));
        btn.disabled = !ok;
        btn.textContent = ok ? 'Suggest teams' : 'Choose a period first';
    },

    open: async function() {
        const period = document.getElementById('period-select')?.value;
        if (!period || !/^\d+$/.test(String(period))) {
            this.updateButton(period);
            ui.showToast('Choose a period first', 'warning');
            return;
        }
        try {
            const data = await this.gather(period);
            this.state = { ...data, size: this.DEFAULT_SIZE, seed: 1, result: null, teams: null };
            const sizeSel = document.getElementById('team-builder-size');
            if (sizeSel) sizeSel.value = String(this.DEFAULT_SIZE);
            this.renderPanel();
            ui.showModal('modal-team-builder');
        } catch (error) {
            console.error('Error opening the team builder:', error);
            ui.showToast('Could not open the team builder', 'error');
        }
    },

    close: function() {
        ui.hideModal('modal-team-builder');
        this.state = null;
    },

    runSuggest: function() {
        const s = this.state;
        if (!s) return;
        const sizeSel = document.getElementById('team-builder-size');
        s.size = Math.max(this.MIN_SIZE, Math.min(this.MAX_SIZE, parseInt(sizeSel && sizeSel.value) || this.DEFAULT_SIZE));
        s.result = this.suggest(s.input, { size: s.size, seed: s.seed });
        s.teams = s.result.teams.map(t => t.slice());
        this.renderPanel();
    },

    // A new seed: another arrangement that keeps the same rules
    shuffle: function() {
        const s = this.state;
        if (!s) return;
        s.seed = (s.seed * 48271 + 11) % 2147483647 || 1;
        this.runSuggest();
    },

    // She moves one student to another team; the checks re-run at once
    move: function(studentId, toIndex) {
        const s = this.state;
        if (!s || !s.teams) return;
        const to = parseInt(toIndex);
        if (isNaN(to) || to < 0 || to >= s.teams.length) return;
        const sid = String(studentId);
        const from = s.teams.findIndex(t => t.some(id => String(id) === sid));
        if (from < 0 || from === to) return;
        const id = s.teams[from].find(x => String(x) === sid);
        s.teams[from] = s.teams[from].filter(x => String(x) !== sid);
        s.teams[to].push(id);
        this.renderPanel();
    },

    renderPanel: function() {
        const s = this.state;
        if (!s) return;
        const ctx = document.getElementById('team-builder-context');
        const summary = document.getElementById('team-builder-summary');
        const list = document.getElementById('team-builder-teams');
        const saveBtn = document.getElementById('team-builder-save');
        const shuffleBtn = document.getElementById('team-builder-shuffle');
        const suggestBtn = document.getElementById('team-builder-suggest');
        const n = s.input.studentIds.length;
        const hidden = this.privacyOn();
        if (!s.classId) {
            ctx.textContent = `Period ${s.period} has no class set (Settings → Classes and periods).`;
        } else {
            ctx.textContent = `Period ${s.period} · ${s.className || 'Class'} · ${n} ${n === 1 ? 'student' : 'students'} this year`;
        }
        if (suggestBtn) suggestBtn.disabled = n === 0;
        if (shuffleBtn) shuffleBtn.disabled = !s.teams;
        if (!s.teams) {
            summary.textContent = n === 0 ? 'No students are enrolled in this period this year.' : 'Choose a team size, then Suggest.';
            list.innerHTML = '';
            if (saveBtn) saveBtn.disabled = true;
            return;
        }
        const live = s.teams.filter(t => t.length);
        const ev = this.evaluate(live, s.input);
        const nameOf = id => s.names[id] || 'Unknown';
        if (hidden) {
            // s920: on the projector, counts only; she turns privacy mode off to see and edit names
            summary.textContent = `${live.length} ${live.length === 1 ? 'team' : 'teams'} suggested. ${this.summaryText(ev.repeats)}. Privacy mode is on: names are hidden. Turn it off on the Dashboard to see, edit and save these teams.`;
        } else {
            const pairs = ev.repeats.map(([a, b]) => `${nameOf(a)} & ${nameOf(b)}`).join('; ');
            summary.textContent = `${this.summaryText(ev.repeats)}${pairs ? ': ' + pairs : ''}.`;
        }
        if (saveBtn) saveBtn.disabled = hidden || !live.length;
        const labels = this.plannedNames(s.existingNames || [], s.teams.length);
        let k = 0;
        list.innerHTML = s.teams.map((team, i) => {
            if (!team.length) return '';
            const check = ev.perTeam[k++];
            const words = this.teamCheckWords(check).map(w => escapeHtml(w)).join(' · ');
            const members = hidden
                ? `<p class="team-builder__count">${team.length} ${team.length === 1 ? 'student' : 'students'}</p>`
                : '<ul class="team-builder__members" style="list-style: none; padding: 0; margin: var(--space-xs) 0 0;">' + team.slice().sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map(id => {
                    const opts = s.teams.map((_, j) => `<option value="${j}"${j === i ? ' selected' : ''}>${escapeHtml(labels[j])}</option>`).join('');
                    return `<li style="display: flex; align-items: center; justify-content: space-between; gap: var(--space-sm); padding: var(--space-xs) 0; border-bottom: 1px solid var(--color-border);">
                        <span class="team-builder__name">${escapeHtml(nameOf(id))}</span>
                        <select class="form-select team-builder__move" style="min-height: 44px; width: auto;" aria-label="Move ${escapeHtml(nameOf(id))} to" data-student-id="${escapeHtml(String(id))}" onchange="teamBuilder.move(this.dataset.studentId, this.value)">${opts}</select>
                    </li>`;
                }).join('') + '</ul>';
            return `<div class="card team-builder__team" style="margin-top: var(--space-sm);">
                <div class="card__header"><h4 class="card__title">${escapeHtml(labels[i])}</h4></div>
                <div class="card__body">
                    <p class="team-builder__checks" style="color: var(--color-text-secondary);">${words}</p>
                    ${members}
                </div>
            </div>`;
        }).join('');
    },

    // Writes the teams through the normal team save's member helper, in one transaction, by the
    // same positions the panel labelled (R9): list i goes to the period's live team i in name order
    // (an empty list empties it), "Team n" is created only for a non-empty list past them, and a
    // spare team is emptied (never deleted). History rows say performedBy: 'team-builder'.
    writeTeams: async function(period, classId, teams) {
        const p = String(period);
        const out = { reused: [], created: [], emptied: [] };
        // Read before the transaction (settings isn't part of it); autoAssignTeamPeriod takes it once
        // #119 (i429 H1) is in, and reads students inside, so students is in the list (unused before)
        const activeYear = await getActiveSchoolYear();
        await saveTogether(['teams', 'teamMembers', 'teamHistory', 'enrollments', 'students'], async () => {
            const existing = this.existingTeams(await db.teams.toArray(), p);
            const planned = this.plannedNames(existing.map(t => t.name), teams.length);
            const now = new Date().toISOString();
            for (let i = 0; i < teams.length; i++) {
                let teamId;
                if (i < existing.length) {
                    teamId = existing[i].id;
                    await db.teams.update(teamId, { updatedAt: now });
                    (teams[i].length ? out.reused : out.emptied).push(existing[i].name);
                } else {
                    if (!teams[i].length) continue;   // R9: an empty new team isn't created
                    const name = planned[i];
                    teamId = await db.teams.add({ name, classId, period: p, createdAt: now });
                    out.created.push(name);
                }
                await modals.writeTeamMembers(teamId, teams[i], 'team-builder');
                await modals.autoAssignTeamPeriod(teamId, activeYear);
            }
            for (const t of existing.slice(teams.length)) {
                await db.teams.update(t.id, { updatedAt: now });
                await modals.writeTeamMembers(t.id, [], 'team-builder');
                out.emptied.push(t.name);
            }
        });
        return out;
    },

    save: async function() {
        const s = this.state;
        if (!s || !s.teams || this._saving) return;
        if (this.privacyOn()) {
            ui.showToast('Turn privacy mode off to review names before saving', 'warning');
            return;
        }
        // R9: saved by the panel's positions (empty teams included), so each team keeps the name
        // the panel showed; the count is of the non-empty ones
        const count = s.teams.filter(t => t.length).length;
        if (!count || !s.classId) return;
        if (!confirm(`This sets the members of ${count} ${count === 1 ? 'team' : 'teams'} in period ${s.period}. Save?`)) return;
        this._saving = true;
        try {
            const out = await this.writeTeams(s.period, s.classId, s.teams);
            driveSync.markDirty();
            let msg = `Saved ${count} ${count === 1 ? 'team' : 'teams'} for period ${s.period}`;
            if (out.created.length) msg += `; created ${out.created.join(', ')}`;
            if (out.emptied.length) msg += `. Emptied, not deleted (delete or keep): ${out.emptied.join(', ')}`;
            ui.showToast(msg, 'success');
            this.close();
            pages.teams.render();
        } catch (error) {
            console.error('Error saving suggested teams:', error);
            ui.showToast('Failed to save teams; nothing was changed', 'error');
        } finally {
            this._saving = false;
        }
    }
};
