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
