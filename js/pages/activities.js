// ----------------------------------------
// ACTIVITIES PAGE
// ----------------------------------------
pages.activities = {
    currentFilter: 'active',
    
    render: async function() {
        this.loadAssignmentProgressCards();
        const grid = document.getElementById('activities-grid');
        grid.innerHTML = '';
        
        try {
            // Load all activities
            let activities = excludeDeleted(await db.activities.toArray());
            
            // Filter by class based on header period selection
            const headerPeriod = document.getElementById('period-select')?.value;
            if (headerPeriod && headerPeriod !== 'all') {
                const allClasses = await db.classes.toArray();
                const matchingClass = allClasses.find(cls => 
                    (cls.periods || []).includes(String(headerPeriod))
                );
                if (matchingClass) {
                    activities = activities.filter(a => a.classId === matchingClass.id);
                }
            }
            
            // Apply status filter
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            if (this.currentFilter !== 'all') {
                activities = activities.filter(activity => {
                    const startParts = activity.startDate.split('-');
                    const endParts = activity.endDate.split('-');
                    const startDate = new Date(startParts[0], startParts[1] - 1, startParts[2]);
                    const endDate = new Date(endParts[0], endParts[1] - 1, endParts[2]);
                    
                    if (this.currentFilter === 'active') {
                        return today >= startDate && today <= endDate;
                    } else if (this.currentFilter === 'past') {
                        return today > endDate;
                    } else if (this.currentFilter === 'upcoming') {
                        return today < startDate;
                    }
                    return true;
                });
            }
            
            // B06: the filter switch shows the chosen option even when nothing matches it
            this.markFilterButtons();

            if (activities.length === 0) {
                grid.innerHTML = '<p style="grid-column: 1/-1; text-align: center; color: var(--color-text-tertiary); padding: var(--space-2xl);">No assignments found. Click "+ Create Assignment" to get started.</p>';
                return;
            }
            
            // Sort by due date (earliest first)
            activities.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
            
            // Load checkpoints for all activities
            const allCheckpoints = await db.checkpoints.toArray();
            
            // Attach checkpoints to activities
            activities = activities.map(activity => ({
                ...activity,
                checkpoints: allCheckpoints.filter(cp => cp.activityId === activity.id).sort((a, b) => a.number - b.number)
            }));
            
            // Render activity cards
            activities.forEach(activity => {
                const card = this.createActivityCard(activity);
                grid.appendChild(card);
            });
            
        } catch (error) {
            console.error('Error loading activities:', error);
            grid.innerHTML = '<p style="color: var(--color-error);">Failed to load assignments.</p>';
        }
    },
    
    // Update segmented toggle states (the filter switch)
    markFilterButtons: function() {
        document.querySelectorAll('.activity-filter-btn').forEach(btn => {
            if (btn.dataset.filter === this.currentFilter) {
                btn.classList.add('active');
                btn.style.background = 'var(--accent-soft)';
                btn.style.color = 'var(--accent-text)';
            } else {
                btn.classList.remove('active');
                btn.style.background = 'var(--color-background)';
                btn.style.color = 'var(--color-text)';
            }
        });
    },

    createActivityCard: function(activity) {
        const card = document.createElement('div');
        card.className = 'card';
        
        // Parse the date as local time (not UTC) to avoid timezone issues
        const startParts = activity.startDate.split('-');
        const endParts = activity.endDate.split('-');
        const startDate = new Date(startParts[0], startParts[1] - 1, startParts[2]);
        const endDate = new Date(endParts[0], endParts[1] - 1, endParts[2]);
        const formattedStart = startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const formattedEnd = endDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

        // Determine activity status
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const isActive = today >= startDate && today <= endDate;
        const isPast = today > endDate;
        const isUpcoming = today < startDate;

        const statusBadge = isActive ? 'badge--success' : isPast ? 'badge--error' : 'badge--warning';
        const statusText = isActive ? 'Active' : isPast ? 'Past' : 'Upcoming';
        
        const checkpointsList = activity.checkpoints.length > 0
            ? activity.checkpoints.map(cp => `${escapeHtml(cp.number)}. ${escapeHtml(cp.title)}`).join('<br>')
            : 'No checkpoints';
        
        const hubOn = !!appStorage.local.getItem('webhook_wildcat');   // the Hub sync needs the webhook
        card.innerHTML = `
            <div class="card__header">
                <div>
                    <h3 class="card__title">${escapeHtml(activity.name)}</h3>
                    ${escapeHtml(activity.description) ? `<p style="color: var(--color-text-secondary); font-size: var(--font-size-body-small); margin-top: var(--space-xs);">${escapeHtml(activity.description)}</p>` : ''}
                    ${guideImportTag(activity) ? `<p class="guide-version-tag" id="guide-version-tag-${activity.id}" title="${escapeHtml(guideImportTag(activity).title)}" style="color: var(--color-text-tertiary); font-size: var(--font-size-caption); margin-top: var(--space-xs);">${guideImportTagHtml(activity)}</p>` : ''}
                </div>
                <span class="badge" id="class-badge-${activity.id}" style="background-color: var(--surface-2); color: var(--ink);">Loading...</span>
            </div>
            <div class="card__body">
                <p><strong>Start:</strong> ${escapeHtml(formattedStart)} &nbsp;|&nbsp; <strong>End:</strong> ${escapeHtml(formattedEnd)} &nbsp; <span class="badge ${statusBadge}">${escapeHtml(statusText)}</span></p>
                <p style="margin-top: var(--space-sm);"><strong>Checkpoints (${escapeHtml(activity.checkpoints.length)}):</strong></p>
                <p style="margin-top: var(--space-xs); color: var(--color-text-secondary); font-size: var(--font-size-body-small);">${checkpointsList}</p>
                ${behindList.modeOf(activity) !== 'auto' ? `<p class="behind-mode-line" style="margin-top: var(--space-sm); font-size: var(--font-size-body-small);"><strong>Behind list:</strong> ${escapeHtml(behindList.MODE_LABELS[behindList.modeOf(activity)])}</p>` : ''}
                <div class="behind-mode-row" id="behind-mode-row-${activity.id}" style="display: none; margin-top: var(--space-sm); align-items: center; gap: var(--space-sm);">
                    <label for="behind-mode-${activity.id}" style="font-size: var(--font-size-body-small);"><strong>Behind list:</strong></label>
                    <select id="behind-mode-${activity.id}" class="form-input" style="width: auto;" onchange="pages.activities.setBehindListMode(${activity.id}, this.value)">
                        ${behindList.MODES.map(m => `<option value="${m}"${behindList.modeOf(activity) === m ? ' selected' : ''}>${escapeHtml(behindList.MODE_LABELS[m])}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="card__footer">
                <button class="btn btn--secondary" onclick="pages.activityDetail.open(${activity.id})">View Detail</button>
                <button class="btn btn--secondary" onclick="state.updateCurrentPage('checkpoint')">Mark Checkpoints</button>
                <button class="btn btn--secondary" onclick="modals.openFullEdit(${activity.id})">Full Edit</button>
                <button type="button" class="btn btn--secondary" data-ae-open="${activity.id}">Edit</button>
                <button class="btn btn--secondary" id="behind-mode-btn-${activity.id}" onclick="pages.activities.toggleBehindMode(${activity.id})">Behind list</button>
                ${hubOn ? `<button class="btn btn--secondary" id="hub-sync-btn-${activity.id}" onclick="hubSync.syncFromCard(${activity.id}, this)">${icon('upload')}Sync to Hub</button>` : ''}
                <button class="btn btn--danger" onclick="pages.activities.deleteActivity(${activity.id})">Delete</button>
            </div>
            ${hubOn ? `<p class="hub-sync-line" id="hub-sync-line-${activity.id}" style="margin: var(--space-xs) var(--space-base) var(--space-sm); color: var(--color-text-tertiary); font-size: var(--font-size-caption);">${activity.lastHubSync ? 'Hub: synced ' + escapeHtml(new Date(activity.lastHubSync).toLocaleString()) + (betaCopy.isBeta() ? ' in your live app' : '') : 'Hub: not synced yet'}</p>` : ''}
        `;
        
        // Load and display class name
        if (activity.classId) {
            db.classes.get(activity.classId).then(cls => {
                const badge = document.getElementById(`class-badge-${activity.id}`);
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
    
    setFilter: function(filter) {
        this.currentFilter = filter;
        this.render();
        this.loadAssignmentProgressCards();
    },

    loadAssignmentProgressCards: async function() {
        const container = document.getElementById('activities-progress-cards');
        if (!container) return;

        try {
            const todayStr = getTodayString();
            const niDays = await getActiveNonInstructionalDays();
            const activeYear = await getActiveSchoolYear();

            // Get all activities, then filter by current tab
            const allActivities = excludeDeleted(await db.activities.toArray());
            const filtered = allActivities.filter(a => {
                if (!a.startDate || !a.endDate) return false;
                if (this.currentFilter === 'active') return todayStr >= a.startDate && todayStr <= a.endDate;
                if (this.currentFilter === 'past') return todayStr > a.endDate;
                if (this.currentFilter === 'upcoming') return todayStr < a.startDate;
                return false;
            });

            // Apply period/class filter
            let activities = filtered;
            const headerPeriod = document.getElementById('period-select')?.value;
            if (headerPeriod && headerPeriod !== 'all') {
                const allClasses = await db.classes.toArray();
                const matchingClass = allClasses.find(cls =>
                    (cls.periods || []).includes(String(headerPeriod))
                );
                if (matchingClass) {
                    activities = activities.filter(a => a.classId === matchingClass.id);
                }
            }

            if (activities.length === 0) {
                const labels = { active: 'active', past: 'past', upcoming: 'upcoming' };
                container.innerHTML = `<p style="color: var(--color-text-tertiary); font-style: italic;">No ${labels[this.currentFilter] || ''} assignments right now.</p>`;
                return;
            }

            // Preload shared data
            const allClasses = await db.classes.toArray();
            const classMap = new Map(allClasses.map(c => [c.id, c]));
            const allCheckpoints = await db.checkpoints.toArray();
            const allCompletions = await db.checkpointCompletions.toArray();
            const allTeams = excludeDeleted(await db.teams.toArray());
            const allTeamMembers = await db.teamMembers.toArray();
            const allStudents = excludeDeleted(await db.students.toArray()).filter(s => (s.status || 'active') === 'active');
            const studentMap = new Map(allStudents.map(s => [s.id, s]));
            const allEnrollments = await db.enrollments.toArray();
            const periodMap = await db.settings.get('period-year-map');
            const classPeriodsMap = periodMap?.value || {};

            // Sort by class then name
            activities.sort((a, b) => {
                const classA = classMap.get(a.classId)?.name || '';
                const classB = classMap.get(b.classId)?.name || '';
                if (classA !== classB) return classA.localeCompare(classB);
                return (a.name || '').localeCompare(b.name || '');
            });

            const isUpcoming = this.currentFilter === 'upcoming';
            const isPast = this.currentFilter === 'past';
            let html = '';

            for (const activity of activities) {
                const cls = classMap.get(activity.classId);
                const className = cls ? escapeHtml(cls.name) : 'Unknown Class';
                const activityId = activity.id;

                // Day progress bar logic
                let dayPercent, dayLabel, dayBarColor;

                if (isPast) {
                    dayPercent = 100;
                    dayLabel = 'Complete';
                    dayBarColor = 'var(--color-success)';
                } else if (isUpcoming) {
                    dayPercent = 0;
                    const startParts = activity.startDate.split('-');
                    const startDate = new Date(startParts[0], startParts[1] - 1, startParts[2]);
                    const formatted = startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                    dayLabel = `Starts ${formatted}`;
                    dayBarColor = 'var(--color-text-tertiary)';
                } else {
                    const dayPos = getSchoolDayPosition(todayStr, activity.startDate, activity.endDate, niDays);
                    dayPercent = dayPos ? Math.round((dayPos.currentDay / dayPos.totalDays) * 100) : 0;
                    dayLabel = dayPos ? `Day ${dayPos.currentDay} of ${dayPos.totalDays}` : '';
                    dayBarColor = 'var(--color-info)';
                    if (dayPercent > 90) dayBarColor = 'var(--color-error)';
                    else if (dayPercent > 75) dayBarColor = 'var(--color-warning)';
                }

                // Build expand section for active and past (not upcoming)
                let expandSection = '';
                if (!isUpcoming) {
                    const checkpoints = allCheckpoints.filter(cp => cp.activityId === activity.id).sort((a, b) => a.number - b.number);
                    const totalCps = checkpoints.length;

                    const periodsForClass = Object.entries(classPeriodsMap)
                        .filter(([period, cId]) => parseInt(cId) === activity.classId)
                        .map(([period]) => period);

                    const enrolledStudentIds = [...new Set(
                        allEnrollments
                            .filter(e => periodsForClass.includes(String(e.period)) && (!e.schoolYear || e.schoolYear === activeYear))
                            .map(e => e.studentId)
                    )].filter(sid => studentMap.has(sid));

                    const classTeams = allTeams.filter(t => t.classId === activity.classId);
                    const teamsData = [];
                    const studentsOnTeams = new Set();

                    for (const team of classTeams) {
                        const memberIds = allTeamMembers
                            .filter(tm => tm.teamId === team.id)
                            .map(tm => tm.studentId)
                            .filter(sid => enrolledStudentIds.includes(sid) && studentMap.has(sid));

                        if (memberIds.length === 0) continue;
                        memberIds.forEach(sid => studentsOnTeams.add(sid));

                        let teamCompletedCps = 0;
                        const memberProgress = [];

                        for (const sid of memberIds) {
                            const student = studentMap.get(sid);
                            let studentCompleted = 0;
                            for (const cp of checkpoints) {
                                const done = allCompletions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed);
                                if (done) studentCompleted++;
                            }
                            memberProgress.push({ student, completed: studentCompleted });
                        }

                        for (const cp of checkpoints) {
                            const allDone = memberIds.every(sid =>
                                allCompletions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed)
                            );
                            if (allDone) teamCompletedCps++;
                        }

                        memberProgress.sort((a, b) => sortByStudentName(a.student, b.student));
                        teamsData.push({ team, memberIds, teamCompletedCps, memberProgress });
                    }

                    const unaffiliatedIds = enrolledStudentIds.filter(sid => !studentsOnTeams.has(sid));
                    const unaffiliatedProgress = [];
                    for (const sid of unaffiliatedIds) {
                        const student = studentMap.get(sid);
                        if (!student) continue;
                        let studentCompleted = 0;
                        for (const cp of checkpoints) {
                            const done = allCompletions.some(c => c.checkpointId === cp.id && c.studentId === sid && c.completed);
                            if (done) studentCompleted++;
                        }
                        unaffiliatedProgress.push({ student, completed: studentCompleted });
                    }
                    unaffiliatedProgress.sort((a, b) => sortByStudentName(a.student, b.student));

                    expandSection = `
                    <div id="act-assign-expand-${activityId}" style="display: none; margin-top: var(--space-sm); padding-left: 24px;">
                        ${this._renderProgressLevel2(teamsData, unaffiliatedProgress, totalCps, activityId)}
                    </div>`;
                }

                // Chevron + click only for active/past
                const chevronHtml = !isUpcoming
                    ? `<span id="act-assign-chevron-${activityId}" style="font-size: var(--type-label-size); color: var(--color-text-tertiary); transition: transform 0.2s; width: 16px;">▸</span>`
                    : `<span style="width: 16px;"></span>`;

                const clickAttr = !isUpcoming
                    ? `cursor: pointer;" onclick="pages.activities.toggleProgressExpand(${activityId})`
                    : `cursor: default;`;

                html += `
                <div class="card" style="margin-bottom: var(--space-sm); padding: var(--space-sm) var(--space-base);">
                    <div style="display: flex; align-items: center; gap: var(--space-sm); ${clickAttr}">
                        ${chevronHtml}
                        <div style="flex: 1; min-width: 0;">
                            <div style="display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-sm);">
                                <strong style="font-size: var(--font-size-body); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(activity.name)}</strong>
                                <span style="font-size: var(--font-size-body-small); color: var(--color-text-tertiary); white-space: nowrap;">${className}</span>
                            </div>
                            <div style="display: flex; align-items: center; gap: var(--space-sm); margin-top: 4px;">
                                <div style="flex: 1; height: 6px; background: var(--color-background-secondary); border-radius: var(--radius-sm); overflow: hidden;">
                                    <div style="width: ${dayPercent}%; height: 100%; background: ${dayBarColor}; border-radius: var(--radius-sm); transition: width 0.3s;"></div>
                                </div>
                                <span style="font-size: var(--type-label-size); color: var(--color-text-tertiary); white-space: nowrap;">${dayLabel}</span>
                            </div>
                        </div>
                    </div>
                    ${expandSection}
                </div>`;
            }

            container.innerHTML = html;

        } catch (err) {
            console.error('Error loading assignment progress cards:', err);
            container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">Could not load assignment progress.</p>';
        }
    },

    _renderProgressLevel2: function(teamsData, unaffiliatedProgress, totalCps, activityId) {
        let html = '';

        for (const td of teamsData) {
            const teamPercent = totalCps > 0 ? Math.round((td.teamCompletedCps / totalCps) * 100) : 0;
            const teamId = td.team.id;

            html += `
            <div style="margin-bottom: var(--space-xs);">
                <div style="display: flex; align-items: center; gap: var(--space-sm); cursor: pointer; padding: 4px 0;"
                      onclick="pages.activities.toggleProgressTeamExpand(${activityId}, ${teamId})">
                    <span id="act-team-chevron-${activityId}-${teamId}" style="font-size: var(--type-label-size); color: var(--color-text-tertiary); width: 14px;">▸</span>
                    <span style="font-size: var(--font-size-body-small); font-weight: 500; min-width: 80px;">${escapeHtml(td.team.name)}</span>
                    <div style="flex: 1; height: 5px; background: var(--color-background-secondary); border-radius: var(--radius-sm); overflow: hidden;">
                        <div style="width: ${teamPercent}%; height: 100%; background: var(--color-primary); border-radius: var(--radius-sm);"></div>
                    </div>
                    <span style="font-size: var(--type-label-size); color: var(--color-text-tertiary); white-space: nowrap;">${td.teamCompletedCps}/${totalCps}</span>
                </div>

                <div id="act-team-expand-${activityId}-${teamId}" style="display: none; padding-left: 22px;">
                    ${td.memberProgress.map(mp => {
                        const pct = totalCps > 0 ? Math.round((mp.completed / totalCps) * 100) : 0;
                        return `
                        <div style="display: flex; align-items: center; gap: var(--space-sm); padding: 2px 0;">
                            <span style="font-size: var(--font-size-body-small); width: 100px; flex-shrink: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(displayName(mp.student))}</span>
                            <div style="flex: 1; height: 4px; background: var(--color-background-secondary); border-radius: var(--radius-sm); overflow: hidden;">
                                <div style="width: ${pct}%; height: 100%; background: var(--color-success); border-radius: var(--radius-sm);"></div>
                            </div>
                            <span style="font-size: var(--type-label-size); color: var(--color-text-tertiary); white-space: nowrap;">${mp.completed}/${totalCps}</span>
                        </div>`;
                    }).join('')}
                </div>
            </div>`;
        }

        if (unaffiliatedProgress.length > 0) {
            html += `<div style="margin-top: var(--space-xs); padding-top: var(--space-xs); border-top: 1px solid var(--color-border);">
                <div style="font-size: var(--font-size-body-small); font-weight: 500; color: var(--color-text-secondary); margin-bottom: 4px;">Individual Students</div>`;

            for (const sp of unaffiliatedProgress) {
                const pct = totalCps > 0 ? Math.round((sp.completed / totalCps) * 100) : 0;
                html += `
                <div style="display: flex; align-items: center; gap: var(--space-sm); padding: 2px 0;">
                    <span style="font-size: var(--font-size-body-small); width: 100px; flex-shrink: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(displayName(sp.student))}</span>
                    <div style="flex: 1; height: 4px; background: var(--color-background-secondary); border-radius: var(--radius-sm); overflow: hidden;">
                        <div style="width: ${pct}%; height: 100%; background: var(--color-success); border-radius: var(--radius-sm);"></div>
                    </div>
                    <span style="font-size: var(--type-label-size); color: var(--color-text-tertiary); white-space: nowrap;">${sp.completed}/${totalCps}</span>
                </div>`;
            }

            html += `</div>`;
        }

        if (html === '') {
            html = '<p style="font-size: var(--font-size-body-small); color: var(--color-text-tertiary); font-style: italic;">No teams or students found for this assignment.</p>';
        }

        return html;
    },

    toggleProgressExpand: function(activityId) {
        const expandEl = document.getElementById(`act-assign-expand-${activityId}`);
        const chevron = document.getElementById(`act-assign-chevron-${activityId}`);
        if (!expandEl) return;
        const isHidden = expandEl.style.display === 'none';
        expandEl.style.display = isHidden ? '' : 'none';
        if (chevron) chevron.textContent = isHidden ? '▼' : '▸';
    },

    toggleProgressSection: function() {
        const cards = document.getElementById('activities-progress-cards');
        const btn = document.getElementById('activities-progress-toggle');
        if (!cards || !btn) return;
        const isHidden = cards.style.display === 'none';
        cards.style.display = isHidden ? '' : 'none';
        btn.textContent = isHidden ? 'Minimize' : 'Expand';
    },

    toggleProgressTeamExpand: function(activityId, teamId) {
        const expandEl = document.getElementById(`act-team-expand-${activityId}-${teamId}`);
        const chevron = document.getElementById(`act-team-chevron-${activityId}-${teamId}`);
        if (!expandEl) return;
        const isHidden = expandEl.style.display === 'none';
        expandEl.style.display = isHidden ? '' : 'none';
        if (chevron) chevron.textContent = isHidden ? '▼' : '▸';
    },
    
    // i396: show or hide the card's Behind list choice
    toggleBehindMode: function(id) {
        const row = document.getElementById(`behind-mode-row-${id}`);
        if (row) row.style.display = row.style.display === 'none' ? 'flex' : 'none';
    },

    // i396: save one assignment's Behind list choice ('auto' | 'always' | 'off'); the sync hooks stamp
    // updatedAt and mark the data for upload
    setBehindListMode: async function(id, mode) {
        if (!behindList.MODES.includes(mode)) return;
        try {
            const activity = await db.activities.get(id);
            if (!activity || activity.deletedAt) return;
            await db.activities.update(id, { behindListMode: mode });
            await logAction('update', 'activity', id, `Behind list: ${behindList.MODE_LABELS[mode]}`);
            behindList.pushMissingPlan('assignment-save');   // i435: quiet; the save never waits for it
            ui.showToast(`Behind list for "${activity.name}": ${behindList.MODE_LABELS[mode]}`, 'success');
            this.render();
        } catch (error) {
            console.error('Error saving the Behind list choice:', error);
            ui.showToast("Couldn't save the Behind list choice", 'error');
        }
    },

    deleteActivity: async function(id) {
        try {
            const activity = await db.activities.get(id);
            if (!activity) return;
            // 3-15 (X16): ask first; Undo and Settings → Deleted Items still bring it back
            if (!confirm(`Delete the assignment "${activity.name}"? Undo appears for a few seconds, and Settings → Deleted Items can restore it later.`)) return;

            await db.activities.update(id, { deletedAt: new Date().toISOString() });
            driveSync.markDirty(); await logAction('delete', 'activity', id, `Deleted assignment ${id}`);
            behindList.pushMissingPlan('assignment-save');   // i435: quiet; the save never waits for it
            this.render();

            ui.showUndoToast(`Assignment "${activity.name}" deleted`, async () => {
                await db.activities.update(id, { deletedAt: null });
                driveSync.markDirty(); await logAction('undo', 'activity', id, `Undid delete of assignment ${id}`);
                behindList.pushMissingPlan('assignment-save');   // i435: quiet; the save never waits for it
                this.render();
            });
        } catch (error) {
            console.error('Error deleting assignment:', error);
            ui.showToast('Failed to delete assignment', 'error');
        }
    },
};

// ----------------------------------------
// ACTIVITY EDIT PAGE
// ----------------------------------------
pages.activityEdit = {
    _data: null,
    _materials: [],
    _formFor: null,      // EP24: the record this form was opened for (set by render)
    _renderToken: 0,     // EP24: lets an older, slower render know it was replaced

    render: async function(activityId) {
        const renderToken = ++this._renderToken;
        this._formFor = null; // EP24: saving is blocked until this render finishes
        if (pages.assignmentEditor) pages.assignmentEditor.returnClassroom();   // B19: its Classroom part comes home first
        this._cpRemovalConfirmed.clear();   // s620 (R5 v2): a confirmation never outlives its form
        this._data = {};
        this._materials = [];
        showGuideImportTag(document.getElementById('fe-guide-version-tag'), null);   // i388: hidden until edit mode fills it

        // Helper: safely set a property on an element by ID (no-op if missing).
        function safeSet(id, prop, val) {
            const el = document.getElementById(id);
            if (el) {
                el[prop] = val;
            } else {
                console.warn(`safeSet: element not found: ${id}`);
            }
        }

        // Helper: hides an element by ID. style.display can't be written as a dotted path.
        function safeHide(id) {
            const el = document.getElementById(id);
            if (el) {
                el.style.display = 'none';
            } else {
                console.warn(`safeHide: element not found: ${id}`);
            }
        }

        // Clears the Classroom section back to "Not linked". Used for create AND edit (plan row 1-11, FF11):
        // before, edit mode kept the previous assignment's course and coursework selected, so Save could
        // link this assignment to the other one's Classroom coursework.
        function resetClassroomSection() {
            safeSet('fe-classroom-course', 'innerHTML', '<option value="">Not linked</option>');
            safeHide('fe-cw-group');
            // Reset all Classroom sub-fields
            safeHide('fe-topic-group');
            safeHide('fe-publish-group');
            safeHide('fe-grade-cat-group');
            safeHide('fe-assignees-group');
            safeHide('fe-materials-group');
            safeSet('fe-classroom-cw', 'innerHTML', '<option value="">Select assignment...</option>');
            safeSet('fe-classroom-topic', 'innerHTML', '<option value="">No topic</option>');
            safeSet('fe-student-checklist', 'innerHTML', '');
            safeSet('fe-materials-list', 'innerHTML', '');
            safeSet('fe-classroom-max-points', 'value', '100');
            // s1010: the Grade Category list is filled per course when a course is chosen
            safeSet('fe-grade-category', 'innerHTML', '<option value="">No category</option>');
            const publishRadio = document.querySelector('input[name="fe-publish-mode"][value="PUBLISHED"]');
            if (publishRadio) publishRadio.checked = true;
            const assigneeRadio = document.querySelector('input[name="fe-assignee-mode"][value="ALL_STUDENTS"]');
            if (assigneeRadio) assigneeRadio.checked = true;
            pages.activityEdit._resetCwState();   // i302: Create/Update buttons and the helper line too
        }

        // Populate class dropdown
        const classes = await db.classes.toArray();
        if (renderToken !== this._renderToken) return; // EP24: a newer open replaced this one
        const classSelect = document.getElementById('fe-class-id');
        classSelect.innerHTML = '<option value="">Select Class...</option>';
        classes.forEach(c => {
            classSelect.innerHTML += `<option value="${c.id}">${escapeHtml(c.name)}</option>`;
        });

        // Populate standards checkboxes
        const standards = await db.standards.toArray();
        if (renderToken !== this._renderToken) return; // EP24
        const standardsDiv = document.getElementById('fe-standards-checkboxes');
        standardsDiv.innerHTML = standards.length === 0 ? '<p class="form-helper">No standards defined</p>' :
            standards.map(s => `<label style="display: block; padding: 2px 0;"><input type="checkbox" value="${s.id}" class="fe-standard-cb"> ${escapeHtml(s.code)} — ${escapeHtml(s.description)}</label>`).join('');

        // Populate skills checkboxes (retired and merged-away skills are hidden, P16 C3)
        const skills = await getVisibleSkills();
        if (renderToken !== this._renderToken) return; // EP24
        const skillsDiv = document.getElementById('fe-skills-checkboxes');
        skillsDiv.innerHTML = skills.length === 0 ? '<p class="form-helper">No skills defined</p>' :
            skills.map(s => `<label style="display: block; padding: 2px 0;"><input type="checkbox" value="${s.id}" class="fe-skill-cb"> ${escapeHtml(s.name)}</label>`).join('');
        this._data.levelSkills = skills;   // i422: names for each checkpoint's level lines

        if (activityId) {
            // --- EDIT MODE ---
            document.getElementById('activity-edit-title').textContent = 'Edit Assignment';
            // Start the Classroom section clean; this assignment's own links load below (FF11)
            resetClassroomSection();
            const activity = await db.activities.get(activityId);
            if (renderToken !== this._renderToken) return; // EP24
            if (!activity) { router.navigate('activities'); return; }
            this._data.activity = activity;

            // Populate fields
            document.getElementById('fe-name').value = activity.name || '';
            document.getElementById('fe-description').value = activity.description || '';
            document.getElementById('fe-class-id').value = activity.classId || '';
            document.getElementById('fe-start-date').value = activity.startDate || '';
            document.getElementById('fe-end-date').value = activity.endDate || '';
            // Classroom Max Points shows the saved defaultPoints (Save writes it back when she changes it, s1010)
            safeSet('fe-classroom-max-points', 'value', activity.defaultPoints || 100);
            document.getElementById('fe-form-url').value = activity.formUrl || '';
            document.getElementById('fe-form-spreadsheet').value = activity.formSpreadsheetId || '';
            // s1010: the scoring type, rubric and checkpoint-weight fields left the form with the move to
            // skills grading; their stored values (scoringType, rubric, checkpointGradeWeight/Mode) are kept
            // as they are, since Save never writes them.

            // Load checkpoints
            const checkpoints = await db.checkpoints.where('activityId').equals(activityId).toArray();
            if (renderToken !== this._renderToken) return; // EP24
            checkpoints.sort((a, b) => a.number - b.number);
            this._data.checkpoints = checkpoints;
            // s1010: how many completion records each checkpoint has, for the "remove this checkpoint?" question
            this._data.cpCompletionCounts = {};
            const cpIds = checkpoints.map(cp => cp.id);
            if (cpIds.length) {
                const comps = await db.checkpointCompletions.where('checkpointId').anyOf(cpIds).toArray();
                if (renderToken !== this._renderToken) return; // EP24
                for (const c of comps) this._data.cpCompletionCounts[c.checkpointId] = (this._data.cpCompletionCounts[c.checkpointId] || 0) + 1;
            }
            this.renderCheckpoints(checkpoints);

            // Check linked standards
            const linkedStandards = await db.activityStandards.where('activityId').equals(activityId).toArray();
            if (renderToken !== this._renderToken) return; // EP24
            linkedStandards.forEach(ls => {
                const cb = standardsDiv.querySelector(`input[value="${ls.standardId}"]`);
                if (cb) cb.checked = true;
            });

            // Check linked skills. s1010 (i071): the boxes show every skill grading counts for this
            // assignment: its live links, and any skill its skillsAssessed lists without a link (an
            // older edit unticked the link but left the entry, so the grading engine still counted it).
            const linkedSkills = await getLiveSkillLinks(activityId);
            if (renderToken !== this._renderToken) return; // EP24
            linkedSkills.forEach(ls => {
                const cb = skillsDiv.querySelector(`input[value="${ls.skillId}"]`);
                if (cb) cb.checked = true;
            });
            const linkedIds = new Set(linkedSkills.map(ls => String(ls.skillId)));
            const unlinked = [];
            for (const e of (Array.isArray(activity.skillsAssessed) ? activity.skillsAssessed : [])) {
                if (!e || e.skillId == null || linkedIds.has(String(e.skillId))) continue;
                const cb = skillsDiv.querySelector(`input[value="${e.skillId}"]`);
                if (!cb || cb.checked) continue;   // a hidden skill has no box (grading skips it too)
                cb.checked = true;
                unlinked.push(skills.find(s => String(s.id) === String(e.skillId)));
            }
            this._showUnlinkedSkillsNote(unlinked.filter(Boolean));
            this._data.skillsRepair = unlinked.length > 0;

            // Classroom links
            state._classroomLinksTemp = activity.classroomLinks || {};
            state._classroomPendingCreate = {};

            // Load saved materials (Sprint 11.5.3)
            this._materials = activity.materials || [];
            this.renderMaterialsList();

            // Load Student Guide fields (Sprint 17)
            document.getElementById('fe-student-guide-text').value = activity.studentGuideText || '';
            document.getElementById('fe-site-page-url').value = activity.sitePageUrl || '';
            this._resourceLinks = activity.resourceLinks || [];
            this.renderResourceLinks();

            // Load Activity Guide fields
            document.getElementById('fe-unit').value = activity.unit || '';
            document.getElementById('fe-lesson').value = activity.lesson || '';
            document.getElementById('fe-activity-type').value = activity.activityType || '';
            document.getElementById('fe-phase').value = activity.phase || '';
            document.getElementById('fe-scaffolding').value = activity.scaffoldingLevel || '';
            document.getElementById('fe-class-periods').value = activity.classPeriods || '';
            // i396: the Behind list choice (missing = Automatic)
            const blm = document.getElementById('fe-behind-list-mode');
            if (blm) blm.value = behindList.modeOf(activity);

            this._learningGoals = activity.learningGoals || [];
            this.renderLearningGoals();
            this._fusionGoals = activity.fusionGoals || [];
            this.renderFusionGoals();

            this._requiredTools = activity.requiredTools || [];
            this.renderRequiredTools();
            this._requiredMaterials = activity.requiredMaterials || [];
            this.renderRequiredMaterials();

            document.getElementById('fe-slides-url').value = activity.slidesUrl || '';
            this._instructionSteps = activity.instructionSteps || [];
            this.renderInstructionSteps();

            document.getElementById('fe-get-ready-time').value = activity.getReadyTime || '';
            this._getReadyTasks = activity.getReadyTasks || [];
            this.renderGetReadyTasks();
            document.getElementById('fe-get-ready-role-tasks').value = activity.getReadyRoleTasks || '';

            this._conclusionQuestions = activity.conclusionQuestions || [];
            this.renderConclusionQuestions();
            document.getElementById('fe-conclusion-method').value = activity.conclusionSubmissionMethod || '';
            this._assessmentQuestions = activity.assessmentQuestions || [];
            this.renderAssessmentQuestions();

            this._documentationChecklist = activity.documentationChecklist || [];
            this.renderDocumentationChecklist();

            this._appendixItems = activity.appendixItems || [];
            this.renderAppendixItems();

            // Contract Brief fields
            document.getElementById('fe-contract-code').value = activity.contractCode || '';
            document.getElementById('fe-contract-client').value = activity.contractBrief?.clientName || '';
            document.getElementById('fe-contract-problem').value = activity.contractBrief?.problemStatement || '';
            // A guide can store these as plain text instead of a list; show it as one item instead of crashing (X36, plan row 1-12)
            const asList = v => Array.isArray(v) ? v : (v == null || v === '' ? [] : [String(v)]);
            this._contractConstraints = asList(activity.contractBrief?.constraints);
            this.renderContractConstraints();
            this._contractDeliverables = asList(activity.contractBrief?.deliverables);
            this.renderContractDeliverables();

            // Certifications
            this._certsRequired = activity.certificationsRequired || [];
            this.renderCertsRequired();
            this._certsAvailable = activity.certificationsAvailable || [];
            this.renderCertsAvailable();

            // Portfolio Prompts
            this._portfolioPrompts = activity.portfolioPrompts || [];
            this.renderPortfolioPrompts();

            // Pacing Milestones
            document.getElementById('fe-pacing-ahead').value = activity.pacingMilestones?.ahead || '';
            document.getElementById('fe-pacing-on-time').value = activity.pacingMilestones?.onTime || '';
            document.getElementById('fe-pacing-behind').value = activity.pacingMilestones?.behind || '';

            // WebXam Coverage
            this._webxamCoverage = activity.webxamCoverage || [];
            this.renderWebxamCoverage();

            // i388: the imported guide's version and date, and whether students have it (teacher-only)
            showGuideImportTag(document.getElementById('fe-guide-version-tag'), activity);

            // Hub sync status
            const syncStatusEl = document.getElementById('hub-sync-status');
            if (syncStatusEl) {
                // B2W (i615): in the beta a stored time came with the copy of her live app, and says so
                syncStatusEl.textContent = activity.lastHubSync
                    ? (betaCopy.isBeta() ? 'Last synced in your live app: ' : 'Last synced: ') + new Date(activity.lastHubSync).toLocaleString()
                    : 'Not synced yet';
            }
            if (activity.lastHubSync) {
                pages.activityEdit.updateWidgetUrls();
            }

            // Update section summaries
            this.updateAllSummaries();

        } else {
            // --- CREATE MODE ---
            document.getElementById('activity-edit-title').textContent = 'Create Assignment';
            this._data.activity = null;

            // Helper: sets a property on an element by ID, logs a warning if the element is missing.
            // Prevents one missing ID from silently aborting the rest of the reset block.
            function safeSet(id, prop, val) {
                const el = document.getElementById(id);
                if (el) {
                    el[prop] = val;
                } else {
                    console.warn(`safeSet: element not found: ${id}`);
                }
            }

            // Helper: hides an element by ID. Separate from safeSet because
            // style.display can't be written as a dotted property path.
            function safeHide(id) {
                const el = document.getElementById(id);
                if (el) {
                    el.style.display = 'none';
                } else {
                    console.warn(`safeHide: element not found: ${id}`);
                }
            }

            // Clear all fields
            safeSet('fe-name', 'value', '');
            safeSet('fe-description', 'value', '');
            safeSet('fe-class-id', 'value', '');
            safeSet('fe-start-date', 'value', '');
            safeSet('fe-end-date', 'value', '');
            safeSet('fe-form-url', 'value', '');
            safeSet('fe-form-spreadsheet', 'value', '');
            safeSet('fe-checkpoints-list', 'innerHTML', '');
            this._data.cpCompletionCounts = {};
            this._showUnlinkedSkillsNote([]);

            state._classroomLinksTemp = {};
            state._classroomPendingCreate = {};
            this._data.checkpoints = [];
            this._materials = [];
            this._resourceLinks = [];
            safeSet('fe-student-guide-text', 'value', '');
            safeSet('fe-site-page-url', 'value', '');
            document.getElementById('fe-resource-links-list').innerHTML = '';
            safeSet('hub-sync-status', 'textContent', 'Not synced yet');

            // Reset Activity Guide fields
            safeSet('fe-unit', 'value', '');
            safeSet('fe-lesson', 'value', '');
            safeSet('fe-activity-type', 'value', '');
            safeSet('fe-phase', 'value', '');
            safeSet('fe-scaffolding', 'value', '');
            safeSet('fe-class-periods', 'value', '');
            safeSet('fe-behind-list-mode', 'value', 'auto');   // i396

            this._learningGoals = [];
            document.getElementById('fe-learning-goals-list').innerHTML = '';
            this._fusionGoals = [];
            document.getElementById('fe-fusion-goals-list').innerHTML = '';

            this._requiredTools = [];
            document.getElementById('fe-required-tools-list').innerHTML = '';
            this._requiredMaterials = [];
            document.getElementById('fe-required-materials-list').innerHTML = '';

            safeSet('fe-slides-url', 'value', '');
            this._instructionSteps = [];
            document.getElementById('fe-instruction-steps-list').innerHTML = '';

            safeSet('fe-get-ready-time', 'value', '');
            this._getReadyTasks = [];
            document.getElementById('fe-get-ready-tasks-list').innerHTML = '';
            safeSet('fe-get-ready-role-tasks', 'value', '');

            this._conclusionQuestions = [];
            document.getElementById('fe-conclusion-questions-list').innerHTML = '';
            safeSet('fe-conclusion-method', 'value', '');
            this._assessmentQuestions = [];
            document.getElementById('fe-assessment-questions-list').innerHTML = '';

            this._documentationChecklist = [];
            document.getElementById('fe-documentation-checklist-list').innerHTML = '';

            this._appendixItems = [];
            document.getElementById('fe-appendix-items-list').innerHTML = '';

            // Reset Contract Brief fields
            safeSet('fe-contract-code', 'value', '');
            safeSet('fe-contract-client', 'value', '');
            safeSet('fe-contract-problem', 'value', '');
            this._contractConstraints = [];
            document.getElementById('fe-contract-constraints-list').innerHTML = '';
            this._contractDeliverables = [];
            document.getElementById('fe-contract-deliverables-list').innerHTML = '';

            // Reset Certifications
            this._certsRequired = [];
            document.getElementById('fe-certs-required-list').innerHTML = '';
            this._certsAvailable = [];
            document.getElementById('fe-certs-available-list').innerHTML = '';

            // Reset Portfolio Prompts
            this._portfolioPrompts = [];
            document.getElementById('fe-portfolio-prompts-list').innerHTML = '';

            // Reset Pacing Milestones
            safeSet('fe-pacing-ahead', 'value', '');
            safeSet('fe-pacing-on-time', 'value', '');
            safeSet('fe-pacing-behind', 'value', '');

            // Reset WebXam Coverage
            this._webxamCoverage = [];
            document.getElementById('fe-webxam-coverage-list').innerHTML = '';

            // Uncheck all standards/skills
            standardsDiv.querySelectorAll('input').forEach(cb => cb.checked = false);
            skillsDiv.querySelectorAll('input').forEach(cb => cb.checked = false);

            // Reset Classroom section
            resetClassroomSection();
            this.updateAllSummaries();
        }

        // Collapse all sections except Basic Info
        document.querySelectorAll('.edit-section').forEach(section => {
            if (section.id === 'edit-section-basic') {
                section.classList.add('edit-section--open');
                section.querySelector('.edit-section__body').style.display = '';
            } else if (section.style.display !== 'none') {
                section.classList.remove('edit-section--open');
                section.querySelector('.edit-section__body').style.display = 'none';
            }
        });

        // EP24: if a newer open replaced this one while it loaded, the screen may be mixed. Block saving.
        if (renderToken !== this._renderToken) {
            this._formFor = null;
            return;
        }
        // i123: remember what each field showed, so Save keeps whatever she didn't change
        this._trackLoaded(activityId ? this._data.activity : null);
        // EP24: create vs edit is decided here, and the form remembers exactly which record it shows.
        // s370: the skills ticked when it opened (Save writes skillsAssessed only if these change), and,
        // in edit mode, the record's updatedAt (Save asks first if a sync changed it after that)
        const openedSkillIds = Array.from(document.querySelectorAll('.fe-skill-cb:checked')).map(cb => parseInt(cb.value));
        // s1010: Max Points as it opened (Save writes defaultPoints only when she changed it)
        const maxPtsEl = document.getElementById('fe-classroom-max-points');
        const openedMaxPoints = maxPtsEl ? maxPtsEl.value : null;
        this._formFor = activityId
            ? { mode: 'edit', id: this._data.activity.id, name: this._data.activity.name, contractCode: this._data.activity.contractCode || null, updatedAt: this._data.activity.updatedAt || null, tickedSkills: openedSkillIds, maxPoints: openedMaxPoints, skillsRepair: !!this._data.skillsRepair }
            : { mode: 'create', tickedSkills: openedSkillIds, maxPoints: openedMaxPoints };

        // If editing and has Classroom links, auto-expand that section
        if (activityId) {
            const activity = this._data.activity;
            if (activity.classroomLinks && Object.keys(activity.classroomLinks).length > 0) {
                this.expandSection('classroom');
            }
        }
    },

    toggleSection: function(sectionName) {
        const section = document.getElementById('edit-section-' + sectionName);
        if (!section) return;
        const body = section.querySelector('.edit-section__body');
        const isOpen = section.classList.contains('edit-section--open');

        if (isOpen) {
            section.classList.remove('edit-section--open');
            body.style.display = 'none';
        } else {
            section.classList.add('edit-section--open');
            body.style.display = '';
        }
    },

    expandSection: function(sectionName) {
        const section = document.getElementById('edit-section-' + sectionName);
        if (!section) return;
        section.classList.add('edit-section--open');
        section.querySelector('.edit-section__body').style.display = '';
    },

    updateAllSummaries: function() {
        // s1010: the Dates section's summary (it named a scoring type and points the form no longer has)
        const endDate = document.getElementById('fe-end-date')?.value || '';
        const datesSummary = document.getElementById('edit-summary-scoring');
        if (datesSummary) datesSummary.textContent = endDate ? `Due ${endDate}` : 'Not configured';

        const cpCount = document.getElementById('fe-checkpoints-list')?.children.length || 0;
        const cpSummary = document.getElementById('edit-summary-checkpoints');
        if (cpSummary) cpSummary.textContent =
            cpCount > 0 ? `${cpCount} checkpoint${cpCount !== 1 ? 's' : ''}` : 'No checkpoints';

        const linkCount = Object.keys(state._classroomLinksTemp || {}).length;
        const pendingCount = Object.keys(state._classroomPendingCreate || {}).length;
        if (linkCount > 0 || pendingCount > 0) {
            document.getElementById('edit-summary-classroom').textContent = `Linked to ${linkCount + pendingCount} course${(linkCount + pendingCount) !== 1 ? 's' : ''}`;
        } else {
            document.getElementById('edit-summary-classroom').textContent = 'Not linked';
        }

        const skillCount = document.querySelectorAll('.fe-skill-cb:checked').length;
        const standardCount = document.querySelectorAll('.fe-standard-cb:checked').length;
        const parts = [];
        if (skillCount > 0) parts.push(`${skillCount} skill${skillCount !== 1 ? 's' : ''}`);
        if (standardCount > 0) parts.push(`${standardCount} standard${standardCount !== 1 ? 's' : ''}`);
        document.getElementById('edit-summary-skills').textContent = parts.length > 0 ? parts.join(', ') : 'None linked';

        // Activity Guide summary
        const guideParts = [];
        const goalCount = (this._learningGoals || []).length;
        if (goalCount > 0) guideParts.push(`${goalCount} goal${goalCount !== 1 ? 's' : ''}`);
        const matCount = (this._requiredMaterials || []).length + (this._requiredTools || []).length;
        if (matCount > 0) guideParts.push(`${matCount} material${matCount !== 1 ? 's' : ''}`);
        const aqCount = (this._assessmentQuestions || []).length;
        if (aqCount > 0) guideParts.push(`${aqCount} assessment Q${aqCount !== 1 ? 's' : ''}`);
        const apxCount = (this._appendixItems || []).length;
        if (apxCount > 0) guideParts.push(`${apxCount} appendix`);
        document.getElementById('edit-summary-student-guide').textContent =
            guideParts.length > 0 ? guideParts.join(', ') : 'Not configured';
    },

    // Max Points (in the Classroom section) is the assignment's defaultPoints: Save writes it when she
    // changes it (s1010; before, it went to a Total Points box the form no longer has, and was lost).
    // Kept as a method so the unsaved-changes guard marks the form changed when she types here.
    syncMaxPointsToPoints: function() {
        this.updateAllSummaries();
    },

    // s1010: Max Points → defaultPoints. { value } to write, {} to leave the stored value, { error }.
    _maxPointsToSave: function(formFor) {
        const el = document.getElementById('fe-classroom-max-points');
        if (!el || !formFor || el.value === formFor.maxPoints) return {};
        const raw = el.value.trim();
        const n = Number(raw);
        if (raw === '' || !Number.isFinite(n) || n <= 0) return { error: 'Max Points must be a number above 0.' };
        return { value: Math.round(n * 100) / 100 };
    },

    // s1010 (i071): skills ticked here because skillsAssessed lists them, though they had no link
    _showUnlinkedSkillsNote: function(skills) {
        const box = document.getElementById('fe-skills-checkboxes');
        if (!box) return;
        let note = document.getElementById('fe-skills-unlinked-note');
        if (!skills.length) { if (note) note.remove(); return; }
        if (!note) {
            note = document.createElement('p');
            note.id = 'fe-skills-unlinked-note';
            note.className = 'form-helper';
            note.style.color = 'var(--color-warning)';
            box.parentNode.insertBefore(note, box.nextSibling);
        }
        const names = skills.map(s => s.name).join(', ');
        note.textContent = `Ticked because the contract guide lists ${skills.length === 1 ? 'it' : 'them'}, though ${skills.length === 1 ? 'it wasn\'t' : 'they weren\'t'} linked: ${names}. Grading already counts ${skills.length === 1 ? 'it' : 'them'}. Save links ${skills.length === 1 ? 'it' : 'them'}; untick to remove.`;
    },

    renderCheckpoints: function(checkpoints) {
        const list = document.getElementById('fe-checkpoints-list');
        list.innerHTML = '';
        (checkpoints || []).forEach((cp, idx) => {
            this.addCheckpointRow(cp, idx);
        });
    },

    addCheckpoint: function() {
        const list = document.getElementById('fe-checkpoints-list');
        if (!list) return;
        const nextNum = list.children.length + 1;
        this.addCheckpointRow({ number: nextNum, title: '', description: '', suggestedDate: '' });
        this.updateAllSummaries();
    },

    // s1010: the ✕ on a checkpoint. A saved checkpoint asks first (saying how many completion records
    // it has); a new row that was never saved goes at once. Nothing is deleted until Save.
    confirmRemoveCheckpoint: function(btn) {
        const row = btn && btn.closest ? btn.closest('.fe-checkpoint-row') : null;
        if (!row) return;
        const cpId = parseInt(row.dataset.cpId);
        if (cpId) {
            const rows = Array.from(document.querySelectorAll('.fe-checkpoint-row'));
            const num = rows.indexOf(row) + 1;
            const title = (row.querySelector('.fe-cp-title')?.value || '').trim();
            const n = ((this._data && this._data.cpCompletionCounts) || {})[cpId] || 0;
            // META, Dec 10 (with i233's deletion sync, #135): the records go too, on both devices
            const records = n === 0 ? 'No students have completion records on it.'
                : `Removing this checkpoint deletes its ${n} completion record${n === 1 ? '' : 's'} on both devices. This can't be undone.`;
            if (!confirm(`Remove checkpoint ${num}${title ? ` ("${title}")` : ''}?\n\n${records}\n\nOK takes it off this form; it's deleted when you Save. Cancel keeps it.`)) return;
            // R8: with records, her OK is what lets the deletion sync (#135, s620) remove them on Save
            if (n > 0 && typeof this.noteCheckpointRemovalConfirmed === 'function') this.noteCheckpointRemovalConfirmed(cpId);
        }
        row.remove();
        this.renumberCheckpoints();
        if (typeof guards !== 'undefined') guards.markDirty('page-activity-edit');
    },

    addCheckpointRow: function(cp, idx) {
        const list = document.getElementById('fe-checkpoints-list');
        const row = document.createElement('div');
        row.className = 'fe-checkpoint-row';
        row.style.cssText = 'border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-sm); margin-bottom: var(--space-sm);';
        row.dataset.cpId = cp.id || '';

        const qaPairsHtml = (cp.questions || []).map(qa => `
            <div class="checkpoint-qa-row" style="display: grid; grid-template-columns: 1fr 1fr auto; gap: var(--space-xs); margin-top: var(--space-xs); align-items: start;">
                <input type="text" class="form-input cp-question" placeholder="Teacher asks/checks..." value="${escapeHtml(qa.question || '')}" style="font-size: var(--font-size-body-small);">
                <input type="text" class="form-input cp-expected-response" placeholder="Student should answer/demo..." value="${escapeHtml(qa.expectedResponse || '')}" style="font-size: var(--font-size-body-small);">
                <button type="button" class="btn--icon" onclick="this.parentElement.remove()" style="color: var(--color-error); font-size: var(--type-body-size); padding: 4px;">✕</button>
            </div>
        `).join('');

        row.innerHTML = `
            <div style="display: flex; gap: var(--space-sm); align-items: center; margin-bottom: var(--space-xs);">
                <strong style="min-width: 20px;">#${cp.number || (list.children.length + 1)}</strong>
                <input type="text" class="form-input fe-cp-title" value="${escapeHtml(cp.title || '')}" placeholder="Checkpoint title" style="flex: 1;">
                <button type="button" class="btn btn--secondary fe-cp-remove" style="min-width: 44px; min-height: 44px; padding: 4px 8px;" aria-label="Remove this checkpoint" onclick="pages.activityEdit.confirmRemoveCheckpoint(this)">✕</button>
            </div>
            <div style="display: flex; gap: var(--space-sm); margin-bottom: var(--space-xs);">
                <input type="text" class="form-input fe-cp-desc" value="${escapeHtml(cp.description || '')}" placeholder="Description (optional)" style="flex: 1;">
                <input type="date" class="form-input fe-cp-date" value="${cp.suggestedDate || ''}" style="width: 150px;">
            </div>
            <div style="margin-bottom: var(--space-xs);">
                <input type="text" class="form-input fe-cp-milestone" value="${escapeHtml(cp.milestone || '')}" placeholder="Milestone — what this checkpoint means for students (student-facing)" style="font-size: var(--font-size-body-small);">
            </div>
            <div style="margin-bottom: var(--space-xs);">
                <textarea class="form-input fe-cp-lookfor" rows="2" placeholder="Teacher Notes — what to look for when checking this CP (not visible to students)" style="font-size: var(--font-size-body-small);">${escapeHtml(cp.lookFor || '')}</textarea>
            </div>
            <div class="fe-cp-qa-container">${qaPairsHtml}</div>
            <button type="button" class="btn btn--secondary" style="margin-top: var(--space-xs); font-size: var(--font-size-body-small); padding: 4px 8px;" onclick="pages.activityEdit.addQAPair(this.previousElementSibling)">+ Add Q&A Pair</button>
            ${cp.id ? this._levelLinesHtml(cp, row) : ''}
        `;
        // i422: the boxes get their text here, not in the HTML, so a box left alone reads back exactly as stored
        (row._feLevelLines || []).forEach((s, k) => {
            const box = row.querySelector(`.fe-cp-skill-levels[data-key="${k}"]`);
            if (!box || !s.entry || !s.entry.levels) return;
            box.querySelectorAll('.fe-cp-level').forEach(el => {
                const text = s.entry.levels[el.dataset.level];
                if (text != null) el.value = String(text);
            });
        });
        list.appendChild(row);
    },

    // i422 (her point 2): a saved checkpoint's own level lines per skill, teacher-only, closed by default.
    // Lists every skill the checkpoint rates (its skillsAssessable, the skills Mark Checkpoints lists), then
    // any skill with stored lines that it doesn't rate. Four boxes per skill; an empty box shows the
    // contract line it falls back to. Which skills a checkpoint rates is still set by re-import.
    _levelLinesHtml: function(cp, row) {
        const skills = (this._data && this._data.levelSkills) || [];
        const byId = new Map(skills.map(s => [s.id, s]));
        const stored = Array.isArray(cp.skillLevels) ? cp.skillLevels : [];
        const shown = [];
        for (const id of (Array.isArray(cp.skillsAssessable) ? cp.skillsAssessable : [])) {
            const skill = byId.get(id);
            if (!skill || shown.some(s => s.id === id)) continue;   // a hidden skill isn't rated on Mark Checkpoints either
            shown.push({ id, name: skill.name, rated: true, entry: stored.find(e => e && e.skillId === id) || null });
        }
        for (const e of stored) {
            if (!e || shown.some(s => s.id === e.skillId)) continue;
            const skill = byId.get(e.skillId);
            shown.push({ id: e.skillId, name: skill ? skill.name : (e.skillName || 'Unknown skill'), rated: false, entry: e });
        }
        row._feLevelLines = shown;
        const general = (this._data && this._data.activity && this._data.activity.skillsAssessed) || [];
        const withLines = shown.filter(s => s.entry && hasLevelLines(s.entry.levels)).length;
        const body = shown.length === 0
            ? '<p class="form-helper" style="margin: var(--space-xs) 0;">This checkpoint rates no skills. (Which skills it rates comes from the contract guide.)</p>'
            : shown.map((s, k) => {
                const sa = general.find(g => g && g.skillId === s.id);
                return `<div class="fe-cp-skill-levels" data-key="${k}" style="border-top: 1px solid var(--color-border); padding: var(--space-xs) 0;">
                    <div class="fe-cp-skill-name" style="font-weight: 600; font-size: var(--font-size-body-small);">${escapeHtml(s.name)}${s.rated ? '' : ' <span class="fe-cp-not-rated" style="font-weight: 400; color: var(--color-warning);">(not rated at this checkpoint)</span>'}</div>
                    ${LEVEL_LINE_ORDER.map(level => {
                        const line = sa && sa.levels && sa.levels[level] != null && String(sa.levels[level]).trim() !== '' ? String(sa.levels[level]) : '';
                        const placeholder = line ? 'Uses the contract line: ' + line : 'No line';
                        return `<label style="display: grid; grid-template-columns: 32px 1fr; gap: var(--space-xs); align-items: start; margin-top: 4px;">
                            <span title="${level}" style="font-weight: 700; line-height: 44px; text-align: center;">${level.charAt(0)}</span>
                            <textarea class="form-input fe-cp-level" data-level="${level}" rows="2" aria-label="${escapeHtml(s.name)}, ${level}" placeholder="${escapeHtml(placeholder)}" style="min-height: 44px; font-size: var(--font-size-body-small);"></textarea>
                        </label>`;
                    }).join('')}
                </div>`;
            }).join('');
        return `<details class="fe-cp-levels" style="margin-top: var(--space-xs);">
            <summary style="cursor: pointer; min-height: 44px; line-height: 44px; font-size: var(--font-size-body-small); color: var(--color-text-secondary); user-select: none;">Level lines by skill (teacher only)${withLines ? ` · ${withLines} skill${withLines === 1 ? '' : 's'} with lines` : ''}</summary>
            ${body}
        </details>`;
    },

    // i422: a checkpoint row's level-line boxes → its skillLevels. A box left as it opened keeps the stored
    // text exactly; an edited box is trimmed; a skill whose four boxes are empty has no entry. Entries the
    // row doesn't show, and a row without the section, are carried forward unchanged. Returns undefined
    // when there is nothing to write (no stored field and no lines).
    _readLevelLines: function(row, existingCp) {
        const stored = existingCp && Array.isArray(existingCp.skillLevels) ? existingCp.skillLevels : undefined;
        const shown = row._feLevelLines;
        if (!Array.isArray(shown) || !row.querySelector('.fe-cp-levels')) return stored;
        const norm = t => String(t).replace(/\r\n?/g, '\n');
        // The boxes of shown skill k over the record's current levels: unchanged → the same object
        const read = (k, current) => {
            const box = row.querySelector(`.fe-cp-skill-levels[data-key="${k}"]`);
            if (!box) return current;
            const loaded = shown[k].entry && shown[k].entry.levels ? shown[k].entry.levels : {};
            const out = {};
            let changed = false;
            for (const level of LEVEL_LINE_ORDER) {
                const el = box.querySelector(`.fe-cp-level[data-level="${level}"]`);
                const was = current ? current[level] : undefined;
                if (!el || el.value === (loaded[level] != null ? norm(loaded[level]) : '')) {
                    if (was !== undefined) out[level] = was;
                    continue;
                }
                changed = true;
                const text = el.value.trim();
                if (text) out[level] = text;
            }
            return changed ? out : current;
        };
        const result = [];
        const done = new Set();
        for (const e of stored || []) {
            const k = e ? shown.findIndex(s => s.id === e.skillId) : -1;
            if (k === -1 || done.has(k)) { result.push(e); continue; }
            done.add(k);
            const levels = read(k, e.levels);
            if (levels === e.levels) result.push(e);
            else if (hasLevelLines(levels)) result.push({ ...e, levels });
        }
        shown.forEach((s, k) => {
            if (done.has(k)) return;
            const levels = read(k, null);
            if (levels && hasLevelLines(levels)) result.push({ skillId: s.id, skillName: s.name, levels });
        });
        if (stored === undefined && result.length === 0) return undefined;
        return result;
    },

    addQAPair: function(container) {
        const div = document.createElement('div');
        div.className = 'checkpoint-qa-row';
        div.style.cssText = 'display: grid; grid-template-columns: 1fr 1fr auto; gap: var(--space-xs); margin-top: var(--space-xs); align-items: start;';
        div.innerHTML = `
            <input type="text" class="form-input cp-question" placeholder="Teacher asks/checks..." value="" style="font-size: var(--font-size-body-small);">
            <input type="text" class="form-input cp-expected-response" placeholder="Student should answer/demo..." value="" style="font-size: var(--font-size-body-small);">
            <button type="button" class="btn--icon" onclick="this.parentElement.remove()" style="color: var(--color-error); font-size: var(--type-body-size); padding: 4px;">✕</button>
        `;
        container.appendChild(div);
    },

    renumberCheckpoints: function() {
        const rows = document.querySelectorAll('.fe-checkpoint-row');
        rows.forEach((row, i) => {
            const num = row.querySelector('strong');
            if (num) num.textContent = '#' + (i + 1);
        });
        this.updateAllSummaries();
    },

    cancel: function() {
        // 3-15: ask before anything is cleared, so staying keeps the Classroom links and choices
        if (typeof guards !== 'undefined' && !guards.confirmLeave()) return;
        state.editingActivityId = null;
        state._classroomPendingCreate = {};
        state._classroomLinksTemp = {};
        if (this._data?.activity) {
            state.selectedActivity = this._data.activity.id;
            router.navigate('activity-detail');
        } else {
            router.navigate('activities');
        }
    },
    save: async function() {
        const name = document.getElementById('fe-name').value.trim();
        const description = document.getElementById('fe-description').value.trim();
        const classId = parseInt(document.getElementById('fe-class-id').value);
        const startDate = document.getElementById('fe-start-date').value;
        const endDate = document.getElementById('fe-end-date').value;

        if (!name) { ui.showToast('Assignment name is required', 'error'); return; }
        if (!classId) { ui.showToast('Please select a class', 'error'); return; }
        if (!startDate || !endDate) { ui.showToast('Start and end dates are required', 'error'); return; }
        // The Form fields: a Google Forms link, and the responses sheet's id (a pasted link is fine) (3-02).
        // Checked only when new or changed; an unchanged old value saves as it is (B7).
        const storedForForm = (this._formFor && this._formFor.mode === 'edit' && this._formFor.id) ? await db.activities.get(this._formFor.id) : null;
        const formFields = formImport.cleanFormFields(document.getElementById('fe-form-url').value, document.getElementById('fe-form-spreadsheet').value, storedForForm);
        if (formFields.error) { ui.showToast(formFields.error + ' Nothing was saved.', 'error', 8000); return; }
        // s1010: Max Points is saved as the assignment's points (defaultPoints) when she changed it
        const maxPts = this._maxPointsToSave(this._formFor);
        if (maxPts.error) { ui.showToast(maxPts.error + ' Nothing was saved.', 'error', 8000); return; }

        // EP24 guard: write only to the record this form was opened for; never fall back to creating.
        const formFor = this._formFor;
        const formToken = this._renderToken;   // i302: which open of the form this save belongs to
        const blocked = (why) => ui.showToast('Save blocked — nothing was saved. ' + why + ' Close this form and open Full Edit again.', 'error', 10000);
        if (!formFor) { blocked('This form did not finish loading.'); return; }
        if (formFor.mode === 'edit') {
            if (!formFor.id) { blocked('The form lost track of which assignment it is editing.'); return; }
            const target = await db.activities.get(formFor.id);
            if (!target || target.name !== formFor.name || (target.contractCode || null) !== formFor.contractCode) {
                console.error('EP24 save blocked: record missing or changed', { formFor, target });
                blocked('The assignment on file no longer matches what this form loaded.');
                return;
            }
            const targetCpIds = new Set((await db.checkpoints.where('activityId').equals(formFor.id).toArray()).map(cp => cp.id));
            const foreignRow = Array.from(document.querySelectorAll('.fe-checkpoint-row'))
                .some(row => { const cpId = parseInt(row.dataset.cpId); return cpId && !targetCpIds.has(cpId); });
            if (foreignRow) {
                console.error('EP24 save blocked: checkpoint rows belong to another assignment', { formFor });
                blocked('The checkpoints on screen belong to a different assignment.');
                return;
            }
            // s370: a Drive pull (or another screen) changed this assignment after the form opened: ask first
            if (this._newerThanOpened(target.updatedAt, formFor.updatedAt)
                && !confirm('This assignment was changed after you opened it (a sync from your other device, or another screen). Save your changes over it?\n\nOK saves. Cancel saves nothing and keeps this form open.')) {
                ui.showToast('Not saved. Your changes are still on screen.', 'info', 8000);
                return;
            }
        } else if (formFor.mode !== 'create') {
            blocked('Unknown form mode.');
            return;
        }
        try {
            // i123: the record as it is now (a sync may have changed it since the form opened)
            const storedNow = formFor.mode === 'edit' ? await db.activities.get(formFor.id) : null;
            const activityData = {
                name,
                description,
                classId,
                startDate,
                endDate,
                status: 'active',
                scoringType: 'mastery',
                formUrl: formFields.formUrl,
                formSpreadsheetId: formFields.formSpreadsheetId,
                classroomLinks: (() => {
                    // i302: a copy (the stored links are never changed in place). "Not linked" chosen for a
                    // course removes its link; the course on screen keeps the assignment picked from a list
                    // this open of the form loaded for it, never one left on screen from another assignment.
                    const links = { ...(state._classroomLinksTemp || {}) };
                    for (const c of this._unlinkCourses || []) delete links[c];
                    const courseId = document.getElementById('fe-classroom-course').value;
                    const cwSelect = document.getElementById('fe-classroom-cw');
                    const cwId = cwSelect.value;
                    if (courseId && cwId && cwId !== 'PENDING_CREATE' && cwSelect.dataset.loadedFor === courseId + '|' + formToken) {
                        links[courseId] = cwId;
                    }
                    return Object.keys(links).length > 0 ? links : null;
            })(),
            materials: this._materials || [],
            studentGuideText: document.getElementById('fe-student-guide-text').value.trim() || null,
            sitePageUrl: document.getElementById('fe-site-page-url').value.trim() || null,
            resourceLinks: this._resourceLinks || [],

            // Activity Guide — Classification
            unit: document.getElementById('fe-unit').value.trim() || null,
            lesson: document.getElementById('fe-lesson').value.trim() || null,
            activityType: document.getElementById('fe-activity-type').value || null,
            phase: document.getElementById('fe-phase').value || null,
            scaffoldingLevel: document.getElementById('fe-scaffolding').value || null,
            classPeriods: document.getElementById('fe-class-periods').value.trim() || null,

            // Activity Guide — Learning Goals
            learningGoals: this._learningGoals || [],
            fusionGoals: this._fusionGoals || [],

            // Activity Guide — Materials & Tools
            requiredTools: this._requiredTools || [],
            requiredMaterials: this._requiredMaterials || [],

            // Activity Guide — Student Instructions
            slidesUrl: document.getElementById('fe-slides-url').value.trim() || null,
            instructionSteps: this._instructionSteps || [],

            // Activity Guide — Get Ready
            getReadyTime: document.getElementById('fe-get-ready-time').value.trim() || null,
            getReadyTasks: this._getReadyTasks || [],
            getReadyRoleTasks: document.getElementById('fe-get-ready-role-tasks').value.trim() || null,

            // Activity Guide — Conclusion & Assessment
            conclusionQuestions: this._conclusionQuestions || [],
            conclusionSubmissionMethod: document.getElementById('fe-conclusion-method').value.trim() || null,
            assessmentQuestions: this._assessmentQuestions || [],

            // Activity Guide — Submission
            documentationChecklist: this._documentationChecklist || [],

            // Activity Guide — Appendix
            appendixItems: this._appendixItems || [],

            // Activity Guide — Contract Brief
            contractCode: document.getElementById('fe-contract-code').value.trim() || null,
            contractBrief: {
                clientName: document.getElementById('fe-contract-client').value.trim() || '',
                problemStatement: document.getElementById('fe-contract-problem').value.trim() || '',
                constraints: this._contractConstraints || [],
                deliverables: this._contractDeliverables || [],
            },

            // Activity Guide — Certifications
            certificationsRequired: this._certsRequired || [],
            certificationsAvailable: this._certsAvailable || [],

            // Activity Guide — Portfolio Prompts
            portfolioPrompts: this._portfolioPrompts || [],

            // Activity Guide — Pacing Milestones (teacher-facing)
            pacingMilestones: {
                ahead: document.getElementById('fe-pacing-ahead').value.trim() || '',
                onTime: document.getElementById('fe-pacing-on-time').value.trim() || '',
                behind: document.getElementById('fe-pacing-behind').value.trim() || '',
            },

            // Activity Guide — WebXam Coverage (teacher-facing)
            webxamCoverage: this._webxamCoverage || [],
        };

            // i123: fields she didn't change keep their stored value exactly (objects, numbers, values
            // not in a dropdown, keys the form doesn't show)
            if (storedNow) this._keepUnchanged(activityData, storedNow);
            if (maxPts.value !== undefined) activityData.defaultPoints = maxPts.value;   // s1010
            // i396: the Behind list choice. Written only when it isn't Automatic or the record already has one
            // (an assignment never switched keeps no field at all; missing means Automatic).
            const blmEl = document.getElementById('fe-behind-list-mode');
            const blmValue = blmEl && behindList.MODES.includes(blmEl.value) ? blmEl.value : 'auto';
            if (blmValue !== 'auto' || (storedNow && storedNow.behindListMode != null)) activityData.behindListMode = blmValue;
            // s370: Full Edit writes skillsAssessed too, when she changed which skills are ticked
            const skillsAssessed = await this._skillsAssessedFor(storedNow, formFor.tickedSkills, formFor.skillsRepair);
            if (skillsAssessed) activityData.skillsAssessed = skillsAssessed;

            // --- Handle pending Classroom creations ---
            const linksBeforeCreate = { ...(activityData.classroomLinks || {}) };   // 3-16
            await this._processPendingClassroomCreates(activityData, name, description, endDate, formToken);

            // --- Save the activity ---
            // 3-16: the assignment, its checkpoints and its standard and skill links are saved together,
            // or not at all (the Classroom creates above stay outside: they wait on the webhook)
            let activityId;
            try {
            await saveTogether(['activities', 'checkpoints', 'checkpointCompletions', 'activityStandards', 'activitySkills', 'skills'], async () => {
            if (formFor.mode === 'edit') {
                activityData.updatedAt = new Date().toISOString();
                await db.activities.update(formFor.id, activityData);
                activityId = formFor.id;
                logAction('update', 'activity', activityId, 'Full edit: assignment ' + activityId);
            } else {
                activityData.createdAt = new Date().toISOString();
                activityData.updatedAt = activityData.createdAt;
                activityId = await db.activities.add(activityData);
                logAction('create', 'activity', activityId, 'Created assignment ' + activityId);
            }

            // --- Save checkpoints ---
            await this._saveCheckpoints(activityId);

            // --- Save linked standards ---
            await this._saveLinkedStandards(activityId);

            // --- Save linked skills ---
            await this._saveLinkedSkills(activityId);
            });
            } catch (saveErr) {
                await keepClassroomLinksAfterFailedSave(formFor.mode === 'edit' ? formFor.id : null, activityData.classroomLinks, linksBeforeCreate);
                throw saveErr;
            }

            if (typeof driveSync !== 'undefined') driveSync.markDirty();
            behindList.pushMissingPlan('assignment-save');   // i435: quiet; the save never waits for it
            // i302: a save still waiting on Classroom when another assignment was opened leaves that
            // other form alone (its links, its "create on Save" choice, and the screen she's on).
            // The same assignment opened again loaded the record from before this save, so it is closed as before.
            const stillOpen = this._renderToken === formToken || (formFor.mode === 'edit' && state.editingActivityId === formFor.id);
            if (stillOpen) {
                state._classroomPendingCreate = {};
                state._classroomLinksTemp = {};
            }

            ui.showToast(formFor.mode === 'edit' ? 'Assignment updated' : 'Assignment created', 'success');
            if (!stillOpen) return;
            if (typeof guards !== 'undefined') guards.markClean('page-activity-edit');   // 3-15: saved, so leaving doesn't ask
            this._formFor = null;
            state.editingActivityId = null;
            state.selectedActivity = activityId;
            router.navigate('activity-detail');

        } catch (err) {
            console.error('Save activity error:', err);
            ui.showToast('Error saving: ' + err.message, 'error');
        }
    },

    // ── Resource Links helpers (Sprint 17) ──
    _resourceLinks: [],

    addResourceLink: function(url, title) {
        this._resourceLinks.push({ url: url || '', title: title || '' });
        this.renderResourceLinks();
    },

    removeResourceLink: function(index) {
        this._resourceLinks.splice(index, 1);
        this.renderResourceLinks();
    },

    renderResourceLinks: function() {
        const container = document.getElementById('fe-resource-links-list');
        if (!container) return;
        container.innerHTML = '';
        this._resourceLinks.forEach((link, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="url" class="form-input fe-resource-url" data-index="${i}" placeholder="https://..." value="${escapeHtml(link.url || '')}" style="flex: 2;" onchange="pages.activityEdit._resourceLinks[${i}].url = this.value">
                <input type="text" class="form-input fe-resource-title" data-index="${i}" placeholder="Link title" value="${escapeHtml(link.title || '')}" style="flex: 1;" onchange="pages.activityEdit._resourceLinks[${i}].title = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeResourceLink(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Learning Goals helpers ──
    _learningGoals: [],

    addLearningGoal: function(val) {
        this._learningGoals.push(val || '');
        this.renderLearningGoals();
    },

    removeLearningGoal: function(index) {
        this._learningGoals.splice(index, 1);
        this.renderLearningGoals();
    },

    renderLearningGoals: function() {
        const container = document.getElementById('fe-learning-goals-list');
        if (!container) return;
        container.innerHTML = '';
        this._learningGoals.forEach((goal, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Practice the engineering design process" value="${escapeHtml(goal)}" style="flex: 1;" onchange="pages.activityEdit._learningGoals[${i}] = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeLearningGoal(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Fusion 360 Goals helpers ──
    _fusionGoals: [],

    addFusionGoal: function(val) {
        this._fusionGoals.push(val || '');
        this.renderFusionGoals();
    },

    removeFusionGoal: function(index) {
        this._fusionGoals.splice(index, 1);
        this.renderFusionGoals();
    },

    renderFusionGoals: function() {
        const container = document.getElementById('fe-fusion-goals-list');
        if (!container) return;
        container.innerHTML = '';
        this._fusionGoals.forEach((goal, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Create a fully constrained sketch" value="${escapeHtml(goal)}" style="flex: 1;" onchange="pages.activityEdit._fusionGoals[${i}] = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeFusionGoal(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Required Tools helpers ──
    _requiredTools: [],

    addRequiredTool: function(name, quantity) {
        this._requiredTools.push({ name: name || '', quantity: quantity || '' });
        this.renderRequiredTools();
    },

    removeRequiredTool: function(index) {
        this._requiredTools.splice(index, 1);
        this.renderRequiredTools();
    },

    renderRequiredTools: function() {
        const container = document.getElementById('fe-required-tools-list');
        if (!container) return;
        container.innerHTML = '';
        this._requiredTools.forEach((tool, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Engineering notebook" value="${escapeHtml(tool.name || '')}" style="flex: 2;" onchange="pages.activityEdit._requiredTools[${i}].name = this.value">
                <input type="text" class="form-input" placeholder="e.g., 1 per student" value="${escapeHtml(tool.quantity || '')}" style="flex: 1;" onchange="pages.activityEdit._requiredTools[${i}].quantity = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeRequiredTool(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Required Materials helpers ──
    _requiredMaterials: [],

    addRequiredMaterial: function(name, quantity) {
        this._requiredMaterials.push({ name: name || '', quantity: quantity || '' });
        this.renderRequiredMaterials();
    },

    removeRequiredMaterial: function(index) {
        this._requiredMaterials.splice(index, 1);
        this.renderRequiredMaterials();
    },

    renderRequiredMaterials: function() {
        const container = document.getElementById('fe-required-materials-list');
        if (!container) return;
        container.innerHTML = '';
        this._requiredMaterials.forEach((mat, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Copy paper" value="${escapeHtml(mat.name || '')}" style="flex: 2;" onchange="pages.activityEdit._requiredMaterials[${i}].name = this.value">
                <input type="text" class="form-input" placeholder="e.g., 10 sheets per team" value="${escapeHtml(mat.quantity || '')}" style="flex: 1;" onchange="pages.activityEdit._requiredMaterials[${i}].quantity = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeRequiredMaterial(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Instruction Steps helpers ──
    _instructionSteps: [],

    addInstructionStep: function() {
        this._instructionSteps.push({
            title: '', time: '', body: '',
            roles: { leader: '', recorder: '', materials: '', timekeeper: '' }
        });
        this.renderInstructionSteps();
    },

    removeInstructionStep: function(index) {
        this._instructionSteps.splice(index, 1);
        this.renderInstructionSteps();
    },

    moveInstructionStep: function(index, delta) {
        const target = index + delta;
        if (target < 0 || target >= this._instructionSteps.length) return;
        const item = this._instructionSteps.splice(index, 1)[0];
        this._instructionSteps.splice(target, 0, item);
        this.renderInstructionSteps();
    },

    renderInstructionSteps: function() {
        const container = document.getElementById('fe-instruction-steps-list');
        if (!container) return;
        container.innerHTML = '';

        this._instructionSteps.forEach((step, i) => {
            if (!step.roles) step.roles = {};
            const row = document.createElement('div');
            row.className = 'card';
            row.style.cssText = 'padding: var(--space-sm); margin-bottom: var(--space-sm);';
            row.innerHTML = `
                <div style="display:flex; gap:var(--space-xs); align-items:center; margin-bottom:var(--space-xs);">
                    <strong style="flex:0 0 auto; color:var(--color-text-muted);">${i + 1}</strong>
                    <input type="text" class="form-input" placeholder="Step title" value="${escapeHtml(step.title || '')}" style="flex:3;"
                        onchange="pages.activityEdit._instructionSteps[${i}].title = this.value">
                    <input type="text" class="form-input" placeholder="e.g., 15 min" value="${escapeHtml(step.time || '')}" style="flex:1;"
                        onchange="pages.activityEdit._instructionSteps[${i}].time = this.value">
                    <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.moveInstructionStep(${i}, -1)">↑</button>
                    <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.moveInstructionStep(${i}, 1)">↓</button>
                    <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeInstructionStep(${i})">✕</button>
                </div>
                <textarea class="form-input" rows="3" placeholder="What students do in this step"
                    style="width:100%; margin-bottom:var(--space-xs);"
                    onchange="pages.activityEdit._instructionSteps[${i}].body = this.value">${escapeHtml(step.body || '')}</textarea>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:var(--space-xs);">
                    <input type="text" class="form-input" placeholder="Team Leader — leave blank to hide" value="${escapeHtml(step.roles.leader || '')}"
                        onchange="pages.activityEdit._instructionSteps[${i}].roles.leader = this.value">
                    <input type="text" class="form-input" placeholder="Recorder — leave blank to hide" value="${escapeHtml(step.roles.recorder || '')}"
                        onchange="pages.activityEdit._instructionSteps[${i}].roles.recorder = this.value">
                    <input type="text" class="form-input" placeholder="Materials Manager — leave blank to hide" value="${escapeHtml(step.roles.materials || '')}"
                        onchange="pages.activityEdit._instructionSteps[${i}].roles.materials = this.value">
                    <input type="text" class="form-input" placeholder="Timekeeper — leave blank to hide" value="${escapeHtml(step.roles.timekeeper || '')}"
                        onchange="pages.activityEdit._instructionSteps[${i}].roles.timekeeper = this.value">
                </div>
            `;
            container.appendChild(row);
        });
    },

    // ── Get Ready Tasks helpers ──
    _getReadyTasks: [],

    // ── i123 (plan row 1-18): Full Edit keeps fields it can't show as plain text ──
    // Text boxes and dropdowns: [stored path, element id]
    KEEP_PLAIN: [
        ['studentGuideText', 'fe-student-guide-text'], ['sitePageUrl', 'fe-site-page-url'],
        ['unit', 'fe-unit'], ['lesson', 'fe-lesson'], ['activityType', 'fe-activity-type'], ['phase', 'fe-phase'],
        ['scaffoldingLevel', 'fe-scaffolding'], ['classPeriods', 'fe-class-periods'], ['slidesUrl', 'fe-slides-url'],
        ['getReadyTime', 'fe-get-ready-time'], ['getReadyRoleTasks', 'fe-get-ready-role-tasks'],
        ['conclusionSubmissionMethod', 'fe-conclusion-method'],
        ['contractBrief.clientName', 'fe-contract-client'], ['contractBrief.problemStatement', 'fe-contract-problem'],
        ['pacingMilestones.ahead', 'fe-pacing-ahead'], ['pacingMilestones.onTime', 'fe-pacing-on-time'], ['pacingMilestones.behind', 'fe-pacing-behind']
    ],
    // Lists edited in memory: [stored path, property on this]
    KEEP_LISTS: [
        ['materials', '_materials'], ['resourceLinks', '_resourceLinks'], ['learningGoals', '_learningGoals'], ['fusionGoals', '_fusionGoals'],
        ['requiredTools', '_requiredTools'], ['requiredMaterials', '_requiredMaterials'], ['instructionSteps', '_instructionSteps'],
        ['getReadyTasks', '_getReadyTasks'], ['conclusionQuestions', '_conclusionQuestions'], ['assessmentQuestions', '_assessmentQuestions'],
        ['documentationChecklist', '_documentationChecklist'], ['appendixItems', '_appendixItems'],
        ['contractBrief.constraints', '_contractConstraints'], ['contractBrief.deliverables', '_contractDeliverables'],
        ['certificationsRequired', '_certsRequired'], ['certificationsAvailable', '_certsAvailable'],
        ['portfolioPrompts', '_portfolioPrompts'], ['webxamCoverage', '_webxamCoverage']
    ],
    _loadedPlain: {},
    _loadedLists: {},

    _getPath: function(obj, path) {
        return path.split('.').reduce((o, k) => (o != null && typeof o === 'object' ? o[k] : undefined), obj);
    },
    _setPath: function(obj, path, value) {
        const keys = path.split('.');
        let o = obj;
        for (const k of keys.slice(0, -1)) { if (o[k] == null || typeof o[k] !== 'object') o[k] = {}; o = o[k]; }
        o[keys[keys.length - 1]] = value;
    },
    // Readable text for a value a text box can't hold (was "[object Object]")
    _readable: function(v) {
        if (Array.isArray(v)) return v.map(x => this._readable(x)).join('\n');
        if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}: ${this._readable(x)}`).join('\n');
        return String(v);
    },

    // s370: is the stored record's updatedAt later than the one this form loaded?
    _newerThanOpened: function(now, opened) {
        if (!now) return false;
        if (!opened) return true;
        const a = Date.parse(now), b = Date.parse(opened);
        return (isNaN(a) || isNaN(b)) ? String(now) > String(opened) : a > b;
    },

    // s370: skillsAssessed after this save, or null to leave it as stored (the ticks didn't change).
    // An unticked skill's entry goes (by id; an entry without a usable id by name, as activity detail
    // matches); a newly ticked skill gets the contract import's shape with no descriptors yet. Every
    // other entry (descriptors, checkpoints, retired or merged skills) stays as it is, in order.
    // s1010 (i071): one answer to "which skills": when it writes, every ticked skill ends up with an entry
    // (the links and skillsAssessed agree), and an entry added here is marked addedInApp, so a re-import
    // of the guide keeps it. `repair`: the two places disagreed when the form opened, so it writes even
    // when the ticks didn't change.
    _skillsAssessedFor: async function(stored, openedIds, repair, tickedIds) {
        // B19: the one editor passes its ticked ids; Full Edit reads its own boxes, as before
        const ticked = Array.isArray(tickedIds) ? tickedIds.map(id => parseInt(id)) : Array.from(document.querySelectorAll('.fe-skill-cb:checked')).map(cb => parseInt(cb.value));
        const before = new Set((openedIds || []).map(String));
        const after = new Set(ticked.map(String));
        const removed = new Set([...before].filter(id => !after.has(id)));
        const added = ticked.filter(id => !before.has(String(id)));
        if (!removed.size && !added.length && !repair) return null;
        const byId = new Map((await db.skills.toArray()).map(s => [String(s.id), s]));
        const removedNames = new Set([...removed].map(id => byId.get(id)).filter(s => s && typeof s.name === 'string').map(s => s.name.trim().toLowerCase()));
        const hasId = e => e.skillId != null && !identity.parseSentinel(e.skillId);
        const list = (Array.isArray(stored && stored.skillsAssessed) ? stored.skillsAssessed : []).filter(e => {
            if (!e) return true;
            if (hasId(e)) return !removed.has(String(e.skillId));
            return !(typeof e.skillName === 'string' && removedNames.has(e.skillName.trim().toLowerCase()));
        });
        for (const id of ticked) {
            if (list.some(e => e && hasId(e) && String(e.skillId) === String(id))) continue;
            const s = byId.get(String(id));
            const name = s && typeof s.name === 'string' ? s.name.trim().toLowerCase() : null;
            if (name && list.some(e => e && !hasId(e) && typeof e.skillName === 'string' && e.skillName.trim().toLowerCase() === name)) continue;
            list.push({ skillName: s ? s.name : '', skillId: id, checkpoints: [], levels: {}, addedInApp: true });
        }
        return list;
    },

    // Called at the end of render (activity = null for a new assignment)
    _trackLoaded: function(activity) {
        this._loadedPlain = {};
        this._loadedLists = {};
        for (const [path, id] of this.KEEP_PLAIN) {
            const el = document.getElementById(id);
            if (!el) continue;
            // Undo the last open's marks
            el.querySelectorAll && el.querySelectorAll('option[data-unlisted]').forEach(o => o.remove());
            if (el.dataset.structured) { el.readOnly = false; el.title = ''; delete el.dataset.structured; }
            const v = activity ? this._getPath(activity, path) : undefined;
            if (v != null && v !== '') {
                if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === String(v))) {
                    // A value not in the list: shown as its own option, so Save keeps it
                    const opt = document.createElement('option');
                    opt.value = String(v); opt.textContent = `${v} (not in the list)`; opt.dataset.unlisted = '1';
                    el.appendChild(opt);
                    el.value = String(v);
                } else if (typeof v === 'object') {
                    // Structured data from a contract import: readable, and read-only here
                    el.value = this._readable(v);
                    el.readOnly = true;
                    el.dataset.structured = '1';
                    el.title = 'Set by a contract import. Re-import the guide to change it.';
                }
            }
            this._loadedPlain[path] = el.value;
        }
        for (const [path, prop] of this.KEEP_LISTS) this._loadedLists[path] = JSON.stringify(this[prop] || []);
    },

    // Called by Save (edit only): whatever she didn't change keeps the record's current value
    _keepUnchanged: function(activityData, stored) {
        for (const [path, id] of this.KEEP_PLAIN) {
            const el = document.getElementById(id);
            if (!el || !(path in this._loadedPlain)) continue;
            if (el.value.trim() !== String(this._loadedPlain[path]).trim()) continue;
            const v = this._getPath(stored, path);
            if (v !== undefined) this._setPath(activityData, path, v);
        }
        for (const [path, prop] of this.KEEP_LISTS) {
            if (!(path in this._loadedLists) || JSON.stringify(this[prop] || []) !== this._loadedLists[path]) continue;
            const v = this._getPath(stored, path);
            if (v !== undefined) this._setPath(activityData, path, v);
        }
        // Fields Full Edit doesn't show at all (it wrote 'active' and 'mastery' over them)
        if (stored.status) activityData.status = stored.status;
        if (stored.scoringType) activityData.scoringType = stored.scoringType;
        // Keys Full Edit doesn't show, inside the two objects it rebuilds
        for (const key of ['contractBrief', 'pacingMilestones']) {
            const s = stored[key];
            if (s && typeof s === 'object' && !Array.isArray(s)) activityData[key] = { ...s, ...activityData[key] };
        }
    },

    addGetReadyTask: function(val) {
        this._getReadyTasks.push(val || '');
        this.renderGetReadyTasks();
    },

    removeGetReadyTask: function(index) {
        this._getReadyTasks.splice(index, 1);
        this.renderGetReadyTasks();
    },

    renderGetReadyTasks: function() {
        const container = document.getElementById('fe-get-ready-tasks-list');
        if (!container) return;
        container.innerHTML = '';
        this._getReadyTasks.forEach((task, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Open your engineering notebook to the first blank page" value="${escapeHtml(task)}" style="flex: 1;" onchange="pages.activityEdit._getReadyTasks[${i}] = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeGetReadyTask(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Conclusion Questions helpers ──
    _conclusionQuestions: [],

    addConclusionQuestion: function(val) {
        this._conclusionQuestions.push(val || '');
        this.renderConclusionQuestions();
    },

    removeConclusionQuestion: function(index) {
        this._conclusionQuestions.splice(index, 1);
        this.renderConclusionQuestions();
    },

    renderConclusionQuestions: function() {
        const container = document.getElementById('fe-conclusion-questions-list');
        if (!container) return;
        container.innerHTML = '';
        this._conclusionQuestions.forEach((q, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Why did your team's design change between attempts?" value="${escapeHtml(q)}" style="flex: 1;" onchange="pages.activityEdit._conclusionQuestions[${i}] = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeConclusionQuestion(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Assessment Questions helpers ──
    _assessmentQuestions: [],

    addAssessmentQuestion: function() {
        this._assessmentQuestions.push({
            question: '',
            optionA: '',
            optionB: '',
            optionC: '',
            optionD: '',
            correctAnswer: '',
            explanation: ''
        });
        this.renderAssessmentQuestions();
    },

    removeAssessmentQuestion: function(index) {
        this._assessmentQuestions.splice(index, 1);
        this.renderAssessmentQuestions();
    },

    renderAssessmentQuestions: function() {
        const container = document.getElementById('fe-assessment-questions-list');
        if (!container) return;
        container.innerHTML = '';
        this._assessmentQuestions.forEach((aq, i) => {
            const block = document.createElement('div');
            block.style.cssText = 'border: 1px solid var(--color-border); border-radius: var(--radius-base); padding: var(--space-sm); margin-bottom: var(--space-sm);';
            block.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-xs);">
                    <strong style="font-size: var(--font-sm);">Question ${i + 1}</strong>
                    <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeAssessmentQuestion(${i})">✕ Remove</button>
                </div>
                <textarea class="form-input" rows="2" placeholder="Question text" style="margin-bottom: var(--space-xs);" onchange="pages.activityEdit._assessmentQuestions[${i}].question = this.value">${escapeHtml(aq.question || '')}</textarea>
                <input type="text" class="form-input" placeholder="Option A" style="margin-bottom: var(--space-xs);" value="${escapeHtml(aq.optionA || '')}" onchange="pages.activityEdit._assessmentQuestions[${i}].optionA = this.value">
                <input type="text" class="form-input" placeholder="Option B" style="margin-bottom: var(--space-xs);" value="${escapeHtml(aq.optionB || '')}" onchange="pages.activityEdit._assessmentQuestions[${i}].optionB = this.value">
                <input type="text" class="form-input" placeholder="Option C" style="margin-bottom: var(--space-xs);" value="${escapeHtml(aq.optionC || '')}" onchange="pages.activityEdit._assessmentQuestions[${i}].optionC = this.value">
                <input type="text" class="form-input" placeholder="Option D" style="margin-bottom: var(--space-xs);" value="${escapeHtml(aq.optionD || '')}" onchange="pages.activityEdit._assessmentQuestions[${i}].optionD = this.value">
                <div style="display: flex; gap: var(--space-xs); margin-bottom: var(--space-xs);">
                    <select class="form-input" style="flex: 0 0 auto; width: 120px;" onchange="pages.activityEdit._assessmentQuestions[${i}].correctAnswer = this.value">
                        <option value="">Answer</option>
                        <option value="A" ${aq.correctAnswer === 'A' ? 'selected' : ''}>A</option>
                        <option value="B" ${aq.correctAnswer === 'B' ? 'selected' : ''}>B</option>
                        <option value="C" ${aq.correctAnswer === 'C' ? 'selected' : ''}>C</option>
                        <option value="D" ${aq.correctAnswer === 'D' ? 'selected' : ''}>D</option>
                    </select>
                    <input type="text" class="form-input" placeholder="Brief explanation" style="flex: 1;" value="${escapeHtml(aq.explanation || '')}" onchange="pages.activityEdit._assessmentQuestions[${i}].explanation = this.value">
                </div>
                <input type="text" class="form-input fe-aq-skill" list="fe-aq-skill-names" placeholder="Skill (optional): a library skill name, rated from the Form answers" aria-label="Skill for question ${i + 1}" value="${escapeHtml(typeof aq.skill === 'string' ? aq.skill : '')}">
            `;
            container.appendChild(block);
            // B27 (i589, spec §7, template §9.2): the question's skill tag, shown and kept; blank removes it. No inline handler.
            block.querySelector('.fe-aq-skill').addEventListener('change', e => {
                const v = e.target.value.trim();
                if (v) aq.skill = v; else delete aq.skill;
            });
        });
        // B27: the library's visible skill names, offered for the tags
        const names = document.createElement('datalist');
        names.id = 'fe-aq-skill-names';
        container.appendChild(names);
        db.skills.toArray().then(list => {
            names.innerHTML = list.filter(sk => !isSkillHidden(sk) && typeof sk.name === 'string' && sk.name.trim())
                .map(sk => sk.name).sort((a, b) => a.localeCompare(b))
                .map(n => `<option value="${escapeHtml(n)}"></option>`).join('');
        }).catch(err => console.error('Could not list the skills for the question tags:', err));
    },

    // ── Documentation Checklist helpers ──
    _documentationChecklist: [],

    addDocumentationItem: function(val) {
        this._documentationChecklist.push(val || '');
        this.renderDocumentationChecklist();
    },

    removeDocumentationItem: function(index) {
        this._documentationChecklist.splice(index, 1);
        this.renderDocumentationChecklist();
    },

    renderDocumentationChecklist: function() {
        const container = document.getElementById('fe-documentation-checklist-list');
        if (!container) return;
        container.innerHTML = '';
        this._documentationChecklist.forEach((item, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Design sketch in engineering notebook" value="${escapeHtml(item)}" style="flex: 1;" onchange="pages.activityEdit._documentationChecklist[${i}] = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeDocumentationItem(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Appendix Items helpers ──
    _appendixItems: [],

    addAppendixItem: function() {
        this._appendixItems.push({ title: '', content: '' });
        this.renderAppendixItems();
    },

    removeAppendixItem: function(index) {
        this._appendixItems.splice(index, 1);
        this.renderAppendixItems();
    },

    renderAppendixItems: function() {
        const container = document.getElementById('fe-appendix-items-list');
        if (!container) return;
        container.innerHTML = '';
        this._appendixItems.forEach((item, i) => {
            const block = document.createElement('div');
            block.style.cssText = 'border: 1px solid var(--color-border); border-radius: var(--radius-base); padding: var(--space-sm); margin-bottom: var(--space-sm);';
            block.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-xs);">
                    <strong style="font-size: var(--font-sm);">Appendix Item ${i + 1}</strong>
                    <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeAppendixItem(${i})">✕ Remove</button>
                </div>
                <input type="text" class="form-input" placeholder="e.g., Key Terms and Definitions" style="margin-bottom: var(--space-xs);" value="${escapeHtml(item.title || '')}" onchange="pages.activityEdit._appendixItems[${i}].title = this.value">
                <textarea class="form-input" rows="4" placeholder="Reference content, definitions, examples..." onchange="pages.activityEdit._appendixItems[${i}].content = this.value">${escapeHtml(item.content || '')}</textarea>
            `;
            container.appendChild(block);
        });
    },

    // ── Contract Constraints helpers ──
    _contractConstraints: [],

    addContractConstraint: function(val) {
        this._contractConstraints.push(val || '');
        this.renderContractConstraints();
    },

    removeContractConstraint: function(index) {
        this._contractConstraints.splice(index, 1);
        this.renderContractConstraints();
    },

    renderContractConstraints: function() {
        const container = document.getElementById('fe-contract-constraints-list');
        if (!container) return;
        container.innerHTML = '';
        this._contractConstraints.forEach((item, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Must use only recycled materials" value="${escapeHtml(item)}" style="flex: 1;" onchange="pages.activityEdit._contractConstraints[${i}] = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeContractConstraint(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Contract Deliverables helpers ──
    _contractDeliverables: [],

    addContractDeliverable: function(val) {
        this._contractDeliverables.push(val || '');
        this.renderContractDeliverables();
    },

    removeContractDeliverable: function(index) {
        this._contractDeliverables.splice(index, 1);
        this.renderContractDeliverables();
    },

    renderContractDeliverables: function() {
        const container = document.getElementById('fe-contract-deliverables-list');
        if (!container) return;
        container.innerHTML = '';
        this._contractDeliverables.forEach((item, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Working prototype" value="${escapeHtml(item)}" style="flex: 1;" onchange="pages.activityEdit._contractDeliverables[${i}] = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeContractDeliverable(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Certifications Required helpers ──
    _certsRequired: [],

    // Imported certifications are { name, toolId }; typed ones are plain text (plan row 1-12).
    _certName: function(item) {
        return (item && typeof item === 'object') ? (item.name || '') : (item || '');
    },

    // Editing a name keeps the record's shape. A changed name no longer matches its tool, so the
    // tool link is cleared rather than left pointing at the wrong tool.
    setCertName: function(which, index, val) {
        const list = which === 'available' ? this._certsAvailable : this._certsRequired;
        const cur = list[index];
        list[index] = (cur && typeof cur === 'object')
            ? { ...cur, name: val, toolId: val === cur.name ? cur.toolId : null }
            : val;
    },

    addCertRequired: function(val) {
        this._certsRequired.push(val || '');
        this.renderCertsRequired();
    },

    removeCertRequired: function(index) {
        this._certsRequired.splice(index, 1);
        this.renderCertsRequired();
    },

    renderCertsRequired: function() {
        const container = document.getElementById('fe-certs-required-list');
        if (!container) return;
        container.innerHTML = '';
        this._certsRequired.forEach((item, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Band Saw" value="${escapeHtml(this._certName(item))}" style="flex: 1;" onchange="pages.activityEdit.setCertName('required', ${i}, this.value)">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeCertRequired(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Certifications Available helpers ──
    _certsAvailable: [],

    addCertAvailable: function(val) {
        this._certsAvailable.push(val || '');
        this.renderCertsAvailable();
    },

    removeCertAvailable: function(index) {
        this._certsAvailable.splice(index, 1);
        this.renderCertsAvailable();
    },

    renderCertsAvailable: function() {
        const container = document.getElementById('fe-certs-available-list');
        if (!container) return;
        container.innerHTML = '';
        this._certsAvailable.forEach((item, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., Drill Press" value="${escapeHtml(this._certName(item))}" style="flex: 1;" onchange="pages.activityEdit.setCertName('available', ${i}, this.value)">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeCertAvailable(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Portfolio Prompts helpers ──
    _portfolioPrompts: [],

    addPortfolioPrompt: function() {
        this._portfolioPrompts.push({ title: '', promptText: '', linkedCheckpoint: '' });
        this.renderPortfolioPrompts();
    },

    removePortfolioPrompt: function(index) {
        this._portfolioPrompts.splice(index, 1);
        this.renderPortfolioPrompts();
    },

    renderPortfolioPrompts: function() {
        const container = document.getElementById('fe-portfolio-prompts-list');
        if (!container) return;
        container.innerHTML = '';
        this._portfolioPrompts.forEach((prompt, i) => {
            const block = document.createElement('div');
            block.style.cssText = 'border: 1px solid var(--color-border); border-radius: var(--radius-base); padding: var(--space-sm); margin-bottom: var(--space-sm);';
            block.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-xs);">
                    <strong style="font-size: var(--font-sm);">Prompt ${i + 1}</strong>
                    <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removePortfolioPrompt(${i})">✕ Remove</button>
                </div>
                <input type="text" class="form-input" placeholder="Prompt title (e.g., Progress Photo)" style="margin-bottom: var(--space-xs);" value="${escapeHtml(prompt.title || '')}" onchange="pages.activityEdit._portfolioPrompts[${i}].title = this.value">
                <textarea class="form-input" rows="2" placeholder="What should students capture or document?" style="margin-bottom: var(--space-xs);" onchange="pages.activityEdit._portfolioPrompts[${i}].promptText = this.value">${escapeHtml(prompt.promptText || '')}</textarea>
                <input type="text" class="form-input" placeholder="Linked checkpoint # (optional, e.g., 3)" value="${escapeHtml(prompt.linkedCheckpoint || '')}" onchange="pages.activityEdit._portfolioPrompts[${i}].linkedCheckpoint = this.value">
            `;
            container.appendChild(block);
        });
    },

    // ── WebXam Coverage helpers ──
    _webxamCoverage: [],

    addWebxamCode: function(val) {
        this._webxamCoverage.push(val || '');
        this.renderWebxamCoverage();
    },

    removeWebxamCode: function(index) {
        this._webxamCoverage.splice(index, 1);
        this.renderWebxamCoverage();
    },

    renderWebxamCoverage: function() {
        const container = document.getElementById('fe-webxam-coverage-list');
        if (!container) return;
        container.innerHTML = '';
        this._webxamCoverage.forEach((code, i) => {
            const row = document.createElement('div');
            row.style.cssText = 'display: flex; gap: var(--space-xs); align-items: center; margin-bottom: var(--space-xs);';
            row.innerHTML = `
                <input type="text" class="form-input" placeholder="e.g., 3.1.2" value="${escapeHtml(code)}" style="flex: 1;" onchange="pages.activityEdit._webxamCoverage[${i}] = this.value">
                <button type="button" class="btn btn--ghost btn--sm" onclick="pages.activityEdit.removeWebxamCode(${i})">✕</button>
            `;
            container.appendChild(row);
        });
    },

    // ── Sync to Hub (Sprint 17) ──
    syncToHub: async function() {
        const activityId = this._formFor?.mode === 'edit' ? this._formFor.id : null; // EP24
        if (!activityId) { ui.showToast('Save the activity first', 'error'); return; }

        const webhook = appStorage.local.getItem('webhook_wildcat');
        if (!webhook) { ui.showToast('Webhook not configured', 'error'); return; }
        const token = appStorage.local.getItem('webhook_token') || '';

        const statusEl = document.getElementById('hub-sync-status');
        if (statusEl) statusEl.textContent = 'Syncing...';

        try {
            const activity = await db.activities.get(activityId);
            if (!activity) { ui.showToast('Activity not found', 'error'); return; }

            // The payload is built in one place for Full Edit, the card button and End Class (hubSync.js)
            const payload = await hubSync.buildPayload(activity, token, { classroomDetails: true });

            const response = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            const result = await response.json();

            if (result.status === 'success') {
                const now = new Date().toISOString();
                const stopped = betaSend.stopped(result);   // B2W (i615): a stopped send stores no sync time and logs no sync
                // s370: her own sync isn't a change from elsewhere, so Save won't ask about it
                if (!stopped) await db.transaction('rw', db.activities, async () => {
                    const before = await db.activities.get(activityId);
                    await db.activities.update(activityId, { lastHubSync: now });
                    const f = this._formFor;
                    if (f && f.mode === 'edit' && f.id === activityId && before && before.updatedAt === f.updatedAt) {
                        f.updatedAt = (await db.activities.get(activityId)).updatedAt;
                    }
                });
                if (statusEl) statusEl.textContent = sendWords.text('Last synced: ' + new Date(now).toLocaleString(), 'Not synced (sending is off)');
                // i388: "not synced yet" goes (only if this form still shows the synced assignment)
                if (this._formFor && this._formFor.id === activityId) showGuideImportTag(document.getElementById('fe-guide-version-tag'), await db.activities.get(activityId));
                sendWords.toast('Synced to Student Hub', 'success', 'the Student Hub not updated');
                pages.activityEdit.updateWidgetUrls();
                if (!stopped) logAction('hub-sync', 'activity', activityId, 'Synced to Student Hub');
                if (typeof driveSync !== 'undefined') driveSync.markDirty();
            } else {
                throw new Error(result.message || 'Sync failed');
            }

        } catch (err) {
            console.error('Hub sync error:', err);
            ui.showToast('Sync failed: ' + err.message, 'error');
            if (statusEl) statusEl.textContent = 'Sync failed';
        }
    },

    copyWidgetUrl: function(inputId) {
        const input = document.getElementById(inputId);
        if (!input || !input.value) return;
        navigator.clipboard.writeText(input.value).then(() => {
            ui.showToast('URL copied!', 'success');
        }).catch(() => {
            input.select();
            ui.showToast('Select All + Copy manually', 'info');
        });
    },

    updateWidgetUrls: function() {
        const baseUrl = appStorage.local.getItem('webhook_widget-base');
        const activityName = document.getElementById('fe-name').value.trim();
        const urlBlock = document.getElementById('hub-widget-urls');

        if (!baseUrl || !activityName || !urlBlock) return;

        const encoded = encodeURIComponent(activityName);
        document.getElementById('hub-progress-url').value =
            baseUrl + '?activity=' + encoded;
        document.getElementById('hub-assignment-url').value =
            baseUrl + '?mode=assignment&activity=' + encoded;

        urlBlock.style.display = '';
    },

    loadCourses: async function() {
        const select = document.getElementById('fe-classroom-course');
        const renderToken = this._renderToken;
        select.innerHTML = '<option value="">Loading...</option>';
        select.disabled = true;

        try {
            const webhook = appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify({ token, action: 'list_classroom_courses' })
            });
            const result = await resp.json();
            if (renderToken !== this._renderToken) return;   // i302: another assignment was opened meanwhile

            select.innerHTML = '<option value="">Not linked</option>';
            if (result.status === 'success' && result.courses) {
                this._courseData = {};
                result.courses.forEach(c => {
                    this._courseData[c.id] = c;
                    select.innerHTML += `<option value="${c.id}">${escapeHtml(c.name)}${c.section ? ' — ' + escapeHtml(c.section) : ''}</option>`;
                });

                // Restore previously selected course
                const links = state._classroomLinksTemp || {};
                const existingCourseId = Object.keys(links)[0];
                if (existingCourseId) {
                    select.value = existingCourseId;
                    this.loadCoursework();
                }
            }
        } catch (err) {
            select.innerHTML = '<option value="">Error loading courses</option>';
            ui.showToast('Could not load courses: ' + err.message, 'error');
        } finally {
            select.disabled = false;
        }
    },

    loadCoursework: async function() {
        const courseId = document.getElementById('fe-classroom-course').value;
        this._courseChanged(courseId);   // i302
        const cwGroup = document.getElementById('fe-cw-group');
        const topicGroup = document.getElementById('fe-topic-group');
        const publishGroup = document.getElementById('fe-publish-group');
        const gradeCatGroup = document.getElementById('fe-grade-cat-group');
        const assigneesGroup = document.getElementById('fe-assignees-group');
        const materialsGroup = document.getElementById('fe-materials-group');
        if (!courseId) {
            [cwGroup, topicGroup, publishGroup, gradeCatGroup, assigneesGroup, materialsGroup].forEach(el => el.style.display = 'none');
            return;
        }

        // Show all sub-fields
        [cwGroup, topicGroup, publishGroup, gradeCatGroup, assigneesGroup, materialsGroup].forEach(el => el.style.display = '');
        this._fillGradeCategories(courseId);   // s1010

        // Set smart default for publish mode
        const startDate = document.getElementById('fe-start-date').value;
        const today = getTodayString();   // s730: not UTC (after 7 PM that was tomorrow)
        const publishMode = startDate && startDate > today ? 'ON_START_DATE' : 'PUBLISHED';
        const publishRadio = document.querySelector(`input[name="fe-publish-mode"][value="${publishMode}"]`);
        if (publishRadio) publishRadio.checked = true;
        this.toggleScheduleField();

        // Load coursework, topics, and students in parallel
        await Promise.all([
            this._loadCourseworkDropdown(courseId),
            this._loadTopics(courseId),
            this._loadStudentChecklist(courseId)
        ]);
    },

    // s1010: the Grade Category list is the chosen course's own categories (Load Courses brings them
    // from Classroom). It only had "No category" before, so a new Classroom assignment never got one.
    _fillGradeCategories: function(courseId) {
        const sel = document.getElementById('fe-grade-category');
        if (!sel) return;
        const course = (this._courseData || {})[courseId];
        const cats = course && Array.isArray(course.gradeCategories) ? course.gradeCategories.filter(c => c && c.id) : [];
        sel.innerHTML = '<option value="">No category</option>' + cats.map(c =>
            `<option value="${escapeHtml(String(c.id))}">${escapeHtml(c.name || String(c.id))}</option>`).join('');
        sel.value = '';
        const helper = sel.parentNode ? sel.parentNode.querySelector('.form-helper') : null;
        if (helper) helper.textContent = cats.length
            ? 'Used when "+ Create in Classroom" makes the assignment. These are this course\'s categories in Classroom.'
            : 'This course has no grade categories in Classroom (or Load Courses hasn\'t run), so a new assignment gets none.';
    },

    _loadCourseworkDropdown: async function(courseId) {
        const cwSelect = document.getElementById('fe-classroom-cw');
        const renderToken = this._renderToken;
        cwSelect.innerHTML = '<option value="">Loading...</option>';
        cwSelect.disabled = true;

        try {
            const webhook = appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify({ token, action: 'list_classroom_coursework', courseId })
            });
            const result = await resp.json();
            // i302: a reply for another open of the form, or for a course no longer chosen, changes nothing
            if (renderToken !== this._renderToken || document.getElementById('fe-classroom-course').value !== courseId) return;

            cwSelect.innerHTML = '<option value="">Select assignment...</option>';
            if (result.status === 'success' && result.coursework) {
                result.coursework.forEach(cw => {
                    cwSelect.innerHTML += `<option value="${cw.id}">${escapeHtml(cw.title)} (${cw.maxPoints || '?'} pts)</option>`;
                });
                cwSelect.dataset.loadedFor = courseId + '|' + renderToken;

                // Restore linked coursework (i302: Update only for a link that's in the list)
                const savedCwId = (state._classroomLinksTemp || {})[courseId];
                const listed = !!savedCwId && result.coursework.some(cw => String(cw.id) === String(savedCwId));
                if (this._pendingFor(courseId)) {
                    cwSelect.innerHTML = '<option value="PENDING_CREATE" selected>Will create on Save</option>';
                    this._showCwButtons('pending');
                } else if (listed) {
                    cwSelect.value = savedCwId;
                    this._showCwButtons('linked');
                } else {
                    this._showCwButtons(savedCwId ? 'missing' : null);
                }
            }
        } catch (err) {
            cwSelect.innerHTML = '<option value="">Error loading</option>';
        } finally {
            cwSelect.disabled = false;
        }
    },

    _loadTopics: async function(courseId) {
        const topicSelect = document.getElementById('fe-classroom-topic');
        topicSelect.innerHTML = '<option value="">Loading...</option>';

        try {
            const webhook = appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify({ token, action: 'list_classroom_topics', courseId })
            });
            const result = await resp.json();

            topicSelect.innerHTML = '<option value="">No topic</option>';
            if (result.status === 'success' && result.topics) {
                result.topics.forEach(t => {
                    topicSelect.innerHTML += `<option value="${t.topicId}">${escapeHtml(t.name)}</option>`;
                });
            }
        } catch (err) {
            topicSelect.innerHTML = '<option value="">Error loading topics</option>';
        }
    },

    createTopic: async function() {
        const topicName = prompt('Enter new topic name:');
        if (!topicName || !topicName.trim()) return;

        const courseId = document.getElementById('fe-classroom-course').value;
        if (!courseId) { ui.showToast('Select a course first', 'error'); return; }

        try {
            const webhook = appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify({ token, action: 'create_classroom_topic', courseId, name: topicName.trim() })
            });
            const result = await resp.json();

            if (result.status === 'success') {
                ui.showToast('Topic created: ' + result.name, 'success');
                const select = document.getElementById('fe-classroom-topic');
                const option = document.createElement('option');
                option.value = result.topicId;
                option.textContent = result.name;
                select.appendChild(option);
                select.value = result.topicId;
            } else {
                ui.showToast('Error: ' + result.message, 'error');
            }
        } catch (err) {
            ui.showToast('Network error: ' + err.message, 'error');
        }
    },

    toggleScheduleField: function() {
        const mode = document.querySelector('input[name="fe-publish-mode"]:checked')?.value;
        document.getElementById('fe-schedule-datetime').style.display = mode === 'SCHEDULED' ? '' : 'none';
    },

    toggleAssigneeList: function() {
        const mode = document.querySelector('input[name="fe-assignee-mode"]:checked')?.value;
        document.getElementById('fe-student-checklist').style.display = mode === 'INDIVIDUAL_STUDENTS' ? '' : 'none';
    },

    _loadStudentChecklist: async function(courseId) {
        const checklist = document.getElementById('fe-student-checklist');
        checklist.innerHTML = '<p style="color: var(--color-text-secondary);">Loading students...</p>';

        const classId = parseInt(document.getElementById('fe-class-id').value);
        if (!classId) {
            checklist.innerHTML = '<p class="form-helper">Select a class first to see students</p>';
            return;
        }

        // Find which periods belong to this class
        const cls = await db.classes.get(classId);
        if (!cls || !cls.periods || cls.periods.length === 0) {
            checklist.innerHTML = '<p class="form-helper">No periods assigned to this class</p>';
            return;
        }

        const activeYear = await getActiveSchoolYear();
        const allEnrollments = await db.enrollments.toArray();
        // Beta B19 (i623) fix 6: compare both sides as strings, so a class stored with number periods ([1]) finds its students
        const classPeriods = cls.periods.map(p => String(p));
        const matchingEnrollments = allEnrollments.filter(e => 
            classPeriods.includes(String(e.period)) && (e.schoolYear || '') === activeYear
        );
        const studentIds = [...new Set(matchingEnrollments.map(e => e.studentId))];

        const students = [];
        for (const sid of studentIds) {
            const s = await db.students.get(parseInt(sid));
            if (s && s.status !== 'archived' && s.email) {
                students.push(s);
            }
        }
        students.sort(sortByStudentName);

        if (students.length === 0) {
            checklist.innerHTML = '<p class="form-helper">No students with email addresses found in this class</p>';
            return;
        }

        // Beta B19 (i623): in the one editor, Privacy mode shows each student's id (no name, no email); Full Edit as before
        const ids = !!checklist.closest('#ae-classroom-host') && privacyMode.isOn();
        checklist.innerHTML = students.map(s => ids ? `
            <label class="ae-assignee">
                <input type="checkbox" class="fe-assignee-cb" value="${escapeHtml(s.email)}" checked>
                ${escapeHtml(s.anonId ? String(s.anonId) : 'Student ' + s.id)}
            </label>
        ` : `
            <label style="display: block; padding: 4px 0;">
                <input type="checkbox" class="fe-assignee-cb" value="${escapeHtml(s.email)}" checked>
                ${escapeHtml(displayName(s))} <span style="color: var(--color-text-secondary); font-size: var(--font-size-body-small);">(${escapeHtml(s.email)})</span>
            </label>
        `).join('');
    },

    addMaterial: function(type) {
        if (type === 'link') {
            const url = prompt('Enter URL:');
            if (!url || !url.trim()) return;
            const title = prompt('Display title (optional):') || '';
            this._materials.push({ type: 'link', url: url.trim(), title: title.trim() });
        } else if (type === 'driveFile') {
            const fileId = prompt('Enter Google Drive file ID:\n(The part between /d/ and /edit in the URL)');
            if (!fileId || !fileId.trim()) return;
            const title = prompt('Display title (optional):') || 'Drive file';
            this._materials.push({ type: 'driveFile', driveFileId: fileId.trim(), title: title.trim() });
        } else if (type === 'youtubeVideo') {
            const input = prompt('Enter YouTube video URL or ID:');
            if (!input || !input.trim()) return;
            let videoId = input.trim();
            const urlMatch = videoId.match(/(?:v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
            if (urlMatch) videoId = urlMatch[1];
            const title = prompt('Display title (optional):') || 'YouTube video';
            this._materials.push({ type: 'youtubeVideo', youtubeId: videoId, title: title.trim() });
        }
        this.renderMaterialsList();
    },

    moveMaterial: function(index, direction) {
        const newIndex = index + direction;
        if (newIndex < 0 || newIndex >= this._materials.length) return;
        const item = this._materials.splice(index, 1)[0];
        this._materials.splice(newIndex, 0, item);
        this.renderMaterialsList();
        this.updateAllSummaries();
    },

    removeMaterial: function(index) {
        this._materials.splice(index, 1);
        this.renderMaterialsList();
    },

    renderMaterialsList: function() {
        const container = document.getElementById('fe-materials-list');
        if (this._materials.length === 0) {
            container.innerHTML = '<p class="form-helper" style="margin: 0;">No attachments added</p>';
            return;
        }

        container.innerHTML = this._materials.map((m, i) => {
            const matIcon = m.type === 'link' ? icon('link') : m.type === 'driveFile' ? icon('file') : icon('video');
            const label = m.title || m.url || m.driveFileId || m.youtubeId;
            const upDisabled = i === 0 ? 'disabled' : '';
            const downDisabled = i === this._materials.length - 1 ? 'disabled' : '';
            return `
                <div class="fe-material-row">
                    <span class="fe-material-icon">${matIcon}</span>
                    <span class="fe-material-label">${escapeHtml(label)}</span>
                    <button type="button" class="fe-material-reorder" ${upDisabled} onclick="pages.activityEdit.moveMaterial(${i}, -1)" title="Move up">▲</button>
                    <button type="button" class="fe-material-reorder" ${downDisabled} onclick="pages.activityEdit.moveMaterial(${i}, 1)" title="Move down">▼</button>
                    <button type="button" class="fe-material-remove" onclick="pages.activityEdit.removeMaterial(${i})">✕</button>
                </div>
            `;
        }).join('');
    },

    // ── i302: the Classroom section's Create / Update buttons and helper line follow what it shows ──
    _cwCourse: null,        // the course the section last showed in this open of the form
    _unlinkCourses: [],     // courses switched to "Not linked": Save removes their links

    // mode: 'linked' (the saved link is in the course's list), 'missing' (a saved link the list doesn't
    // have), 'pending' (created on Save, this course), or null (not linked)
    _showCwButtons: function(mode) {
        const createBtn = document.getElementById('fe-create-cw-btn');
        const updateBtn = document.getElementById('fe-update-cw-btn');
        const helper = document.getElementById('fe-cw-helper');
        if (createBtn) createBtn.style.display = (mode === 'linked' || mode === 'pending') ? 'none' : '';
        if (updateBtn) updateBtn.style.display = mode === 'linked' ? '' : 'none';
        if (helper) helper.textContent = mode === 'linked' ? 'Linked to this assignment'
            : mode === 'missing' ? 'This assignment\'s saved Classroom link was not found in this course in Classroom. Pick its assignment from the list, create a new one, or choose "Not linked" and Save to remove the link.'
            : mode === 'pending' ? 'Will be created in Classroom when you save'
            : '';
    },

    // Every open (create and edit) starts with nothing linked on screen
    _resetCwState: function() {
        this._cwCourse = null;
        this._unlinkCourses = [];
        const cwSelect = document.getElementById('fe-classroom-cw');
        if (cwSelect) delete cwSelect.dataset.loadedFor;
        this._showCwButtons(null);
    },

    // A "create on Save" chosen in this open of the form, for this course
    _pendingFor: function(courseId) {
        const p = (state._classroomPendingCreate || {})[courseId];
        return p && p.renderToken === this._renderToken ? p : null;
    },

    // The course dropdown changed: the buttons start over, and "Not linked" after a course
    // drops that course's link and its "create on Save" (picking the course again takes it back)
    _courseChanged: function(courseId) {
        const prev = this._cwCourse;
        if (!courseId && prev) {
            if ((state._classroomLinksTemp || {})[prev] && !this._unlinkCourses.includes(prev)) this._unlinkCourses.push(prev);
            if (this._pendingFor(prev)) delete state._classroomPendingCreate[prev];
        }
        if (courseId) this._unlinkCourses = this._unlinkCourses.filter(c => c !== courseId);
        this._cwCourse = courseId || null;
        const cwSelect = document.getElementById('fe-classroom-cw');
        if (cwSelect) delete cwSelect.dataset.loadedFor;
        this._showCwButtons(null);
    },

    createCoursework: function() {
        const courseId = document.getElementById('fe-classroom-course').value;
        if (!courseId) { ui.showToast('Select a course first', 'error'); return; }

        const maxPoints = parseInt(document.getElementById('fe-classroom-max-points').value) || 100;
        const topicId = document.getElementById('fe-classroom-topic').value || null;
        const publishMode = document.querySelector('input[name="fe-publish-mode"]:checked')?.value || 'PUBLISHED';
        // s730: the picker's wall-clock time ('YYYY-MM-DDTHH:MM', no zone) goes to Classroom as a full UTC time;
        // the webhook passes scheduledTime straight to Classroom, which needs the zone
        const scheduledTime = publishMode === 'SCHEDULED' ? (localDateTimeToISO(document.getElementById('fe-scheduled-time').value) || null) : null;
        const assigneeMode = document.querySelector('input[name="fe-assignee-mode"]:checked')?.value || 'ALL_STUDENTS';
        // s1010: the chosen grade category, as the webhook takes it ({ id, name })
        const catId = document.getElementById('fe-grade-category')?.value || '';
        const course = (this._courseData || {})[courseId];
        const cat = catId && course && Array.isArray(course.gradeCategories) ? course.gradeCategories.find(c => c && String(c.id) === catId) : null;
        const gradeCategory = cat ? { id: cat.id, name: cat.name || '' } : null;

        // Collect selected student emails if assigning individually
        let studentEmails = [];
        if (assigneeMode === 'INDIVIDUAL_STUDENTS') {
            studentEmails = Array.from(document.querySelectorAll('.fe-assignee-cb:checked')).map(cb => cb.value);
        }

        // Handle On Start Date mode (Opus suggestion)
        let finalPublishState = publishMode;
        let finalScheduledTime = scheduledTime;
        if (publishMode === 'ON_START_DATE') {
            const startDate = document.getElementById('fe-start-date').value;
            const now = new Date();
            // s730: 6:00 AM on the start date on her clock, in standard or daylight time (the hard-coded
            // -05:00 made it 7:00 AM after the Mar 14 clock change)
            const startIso = startDate ? localDateTimeToISO(startDate, '06:00') : null;
            const startDateTime = startIso ? new Date(startIso) : null;
            if (startDate && startDateTime > now) {
                finalPublishState = 'SCHEDULED';
                finalScheduledTime = startIso;
            } else {
                // Start date is today or past — publish immediately instead
                finalPublishState = 'PUBLISHED';
                finalScheduledTime = null;
            }
        }

        state._classroomPendingCreate = state._classroomPendingCreate || {};
        state._classroomPendingCreate[courseId] = {
            renderToken: this._renderToken,   // i302: created only by a save of this open of the form
            maxPoints,
            topicId,
            publishState: finalPublishState,
            scheduledTime: finalScheduledTime,
            assigneeMode,
            studentEmails,
            gradeCategory,
        };

        // Show visual confirmation
        const cwSelect = document.getElementById('fe-classroom-cw');
        cwSelect.innerHTML = '<option value="PENDING_CREATE" selected>Will create on Save</option>';
        this._showCwButtons('pending');

        ui.showToast('Assignment will be created in Classroom when you save', 'info');
        this.updateAllSummaries();
    },

    updateCoursework: async function() {
        const courseId = document.getElementById('fe-classroom-course').value;
        const cwId = document.getElementById('fe-classroom-cw').value;
        if (!courseId || !cwId || cwId === 'PENDING_CREATE') {
            ui.showToast('No linked Classroom assignment to update', 'error');
            return;
        }

        const title = document.getElementById('fe-name').value.trim();
        const maxPoints = parseInt(document.getElementById('fe-classroom-max-points').value) || 100;
        const endDate = document.getElementById('fe-end-date').value;
        const webhook = appStorage.local.getItem('webhook_wildcat');
        const token = appStorage.local.getItem('webhook_token') || '';

        if (!webhook) {
            ui.showToast('No webhook configured', 'error');
            return;
        }

        try {
            const payload = {
                token: token,
                action: 'update_classroom_coursework',
                courseId: courseId,
                courseWorkId: cwId,
                title: title,
                maxPoints: maxPoints
            };
            if (endDate && endDate > getTodayString()) payload.dueDate = endDate;   // s730: today on her calendar, not UTC
            // The same links a new assignment gets. The webhook (P29f) lists the ones not attached yet in
            // the description; it's always sent, even empty, so removing the last link clears that list.
            payload.materials = hubSync.classroomMaterials(this._data?.activity?.sitePageUrl || null, title, this._materials, this._resourceLinks);

            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            const result = await resp.json();

            if (result.status === 'success') {
                // P29f's webhook also says how many links the description lists (older webhooks don't)
                const linkNote = result.linksInDescription > 0 ? ' · ' + result.linksInDescription + ' link' + (result.linksInDescription === 1 ? '' : 's') + ' listed in the description' : '';
                sendWords.toast('✓ Updated in Classroom: ' + result.title + ' (' + result.maxPoints + ' pts)' + linkNote, 'success', 'Classroom not updated');
                if (result.linksError) ui.showToast('Links not added to the description: ' + result.linksError, 'warning');
            } else {
                ui.showToast('Update failed: ' + (result.message || 'Unknown error'), 'error');
            }
        } catch (err) {
            ui.showToast('Classroom error: ' + err.message, 'error');
        }
    },

    _processPendingClassroomCreates: async function(activityData, name, description, endDate, formToken) {
        const pendingCreates = state._classroomPendingCreate || {};
        // i302: only the creates chosen in the form being saved, so a link lands on the assignment it was made for
        const pendingCourseIds = Object.keys(pendingCreates).filter(c => pendingCreates[c].renderToken === formToken);
        if (pendingCourseIds.length === 0) return;

        const webhook = appStorage.local.getItem('webhook_wildcat');
        const token = appStorage.local.getItem('webhook_token') || '';
        if (!webhook) return;

        const links = activityData.classroomLinks || {};

        for (const courseId of pendingCourseIds) {
            try {
                const pending = pendingCreates[courseId];
                const payload = {
                    token,
                    action: 'create_classroom_coursework',
                    courseId,
                    title: name,
                    maxPoints: pending.maxPoints
                };
                if (description) payload.description = description;
                if (endDate && endDate > getTodayString()) payload.dueDate = endDate;

                // Sprint 11 additions
                if (pending.topicId) payload.topicId = pending.topicId;
                if (pending.publishState) payload.publishState = pending.publishState;
                if (pending.scheduledTime) payload.scheduledTime = pending.scheduledTime;
                if (pending.gradeCategory) payload.gradeCategory = pending.gradeCategory;
                if (pending.assigneeMode === 'INDIVIDUAL_STUDENTS' && pending.studentEmails?.length > 0) {
                    payload.assigneeMode = 'INDIVIDUAL_STUDENTS';
                    payload.studentEmails = pending.studentEmails;
                }
                // Site Page URL from the form (so a new assignment gets it too, X15), and each link
                // only once: Classroom rejects duplicate materials (plan row 1-12, backlog #5)
                // Her links request (1 Oct): the resource links go to Classroom too, each link once
                const sitePageUrl = activityData.sitePageUrl || this._data?.activity?.sitePageUrl || null;
                const capped = hubSync.forCreate(hubSync.classroomMaterials(sitePageUrl, name, this._materials, this._resourceLinks));
                if (capped.materials.length > 0) {
                    payload.materials = capped.materials;
                }

                const resp = await webhookFetch(webhook, { method: 'POST', body: JSON.stringify(payload) });
                const result = await resp.json();

                if (result.status === 'success') {
                    if (!betaSend.stopped(result)) links[courseId] = result.courseworkId;   // B2W (i615): no made-up link
                    sendWords.toast('✓ Created "' + result.title + '" in Classroom' + hubSync.leftNote(capped.left), 'success', 'not created in Classroom');
                } else {
                    ui.showToast('Classroom create failed: ' + (result.message || 'Unknown error'), 'error');
                    // Reset UI so teacher can retry on next save
                    const cwSelect = document.getElementById('fe-classroom-cw');
                    if (cwSelect) cwSelect.innerHTML = '<option value="">Select assignment...</option>';
                    const createBtn = document.getElementById('fe-create-cw-btn');
                    if (createBtn) createBtn.style.display = '';
                }
            } catch (err) {
                ui.showToast('Classroom error: ' + err.message, 'error');
                // Reset UI so teacher can retry on next save
                const cwSelect = document.getElementById('fe-classroom-cw');
                if (cwSelect) cwSelect.innerHTML = '<option value="">Select assignment...</option>';
                const createBtn = document.getElementById('fe-create-cw-btn');
                if (createBtn) createBtn.style.display = '';
            }
        }

        activityData.classroomLinks = Object.keys(links).length > 0 ? links : null;
    },

    _saveCheckpoints: async function(activityId) {
        const cpRows = document.querySelectorAll('.fe-checkpoint-row');
        const existingCps = await db.checkpoints.where('activityId').equals(activityId).toArray();
        const existingIds = new Set(existingCps.map(cp => cp.id));
        const keptIds = new Set();

        for (let i = 0; i < cpRows.length; i++) {
            const row = cpRows[i];
            const cpData = {
                activityId,
                number: i + 1,
                title: row.querySelector('.fe-cp-title').value.trim(),
                description: row.querySelector('.fe-cp-desc').value.trim(),
                suggestedDate: row.querySelector('.fe-cp-date').value || null,
                milestone: row.querySelector('.fe-cp-milestone')?.value.trim() || '',
                lookFor: row.querySelector('.fe-cp-lookfor')?.value.trim() || '',
                questions: Array.from(row.querySelectorAll('.checkpoint-qa-row')).map(qaRow => ({
                    question: qaRow.querySelector('.cp-question').value.trim(),
                    expectedResponse: qaRow.querySelector('.cp-expected-response').value.trim()
                })).filter(qa => qa.question || qa.expectedResponse),
                updatedAt: new Date().toISOString()
            };

            const existingId = parseInt(row.dataset.cpId);
            if (existingId && existingIds.has(existingId)) {
                // Carry forward fields that have no UI inputs (set via JSON import)
                const existingCp = existingCps.find(cp => cp.id === existingId);
                if (existingCp) {
                    if (existingCp.skillsAssessable) cpData.skillsAssessable = existingCp.skillsAssessable;
                    if (existingCp.certificationDemos) cpData.certificationDemos = existingCp.certificationDemos;
                    // i422: the level lines as edited in the row (or carried forward if it couldn't show them)
                    const skillLevels = this._readLevelLines(row, existingCp);
                    if (skillLevels !== undefined) cpData.skillLevels = skillLevels;
                }
                await db.checkpoints.update(existingId, cpData);
                keptIds.add(existingId);
            } else if (cpData.title) {
                cpData.createdAt = new Date().toISOString();
                await db.checkpoints.add(cpData);
            }
        }

        // s620 (i233): a removed checkpoint takes its completions with it (they were left behind as
        // orphans), and both go on the deletion list, so they stay gone on the other device.
        // R5 fix 3: never silently. One with completion records goes only when its removal was
        // confirmed (the ✕ question: noteCheckpointRemovalConfirmed); otherwise it is kept, with its
        // completions, at the end of the list, and she is told.
        const removedIds = [...existingIds].filter(id => !keptIds.has(id));
        const go = [], keptBack = [];
        for (const id of removedIds) {
            const n = await db.checkpointCompletions.where('checkpointId').anyOf(deletionLog.idKeys(id)).count();
            if (n > 0 && !this._cpRemovalConfirmed.has(String(id))) keptBack.push(id); else go.push(id);
        }
        if (go.length) await deletionLog.removeWithChildren('checkpoints', go);
        for (let i = 0; i < keptBack.length; i++) await db.checkpoints.update(keptBack[i], { number: cpRows.length + i + 1 });
        this._cpRemovalConfirmed.clear();
        if (keptBack.length && typeof ui !== 'undefined') {
            ui.showToast(`${keptBack.length} checkpoint${keptBack.length === 1 ? '' : 's'} with completion records ${keptBack.length === 1 ? 'was' : 'were'} kept (added back at the end). To delete ${keptBack.length === 1 ? 'it' : 'them'} and ${keptBack.length === 1 ? 'its' : 'their'} completion records on both devices, remove ${keptBack.length === 1 ? 'it' : 'them'} with ✕, answer OK, then Save.`, 'warning', 12000);
        }
    },

    // R5 fix 3: checkpoint ids whose removal she confirmed in this form (#136's ✕ question calls
    // noteCheckpointRemovalConfirmed after OK). Cleared after each save.
    _cpRemovalConfirmed: new Set(),
    noteCheckpointRemovalConfirmed: function(cpId) {
        if (cpId !== undefined && cpId !== null && cpId !== '') this._cpRemovalConfirmed.add(String(cpId));
    },

    _saveLinkedStandards: async function(activityId, tickedIds) {
        // s620 (i233): a link still ticked stays the same record; only unticked links are deleted
        // (each deletion goes on the synced list), and only newly ticked ones are added
        // B19: the one editor passes its ticked ids; Full Edit reads its own boxes, as before
        const tickedList = Array.isArray(tickedIds) ? tickedIds.map(id => parseInt(id)) : Array.from(document.querySelectorAll('.fe-standard-cb:checked')).map(cb => parseInt(cb.value));
        const existing = await db.activityStandards.where('activityId').equals(activityId).toArray();
        const ticked = new Set(tickedList.map(String));
        const have = new Set();
        for (const link of existing) {
            if (ticked.has(String(link.standardId)) && !have.has(String(link.standardId))) { have.add(String(link.standardId)); continue; }
            await db.activityStandards.delete(link.id);
        }
        const checked = tickedList.filter(id => !have.has(String(id)));
        for (const sid of checked) {
            if (have.has(String(sid))) continue;
            have.add(String(sid));
            await db.activityStandards.add({
                activityId,
                standardId: sid,
                updatedAt: new Date().toISOString()
            });
        }
    },

    _saveLinkedSkills: async function(activityId, tickedIds) {
        // Links on retired or merged-away skills aren't shown here, so they're kept as they are
        // (hidden history, P16 C3); only the visible links are replaced by the ticked boxes.
        // s620 (i233): a link still ticked stays the same record; only unticked links are deleted
        // (each deletion goes on the synced list), and only newly ticked ones are added.
        // B19: the one editor passes its ticked ids; Full Edit reads its own boxes, as before
        const tickedList = Array.isArray(tickedIds) ? tickedIds.map(id => parseInt(id)) : Array.from(document.querySelectorAll('.fe-skill-cb:checked')).map(cb => parseInt(cb.value));
        const hidden = await getHiddenSkillIds();
        const existing = await db.activitySkills.where('activityId').equals(activityId).toArray();
        const ticked = new Set(tickedList.map(String));
        const have = new Set();
        for (const link of existing) {
            if (link.deletedAt || hidden.has(link.skillId)) continue;
            if (ticked.has(String(link.skillId)) && !have.has(String(link.skillId))) { have.add(String(link.skillId)); continue; }
            await db.activitySkills.delete(link.id);
        }
        const checked = tickedList.filter(id => !have.has(String(id)));
        for (const kid of checked) {
            if (have.has(String(kid))) continue;
            have.add(String(kid));
            await db.activitySkills.add({
                activityId,
                skillId: kid,
                updatedAt: new Date().toISOString()
            });
        }
    },

    _pushRubricToClassroom: async function(activityId, activityData, rubric) {
      if (!activityData.classroomLinks) return;

      const webhook = appStorage.local.getItem('webhook_wildcat');
      const token = appStorage.local.getItem('webhook_token') || '';
      if (!webhook) return;

      const links = activityData.classroomLinks;
      const levels = rubric.levels || [];
      const pointsPerLevel = levels.map((_, i) => levels.length - i);

      const criteria = (rubric.criteria || []).map(c => ({
          title: c.name,
          description: '',
          levels: levels.map((levelName, i) => ({
              title: levelName,
              description: c.descriptions?.[i] || '',
              points: pointsPerLevel[i]
          }))
      }));

      for (const courseId of Object.keys(links)) {
          const courseWorkId = links[courseId];
          if (!courseWorkId || courseWorkId === 'PENDING_CREATE') continue;

          try {
              const resp = await webhookFetch(webhook, {
                  method: 'POST',
                  body: JSON.stringify({
                      token, action: 'create_classroom_rubric',
                      courseId, courseWorkId, criteria
                  })
              });
              const result = await resp.json();

              if (result.status === 'success') {
                  sendWords.toast('Rubric synced to Classroom', 'success', 'the rubric not sent to Classroom');
              } else {
                  console.warn('Rubric push failed:', result.message);
                  if (result.message && result.message.includes('UserIneligibleToModifyRubrics')) {
                      ui.showToast('Rubric sync requires a premium Google Workspace for Education license', 'warning');
                  } else if (result.message && result.message.includes('not found')) {
                      ui.showToast('Rubric push not available — may require Google Developer Preview enrollment', 'warning');
                  } else {
                      ui.showToast('Rubric sync error: ' + result.message, 'error');
                  }
              }
          } catch (err) {
              console.error('Rubric push error:', err);
          }
      }
  },
};
