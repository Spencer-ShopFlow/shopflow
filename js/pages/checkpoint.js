// ----------------------------------------
// CHECKPOINT MARKING PAGE
// ----------------------------------------

// R3-4 (i390): the observation chips. PLACEHOLDER wording for her to confirm: change a line here and
// nothing else. `suggests` marks that rating "Suggested" on the skill row in focus; it never sets it.
// null = the chip only adds its words to the quick note.
const CHECKPOINT_OBSERVATION_CHIPS = [   // PLACEHOLDER
    { text: 'Worked independently', suggests: 'Proficient' },
    { text: 'Needed a hint', suggests: 'Developing' },
    { text: 'Needed step-by-step help', suggests: 'Beginning' },
    { text: 'Explained it to a teammate', suggests: 'Advanced' },
    { text: 'Safety reminder given', suggests: null }
];

pages.checkpoint = {
    selectedClass: null,
    selectedActivity: null,
    selectedTeam: null,
    selectedCheckpoint: null,
    teamMembers: [],
    activityFilter: 'active',
    _preloadedData: null,
    _preloadPromise: null,        // DL5: the activity's saved progress, loading
    _renderedCheckpointId: null,  // DL5: the checkpoint whose student list is drawn from loaded data
    _saving: false,               // DL5: one save at a time
    _loadedSkillRatings: {},      // DL6: the ratings as saved, to compare against on Save
    _selectedPacing: null,
    _pendingSkillRatings: {},   // { `${studentId}-${skillId}`: rating }
    _pendingCertDemos: {},      // { `${studentId}-${toolId}`: true/false }
    _loadedComplete: {},        // R3: { studentId: true/false } as drawn, for the save-state line
    _loadedPacing: null,        // R3: the pacing as drawn
    _savedAt: null,             // R3: when this checkpoint was last saved on this screen (for "Saved · 2:44 PM")
    _periodFilter: null,        // R3-1: the period whose team tiles show ('all' = every period)
    _focusSkill: {},            // R3-4: { studentId: skillId } the skill row a chip suggests for
    _teamStatus: null,          // R3-2/3/5: the open team's context (last note, back after absence, flags)
    _openAt: null,              // q10: { classId, activityId, teamId, checkpointId } to open at instead of auto-picking

    render: async function() {
        const target = this._openAt;
        this._openAt = null;
        this.reset();
        await this.renderClassButtons();
        if (target && await this._selectTarget(target)) return;
        await this.autoSelect();
    },

    // q10 (the Progressbook grade-gap finder): open the grid at one class, assignment, group and
    // checkpoint. With no group, it stops at the group step. Selecting only; nothing is saved.
    openAt: async function(classId, activityId, teamId, checkpointId) {
        this._openAt = { classId, activityId, teamId, checkpointId };
        state.updateCurrentPage('checkpoint');
        this._openAt = null;   // render() has taken it; if leaving was cancelled, don't keep it
    },

    _selectTarget: async function(t) {
        try {
            const cls = await db.classes.get(t.classId);
            const activity = await db.activities.get(t.activityId);
            if (!cls || !activity) return false;
            this.activityFilter = 'all';   // a past assignment is listed too
            document.querySelectorAll('.checkpoint-activity-filter').forEach(btn => btn.classList.toggle('active', btn.dataset.filter === 'all'));
            await this.selectClass(cls);
            await this.selectActivity(activity);
            const team = t.teamId != null ? await db.teams.get(t.teamId) : null;
            if (!team) return true;
            await this.selectTeam(team);
            const cp = await db.checkpoints.get(t.checkpointId);
            if (cp) await this.selectCheckpoint(cp);
            return true;
        } catch (error) {
            console.error('Error opening the checkpoint:', error);
            return false;
        }
    },

    renderClassButtons: async function() {
        const container = document.getElementById('checkpoint-class-buttons');
        if (!container) return;

        const classes = (await db.classes.toArray()).filter(c => c.status !== 'archived');
        container.innerHTML = '';

        if (classes.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-secondary); padding: var(--space-base);">No classes found. <a href="#" onclick="router.navigate(\'settings\'); setTimeout(() => { const tab = document.querySelector(\'[data-tab=\\\'classes\\\']\'); if (tab) tab.click(); }, 100); return false;" style="color: var(--color-primary); text-decoration: underline;">Go to Settings → Classes</a> to create your first class.</p>';
            return;
        }

        classes.forEach(cls => {
            const btn = document.createElement('button');
            btn.className = 'btn btn--secondary checkpoint-year-btn';
            btn.dataset.classId = cls.id;
            btn.textContent = cls.name;
            btn.onclick = () => pages.checkpoint.selectClass(cls);
            container.appendChild(btn);
        });
    },

    autoSelect: async function() {
        await pages.dashboard.updateCurrentPeriod();

        if (!state.currentPeriod || state.currentPeriod === 'wildcat') return;

        try {
            // Find class that owns the current period
            const allClasses = (await db.classes.toArray()).filter(c => c.status !== 'archived');
            const matchingClass = allClasses.find(cls =>
                (cls.periods || []).includes(String(state.currentPeriod))
            );

            if (!matchingClass) return;

            await this.selectClass(matchingClass);

            // Auto-select active activity for this class
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            const allActivities = await db.activities.toArray();
            const classActivities = allActivities.filter(a => a.classId === matchingClass.id);

            const activeActivity = classActivities.find(a => {
                const startParts = a.startDate.split('-');
                const endParts = a.endDate.split('-');
                const startDate = new Date(startParts[0], startParts[1] - 1, startParts[2]);
                const endDate = new Date(endParts[0], endParts[1] - 1, endParts[2]);
                return today >= startDate && today <= endDate;
            });

            if (activeActivity) {
                await this.selectActivity(activeActivity);
            }

        } catch (error) {
            console.error('Error auto-selecting:', error);
        }
    },

    reset: function() {
        this.selectedClass = null;
        this.selectedActivity = null;
        this.selectedTeam = null;
        this.selectedCheckpoint = null;
        this.teamMembers = [];
        this._preloadedData = null;
        this._preloadPromise = null;
        this._renderedCheckpointId = null;
        this._selectedPacing = null;
        this._pendingSkillRatings = {};
        this._loadedSkillRatings = {};
        this._pendingCertDemos = {};
        this._loadedComplete = {};
        this._loadedPacing = null;
        this._savedAt = null;

        document.getElementById('checkpoint-step-year').classList.remove('hidden');
        document.getElementById('checkpoint-step-activity').classList.add('hidden');
        document.getElementById('checkpoint-step-team').classList.add('hidden');
        document.getElementById('checkpoint-step-checkpoint').classList.add('hidden');
        document.getElementById('checkpoint-step-students').classList.add('hidden');

        document.querySelectorAll('.checkpoint-year-btn').forEach(btn => btn.classList.remove('active'));
    },

    selectClass: async function(cls) {
        this.selectedClass = cls;
        this.selectedActivity = null;
        this.selectedTeam = null;
        this.selectedCheckpoint = null;

        document.getElementById('checkpoint-step-team').classList.add('hidden');
        document.getElementById('checkpoint-step-checkpoint').classList.add('hidden');
        document.getElementById('checkpoint-step-students').classList.add('hidden');

        // Highlight selected button
        document.querySelectorAll('.checkpoint-year-btn').forEach(btn => {
            const isActive = parseInt(btn.dataset.classId) === cls.id;
            btn.classList.toggle('active', isActive);
        });

        // Load activities for this class
        try {
            const allActivities = await db.activities.toArray();
            const classActivities = allActivities.filter(a => a.classId === cls.id);

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            let filteredActivities = classActivities;

            if (this.activityFilter !== 'all') {
                filteredActivities = classActivities.filter(a => {
                    const startParts = a.startDate.split('-');
                    const endParts = a.endDate.split('-');
                    const startDate = new Date(startParts[0], startParts[1] - 1, startParts[2]);
                    const endDate = new Date(endParts[0], endParts[1] - 1, endParts[2]);

                    if (this.activityFilter === 'active') return today >= startDate && today <= endDate;
                    if (this.activityFilter === 'past') return today > endDate;
                    if (this.activityFilter === 'upcoming') return today < startDate;
                    return true;
                });
            }

            const container = document.getElementById('checkpoint-activities-list');
            container.innerHTML = '';

            if (filteredActivities.length === 0) {
                container.innerHTML = '<p style="color: var(--color-text-tertiary);">No assignments found for this class.</p>';
            } else {
                filteredActivities.sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
                filteredActivities.forEach(activity => {
                    const btn = document.createElement('button');
                    btn.className = 'btn btn--secondary checkpoint-activity-btn';
                    btn.style.marginRight = 'var(--space-sm)';
                    btn.style.marginBottom = 'var(--space-sm)';
                    btn.textContent = activity.name;
                    btn.dataset.activityId = activity.id;
                    btn.onclick = () => pages.checkpoint.selectActivity(activity);
                    container.appendChild(btn);
                });
            }

            document.getElementById('checkpoint-step-activity').classList.remove('hidden');

        } catch (error) {
            console.error('Error loading activities:', error);
            ui.showToast('Failed to load activities', 'error');
        }
    },

    filterActivities: function(filter) {
        this.activityFilter = filter;

        document.querySelectorAll('.checkpoint-activity-filter').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.filter === filter);
        });

        if (this.selectedClass) {
            this.selectClass(this.selectedClass);
        }
    },

    selectActivity: async function(activity) {
        this.selectedActivity = activity;
        this.selectedTeam = null;
        this.selectedCheckpoint = null;
        this._renderedCheckpointId = null;
        // DL5: start loading saved progress now; a checkpoint waits for it before drawing its list
        this._preloadedData = null;
        this._preloadPromise = this._preloadActivityData(activity);

        document.getElementById('checkpoint-step-checkpoint').classList.add('hidden');
        document.getElementById('checkpoint-step-students').classList.add('hidden');

        document.querySelectorAll('.checkpoint-activity-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.activityId == activity.id);
        });

        // Load teams for this class
        try {
            const allTeams = await db.teams.toArray();
            const teams = allTeams
                .filter(t => !t.deletedAt && t.classId === this.selectedClass.id)
                .sort((a, b) => a.name.localeCompare(b.name));

            this._teamsById = {};
            teams.forEach(t => { this._teamsById[t.id] = t; });
            const container = document.getElementById('checkpoint-teams-list');
            container.innerHTML = '';

            if (teams.length === 0) {
                container.innerHTML = '<p style="color: var(--color-text-tertiary);">No groups found for this class.</p>';
                this._renderPeriodChips([]);
            } else {
                // R3-1 (i390): one tile per team for the chosen period (default: the period now, from the bell
                // schedule). A team with no period saved shows under every period. One tap opens the team.
                this._renderPeriodChips(teams);
                teams.forEach(team => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'checkpoint-team-btn cp-tile';
                    btn.dataset.teamId = team.id;
                    btn.dataset.period = team.period != null ? String(team.period) : '';
                    btn.innerHTML = `<span class="cp-tile__name">${escapeHtml(team.name)}</span><span class="cp-tile__step"></span><span class="cp-tile__flags"></span>`;
                    btn.onclick = () => pages.checkpoint.openTeam(team);
                    container.appendChild(btn);
                });
                this._applyPeriodFilter();
            }

            document.getElementById('checkpoint-step-team').classList.remove('hidden');

            // Sprint 19.2: Pre-load all skill/cert/completion data for this activity (started above)
            await this._preloadPromise;
            if (this.selectedActivity === activity) await this._fillTiles();

        } catch (error) {
            console.error('Error loading teams:', error);
            ui.showToast('Failed to load teams', 'error');
        }
    },

    selectTeam: async function(team) {
        this.selectedTeam = team;
        this.selectedCheckpoint = null;
        this._renderedCheckpointId = null;
        document.getElementById('checkpoint-step-students').classList.add('hidden');

        document.querySelectorAll('.checkpoint-team-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.teamId == team.id);
        });

        try {
            const teamMemberRecords = await db.teamMembers.where('teamId').equals(team.id).toArray();
            const allStudents = excludeDeleted(await db.students.toArray());
            this.teamMembers = allStudents
                .filter(s => teamMemberRecords.map(tm => tm.studentId).includes(s.id))
                .sort(sortByStudentName);

            const checkpoints = await db.checkpoints
                .where('activityId')
                .equals(this.selectedActivity.id)
                .toArray();
            checkpoints.sort((a, b) => a.number - b.number);
            this._checkpointsInView = checkpoints;

            const container = document.getElementById('checkpoint-checkpoints-list');
            container.innerHTML = '';

            if (checkpoints.length === 0) {
                container.innerHTML = '<p style="color: var(--color-text-tertiary);">No checkpoints for this assignment.</p>';
            } else {
                checkpoints.forEach(cp => {
                    const btn = document.createElement('button');
                    btn.className = 'btn btn--secondary checkpoint-checkpoint-btn';
                    btn.style.marginRight = 'var(--space-sm)';
                    btn.style.marginBottom = 'var(--space-sm)';
                    btn.textContent = `${cp.number}. ${cp.title}`;
                    btn.dataset.checkpointId = cp.id;
                    btn.onclick = () => pages.checkpoint.selectCheckpoint(cp);
                    container.appendChild(btn);
                });
            }

            document.getElementById('checkpoint-step-checkpoint').classList.remove('hidden');

        } catch (error) {
            console.error('Error loading checkpoints:', error);
            ui.showToast('Failed to load checkpoints', 'error');
        }
    },

    selectCheckpoint: async function(checkpoint) {
        this.selectedCheckpoint = checkpoint;
        this._renderedCheckpointId = null;

        // DL5: draw the list only from this activity's saved progress. Tapped too early, the list
        // showed everyone as not done, and Save then marked finished students incomplete.
        if (this._preloadPromise) await this._preloadPromise;
        if (!this._preloadedData || this._preloadedData.activityId !== this.selectedActivity.id) {
            this._preloadPromise = this._preloadActivityData(this.selectedActivity);
            await this._preloadPromise;
        }
        if (this.selectedCheckpoint !== checkpoint) return;   // another checkpoint was tapped meanwhile
        if (!this._preloadedData) {
            document.getElementById('checkpoint-step-students').classList.add('hidden');
            ui.showToast("Couldn't load this assignment's saved progress. Tap the checkpoint again.", 'error');
            return;
        }

        this._selectedPacing = null;
        this._pendingSkillRatings = {};
        this._loadedSkillRatings = {};
        this._pendingCertDemos = {};

        document.querySelectorAll('.checkpoint-checkpoint-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.checkpointId == checkpoint.id);
        });

        // R3 (§3.6): breadcrumb "Class / Assignment", the team as h1, the red label and the checkpoint's title
        document.getElementById('checkpoint-breadcrumb').textContent =
            `${(this.selectedClass && this.selectedClass.name) || ''} / ${this.selectedActivity.name}`;
        document.getElementById('checkpoint-team-title').textContent = this.selectedTeam.name;
        document.getElementById('checkpoint-label').textContent = `Checkpoint ${checkpoint.number}`;
        document.getElementById('checkpoint-title').textContent = checkpoint.title || '';
        this._savedAt = null;

        // ── Milestone display (R3: words, no emoji) ──
        const milestoneDiv = document.getElementById('checkpoint-milestone');
        if (checkpoint.milestone && checkpoint.milestone.trim()) {
            milestoneDiv.textContent = 'Milestone: ' + checkpoint.milestone;
            milestoneDiv.style.display = '';
        } else {
            milestoneDiv.style.display = 'none';
        }

        // ── LookFor collapsible ──
        const lookForEl = document.getElementById('checkpoint-lookfor');
        if (checkpoint.lookFor && checkpoint.lookFor.trim()) {
            document.getElementById('checkpoint-lookfor-body').textContent = checkpoint.lookFor;
            lookForEl.style.display = '';
            lookForEl.removeAttribute('open');
        } else {
            lookForEl.style.display = 'none';
        }

        // ── i434 (B09): recap lists, under "What to look for", folded every time (teacher-only) ──
        this.renderRecap(checkpoint, lookForEl);

        // ── Questions ──
        const questionsDiv = document.getElementById('checkpoint-questions');
        if (checkpoint.questions && (Array.isArray(checkpoint.questions) ? checkpoint.questions.length > 0 : checkpoint.questions.trim())) {
            if (Array.isArray(checkpoint.questions)) {
                let qaHtml = `<table style="width: 100%; border-collapse: collapse; font-size: var(--font-size-body-small);">
                    <thead><tr>
                        <th style="text-align: left; padding: var(--space-xs) var(--space-sm); border-bottom: 2px solid var(--color-border); width: 40px;"></th>
                        <th style="text-align: left; padding: var(--space-xs) var(--space-sm); border-bottom: 2px solid var(--color-border);">Teacher Asks / Checks</th>
                        <th style="text-align: left; padding: var(--space-xs) var(--space-sm); border-bottom: 2px solid var(--color-border);">Student Should Answer / Demo</th>
                    </tr></thead><tbody>`;
                checkpoint.questions.forEach((qa, i) => {
                    qaHtml += `<tr>
                        <td style="padding: var(--space-xs) var(--space-sm); border-bottom: 1px solid var(--color-border); vertical-align: top;">
                            <input type="checkbox" style="cursor: pointer;" title="Visual reference only" data-no-dirty>
                        </td>
                        <td style="padding: var(--space-xs) var(--space-sm); border-bottom: 1px solid var(--color-border); vertical-align: top;">${escapeHtml(qa.question || '')}</td>
                        <td style="padding: var(--space-xs) var(--space-sm); border-bottom: 1px solid var(--color-border); vertical-align: top; color: var(--color-text-secondary);">${escapeHtml(qa.expectedResponse || '')}</td>
                    </tr>`;
                });
                qaHtml += '</tbody></table>';
                questionsDiv.innerHTML = qaHtml;
            } else {
                questionsDiv.innerHTML = `<strong>Questions/Criteria:</strong><p style="margin-top: var(--space-xs);">${escapeHtml(checkpoint.questions)}</p>`;
            }
        } else {
            questionsDiv.innerHTML = '';
        }

        // ── Pacing: restore previous value if it exists ──
        document.querySelectorAll('.checkpoint__pacing-btn').forEach(b => { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); });
        const preloaded = this._preloadedData || {};
        const existingCompletions = (preloaded.completions || []).filter(c => c.checkpointId === checkpoint.id);
        const completedStudentIds = existingCompletions.filter(c => c.completed).map(c => c.studentId);

        // Read pacing from any existing completion for this team
        const teamMemberIds = this.teamMembers.map(s => s.id);
        const teamCompletion = existingCompletions.find(c => teamMemberIds.includes(c.studentId) && c.pacing);
        if (teamCompletion && teamCompletion.pacing) {
            this._selectedPacing = teamCompletion.pacing;
            const pacingBtn = document.querySelector(`.checkpoint__pacing-btn[data-pacing="${teamCompletion.pacing}"]`);
            if (pacingBtn) { pacingBtn.classList.add('active'); pacingBtn.setAttribute('aria-pressed', 'true'); }
        }
        this._loadedPacing = this._selectedPacing;
        this._loadedComplete = {};
        this.teamMembers.forEach(s => { this._loadedComplete[s.id] = completedStudentIds.includes(s.id); });
        this._renderRuler(checkpoint);

        // ── Determine assessable skills for this checkpoint ──
        const skillsAssessable = checkpoint.skillsAssessable || [];
        const allSkills = preloaded.skills || [];
        const assessableSkills = allSkills.filter(s => skillsAssessable.includes(s.id));
        const skillsHere = document.getElementById('checkpoint-skills-here');
        if (skillsHere) {
            skillsHere.innerHTML = assessableSkills.length
                ? `<p class="cp-card__small-label">Skills assessable here</p><ul class="cp-skill-list">${assessableSkills.map(s => `<li>${escapeHtml(s.name)}</li>`).join('')}</ul>`
                : '<p class="cp-card__meta">No skills are rated at this checkpoint.</p>';
        }

        // ── Determine certification demos for this checkpoint ──
        const certDemoToolIds = checkpoint.certificationDemos || [];
        const allTools = preloaded.tools || [];
        const certTools = allTools.filter(t => certDemoToolIds.includes(t.id));

        // ── Build student list ──
        const container = document.getElementById('checkpoint-students-list');
        container.innerHTML = '';

        try {
            this.teamMembers.forEach(student => {
                const isComplete = completedStudentIds.includes(student.id);
                const wrapper = document.createElement('div');
                wrapper.className = `checkpoint__student-wrapper ${isComplete ? 'checkpoint__student-wrapper--complete' : ''}`;
                wrapper.id = `checkpoint-student-${student.id}`;

                // ── Main row: checkbox + name + badge + assess button ──
                let actionsHtml = '';
                if (assessableSkills.length > 0) {
                    actionsHtml += `<button type="button" class="btn btn--ghost checkpoint__assess-btn" id="assess-btn-${student.id}" aria-expanded="false" aria-controls="skills-panel-${student.id}" onclick="pages.checkpoint.toggleSkillsPanel(${student.id})">Assess skills</button>`;
                }
                // R3: the Complete / Not yet toggle (ink fill when complete) is the member's checkbox itself,
                // so Save reads it as before and a tap on the name still ticks it
                actionsHtml += `<label class="cp-done${isComplete ? ' cp-done--on' : ''}" id="done-${student.id}">
                            <input type="checkbox" class="cp-done__box"
                                id="check-${student.id}"
                                ${isComplete ? 'checked' : ''}
                                onchange="pages.checkpoint.toggleStudent(${student.id}, this.checked)">
                            <span class="cp-done__text">${isComplete ? 'Complete' : 'Not yet'}</span>
                        </label>`;
                // i369: the saved "By date" result for this student (filled by _renderByDate)
                actionsHtml += `<span class="by-date-slot" id="bydate-${student.id}"></span>`;

                let mainHtml = `
                    <div class="checkpoint__student-main">
                        <label for="check-${student.id}" class="checkpoint__student-name">
                            ${escapeHtml(displayName(student))}
                        </label>
                        <div class="checkpoint__student-actions">
                            ${actionsHtml}
                        </div>
                        <span class="cp-flags" id="flags-${student.id}"></span>
                    </div>
                `;

                // ── Quick note ──
                mainHtml += `<input type="text" class="checkpoint__quick-note" id="note-${student.id}" placeholder="Quick note" aria-label="Quick note for ${escapeHtml(displayName(student))}" maxlength="200" oninput="pages.checkpoint._updateSaveState()">`;

                // ── Skills panel (collapsed by default) ──
                if (assessableSkills.length > 0) {
                    let skillsHtml = `<div class="checkpoint__skills-panel" id="skills-panel-${student.id}">`;
                    // R3-4 (i390): chips add words to the quick note and only suggest a rating
                    skillsHtml += `<div class="cp-chips" role="group" aria-label="Observation chips">${CHECKPOINT_OBSERVATION_CHIPS.map((c, i) =>
                        `<button type="button" class="btn btn--ghost cp-chip" aria-pressed="false" data-chip="${i}" onclick="pages.checkpoint.applyChip(${student.id}, ${i})">${escapeHtml(c.text)}</button>`).join('')}</div>`;
                    assessableSkills.forEach(skill => {
                        // Find current level from preloaded skillLevels
                        const currentLevel = (preloaded.skillLevels || []).find(
                            sl => sl.studentId === student.id && sl.skillId === skill.id
                        );
                        const levelText = currentLevel ? currentLevel.level : 'Not Assessed';

                        // Check for existing observation for this checkpoint
                        const existingObs = (preloaded.skillObservations || []).find(
                            o => o.studentId === student.id && o.skillId === skill.id && o.checkpointId === checkpoint.id
                        );
                        const activeRating = existingObs ? existingObs.rating : null;
                        if (existingObs) {
                            this._pendingSkillRatings[`${student.id}-${skill.id}`] = existingObs.rating;
                            this._loadedSkillRatings[`${student.id}-${skill.id}`] = existingObs.rating;
                        }

                        // i422: this checkpoint's own level lines for the skill, when it has any (only those:
                        // a missing level isn't filled in from the contract's lines); otherwise the contract's
                        // general lines from activity.skillsAssessed, as before
                        const skillAssessedInfo = (this.selectedActivity.skillsAssessed || []).find(
                            sa => sa.skillId === skill.id
                        );
                        const rubricLevels = checkpointLevelLines(checkpoint, skill.id)
                            || (skillAssessedInfo && skillAssessedInfo.levels) || null;
                        const hasRubric = !!rubricLevels && Object.keys(rubricLevels).length > 0;
                        const rubricId = `rubric-${student.id}-${skill.id}`;

                        const chevron = '<svg class="checkpoint__rubric-chevron" id="chevron-' + rubricId + '" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
                        skillsHtml += `
                            <div class="checkpoint__skill-row-wrapper" id="skill-row-${student.id}-${skill.id}" onclick="pages.checkpoint.focusSkill(${student.id}, ${skill.id})">
                                <div class="checkpoint__skill-row">
                                    <div class="checkpoint__skill-head">
                                        ${hasRubric
                                            ? `<button type="button" class="checkpoint__skill-name checkpoint__skill-name--tappable" aria-expanded="false" aria-controls="${rubricId}" onclick="pages.checkpoint.toggleRubric('${rubricId}')">${chevron} ${escapeHtml(skill.name)}</button>`
                                            : `<span class="checkpoint__skill-name">${escapeHtml(skill.name)}</span>`}
                                        <span class="checkpoint__skill-current" id="skill-current-${student.id}-${skill.id}">${escapeHtml(levelText)}</span>
                                        <span class="checkpoint__skill-preview" id="skill-preview-${student.id}-${skill.id}">${escapeHtml(this._previewText(student.id, skill.id, activeRating))}</span>
                                        <span class="cp-suggested" id="suggest-${student.id}-${skill.id}"></span>
                                    </div>
                                    <div class="checkpoint__skill-buttons" role="group" aria-label="${escapeHtml(skill.name)} rating">
                                        ${['Beginning', 'Developing', 'Proficient', 'Advanced'].map(r => {
                                            const abbr = r.charAt(0);
                                            const isActive = activeRating === r ? ' active' : '';
                                            return `<button type="button"
                                                class="checkpoint__skill-btn checkpoint__skill-btn--${abbr}${isActive}"
                                                id="skill-btn-${student.id}-${skill.id}-${abbr}"
                                                title="${r}" aria-label="${r}" aria-pressed="${activeRating === r}"
                                                onclick="pages.checkpoint.setSkillRating(${student.id}, ${skill.id}, '${r}')">${abbr}</button>`;
                                        }).join('')}
                                    </div>
                                </div>
                                ${hasRubric ? `
                                <div class="checkpoint__rubric" id="${rubricId}">
                                    ${['Beginning', 'Developing', 'Proficient', 'Advanced'].map(level => {
                                        const desc = rubricLevels[level];
                                        if (!desc) return '';
                                        const abbr = level.charAt(0);
                                        const color = this._getLevelColor(level);
                                        return `<div class="checkpoint__rubric-level">
                                            <span class="checkpoint__rubric-badge checkpoint__skill-btn--${abbr}" style="background: ${color}20; color: ${color}; border-color: ${color};">${abbr}</span>
                                            <span class="checkpoint__rubric-label" style="color: ${color}; font-weight: 600;">${level}:</span>
                                            <span class="checkpoint__rubric-desc">${escapeHtml(desc)}</span>
                                        </div>`;
                                    }).join('')}
                                </div>` : ''}
                            </div>
                        `;
                    });
                    skillsHtml += '</div>';
                    mainHtml += skillsHtml;
                }

                // ── Certification demo toggles ──
                if (certTools.length > 0) {
                    certTools.forEach(tool => {
                        // i566: a toggle only for a member who lacks this certification; off until she switches it on
                        const existingCert = (preloaded.certifications || []).find(
                            c => c.studentId === student.id && c.toolId === tool.id && !c.deletedAt
                        );
                        if (existingCert) return;
                        const isChecked = false;
                        mainHtml += `
                            <div class="checkpoint__cert-row">
                                <label>
                                    <input type="checkbox" id="cert-${student.id}-${tool.id}"
                                        ${isChecked ? 'checked' : ''}
                                        onchange="pages.checkpoint.setCertDemo(${student.id}, ${tool.id}, this.checked)">
                                    ${escapeHtml(tool.name)} certification demo
                                </label>
                            </div>
                        `;
                    });
                }

                wrapper.innerHTML = mainHtml;

                // Attach swipe gestures to the main row
                const mainRow = wrapper.querySelector('.checkpoint__student-main');
                gestures.makeSwipeable(mainRow, {
                    onSwipeRight: () => {
                        const cb = document.getElementById(`check-${student.id}`);
                        if (cb && !cb.checked) {
                            cb.checked = true;
                            pages.checkpoint.toggleStudent(student.id, true);
                        }
                    },
                    onSwipeLeft: () => {
                        const cb = document.getElementById(`check-${student.id}`);
                        if (cb && cb.checked) {
                            cb.checked = false;
                            pages.checkpoint.toggleStudent(student.id, false);
                        }
                    },
                    rightColor: 'var(--color-success)',
                    leftColor: 'var(--color-warning)',
                    rightIcon: '✓',
                    leftIcon: '−',
                    ignoreSelector: 'input[type="checkbox"], button, .checkpoint__assess-btn'
                });

                container.appendChild(wrapper);
            });

            document.getElementById('checkpoint-step-students').classList.remove('hidden');
            this._renderedCheckpointId = checkpoint.id;
            this._renderByDate(checkpoint);
            this._focusSkill = {};
            if (assessableSkills.length) this.teamMembers.forEach(s => this.focusSkill(s.id, assessableSkills[0].id));
            this._renderTeamContext();
            this._updateSaveState();

        } catch (error) {
            console.error('Error loading completions:', error);
            ui.showToast('Failed to load student progress', 'error');
        }
    },

    toggleStudent: function(studentId, isChecked) {
        const wrapper = document.getElementById(`checkpoint-student-${studentId}`);
        if (!wrapper) return;
        const done = document.getElementById(`done-${studentId}`);
        if (done) {
            done.classList.toggle('cp-done--on', !!isChecked);
            const text = done.querySelector('.cp-done__text');
            if (text) text.textContent = isChecked ? 'Complete' : 'Not yet';
        }
        if (isChecked) {
            wrapper.classList.add('checkpoint__student-wrapper--complete');
        } else {
            wrapper.classList.remove('checkpoint__student-wrapper--complete');
            const byDate = document.getElementById(`bydate-${studentId}`);
            if (byDate) byDate.innerHTML = '';   // i369: un-ticking removes the result when she saves
        }
        this._updateSaveState();
    },

    // R3: Save, then the next team (same checkpoint). The last team stays on screen.
    // i434 (B09): "Since the last checkpoint" and "Before the next checkpoint" as two folded lists, built
    // from text nodes only (a line is never read as HTML). A checkpoint with neither list adds nothing.
    RECAP_LISTS: [['sinceLastCheckpoint', 'Since the last checkpoint'], ['beforeNextCheckpoint', 'Before the next checkpoint']],
    renderRecap: function(checkpoint, afterEl) {
        const old = document.getElementById('checkpoint-recap');
        if (old) old.remove();
        const lists = this.RECAP_LISTS.filter(([field]) => Array.isArray(checkpoint[field]) && checkpoint[field].length);
        if (!lists.length || !afterEl) return;
        const box = document.createElement('div');
        box.id = 'checkpoint-recap';
        box.className = 'cp-recap';
        for (const [field, heading] of lists) {
            const det = document.createElement('details');
            det.className = 'checkpoint__lookfor cp-recap__list';
            const sum = document.createElement('summary');
            sum.textContent = heading;
            det.appendChild(sum);
            const ul = document.createElement('ul');
            ul.className = 'cp-recap__items';
            for (const line of checkpoint[field]) {
                const li = document.createElement('li');
                li.textContent = String(line);
                ul.appendChild(li);
            }
            det.appendChild(ul);
            box.appendChild(det);
        }
        afterEl.after(box);
    },

    saveAndNext: async function() {
        const saved = await this.saveProgress();
        if (!saved) return false;
        const cp = this.selectedCheckpoint;
        const next = this._nextTeam();
        if (!next || !cp) {
            if (cp) ui.showToast('That was the last team.', 'info');
            return true;
        }
        await this.selectTeam(next);
        await this.selectCheckpoint(cp);
        const head = document.getElementById('checkpoint-team-title');
        if (head && head.scrollIntoView) head.scrollIntoView({ block: 'start' });
        return true;
    },

    // R3: the team after this one, in the order the team buttons are drawn
    _nextTeam: function() {
        const ids = [...document.querySelectorAll('#checkpoint-teams-list .checkpoint-team-btn')].map(b => parseInt(b.dataset.teamId));
        const at = this.selectedTeam ? ids.indexOf(this.selectedTeam.id) : -1;
        if (at < 0 || at + 1 >= ids.length) return null;
        return this._teamsById ? this._teamsById[ids[at + 1]] || null : null;
    },

    // R3: how many things on screen differ from what was drawn (members, ratings, notes, cert demos, pacing)
    _changeCount: function() {
        let n = 0;
        (this.teamMembers || []).forEach(s => {
            const cb = document.getElementById(`check-${s.id}`);
            if (cb && !!cb.checked !== !!this._loadedComplete[s.id]) n++;
            const note = document.getElementById(`note-${s.id}`);
            if (note && note.value.trim()) n++;
        });
        for (const [key, rating] of Object.entries(this._pendingSkillRatings)) if (this._loadedSkillRatings[key] !== rating) n++;
        for (const key of Object.keys(this._loadedSkillRatings)) if (!(key in this._pendingSkillRatings)) n++;
        const certs = ((this._preloadedData || {}).certifications) || [];
        for (const [key, on] of Object.entries(this._pendingCertDemos)) {
            const [sid, tid] = key.split('-').map(Number);
            const had = certs.some(c => c.studentId === sid && c.toolId === tid);
            if (!!on !== had) n++;
        }
        if ((this._selectedPacing || null) !== (this._loadedPacing || null)) n++;
        return n;
    },

    // R3 (§3.5): "3 changes not saved yet" (caution) or "Saved · 2:44 PM" (good)
    _updateSaveState: function() {
        const line = document.getElementById('checkpoint-save-state');
        if (!line || this._renderedCheckpointId == null) return;
        const n = this._changeCount();
        if (n > 0) {
            line.className = 'cp-save-state cp-save-state--unsaved';
            line.textContent = `${n} change${n === 1 ? '' : 's'} not saved yet`;
        } else if (this._savedAt) {
            line.className = 'cp-save-state cp-save-state--saved';
            line.innerHTML = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 7.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2.2"/></svg> '
                + escapeHtml('Saved · ' + new Date(this._savedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
        } else {
            line.className = 'cp-save-state';
            line.textContent = 'No changes yet';
        }
    },

    // R3 (§3.6): the checkpoint ruler with titles. Done = every member of this team complete (ink);
    // now = the checkpoint on screen (red); ahead = the rest (outline).
    _renderRuler: function(checkpoint) {
        const ruler = document.getElementById('checkpoint-ruler');
        if (!ruler) return;
        const all = (this._checkpointsInView || []).slice().sort((a, b) => a.number - b.number);
        if (!all.length) { ruler.innerHTML = ''; return; }
        const completions = ((this._preloadedData || {}).completions) || [];
        const ids = (this.teamMembers || []).map(s => s.id);
        const doneFor = cp => ids.length > 0 && ids.every(sid => completions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed));
        ruler.style.gridTemplateColumns = `repeat(${all.length}, 1fr)`;
        ruler.innerHTML = all.map(cp => {
            const st = cp.id === checkpoint.id ? 'now' : (doneFor(cp) ? 'done' : 'ahead');
            const word = st === 'now' ? ' · now' : (st === 'done' ? ' · done' : '');
            return `<div class="ruler__seg ruler__seg--${st}" data-checkpoint-id="${cp.id}" data-state="${st}"><span class="ruler__bar"></span><span class="ruler__label">${cp.number}. ${escapeHtml(cp.title || '')}${word}</span></div>`;
        }).join('');
    },

    // R3 (§3.5): "Now 70.0 · Proficient would make it 79.8", from the grading engine (read-only: it writes nothing).
    // With no engine settings for the class, or skills grading off, the current level alone shows above it.
    _previewText: function(studentId, skillId, pendingRating) {
        const p = this._preloadedData || {};
        const eng = p.engine;
        if (!eng || !eng.cfg || eng.mode === 'off' || typeof masteryEngine === 'undefined') return '';
        const cpId = this.selectedCheckpoint && this.selectedCheckpoint.id;
        const history = (p.history || []).filter(o => o.studentId === studentId && o.skillId === skillId);
        const now = masteryEngine.scoreHistory(history, eng.cfg, eng.mode);
        const nowText = now.score === null ? 'Not scored yet' : `Now ${now.score.toFixed(1)}`;
        if (!pendingRating) return nowText;
        const stamp = new Date().toISOString();
        const without = history.filter(o => o.checkpointId !== cpId);
        const after = masteryEngine.scoreHistory(without.concat([{ id: 'preview', rating: pendingRating, observedAt: stamp, createdAt: stamp }]), eng.cfg, eng.mode);
        return after.score === null ? nowText : `${nowText} · ${pendingRating} would make it ${after.score.toFixed(1)}`;
    },

    markAllComplete: function() {
        this.teamMembers.forEach(student => {
            const checkbox = document.getElementById(`check-${student.id}`);
            if (checkbox && !checkbox.checked) {
                checkbox.checked = true;
                this.toggleStudent(student.id, true);
            }
        });
    },

    saveProgress: async function() {
        // DL5: one save at a time — a double-tap wrote every row twice
        if (this._saving) return false;
        const checkpoint = this.selectedCheckpoint;
        const activity = this.selectedActivity;
        // DL5: never save a list that wasn't drawn from the saved progress
        if (!checkpoint || !activity || this._renderedCheckpointId !== checkpoint.id) {
            ui.showToast('Still loading — wait for the student list, then save', 'warning');
            return false;
        }
        let saved = false;
        const saveBtn = document.getElementById('checkpoint-save-btn');
        this._saving = true;
        if (saveBtn) saveBtn.disabled = true;

        try {
            const checkpointId = checkpoint.id;
            const activityId = activity.id;
            const now = new Date().toISOString();
            const pacing = this._selectedPacing;
            const logs = [];
            let completionCount = 0;
            let skillObsCount = 0;
            let removedCount = 0;
            let certCount = 0;
            let noteCount = 0;

            // Read the screen once, before any waiting
            const marks = this.teamMembers.map(student => {
                const checkbox = document.getElementById(`check-${student.id}`);
                const noteInput = document.getElementById(`note-${student.id}`);
                return {
                    studentId: student.id,
                    isComplete: checkbox ? checkbox.checked : false,
                    noteInput,
                    note: noteInput ? noteInput.value.trim() : ''
                };
            });
            const certs = Object.entries(this._pendingCertDemos)
                .filter(([, passed]) => passed)
                .map(([key]) => key.split('-').map(n => parseInt(n)));

            // DL6: only ratings that changed since the list was drawn; a deselected rating is removed
            const toSet = [];
            const toRemove = [];
            for (const [key, rating] of Object.entries(this._pendingSkillRatings)) {
                if (this._loadedSkillRatings[key] !== rating) toSet.push({ key, rating });
            }
            for (const key of Object.keys(this._loadedSkillRatings)) {
                if (!(key in this._pendingSkillRatings)) toRemove.push(key);
            }
            const ids = key => key.split('-').map(n => parseInt(n));

            // i202 option 3 (i296): no question. After a lower rating the level becomes the engine's level
            // for the replayed ratings, as the Progressbook preview shows it. The class's grading settings
            // are read here, before the save (the save's transaction doesn't hold the settings table).
            const engine = toSet.length ? {
                cfg: await masteryEngine.configFor(activity.classId),
                mode: (await getClassMasteryMode(activity.classId)) === 'current-best' ? 'current-best' : 'weighted-average'
            } : null;

            // i369 (D-029 A): "By date" for each student ticked in this save, worked out now and frozen on the
            // row. The target date is read fresh; absences come from attendance (absent in any period).
            // A row already complete keeps what it has (no backfill); un-ticking removes it.
            const timingFor = await this._timingInputs(checkpointId, marks, now);
            const noTiming = { timing: null, schoolDaysDelta: null, targetDateAtCompletion: null };
            const newlyTimed = [];

            const badges = [];
            await db.transaction('rw', [db.checkpointCompletions, db.skillObservations, db.skillLevels, db.certifications, db.notes], async () => {
                // ── 1. Completions + pacing (DL5: a finished student keeps the date they finished) ──
                for (const m of marks) {
                    if (m.isComplete) completionCount++;
                    const rows = await db.checkpointCompletions
                        .where('[checkpointId+studentId]')
                        .equals([checkpointId, m.studentId])
                        .toArray();
                    if (rows.length === 0) {
                        const timing = m.isComplete ? timingFor(m.studentId) : {};
                        if (m.isComplete) newlyTimed.push({ completed: true, ...timing });
                        await db.checkpointCompletions.add({
                            checkpointId: checkpointId,
                            studentId: m.studentId,
                            completed: m.isComplete,
                            completedAt: m.isComplete ? now : null,
                            pacing: pacing,
                            ...timing,
                            createdAt: now,
                            updatedAt: now
                        });
                        continue;
                    }
                    // Older double-saves may have left two rows; keep them in step
                    const newlyDone = m.isComplete && !rows.some(row => row.completed && row.completedAt);
                    const timing = newlyDone ? timingFor(m.studentId) : (m.isComplete ? {} : noTiming);
                    if (newlyDone) newlyTimed.push({ completed: true, ...timing });
                    for (const row of rows) {
                        const completedAt = m.isComplete ? ((row.completed && row.completedAt) ? row.completedAt : now) : null;
                        const rowTiming = (m.isComplete && row.completed && row.completedAt) ? {} : timing;
                        const timingSame = Object.keys(rowTiming).every(k => (row[k] ?? null) === rowTiming[k]);
                        if (!!row.completed === m.isComplete && (row.completedAt || null) === completedAt &&
                            (row.pacing || null) === (pacing || null) && timingSame) continue;   // nothing changed
                        await db.checkpointCompletions.update(row.id, {
                            completed: m.isComplete,
                            completedAt: completedAt,
                            pacing: pacing,
                            ...rowTiming,
                            updatedAt: now
                        });
                    }
                }

                // ── 2. Skill ratings: changed ones only ──
                for (const { key, rating } of toSet) {
                    const [studentId, skillId] = ids(key);
                    const badge = await this._saveSkillObservation(studentId, skillId, activityId, checkpointId, rating, now, engine);
                    if (badge) badges.push(badge);
                    logs.push(['create', 'skillObservation', skillId, `Rated student ${studentId} as ${rating} on skill ${skillId}`]);
                    skillObsCount++;
                }
                // Deselected: marked deleted, so the removal reaches the other device (deleted wins in sync)
                for (const key of toRemove) {
                    const [studentId, skillId] = ids(key);
                    const rows = (await db.skillObservations.where('[studentId+skillId]').equals([studentId, skillId]).toArray())
                        .filter(o => o.checkpointId === checkpointId && !o.deletedAt);
                    for (const o of rows) await db.skillObservations.update(o.id, { deletedAt: now, updatedAt: now });
                    if (rows.length) {
                        removedCount++;
                        logs.push(['delete', 'skillObservation', skillId, `Removed a checkpoint rating for student ${studentId} on skill ${skillId}`]);
                    }
                }

                // ── 3. Certification demos ──
                for (const [studentId, toolId] of certs) {
                    const existingCert = await db.certifications
                        .where('studentId').equals(studentId)
                        .and(c => c.toolId === toolId)
                        .first();
                    if (!existingCert) {
                        await db.certifications.add({
                            studentId: studentId,
                            toolId: toolId,
                            certifiedAt: now,
                            activityId: activityId,
                            checkpointId: checkpointId,
                            createdAt: now,
                            updatedAt: now
                        });
                        certCount++;
                        logs.push(['create', 'certification', toolId, `Certified student ${studentId} on tool ${toolId} at checkpoint`]);
                    }
                }

                // ── 4. Quick notes (cleared once saved, below) ──
                for (const m of marks) {
                    if (!m.note) continue;
                    await db.notes.add({
                        entityType: 'checkpoint-observation',
                        entityId: m.studentId,
                        content: m.note,
                        activityId: activityId,
                        checkpointId: checkpointId,
                        createdAt: now,
                        updatedAt: now
                    });
                    noteCount++;
                    logs.push(['create', 'note', m.studentId, `Checkpoint note for student ${m.studentId}`]);
                }
            });

            // Saved. DL5: a note is saved once — clear its box so the next Save doesn't add it again
            marks.forEach(m => { if (m.note && m.noteInput && m.noteInput.value.trim() === m.note) m.noteInput.value = ''; });
            // The screen's ratings are now the saved ones
            // META 29 Sep: removing a rating doesn't change the current level. Say so when the
            // removed rating is the one that set it (same level, from this assignment).
            const levelsKept = [];
            for (const key of toRemove) {
                const [studentId, skillId] = ids(key);
                const level = await db.skillLevels.where('studentId').equals(studentId).and(sl => sl.skillId === skillId).first();
                if (level && level.demonstratedIn === activityId && level.level === this._loadedSkillRatings[key]) levelsKept.push(level.level);
            }
            this._loadedSkillRatings = { ...this._pendingSkillRatings };
            badges.forEach(b => this._showLevelBadge(b.studentId, b.skillId, b.level));

            // ── 5. Write discipline: markDirty ──
            driveSync.markDirty();

            // ── 6. Summary toast ──
            const parts = [`${completionCount} completion${completionCount !== 1 ? 's' : ''}`];
            if (pacing) parts.push(`pacing: ${pacing}`);
            if (skillObsCount > 0) parts.push(`${skillObsCount} skill rating${skillObsCount !== 1 ? 's' : ''}`);
            if (removedCount > 0) parts.push(`${removedCount} rating${removedCount !== 1 ? 's' : ''} removed`);
            if (certCount > 0) parts.push(`${certCount} cert demo${certCount !== 1 ? 's' : ''}`);
            if (noteCount > 0) parts.push(`${noteCount} note${noteCount !== 1 ? 's' : ''}`);
            ui.showToast(`Saved: ${parts.join(', ')}`, 'success');
            if (levelsKept.length === 1) {
                ui.showToast(`The level stays at ${levelsKept[0]}; change it on the Skills page if needed.`, 'info', 8000);
            } else if (levelsKept.length > 1) {
                ui.showToast(`${levelsKept.length} removed ratings had set a current level. The levels stay as they are; change them on the Skills page if needed.`, 'info', 8000);
            }

            if (typeof guards !== 'undefined') guards.markClean('page-checkpoint');   // 3-15: saved, so leaving doesn't ask
            for (const l of logs) await logAction(...l);
            await logAction('update', 'checkpointCompletions', checkpointId,
                `Saved checkpoint ${checkpoint.number}: ${parts.join(', ')}`);

            // R3: the screen now matches what is saved
            saved = true;
            marks.forEach(m => { this._loadedComplete[m.studentId] = m.isComplete; });
            this._loadedPacing = pacing;
            this._savedAt = now;

            // ── 7. Refresh preloaded data and alerts ──
            await this._preloadActivityData(activity);
            await this._refreshTeamFlags();   // R3: Needs Observation, back after absence and cert warnings, as saved
            // i369: the badges show what was just saved; a 4-second banner names the new results
            if (this.selectedCheckpoint && this.selectedCheckpoint.id === checkpointId) this._renderByDate(this.selectedCheckpoint);
            if (newlyTimed.length) ui.showToast(`Checkpoint ${checkpoint.number}: ${byDateCountsText(newlyTimed)}`, 'info', 4000);
            alertsEngine.refresh().then(() => {
                if (typeof pages !== 'undefined' && pages.dashboard && pages.dashboard.loadAlerts) {
                    pages.dashboard.loadAlerts();
                }
            });

        } catch (error) {
            console.error('Error saving progress:', error);
            ui.showToast('Failed to save progress — nothing was saved. Try again.', 'error');
        } finally {
            this._saving = false;
            if (saveBtn) saveBtn.disabled = false;
            this._updateSaveState();
        }
        return saved;
    },

    // ═══════════════════════════════════════════
    // Sprint 19.2: New helper methods
    // ═══════════════════════════════════════════

    // i369: returns studentId => { timing, schoolDaysDelta, targetDateAtCompletion } for a tick made at `now`.
    // Reads the checkpoint's current target date, the active no-school days and the students' absences.
    // Runs before Save's transaction (that transaction doesn't hold these tables).
    _timingInputs: async function(checkpointId, marks, now) {
        const fresh = await db.checkpoints.get(checkpointId);
        const target = fresh && fresh.suggestedDate ? String(fresh.suggestedDate).slice(0, 10) : null;
        const doneOn = formatDateString(new Date(now));
        let niDays = [];
        const absentBy = {};
        if (target && marks.some(m => m.isComplete)) {
            niDays = await getActiveNonInstructionalDays();
            const keys = [...new Set(marks.flatMap(m => [String(m.studentId), m.studentId]))];
            const rows = await db.attendance.where('studentId').anyOf(keys).toArray();
            rows.filter(a => a.status === 'absent' && !a.deletedAt && a.date)
                .forEach(a => { (absentBy[String(a.studentId)] = absentBy[String(a.studentId)] || []).push(a.date); });
        }
        return studentId => checkpointTimingFor(target, doneOn, niDays, absentBy[String(studentId)] || []);
    },

    // i369: the saved "By date" results for the selected team at this checkpoint: one badge per ticked student,
    // and a team line beside "Team pacing (your call)". Read-only: it never sets her pacing buttons.
    _renderByDate: function(checkpoint) {
        const line = document.getElementById('checkpoint-bydate');
        const completions = ((this._preloadedData || {}).completions || []).filter(c => c.checkpointId === checkpoint.id);
        const memberIds = (this.teamMembers || []).map(s => s.id);
        const mine = completions.filter(c => memberIds.includes(c.studentId) && c.completed);
        memberIds.forEach(sid => {
            const slot = document.getElementById(`bydate-${sid}`);
            if (!slot) return;
            const row = mine.find(c => c.studentId === sid);
            slot.innerHTML = row ? byDateBadgeHtml(row) : '';
        });
        if (!line) return;
        const target = checkpoint.suggestedDate ? String(checkpoint.suggestedDate).slice(0, 10) : '';
        const p = target.split('-');
        const targetText = /^\d{4}-\d{2}-\d{2}$/.test(target)
            ? 'target ' + new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
            : 'no target date';
        line.textContent = `${byDateCountsText(mine)} (${targetText})`;
    },

    // ═══════════════════════════════════════════
    // R3 keepers (i390): team tiles, context card, Needs Observation, chips, cert warning. Teacher view only.
    // ═══════════════════════════════════════════

    // R3-1: the period chips. Default: the period now (bell schedule) when this class has it, else All.
    _renderPeriodChips: function(teams) {
        const box = document.getElementById('checkpoint-period-chips');
        if (!box) return;
        const periods = [...new Set(((this.selectedClass && this.selectedClass.periods) || []).map(String)
            .concat(teams.map(t => t.period).filter(p => p != null && p !== '').map(String)))];
        const now = state.currentPeriod != null ? String(state.currentPeriod) : null;
        if (!this._periodFilter || (this._periodFilter !== 'all' && !periods.includes(this._periodFilter))) {
            this._periodFilter = now && periods.includes(now) ? now : 'all';
        }
        if (periods.length < 2) { box.innerHTML = ''; this._periodFilter = 'all'; return; }
        const label = p => (p === 'all' ? 'All periods' : (/^\d+$/.test(p) ? `Period ${p}` : p));
        box.innerHTML = ['all'].concat(periods).map(p =>
            `<button type="button" class="btn btn--ghost btn--sm cp-period" data-period="${escapeHtml(p)}" aria-pressed="${p === this._periodFilter}" onclick="pages.checkpoint.setPeriodFilter(this.dataset.period)">${escapeHtml(label(p))}</button>`).join('');
    },

    setPeriodFilter: function(period) {
        this._periodFilter = String(period);
        document.querySelectorAll('#checkpoint-period-chips .cp-period').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.period === this._periodFilter)));
        this._applyPeriodFilter();
    },

    _applyPeriodFilter: function() {
        const f = this._periodFilter || 'all';
        document.querySelectorAll('#checkpoint-teams-list .checkpoint-team-btn').forEach(b => {
            b.hidden = !(f === 'all' || !b.dataset.period || b.dataset.period === f);
        });
    },

    // R3-1: one tap on a tile opens the team at its current checkpoint (the first one not every member has done)
    openTeam: async function(team) {
        await this.selectTeam(team);
        if (this.selectedTeam !== team) return;
        const st = this._statusFor(team.id, this.teamMembers.map(s => s.id));
        if (st && st.current) await this.selectCheckpoint(st.current);
        const head = document.getElementById('checkpoint-team-title');
        if (head && head.scrollIntoView) head.scrollIntoView({ block: 'start' });
    },

    // R3-1: each tile's "Checkpoint n of m" and its flags, as counts in words
    _fillTiles: async function() {
        const tiles = [...document.querySelectorAll('#checkpoint-teams-list .checkpoint-team-btn')];
        if (!tiles.length || !this._preloadedData) return;
        const members = await db.teamMembers.toArray();
        for (const tile of tiles) {
            const teamId = parseInt(tile.dataset.teamId);
            const ids = members.filter(m => m.teamId === teamId).map(m => Number(m.studentId));
            const st = this._statusFor(teamId, ids);
            const step = tile.querySelector('.cp-tile__step');
            const flags = tile.querySelector('.cp-tile__flags');
            if (!st || !step || !flags) continue;
            step.textContent = st.m === 0 ? 'No checkpoints' : (st.allDone ? `All ${st.m} checkpoints done` : `Checkpoint ${st.n} of ${st.m}`);
            flags.innerHTML = this._flagWords(st).map(w => `<span class="cp-tile__flag">${escapeHtml(w)}</span>`).join('');
        }
    },

    _flagWords: function(st) {
        const out = [];
        if (st.back.length) out.push(`${st.back.length} back from absence`);
        if (st.needObs.length) out.push(`${st.needObs.length} need${st.needObs.length === 1 ? 's' : ''} observation`);
        if (st.certMissingList.length) out.push(`${st.certMissingList.length} cert missing`);
        return out;
    },

    // R3-2/3/5: one team's status, from the loaded data only (reads, never writes)
    _statusFor: function(teamId, memberIds) {
        const p = this._preloadedData;
        if (!p || !p.checkpoints) return null;
        const ids = memberIds.map(Number);
        const cps = p.checkpoints.slice().sort((a, b) => a.number - b.number);
        const rows = (p.completions || []).filter(c => ids.includes(Number(c.studentId)) && c.completed);
        const doneBy = cp => rows.filter(c => c.checkpointId === cp.id);
        const allDoneCp = cp => ids.length > 0 && ids.every(sid => doneBy(cp).some(c => Number(c.studentId) === sid));
        const firstOpen = cps.findIndex(cp => !allDoneCp(cp));
        const allDone = cps.length > 0 && firstOpen < 0;
        const current = cps.length ? (allDone ? cps[cps.length - 1] : cps[firstOpen]) : null;
        const n = current ? cps.indexOf(current) + 1 : 0;

        // R3-3: the two most recently completed checkpoints for this team (a checkpoint counts once any member
        // is marked complete there; newest completion first). 0 ratings across them = Needs Observation.
        const lastAt = cp => doneBy(cp).map(c => c.completedAt || '').sort().pop() || '';
        const recent = cps.filter(cp => doneBy(cp).length > 0).sort((a, b) => lastAt(b).localeCompare(lastAt(a)) || b.number - a.number).slice(0, 2).map(cp => cp.id);
        const obs = p.skillObservations || [];
        const needObs = recent.length ? ids.filter(sid => !obs.some(o => Number(o.studentId) === sid && recent.includes(o.checkpointId) && !o.deletedAt)) : [];

        // R3-2: back after an absence: absent on a school day since the team's last completion (or in the last
        // 5 school days if it has none), and present, late or not marked yet today
        const today = getTodayString();
        const last = rows.map(c => c.completedAt || '').filter(Boolean).sort().pop();
        const sinceDate = last ? formatDateString(new Date(last)) : null;
        const absWindow = [];
        if (sinceDate) {
            for (let d = this._addDays(today, -1), i = 0; d > sinceDate && i < 400; d = this._addDays(d, -1), i++) if (isSchoolDate(d, p.niDays || [])) absWindow.push(d);
        } else {
            for (let d = this._addDays(today, -1), i = 0; absWindow.length < 5 && i < 60; d = this._addDays(d, -1), i++) if (isSchoolDate(d, p.niDays || [])) absWindow.push(d);
        }
        const att = p.attendance || [];
        const back = [];
        ids.forEach(sid => {
            const mine = att.filter(a => Number(a.studentId) === sid);
            const days = [...new Set(mine.filter(a => a.status === 'absent' && absWindow.includes(a.date)).map(a => a.date))].sort();
            if (!days.length) return;
            const todayMarks = mine.filter(a => a.date === today);
            if (todayMarks.length && todayMarks.every(a => a.status === 'absent')) return;   // still away today
            back.push({ studentId: sid, days });
        });

        // R3-5: the team's next checkpoint (the current one) lists tool ids in certificationDemos (META, Dec 11:
        // that counts as "needs a certification"). A member with no certification for a tool lacks it.
        const certs = (p.certifications || []).filter(c => !c.deletedAt);
        const tools = (p.inventory || []).concat(p.tools || []);
        const certNeeds = [];
        const certMissingList = new Set();
        if (current && !allDone) {
            (current.certificationDemos || []).forEach(toolId => {
                const missing = ids.filter(sid => !certs.some(c => Number(c.studentId) === sid && c.toolId === toolId));
                if (!missing.length) return;
                const tool = tools.find(t => t.id === toolId);
                certNeeds.push({ toolId, name: tool ? tool.name : `Tool ${toolId}`, missing });
                missing.forEach(sid => certMissingList.add(sid));
            });
        }

        // R3-2: the team's newest checkpoint note in this assignment
        const note = (p.notes || []).filter(x => ids.includes(Number(x.entityId)))
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).shift() || null;

        return { cps, current, n, m: cps.length, allDone, needObs, back, certNeeds, certMissingList: [...certMissingList], note };
    },

    _addDays: function(dateStr, delta) {
        const [y, m, d] = dateStr.split('-').map(Number);
        return formatDateString(new Date(y, m - 1, d + delta));
    },

    _shortDate: function(dateStr) {
        const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
        return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    },

    // R3-2/3/5: the context card, the cert banner and each member row's flags, for the open team
    _renderTeamContext: function() {
        const card = document.getElementById('checkpoint-context');
        const banner = document.getElementById('checkpoint-cert-banner');
        if (!card || !this.selectedTeam) return;
        const st = this._statusFor(this.selectedTeam.id, this.teamMembers.map(s => s.id));
        this._teamStatus = st;
        if (!st) { card.innerHTML = ''; if (banner) banner.hidden = true; return; }
        const nameOf = sid => { const s = this.teamMembers.find(x => x.id === sid); return s ? displayName(s) : `Student ${sid}`; };
        const noteDate = st.note ? this._shortDate(formatDateString(new Date(st.note.createdAt))) : '';
        const noteHtml = st.note
            ? `<p class="cp-context__line" id="checkpoint-last-note"><span class="cp-context__label">Last note</span> <span class="cp-context__date">${escapeHtml(noteDate)}</span> ${escapeHtml(st.note.content || '')}</p>`
            : '<p class="cp-context__line" id="checkpoint-last-note"><span class="cp-context__label">Last note</span> No notes yet</p>';
        const backHtml = st.back.length
            ? `<div class="cp-context__line"><span class="cp-context__label">Back after an absence</span><ul class="cp-context__list" id="checkpoint-back-list">${st.back.map(b =>
                `<li data-student-id="${b.studentId}">${escapeHtml(nameOf(b.studentId))}: absent ${escapeHtml(b.days.map(d => this._shortDate(d)).join(', '))}</li>`).join('')}</ul></div>`
            : '<p class="cp-context__line"><span class="cp-context__label">Back after an absence</span> <span id="checkpoint-back-list">Nobody</span></p>';
        card.innerHTML = noteHtml + backHtml;
        if (banner) {
            banner.hidden = !st.certNeeds.length;
            banner.innerHTML = st.certNeeds.map(c =>
                `<p class="cp-banner__line">Checkpoint ${st.n} needs ${escapeHtml(c.name)} certification: ${c.missing.length} member${c.missing.length === 1 ? '' : 's'} not certified</p>`).join('');
        }
        this.teamMembers.forEach(s => {
            const slot = document.getElementById(`flags-${s.id}`);
            if (!slot) return;
            const words = [];
            if (st.needObs.includes(s.id)) words.push(['obs', 'Needs observation']);
            st.certNeeds.filter(c => c.missing.includes(s.id)).forEach(c => words.push(['cert', `Not certified: ${c.name}`]));
            slot.innerHTML = words.map(([k, w]) => `<span class="cp-flag cp-flag--${k}">${escapeHtml(w)}</span>`).join('');
        });
    },

    // After a save: the open team's context and every tile, from the saved data
    _refreshTeamFlags: async function() {
        if (this.selectedTeam && this._renderedCheckpointId != null) this._renderTeamContext();
        await this._fillTiles();
    },

    // R3-4: the skill row a chip suggests for (the row she last tapped; the first one to start)
    focusSkill: function(studentId, skillId) {
        this._focusSkill[studentId] = skillId;
        document.querySelectorAll(`#skills-panel-${studentId} .checkpoint__skill-row-wrapper`).forEach(row => {
            row.classList.toggle('checkpoint__skill-row-wrapper--focus', row.id === `skill-row-${studentId}-${skillId}`);
        });
    },

    // R3-4: a chip adds its words to the member's quick note (never replacing what she typed) and marks
    // its rating "Suggested" on the row in focus. It never sets a rating: no change to the pending ratings.
    applyChip: function(studentId, index) {
        const chip = CHECKPOINT_OBSERVATION_CHIPS[index];
        if (!chip) return;
        const note = document.getElementById(`note-${studentId}`);
        if (note) {
            const was = note.value.trim();
            note.value = (was ? `${was}; ${chip.text}` : chip.text).slice(0, 200);
        }
        const skillId = this._focusSkill[studentId];
        if (chip.suggests && skillId != null) {
            this._clearSuggestion(studentId, skillId);
            const btn = document.getElementById(`skill-btn-${studentId}-${skillId}-${chip.suggests.charAt(0)}`);
            if (btn) btn.classList.add('checkpoint__skill-btn--suggested');
            const word = document.getElementById(`suggest-${studentId}-${skillId}`);
            if (word) word.textContent = `Suggested: ${chip.suggests}`;
        }
        this._updateSaveState();
    },

    _clearSuggestion: function(studentId, skillId) {
        ['B', 'D', 'P', 'A'].forEach(a => {
            const b = document.getElementById(`skill-btn-${studentId}-${skillId}-${a}`);
            if (b) b.classList.remove('checkpoint__skill-btn--suggested');
        });
        const word = document.getElementById(`suggest-${studentId}-${skillId}`);
        if (word) word.textContent = '';
    },

    setPacing: function(pacing) {
        this._selectedPacing = pacing;
        document.querySelectorAll('.checkpoint__pacing-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.pacing === pacing);
            btn.setAttribute('aria-pressed', String(btn.dataset.pacing === pacing));
        });
        this._updateSaveState();
    },

   toggleRubric: function(rubricId) {
        const rubric = document.getElementById(rubricId);
        const chevron = document.getElementById('chevron-' + rubricId);
        if (!rubric) return;
        const isOpen = rubric.classList.contains('open');
        rubric.classList.toggle('open', !isOpen);
        if (chevron) chevron.classList.toggle('open', !isOpen);
        const head = chevron && chevron.closest('button');
        if (head) head.setAttribute('aria-expanded', String(!isOpen));
    }, 

    toggleSkillsPanel: function(studentId) {
        const panel = document.getElementById(`skills-panel-${studentId}`);
        const btn = document.getElementById(`assess-btn-${studentId}`);
        if (!panel) return;

        const isOpen = panel.classList.contains('open');
        panel.classList.toggle('open', !isOpen);
        if (btn) { btn.classList.toggle('active', !isOpen); btn.setAttribute('aria-expanded', String(!isOpen)); }
    },

    setSkillRating: function(studentId, skillId, rating) {
        const key = `${studentId}-${skillId}`;
        const currentPending = this._pendingSkillRatings[key];

        // If tapping the same rating, deselect it
        if (currentPending === rating) {
            delete this._pendingSkillRatings[key];
            // Clear all buttons for this skill
            ['B', 'D', 'P', 'A'].forEach(a => {
                const b = document.getElementById(`skill-btn-${studentId}-${skillId}-${a}`);
                if (b) { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); }
            });
            this._afterRating(studentId, skillId);
            return;
        }

        this._pendingSkillRatings[key] = rating;

        // Update button highlights
        ['B', 'D', 'P', 'A'].forEach(a => {
            const b = document.getElementById(`skill-btn-${studentId}-${skillId}-${a}`);
            if (b) { b.classList.toggle('active', a === rating.charAt(0)); b.setAttribute('aria-pressed', String(a === rating.charAt(0))); }
        });
        this._afterRating(studentId, skillId);
    },

    // R3: after a rating tap, the preview line and the save-state line
    _afterRating: function(studentId, skillId) {
        this._clearSuggestion(studentId, skillId);
        this.focusSkill(studentId, skillId);
        const preview = document.getElementById(`skill-preview-${studentId}-${skillId}`);
        if (preview) preview.textContent = this._previewText(studentId, skillId, this._pendingSkillRatings[`${studentId}-${skillId}`] || null);
        this._updateSaveState();
    },

    setCertDemo: function(studentId, toolId, checked) {
        this._pendingCertDemos[`${studentId}-${toolId}`] = checked;
        this._updateSaveState();
    },

    _getLevelColor: function(level) {
        const colors = {
            'Beginning': 'var(--color-error)',
            'Developing': 'var(--color-info)',
            'Proficient': 'var(--color-success)',
            'Advanced': '#f59e0b'
        };
        return colors[level] || 'var(--color-text-tertiary)';
    },

    _preloadActivityData: async function(activity) {
        try {
            const activityId = activity.id;
            const classId = this.selectedClass.id;

            // All checkpoint IDs for this activity
            const checkpoints = await db.checkpoints.where('activityId').equals(activityId).toArray();
            const checkpointIds = checkpoints.map(c => c.id);

            // All students in this class
            const allStudents = excludeDeleted(await db.students.toArray());
            const classStudents = allStudents.filter(s => s.classId === classId);
            const studentIds = classStudents.map(s => s.id);

            // Completions for all checkpoints in this activity
            const allCompletions = await db.checkpointCompletions.toArray();
            const completions = allCompletions.filter(c => checkpointIds.includes(c.checkpointId));

            // Skill levels for class students
            const allSkillLevels = (await db.skillLevels.toArray()).filter(isLevelLive);
            const skillLevels = allSkillLevels.filter(sl => studentIds.includes(sl.studentId));

            // Skill observations for this activity
            // DL6: a removed rating is kept with deletedAt (so the removal syncs) and never shown
            const allSkillObs = excludeDeleted(await db.skillObservations.where('activityId').equals(activityId).toArray());

            // Visible skills only: a retired or merged-away skill is never offered for rating (P16 C3)
            const skills = await getVisibleSkills();

            // Certifications for class students
            const allCerts = await db.certifications.toArray();
            const certifications = allCerts.filter(c => studentIds.includes(c.studentId));


            // R3: for the rating preview line. Read-only; a failure here only hides the preview.
            let engine = null;
            let history = [];
            try {
                if (typeof masteryEngine !== 'undefined') {
                    engine = { cfg: await masteryEngine.configFor(classId), mode: await getClassMasteryMode(classId) };
                    engine.mode = engine.mode === 'off' ? 'off' : (engine.mode === 'current-best' ? 'current-best' : 'weighted-average');
                    const keys = [...new Set(studentIds.flatMap(id => [id, String(id)]))];
                    history = excludeDeleted(await db.skillObservations.where('studentId').anyOf(keys).toArray())
                        .map(o => ({ ...o, studentId: Number(o.studentId), skillId: Number(o.skillId) }));
                }
            } catch (e) { engine = null; history = []; }

            // R3-2 (i390): attendance marks and checkpoint notes for this class's students, and the no-school
            // days. Teacher view only: none of it goes into any request.
            const idKeys = [...new Set(studentIds.flatMap(id => [id, String(id)]))];
            const attendance = (await db.attendance.where('studentId').anyOf(idKeys).toArray()).filter(a => !a.deletedAt);
            const notes = (await db.notes.where('entityType').equals('checkpoint-observation').toArray())
                .filter(n => !n.deletedAt && n.activityId === activityId);
            const niDays = await getActiveNonInstructionalDays();
            // R3-5: certificationDemos and certifications hold inventory ids; names for the warning come from there
            const inventory = excludeDeleted(await db.inventory.toArray()).map(i => ({ id: i.id, name: i.name }));
            // i566: the certification-demo toggles name their tool from inventory too (certificationDemos and
            // certifications.toolId hold inventory ids; there is no db.tools table, so certTools was always empty)
            const tools = inventory;

            // A slower load for an activity she has since left must not replace the current one's
            if (this.selectedActivity && this.selectedActivity.id !== activityId) return;
            this._preloadedData = {
                checkpoints,
                inventory,
                attendance,
                notes,
                niDays,
                activityId,
                completions,
                skillLevels,
                skillObservations: allSkillObs,
                skills,
                certifications,
                tools,
                engine,
                history
            };
        } catch (error) {
            console.error('Error preloading activity data:', error);
            // DL5: no stand-in empty data — an empty list would show finished students as not done
            this._preloadedData = null;
        }
    },

    // Runs inside Save's transaction: no dialogs and no other tables here. Returns the level to
    // show on the student's badge, or null if their current level stays as it is.
    _saveSkillObservation: async function(studentId, skillId, activityId, checkpointId, rating, now, engine) {
        // The live observation for this student + skill + checkpoint, if any
        const existing = (await db.skillObservations
            .where('[studentId+skillId]')
            .equals([studentId, skillId])
            .toArray()
        ).find(o => o.checkpointId === checkpointId && !o.deletedAt);

        if (existing) {
            await db.skillObservations.update(existing.id, {
                rating: rating,
                evidenceType: 'checkpoint_conversation',
                updatedAt: now
            });
        } else {
            // A removed rating is never brought back (deleted wins in sync); a new rating is a new row
            await db.skillObservations.add({
                studentId: studentId,
                skillId: skillId,
                activityId: activityId,
                checkpointId: checkpointId,
                rating: rating,
                evidenceType: 'checkpoint_conversation',
                originalRating: rating,
                createdAt: now,
                updatedAt: now
            });
        }

        // ── Current-best logic for skillLevels ──
        const currentLevel = await db.skillLevels
            .where('studentId').equals(studentId)
            .and(sl => sl.skillId === skillId && isLevelLive(sl))
            .first();

        const levelValues = { 'Beginning': 1, 'Developing': 2, 'Proficient': 3, 'Advanced': 4 };
        const newValue = levelValues[rating] || 0;
        const currentValue = currentLevel ? (levelValues[currentLevel.level] || 0) : 0;

        // Same or higher: the level becomes the rating, as before. Lower (i202 option 3): the level
        // becomes the engine's level for this student's replayed ratings on this skill, this one included.
        let level = rating;
        if (newValue < currentValue) {
            if (!engine) return null;
            const history = await db.skillObservations
                .filter(o => String(o.studentId) === String(studentId) && String(o.skillId) === String(skillId))
                .toArray();
            level = masteryEngine.scoreHistory(history, engine.cfg, engine.mode).level;
            if (!level || level === currentLevel.level) return null;
        }
        if (currentLevel) {
            await db.skillLevels.update(currentLevel.id, {
                level: level,
                demonstratedIn: activityId,
                demonstratedAt: now,
                updatedAt: now
            });
        } else {
            await db.skillLevels.add({
                studentId: studentId,
                skillId: skillId,
                level: rating,
                demonstratedIn: activityId,
                demonstratedAt: now,
                createdAt: now,
                updatedAt: now
            });
        }
        return { studentId, skillId, level };
    },

    _showLevelBadge: function(studentId, skillId, level) {
        const badge = document.getElementById(`skill-current-${studentId}-${skillId}`);
        if (!badge) return;
        badge.textContent = level;   // R3: words; the badge's look is the stylesheet's
    }
};
