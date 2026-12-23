// ----------------------------------------
// ACTIVITY DETAIL PAGE
// ----------------------------------------
pages.activityDetail = {
    open: function(activityId) {
        state.selectedActivity = activityId;
        router.navigate('activity-detail');
    },
    
    render: async function() {
        const activityId = state.selectedActivity;
        if (!activityId) {
            router.navigate('activities');
            return;
        }
        
        try {
            // Load activity
            const activity = await db.activities.get(activityId);
            if (!activity) {
                ui.showToast('Activity not found', 'error');
                router.navigate('activities');
                return;
            }
            
            // Load checkpoints
            const checkpoints = await db.checkpoints
                .where('activityId')
                .equals(activityId)
                .toArray();
            checkpoints.sort((a, b) => a.number - b.number);
            
            // Load teams for this class
            const allTeams = excludeDeleted(await db.teams.toArray());
            const teams = allTeams.filter(t => t.classId === activity.classId);

            // Load all students in this class
            const periodMap = await db.settings.get('period-year-map');
            const classPeriodsMap = periodMap?.value || {};
            const periodsForClass = Object.entries(classPeriodsMap)
                .filter(([period, classId]) => parseInt(classId) === activity.classId)
                .map(([period]) => period);

            const activeYear = await getActiveSchoolYear();
            const allEnrollments = await db.enrollments.toArray();
            const enrolledStudentIds = new Set(
                allEnrollments
                    .filter(e => periodsForClass.includes(String(e.period)) && (!e.schoolYear || e.schoolYear === activeYear))
                    .map(e => e.studentId)
            );

            const allStudents = excludeDeleted(await db.students.toArray())
                .filter(s => (s.status || 'active') === 'active' && (s.classId === activity.classId || enrolledStudentIds.has(s.id)))
                .sort(sortByStudentName);
            
            // Load all checkpoint completions
            const allCompletions = await db.checkpointCompletions.toArray();
            const checkpointIds = checkpoints.map(cp => cp.id);
            const relevantCompletions = allCompletions.filter(c => 
                checkpointIds.includes(c.checkpointId)
            );

            // Load team members
            const allTeamMembers = await db.teamMembers.toArray();
            
            // Store data for tab rendering
            this._data = { activity, checkpoints, teams, allStudents, relevantCompletions, allTeamMembers };

            // Beta B18 (i622): board G1's frame: where you are, the title block, the chips, the action row
            this._wire();
            await this.renderFrame(activity, checkpoints, allStudents, periodsForClass);

            // Check if we should jump to a specific tab (e.g., from a grading auto-task); setTab marks its button
            const initialTab = state.activityDetailInitialTab || 'overview';
            delete state.activityDetailInitialTab;
            this.setTab(initialTab);
            
            // Hook up Notes
            notesManager.loadNotes('activity', activity.id, 'notes-list-activity');
            const saveBtn = document.getElementById('save-note-btn-activity');
            if (saveBtn) {
                saveBtn.onclick = () => notesManager.addNote('activity', activity.id, 'note-input-activity');
            }
            
        } catch (error) {
            console.error('Error loading activity detail:', error);
            ui.showToast('Failed to load activity details', 'error');
        }
    },

    deduplicateFormSubmissions: function(submissions) {
        // Group by cleaned email, keeping highest-scoring submission per student
        const byEmail = new Map();
        
        for (const sub of submissions) {
            // Strip (1), (2), etc. suffix from email
            let email = (sub.email || '').toLowerCase().trim();
            email = email.replace(/\(\d+\)$/, '').trim();
            if (!email) continue;
            
            // Calculate total score for this submission
            const totalScore = (sub.answers || []).reduce((sum, a) => sum + (a.score || 0), 0);
            
            const existing = byEmail.get(email);
            if (!existing || totalScore > existing._totalScore) {
                byEmail.set(email, { ...sub, email: email, _totalScore: totalScore });
            }
        }
        
        return [...byEmail.values()];
    },

    checkFormSubmissions: async function() {
        const activity = await db.activities.get(state.selectedActivity);
        if (!activity || !activity.formSpreadsheetId) {
            ui.showToast('No form spreadsheet linked to this assignment', 'error');
            return;
        }

        const automationsEnabled = appStorage.local.getItem('automations-enabled') === 'true';
        const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
        if (!automationsEnabled || !webhookUrl) {
            ui.showToast('Email automations must be enabled in Settings', 'error');
            return;
        }

        try {
            ui.showToast('Checking form submissions...', 'info');
            // One import for both Check Submissions buttons (plan row 3-02)
            const c = await formImport.importForActivity(activity, webhookUrl);
            let msg = `✓ ${c.changed} submission(s) updated from form responses`;
            if (c['new-attempt']) msg += ` (${c['new-attempt']} new attempt(s) on graded work)`;
            if (c.autoGraded) msg += ` · ${c.autoGraded} auto-graded`;
            if (c.unmatched > 0) msg += ` (${c.unmatched} unmatched emails)`;
            ui.showToast(msg, c.changed > 0 ? 'success' : 'info', 5000);
            driveSync.markDirty();

            // Refresh the page
            this.render(state.selectedActivity);

        } catch (err) {
            console.error('Form submission check failed:', err);
            ui.showToast("Couldn't check form submissions: " + (err && err.message ? err.message : 'unknown error'), 'error', 8000);
        }
    },

    _data: null,

    // Beta B18 (i622): four tabs (row 119). Today's ids 'teams' and 'students' still work: they open Progress
    // (board G2) on that view. btn is accepted for old callers; the buttons are marked by data-tab.
    setTab: function(tabId, btn) {
        if (tabId === 'teams' || tabId === 'students') { this._progressView = tabId; tabId = 'progress'; }
        if (!['overview', 'progress', 'grading', 'edit'].includes(tabId)) tabId = 'overview';
        this._tab = tabId;
        const view = this._progressView === 'students' ? 'students' : 'teams';
        ['overview', 'progress', 'grading', 'edit'].forEach(t => {
            const el = document.getElementById(`ad-tab-${t}`);
            if (el) el.classList.toggle('hidden', t !== tabId);
        });
        ['teams', 'students'].forEach(v => {
            const el = document.getElementById(`ad-tab-${v}`);
            if (el) el.classList.toggle('hidden', tabId !== 'progress' || v !== view);
        });
        document.querySelectorAll('#ad-progress-switch button[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
        document.querySelectorAll('#page-activity-detail [role="tab"][data-tab]').forEach(b => {
            const on = b.dataset.tab === tabId;
            b.classList.toggle('active', on);
            b.setAttribute('aria-selected', String(on));
        });
        // One primary per screen (4.7): Open in Checkpoints on Overview and Progress; on Grading and Edit the tab's
        // own action is the primary, so it shows as secondary there
        const open = document.getElementById('ad-open-checkpoints');
        if (open) {
            const primary = tabId === 'overview' || tabId === 'progress';
            open.classList.toggle('btn--primary', primary);
            open.classList.toggle('btn--secondary', !primary);
        }

        if (!this._data) return;
        const { activity, checkpoints, teams, allStudents, relevantCompletions, allTeamMembers } = this._data;

        if (tabId === 'overview') this.renderOverview(activity, checkpoints, teams, allStudents, relevantCompletions, allTeamMembers);
        if (tabId === 'progress' && view === 'teams') this.renderTeamTab(teams, checkpoints, relevantCompletions, allTeamMembers, allStudents);
        if (tabId === 'progress' && view === 'students') this.renderStudentTab(allStudents, checkpoints, relevantCompletions, allTeamMembers, teams);
        if (tabId === 'grading') this.renderSubmissions(activity, allStudents);
    },

    // ---- Beta B18 (i622): board G1's frame ----
    // Every control is wired once here (no inline handlers, i475); each reads the assignment shown now.
    _wire: function() {
        if (this._wired) return;
        const page = document.getElementById('page-activity-detail');
        if (!page) return;
        this._wired = true;
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        // Back (row 115): today's Assignments list (B15's course page is not in this base)
        on('ad-back', () => router.navigate('activities'));
        // Open in Checkpoints (row 111): today's Mark Checkpoints call, as the assignment card makes it (B13's
        // open({ activityId }) is not in this base)
        on('ad-open-checkpoints', () => state.updateCurrentPage('checkpoint'));
        on('check-form-submissions-btn', () => this.checkFormSubmissions());
        // Sync to Hub (rows 113, 174): the card's sync, the same payload builder as Full Edit's (hubSync.js)
        on('ad-sync-hub', async (e) => {
            const id = state.selectedActivity;
            await hubSync.syncFromCard(id, e.currentTarget);
            const activity = await db.activities.get(id);
            if (activity && this._data && this._data.activity.id === id) { this._data.activity = activity; this.renderChips(activity, this._formCount); }
        });
        // Update in Classroom (row 166's Update): Full Edit's update send, for the saved assignment
        on('ad-update-classroom', () => this.updateInClassroom(state.selectedActivity));
        page.querySelectorAll('[role="tab"][data-tab]').forEach(b => b.addEventListener('click', () => this.setTab(b.dataset.tab)));
        page.querySelectorAll('#ad-progress-switch button[data-view]').forEach(b => b.addEventListener('click', () => { this._progressView = b.dataset.view; this.setTab('progress'); }));
        // The Edit tab's one mount point: today's Full Edit (row 117) and Quick Edit (row 116) until B19 lands
        const mount = document.getElementById('ad-edit-mount');
        if (mount) mount.addEventListener('click', (e) => {
            const b = e.target.closest('button[data-act]');
            if (!b) return;
            if (b.dataset.act === 'full') modals.openFullEdit(state.selectedActivity);
            if (b.dataset.act === 'quick') modals.showQuickEdit(state.selectedActivity);
        });
    },

    // The words for an assignment's Hub status (B2W's rule: a stopped send never stores lastHubSync, so a stored
    // time is always a real sync; in the beta it came with the copy of her live app, and says so)
    hubWords: function(activity) {
        if (!activity || !activity.lastHubSync) return null;
        const d = new Date(activity.lastHubSync);
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + (betaCopy.isBeta() ? ' in your live app' : '');
    },

    renderChips: function(activity, formCount) {
        const box = document.getElementById('ad-chips');
        if (!box) return;
        const hub = this.hubWords(activity);
        const linked = !!(activity.classroomLinks && Object.keys(activity.classroomLinks).length);
        const chips = [
            { k: 'hub', t: hub ? 'Hub: synced ' + hub : 'Hub: not synced yet', ok: !!hub },
            { k: 'classroom', t: linked ? 'Classroom: linked' : 'Classroom: not linked', ok: linked }
        ];
        if (activity.formSpreadsheetId && formCount) chips.push({ k: 'form', t: `Form: ${formCount.in} of ${formCount.of} in`, ok: formCount.in >= formCount.of });
        box.innerHTML = chips.map(c => `<span class="badge ad-chip${c.ok ? ' badge--success' : ''}" data-chip="${c.k}">${escapeHtml(c.t)}</span>`).join('');
    },

    renderFrame: async function(activity, checkpoints, students, periods) {
        const cls = activity.classId ? await db.classes.get(activity.classId) : null;
        const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
        set('ad-where', (cls ? cls.name : 'Unknown class') + ' · Assignments');
        set('activity-detail-title', activity.name);
        const scoringLabels = { 'rubric': 'Rubric', 'points': 'Points', 'complete-incomplete': 'Complete / incomplete' };
        const today = getTodayString();
        const when = !activity.startDate || !activity.endDate ? '' : (today < activity.startDate ? 'Upcoming' : (today > activity.endDate ? 'Past' : 'Now'));
        set('ad-code-line', [activity.contractCode, activity.activityType || scoringLabels[activity.scoringType], when].filter(Boolean).join(' · '));
        const short = s => s ? new Date(s + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
        const pos = activity.startDate && activity.endDate ? getSchoolDayPosition(today, activity.startDate, activity.endDate, await getActiveNonInstructionalDays()) : null;
        const per = (periods || []).slice().sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })).map(p => p === 'wildcat' ? 'Wildcat' : 'P' + p);
        const perText = per.length > 1 ? per.slice(0, -1).join(', ') + ' and ' + per[per.length - 1] : (per[0] || '');
        set('ad-facts', [
            activity.startDate && activity.endDate ? `${short(activity.startDate)} to ${short(activity.endDate)}` : '',
            pos ? `Day ${pos.currentDay} of ${pos.totalDays}` : '',
            perText,
            `${students.length} student${students.length === 1 ? '' : 's'}`,
            `${checkpoints.length} checkpoint${checkpoints.length === 1 ? '' : 's'}`
        ].filter(Boolean).join(' · '));
        // Form: today's submissions with form answers (the pipeline's "Imported" count), of the students shown
        this._formCount = null;
        if (activity.formSpreadsheetId) {
            const ids = new Set(students.map(s => s.id));
            const subs = await db.submissions.where('activityId').equals(activity.id).toArray();
            this._formCount = { in: new Set(subs.filter(x => x.formResponses && ids.has(x.studentId)).map(x => x.studentId)).size, of: students.length };
        }
        this.renderChips(activity, this._formCount);
        const checkFormBtn = document.getElementById('check-form-submissions-btn');
        if (checkFormBtn) checkFormBtn.style.display = activity.formSpreadsheetId ? '' : 'none';
        // Print step packet (row 121): only for an assignment with steps, as on today's Overview
        const slot = document.getElementById('ad-step-packet-slot');
        if (slot) {
            slot.textContent = '';
            if (stepPacket.hasSteps(activity)) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'btn btn--secondary';
                b.id = 'activity-print-step-packet';
                b.innerHTML = icon('printer') + 'Print step packet';
                b.addEventListener('click', () => stepPacket.open(activity.id));
                slot.appendChild(b);
            }
        }
    },

    // Update in Classroom from G1 (row 166): Full Edit's update send (pages.activityEdit.sendCourseworkUpdate),
    // with what Full Edit's form shows for a saved assignment: each linked course, the name, the default points,
    // the end date and the same links. In the beta it ends in a would-send record (B02's choke point).
    updateInClassroom: async function(activityId) {
        const activity = await db.activities.get(activityId);
        const links = Object.entries((activity && activity.classroomLinks) || {}).filter(([, cw]) => cw && cw !== 'PENDING_CREATE');
        if (!activity || links.length === 0) { ui.showToast('No linked Classroom assignment to update', 'error'); return; }
        for (const [courseId, cwId] of links) {
            await pages.activityEdit.sendCourseworkUpdate({
                courseId, cwId, title: activity.name, maxPoints: parseInt(activity.defaultPoints) || 100, endDate: activity.endDate,
                materials: hubSync.classroomMaterials(activity.sitePageUrl || null, activity.name, activity.materials || [], activity.resourceLinks || [])
            });
        }
    },

    renderOverview: async function(activity, checkpoints, teams, students, completions, teamMembers) {
        // --- Info Card ---
        const info = document.getElementById('activity-detail-info');
        document.getElementById('activity-pipeline-status').innerHTML = '';
        let className = 'Unknown Class';
        if (activity.classId) {
            const cls = await db.classes.get(activity.classId);
            if (cls) className = cls.name;
        }
        const startDate = new Date(activity.startDate + 'T00:00:00');
        const endDate = new Date(activity.endDate + 'T00:00:00');
        const formattedStart = startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const formattedEnd = endDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const scoringLabels = { 'rubric': 'Rubric', 'points': 'Points', 'complete-incomplete': 'Complete/Incomplete' };

        info.innerHTML = `<div class="card__body" style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-sm);">
            <p><strong>Class:</strong> ${escapeHtml(className)}</p>
            <p><strong>Scoring:</strong> ${scoringLabels[activity.scoringType] || 'N/A'}</p>
            <p><strong>Start:</strong> ${escapeHtml(formattedStart)}</p>
            <p><strong>End:</strong> ${escapeHtml(formattedEnd)}</p>
            <p><strong>Checkpoints:</strong> ${checkpoints.length}</p>
            <p><strong>Students:</strong> ${students.length}</p>
            ${activity.description ? `<p style="grid-column: 1 / -1; margin-top: var(--space-xs);"><strong>Description:</strong> ${escapeHtml(activity.description)}</p>` : ''}
        </div>`;

        // --- Stats Cards ---
        const statsContainer = document.getElementById('activity-detail-stats');
        let studentsOnTrack = 0, studentsBehind = 0, studentsAhead = 0;
        let teamsOnTrack = 0, teamsBehind = 0, teamsAhead = 0;

        // Find expected checkpoint (highest where suggested date passed AND a team has completed it)
        let highestExpected = 0;
        const todayStr = getTodayString();
        for (const cp of checkpoints) {
            const isPast = cp.suggestedDate && cp.suggestedDate <= todayStr;
            let anyTeamDone = false;
            for (const team of teams) {
                const members = teamMembers.filter(tm => tm.teamId === team.id).map(tm => tm.studentId);
                if (members.length === 0) continue;
                const done = members.filter(sid => completions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed)).length;
                if (done > members.length / 2) { anyTeamDone = true; break; }
            }
            if (isPast && anyTeamDone) highestExpected = cp.number;
        }

        // Team stats
        teams.forEach(team => {
            const members = teamMembers.filter(tm => tm.teamId === team.id).map(tm => tm.studentId);
            if (members.length === 0) return;
            let teamHighest = 0;
            for (const cp of checkpoints) {
                const done = members.filter(sid => completions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed)).length;
                if (done > members.length / 2) teamHighest = cp.number;
            }
            if (teamHighest > highestExpected) teamsAhead++;
            else if (teamHighest < highestExpected) teamsBehind++;
            else teamsOnTrack++;
        });

        // Student stats
        students.forEach(student => {
            let studentHighest = 0;
            for (const cp of checkpoints) {
                if (completions.some(c => c.checkpointId === cp.id && c.studentId === student.id && c.completed)) {
                    studentHighest = cp.number;
                }
            }
            if (studentHighest > highestExpected) studentsAhead++;
            else if (studentHighest < highestExpected) studentsBehind++;
            else studentsOnTrack++;
        });

        // Submissions & pipeline stats
        const allSubmissions = await db.submissions.toArray();
        const actSubs = allSubmissions.filter(s => s.activityId === activity.id);
        const graded = actSubs.filter(s => s.status === 'graded').length;

        // Pipeline status indicators (6.5)
        const pipelineContainer = document.getElementById('activity-pipeline-status');
        const hasForm = !!(activity.formUrl || activity.formSpreadsheetId);
        const imported = actSubs.filter(s => s.formResponses).length;
        const withFeedback = actSubs.filter(s => formImport.emailFeedback(s) !== '').length;

        // Check feedback send logs: one per student sent to; entityId is the student, not this assignment (i226)
        const feedbackLogs = await db.notes.where('entityType').equals('feedback-log').toArray();
        const actFeedbackLogs = feedbackLogs.filter(n => formImport.feedbackLogIsFor(n, activity));
        const feedbackSent = actFeedbackLogs.length > 0;
        const feedbackSentCount = new Set(actFeedbackLogs.map(n => n.entityId)).size;

        // Check Classroom push logs
        const classroomLogs = await db.notes.where('entityType').equals('classroom-push-log').toArray();
        const actClassroomLogs = classroomLogs.filter(n => n.entityId === activity.id);
        const classroomPushed = actClassroomLogs.length > 0;
        let classroomPushedCount = 0;
        if (classroomPushed) {
            const lastLog = actClassroomLogs.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
            const match = lastLog.text?.match(/Pushed (\d+)/);
            if (match) classroomPushedCount = parseInt(match[1]);
        }

        const hasClassroomLink = activity.classroomLinks && Object.keys(activity.classroomLinks).length > 0;

        const pipelineSteps = [
            { icon: icon('clipboard'), label: 'Form', status: hasForm ? 'done' : 'na', detail: hasForm ? 'Linked' : 'No form' },
            { icon: icon('download'), label: 'Imported', status: imported > 0 ? 'done' : (hasForm ? 'pending' : 'na'), detail: imported > 0 ? imported + ' responses' : (hasForm ? 'Not yet' : '—') },
            { icon: icon('note'), label: 'Graded', status: graded > 0 ? (graded >= students.length ? 'done' : 'partial') : 'pending', detail: graded + '/' + students.length },
            { icon: icon('send'), label: 'Feedback', status: feedbackSent ? 'done' : (withFeedback > 0 ? 'partial' : 'pending'), detail: feedbackSent ? feedbackSentCount + ' sent' : (withFeedback > 0 ? withFeedback + ' written' : 'None') },
            { icon: icon('cap'), label: 'Classroom', status: classroomPushed ? 'done' : (hasClassroomLink ? 'pending' : 'na'), detail: classroomPushed ? classroomPushedCount + ' pushed' : (hasClassroomLink ? 'Ready' : 'Not linked') }
        ];

        const statusColors = { done: 'var(--color-success)', partial: 'var(--color-warning)', pending: 'var(--color-text-tertiary)', na: 'var(--color-text-tertiary)' };
        const statusBg = { done: 'var(--ok-bg)', partial: 'var(--caution-bg)', pending: 'transparent', na: 'transparent' };

        pipelineContainer.innerHTML = `
            <div style="display: flex; align-items: center; gap: var(--space-xs); flex-wrap: wrap; padding: var(--space-sm) var(--space-base); background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-md);">
                <span style="font-size: var(--font-size-body-small); font-weight: 600; color: var(--color-text-secondary); margin-right: var(--space-xs);">Pipeline:</span>
                ${pipelineSteps.map((step, i) => `
                    <span style="display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: var(--radius-md); font-size: var(--font-size-caption); background: ${step.status === 'done' ? 'var(--ok-bg)' : (step.status === 'partial' ? 'var(--caution-bg)' : 'transparent')}; color: ${statusColors[step.status]}; ${step.status === 'na' ? 'opacity: 0.5;' : ''}">
                        ${step.icon} ${step.label}: ${step.detail}
                    </span>
                    ${i < pipelineSteps.length - 1 ? '<span style="color: var(--color-text-tertiary);">→</span>' : ''}
                `).join('')}
            </div>
        `;

        // B06: the overview as stat tiles (label, big number, one-line note)
        const ungraded = Math.max(0, students.length - graded);
        statsContainer.innerHTML = `
            <div class="card stat-tile">
                <div class="stat-tile__label">Teams on track</div>
                <div class="stat-tile__number stat-tile__number--ok">${teamsOnTrack + teamsAhead}</div>
                <div class="stat-tile__note">${teamsBehind} behind</div>
            </div>
            <div class="card stat-tile">
                <div class="stat-tile__label">Students on track</div>
                <div class="stat-tile__number stat-tile__number--ok">${studentsOnTrack + studentsAhead}</div>
                <div class="stat-tile__note">${studentsBehind} behind</div>
            </div>
            <div class="card stat-tile">
                <div class="stat-tile__label">Graded</div>
                <div class="stat-tile__number">${graded}/${students.length}</div>
                <div class="stat-tile__note">${ungraded} not graded yet</div>
            </div>
            <div class="card stat-tile">
                <div class="stat-tile__label">Expected checkpoint</div>
                <div class="stat-tile__number">${highestExpected || '—'}/${checkpoints.length}</div>
                <div class="stat-tile__note">${highestExpected ? 'reached by a team, date passed' : 'none due yet'}</div>
            </div>
        `;

        // --- Checkpoints Summary ---
        const cpContainer = document.getElementById('activity-detail-checkpoints-summary');
        if (checkpoints.length > 0) {
            let cpHtml = '<div class="card__header"><h3>Checkpoints</h3></div><div class="card__body"><table style="width: 100%; border-collapse: collapse; font-size: var(--font-size-body-small);">';
            cpHtml += '<thead><tr><th style="text-align: left; padding: var(--space-xs);">#</th><th style="text-align: left; padding: var(--space-xs);">Title</th><th style="text-align: center; padding: var(--space-xs);">Target Date</th><th style="text-align: center; padding: var(--space-xs);">Completion</th></tr></thead><tbody>';
            checkpoints.forEach(cp => {
                const completed = students.filter(s => completions.some(c => c.checkpointId === cp.id && c.studentId === s.id && c.completed)).length;
                const pct = students.length > 0 ? Math.round((completed / students.length) * 100) : 0;
                cpHtml += `<tr>
                    <td style="padding: var(--space-xs);">${cp.number}</td>
                    <td style="padding: var(--space-xs);">${escapeHtml(cp.title)}</td>
                    <td style="text-align: center; padding: var(--space-xs);">${cp.suggestedDate || '—'}</td>
                    <td style="text-align: center; padding: var(--space-xs);">
                        <div style="display: flex; align-items: center; gap: var(--space-xs); justify-content: center;">
                            <div style="flex: 1; max-width: 80px; height: 8px; background: var(--color-border); border-radius: var(--radius-sm); overflow: hidden;">
                                <div style="width: ${pct}%; height: 100%; background: ${pct === 100 ? 'var(--color-success)' : 'var(--color-info)'}; border-radius: var(--radius-sm);"></div>
                            </div>
                            <span>${completed}/${students.length}</span>
                        </div>
                    </td>
                </tr>`;
                // i434 (B09): the checkpoint's recap lists, folded, on her view only (escaped: text, never HTML)
                const recap = [['sinceLastCheckpoint', 'Since the last checkpoint'], ['beforeNextCheckpoint', 'Before the next checkpoint']]
                    .filter(([field]) => Array.isArray(cp[field]) && cp[field].length);
                if (recap.length) {
                    cpHtml += `<tr><td></td><td colspan="3" style="padding: 0 var(--space-xs) var(--space-xs);"><div class="cp-recap cp-recap--detail" data-cp-number="${escapeHtml(String(cp.number))}">${recap.map(([field, heading]) =>
                        `<details class="cp-recap__list"><summary>${heading}</summary><ul class="cp-recap__items">${cp[field].map(line => `<li>${escapeHtml(String(line))}</li>`).join('')}</ul></details>`).join('')}</div></td></tr>`;
                }
            });
            cpHtml += '</tbody></table></div>';
            cpContainer.innerHTML = cpHtml;
            cpContainer.style.display = '';
        } else {
            cpContainer.style.display = 'none';
        }
    },

    renderTeamTab: function(teams, checkpoints, completions, teamMembers, students) {
        const statusContainer = document.getElementById('activity-detail-team-status');
        const teamsContainer = document.getElementById('activity-detail-teams');

        // Calculate team statuses
        const todayStr = getTodayString();
        let highestExpected = 0;
        for (const cp of checkpoints) {
            const isPast = cp.suggestedDate && cp.suggestedDate <= todayStr;
            let anyTeamDone = false;
            for (const team of teams) {
                const members = teamMembers.filter(tm => tm.teamId === team.id).map(tm => tm.studentId);
                if (members.length === 0) continue;
                const done = members.filter(sid => completions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed)).length;
                if (done > members.length / 2) { anyTeamDone = true; break; }
            }
            if (isPast && anyTeamDone) highestExpected = cp.number;
        }

        const ahead = [], onTrack = [], behind = [];
        teams.forEach(team => {
            const members = teamMembers.filter(tm => tm.teamId === team.id).map(tm => tm.studentId);
            let teamHighest = 0;
            for (const cp of checkpoints) {
                const done = members.filter(sid => completions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed)).length;
                if (done > members.length / 2) teamHighest = cp.number;
            }
            const teamInfo = { ...team, highest: teamHighest, members };
            if (teamHighest > highestExpected) ahead.push(teamInfo);
            else if (teamHighest < highestExpected) behind.push(teamInfo);
            else onTrack.push(teamInfo);
        });

        // i369: these cards say where each team stands today ("Schedule now"); the "By date" line counts when
        // each finished checkpoint was ticked against its target date (design v4, §4A)
        let statusHtml = '<div style="display: flex; gap: var(--space-base); flex-wrap: wrap; margin-bottom: var(--space-base);">';
        if (ahead.length > 0) statusHtml += `<div class="card" style="flex: 1; min-width: 200px; padding: var(--space-sm); border-left: 4px solid var(--accent);"><strong style="color: var(--accent-text);">Schedule now: Ahead (${ahead.length})</strong><div style="font-size: var(--font-size-body-small); margin-top: 4px;">${ahead.map(t => escapeHtml(t.name)).join(', ')}</div></div>`;
        if (onTrack.length > 0) statusHtml += `<div class="card" style="flex: 1; min-width: 200px; padding: var(--space-sm); border-left: 4px solid var(--color-success);"><strong style="color: var(--color-success);">Schedule now: On Track (${onTrack.length})</strong><div style="font-size: var(--font-size-body-small); margin-top: 4px;">${onTrack.map(t => escapeHtml(t.name)).join(', ')}</div></div>`;
        if (behind.length > 0) statusHtml += `<div class="card" style="flex: 1; min-width: 200px; padding: var(--space-sm); border-left: 4px solid var(--color-error);"><strong style="color: var(--color-error);">Schedule now: Behind (${behind.length})</strong><div style="font-size: var(--font-size-body-small); margin-top: 4px;">${behind.map(t => escapeHtml(t.name)).join(', ')}</div></div>`;
        statusHtml += '</div>';
        const teamStudentIds = new Set(teamMembers.filter(tm => teams.some(t => t.id === tm.teamId)).map(tm => tm.studentId));
        const classByDate = byDateCountsText(completions.filter(c => teamStudentIds.has(c.studentId)));
        statusHtml += `<p class="by-date-line" id="activity-detail-team-bydate" style="margin-bottom: var(--space-base);">${escapeHtml(classByDate)}</p>`;
        statusContainer.innerHTML = statusHtml;

        // Team breakdown cards
        this.renderTeamProgress(teams, checkpoints, completions);
    },

    renderStudentTab: function(allStudents, checkpoints, completions, teamMembers, teams) {
        const statusContainer = document.getElementById('activity-detail-student-status');

        const todayStr = getTodayString();
        let highestExpected = 0;
        for (const cp of checkpoints) {
            const isPast = cp.suggestedDate && cp.suggestedDate <= todayStr;
            let anyTeamDone = false;
            for (const team of teams) {
                const members = teamMembers.filter(tm => tm.teamId === team.id).map(tm => tm.studentId);
                if (members.length === 0) continue;
                const done = members.filter(sid => completions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed)).length;
                if (done > members.length / 2) { anyTeamDone = true; break; }
            }
            if (isPast && anyTeamDone) highestExpected = cp.number;
        }

        const ahead = [], onTrack = [], behind = [];
        allStudents.forEach(student => {
            let studentHighest = 0;
            for (const cp of checkpoints) {
                if (completions.some(c => c.checkpointId === cp.id && c.studentId === student.id && c.completed)) {
                    studentHighest = cp.number;
                }
            }
            if (studentHighest > highestExpected) ahead.push(displayName(student));
            else if (studentHighest < highestExpected) behind.push(displayName(student));
            else onTrack.push(displayName(student));
        });

        let statusHtml = '<div style="display: flex; gap: var(--space-base); flex-wrap: wrap; margin-bottom: var(--space-base);">';
        if (ahead.length > 0) statusHtml += `<div class="card" style="flex: 1; min-width: 200px; padding: var(--space-sm); border-left: 4px solid var(--accent);"><strong style="color: var(--accent-text);">Ahead (${ahead.length})</strong><div style="font-size: var(--font-size-body-small); margin-top: 4px;">${ahead.map(n => escapeHtml(n)).join(', ')}</div></div>`;
        if (onTrack.length > 0) statusHtml += `<div class="card" style="flex: 1; min-width: 200px; padding: var(--space-sm); border-left: 4px solid var(--color-success);"><strong style="color: var(--color-success);">On Track (${onTrack.length})</strong><div style="font-size: var(--font-size-body-small); margin-top: 4px;">${onTrack.map(n => escapeHtml(n)).join(', ')}</div></div>`;
        if (behind.length > 0) statusHtml += `<div class="card" style="flex: 1; min-width: 200px; padding: var(--space-sm); border-left: 4px solid var(--color-error);"><strong style="color: var(--color-error);">Behind (${behind.length})</strong><div style="font-size: var(--font-size-body-small); margin-top: 4px;">${behind.map(n => escapeHtml(n)).join(', ')}</div></div>`;
        statusHtml += '</div>';
        statusContainer.innerHTML = statusHtml;

        // Checkpoint completion chart
        this.renderStudentChart(allStudents, checkpoints, completions);
    },
    
    renderTeamProgress: async function(teams, checkpoints, completions) {
        const container = document.getElementById('activity-detail-teams');
        
        if (teams.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary);">No teams for this Class.</p>';
            return;
        }
        
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        container.innerHTML = '';
        container.style.cssText = 'display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: var(--space-base);';
        
        for (const team of teams) {
            const teamMemberRecords = await db.teamMembers
                .where('teamId')
                .equals(team.id)
                .toArray();
            const teamStudentIds = teamMemberRecords.map(tm => tm.studentId);
            
            // Find current checkpoint (first incomplete one)
            let currentCheckpoint = null;
            let completedCount = 0;
            
            for (const cp of checkpoints) {
                const allComplete = teamStudentIds.every(sid =>
                    completions.some(c =>
                        c.checkpointId === cp.id &&
                        c.studentId === sid &&
                        c.completed
                    )
                );
                
                if (allComplete) {
                    completedCount++;
                } else if (!currentCheckpoint) {
                    currentCheckpoint = cp;
                }
            }
            
            // Determine status (ahead, on track, behind)
            let status = 'on-track';
            let statusSymbol = icon('clock');
            let statusText = 'On Track';
            let statusClass = 'activity-detail__alert--warning';
            
            if (currentCheckpoint && currentCheckpoint.suggestedDate) {
                const suggestedParts = currentCheckpoint.suggestedDate.split('-');
                const suggestedDate = new Date(suggestedParts[0], suggestedParts[1] - 1, suggestedParts[2]);
                
                if (today > suggestedDate) {
                    status = 'behind';
                    statusSymbol = icon('alert');
                    statusText = 'Behind Schedule';
                    statusClass = 'activity-detail__alert--error';
                } else if (completedCount > currentCheckpoint.number - 1) {
                    status = 'ahead';
                    statusSymbol = icon('bolt');
                    statusText = 'Ahead of Schedule';
                    statusClass = 'activity-detail__alert--success';
                }
            }
            
            const currentCpText = currentCheckpoint 
                ? `Working on CP ${currentCheckpoint.number}: ${currentCheckpoint.title}`
                : '✓ All Checkpoints Complete';

            // i369: one "By date" result per checkpoint the team has ticked (members' saved results)
            const byDateRows = [];
            for (const cp of checkpoints) {
                const done = completions.filter(c => c.checkpointId === cp.id && c.completed && teamStudentIds.includes(c.studentId));
                if (!done.length) continue;
                const kinds = [...new Set(done.map(byDateTimingOf))];
                let shown;
                if (kinds.length === 1) {
                    // All alike: one badge (for BEHIND, the most days)
                    const worst = done.slice().sort((a, b) => (Number(b.schoolDaysDelta) || 0) - (Number(a.schoolDaysDelta) || 0))[0];
                    shown = byDateBadgeHtml(worst);
                } else {
                    shown = `<span class="by-date-badge by-date-badge--none" data-by-date="mixed">${escapeHtml(byDateCountsText(done))}</span>`;
                }
                byDateRows.push(`<div class="team-bydate-row" style="display: flex; gap: var(--space-xs); align-items: center; flex-wrap: wrap; margin-top: 4px;"><span style="font-size: var(--font-size-body-small);">CP ${escapeHtml(String(cp.number))}</span>${shown}</div>`);
            }
            
            const card = document.createElement('div');
            card.className = `card activity-detail__alert ${statusClass}`;
            card.innerHTML = `
                <div class="card__body">
                    <div style="display: flex; align-items: center; gap: var(--space-sm); margin-bottom: var(--space-sm);">
                        <span style="font-size: var(--type-big-number-size);">${statusSymbol}</span>
                        <div>
                            <strong>${escapeHtml(team.name)}</strong>
                            <p style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Schedule now: ${statusText}</p>
                        </div>
                    </div>
                    <p style="font-size: var(--font-size-body-small);">${escapeHtml(currentCpText)}</p>
                    <p style="font-size: var(--font-size-body-small); margin-top: var(--space-xs);">Progress: ${completedCount}/${checkpoints.length} checkpoints</p>
                    ${byDateRows.length ? `<div class="team-bydate" style="margin-top: var(--space-xs);">${byDateRows.join('')}</div>` : ''}
                </div>
            `;
            container.appendChild(card);
        }
    },
    
    renderStudentChart: function(students, checkpoints, completions) {
        const container = document.getElementById('activity-detail-chart');
        
        if (students.length === 0 || checkpoints.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary);">No data to display.</p>';
            return;
        }
        
        let html = '<div class="checkpoint-chart"><table><thead><tr>';
        html += '<th>Student</th>';
        checkpoints.forEach(cp => {
            html += `<th>CP ${cp.number}</th>`;
        });
        html += '</tr></thead><tbody>';
        
        students.forEach(student => {
            html += `<tr><td>${escapeHtml(displayName(student))}</td>`;
            checkpoints.forEach(cp => {
                const completion = completions.find(c =>
                    c.checkpointId === cp.id &&
                    c.studentId === student.id &&
                    c.completed
                );
                
                if (completion && completion.completedAt) {
                    const date = new Date(completion.completedAt);
                    const formatted = date.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' });
                    html += `<td class="complete">${icon('check')}<br><small>${formatted}</small></td>`;
                } else {
                    html += `<td class="incomplete">${icon('x')}</td>`;
                }
            });
            html += '</tr>';
        });
        
        html += '</tbody></table></div>';
        container.innerHTML = html;
    },

    renderSubmissions: async function(activity, students) {
        const container = document.getElementById('activity-submissions');
        const badge = document.getElementById('submissions-scoring-badge');
        const scoringType = activity.scoringType || 'complete-incomplete';

        // Capture which student <details> cards are currently open so we can restore after re-render
        const openStudentIds = new Set();
        container.querySelectorAll('details[data-student-id]').forEach(d => {
            if (d.open) openStudentIds.add(d.getAttribute('data-student-id'));
        });

        const scoringLabels = { 'rubric': 'Rubric', 'points': 'Points', 'complete-incomplete': 'Complete/Incomplete' };
        badge.textContent = scoringLabels[scoringType] || 'Unknown';

        // Load existing submissions for this activity
        const allSubmissions = await db.submissions.toArray();
        const activitySubmissions = allSubmissions.filter(s => s.activityId === activity.id);
        const submissionMap = new Map(activitySubmissions.map(s => [s.studentId, s]));

        // Load checkpoint data for auto-status
        const checkpoints = await db.checkpoints.where('activityId').equals(activity.id).toArray();
        const allCompletions = await db.checkpointCompletions.toArray();

        // Auto-calculate and update statuses
        for (const student of students) {
            const sub = submissionMap.get(student.id);
            
            // Count completed checkpoints
            let cpCompleted = 0;
            for (const cp of checkpoints) {
                if (allCompletions.some(c => c.checkpointId === cp.id && c.studentId === student.id && c.completed)) {
                    cpCompleted++;
                }
            }

            // Determine auto-status
            let autoStatus = 'not-started';
            if (scoringType === 'rubric' && sub?.rubricScores && activity.rubric?.criteria?.length > 0 && activity.rubric.criteria.every(c => sub.rubricScores[c.name])) {
                autoStatus = 'graded';
            } else if (scoringType === 'points' && sub?.score != null) {
                autoStatus = 'graded';
            } else if (sub?.status === 'submitted') {
                autoStatus = 'submitted'; // preserve manual or Google Forms "submitted"
            } else if (cpCompleted > 0) {
                autoStatus = 'in-progress';
            }

            // Her rule for auto-scored work (i023, B12): the form is in and every linked skill is rated
            if (autoStatus === 'submitted' && sub && await formImport.autoGradeIfReady(activity, sub)) autoStatus = 'graded';

            // Update if status has changed (don't downgrade manually set statuses, and never
            // change a status she set herself, DL12)
            const currentStatus = sub?.status || 'not-started';
            const statusRank = { 'not-started': 0, 'in-progress': 1, 'submitted': 2, 'graded': 3 };
            if (sub && sub.statusSetBy === 'teacher') continue;
            if (statusRank[autoStatus] > statusRank[currentStatus]) {
                if (sub) {
                    const statusUpdate = { status: autoStatus, updatedAt: new Date().toISOString() };
                    if (sub.markOnly) statusUpdate.markOnly = false;   // i435: the row is real now
                    // Sprint 13.5: Set gradedAt when auto-updating to graded
                    if (autoStatus === 'graded' && currentStatus !== 'graded') {
                        statusUpdate.gradedAt = new Date().toISOString();
                    }
                    await db.submissions.update(sub.id, statusUpdate);
                    sub.status = autoStatus;
                } else {
                    const newSub = {
                        activityId: activity.id,
                        studentId: student.id,
                        status: autoStatus,
                        submittedAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString()
                    };
                    // Sprint 13.5: Set gradedAt for new submission created as graded
                    if (autoStatus === 'graded') {
                        newSub.gradedAt = new Date().toISOString();
                    }
                    const newId = await db.submissions.add(newSub);
                    newSub.id = newId;
                    submissionMap.set(student.id, newSub);
                }
            }
        }

        students = gradingSortStudents(students, submissionMap);

        // i411: the contract's deliverable marks, below the grading list (report only; never feeds a grade)
        if (typeof contractReport !== 'undefined') {
            try { await contractReport.renderPanel(activity, students); } catch (err) { console.error('Deliverables panel failed', err); }
        }

        if (students.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary);">No students found for this class.</p>';
            return;
        }

        let cpBreakdownHtml = '';

        // Query which students already received feedback today (for per-student send buttons)
        const todayStr = getTodayString();
        const automationsOn = appStorage.local.getItem('automations-enabled') === 'true';
        const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
        const showSendBtns = automationsOn && !!webhookUrl;
        let sentToday = new Set();
        if (showSendBtns) sentToday = await formImport.feedbackSentToday(activity);   // this activity, local date (BUG8)

        // Sprint 19.3: Pre-load mastery data for the grading renderer
        // The class's "Skills grading" switch (Settings → Classes; plan row 3-01)
        const isMasteryMode = isSkillsGradedMode(await getClassMasteryMode(activity.classId));
        let allSkillObservations = [];
        let skillLevelsMap = new Map();
        if (isMasteryMode) {
            allSkillObservations = excludeDeleted(await db.skillObservations.where('activityId').equals(activity.id).toArray());
            const studentIds = students.map(s => s.id);
            const allSkillLevels = (await db.skillLevels.where('studentId').anyOf(studentIds).toArray()).filter(isLevelLive);
            allSkillLevels.forEach(sl => {
                skillLevelsMap.set(sl.studentId + '-' + sl.skillId, sl);
            });
        }

        if (scoringType === 'rubric' || (await getLiveSkillLinks(activity.id)).length > 0) {
            await this.renderRubricGrading(container, activity, students, submissionMap, showSendBtns, sentToday, isMasteryMode, allSkillObservations, skillLevelsMap, checkpoints, allCompletions);
        } else if (scoringType === 'points') {
            this.renderPointsGrading(container, activity, students, submissionMap, showSendBtns, sentToday, { isMasteryMode, checkpoints, allCompletions });
        } else {
            this.renderCompleteIncompleteGrading(container, activity, students, submissionMap, showSendBtns, sentToday, { isMasteryMode, checkpoints, allCompletions });
        }
        
        // s840 (spec §7): the Form's conclusion-question scores, as suggested skill ratings she reviews and saves
        if (isMasteryMode) await this.renderConclusionProposals(container, activity, students, submissionMap);

        // Show/hide Send All Feedback button
        const feedbackBtn = document.getElementById('send-feedback-btn');
        if (feedbackBtn) {
            const automationsOn = appStorage.local.getItem('automations-enabled') === 'true';
            const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
            const hasFeedback = [...submissionMap.values()].some(s => s?.feedback && s.feedback.trim() !== '');
            feedbackBtn.style.display = (automationsOn && webhookUrl && hasFeedback) ? '' : 'none';
        }

        // Show/hide Export Grades buttons — visible whenever any submissions exist
        const hasAnySubmissions = submissionMap.size > 0;
        const classroomExportBtn = document.getElementById('export-grades-classroom-btn');
        const progressbookExportBtn = document.getElementById('export-grades-progressbook-btn');
        if (classroomExportBtn) classroomExportBtn.style.display = hasAnySubmissions ? '' : 'none';
        if (progressbookExportBtn) progressbookExportBtn.style.display = hasAnySubmissions ? '' : 'none';

        // Show/hide Push to Classroom button (6.4)
        const classroomBtn = document.getElementById('push-classroom-btn');
        if (classroomBtn) {
            const actForBtn = await db.activities.get(state.selectedActivity);
            const hasClassroomLink = actForBtn && actForBtn.classroomLinks && Object.keys(actForBtn.classroomLinks).length > 0;
            const automationsOn = appStorage.local.getItem('automations-enabled') === 'true';
            const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
            classroomBtn.style.display = (hasClassroomLink && automationsOn && webhookUrl) ? '' : 'none';
        }

        // Restore previously-open student <details> cards after re-render
        if (openStudentIds.size > 0) {
            container.querySelectorAll('details[data-student-id]').forEach(d => {
                if (openStudentIds.has(d.getAttribute('data-student-id'))) {
                    d.open = true;
                }
            });
        }
    },

    renderCompleteIncompleteGrading: function(container, activity, students, submissionMap, showSendBtns, sentToday, pp) {
        let html = '<div style="margin-bottom: var(--space-sm); text-align: right;"><button class="btn btn--secondary" style="font-size: var(--type-label-size); padding: 4px 12px;" onclick="(function(btn){ var rows=btn.closest(\'div\').parentElement.querySelectorAll(\'.fb-collapse-row\'); var hide=rows[0]&&rows[0].style.display!==\'none\'; rows.forEach(function(r){r.style.display=hide?\'none\':\'table-row\';}); btn.textContent=hide?\'Expand Feedback\':\'Collapse Feedback\';})(this)">Collapse Feedback</button></div>';
        html += '<table style="width: 100%; border-collapse: collapse;">';
        html += '<thead><tr><th style="text-align: left; padding: var(--space-sm); border-bottom: 2px solid var(--color-border);">Student</th>';
        html += '<th style="text-align: center; padding: var(--space-sm); border-bottom: 2px solid var(--color-border);">Status</th></tr></thead><tbody>';

        students.forEach(student => {
            const sub = submissionMap.get(student.id);
            const status = sub?.status || 'not-started';
            const statusColors = {
                'not-started': 'var(--color-text-tertiary)',
                'in-progress': 'var(--color-warning)',
                'submitted': 'var(--color-info)',
                'graded': 'var(--color-success)'
            };
            const bgColors = {
                'not-started': 'var(--warn)',
                'in-progress': 'var(--caution)',
                'submitted': 'var(--ok)',
                'graded': 'var(--accent)'
            };

            html += `<tr style="background: ${bgColors[status] || ''};">
                <td style="padding: var(--space-sm); border-bottom: 1px solid var(--color-border); font-weight: 500;">${escapeHtml(displayName(student))} ${this.excusedHtml(activity.id, student, sub)}</td>
                <td style="padding: var(--space-sm); border-bottom: 1px solid var(--color-border); text-align: center;">
                    <select onchange="pages.activityDetail.saveSubmission(${activity.id}, ${student.id}, this.value, null)" style="padding: 4px 8px; border-radius: var(--radius-sm); border: 1px solid var(--color-border); color: ${statusColors[status]};">
                        <option value="not-started" ${status === 'not-started' ? 'selected' : ''}>Not Started</option>
                        <option value="in-progress" ${status === 'in-progress' ? 'selected' : ''}>In Progress</option>
                        <option value="submitted" ${status === 'submitted' ? 'selected' : ''}>Submitted</option>
                        <option value="graded" ${status === 'graded' ? 'selected' : ''}>Complete</option>
                    </select>
                    ${this.extensionHtml(activity, student, sub)}
                    ${(() => { const attemptCount = (sub?.attempts?.length || 0) + 1; return attemptCount > 1 ? `<div style="margin-top: var(--space-xs); font-size: var(--font-size-body-small); color: var(--color-text-secondary);"><strong>Attempt ${attemptCount} of ${attemptCount}</strong> <button class="btn btn--secondary" style="padding: 2px 8px; font-size: var(--type-label-size); margin-left: var(--space-sm);" onclick="pages.activityDetail.showAttemptHistory(${activity.id}, ${student.id}, event)">View History</button></div>` : ''; })()}
                </td>
            </tr>`;

            // s810 (i118 gap): a skills-graded activity with no skill links still has its Professional Practice rating
            if (pp && pp.isMasteryMode) {
                html += `<tr class="pp-row" style="background: ${bgColors[status] || ''};"><td colspan="2" style="padding: 0 var(--space-sm) var(--space-sm);">${this.professionalPracticeHtml(activity, student, sub, pp.checkpoints, pp.allCompletions)}</td></tr>`;
            }

            // Teacher feedback row
            const hasFbCI = !!sub && formImport.emailFeedback(sub) !== '';
            const sentTodayCI = sentToday.has(student.id);
            html += `<tr class="fb-collapse-row" style="background: ${bgColors[status] || ''};">
                <td colspan="2" style="padding: 0 var(--space-sm) var(--space-sm); border-bottom: 1px solid var(--color-border);">
                    ${formImport.formFeedbackHtml(sub)}<textarea id="fb-text-${student.id}" placeholder="Add feedback for ${escapeHtml(displayName(student))}..."
                        onblur="pages.activityDetail.saveFeedback(${activity.id}, ${student.id}, this.value)"
                        oninput="var b=document.getElementById('send-fb-${student.id}'); if(b && !b.textContent.startsWith('✓')) b.disabled=!this.value.trim();"
                        style="width: 100%; min-height: 50px; padding: var(--space-xs); border: 1px solid var(--color-border); border-radius: var(--radius-sm); font-size: var(--font-size-body-small); font-family: inherit; resize: vertical; box-sizing: border-box;"
                    >${escapeHtml(sub?.feedback || '')}</textarea>
                    ${showSendBtns ? `<div style="text-align: right; margin-top: 4px;">
                        <button id="send-fb-${student.id}" class="btn btn--secondary" style="font-size: var(--type-label-size); padding: 2px 10px;"
                            onclick="pages.activityDetail.sendStudentFeedback(${activity.id}, ${student.id})"
                            ${sentTodayCI ? 'disabled' : (!hasFbCI ? 'disabled' : '')}>${sentTodayCI ? '✓ Sent' : '' + icon('send') + 'Send'}</button>
                    </div>` : ''}
                    </td>
            </tr>`;

            // Form responses expandable row
            if (sub?.formResponses?.answers?.length > 0) {
                const fr = sub.formResponses;
                html += `<tr style="background: ${bgColors[status] || ''};">
                    <td colspan="2" style="padding: 0 var(--space-sm) var(--space-sm); border-bottom: 1px solid var(--color-border);">
                        <details>
                            <summary style="cursor: pointer; font-size: var(--font-size-body-small); font-weight: 600; color: var(--color-text-secondary); user-select: none;">
                                ${icon('clipboard')}Form Responses${fr.totalScore != null ? ` — Score: ${fr.totalScore}${fr.totalPossible ? '/' + fr.totalPossible : ''}` : ''}
                            </summary>
                            <div style="margin-top: var(--space-xs); font-size: var(--font-size-body-small);">
                                ${fr.answers.map((a, idx) => `
                                    <div style="padding: 6px 0; ${idx > 0 ? 'border-top: 1px solid var(--color-border);' : ''}">
                                        <div style="font-weight: 600; color: var(--color-text-secondary); margin-bottom: 2px;">${escapeHtml(a.question)}</div>
                                        <div style="color: var(--color-text-primary);">${escapeHtml(a.answer || '—')}</div>
                                        ${a.score != null ? `<div style="color: var(--color-info); margin-top: 2px;">Score: ${a.score}${a.maxPoints ? '/' + a.maxPoints : ''}</div>` : ''}
                                        ${a.autoFeedback ? `<div style="color: var(--color-text-tertiary); font-style: italic; margin-top: 2px;">${escapeHtml(a.autoFeedback)}</div>` : ''}
                                    </div>
                                `).join('')}
                                ${fr.autoFeedback ? `<div style="padding: 6px 0; border-top: 1px solid var(--color-border); color: var(--color-text-tertiary); font-style: italic;">Overall: ${escapeHtml(fr.autoFeedback)}</div>` : ''}
                            </div>
                        </details>
                    </td>
                </tr>`;
            }
        });

        html += '</tbody></table>';
        container.innerHTML = html;
    },

    renderPointsGrading: function(container, activity, students, submissionMap, showSendBtns, sentToday, pp) {
        const maxPoints = activity.defaultPoints || 100;
        let html = '<div style="margin-bottom: var(--space-sm); text-align: right;"><button class="btn btn--secondary" style="font-size: var(--type-label-size); padding: 4px 12px;" onclick="(function(btn){ var rows=btn.closest(\'div\').parentElement.querySelectorAll(\'.fb-collapse-row\'); var hide=rows[0]&&rows[0].style.display!==\'none\'; rows.forEach(function(r){r.style.display=hide?\'none\':\'table-row\';}); btn.textContent=hide?\'Expand Feedback\':\'Collapse Feedback\';})(this)">Collapse Feedback</button></div>';
        html += '<table style="width: 100%; border-collapse: collapse;">';
        html += `<thead><tr>
            <th style="text-align: left; padding: var(--space-sm); border-bottom: 2px solid var(--color-border);">Student</th>
            <th style="text-align: center; padding: var(--space-sm); border-bottom: 2px solid var(--color-border);">Score (/${maxPoints})</th>
            <th style="text-align: center; padding: var(--space-sm); border-bottom: 2px solid var(--color-border);">Status</th>
        </tr></thead><tbody>`;

        students.forEach(student => {
            const sub = submissionMap.get(student.id);
            const status = sub?.status || 'not-started';
            const score = sub?.score ?? '';
            const pct = score !== '' ? Math.round((score / maxPoints) * 100) : null;
            const statusBgColors = { 'not-started': 'var(--warn-bg)', 'in-progress': 'var(--caution-bg)', 'submitted': 'var(--ok-bg)', 'graded': 'var(--accent-soft)' };
            const bgColor = statusBgColors[status] || '';

            html += `<tr style="background: ${bgColor};">
                <td style="padding: var(--space-sm); border-bottom: 1px solid var(--color-border); font-weight: 500;">${escapeHtml(displayName(student))} ${this.excusedHtml(activity.id, student, sub)}</td>
                <td style="padding: var(--space-sm); border-bottom: 1px solid var(--color-border); text-align: center;">
                    <input type="number" min="0" max="${maxPoints}" value="${score}" placeholder="—"
                        style="width: 70px; text-align: center; padding: 4px; border: 1px solid var(--color-border); border-radius: var(--radius-sm);"
                        onchange="pages.activityDetail.saveSubmission(${activity.id}, ${student.id}, 'graded', parseFloat(this.value))">
                    ${pct !== null ? `<span style="font-size: var(--font-size-body-small); color: var(--color-text-tertiary); margin-left: 4px;">(${pct}%)</span>` : ''}
                </td>
                <td style="padding: var(--space-sm); border-bottom: 1px solid var(--color-border); text-align: center;">
                    <select onchange="pages.activityDetail.saveSubmission(${activity.id}, ${student.id}, this.value, null)" style="padding: 4px 8px; border-radius: var(--radius-sm); border: 1px solid var(--color-border);">
                        <option value="not-started" ${status === 'not-started' ? 'selected' : ''}>Not Started</option>
                        <option value="in-progress" ${status === 'in-progress' ? 'selected' : ''}>In Progress</option>
                        <option value="submitted" ${status === 'submitted' ? 'selected' : ''}>Submitted</option>
                        <option value="graded" ${status === 'graded' ? 'selected' : ''}>Graded</option>
                    </select>
                    ${this.extensionHtml(activity, student, sub)}
                    ${(() => { const attemptCount = (sub?.attempts?.length || 0) + 1; return attemptCount > 1 ? `<div style="margin-top: var(--space-xs); font-size: var(--font-size-body-small); color: var(--color-text-secondary);"><strong>Attempt ${attemptCount} of ${attemptCount}</strong> <button class="btn btn--secondary" style="padding: 2px 8px; font-size: var(--type-label-size); margin-left: var(--space-sm);" onclick="pages.activityDetail.showAttemptHistory(${activity.id}, ${student.id}, event)">View History</button></div>` : ''; })()}
                </td>
            </tr>`;

            // s810 (i118 gap): a skills-graded activity with no skill links still has its Professional Practice rating
            if (pp && pp.isMasteryMode) {
                html += `<tr class="pp-row" style="background: ${bgColor};"><td colspan="3" style="padding: 0 var(--space-sm) var(--space-sm);">${this.professionalPracticeHtml(activity, student, sub, pp.checkpoints, pp.allCompletions)}</td></tr>`;
            }

            // Teacher feedback row
            const hasFbPts = !!sub && formImport.emailFeedback(sub) !== '';
            const sentTodayPts = sentToday.has(student.id);
            html += `<tr class="fb-collapse-row" style="background: ${bgColor};">
                <td colspan="3" style="padding: 0 var(--space-sm) var(--space-sm); border-bottom: 1px solid var(--color-border);">
                    ${formImport.formFeedbackHtml(sub)}<textarea id="fb-text-${student.id}" placeholder="Add feedback for ${escapeHtml(displayName(student))}..."
                        onblur="pages.activityDetail.saveFeedback(${activity.id}, ${student.id}, this.value)"
                        oninput="var b=document.getElementById('send-fb-${student.id}'); if(b && !b.textContent.startsWith('✓')) b.disabled=!this.value.trim();"
                        style="width: 100%; min-height: 50px; padding: var(--space-xs); border: 1px solid var(--color-border); border-radius: var(--radius-sm); font-size: var(--font-size-body-small); font-family: inherit; resize: vertical; box-sizing: border-box;"
                    >${escapeHtml(sub?.feedback || '')}</textarea>
                    ${showSendBtns ? `<div style="text-align: right; margin-top: 4px;">
                        <button id="send-fb-${student.id}" class="btn btn--secondary" style="font-size: var(--type-label-size); padding: 2px 10px;"
                            onclick="pages.activityDetail.sendStudentFeedback(${activity.id}, ${student.id})"
                            ${sentTodayPts ? 'disabled' : (!hasFbPts ? 'disabled' : '')}>${sentTodayPts ? '✓ Sent' : '' + icon('send') + 'Send'}</button>
                    </div>` : ''}
                    </td>
            </tr>`;

            // Form responses expandable row
            if (sub?.formResponses?.answers?.length > 0) {
                const fr = sub.formResponses;
                html += `<tr style="background: ${bgColor};">
                    <td colspan="3" style="padding: 0 var(--space-sm) var(--space-sm); border-bottom: 1px solid var(--color-border);">
                        <details>
                            <summary style="cursor: pointer; font-size: var(--font-size-body-small); font-weight: 600; color: var(--color-text-secondary); user-select: none;">
                                ${icon('clipboard')}Form Responses${fr.totalScore != null ? ` — Score: ${fr.totalScore}${fr.totalPossible ? '/' + fr.totalPossible : ''}` : ''}
                            </summary>
                            <div style="margin-top: var(--space-xs); font-size: var(--font-size-body-small);">
                                ${fr.answers.map((a, idx) => `
                                    <div style="padding: 6px 0; ${idx > 0 ? 'border-top: 1px solid var(--color-border);' : ''}">
                                        <div style="font-weight: 600; color: var(--color-text-secondary); margin-bottom: 2px;">${escapeHtml(a.question)}</div>
                                        <div style="color: var(--color-text-primary);">${escapeHtml(a.answer || '—')}</div>
                                        ${a.score != null ? `<div style="color: var(--color-info); margin-top: 2px;">Score: ${a.score}${a.maxPoints ? '/' + a.maxPoints : ''}</div>` : ''}
                                        ${a.autoFeedback ? `<div style="color: var(--color-text-tertiary); font-style: italic; margin-top: 2px;">${escapeHtml(a.autoFeedback)}</div>` : ''}
                                    </div>
                                `).join('')}
                                ${fr.autoFeedback ? `<div style="padding: 6px 0; border-top: 1px solid var(--color-border); color: var(--color-text-tertiary); font-style: italic;">Overall: ${escapeHtml(fr.autoFeedback)}</div>` : ''}
                            </div>
                        </details>
                    </td>
                </tr>`;
            }
        });

        html += '</tbody></table>';
        container.innerHTML = html;
        // Add form mapping config above student cards
        this.renderFormMappingConfig(container, activity, submissionMap);
    },

    renderFormMappingConfig: function(container, activity, submissionMap) {
        if (!activity.rubric || !activity.rubric.criteria || !activity.formSpreadsheetId) return;

        const criteria = activity.rubric.criteria;
        const sampleSub = [...submissionMap.values()].find(s => s?.formResponses?.answers?.length > 0);
        const formQuestionCount = sampleSub ? sampleSub.formResponses.answers.length : 0;

        const hasMappings = criteria.some(c => c.formQuestionFrom != null);
        const mappingStatus = hasMappings
            ? `<span style="color: var(--color-success);">${icon('check')}Configured</span>`
            : (formQuestionCount > 0 ? `<span style="color: var(--color-warning);">${icon('alert')}Not configured</span>` : `<span style="color: var(--color-text-tertiary);">No form data yet — check submissions first</span>`);

        let mappingHtml = `<div style="border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-base); margin-bottom: var(--space-lg); background: var(--color-background-secondary);">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-sm);">
                <strong style="font-size: var(--font-size-body-small);">${icon('chart')}Form → Rubric Mapping</strong>
                ${mappingStatus}
            </div>`;

        if (formQuestionCount > 0) {
            const questionNames = sampleSub.formResponses.answers.map((a, i) => `Q${i + 1}: ${a.question}`);
            mappingHtml += `<details style="margin-bottom: var(--space-sm);">
                <summary style="cursor: pointer; font-size: var(--font-size-body-small); color: var(--color-text-secondary);">View ${formQuestionCount} form questions</summary>
                <div style="font-size: var(--font-size-body-small); color: var(--color-text-tertiary); margin-top: var(--space-xs); padding: var(--space-xs);">
                    ${questionNames.map(q => `<div style="padding: 2px 0;">${escapeHtml(q)}</div>`).join('')}
                </div>
            </details>`;

            mappingHtml += `<div style="display: flex; flex-direction: column; gap: var(--space-xs);">`;
            criteria.forEach((criterion, idx) => {
                const fromVal = criterion.formQuestionFrom || '';
                const toVal = criterion.formQuestionTo || '';
                mappingHtml += `<div style="display: flex; align-items: center; gap: var(--space-sm); font-size: var(--font-size-body-small);">
                    <span style="font-weight: 500; min-width: 120px;">${escapeHtml(criterion.name)}</span>
                    <span>Q</span>
                    <input type="number" min="1" max="${formQuestionCount}" value="${fromVal}" 
                        class="form-input form-mapping-from" data-criterion-index="${idx}"
                        style="width: 60px; padding: 4px 8px; text-align: center;">
                    <span>to Q</span>
                    <input type="number" min="1" max="${formQuestionCount}" value="${toVal}"
                        class="form-input form-mapping-to" data-criterion-index="${idx}"
                        style="width: 60px; padding: 4px 8px; text-align: center;">
                </div>`;
            });
            mappingHtml += `</div>
                <button class="btn btn--primary" style="margin-top: var(--space-sm); font-size: var(--font-size-body-small);"
                    onclick="pages.activityDetail.saveFormMapping(${activity.id})">Save Mapping</button>`;
        }

        mappingHtml += `</div>`;

        // Prepend to container
        const mappingDiv = document.createElement('div');
        mappingDiv.innerHTML = mappingHtml;
        container.prepend(mappingDiv);
    },

    renderRubricGrading: async function(container, activity, students, submissionMap, showSendBtns, sentToday, isMasteryMode, allSkillObservations, skillLevelsMap, checkpoints, allCompletions) {
        const rubric = activity.rubric;
        const hasRubric = rubric && rubric.levels && rubric.criteria && rubric.criteria.length > 0;

        // Load linked skills for this assignment
        // Live links on visible skills only (P16 C3)
        const linkedSkillRecords = await getLiveSkillLinks(activity.id);
        const linkedSkillIds = linkedSkillRecords.map(l => l.skillId);
        const linkedSkills = linkedSkillIds.length > 0
            ? (await getVisibleSkills()).filter(s => linkedSkillIds.includes(s.id))
            : [];
        const skillLevels = ['Advanced', 'Proficient', 'Developing', 'Beginning'];

        if (!hasRubric && linkedSkills.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary);">No rubric or skills defined for this assignment. Edit the assignment to add rubric criteria or link skills.</p>';
            return;
        }

        const levels = hasRubric ? rubric.levels : [];
        const criteria = hasRubric ? rubric.criteria : [];
        // --- Form → Rubric Mapping Config ---
        // Show mapping UI if form is linked and we have rubric criteria
        if (hasRubric && activity.formSpreadsheetId) {
            // Find any submission with formResponses to get question count
            const sampleSub = [...submissionMap.values()].find(s => s?.formResponses?.answers?.length > 0);
            const formQuestionCount = sampleSub ? sampleSub.formResponses.answers.length : 0;

            const hasMappings = criteria.some(c => c.formQuestionFrom != null);
            const mappingStatus = hasMappings
                ? `<span style="color: var(--color-success);">${icon('check')}Configured</span>`
                : (formQuestionCount > 0 ? `<span style="color: var(--color-warning);">${icon('alert')}Not configured</span>` : `<span style="color: var(--color-text-tertiary);">No form data yet — check submissions first</span>`);

            let mappingHtml = `<div style="border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-base); margin-bottom: var(--space-lg); background: var(--color-background-secondary);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-sm);">
                    <strong style="font-size: var(--font-size-body-small);">Form → Rubric Mapping</strong>
                    ${mappingStatus}
                </div>`;

            if (formQuestionCount > 0) {
                // Show question names for reference
                const questionNames = sampleSub.formResponses.answers.map((a, i) => `Q${i + 1}: ${a.question}`);
                mappingHtml += `<details style="margin-bottom: var(--space-sm);">
                    <summary style="cursor: pointer; font-size: var(--font-size-body-small); color: var(--color-text-secondary);">View ${formQuestionCount} form questions</summary>
                    <div style="font-size: var(--font-size-body-small); color: var(--color-text-tertiary); margin-top: var(--space-xs); padding: var(--space-xs);">
                        ${questionNames.map(q => `<div style="padding: 2px 0;">${escapeHtml(q)}</div>`).join('')}
                    </div>
                </details>`;

                mappingHtml += `<div style="display: flex; flex-direction: column; gap: var(--space-xs);">`;
                criteria.forEach((criterion, idx) => {
                    const fromVal = criterion.formQuestionFrom || '';
                    const toVal = criterion.formQuestionTo || '';
                    mappingHtml += `<div style="display: flex; align-items: center; gap: var(--space-sm); font-size: var(--font-size-body-small);">
                        <span style="font-weight: 500; min-width: 120px;">${escapeHtml(criterion.name)}</span>
                        <span>Q</span>
                        <input type="number" min="1" max="${formQuestionCount}" value="${fromVal}" 
                            class="form-input form-mapping-from" data-criterion-index="${idx}"
                            style="width: 60px; padding: 4px 8px; text-align: center;">
                        <span>to Q</span>
                        <input type="number" min="1" max="${formQuestionCount}" value="${toVal}"
                            class="form-input form-mapping-to" data-criterion-index="${idx}"
                            style="width: 60px; padding: 4px 8px; text-align: center;">
                    </div>`;
                });
                mappingHtml += `</div>
                    <button class="btn btn--primary" style="margin-top: var(--space-sm); font-size: var(--font-size-body-small);"
                        onclick="pages.activityDetail.saveFormMapping(${activity.id})">Save Mapping</button>`;
            }

            mappingHtml += `</div>`;
            container.innerHTML = mappingHtml;
        } else {
            container.innerHTML = '';
        }
        let html = container.innerHTML;
        // 3-01: a class that isn't graded by skills shows one line saying where the switch is,
        // instead of the observation and Professional Practice panels
        if (linkedSkills.length > 0 && !isMasteryMode) {
            const cls = activity.classId ? await db.classes.get(activity.classId) : null;
            html += `<p class="skills-grading-off-note" style="font-size: var(--font-size-body-small); color: var(--color-text-secondary); margin-bottom: var(--space-sm);">
                Skill observations are hidden because ${escapeHtml(cls ? cls.name : 'this class')} isn't graded by skills. To show them, turn on <strong>Skills grading</strong> for the class in Settings → Classes.</p>`;
        }
        students.forEach(student => {
            const sub = submissionMap.get(student.id);
            const rubricScores = sub?.rubricScores || {};
            const studentSkillScores = sub?.skillScores || {};

            const statusColors = { 'not-started': 'var(--warn)', 'in-progress': 'var(--caution)', 'submitted': 'var(--ok)', 'graded': 'var(--accent)' };
            const statusBorders = { 'not-started': 'var(--warn)', 'in-progress': 'var(--caution)', 'submitted': 'var(--ok)', 'graded': 'var(--accent)' };
            const currentStatus = sub?.status || 'not-started';

            html += `<details data-student-id="${student.id}" style="border: 1px solid ${statusBorders[currentStatus] || 'var(--color-border)'}; border-left: 4px solid ${statusBorders[currentStatus] || 'var(--color-border)'}; border-radius: var(--radius-md); margin-bottom: var(--space-sm); background: ${statusColors[currentStatus] || ''};">
                <summary style="display: flex; justify-content: space-between; align-items: center; padding: var(--space-base); cursor: pointer; user-select: none;">
                    <strong>${escapeHtml(displayName(student))}</strong>
                    <span onclick="event.stopPropagation()">${this.excusedHtml(activity.id, student, sub)}</span>
                    <select onclick="event.stopPropagation()" onchange="pages.activityDetail.saveSubmission(${activity.id}, ${student.id}, this.value, null)" style="padding: 4px 8px; border-radius: var(--radius-sm); border: 1px solid var(--color-border);">
                        <option value="not-started" ${currentStatus === 'not-started' ? 'selected' : ''}>Not Started</option>
                        <option value="in-progress" ${currentStatus === 'in-progress' ? 'selected' : ''}>In Progress</option>
                        <option value="submitted" ${currentStatus === 'submitted' ? 'selected' : ''}>Submitted</option>
                        <option value="graded" ${currentStatus === 'graded' ? 'selected' : ''}>Graded</option>
                    </select>
                    <span onclick="event.stopPropagation()">${this.extensionHtml(activity, student, sub)}</span>
                </summary>
                <div style="padding: 0 var(--space-base) var(--space-base);">`;

            // --- Graded Rubric Criteria ---
            if (hasRubric && criteria.length > 0) {
                html += `<table style="width: 100%; border-collapse: collapse; font-size: var(--font-size-body-small);">
                    <thead><tr>
                        <th style="text-align: left; padding: 4px; border-bottom: 1px solid var(--color-border);">Graded Criteria</th>
                        ${levels.map(l => `<th style="text-align: center; padding: 4px; border-bottom: 1px solid var(--color-border);">${escapeHtml(l)}</th>`).join('')}
                    </tr></thead><tbody>`;

                criteria.forEach((criterion, ci) => {
                    const selected = rubricScores[criterion.name] || '';
                    html += `<tr><td style="padding: 4px; border-bottom: 1px solid var(--color-border); font-weight: 500;">${escapeHtml(criterion.name)}</td>`;
                    levels.forEach((level, li) => {
                        const isSelected = selected === level;
                        html += `<td style="text-align: center; padding: 4px; border-bottom: 1px solid var(--color-border);">
                            <button onclick="pages.activityDetail.saveRubricScoreAt(${activity.id}, ${student.id}, ${ci}, ${li})"
                                style="width: 32px; height: 32px; border-radius: var(--radius-circle); border: 2px solid ${isSelected ? 'var(--color-primary)' : 'var(--color-border)'}; background: ${isSelected ? 'var(--color-primary)' : 'var(--color-background)'}; color: ${isSelected ? 'var(--accent-ink)' : 'var(--color-text-tertiary)'}; cursor: pointer; font-size: var(--type-label-size); font-weight: 600;">
                                ${isSelected ? '✓' : ''}
                            </button>
                        </td>`;
                    });
                    html += '</tr>';
                });
                html += '</tbody></table>';
            }

            // --- Skill Assessment / Mastery Observations ---
            if (linkedSkills.length > 0 && isMasteryMode) {
                // ====== MASTERY MODE: Skill Observations ======
                const levelColors = LEVEL_FILL;
                const levelAbbrev = { 'Beginning': 'B', 'Developing': 'D', 'Proficient': 'P', 'Advanced': 'A' };
                const evidenceLabels = { 'checkpoint_conversation': 'Checkpoint', 'portfolio': 'Portfolio', 'video': 'Video', 'work_product': 'Work Product', 'migrated': 'Migrated', 'professional-practice': 'Professional Practice' };
                const skillsAssessed = activity.skillsAssessed || [];

                html += `<div class="mastery-obs-section" style="margin-top: var(--space-sm); padding-top: var(--space-sm); border-top: 2px dashed var(--color-border);">
                    <div style="font-weight: 600; font-size: var(--font-size-body-small); color: var(--color-info); margin-bottom: var(--space-sm);">Skill Observations</div>`;
                evidenceLabels['conclusion-questions'] = 'Form questions';   // s840

                linkedSkills.forEach(skill => {
                    const currentLevel = skillLevelsMap.get(student.id + '-' + skill.id);
                    const currentRating = currentLevel?.level || null;
                    const observations = allSkillObservations
                        .filter(o => o.studentId === student.id && o.skillId === skill.id)
                        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

                    // Find level descriptors from skillsAssessed by skill id (plan row 1-05, O16), so a renamed
                    // skill keeps its descriptors; older records without a skillId fall back to the name, ignoring case
                    const descriptorEntry = skillsAssessed.find(sa => sa.skillId != null && sa.skillId === skill.id)
                        || skillsAssessed.find(sa => (sa.skillId == null || identity.parseSentinel(sa.skillId)) && typeof sa.skillName === 'string' && typeof skill.name === 'string'
                            && sa.skillName.trim().toLowerCase() === skill.name.trim().toLowerCase());

                    // Category badge
                    const categoryBadge = skill.category
                        ? `<span style="font-size: var(--type-label-size); background: var(--color-background-secondary); color: var(--color-text-tertiary); padding: 1px 6px; border-radius: var(--radius-sm); margin-left: 6px;">${escapeHtml(skill.category)}</span>`
                        : '';

                    // Current rating badge
                    const ratingBadge = currentRating
                        ? `<span class="mastery-badge" style="background: ${levelColors[currentRating]}; color: ${LEVEL_TEXT[currentRating]}; padding: 2px 8px; border-radius: var(--radius-sm); font-size: var(--type-label-size); font-weight: 600;">${escapeHtml(currentRating)}</span>`
                        : `<span style="font-size: var(--type-label-size); color: var(--color-text-tertiary); font-style: italic;">Not yet rated</span>`;

                    html += `<div class="mastery-obs-skill" style="border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-sm); margin-bottom: var(--space-sm); background: var(--color-background);">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-xs);">
                            <div style="font-weight: 600; font-size: var(--font-size-body-small);">${escapeHtml(skill.name)}${categoryBadge}</div>
                            <div>${ratingBadge}</div>
                        </div>`;

                    // Level descriptors (collapsible). i422: the contract's general lines, as before; only when
                    // the skill has none, the checkpoints' own lines for it, grouped by checkpoint in order.
                    const cpLineGroups = (descriptorEntry && hasLevelLines(descriptorEntry.levels)) ? []
                        : (checkpoints || []).map(cp => ({ cp, levels: checkpointLevelLines(cp, skill.id) })).filter(g => g.levels);
                    if (cpLineGroups.length > 0) {
                        html += `<details class="mastery-obs-cp-lines" style="margin-bottom: var(--space-xs);">
                            <summary style="cursor: pointer; font-size: var(--type-label-size); color: var(--color-text-tertiary); user-select: none;">${icon('book')}Level Descriptors</summary>
                            <div style="font-size: var(--type-label-size); color: var(--color-text-secondary); padding: var(--space-xs); background: var(--color-background-secondary); border-radius: var(--radius-sm); margin-top: 4px;">
                                ${cpLineGroups.map(({ cp, levels }) => `<div class="mastery-obs-cp-group" style="margin-bottom: 6px;">
                                    <div style="font-weight: 600; margin-bottom: 2px;">Checkpoint ${escapeHtml(String(cp.number != null ? cp.number : ''))}: ${escapeHtml(cp.title || '')}</div>
                                    ${LEVEL_LINE_ORDER.filter(lvl => levels[lvl] != null && String(levels[lvl]).trim() !== '').map(lvl =>
                                        `<div style="margin-bottom: 4px;"><span style="font-weight: 600; color: var(--ink);">${escapeHtml(lvl)}:</span> ${escapeHtml(levels[lvl])}</div>`
                                    ).join('')}
                                </div>`).join('')}
                            </div>
                        </details>`;
                    } else if (descriptorEntry && descriptorEntry.levels) {
                        html += `<details style="margin-bottom: var(--space-xs);">
                            <summary style="cursor: pointer; font-size: var(--type-label-size); color: var(--color-text-tertiary); user-select: none;">${icon('book')}Level Descriptors</summary>
                            <div style="font-size: var(--type-label-size); color: var(--color-text-secondary); padding: var(--space-xs); background: var(--color-background-secondary); border-radius: var(--radius-sm); margin-top: 4px;">
                                ${Object.entries(descriptorEntry.levels).map(([lvl, desc]) =>
                                    `<div style="margin-bottom: 4px;"><span style="font-weight: 600; color: var(--ink);">${escapeHtml(lvl)}:</span> ${escapeHtml(desc)}</div>`
                                ).join('')}
                            </div>
                        </details>`;
                    }

                    // Record Observation row
                    html += `<div class="mastery-obs-record" style="display: flex; gap: var(--space-xs); align-items: center; flex-wrap: wrap; margin-bottom: var(--space-xs);">
                        <div style="display: flex; gap: 4px;">`;
                    ['Beginning', 'Developing', 'Proficient', 'Advanced'].forEach(level => {
                        html += `<button class="mastery-rating-btn" id="obs-btn-${student.id}-${skill.id}-${level}"
                            onclick="document.querySelectorAll('.mastery-rating-btn[data-obs-group=\\'${student.id}-${skill.id}\\']').forEach(b=>{b.classList.remove('selected');b.style.background='var(--color-background)';b.style.color='var(--color-text-tertiary)';b.style.borderColor='var(--color-border)';});this.classList.add('selected');this.style.background='${levelColors[level]}';this.style.color='${LEVEL_TEXT[level]}';this.style.borderColor='${levelColors[level]}';this.dataset.selectedLevel='${level}';"
                            data-obs-group="${student.id}-${skill.id}"
                            style="width: 36px; height: 32px; border-radius: var(--radius-sm); border: 2px solid var(--color-border); background: var(--color-background); color: var(--color-text-tertiary); cursor: pointer; font-size: var(--type-label-size); font-weight: 700;"
                            title="${level}">${levelAbbrev[level]}</button>`;
                    });
                    html += `</div>
                        <select id="obs-evidence-${student.id}-${skill.id}" style="padding: 4px 6px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); font-size: var(--type-label-size); flex-shrink: 0;">
                            <option value="">Evidence...</option>
                            <option value="checkpoint_conversation">Checkpoint</option>
                            <option value="portfolio">Portfolio</option>
                            <option value="video">Video</option>
                            <option value="work_product">Work Product</option>
                        </select>
                        <input type="text" id="obs-note-${student.id}-${skill.id}" placeholder="Note (optional)" style="flex: 1; min-width: 80px; padding: 4px 6px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); font-size: var(--type-label-size);">
                        <button class="btn btn--primary" style="font-size: var(--type-label-size); padding: 4px 10px; white-space: nowrap;"
                            onclick="pages.activityDetail.saveSkillObservation(${activity.id}, ${student.id}, ${skill.id})">Save</button>
                    </div>`;

                    // Observation history
                    if (observations.length > 0) {
                        html += `<details style="margin-top: 4px;">
                            <summary style="cursor: pointer; font-size: var(--type-label-size); color: var(--color-text-tertiary); user-select: none;">${icon('clipboard')}${observations.length} prior observation${observations.length !== 1 ? 's' : ''}</summary>
                            <div style="margin-top: 4px;">`;
                        observations.forEach(obs => {
                            const obsDate = obs.createdAt ? new Date(obs.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' }) : '—';
                            const obsColor = levelColors[obs.rating] || 'var(--color-text-tertiary)';
                            const evLabel = evidenceLabels[obs.evidenceType] || obs.evidenceType || '';
                            html += `<div class="mastery-obs-entry" style="display: flex; gap: var(--space-xs); align-items: center; padding: 3px 0; font-size: var(--type-label-size); border-bottom: 1px solid var(--color-border);">
                                <span style="color: var(--color-text-tertiary); min-width: 65px;">${obsDate}</span>
                                <span class="mastery-badge" style="background: ${obsColor}; color: ${LEVEL_TEXT[obs.rating] || 'var(--ink)'}; padding: 1px 6px; border-radius: var(--radius-sm); font-size: var(--type-label-size); font-weight: 600;">${escapeHtml(obs.rating)}</span>
                                <span style="color: var(--color-text-secondary);">${escapeHtml(evLabel)}</span>
                                ${obs.note ? `<span style="color: var(--color-text-tertiary); font-style: italic;">${escapeHtml(obs.note)}</span>` : ''}
                            </div>`;
                        });
                        html += `</div></details>`;
                    }

                    html += `</div>`; // close .mastery-obs-skill
                });

                html += `</div>`; // close .mastery-obs-section

            }

            // --- Professional Practice --- (s810: on every skills-graded activity, with or without skill links; i118 gap)
            if (isMasteryMode) {
                html += this.professionalPracticeHtml(activity, student, submissionMap.get(student.id), checkpoints, allCompletions);
            }

            // --- Form Responses (expandable) ---
            if (sub?.formResponses?.answers?.length > 0) {
                const fr = sub.formResponses;
                html += `<div style="margin-top: var(--space-sm); padding-top: var(--space-sm); border-top: 1px solid var(--color-border);">
                    <details>
                        <summary style="cursor: pointer; font-size: var(--font-size-body-small); font-weight: 600; color: var(--color-text-secondary); user-select: none;">
                            ${icon('clipboard')}Form Responses${fr.totalScore != null ? ` — Score: ${fr.totalScore}${fr.totalPossible ? '/' + fr.totalPossible : ''}` : ''}
                        </summary>
                        <div style="margin-top: var(--space-xs); font-size: var(--font-size-body-small);">
                            ${fr.answers.map((a, idx) => `
                                <div style="padding: 6px 0; ${idx > 0 ? 'border-top: 1px solid var(--color-border);' : ''}">
                                    <div style="font-weight: 600; color: var(--color-text-secondary); margin-bottom: 2px;">${escapeHtml(a.question)}</div>
                                    <div style="color: var(--color-text-primary);">${escapeHtml(a.answer || '—')}</div>
                                    ${a.score != null ? `<div style="color: var(--color-info); margin-top: 2px;">Score: ${a.score}${a.maxPoints ? '/' + a.maxPoints : ''}</div>` : ''}
                                    ${a.autoFeedback ? `<div style="color: var(--color-text-tertiary); font-style: italic; margin-top: 2px;">${escapeHtml(a.autoFeedback)}</div>` : ''}
                                </div>
                            `).join('')}
                            ${fr.autoFeedback ? `<div style="padding: 6px 0; border-top: 1px solid var(--color-border); color: var(--color-text-tertiary); font-style: italic;">Overall: ${escapeHtml(fr.autoFeedback)}</div>` : ''}
                        </div>
                    </details>
                </div>`;
            }

            // Teacher feedback textarea
            const hasFbRub = !!sub && formImport.emailFeedback(sub) !== '';
            const sentTodayRub = sentToday.has(student.id);
            html += `<div style="margin-top: var(--space-sm); padding-top: var(--space-sm); border-top: 1px solid var(--color-border);">
                ${formImport.formFeedbackHtml(sub)}<textarea id="fb-text-${student.id}" placeholder="Add feedback for ${escapeHtml(displayName(student))}..."
                    onblur="pages.activityDetail.saveFeedback(${activity.id}, ${student.id}, this.value)"
                    oninput="var b=document.getElementById('send-fb-${student.id}'); if(b && !b.textContent.startsWith('✓')) b.disabled=!this.value.trim();"
                    style="width: 100%; min-height: 50px; padding: var(--space-xs); border: 1px solid var(--color-border); border-radius: var(--radius-sm); font-size: var(--font-size-body-small); font-family: inherit; resize: vertical; box-sizing: border-box;"
                >${escapeHtml(sub?.feedback || '')}</textarea>
                ${showSendBtns ? `<div style="text-align: right; margin-top: 4px;">
                    <button id="send-fb-${student.id}" class="btn btn--secondary" style="font-size: var(--type-label-size); padding: 2px 10px;"
                        onclick="pages.activityDetail.sendStudentFeedback(${activity.id}, ${student.id})"
                        ${sentTodayRub ? 'disabled' : (!hasFbRub ? 'disabled' : '')}>${sentTodayRub ? '✓ Sent' : '' + icon('send') + 'Send'}</button>
                </div>` : ''}
                </div>`;

            html += '</div></details>';
        });

        container.innerHTML = html;
    },

    // i445 (q22): one student's own due date for this assignment (an extension). Teacher-only: stored on
    // the student's submission row (dueDate, extendedAt); never sent to Classroom, the Hub or the
    // Progressbook export. With no row yet, one is made that the Hub treats as no row (markOnly).
    extensionHtml: function(activity, student, sub) {
        const own = sub && sub.dueDate ? String(sub.dueDate).slice(0, 10) : '';
        const label = d => { const p = parseDateString(d); return p ? p.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : d; };
        if (own) {
            return `<div class="extension" id="extension-${student.id}"><span class="extension__due">Due ${escapeHtml(label(own))} (extended)</span>
                <button type="button" class="btn btn--ghost btn--sm extension__btn" onclick="pages.activityDetail.removeExtension(${activity.id}, ${student.id})">Remove extension</button></div>`;
        }
        return `<div class="extension" id="extension-${student.id}">
            <button type="button" class="btn btn--ghost btn--sm extension__btn" onclick="pages.activityDetail.showExtend(${activity.id}, ${student.id})">Extend…</button>
            <span class="extension__form" id="extend-form-${student.id}" hidden>
                <input type="date" class="extension__date" id="extend-date-${student.id}" aria-label="New due date">
                <button type="button" class="btn btn--secondary btn--sm extension__btn" onclick="pages.activityDetail.setExtension(${activity.id}, ${student.id}, document.getElementById('extend-date-${student.id}').value)">Save date</button>
            </span></div>`;
    },

    // Opens the date field at the assignment's due date + 1 school day (s730's calendar)
    showExtend: async function(activityId, studentId) {
        const activity = await db.activities.get(activityId);
        const form = document.getElementById(`extend-form-${studentId}`);
        const input = document.getElementById(`extend-date-${studentId}`);
        if (!activity || !form || !input) return;
        input.value = nextSchoolDateAfter(String(activity.endDate || getTodayString()).slice(0, 10), await getActiveNonInstructionalDays()) || '';
        form.hidden = false;
        input.focus();
    },

    // Saves the extension; a date that isn't a school day is refused with the reason. Returns true when saved.
    setExtension: async function(activityId, studentId, dateStr) {
        try {
            const day = String(dateStr || '').slice(0, 10);
            if (!parseDateString(day)) { ui.showToast('Pick a date for the extension.', 'warning'); return false; }
            const ni = await getActiveNonInstructionalDays();
            if (!isSchoolDate(day, ni)) {
                const row = nonInstructionalDayOn(day, ni);
                const why = row ? `it's a no-school day${row.name || row.label ? ` (${row.name || row.label})` : ''}` : "it's a weekend";
                ui.showToast(`Not saved: ${day} isn't a school day — ${why}. Pick another date.`, 'warning', 6000);
                return false;
            }
            const now = new Date().toISOString();
            const existing = await db.submissions.where('activityId').equals(activityId)
                .filter(s => s.studentId === studentId && !s.deletedAt).first();
            if (existing) {
                await db.submissions.update(existing.id, { dueDate: day, extendedAt: now, updatedAt: now });
            } else {
                await db.submissions.add({ activityId, studentId, status: 'not-started', dueDate: day, extendedAt: now,
                    markOnly: true, submittedAt: now, createdAt: now, updatedAt: now });
            }
            driveSync.markDirty();
            await logAction('update', 'submission', studentId, `Extension: student ${studentId} on assignment ${activityId} due ${day}`);
            await this._redrawGrading(activityId);
            return true;
        } catch (err) {
            console.error('Error saving the extension:', err);
            ui.showToast('Failed to save the extension', 'error');
            return false;
        }
    },

    removeExtension: async function(activityId, studentId) {
        try {
            const now = new Date().toISOString();
            const existing = await db.submissions.where('activityId').equals(activityId)
                .filter(s => s.studentId === studentId && !s.deletedAt).first();
            if (existing && existing.dueDate) await db.submissions.update(existing.id, { dueDate: null, extendedAt: null, updatedAt: now });
            driveSync.markDirty();
            await logAction('update', 'submission', studentId, `Extension removed: student ${studentId} on assignment ${activityId}`);
            await this._redrawGrading(activityId);
        } catch (err) {
            console.error('Error removing the extension:', err);
            ui.showToast('Failed to remove the extension', 'error');
        }
    },

    _redrawGrading: async function(activityId) {
        if (!this._data || !this._data.activity || this._data.activity.id !== activityId) return;
        const fresh = await db.activities.get(activityId);
        if (fresh) await this.renderSubmissions(fresh, this._data.allStudents);
    },

    // i435: the Excused mark for one student on one assignment (Grading tab). Teacher-only: a separate
    // field on the student's submission row, never a status. With no row yet, one is made that the Hub
    // treats as no row (markOnly), so nothing students see changes. Unticking keeps the row.
    excusedHtml: function(activityId, student, sub) {
        const on = !!(sub && sub.excused);
        return `<label class="excused-toggle" title="Excused from this assignment: left off the Behind card and the missing-work email">
            <input type="checkbox" id="excused-${student.id}" ${on ? 'checked' : ''} onchange="pages.activityDetail.setExcused(${activityId}, ${student.id}, this.checked)">
            <span>Excused</span></label>`;
    },

    setExcused: async function(activityId, studentId, on) {
        try {
            const now = new Date().toISOString();
            const existing = await db.submissions.where('activityId').equals(activityId)
                .filter(s => s.studentId === studentId && !s.deletedAt).first();
            if (existing) {
                await db.submissions.update(existing.id, { excused: !!on, excusedAt: on ? now : null, updatedAt: now });
            } else if (on) {
                await db.submissions.add({ activityId, studentId, status: 'not-started', excused: true, excusedAt: now,
                    markOnly: true, submittedAt: now, createdAt: now, updatedAt: now });
            }
            driveSync.markDirty();
            await logAction('update', 'submission', studentId, `${on ? 'Excused' : 'No longer excused'}: student ${studentId} on assignment ${activityId}`);
            behindList.pushMissingPlanSoon('excused');   // i435: the plan carries the excused emails; quiet; a run of ticks shares one push
        } catch (err) {
            console.error('Error saving Excused:', err);
            ui.showToast('Failed to save Excused', 'error');
        }
    },

    saveSubmission: async function(activityId, studentId, status, score) {
        try {
            const existing = await db.submissions
                .where('activityId').equals(activityId)
                .filter(s => s.studentId === studentId)
                .first();

            const data = {
                activityId: activityId,
                studentId: studentId,
                status: status || (existing?.status || 'not-started'),
                updatedAt: new Date().toISOString()
            };
            // A status she picks is hers: the grading tab won't change it back on its own (DL12)
            if (status && (score === null || score === undefined)) data.statusSetBy = 'teacher';

            // A cleared score box clears the score and the grade (DL12; it used to save NaN as graded)
            const cleared = score === '' || (typeof score === 'number' && isNaN(score));
            if (cleared) {
                data.score = null;
                data.status = existing?.formResponses ? 'submitted' : 'in-progress';
                data.statusSetBy = 'teacher';
            } else if (score !== null && score !== undefined) {
                data.score = score;
                data.status = 'graded';
                data.statusSetBy = 'teacher';
            } else if (existing) {
                data.score = existing.score;
                data.rubricScores = existing.rubricScores;
                data.feedback = existing.feedback;
            }

            // i435: a status she sets makes a placeholder row (markOnly: an Excused mark or an extension)
            // a real one, as a new row would be for a student with no mark
            if (existing && existing.markOnly) data.markOnly = false;

            // Sprint 13.5: Set/clear gradedAt
            const oldStatus = existing?.status || 'not-started';
            if (data.status === 'graded' && oldStatus !== 'graded') {
                data.gradedAt = new Date().toISOString();
            } else if (data.status !== 'graded' && oldStatus === 'graded') {
                data.gradedAt = null;
            } else if (existing?.gradedAt) {
                data.gradedAt = existing.gradedAt;
            }

            if (existing) {
                await db.submissions.update(existing.id, data);
            } else {
                data.submittedAt = new Date().toISOString();
                await db.submissions.add(data);
            }
            driveSync.markDirty();
        } catch (err) {
            console.error('Error saving submission:', err);
            ui.showToast('Failed to save', 'error');
        }
    },
    
    saveFeedback: async function(activityId, studentId, feedbackText) {
        try {
            const existing = await db.submissions
                .where('activityId').equals(activityId)
                .filter(s => s.studentId === studentId)
                .first();

            const updateData = {
                feedback: feedbackText,
                updatedAt: new Date().toISOString()
            };

            if (existing) {
                // i435: a student with no row gets a not-started row here, so a placeholder becomes real
                await db.submissions.update(existing.id, existing.markOnly ? { ...updateData, markOnly: false } : updateData);
            } else {
                await db.submissions.add({
                    activityId: activityId,
                    studentId: studentId,
                    status: 'not-started',
                    ...updateData,
                    submittedAt: new Date().toISOString()
                });
            }
            driveSync.markDirty();
        } catch (err) {
            console.error('Error saving feedback:', err);
            ui.showToast('Failed to save feedback', 'error');
        }
    },
    
    showAttemptHistory: async function(activityId, studentId, evt) {
        const containerId = `attempt-history-${studentId}`;
        const existing = document.getElementById(containerId);
        if (existing) {
            existing.remove();
            return;
        }

        const submission = await db.submissions
            .where('activityId').equals(activityId)
            .filter(s => s.studentId === studentId)
            .first();

        if (!submission || !submission.attempts || submission.attempts.length === 0) {
            ui.showToast('No prior attempts found', 'info');
            return;
        }

        const html = submission.attempts.map(attempt => {
            const submittedStr = attempt.submittedAt ? new Date(attempt.submittedAt).toLocaleDateString() : 'N/A';
            const gradedStr = attempt.gradedAt ? new Date(attempt.gradedAt).toLocaleDateString() : '';
            const scoreStr = attempt.score !== null && attempt.score !== undefined ? ` · Score: ${attempt.score}` : '';
            const feedbackStr = attempt.feedback ? `<div style="margin-top: 2px; color: var(--color-text-tertiary);">Feedback: ${escapeHtml(attempt.feedback.substring(0, 100))}${attempt.feedback.length > 100 ? '...' : ''}</div>` : '';
            return `<div style="padding: var(--space-xs) 0; border-bottom: 1px solid var(--color-border);">
                <strong>Attempt ${attempt.attemptNumber}</strong> — Submitted: ${submittedStr}${scoreStr}${gradedStr ? ` · Graded: ${gradedStr}` : ''}
                ${feedbackStr}
            </div>`;
        }).join('');

        const container = document.createElement('div');
        container.id = containerId;
        container.style.cssText = 'margin-top: var(--space-sm); padding: var(--space-sm); background: var(--color-background-tertiary); border-radius: var(--radius-md); font-size: var(--font-size-body-small);';
        container.innerHTML = html;

        // Insert after the button's parent
        if (evt && evt.target) {
            evt.target.closest('div').after(container);
        }
    },

    pushToClassroom: async function() {
        try {
            const activity = await db.activities.get(state.selectedActivity);
            if (!activity || !activity.classroomLinks || Object.keys(activity.classroomLinks).length === 0) {
                ui.showToast('No Classroom link configured for this assignment', 'error');
                return;
            }

            const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            if (!webhookUrl) {
                ui.showToast('No webhook URL configured', 'error');
                return;
            }

            // Get all submissions for this activity
            const submissions = await db.submissions
                .where('activityId').equals(activity.id)
                .toArray();

            // Build grades array: only include students who have a score and an email
            const allStudents = excludeDeleted(await db.students.toArray());
            const studentMap = {};
            allStudents.forEach(function(s) { studentMap[String(s.id)] = s; });

            // Load checkpoint data for blended grade calculation
            const checkpoints = await db.checkpoints.where('activityId').equals(activity.id).toArray();
            const allCompletions = await db.checkpointCompletions.toArray();

            const grades = [];
            let notGraded = 0;
            for (const sub of submissions) {
                const student = studentMap[String(sub.studentId)];
                if (!student || !student.email) continue;
                // Only graded work goes to Classroom; work still in progress is never pushed as 0
                if (sub.status !== 'graded') { notGraded++; continue; }

                let score = null;

                if ((activity.checkpointGradeWeight || 0) > 0 && checkpoints.length > 0) {
                    // Use blended grade calculation
                    const result = calculateFinalGrade(activity, sub.studentId, sub, checkpoints, allCompletions);
                    // Find the max points for the Classroom assignment
                    const classroomMaxPts = activity.defaultPoints || 100;
                    score = Math.round(result.finalScore * classroomMaxPts * 10) / 10;
                } else {
                    // Original scoring (no checkpoint weight)
                    const scoringType = activity.scoringType || 'complete-incomplete';

                    if (scoringType === 'points' && sub.score != null) {
                        score = sub.score;
                    } else if (scoringType === 'rubric' && sub.rubricScores && activity.rubric) {
                        const levels = activity.rubric.levels || [];
                        const criteria = activity.rubric.criteria || [];
                        let total = 0;
                        let count = 0;
                        criteria.forEach(function(c) {
                            const idx = levels.indexOf(sub.rubricScores[c.name]);
                            if (idx >= 0) {
                                total += levels.length > 1 ? (levels.length - 1 - idx) / (levels.length - 1) : 1;
                                count++;
                            }
                        });
                        // Only push when every criterion is scored (one of five scored used to push as 100%)
                        if (count > 0 && count === criteria.length) {
                            const pct = total / count;
                            const maxPts = activity.defaultPoints || 100;
                            score = Math.round(pct * maxPts * 10) / 10;
                        }
                    } else if (scoringType === 'complete-incomplete') {
                        const maxPts = activity.defaultPoints || 100;
                        if (sub.status === 'graded' || sub.status === 'submitted') {
                            score = maxPts;
                        } else {
                            score = 0;
                        }
                    }
                }

                if (score !== null) {
                    grades.push({
                        studentEmail: student.email,
                        studentName: displayName(student),
                        score: score
                    });
                }
            }

            if (grades.length === 0) {
                ui.showToast('No graded students with emails to push', 'info');
                return;
            }

            // Determine which course(s) to push to
            const links = activity.classroomLinks || {};
            const courseIds = Object.keys(links);

            if (courseIds.length === 0) {
                ui.showToast('No Classroom links configured', 'error');
                return;
            }

            let selectedCourseId;
            if (courseIds.length === 1) {
                selectedCourseId = courseIds[0];
            } else {
                // Multiple courses linked — ask which one
                const choices = courseIds.map(function(cId, i) { return (i + 1) + ': Course ' + cId; }).join('\n');
                const pick = prompt('Multiple Classroom courses linked. Enter the number to push to:\n\n' + choices);
                if (!pick) return;
                const idx = parseInt(pick) - 1;
                if (idx < 0 || idx >= courseIds.length) {
                    ui.showToast('Invalid selection', 'error');
                    return;
                }
                selectedCourseId = courseIds[idx];
            }

            const selectedCwId = links[selectedCourseId];

            const skippedNote = notGraded > 0 ? '\n\n' + notGraded + ' student(s) not graded yet will be skipped.' : '';
            if (!confirm('Push ' + grades.length + ' score(s) to Google Classroom as draft grades?' + skippedNote + '\n\nYou return grades to students in Classroom yourself.')) {
                return;
            }

            const btn = document.getElementById('push-classroom-btn');
            btn.disabled = true;
            btn.innerHTML = icon('cap') + 'Pushing...';

            const resp = await webhookFetch(webhookUrl, {
                method: 'POST',
                body: JSON.stringify({
                    token: token,
                    action: 'push_to_classroom',
                    courseId: selectedCourseId,
                    courseWorkId: selectedCwId,
                    grades: grades
                })
            });
            const result = await resp.json();

            btn.disabled = false;
            btn.innerHTML = icon('cap') + 'Push to Classroom';

            if (result.status === 'success') {
                let msg = '✓ Pushed ' + result.pushed + '/' + result.total + ' scores to Classroom';
                if (result.errors && result.errors.length > 0) {
                    msg += '\n\nIssues:\n• ' + result.errors.join('\n• ');
                }
                const notPushed = typeof result.total === 'number' ? result.total : grades.length;
                sendWords.toast(msg, result.errors && result.errors.length > 0 ? 'warning' : 'success', `Classroom not updated (${sendWords.count(notPushed, 'score', 'scores')} not pushed)`);

                if (!betaSend.stopped(result)) await db.notes.add({   // B2W (i615): no push record for a stopped send
                    entityType: 'classroom-push-log',
                    entityId: activity.id,
                    text: 'Pushed ' + result.pushed + '/' + result.total + ' scores. ' + (result.errors || []).join('; '),
                    createdAt: new Date().toISOString()
                });
            } else {
                ui.showToast('Push failed: ' + (result.message || 'Unknown error'), 'error');
            }
        } catch (err) {
            document.getElementById('push-classroom-btn').disabled = false;
            document.getElementById('push-classroom-btn').innerHTML = icon('cap') + 'Push to Classroom';
            ui.showToast('Error pushing to Classroom: ' + err.message, 'error');
        }
    },

    exportGradesCSV: async function(format, ferpa) {
        if (!this._data) {
            ui.showToast('No assignment loaded.', 'error');
            return;
        }

        const { activity } = this._data;

        try {
            // Gather the data we need
            const students = this._data.allStudents;
            const checkpoints = await db.checkpoints.where('activityId').equals(activity.id).toArray();
            const allCompletions = await db.checkpointCompletions.toArray();
            const submissions = await db.submissions.where('activityId').equals(activity.id).toArray();
            const submissionMap = new Map(submissions.map(s => [s.studentId, s]));

            const maxPoints = activity.defaultPoints || 100;
            let rows = [];

            students.forEach(student => {
                const sub = submissionMap.get(student.id);
                let score = '';

                if (sub) {
                    if ((activity.checkpointGradeWeight || 0) > 0 && checkpoints.length > 0) {
                        const result = calculateFinalGrade(activity, student.id, sub, checkpoints, allCompletions);
                        score = Math.round(result.finalScore * maxPoints * 10) / 10;
                    } else {
                        const scoringType = activity.scoringType || 'complete-incomplete';
                        if (scoringType === 'points' && sub.score != null) {
                            score = sub.score;
                        } else if (scoringType === 'rubric' && sub.rubricScores && activity.rubric) {
                            const levels = activity.rubric.levels || [];
                            const criteria = activity.rubric.criteria || [];
                            let total = 0, count = 0;
                            criteria.forEach(c => {
                                const idx = levels.indexOf(sub.rubricScores[c.name]);
                                if (idx >= 0) {
                                    total += (levels.length - 1 - idx) / (levels.length - 1);
                                    count++;
                                }
                            });
                            if (count > 0) score = Math.round((total / count) * maxPoints * 10) / 10;
                        } else if (scoringType === 'complete-incomplete') {
                            score = (sub.status === 'graded' || sub.status === 'submitted') ? maxPoints : 0;
                        }
                    }
                }

                rows.push({
                    firstName: student.firstName || '',
                    lastName: student.lastName || '',
                    email: student.email || '',
                    score: score,
                    status: sub ? sub.status : 'not-started',
                    anonId: student.anonId || ''
                });
            });

            // Sort by last name, first name
            rows.sort((a, b) => sortByStudentName(a, b));

            let csv = '';

            if (format === 'classroom') {
                if (ferpa) {
                    csv = 'Anonymous ID,Grade\n';
                    rows.forEach(r => {
                        csv += `${csvEscape(r.anonId)},${csvEscape(r.score)}\n`;
                    });
                } else {
                    csv = 'First Name,Last Name,Email Address,Grade\n';
                    rows.forEach(r => {
                        if (r.email) {
                            csv += `${csvEscape(r.firstName)},${csvEscape(r.lastName)},${csvEscape(r.email)},${csvEscape(r.score)}\n`;
                        }
                    });
                }
            } else if (format === 'progressbook') {
                if (ferpa) {
                    csv = 'Anonymous ID,Score,Max Points,Status\n';
                    rows.forEach(r => {
                        csv += `${csvEscape(r.anonId)},${csvEscape(r.score)},${csvEscape(maxPoints)},${csvEscape(r.status)}\n`;
                    });
                } else {
                    csv = 'Last Name,First Name,Score,Max Points,Status\n';
                    rows.forEach(r => {
                        csv += `${csvEscape(r.lastName)},${csvEscape(r.firstName)},${csvEscape(r.score)},${csvEscape(maxPoints)},${csvEscape(r.status)}\n`;
                    });
                }
            }

            const suffix = ferpa ? 'FERPA' : format;
            const safeName = (activity.name || 'Assignment').replace(/[^a-zA-Z0-9_-]/g, '_');
            downloadCSV(csv, `Grades_${suffix}_${safeName}`);
            ui.showToast(`Grades exported (${ferpa ? 'FERPA-safe' : format === 'classroom' ? 'Google Classroom' : 'Progressbook'} format).`, 'success');

        } catch (error) {
            console.error('Grade export error:', error);
            ui.showToast('Failed to export grades.', 'error');
        }
    },

    sendAllFeedback: async function() {
        try {
            const activity = await db.activities.get(state.selectedActivity);
            if (!activity) return;

            const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            if (!webhookUrl) {
                ui.showToast('No webhook URL configured', 'error');
                return;
            }

            // Get all submissions with feedback for this activity
            const submissions = await db.submissions
                .where('activityId').equals(activity.id)
                .toArray();

            const withFeedback = submissions.filter(s => formImport.emailFeedback(s) !== '');
            if (withFeedback.length === 0) {
                ui.showToast('No feedback to send', 'info');
                return;
            }

            // Load checkpoint data once — used for blended grade calc and completion counts
            const checkpoints = await db.checkpoints
                .where('activityId').equals(activity.id)
                .toArray();
            const allCompletions = await db.checkpointCompletions.toArray();
            const maxPoints = activity.defaultPoints || 100;
            const cpWeight = activity.checkpointGradeWeight || 0;

            // Which students already received this activity's feedback today (local date, BUG8)
            const todayStr = getTodayString();
            const sentToday = await formImport.feedbackSentToday(activity);

            // Load students for names and emails
            const students = excludeDeleted(await db.students.toArray());
            const studentMap = new Map(students.map(s => [s.id, s]));

            // Build the feedbacks array, skipping already-sent and no-email students
            const feedbacks = [];
            const skippedNoEmail = [];
            const skippedAlreadySent = [];

            for (const sub of withFeedback) {
                const student = studentMap.get(sub.studentId);
                if (!student) continue;

                if (sentToday.has(sub.studentId)) {
                    skippedAlreadySent.push(displayName(student));
                    continue;
                }

                if (!student.email || student.email.trim() === '') {
                    skippedNoEmail.push(displayName(student));
                    continue;
                }

                const entry = {
                    studentName: displayName(student),
                    studentEmail: student.email,
                    assignmentName: activity.name,
                    date: todayStr,
                    teacherFeedback: formImport.emailFeedback(sub)
                };

                // Compute the final grade using the same logic as pushToClassroom.
                // finalScore is a 0–1 fraction; gradePoints is the raw points out of maxPoints.
                const gradeResult = calculateFinalGrade(activity, sub.studentId, sub, checkpoints, allCompletions);
                const finalPct = gradeResult.finalScore;
                entry.gradePercent = Math.round(finalPct * 1000) / 10;  // e.g., 85.0
                entry.gradePoints = Math.round(finalPct * maxPoints * 10) / 10;  // e.g., 42.5
                entry.maxPoints = maxPoints;

                // Rubric breakdown — send criteria/levels/scores so Code.gs can render per-criterion rows
                if (activity.scoringType === 'rubric' && activity.rubric) {
                    entry.rubric = {
                        levels: activity.rubric.levels || [],
                        criteria: (activity.rubric.criteria || []).map(c => c.name),
                        scores: sub.rubricScores || {}
                    };
                }

                // Checkpoint completion count — only when checkpoints contribute to the grade
                if (cpWeight > 0 && checkpoints.length > 0) {
                    const completedCount = allCompletions.filter(c =>
                        String(c.studentId) === String(sub.studentId) &&
                        c.completed &&
                        checkpoints.some(cp => cp.id === c.checkpointId)
                    ).length;
                    entry.checkpointsCompleted = completedCount;
                    entry.checkpointsTotal = checkpoints.length;
                }

                // Include form responses if available (rendered AFTER rubric breakdown in email)
                if (sub.formResponses?.answers?.length > 0) {
                    entry.answers = sub.formResponses.answers;
                    entry.formTotalScore = sub.formResponses.totalScore;
                    entry.formTotalPossible = sub.formResponses.totalPossible;
                }

                feedbacks.push({ ...entry, studentId: sub.studentId });
            }

            if (feedbacks.length === 0) {
                let msg = 'No feedback emails to send.';
                if (skippedAlreadySent.length > 0) msg += ` ${skippedAlreadySent.length} already sent today.`;
                if (skippedNoEmail.length > 0) msg += ` ${skippedNoEmail.length} missing email.`;
                ui.showToast(msg, 'info');
                return;
            }

            // Confirm before sending
            if (!confirm(`Send feedback emails to ${feedbacks.length} student(s)?`)) return;

            // Send to webhook
            const response = await webhookFetch(webhookUrl, {
                method: 'POST',
                body: JSON.stringify({
                    action: 'send_feedback',
                    feedbacks: feedbacks,
                    token: token
                })
            });
            const result = await response.json();

            if (result.status === 'success') {
                // Log each sent email (B2W, i615: not for a stopped send)
                if (!betaSend.stopped(result)) for (const fb of feedbacks) {
                    await db.notes.add(formImport.feedbackLog(activity, fb.studentId));
                }

                let msg = `Sent feedback to ${result.sent} student(s)`;
                let offMsg = `feedback to ${typeof result.sent === 'number' ? result.sent : feedbacks.length} student(s) not sent`;
                if (skippedAlreadySent.length > 0) { msg += ` (${skippedAlreadySent.length} already sent)`; offMsg += ` (${skippedAlreadySent.length} already sent before)`; }
                if (skippedNoEmail.length > 0) { msg += ` (${skippedNoEmail.length} no email)`; offMsg += ` (${skippedNoEmail.length} no email)`; }
                sendWords.toast(msg, 'success', offMsg);

                // Re-render using cached student list
                const reloadActivity = await db.activities.get(activity.id);
                this.renderSubmissions(reloadActivity, this._data.allStudents);
            } else {
                console.error('Feedback email error:', result);
                ui.showToast('Failed to send feedback emails — check console', 'error');
            }
        } catch (err) {
            console.error('Send feedback failed:', err);
            ui.showToast('Failed to send feedback — check console', 'error');
        }
    },

    sendStudentFeedback: async function(activityId, studentId) {
        const btn = document.getElementById('send-fb-' + studentId);
        try {
            const activity = await db.activities.get(activityId);
            if (!activity) return;

            const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            if (!webhookUrl) {
                ui.showToast('No webhook URL configured', 'error');
                return;
            }

            // Load the student's submission
            const sub = await db.submissions
                .where('activityId').equals(activityId)
                .filter(s => s.studentId === studentId)
                .first();

            if (!sub || formImport.emailFeedback(sub) === '') {
                ui.showToast('No feedback written for this student', 'info');
                return;
            }

            // Check if this activity's feedback already went to them today (local date, BUG8)
            const todayStr = getTodayString();
            if ((await formImport.feedbackSentToday(activity)).has(studentId)) {
                const student = await db.students.get(studentId);
                ui.showToast('Feedback already sent to ' + displayName(student) + ' today', 'info');
                return;
            }

            // Load student record
            const student = await db.students.get(studentId);
            if (!student) return;
            if (!student.email || student.email.trim() === '') {
                ui.showToast(displayName(student) + ' has no email address', 'error');
                return;
            }

            // Build feedback entry — identical structure to sendAllFeedback
            const maxPoints = activity.defaultPoints || 100;
            const cpWeight = activity.checkpointGradeWeight || 0;
            const checkpoints = await db.checkpoints.where('activityId').equals(activityId).toArray();
            const allCompletions = await db.checkpointCompletions.toArray();

            const entry = {
                studentName: displayName(student),
                studentEmail: student.email,
                assignmentName: activity.name,
                date: todayStr,
                teacherFeedback: formImport.emailFeedback(sub)
            };

            const gradeResult = calculateFinalGrade(activity, studentId, sub, checkpoints, allCompletions);
            const finalPct = gradeResult.finalScore;
            entry.gradePercent = Math.round(finalPct * 1000) / 10;
            entry.gradePoints = Math.round(finalPct * maxPoints * 10) / 10;
            entry.maxPoints = maxPoints;

            if (activity.scoringType === 'rubric' && activity.rubric) {
                entry.rubric = {
                    levels: activity.rubric.levels || [],
                    criteria: (activity.rubric.criteria || []).map(c => c.name),
                    scores: sub.rubricScores || {}
                };
            }

            if (cpWeight > 0 && checkpoints.length > 0) {
                const completedCount = allCompletions.filter(c =>
                    String(c.studentId) === String(studentId) &&
                    c.completed &&
                    checkpoints.some(cp => cp.id === c.checkpointId)
                ).length;
                entry.checkpointsCompleted = completedCount;
                entry.checkpointsTotal = checkpoints.length;
            }

            if (sub.formResponses?.answers?.length > 0) {
                entry.answers = sub.formResponses.answers;
                entry.formTotalScore = sub.formResponses.totalScore;
                entry.formTotalPossible = sub.formResponses.totalPossible;
            }

            // Disable button while sending
            if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }

            const response = await webhookFetch(webhookUrl, {
                method: 'POST',
                body: JSON.stringify({
                    action: 'send_feedback',
                    feedbacks: [entry],
                    token: token
                })
            });
            const result = await response.json();

            if (result.status === 'success') {
                if (!betaSend.stopped(result)) await db.notes.add(formImport.feedbackLog(activity, studentId));   // B2W (i615)

                sendWords.toast('Feedback sent to ' + displayName(student), 'success', 'feedback to ' + displayName(student) + ' not sent');
                if (btn) { btn.textContent = sendWords.text('✓ Sent', 'Not sent'); btn.disabled = true; }
            } else {
                console.error('Feedback email error:', result);
                ui.showToast('Failed to send feedback — check console', 'error');
                if (btn) { btn.innerHTML = icon('send') + 'Send'; btn.disabled = false; }
            }
        } catch (err) {
            console.error('Send student feedback failed:', err);
            ui.showToast('Failed to send feedback — check console', 'error');
            if (btn) { btn.innerHTML = icon('send') + 'Send'; btn.disabled = false; }
        }
    },

    // Rubric buttons pass the criterion and level positions; names can contain quotes.
    saveRubricScoreAt: async function(activityId, studentId, criterionIndex, levelIndex) {
        const activity = await db.activities.get(activityId);
        const rubric = activity && activity.rubric;
        const criterion = rubric && rubric.criteria && rubric.criteria[criterionIndex];
        const level = rubric && rubric.levels && rubric.levels[levelIndex];
        if (!criterion || level === undefined) { ui.showToast('Rubric changed — reopen the assignment and try again.', 'error'); return; }
        return this.saveRubricScore(activityId, studentId, criterion.name, level);
    },

    saveRubricScore: async function(activityId, studentId, criterionName, level) {
        try {
            const existing = await db.submissions
                .where('activityId').equals(activityId)
                .filter(s => s.studentId === studentId)
                .first();

            let rubricScores = existing?.rubricScores || {};
            // Toggle: if already selected, deselect
            if (rubricScores[criterionName] === level) {
                delete rubricScores[criterionName];
            } else {
                rubricScores[criterionName] = level;
            }

            // Auto-set to graded if all criteria have been scored
            const activityForRubric = await db.activities.get(activityId);
            const allCriteria = activityForRubric?.rubric?.criteria || [];
            const allScored = allCriteria.length > 0 && allCriteria.every(c => rubricScores[c.name]);
            
            // i435: a placeholder row (markOnly) still not started counts as no row, as for an unmarked student
            const placeholder = !!(existing && existing.markOnly && (existing.status || 'not-started') === 'not-started');
            const newStatus = allScored ? 'graded' : ((!placeholder && existing?.status) || 'in-progress');
            const oldStatus = existing?.status || 'not-started';
            const data = {
                activityId: activityId,
                studentId: studentId,
                rubricScores: rubricScores,
                status: newStatus,
                score: existing?.score || null,
                feedback: existing?.feedback || '',
                updatedAt: new Date().toISOString()
            };
            if (existing && existing.markOnly) data.markOnly = false;   // i435
            // Sprint 13.5: Set/clear gradedAt on status transition
            if (newStatus === 'graded' && oldStatus !== 'graded') {
                data.gradedAt = new Date().toISOString();
            } else if (newStatus !== 'graded' && oldStatus === 'graded') {
                data.gradedAt = null;
            } else if (existing?.gradedAt) {
                data.gradedAt = existing.gradedAt;
            }

            if (existing) {
                await db.submissions.update(existing.id, data);
            } else {
                data.submittedAt = new Date().toISOString();
                await db.submissions.add(data);
            }
            driveSync.markDirty();
            // Re-render using cached student list (sort is applied inside renderSubmissions)
            const activityReload = await db.activities.get(activityId);
            this.renderSubmissions(activityReload, this._data.allStudents);

        } catch (err) {
            console.error('Error saving rubric score:', err);
            ui.showToast('Failed to save', 'error');
        }
    },

    saveFormMapping: async function(activityId) {
        try {
            const activity = await db.activities.get(activityId);
            if (!activity || !activity.rubric || !activity.rubric.criteria) return;

            const criteria = activity.rubric.criteria;
            const fromInputs = document.querySelectorAll('.form-mapping-from');
            const toInputs = document.querySelectorAll('.form-mapping-to');

            fromInputs.forEach(input => {
                const idx = parseInt(input.dataset.criterionIndex);
                if (idx >= 0 && idx < criteria.length) {
                    criteria[idx].formQuestionFrom = parseInt(input.value) || null;
                }
            });
            toInputs.forEach(input => {
                const idx = parseInt(input.dataset.criterionIndex);
                if (idx >= 0 && idx < criteria.length) {
                    criteria[idx].formQuestionTo = parseInt(input.value) || null;
                }
            });

            await db.activities.update(activityId, {
                rubric: activity.rubric,
                updatedAt: new Date().toISOString()
            });
            driveSync.markDirty();
            ui.showToast('Form → Rubric mapping saved!', 'success');
        } catch (err) {
            console.error('Failed to save form mapping:', err);
            ui.showToast('Failed to save mapping', 'error');
        }
    },
    
    // ── s840 (spec §7): conclusion questions → skill ratings ──
    // A panel on the grading tab of a skills-graded activity whose assessment questions carry skill tags:
    // per student with a Form response, each tagged skill's score and the suggested level, which she can
    // change (never above the cap) or drop before saving. Nothing counts until she saves (§7, teacher
    // override). Skills with too few questions are shown, not rated. Teacher-only.
    // B27 (i589): each saved rating belongs to one Form submission (formSubmittedAt = the submission's
    // submittedAt; observedAt the same, so the engine places it at the submission time). Checking the Form
    // again, by hand or on the schedule, never proposes or saves it twice; a later submission is proposed
    // again. "Don't count" is remembered for that submission (a removed record marked notCounted). The panel
    // has no inline handlers: its Save buttons are wired by one listener.
    conclusionProposalsFor: async function(activity, sub) {
        const config = await masteryEngine.configFor(activity.classId);
        const skills = await db.skills.toArray();
        return { config, result: masteryEngine.conclusionProposals(activity, sub && sub.formResponses, skills, config) };
    },

    // B27: the Form submission a saved rating belongs to: its submittedAt ('' when it has none)
    conclusionSubmissionKey: function(sub) {
        return String((sub && sub.submittedAt) || '');
    },

    // B27: true when a saved record belongs to this submission. A record with no key (saved before B27) counts for the current one.
    conclusionForSubmission: function(o, key) {
        return o.formSubmittedAt == null || String(o.formSubmittedAt) === key;
    },

    renderConclusionProposals: async function(container, activity, students, submissionMap) {
        const tagged = (Array.isArray(activity.assessmentQuestions) ? activity.assessmentQuestions : [])
            .filter(q => q && typeof q === 'object' && typeof q.skill === 'string' && q.skill.trim());
        if (!tagged.length) return;
        const config = await masteryEngine.configFor(activity.classId);
        const skills = await db.skills.toArray();
        const allowed = masteryEngine.mcqLevels(config);
        const S = x => String(x);
        const records = (await db.skillObservations.where('activityId').equals(activity.id).toArray())
            .filter(o => o.evidenceType === 'conclusion-questions');
        const saved = excludeDeleted(records);
        let rows = '', waiting = 0, pending = 0;
        // R6: why questions didn't count, for the whole class. Unknown skill tags come from the questions (the same
        // for everyone); the rest are the most found for any one student.
        const notes = { unknownSkills: masteryEngine.conclusionProposals(activity, null, skills, config).unknownSkills, notInForm: 0, unscorable: 0, ambiguous: 0 };
        for (const student of students) {
            const sub = submissionMap.get(student.id);
            if (!sub || !sub.formResponses || !Array.isArray(sub.formResponses.answers) || !sub.formResponses.answers.length) { waiting++; continue; }
            const res = masteryEngine.conclusionProposals(activity, sub.formResponses, skills, config);
            for (const k of ['notInForm', 'unscorable', 'ambiguous']) notes[k] = Math.max(notes[k], res[k] || 0);
            if (!res.skills.length) continue;
            const key = this.conclusionSubmissionKey(sub);
            const same = (o, g) => S(o.studentId) === S(student.id) && S(o.skillId) === S(g.skillId);
            rows += `<div class="cq-student" data-student-id="${escapeHtml(S(student.id))}" style="border-top: 1px solid var(--color-border); padding: var(--space-sm) 0;">
                <div style="font-weight: 600; margin-bottom: var(--space-xs);">${escapeHtml(displayName(student))}</div>`;
            for (const g of res.skills) {
                const score = `${g.correct} of ${g.asked} right (${g.pct}%)`;
                if (!g.level) {
                    rows += `<div class="cq-row cq-too-few" data-skill-id="${g.skillId}" style="display: flex; gap: var(--space-sm); align-items: center; flex-wrap: wrap; min-height: 44px; font-size: var(--font-size-body-small);">
                        <span style="min-width: 160px;">${escapeHtml(g.skillName)}</span><span>${score}</span>
                        <span style="color: var(--color-text-tertiary); font-style: italic;">Not enough questions to rate</span></div>`;
                    continue;
                }
                const mine = saved.find(o => same(o, g) && this.conclusionForSubmission(o, key));
                const dropped = !mine && records.some(o => o.deletedAt && o.notCounted && same(o, g) && this.conclusionForSubmission(o, key));
                const earlier = !mine && !dropped && saved.find(o => same(o, g) && !this.conclusionForSubmission(o, key));
                const rowState = mine ? 'saved' : (dropped ? 'not-counted' : 'pending');
                if (rowState === 'pending') pending++;
                const current = mine ? (allowed.includes(mine.rating) ? mine.rating : g.level) : (dropped ? '' : g.level);
                const status = mine ? 'Saved: ' + escapeHtml(mine.rating)
                    : dropped ? 'Not counted'
                    : earlier ? 'New Form answers. Not saved yet (the earlier ones: ' + escapeHtml(earlier.rating) + ')'
                    : 'Not saved yet';
                rows += `<div class="cq-row" data-skill-id="${g.skillId}" data-state="${rowState}" style="display: flex; gap: var(--space-sm); align-items: center; flex-wrap: wrap; min-height: 44px; font-size: var(--font-size-body-small);">
                    <span style="min-width: 160px;">${escapeHtml(g.skillName)}</span><span>${score}</span>
                    <select class="cq-level" data-suggested="${g.level}" aria-label="Rating for ${escapeHtml(g.skillName)}" style="min-height: 44px; padding: 4px 8px; border: 1px solid var(--color-border); border-radius: var(--radius-sm);">
                        ${allowed.slice().reverse().map(l => `<option value="${l}" ${current === l ? 'selected' : ''}>${l}${l === g.level ? ' (suggested)' : ''}</option>`).join('')}
                        <option value="" ${current === '' ? 'selected' : ''}>Don't count</option>
                    </select>
                    <span class="cq-status" style="color: var(--color-text-secondary);">${status}</span>
                </div>`;
            }
            rows += `<button type="button" class="btn btn--primary cq-save" data-student-id="${escapeHtml(S(student.id))}" style="min-height: 44px; margin-top: var(--space-xs);">Save Form ratings</button></div>`;
        }
        const warn = [];
        if (notes.unknownSkills.length) warn.push(`Skill not found (not rated): ${notes.unknownSkills.map(escapeHtml).join(', ')}. Fix the guide's "skill" names.`);
        if (notes.notInForm) warn.push(`${notes.notInForm} tagged question(s) aren't in the Form's responses with the same wording, so they aren't counted.`);
        if (notes.unscorable) warn.push(`${notes.unscorable} answer(s) match none of the guide's options, so they weren't marked.`);
        if (notes.ambiguous) warn.push(`${notes.ambiguous} question(s) share their wording with another, so they weren't counted.`);
        const html = `<details id="cq-proposals" class="cq-proposals" data-pending="${pending}" open style="border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-base); margin-top: var(--space-lg); background: var(--color-background-secondary);">
            <summary style="cursor: pointer; font-weight: 600; min-height: 44px; display: flex; align-items: center;">Form questions: suggested skill ratings${pending ? ` (${pending} to review)` : ''}</summary>
            <p style="font-size: var(--font-size-body-small); color: var(--color-text-secondary); margin: var(--space-xs) 0;">From each student's Form answers, for skills with at least ${escapeHtml(String(config.mcq.minQuestions))} tagged questions: 80% or more suggests Proficient, 40–79% Developing, under 40% Beginning. Multiple choice never suggests Advanced. Nothing counts until you save it.</p>
            ${warn.map(w => `<p class="cq-warning" style="font-size: var(--font-size-body-small); color: var(--color-warning); margin: var(--space-xs) 0;">${w}</p>`).join('')}
            ${rows || '<p style="font-size: var(--font-size-body-small); color: var(--color-text-tertiary);">No Form answers on tagged questions yet.</p>'}
            ${waiting ? `<p style="font-size: var(--font-size-body-small); color: var(--color-text-tertiary); margin-top: var(--space-xs);">${waiting} student(s) have no Form response yet.</p>` : ''}
        </details>`;
        container.insertAdjacentHTML('beforeend', html);
        const panel = container.lastElementChild;
        if (panel && panel.id === 'cq-proposals') {
            panel.addEventListener('click', e => {
                const btn = e.target.closest('button.cq-save');
                if (!btn || !panel.contains(btn)) return;
                const student = students.find(s => S(s.id) === btn.dataset.studentId);
                if (student) this.saveConclusionRatings(activity.id, student.id);
            });
        }
    },

    // Saves one student's Form ratings for this activity and their current Form submission: one observation per
    // rated skill, evidence 'conclusion-questions', originalRating = the suggestion, observedAt and formSubmittedAt
    // = the submission time (B27). Saving again updates them in place (createdAt and uid stay); "Don't count", or a
    // skill no longer rated, removes it (deletedAt), and "Don't count" is remembered for the submission (notCounted).
    // Ratings saved from an earlier submission are left as they are. The level is what she chose on the tab, else the
    // suggestion; never above the cap.
    saveConclusionRatings: async function(activityId, studentId) {
        try {
            const S = x => String(x);
            const activity = await db.activities.get(activityId);
            const sub = activity && await db.submissions.where('activityId').equals(activityId).filter(s => S(s.studentId) === S(studentId)).first();
            if (!activity || !sub || !sub.formResponses) { ui.showToast('No Form response to rate', 'warning'); return; }
            const { config, result } = await this.conclusionProposalsFor(activity, sub);
            const allowed = masteryEngine.mcqLevels(config);
            const key = this.conclusionSubmissionKey(sub);
            const box = [...document.querySelectorAll('#cq-proposals .cq-student')].find(el => el.dataset.studentId === S(studentId));
            const chosen = new Map();
            for (const g of result.skills) {
                if (!g.level) continue;
                const sel = box && box.querySelector(`.cq-row[data-skill-id="${g.skillId}"] select.cq-level`);
                const v = sel ? sel.value : g.level;
                chosen.set(S(g.skillId), { g, level: v === '' ? null : (allowed.includes(v) ? v : g.level) });
            }
            const now = new Date().toISOString();
            const at = key || now;
            let written = 0;
            await saveTogether(['skillObservations'], async () => {
                const all = (await db.skillObservations.where('activityId').equals(activityId).toArray())
                    .filter(o => o.evidenceType === 'conclusion-questions' && S(o.studentId) === S(studentId) && this.conclusionForSubmission(o, key));
                const mine = all.filter(o => !o.deletedAt)
                    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || S(a.id).localeCompare(S(b.id), undefined, { numeric: true }));
                const kept = new Set();
                for (const o of mine) {
                    const c = chosen.get(S(o.skillId));
                    // Not counted any more, or a second live one on the skill (two devices saved before syncing; R6): removed. The oldest is kept.
                    if (!c || !c.level || kept.has(S(o.skillId))) {
                        const dropped = !!c && !c.level && !kept.has(S(o.skillId));
                        await db.skillObservations.update(o.id, { deletedAt: now, updatedAt: now, ...(dropped ? { notCounted: true } : {}) });
                        if (dropped) kept.add(S(o.skillId));
                        written++;
                        continue;
                    }
                    kept.add(S(o.skillId));
                }
                for (const [skillKey, c] of chosen) {
                    const note = `From the Form: ${c.g.correct} of ${c.g.asked} right (${c.g.pct}%)`;
                    if (!c.level) {
                        // "Don't count", remembered for this submission so checking the Form again doesn't propose it again
                        if (!kept.has(skillKey) && !all.some(x => S(x.skillId) === skillKey && x.deletedAt && x.notCounted)) {
                            await db.skillObservations.add({
                                studentId, skillId: c.g.skillId, activityId, checkpointId: null, rating: c.g.level, originalRating: c.g.level,
                                evidenceType: 'conclusion-questions', note, observedAt: at, formSubmittedAt: key || null,
                                notCounted: true, deletedAt: now, createdAt: now, updatedAt: now
                            });
                            written++;
                        }
                        continue;
                    }
                    const o = mine.find(x => S(x.skillId) === skillKey);
                    if (o) {
                        if (o.rating !== c.level || o.originalRating !== c.g.level || o.note !== note || (o.formSubmittedAt || null) !== (key || null)) {
                            await db.skillObservations.update(o.id, { rating: c.level, originalRating: c.g.level, note, observedAt: o.observedAt || at, formSubmittedAt: key || null, updatedAt: now });
                            written++;
                        }
                    } else {
                        await db.skillObservations.add({
                            studentId, skillId: c.g.skillId, activityId, checkpointId: null, rating: c.level, originalRating: c.g.level,
                            evidenceType: 'conclusion-questions', note, observedAt: at, formSubmittedAt: key || null, createdAt: now, updatedAt: now
                        });
                        written++;
                    }
                }
            });
            driveSync.markDirty();
            logAction('conclusion-questions', 'submission', activityId, `Form ratings for student ${studentId}: ${written} change(s)`);
            ui.showToast(`Form ratings saved (${[...chosen.values()].filter(c => c.level).length} skill(s))`, 'success');
            const allStudents = this._data?.allStudents;
            if (allStudents && state.selectedActivity === activityId) this.renderSubmissions(activity, allStudents);
        } catch (err) {
            console.error('Error saving Form ratings:', err);
            ui.showToast('Failed to save Form ratings', 'error');
        }
    },

    saveSkillObservation: async function(activityId, studentId, skillId) {
        try {
            // Read selected rating from the button group
            const selectedBtn = document.querySelector(`.mastery-rating-btn.selected[data-obs-group="${studentId}-${skillId}"]`);
            if (!selectedBtn) {
                ui.showToast('Select a rating level first', 'warning');
                return;
            }
            const rating = selectedBtn.dataset.selectedLevel;

            const evidenceEl = document.getElementById('obs-evidence-' + studentId + '-' + skillId);
            const noteEl = document.getElementById('obs-note-' + studentId + '-' + skillId);
            const evidenceType = evidenceEl?.value || '';
            const note = noteEl?.value?.trim() || '';

            if (!evidenceType) {
                ui.showToast('Select an evidence type', 'warning');
                return;
            }

            const now = new Date().toISOString();

            // 3-16 with i202 option 3 (i296): the observation and the level are saved together. The
            // observation is written first and the level is read inside the transaction, so the engine's
            // level counts this rating too (as in Release 8) and a sync can't change the level in between.
            // The engine reads only settings and skillObservations (Dexie only, nothing on the network).
            const classId = (await db.activities.get(activityId) || {}).classId;

            await saveTogether(['skillObservations', 'skillLevels', 'settings'], async () => {
            // Save the observation record
            await db.skillObservations.add({
                studentId: studentId,
                skillId: skillId,
                activityId: activityId,
                checkpointId: null,
                rating: rating,
                evidenceType: evidenceType,
                note: note,
                originalRating: rating,
                createdAt: now,
                updatedAt: now
            });

            // Check current skill level
            const currentLevel = await db.skillLevels
                .where('studentId').equals(studentId)
                .filter(sl => sl.skillId === skillId && isLevelLive(sl))
                .first();

            const levelRank = { 'Beginning': 1, 'Developing': 2, 'Proficient': 3, 'Advanced': 4 };
            const newRank = levelRank[rating] || 0;
            const currentRank = currentLevel ? (levelRank[currentLevel.level] || 0) : 0;

            // Same or higher (or no level yet): the level becomes the rating, as before.
            // Lower (i202 option 3, i296): no question; the level becomes the engine's level for this
            // student's replayed ratings on this skill, this one included, as the Progressbook preview shows it.
            let level = rating;
            let updateLevel = true;
            if (currentLevel && newRank < currentRank) {
                level = (await masteryEngine.recomputeSkillScore(studentId, skillId, classId)).level;
                updateLevel = !!level && level !== currentLevel.level;
            }

            if (updateLevel) {
                const levelData = {
                    studentId: studentId,
                    skillId: skillId,
                    level: level,
                    demonstratedIn: activityId,
                    demonstratedAt: now,
                    updatedAt: now
                };
                if (currentLevel) {
                    await db.skillLevels.update(currentLevel.id, levelData);
                } else {
                    levelData.createdAt = now;
                    await db.skillLevels.add(levelData);
                }
            }
            });

            driveSync.markDirty();
            logAction('skill-observation', 'skill', skillId, rating + ' observation for student ' + studentId);

            ui.showToast('Observation saved', 'success');

            // Re-render
            const activity = await db.activities.get(activityId);
            const allStudents = this._data?.allStudents || [];
            this.renderSubmissions(activity, allStudents);

        } catch (err) {
            console.error('Error saving skill observation:', err);
            ui.showToast('Failed to save observation', 'error');
        }
    },

    // The Professional Practice panel for one student: the level dropdown and the pacing line. Shown on
    // every skills-graded activity (s810; before, only on one with skill links: the i118 gap).
    professionalPracticeHtml: function(activity, student, sub, checkpoints, allCompletions) {
        const levelColors = LEVEL_FILL;
        const currentPP = sub?.professionalPractice || '';
        const cps = checkpoints || [];
        // Pacing context from checkpoint completions
        const cpCompletions = (allCompletions || []).filter(c => c.studentId === student.id && cps.some(cp => cp.id === c.checkpointId) && c.completed);
        const totalCPs = cps.length;
        const completedCPs = cpCompletions.length;
        const pacingCounts = { 'on-time': 0, 'behind': 0, 'ahead': 0 };
        cpCompletions.forEach(c => {
            const p = c.pacing || 'on-time';
            if (pacingCounts[p] !== undefined) pacingCounts[p]++;
        });
        const pacingParts = [];
        if (pacingCounts['on-time'] > 0) pacingParts.push(pacingCounts['on-time'] + ' on time');
        if (pacingCounts['behind'] > 0) pacingParts.push(pacingCounts['behind'] + ' behind');
        if (pacingCounts['ahead'] > 0) pacingParts.push(pacingCounts['ahead'] + ' ahead');
        // i369: her buttons and the computed result, each with its own label (design v4, §4A)
        const pacingSummary = totalCPs > 0
            ? `${completedCPs}/${totalCPs} checkpoints complete` + (pacingParts.length > 0 ? ` • Team pacing (your call): ${pacingParts.join(', ')}` : '')
            : 'No checkpoints';
        const byDateSummary = totalCPs > 0 && completedCPs > 0 ? byDateCountsText(cpCompletions) : '';
        return `<div class="mastery-prof-practice" data-student-id="${student.id}" style="margin-top: var(--space-sm); padding: var(--space-sm); border: 1px solid var(--color-border); border-radius: var(--radius-md); background: var(--color-background-secondary);">
                    <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-xs);">
                        <div style="font-weight: 600; font-size: var(--font-size-body-small);">Professional Practice</div>
                        <select onchange="pages.activityDetail.saveProfessionalPractice(${activity.id}, ${student.id}, this.value)"
                            style="padding: 4px 8px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); font-size: var(--font-size-body-small);">
                            <option value="" ${!currentPP ? 'selected' : ''}>Select...</option>
                            ${['Beginning', 'Developing', 'Proficient', 'Advanced'].map(l =>
                                `<option value="${l}" ${currentPP === l ? 'selected' : ''} style="color: ${levelColors[l]};">${l}</option>`
                            ).join('')}
                        </select>
                    </div>
                    <div style="font-size: var(--type-label-size); color: var(--color-text-tertiary); margin-top: 4px;">${pacingSummary}</div>
                    ${byDateSummary ? `<div class="by-date-summary" style="font-size: var(--type-label-size); color: var(--color-text-tertiary); margin-top: 2px;">${escapeHtml(byDateSummary)}</div>` : ''}
                </div>`;
    },

    saveProfessionalPractice: async function(activityId, studentId, level) {
        try {
            const now = new Date().toISOString();
            const ppValue = level || null;
            // s810 (#30, 3-07, Amendment 2): the rating becomes one observation on each Professional Practice
            // skill with opportunity. Worked out before the write, so the write is one transaction.
            const activity = await db.activities.get(activityId);
            const ppSkillIds = activity ? await this.professionalPracticeSkillsFor(activity, studentId) : [];
            let obsWritten = 0;

            await saveTogether(['submissions', 'skillObservations'], async () => {
                const existing = await db.submissions
                    .where('activityId').equals(activityId)
                    .filter(s => s.studentId === studentId)
                    .first();
                if (existing) {
                    const ppUpdate = { professionalPractice: ppValue, updatedAt: now };
                    // i435: a placeholder row (markOnly) still not started gets what a new row gets below
                    if (existing.markOnly) {
                        ppUpdate.markOnly = false;
                        if ((existing.status || 'not-started') === 'not-started') ppUpdate.status = 'in-progress';
                    }
                    await db.submissions.update(existing.id, ppUpdate);
                } else {
                    await db.submissions.add({
                        activityId: activityId,
                        studentId: studentId,
                        professionalPractice: ppValue,
                        status: 'in-progress',
                        submittedAt: now,
                        updatedAt: now
                    });
                }
                obsWritten = await this.writeProfessionalPracticeObservations(activityId, studentId, ppValue, ppSkillIds, now);
            });

            driveSync.markDirty();
            logAction('professional-practice', 'submission', activityId, level + ' for student ' + studentId + ` (${obsWritten} skill observation(s))`);
            ui.showToast(ppValue && ppSkillIds.length ? `Professional Practice saved (${ppSkillIds.length} professional skill(s))` : 'Professional Practice saved', 'success');

        } catch (err) {
            console.error('Error saving professional practice:', err);
            ui.showToast('Failed to save', 'error');
        }
    },

    // s810: the Professional Practice skills a rating on this activity applies to: the professional
    // skills in the class's opportunity set (the engine's §6, today), plus the professional skills
    // the activity itself lists. Retired and merged skills, and skills closed for the student, are left out.
    // THE ONE PLACE that decides which PP skills a rating reaches. As built: res.opportunity (the class's
    // opportunity set today) plus the activity-named set (its skillsAssessed, its live skill links and its
    // checkpoints' skillsAssessable). Under Amendment 6 (her answer D-044 B: a contract's holistic PP rating
    // rates all 11 PP skills), s820 replaces this target with all 11 PP skills of the class's course when a
    // course is set; with no course set, it stays as built. (Her D-043: a PP skill counts for a student only
    // from its first rating in the school year, never as an unrated Beginning; that is s820's engine change.)
    professionalPracticeSkillsFor: async function(activity, studentId) {
        const [snap, config, overrides] = await Promise.all([
            masteryEngine.snapshot(activity.classId), masteryEngine.configFor(activity.classId), masteryEngine.overridesFor(activity.classId)
        ]);
        snap.studentIds = [studentId];
        const res = masteryEngine.compute(snap, activity.classId, { today: getTodayString(), config, mode: 'weighted-average', overrides });
        const skillById = new Map(snap.skills.filter(s => !isSkillHidden(s)).map(s => [String(s.id), s]));
        // The activity-named set: its skillsAssessed, its live skill links, and the skillsAssessable of its live checkpoints
        const named = masteryEngine.activitySkillIds(snap, activity);
        for (const c of snap.checkpoints) {
            if (c.deletedAt || String(c.activityId) !== String(activity.id)) continue;
            for (const id of (Array.isArray(c.skillsAssessable) ? c.skillsAssessable : [])) named.add(String(id));
        }
        const ids = new Set(res.opportunity);
        for (const id of named) ids.add(id);
        const so = (overrides.students && overrides.students[String(studentId)]) || {};
        for (const id of [...(overrides.closed || []), ...(so.closed || [])]) ids.delete(String(id));
        return [...ids].filter(id => masteryEngine.isProfessional(skillById.get(id), config))
            .map(id => skillById.get(id).id)
            .sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
    },

    // One observation per skill for this student and activity, evidence 'professional-practice'.
    // A new rating updates those observations (their createdAt stays, and so does their uid);
    // clearing the rating removes them (deletedAt, never revived: rating again adds new ones).
    // Two live ones on one skill (two devices rated before syncing; R6): the oldest is kept, the rest removed.
    // Call inside a transaction over skillObservations. Returns the number of observations written.
    writeProfessionalPracticeObservations: async function(activityId, studentId, level, skillIds, now) {
        const S = x => String(x);
        const mine = (await db.skillObservations.where('activityId').equals(activityId).toArray())
            .filter(o => o.evidenceType === 'professional-practice' && S(o.studentId) === S(studentId) && !o.deletedAt)
            .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || S(a.id).localeCompare(S(b.id), undefined, { numeric: true }));
        let n = 0;
        if (!level) {
            for (const o of mine) { await db.skillObservations.update(o.id, { deletedAt: now, updatedAt: now }); n++; }
            return n;
        }
        const wanted = new Set(skillIds.map(S));
        for (const o of mine) {
            if (!wanted.has(S(o.skillId))) { await db.skillObservations.update(o.id, { deletedAt: now, updatedAt: now }); n++; }
        }
        for (const skillId of skillIds) {
            const matches = mine.filter(x => S(x.skillId) === S(skillId));
            const o = matches[0];   // the oldest
            for (const extra of matches.slice(1)) { await db.skillObservations.update(extra.id, { deletedAt: now, updatedAt: now }); n++; }
            if (o) {
                if (o.rating !== level) { await db.skillObservations.update(o.id, { rating: level, updatedAt: now }); n++; }
            } else {
                await db.skillObservations.add({
                    studentId, skillId, activityId, checkpointId: null, rating: level, originalRating: level,
                    evidenceType: 'professional-practice', note: 'From the Professional Practice rating',
                    createdAt: now, updatedAt: now
                });
                n++;
            }
        }
        return n;
    },
    
};

// ============================================
// STEP PACKET (q44, item i455, Master Plan v7 B44): the assignment's instructions on paper, by day
// Built and printed inside #app (window.print with the shared print styles in css/pages.css, "PRINT
// SHEETS"), so the PIN lock hides it with the rest of the app. READ-ONLY: it reads the assignment and its
// class name, and writes nothing (no table, no localStorage).
// It prints only what students already see in the widget's steps (Steps, Roles and Banners reference v3):
//  - Days: pages.settings.contractStepDays, the rule the import's day plan and the widget's day list use.
//    Each day starts a new page: "Day n" and the END OF DAY title without its "END OF DAY n" label (a
//    title that is only the label, or a last day with no endOfDay, gives the day's first step title, as
//    the widget does). With no endOfDay the steps print as one list.
//  - Each slide: standard steps numbered 1, 2, 3... ("Step X of Y" counts standard steps only), with their
//    time and the four role lines when not blank; "checkpoint" slides as CP 1, CP 2... (counted in order,
//    as the day list counts them); other banners by their label. Banners show no time and no roles.
//  - The body as the widget draws it: one paragraph per line, "- " / "1. " lists, **bold**; the lists on a
//    checkpoint slide print as tick boxes. A link prints as words, never as a long address: a link alone on
//    its line, or "Label: link", prints as its label (or "Show me") plus "(online)"; "Appendix: <title>"
//    matching an appendix item prints as itself plus "(online)"; a link inside a sentence as "link (online)".
// Never read: the checkpoints table (lookFor, expectedResponse, milestone, skillLevels), skillsAssessed
// and its level descriptors, any rating, submission or student. Header: name and code, class, start and due.
// ============================================

const stepPacket = {
    BANNERS: { endOfDay: 'END OF DAY', upcomingGoals: 'UPCOMING GOALS', beforeMoving: 'BEFORE MOVING ON', checkpoint: 'CHECKPOINT' },
    ROLES: [['leader', 'Team Leader'], ['recorder', 'Recorder'], ['materials', 'Materials Manager'], ['timekeeper', 'Timekeeper']],
    SHOW_ME: /^https:\/\/(drive\.google\.com|docs\.google\.com|(www\.|m\.)?youtube\.com|youtu\.be)\//i,

    // The assignment's steps, or [] when it has none (a string or an object is not a step list)
    stepsOf: function(activity) {
        const list = activity && Array.isArray(activity.instructionSteps) ? activity.instructionSteps : [];
        return list.filter(s => s && typeof s === 'object' && !Array.isArray(s));
    },

    hasSteps: function(activity) { return this.stepsOf(activity).length > 0; },

    // "2026-12-01" → "Dec 1, 2026"
    longDate: function(s) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
        if (!m) return '';
        return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    },

    // The END OF DAY title without its "END OF DAY n" label ('' when nothing is left)
    daySummaryOf: function(title) {
        return this.withoutTag(title, this.BANNERS.endOfDay);
    },

    // META fix (Dec 10): a title without a leading copy of its banner's tag: the tag's words in any
    // capitals, then an optional number, then any dash, colon or full stop ("END OF DAY 1 — Frame glued"
    // → "Frame glued"; "Before moving on" → ''), so the paper never prints the tag twice
    withoutTag: function(title, tag) {
        const words = String(tag || '').trim().split(/\s+/).filter(Boolean).join('\\s+');
        if (!words) return String(title || '').trim();
        return String(title || '').replace(new RegExp('^\\s*' + words + '\\b\\s*\\d*\\s*[—–\\-:.]*\\s*', 'i'), '').trim();
    },

    // Pure: the packet. d: { activity, className }. { head, days: [{ number, summary, slides }], byDay }
    build: function(d) {
        const a = d.activity || {};
        const steps = this.stepsOf(a);
        const grouped = pages.settings.contractStepDays(steps);
        let stepNo = 0, cpNo = 0, slideNo = 0;
        const slide = step => {
            slideNo++;
            const kind = pages.settings.stepKind(step);
            const banner = this.BANNERS[kind] ? kind : '';
            const rawTitle = typeof step.title === 'string' && step.title.trim() ? step.title.trim() : '';
            // a banner with a tag (not a checkpoint, which shows "CP n") drops a leading copy of the tag
            const title = banner && banner !== 'checkpoint' ? this.withoutTag(rawTitle, this.BANNERS[banner])
                : (rawTitle || `Step ${slideNo}`);
            if (!banner) stepNo++;
            if (banner === 'checkpoint') cpNo++;
            const roles = banner ? [] : this.ROLES
                .map(([key, label]) => ({ label, text: step.roles && typeof step.roles === 'object' && typeof step.roles[key] === 'string' ? step.roles[key].replace(/\s+/g, ' ').trim() : '' }))
                .filter(r => r.text);
            return {
                kind: banner || 'standard',
                label: banner === 'checkpoint' ? `CP ${cpNo}` : banner ? this.BANNERS[banner] : `Step ${stepNo}`,
                title,
                time: !banner && typeof step.time === 'string' ? step.time.trim() : (!banner && typeof step.time === 'number' ? String(step.time) : ''),
                body: typeof step.body === 'string' ? step.body : '',
                roles
            };
        };
        const days = (grouped || [steps]).map((list, i) => {
            const slides = list.map(slide);
            const last = list[list.length - 1];
            const fromEnd = grouped && pages.settings.stepKind(last) === 'endOfDay' ? this.daySummaryOf(last.title) : '';
            return { number: i + 1, summary: fromEnd || (slides.length ? slides[0].title : ''), slides };
        });
        return {
            head: {
                name: a.name || '', code: a.contractCode || '', className: d.className || '',
                start: this.longDate(a.startDate), due: this.longDate(a.endDate)
            },
            byDay: !!grouped,
            appendixTitles: (Array.isArray(a.appendixItems) ? a.appendixItems : [])
                .map(x => (x && typeof x.title === 'string' ? x.title : '')).filter(Boolean),
            days
        };
    },

    // ── Drawing: the body as the widget draws it, with links as words ──
    _norm: t => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase(),

    // One line's text → HTML: escaped, **bold**, every link as "link (online)"
    inline: function(text) {
        const parts = [];
        const re = /https?:\/\/[^\s<>"]+/gi;
        let at = 0, m;
        const str = String(text);
        while ((m = re.exec(str))) {
            let url = m[0];
            const trail = /[.,;:!?)\]]+$/.exec(url);
            if (trail) url = url.slice(0, -trail[0].length);
            parts.push({ text: str.slice(at, m.index) }, { link: true });
            at = m.index + url.length;
            re.lastIndex = at;
        }
        parts.push({ text: str.slice(at) });
        const bold = s => escapeHtml(s).replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
        return parts.map(p => (p.link ? '<span class="step-packet__online">link (online)</span>' : bold(p.text))).join('');
    },

    // A whole line that is only a link, "Label: link" or an appendix line → its words, or null
    specialLine: function(line, appendixTitles) {
        const t = line.trim();
        const onlyLink = /^(https?:\/\/\S+)$/i.exec(t);
        if (onlyLink) return `<p class="step-packet__p"><span class="step-packet__online">${this.SHOW_ME.test(onlyLink[1]) ? 'Show me' : 'Link'} (online)</span></p>`;
        const labelled = /^([^:]{1,59}):\s*(https?:\/\/\S+)$/i.exec(t);
        if (labelled && !/https?:\/\//i.test(labelled[1])) return `<p class="step-packet__p"><span class="step-packet__online">${escapeHtml(labelled[1].trim())} (online)</span></p>`;
        const apx = /^(?:see\s+)?appendix:\s*(.+)$/i.exec(t);
        if (apx) {
            const hit = appendixTitles.find(x => this._norm(x) === this._norm(apx[1]));
            if (hit) return `<p class="step-packet__p"><span class="step-packet__online">Appendix: ${escapeHtml(apx[1].trim())} (online)</span></p>`;
        }
        return null;
    },

    // A step body → HTML. ticks: the lists print as tick boxes (a checkpoint slide)
    bodyHtml: function(body, ticks, appendixTitles) {
        const out = [];
        let list = null;   // { tag, items }
        const flush = () => {
            if (!list) return;
            const cls = ticks ? ' class="step-packet__ticks"' : '';
            out.push(`<${list.tag}${cls}>${list.items.map(i => `<li>${ticks ? '<span class="print-box" aria-hidden="true"></span> ' : ''}${i}</li>`).join('')}</${list.tag}>`);
            list = null;
        };
        for (const raw of String(body || '').split(/\r?\n/)) {
            const line = raw.trim();
            if (!line) { flush(); continue; }
            const bullet = /^[-•*]\s+(.*)$/.exec(line);
            const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
            if (bullet || numbered) {
                const tag = bullet ? 'ul' : 'ol';
                if (!list || list.tag !== tag) { flush(); list = { tag, items: [] }; }
                list.items.push(this.inline((bullet || numbered)[1]));
                continue;
            }
            flush();
            out.push(this.specialLine(line, appendixTitles) || `<p class="step-packet__p">${this.inline(line)}</p>`);
        }
        flush();
        return out.join('');
    },

    // Pure: the printable sheet
    html: function(p) {
        const E = escapeHtml;
        const meta = [p.head.code, p.head.className, p.head.start ? 'Start ' + p.head.start : '', p.head.due ? 'Due ' + p.head.due : '']
            .filter(Boolean).map(E).join(' · ');
        const slideHtml = s => `<div class="step-packet__step print-avoid-break${s.kind !== 'standard' ? ' step-packet__step--banner' : ''}" data-kind="${E(s.kind)}">
                <div class="step-packet__step-head"><span class="step-packet__num${s.kind !== 'standard' ? ' print-mark' : ''}">${E(s.label)}</span>
                ${s.title ? `<span class="step-packet__title">${E(s.title)}</span>` : ''}${s.time ? `<span class="step-packet__time print-mark">${E(s.time)}</span>` : ''}</div>
                ${s.body.trim() ? `<div class="step-packet__body">${this.bodyHtml(s.body, s.kind === 'checkpoint', p.appendixTitles)}</div>` : ''}
                ${s.roles.length ? `<ul class="step-packet__roles">${s.roles.map(r => `<li class="step-packet__role"><strong>${E(r.label)}:</strong> ${E(r.text)}</li>`).join('')}</ul>` : ''}
            </div>`;
        const dayHtml = d => `<section class="step-packet__day print-page">
                ${p.byDay ? `<h3 class="step-packet__day-head"><span class="step-packet__day-title">Day ${d.number}</span>${d.summary ? ` <span class="step-packet__day-summary">${E(d.summary)}</span>` : ''}</h3>`
                    : '<h3 class="step-packet__day-head"><span class="step-packet__day-title">Steps</span></h3>'}
                ${d.slides.map(slideHtml).join('')}
            </section>`;
        return `<header class="step-packet__head print-head">
                <h2 class="step-packet__name">${E(p.head.name)}</h2>
                <div class="step-packet__meta">${meta}</div>
            </header>
            ${p.days.map(dayHtml).join('')}`;
    },

    // ── The screen (inside #app, so the PIN lock hides it with the rest of the app) ──
    open: async function(activityId) {
        try {
            const activity = await db.activities.get(activityId);
            if (!activity || !this.hasSteps(activity)) { ui.showToast('This assignment has no steps to print.', 'error'); return; }
            const cls = activity.classId != null ? await db.classes.get(activity.classId) : null;
            const packet = this.build({ activity, className: cls ? cls.name : '' });
            let el = document.getElementById('step-packet-screen');
            if (!el) {
                el = document.createElement('div');
                el.id = 'step-packet-screen';
                el.className = 'print-screen';
                el.setAttribute('role', 'dialog');
                el.setAttribute('aria-modal', 'true');
                el.setAttribute('aria-label', 'Step packet');
                (document.getElementById('app') || document.body).appendChild(el);
            }
            el.innerHTML = `<div class="print-toolbar">
                    <div class="print-toolbar__row">
                        <strong>Step packet</strong>
                        <span style="flex: 1;"></span>
                        <button type="button" class="btn btn--primary" id="step-packet-print" onclick="stepPacket.print()">${icon('printer')}Print</button>
                        <button type="button" class="btn btn--secondary" id="step-packet-close" onclick="stepPacket.close()">Close</button>
                    </div>
                    <p class="form-helper" style="margin: 0;">Students may get this paper. It has only the steps students see in the widget, one day per page. Nothing is saved or changed.</p>
                </div>
                <div class="print-sheet step-packet" id="step-packet-sheet">${this.html(packet)}</div>`;
            document.body.classList.add('print-sheet-open');
        } catch (err) {
            console.error('Step packet failed', err);
            ui.showToast('Failed to build the step packet', 'error');
        }
    },

    print: function() { window.print(); },

    close: function() {
        const el = document.getElementById('step-packet-screen');
        if (el) el.remove();
        document.body.classList.remove('print-sheet-open');
    }
};
