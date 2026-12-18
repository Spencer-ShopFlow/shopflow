// ----------------------------------------
// DASHBOARD PAGE
// ----------------------------------------

// s920: privacy mode, for when her screen is on the projector. Counts only: no student names or
// emails anywhere on the dashboard (team names are fine). Off by default; remembered on this
// device only (localStorage, never synced). Every dashboard part that shows a name checks isOn()
// when it draws, and draws a count instead; parts added later (R2's "For you") must not render.
const privacyMode = {
    KEY: 'dashboard-privacy-mode',

    isOn: function() {
        try { return appStorage.local.getItem(this.KEY) === 'on'; } catch (e) { return false; }
    },

    set: function(on) {
        try {
            if (on) appStorage.local.setItem(this.KEY, 'on');
            else appStorage.local.removeItem(this.KEY);
        } catch (e) { /* storage unavailable: stays as it was for this visit */ }
    },

    // "3 students absent" style line, counts only
    countHtml: function(text) {
        return `<p class="privacy-count">${escapeHtml(text)}</p>`;
    },

    plural: function(n, one, many) {
        return `${n} ${n === 1 ? one : many}`;
    }
};

pages.dashboard = {
    // i419 (b102): "Last automatic backup failed: <date>" from the failure autoBackup stores in this
    // device's appStorage.local. The next automatic backup that works removes it (autoBackup.save).
    renderBackupFailure: function() {
        const line = document.getElementById('dashboard-backup-failure');
        if (!line) return;
        const stored = appStorage.local.getItem('auto-backup-last-failure') || '';
        if (!stored) {
            line.style.display = 'none';
            line.textContent = '';
            return;
        }
        const space = stored.indexOf(' ');
        const iso = space > 0 ? stored.slice(0, space) : stored;
        const reason = space > 0 ? stored.slice(space + 1).trim() : '';
        const when = new Date(iso);
        const date = isNaN(when.getTime()) ? 'date unknown'
            : when.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        line.textContent = `Last automatic backup failed: ${date}${reason ? ` (${reason})` : ''}. Export a backup by hand (Settings → Data → Export JSON). This line goes away after the next automatic backup works.`;
        line.style.display = '';
    },

    render: async function() {
        // s920: the privacy-mode toggle and banner reflect this device's setting on every render
        this.renderPrivacyState();
        // Update the date displayed on the dashboard
        const dateElement = document.getElementById('dashboard-date');
        const today = new Date();
        // R2 header: the day of the week as a small label, the date as h1, the sync line
        dateElement.textContent = today.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
        const dayElement = document.getElementById('dashboard-day');
        if (dayElement) dayElement.textContent = today.toLocaleDateString('en-US', { weekday: 'long' });
        this.renderSyncLine();
        this.loadNowCard();

        // i419 (b102): a failed automatic backup stays visible here, even if the PIN screen covered its toast
        this.renderBackupFailure();

        // Sprint 13.3: Render quick action buttons
        await this.renderQuickActions();

        // Onboarding: Show setup progress card if setup is incomplete
        await this.renderSetupCard();

        try {
            // Get today's date string in LOCAL timezone, not UTC
            const todayString = getTodayString();
            console.log('Dashboard looking for:', todayString);

            // Query the database for today's attendance records
            const attendanceRecords = await db.attendance
                .where('date')
                .equals(todayString)
                .toArray();

            // Get enrollments filtered to active school year + deduplicated
            // Exclude soft-deleted students so their orphaned enrollments don't inflate counts
            const activeYear = await getActiveSchoolYear();
            const periodYearMapSetting = await db.settings.get('period-year-map');
            const periodYearMap = periodYearMapSetting ? periodYearMapSetting.value : {};
            const allStudents = excludeDeleted(await db.students.toArray());
            const activeStudentIds = new Set(allStudents.map(s => s.id));
            const rawEnrollments = await db.enrollments.toArray();
            const enrollmentSeen = new Set();
            const allEnrollments = rawEnrollments.filter(e => {
                if (e.schoolYear && e.schoolYear !== activeYear) return false;
                if (enrollmentEnded(e, todayString)) return false;   // i430
                if (!activeStudentIds.has(e.studentId)) return false;
                const key = `${e.studentId}-${e.period}`;
                if (enrollmentSeen.has(key)) return false;
                enrollmentSeen.add(key);
                return true;
            });

            // Build a Set of all enrolled studentId-period combos
            const enrolledCombos = new Set();
            allEnrollments.forEach(e => {
                enrolledCombos.add(`${e.studentId}-${e.period}`);
            });

            // Filter attendance to ONLY enrolled students in non-wildcat periods
            // and exclude unmarked records (not yet real attendance)
            const enrolledAttendance = attendanceRecords.filter(r => {
                return r.period !== 'wildcat'
                    && r.status !== 'unmarked'
                    && enrolledCombos.has(`${r.studentId}-${r.period}`);
            });

            // Determine which periods have had attendance taken today
            const periodsWithAttendance = new Set(enrolledAttendance.map(r => r.period));

            // Denominator = enrolled students in ONLY the periods where attendance was taken
            const enrolledInActivePeriods = allEnrollments.filter(e =>
                periodsWithAttendance.has(String(e.period))
            );
            const totalEnrolledSlots = enrolledInActivePeriods.length;

            // Count statuses
            const presentCount = enrolledAttendance.filter(r => r.status === 'present').length;
            const lateCount = enrolledAttendance.filter(r => r.status === 'late').length;
            const absentCount = enrolledAttendance.filter(r => r.status === 'absent').length;

            const totalPresent = presentCount + lateCount;

            // Percentage based on only periods with attendance taken
            const percentPresent = totalEnrolledSlots > 0
                ? Math.round((totalPresent / totalEnrolledSlots) * 100)
                : 0;

            document.getElementById('stats-present').textContent = `${percentPresent}%`;

            // Absent count = unique absent STUDENTS (not records), matching the name list
            const absentRecords = enrolledAttendance.filter(r => r.status === 'absent');
            const uniqueAbsentStudentIds = new Set(absentRecords.map(r => r.studentId));
            document.getElementById('stats-absent').textContent = uniqueAbsentStudentIds.size;

            // Display absent students (deduplicated by student ID)
            const absentListContainer = document.getElementById('dashboard-absent-list');

            if (uniqueAbsentStudentIds.size > 0 && privacyMode.isOn()) {
                absentListContainer.innerHTML = privacyMode.countHtml(`${privacyMode.plural(uniqueAbsentStudentIds.size, 'student', 'students')} absent`);
            } else if (uniqueAbsentStudentIds.size > 0) {
                absentListContainer.innerHTML = '';

                const absentStudentObjects = await db.students
                    .where('id').anyOf([...uniqueAbsentStudentIds].map(id => parseInt(id)))
                    .toArray();
                const absentStudentMap = new Map(absentStudentObjects.map(s => [String(s.id), s]));

                for (const studentId of uniqueAbsentStudentIds) {
                    const student = absentStudentMap.get(String(studentId));
                    // Find which periods this student is absent from
                    const absentPeriods = absentRecords
                        .filter(r => r.studentId === studentId)
                        .map(r => `P${r.period}`)
                        .join(', ');
                    const nameTag = document.createElement('div');
                    nameTag.className = 'badge badge--error';
                    nameTag.style.margin = '2px';
                    nameTag.textContent = student ? `${displayName(student)} (${absentPeriods})` : 'Unknown';
                    absentListContainer.appendChild(nameTag);
                }
            } else {
                absentListContainer.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic; padding: var(--space-md);">All students present!</p>';
            }

            const progressBar = document.getElementById('stats-progress');
            if (progressBar) {
                progressBar.style.width = `${percentPresent}%`;
            }
            const progressPct = document.getElementById('stats-progress-pct');   // B06: the percent beside the bar
            if (progressPct) progressPct.textContent = `${percentPresent}%`;
            
        } catch (error) {
        console.error('Dashboard Stats Error:', error);
    }

    // Fire all independent sections concurrently
    this.loadActiveSchedule();
    this.loadStationIssues();
    this.processWildcatSchedule().then(() => {
        this.loadWildcatRoster();
        this.loadWildcatTasks();
    });
    autoTasks.generate().then(() => this.loadTasks());
    this.loadActiveAssignments();
    this.loadBehindList();
    this.startAutoCheckTimer();
    alertsEngine.refresh().then(() => { this.loadAlerts(); this.loadForYou(); });
    this.loadTodaysEvents();
    },

renderSetupCard: async function() {
    const card = document.getElementById('dashboard-setup-card');
    const checklist = document.getElementById('setup-checklist');
    const dismissBtn = document.getElementById('setup-card-dismiss');
    if (!card || !checklist) return;

    // If teacher already dismissed, hide and bail
    const completedFlag = await db.settings.get('setup-complete');
    if (completedFlag && completedFlag.value === true) {
        card.style.display = 'none';
        return;
    }

    // Run the four checks
    const classCount = await db.classes.count();
    const yearStart = await db.settings.get('school-year');
    const periodMap = await db.settings.get('period-year-map');
    const allStudents = excludeDeleted(await db.students.toArray());

    const steps = [
        {
            label: 'Create at least one class',
            done: classCount > 0,
            action: () => { router.navigate('settings'); setTimeout(() => { const tab = document.querySelector('[data-tab="classes"]'); if (tab) tab.click(); }, 100); }
        },
        {
            label: 'Set school year dates',
            done: !!(yearStart && yearStart.value && yearStart.value.start),
            action: () => { router.navigate('settings'); setTimeout(() => { const tab = document.querySelector('[data-tab="school-year"]'); if (tab) tab.click(); }, 100); }
        },
        {
            label: 'Map periods to classes',
            done: !!(periodMap && periodMap.value && Object.values(periodMap.value).some(v => v)),
            action: () => { router.navigate('settings'); setTimeout(() => { const tab = document.querySelector('[data-tab="classes"]'); if (tab) tab.click(); }, 100); }
        },
        {
            label: 'Add students',
            done: allStudents.length > 0,
            action: () => { router.navigate('students'); }
        }
    ];

    const allDone = steps.every(s => s.done);

    if (allDone) {
        // Show a dismissible "You're all set!" banner
        checklist.innerHTML = '';
        const banner = document.createElement('div');
        banner.className = 'setup-card__done-banner';
        banner.textContent = 'You\'re all set! Your classroom is configured.';
        checklist.appendChild(banner);
        dismissBtn.style.display = '';
        card.style.display = '';
        return;
    }

    // Build the checklist UI
    checklist.innerHTML = '';
    dismissBtn.style.display = 'none';

    steps.forEach(step => {
        const row = document.createElement('div');
        row.className = 'setup-card__item ' + (step.done ? 'setup-card__item--done' : 'setup-card__item--pending');

        const icon = document.createElement('span');
        icon.className = 'setup-card__icon';
        icon.textContent = step.done ? 'Done' : 'To do';

        const label = document.createElement('span');
        label.textContent = step.label;

        row.appendChild(icon);
        row.appendChild(label);

        if (!step.done) {
            row.onclick = step.action;
        }

        checklist.appendChild(row);
    });

    card.style.display = '';
},

dismissSetupCard: async function() {
    await db.settings.put({ key: 'setup-complete', value: true });
    const card = document.getElementById('dashboard-setup-card');
    if (card) card.style.display = 'none';
    ui.showToast('Setup card dismissed. You can always adjust settings later.', 'success');
},

initPullToRefresh: function() {
    // Only attach once
    if (this._pullInitialized) return;
    this._pullInitialized = true;

    const scrollContainer = document.querySelector('.main-content');
    if (!scrollContainer) return;

    // PC guard — no touch, no pull-to-refresh
    if (!('ontouchstart' in window)) return;

    let startY = 0;
    let pulling = false;
    let refreshing = false;
    const pullResistance = 0.4;
    const triggerThreshold = 60;
    const maxPull = 80;

    const indicator = document.getElementById('dashboard-pull-indicator');
    const dashboardPage = document.getElementById('page-dashboard');
    const iconEl = indicator ? indicator.querySelector('.pull-indicator__icon') : null;
    const textEl = indicator ? indicator.querySelector('.pull-indicator__text') : null;

    scrollContainer.addEventListener('touchstart', (e) => {
        // Only active on dashboard page
        if (dashboardPage.classList.contains('hidden')) return;
        if (refreshing) return;
        if (scrollContainer.scrollTop > 0) return;

        startY = e.touches[0].clientY;
        pulling = true;
    }, { passive: true });

    scrollContainer.addEventListener('touchmove', (e) => {
        if (!pulling || refreshing) return;
        if (dashboardPage.classList.contains('hidden')) { pulling = false; return; }

        const deltaY = e.touches[0].clientY - startY;
        if (deltaY <= 0) {
            // Scrolling up — cancel pull
            if (indicator) indicator.style.display = 'none';
            return;
        }

        // Check if we're still at the top
        if (scrollContainer.scrollTop > 0) {
            pulling = false;
            if (indicator) indicator.style.display = 'none';
            return;
        }

        e.preventDefault(); // Suppress native pull-to-refresh

        const pullDistance = Math.min(deltaY * pullResistance, maxPull);

        if (indicator) {
            indicator.style.display = 'flex';
            indicator.style.height = pullDistance + 'px';
        }

        if (pullDistance >= triggerThreshold) {
            if (iconEl) { iconEl.textContent = '↑'; iconEl.classList.add('pull-indicator__icon--flipped'); }
            if (textEl) textEl.textContent = 'Release to refresh';
        } else {
            if (iconEl) { iconEl.textContent = '↓'; iconEl.classList.remove('pull-indicator__icon--flipped'); }
            if (textEl) textEl.textContent = 'Pull to refresh';
        }
    }, { passive: false });

    const endPull = () => {
        if (!pulling || refreshing) return;
        pulling = false;

        const currentHeight = indicator ? parseInt(indicator.style.height) || 0 : 0;

        if (currentHeight >= triggerThreshold) {
            // Trigger refresh
            refreshing = true;
            if (iconEl) { iconEl.textContent = '↻'; iconEl.className = 'pull-indicator__icon pull-indicator__icon--spinning'; }
            if (textEl) textEl.textContent = 'Refreshing…';
            if (indicator) indicator.style.height = '40px';

            this.doPullRefresh().then(() => {
                // Ensure spinner shows for at least 300ms
                setTimeout(() => {
                    refreshing = false;
                    if (indicator) {
                        indicator.style.display = 'none';
                        indicator.style.height = '';
                    }
                    if (iconEl) iconEl.className = 'pull-indicator__icon';
                    ui.showToast('Dashboard refreshed', 'success');
                }, 300);
            });
        } else {
            // Spring back
            if (indicator) {
                indicator.style.transition = 'height 200ms ease-out';
                indicator.style.height = '0px';
                setTimeout(() => {
                    indicator.style.display = 'none';
                    indicator.style.transition = '';
                    indicator.style.height = '';
                }, 200);
            }
        }
    };

    scrollContainer.addEventListener('touchend', endPull);
    scrollContainer.addEventListener('touchcancel', endPull);
},

doPullRefresh: async function() {
    try {
        await this.render();
        // Also trigger drive sync pull if available
        if (typeof driveSyncPull !== 'undefined') {
            await driveSyncPull.checkOnLoad();
        }
    } catch (error) {
        console.error('Pull-to-refresh error:', error);
    }
},

updateHeaderPeriod: function() {
    const headerPeriod = document.getElementById('period-select');
    // If we have a detected period, set the header dropdown to match it
    if (headerPeriod && state.currentPeriod) {
        headerPeriod.value = state.currentPeriod;
    }
},

loadWildcatTasks: async function() {
    const container = document.getElementById('wildcat-tasks-list');
    const section = document.getElementById('dashboard-wildcat-tasks');
    
    const isAutomationEnabled = appStorage.local.getItem('automations-enabled') === 'true'; 
    if (isAutomationEnabled) {
        if (section) section.classList.add('hidden');
        return;
    }

    const today = new Date();
    const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    try {
        const allStudents = excludeDeleted(await db.students.toArray());
        container.innerHTML = '';
        let hasPendingTasks = false;

        // --- SIGN-UP EMAILS: scheduled students not yet emailed (today or future only) ---
        const pendingSchedules = await db.wildcatSchedule
            .filter(r => (r.status === 'pending' || r.status === 'attendance-created') && r.targetDate >= todayString)
            .toArray();

        pendingSchedules.forEach(record => {
            const student = allStudents.find(s => s.id === record.studentId);
            if (!student) return;

            hasPendingTasks = true;
            const div = document.createElement('div');
            div.style.cssText = 'display: flex; align-items: center; gap: var(--space-sm); padding: var(--space-sm); border: 1px solid var(--color-border); border-radius: var(--radius-md); margin-bottom: var(--space-xs); background: var(--color-background);';
            div.id = `wildcat-task-signup-${record.id}`;
            div.innerHTML = `
                <input type="checkbox" id="wildcat-check-signup-${record.id}" onchange="pages.dashboard.markWildcatComplete(${record.id}, 'signup')">
                <label for="wildcat-check-signup-${record.id}" style="flex: 1; cursor: pointer;">
                    <strong>${escapeHtml(displayName(student))}</strong>${escapeHtml(student.wildcatTeacher) ? ` → ${escapeHtml(student.wildcatTeacher)}` : ''}
                    <div style="font-size: var(--type-label-size); color: var(--color-text-tertiary);">Sign-up Notification · ${escapeHtml(state.flexPeriodName)} on ${escapeHtml(record.targetDate)}</div>
                </label>
                <span class="badge badge--warning">Email Needed</span>
                <button onclick="pages.dashboard.cancelWildcatSignup(${record.id})" style="margin-left: var(--space-xs); background: none; border: 1px solid var(--color-error); color: var(--color-error); border-radius: var(--radius-sm); padding: 2px 8px; cursor: pointer; font-size: var(--type-label-size);">Cancel</button>
            `;
            container.appendChild(div);
        });

        // --- NO-SHOW EMAILS: DROP-IN students absent at Wildcat today ---
        // Enrolled Wildcat students don't need no-show emails (they're YOUR students)
        const wildcatAttendance = await db.attendance
            .where('[date+period]')
            .equals([todayString, 'wildcat'])
            .toArray();
        
        const enrolledWildcatIds = await pages.dashboard.wildcatEnrolledIds();
        
        const absentees = wildcatAttendance.filter(a => a.status === 'absent' && !enrolledWildcatIds.has(String(a.studentId)));
        
        // Check which have already been marked as emailed in wildcatSchedule
        const noshowSchedules = await db.wildcatSchedule
            .filter(r => r.targetDate === todayString && r.status === 'noshow-emailed')
            .toArray();
        const emailedStudentIds = new Set(noshowSchedules.map(r => r.studentId));

        absentees.forEach(record => {
            if (emailedStudentIds.has(parseInt(record.studentId))) return;
            
            const student = allStudents.find(s => s.id === parseInt(record.studentId));
            if (!student) return;
            
            hasPendingTasks = true;
            const div = document.createElement('div');
            div.style.cssText = 'display: flex; align-items: center; gap: var(--space-sm); padding: var(--space-sm); border: 1px solid var(--color-error); border-radius: var(--radius-md); margin-bottom: var(--space-xs); background: var(--warn-bg);';
            div.id = `wildcat-task-noshow-${record.studentId}`;
            div.innerHTML = `
                <input type="checkbox" id="wildcat-check-noshow-${record.studentId}" onchange="pages.dashboard.markWildcatComplete(${record.studentId}, 'noshow')">
                <label for="wildcat-check-noshow-${record.studentId}" style="flex: 1; cursor: pointer;">
                    <strong>${escapeHtml(displayName(student))}</strong>${escapeHtml(student.wildcatTeacher) ? ` → ${escapeHtml(student.wildcatTeacher)}` : ''}
                    <div style="font-size: var(--type-label-size); color: var(--color-error);">No-Show Notification</div>
                </label>
                <span class="badge badge--error">Email Needed</span>
            `;
            container.appendChild(div);
        });

        // The dashboard-wildcat-tasks id was lost on 1 May (a5a645a) and restored later; keep the guard
        if (section) section.classList.remove('hidden');
        if (!hasPendingTasks) {
            container.innerHTML = `<p style="color: var(--color-text-tertiary); font-style: italic;">No pending ${escapeHtml(state.flexPeriodName)} emails</p>`;
        } else if (privacyMode.isOn()) {
            // s920: counts only (the rows carry names); turn privacy mode off to tick them
            const n = container.children.length;
            container.innerHTML = privacyMode.countHtml(`${privacyMode.plural(n, 'email', 'emails')} needed`);
        }

    } catch (error) {
        console.error('Error loading wildcat tasks:', error);
        container.innerHTML = '<p style="color: var(--color-error);">Error loading tasks</p>';
    }
},

cancelWildcatSignup: async function(scheduleId) {
    if (!confirm(`Remove this student from the ${state.flexPeriodName} signup list?`)) return;
    try {
        await db.wildcatSchedule.update(scheduleId, { status: 'cancelled', updatedAt: new Date().toISOString() });
        ui.showToast(`${state.flexPeriodName} signup cancelled`, 'success');
    } catch (e) {
        console.error('Error cancelling signup:', e);
    }
    this.loadWildcatTasks();
    this.loadWildcatRoster();
},

markWildcatComplete: async function(id, taskType) {
    const checkbox = document.getElementById(`wildcat-check-${taskType}-${id}`);
    const taskDiv = document.getElementById(`wildcat-task-${taskType}-${id}`);
    
    if (checkbox.checked) {
        taskDiv.style.opacity = '0.5';
        taskDiv.querySelector('.badge').className = 'badge badge--success';
        taskDiv.querySelector('.badge').textContent = 'Email Sent';
        
        setTimeout(async () => {
            if (taskType === 'signup') {
                // Mark as emailed in the schedule record
                await db.wildcatSchedule.update(id, { status: 'emailed', updatedAt: new Date().toISOString() });
            } else if (taskType === 'noshow') {
                // Find and update the schedule record for this student today
                const today = new Date();
                const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
                const record = await db.wildcatSchedule
                    .filter(r => r.studentId === id && r.targetDate === todayString)
                    .first();
                if (record) {
                    await db.wildcatSchedule.update(record.id, { status: 'noshow-emailed', updatedAt: new Date().toISOString() });
                }
            }
            
            taskDiv.remove();
            
            const container = document.getElementById('wildcat-tasks-list');
            if (container.children.length === 0) {
                container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No pending Wildcat emails</p>';
            }
        }, 1000);
    }
},

loadStationIssues: async function() {
    const container = document.getElementById('station-issues-list');
    
    try {
        const today = getTodayString();
        
        // Get today's checkouts with "needs-work" status
        const issueCheckouts = await db.stationCheckouts
            .where('date')
            .equals(today)
            .toArray();
        
        const needsWork = issueCheckouts.filter(c => c.status === 'needs-work');
        
        if (needsWork.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No station issues today</p>';
            return;
        }
        
        // Load team names
        const allTeams = await db.teams.toArray();
        
        container.innerHTML = '';
        for (const checkout of needsWork) {
            const team = allTeams.find(t => t.id === checkout.teamId);
            if (!team) continue;
            
            const div = document.createElement('div');
            div.style.cssText = 'display: flex; align-items: center; justify-content: space-between; padding: var(--space-sm); border: 1px solid var(--color-warning); border-radius: var(--radius-md); margin-bottom: var(--space-xs); background: var(--warn-bg);';
            div.innerHTML = `
                <div>
                    <strong>${escapeHtml(team.name)}</strong>
                    <span style="color: var(--color-text-secondary); margin-left: var(--space-sm);">Period ${escapeHtml(checkout.period)}</span>
                </div>
                <button class="badge badge--warning" style="cursor: pointer; border: none;" onclick="pages.dashboard.resolveStationIssue(${checkout.id})">Mark Resolved</button>
            `;
            container.appendChild(div);
        }
        
    } catch (error) {
        console.error('Error loading station issues:', error);
        container.innerHTML = '<p style="color: var(--color-error);">Error loading station issues</p>';
    }
},

// Check if today is a no-Wildcat day (delay/early dismissal) and cancel pending schedules
// Also pre-create attendance records for today's scheduled students
processWildcatSchedule: async function() {
    const todayString = getTodayString();

    try {
        // Check if today is a no-Wildcat schedule
        const activeSchedule = await this.autoDetectSchedule();
        const noWildcatSchedules = ['2-hour-delay', '3-hour-delay', 'early-dismissal'];

        // s380: a schedule she picked by hand for today wins over the calendar, so the automatic
        // cancel never undoes it. It only ever stops the cancel (she chose a schedule with Wildcat);
        // it never starts one on a day the calendar calls normal.
        const manualSchedule = this.manualScheduleOverride();
        const overriddenToWildcat = !!manualSchedule && !noWildcatSchedules.includes(manualSchedule);

        if (noWildcatSchedules.includes(activeSchedule) && !overriddenToWildcat) {
            // Cancel all pending Wildcat schedules for today (including already-emailed)
            const todayScheduled = await db.wildcatSchedule
                .where('targetDate').equals(todayString)
                .filter(r => r.status === 'pending' || r.status === 'attendance-created' || r.status === 'emailed')
                .toArray();

            if (todayScheduled.length > 0) {
                for (const record of todayScheduled) {
                    await db.wildcatSchedule.update(record.id, { status: 'cancelled', updatedAt: new Date().toISOString() });
                }
                // Also remove any unmarked attendance records created for these students
                for (const record of todayScheduled) {
                    const att = await db.attendance
                        .where('[studentId+date+period]')
                        .equals([String(record.studentId), todayString, 'wildcat'])
                        .first();
                    if (att && att.status === 'unmarked') {
                        await db.attendance.delete(att.id);
                    }
                }
                ui.showToast(`${todayScheduled.length} Wildcat signup(s) cancelled — no Wildcat today (${activeSchedule})`, 'warning', 5000);
            }
            return;
        }

        // Normal day — pre-create attendance records for today's scheduled students
        await modals.createWildcatAttendanceRecords(todayString);

    } catch (err) {
        console.error('Error processing Wildcat schedule:', err);
    }
},

// s380: the schedule she chose by hand in the dashboard's schedule dropdown for today, or null.
// Read only: loadActiveSchedule clears an old or broken override.
manualScheduleOverride: function() {
    try {
        const override = JSON.parse(appStorage.local.getItem('schedule-override') || 'null');
        return override && override.date === getTodayString() && override.schedule ? override.schedule : null;
    } catch (e) {
        return null;
    }
},

// i132: the students permanently enrolled in Wildcat: an enrollment in the Wildcat period for the
// active school year (or with no year), not removed. The same rule as attendance's save, so a
// student whose only Wildcat enrollment is from an old year counts as a drop-in here too.
wildcatEnrolledIds: async function() {
    const activeYear = await getActiveSchoolYear();
    const rows = await db.enrollments
        .filter(e => String(e.period) === 'wildcat' && !e.deletedAt && (e.schoolYear === activeYear || !e.schoolYear) && !enrollmentEnded(e))   // i430: not ended
        .toArray();
    return new Set(rows.map(e => String(e.studentId)));
},

loadWildcatRoster: async function() {
    const container = document.getElementById('wildcat-noshows-list');
    
    try {
        const todayString = getTodayString();
        
        // Get who's enrolled in Wildcat regularly (this school year only, i132)
        const enrolledStudentIds = await pages.dashboard.wildcatEnrolledIds();
        
        // Get today's Wildcat attendance
        const wildcatAttendance = await db.attendance
            .where('[date+period]')
            .equals([todayString, 'wildcat'])
            .toArray();
        
        // Filter to ONLY drop-ins (students NOT regularly enrolled)
        const dropInRecords = wildcatAttendance.filter(record => 
            !enrolledStudentIds.has(String(record.studentId))
        );

        // Also include pending students from wildcatSchedule for today
        const pendingStudentIds = [];
        try {
            const todayScheduled = await db.wildcatSchedule
                .where('targetDate').equals(todayString)
                .filter(r => ['pending', 'attendance-created', 'emailed'].includes(r.status))
                .toArray();
            todayScheduled.forEach(record => {
                const alreadyInRecords = dropInRecords.some(r => String(r.studentId) === String(record.studentId));
                const alreadyEnrolled = enrolledStudentIds.has(String(record.studentId));
                if (!alreadyInRecords && !alreadyEnrolled) {
                    pendingStudentIds.push(record.studentId);
                }
            });
        } catch (e) { /* ignore */ }

        if (dropInRecords.length === 0 && pendingStudentIds.length === 0) {
            container.innerHTML = `<p style="color: var(--color-text-tertiary); font-style: italic;">No ${escapeHtml(state.flexPeriodName)} drop-ins today</p>`;
            document.getElementById('btn-send-roster-emails').style.display = 'none';
            return;
        }

        // Show the Notify Teachers button if automations are enabled and webhook is set
        const rosterBtn = document.getElementById('btn-send-roster-emails');
        const automationsOn = appStorage.local.getItem('automations-enabled') === 'true';
        const webhookExists = !!appStorage.local.getItem('webhook_wildcat');
        rosterBtn.style.display = (automationsOn && webhookExists) ? 'inline-flex' : 'none';
        
        // Get student names
        const allStudents = excludeDeleted(await db.students.toArray());
        const renderedStudentIds = new Set();

        // Display drop-in roster
        container.innerHTML = '';
        dropInRecords.forEach(record => {
            const student = allStudents.find(s => s.id === parseInt(record.studentId));
            if (!student) return;
            if (renderedStudentIds.has(student.id)) return;
            renderedStudentIds.add(student.id);
            
            let statusText, badgeClass, borderColor, bgColor;
            
            // Check the three possible states:
            if (record.status === 'unmarked') {
                statusText = 'Pending';
                badgeClass = 'badge--warning'; 
                borderColor = 'var(--caution)'; 
                bgColor = 'var(--caution-bg)';
            } else if (record.status === 'present' || record.status === 'late') {
                statusText = 'Showed up';
                badgeClass = 'badge--success';
                borderColor = 'var(--color-success)';
                bgColor = 'var(--ok-bg)';
            } else {
                statusText = 'No-show';
                badgeClass = 'badge--error';
                borderColor = 'var(--color-error)';
                bgColor = 'var(--warn-bg)';
            }
            
            const div = document.createElement('div');
            div.style.cssText = `display: flex; align-items: center; justify-content: space-between; padding: var(--space-sm); border: 1px solid ${borderColor}; border-radius: var(--radius-md); margin-bottom: var(--space-xs); background: ${bgColor};`;
            div.innerHTML = `
                <strong>${escapeHtml(displayName(student))}</strong>
                <span class="badge ${badgeClass}">${statusText}</span>
            `;
            container.appendChild(div);
        });

        // Render pending students (signed up but not yet pre-processed into attendance)
        const allStudents2 = allStudents; // already loaded above
        pendingStudentIds.forEach(id => {
            const student = allStudents2.find(s => s.id === parseInt(id));
            if (!student) return;
            if (renderedStudentIds.has(student.id)) return;
            renderedStudentIds.add(student.id);

            const div = document.createElement('div');
            div.style.cssText = `display: flex; align-items: center; justify-content: space-between; padding: var(--space-sm); border: 1px solid var(--caution); border-radius: var(--radius-md); margin-bottom: var(--space-xs); background: var(--caution-bg);`;
            div.innerHTML = `
                <strong>${escapeHtml(displayName(student))}</strong>
                <span class="badge badge--warning">Expected (pending)</span>
            `;
            container.appendChild(div);
        });

        // s920: counts only
        if (privacyMode.isOn()) {
            container.innerHTML = privacyMode.countHtml(`${privacyMode.plural(renderedStudentIds.size, 'drop-in', 'drop-ins')} today`);
        }
        
    } catch (error) {
        console.error('Error loading Wildcat roster:', error);
        container.innerHTML = '<p style="color: var(--color-error);">Error loading roster</p>';
    }
},

sendRosterNotifications: async function() {
    // Step 1: Check that automations are on and webhook exists
    const webhookUrl = appStorage.local.getItem('webhook_wildcat');
    const automationsEnabled = appStorage.local.getItem('automations-enabled') === 'true';

    if (!automationsEnabled || !webhookUrl) {
        ui.showToast('Email automations are not enabled. Turn them on in Settings.', 'error');
        return;
    }

    const todayString = getTodayString();

    try {
        // Step 2: Gather all drop-in students for today
        // (This mirrors the same logic loadWildcatRoster uses)
        const allStudents = excludeDeleted(await db.students.toArray());

        // Figure out who is PERMANENTLY enrolled in Wildcat this school year (we skip these)
        const enrolledStudentIds = await pages.dashboard.wildcatEnrolledIds();

        // Get today's Wildcat attendance records, keep only drop-ins
        const wildcatAttendance = await db.attendance
            .where('[date+period]')
            .equals([todayString, 'wildcat'])
            .toArray();
        const dropInRecords = wildcatAttendance.filter(r => !enrolledStudentIds.has(String(r.studentId)));

        // Also grab pending wildcatSchedule entries for today
        const todayScheduled = await db.wildcatSchedule
            .where('targetDate').equals(todayString)
            .filter(r => ['pending', 'attendance-created', 'emailed'].includes(r.status))
            .toArray();

        // Merge everything into one set of unique student IDs
        const dropInStudentIds = new Set();
        dropInRecords.forEach(r => dropInStudentIds.add(String(r.studentId)));
        todayScheduled.forEach(r => {
            if (!enrolledStudentIds.has(String(r.studentId))) {
                dropInStudentIds.add(String(r.studentId));
            }
        });

        if (dropInStudentIds.size === 0) {
            ui.showToast('No drop-in students to notify about.', 'info');
            return;
        }

        // Step 3: Who was already emailed today (i314). The record syncs between PC and iPad;
        // a student on it gets no second email, and their teacher already knows about them.
        const alreadySent = await rosterNotified.get(todayString);

        // Group students by their Wildcat teacher email: only the students not yet emailed
        // today go in a group; teachers who were already emailed today are noted, so their
        // email is a short follow-up naming only the new students.
        const teacherGroups = {};  // keyed by teacherEmail
        const emailedTeachers = new Set();
        let alreadyCount = 0;

        for (const sid of dropInStudentIds) {
            const student = allStudents.find(s => s.id === parseInt(sid));
            if (!student) continue;

            const teacherEmail = (student.wildcatTeacherEmail || '').trim();
            if (!teacherEmail) {
                // Can't notify a teacher if we don't have their email
                console.warn(`Student ${displayName(student)} has no Wildcat teacher email — skipping.`);
                continue;
            }

            if (alreadySent.has(String(student.id))) {
                emailedTeachers.add(teacherEmail.toLowerCase());
                alreadyCount++;
                continue;
            }

            // Create the teacher's group if it doesn't exist yet
            if (!teacherGroups[teacherEmail]) {
                teacherGroups[teacherEmail] = {
                    teacherName: student.wildcatTeacher || 'Teacher',
                    teacherEmail: teacherEmail,
                    students: []
                };
            }

            // Add this student to their teacher's group
            teacherGroups[teacherEmail].students.push({
                id: String(student.id),
                name: displayName(student),
                email: student.email || ''
            });
        }

        // Convert the object into an array of groups
        const groups = Object.values(teacherGroups);
        groups.forEach(g => { g.followUp = emailedTeachers.has(g.teacherEmail.toLowerCase()); });

        if (groups.length === 0) {
            if (alreadyCount > 0) {
                ui.showToast('Everyone on today\'s list was already emailed today. Nothing new to send.', 'info');
            } else {
                ui.showToast('No students have Wildcat teacher emails assigned.', 'error');
            }
            return;
        }

        // Step 4: Show confirmation so you can review before sending
        const newCount = groups.reduce((n, g) => n + g.students.length, 0);
        const followUps = groups.filter(g => g.followUp).length;
        let summary = alreadyCount > 0
            ? `Send Wildcat emails for ${newCount} new student(s)?\n${alreadyCount} student(s) on today's list were already emailed today and get nothing.\n\n`
            : `Send Wildcat roster emails?\n\n`;
        // s920: the confirm is a native dialog, so on the projector too: counts only in privacy mode
        if (privacyMode.isOn()) {
            summary = `Send Wildcat emails for ${newCount} student(s) to ${groups.length} teacher(s)?`;
            if (alreadyCount > 0) summary += `\n${alreadyCount} student(s) on today's list were already emailed today and get nothing.`;
            if (followUps > 0) summary += `\n${followUps} of the teachers get a short follow-up.`;
        } else groups.forEach(g => {
            summary += `${g.teacherName} (${g.teacherEmail})${g.followUp ? ' — short follow-up, new students only' : ''}:\n`;
            g.students.forEach(s => { summary += `  • ${s.name}\n`; });
            summary += '\n';
        });
        if (!privacyMode.isOn()) {
            summary += `${newCount} new student(s). ${groups.length} teacher(s) will get an email`;
            summary += followUps > 0 ? ` (${followUps} of them a short follow-up).` : '.';
        }

        if (!confirm(summary)) return;

        // Step 5: Send the grouped data to your webhook
        const btn = document.getElementById('btn-send-roster-emails');
        btn.disabled = true;
        btn.textContent = 'Sending...';

        const sentIds = [];
        groups.forEach(g => g.students.forEach(s => { sentIds.push(s.id); delete s.id; }));

        webhookFetch(webhookUrl, {
            method: 'POST',
            body: JSON.stringify({
                action: 'send_roster_notifications',
                groups: groups,
                date: todayString,
                token: appStorage.local.getItem('webhook_token') || ''
            })
        }).then(response => response.json()).then(async result => {
            // 1-19 / i236: the script's reply says what was sent; a lost reply or a script error is
            // not reported as success (webhookFetch turns a lost reply into an error reply)
            if (!result || result.status !== 'success') throw new Error((result && result.message) || 'no reply from the script');
            // i314: recorded only after a success reply. The reply gives counts only, not which students
            // were emailed, so a success that also counts refused or failed emails records the whole send.
            // If only noting who was emailed fails, say so plainly rather than "Failed to send".
            let recorded = true;
            try {
                if (!betaSend.stopped(result)) await rosterNotified.add(todayString, sentIds);   // B2W (i615): nobody was emailed
            } catch (recErr) {
                console.error('Roster record error:', recErr);
                recorded = false;
            }
            const note = pages.dashboard.rosterResultText(result);
            if (sendWords.off()) ui.showToast(pages.dashboard.rosterOffText(result), 'info', 10000);   // B06: sending is off in the beta
            else if (recorded) ui.showToast(note.text, note.ok ? 'success' : 'warning', note.ok ? 5000 : 10000);
            else ui.showToast(note.text + ' But this device could not note who was emailed. Check Sent mail before pressing Notify Teachers again today.', 'warning', 10000);
            btn.textContent = sendWords.text('Sent', 'Not sent');
            if (!sendWords.off()) btn.style.background = 'var(--color-success)';
            setTimeout(() => {
                btn.disabled = false;
                btn.textContent = 'Notify teachers';
                btn.style.background = '';
            }, 5000);
        }).catch(err => {
            console.error('Roster notification error:', err);
            ui.showToast('Failed to send roster emails: ' + err.message, 'error');
            btn.disabled = false;
            btn.textContent = 'Notify teachers';
        });

    } catch (err) {
        console.error('Roster notification error:', err);
        ui.showToast('Failed to send roster emails: ' + err.message, 'error');
        const btn = document.getElementById('btn-send-roster-emails');
        btn.disabled = false;
        btn.textContent = 'Notify teachers';
    }
},

// 1-19 / i236: the roster reply as one line. P29g's webhook counts teacher and student emails;
// the current one (v52) counts teacher emails and refused addresses only.
rosterResultText: function(r) {
    const n = v => (typeof v === 'number' && v > 0 ? v : 0);
    const teacher = n(r.teacherSent !== undefined ? r.teacherSent : r.sent);
    const refused = n(r.rejected) + n(r.noEmail);
    const parts = [`${teacher} teacher email${teacher === 1 ? '' : 's'}`];
    if (typeof r.studentSent === 'number') parts.push(`${n(r.studentSent)} student email${n(r.studentSent) === 1 ? '' : 's'} sent`);
    else parts[0] += ' sent';
    if (refused > 0) parts.push(`${refused} refused (no email or wrong domain)`);
    if (n(r.failed) > 0) parts.push(`${n(r.failed)} failed`);
    return { text: (refused > 0 || n(r.failed) > 0 ? '' : '✓ ') + 'Wildcat emails: ' + parts.join(', ') + '.', ok: refused === 0 && n(r.failed) === 0 };
},

// B06 (fix 17): the same counts when sending is off: what would have gone, never "sent"
rosterOffText: function(r) {
    const n = v => (typeof v === 'number' && v > 0 ? v : 0);
    const teacher = n(r.teacherSent !== undefined ? r.teacherSent : r.sent);
    const parts = [`${teacher} teacher email${teacher === 1 ? '' : 's'}`];
    if (typeof r.studentSent === 'number') parts.push(`${n(r.studentSent)} student email${n(r.studentSent) === 1 ? '' : 's'}`);
    return `Sending is off: Wildcat emails not sent (${parts.join(', ')} would have gone).`;
},

resolveStationIssue: async function(checkoutId) {
    try {
        // Update status to "resolved"
        await db.stationCheckouts.update(checkoutId, {
            status: 'resolved'
        });
        
        ui.showToast('Station issue resolved!', 'success');
        
        // Reload the issues list
        this.loadStationIssues();
        
    } catch (error) {
        console.error('Error resolving station issue:', error);
        ui.showToast('Failed to resolve issue', 'error');
    }
},

changeSchedule: async function() {
    const selectedSchedule = document.getElementById('schedule-selector').value;
    
    // Save manual override to localStorage (expires at midnight)
    const today = new Date();
    const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    appStorage.local.setItem('schedule-override', JSON.stringify({
        date: todayString,
        schedule: selectedSchedule
    }));

    const scheduleLabels = {
        'normal': 'Normal Day',
        '2-hour-delay': '2-Hour Delay',
        '3-hour-delay': '3-Hour Delay',
        'early-dismissal': 'Early Dismissal'
    };
    ui.showToast(`Schedule set to ${scheduleLabels[selectedSchedule] || selectedSchedule}`, 'success');
    this.updateCurrentPeriod();
},

updateCurrentPeriod: async function() {
    const indicator = document.getElementById('current-period-indicator');

    // Get the currently selected schedule from the dropdown
    const scheduleSelector = document.getElementById('schedule-selector');
    const activeScheduleName = scheduleSelector ? scheduleSelector.value : 'normal';

    // Load bell times from settings (user-editable schedules)
    let periodTimes = null;
    try {
        const bellSchedulesData = await db.settings.get('bell-schedules');
        if (bellSchedulesData && bellSchedulesData.value && bellSchedulesData.value[activeScheduleName]) {
            periodTimes = bellSchedulesData.value[activeScheduleName];
        }
    } catch (e) { /* fall through to legacy */ }

    // Fallback to legacy scheduleConfig if bell-schedules not set up yet
    if (!periodTimes) {
        const allSchedules = await db.scheduleConfig.toArray();
        const activeSchedule = allSchedules.find(s => s.name === activeScheduleName) 
            || allSchedules.find(s => s.isActive === true) 
            || allSchedules[0];
        if (!activeSchedule) {
            indicator.textContent = 'No schedule set';
            indicator.className = 'badge badge--secondary';
            return;
        }
        periodTimes = activeSchedule.periods;
    }

    if (!periodTimes) {
        indicator.textContent = 'No schedule set';
        indicator.className = 'badge badge--secondary';
        return;
    }

    const now = new Date();
    const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    
    // Find ALL periods that overlap with the current time
    let possiblePeriods = [];
    for (const [period, times] of Object.entries(periodTimes)) {
        if (period === 'activePeriods') continue;
        if (times && times.start && times.end && currentTime >= times.start && currentTime <= times.end) {
            possiblePeriods.push(period);
        }
    }

    let finalPeriod = null;

    // Resolve conflicts (like 4th vs 5th overlap)
    if (possiblePeriods.length > 1) {
        // Get active year enrollments to see where the students are
        const activeYear = await getActiveSchoolYear();
        const allEnrollments = await db.enrollments.toArray();
        const enrollments = allEnrollments.filter(e => (e.schoolYear === activeYear || !e.schoolYear) && !enrollmentEnded(e));   // i430
        const enrolledPeriods = new Set(enrollments.map(e => String(e.period)));

        // Pick the first possible period that actually has students enrolled
        finalPeriod = possiblePeriods.find(p => enrolledPeriods.has(String(p)));
        
        // Fallback to the first one if no students found in either
        if (!finalPeriod) finalPeriod = possiblePeriods[0];
    } else if (possiblePeriods.length === 1) {
        finalPeriod = possiblePeriods[0];
    }

    // Update the UI
    if (finalPeriod) {
        const displayLabel = finalPeriod === 'wildcat' ? 'Wildcat' : `Period ${finalPeriod}`;
        indicator.textContent = `Now: ${displayLabel}`;
        indicator.className = 'badge badge--success';
        
        // Set state (ensure it's lowercase 'wildcat' or the period number)
        state.currentPeriod = finalPeriod.toLowerCase(); 
        this.updateHeaderPeriod();
        // i335: the first time a class period is seen as current today, its behind pop-up
        this.maybeShowBehindPopup(state.currentPeriod);
    } else {
        indicator.textContent = 'Between Periods';
        indicator.className = 'badge badge--secondary';
        state.currentPeriod = null;
    }
    this.loadNowCard();
},

loadActiveSchedule: async function() {
    // Step 1: Auto-detect schedule from school calendar
    const autoDetectedSchedule = await this.autoDetectSchedule();

    // Step 2: Check for a user manual override (expires at midnight)
    const today = new Date();
    const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    let scheduleToUse = autoDetectedSchedule;
    let wasAutoDetected = true;

    const overrideRaw = appStorage.local.getItem('schedule-override');
    if (overrideRaw) {
        try {
            const override = JSON.parse(overrideRaw);
            if (override.date === todayString) {
                scheduleToUse = override.schedule;
                wasAutoDetected = false;
            } else {
                // Override is from a previous day — clear it
                appStorage.local.removeItem('schedule-override');
            }
        } catch (e) {
            appStorage.local.removeItem('schedule-override');
        }
    }

    // Step 3: Set the dropdown
    const selector = document.getElementById('schedule-selector');
    if (selector) {
        selector.value = scheduleToUse;
    }

    // Step 4: Show a toast if a non-normal schedule was auto-detected
    if (wasAutoDetected && scheduleToUse !== 'normal') {
        const scheduleLabels = {
            '2-hour-delay': '2-Hour Delay',
            '3-hour-delay': '3-Hour Delay',
            'early-dismissal': 'Early Dismissal'
        };
        ui.showToast(`Auto-detected: ${scheduleLabels[scheduleToUse] || scheduleToUse} schedule`, 'info');
    }

    this.updateCurrentPeriod();
    
    // Update period indicator every minute (s380: one timer, however many times the dashboard renders)
    if (this._periodInterval) clearInterval(this._periodInterval);
    this._periodInterval = setInterval(() => {
        this.updateCurrentPeriod();
    }, 60000);
},

autoDetectSchedule: async function() {
    try {
        const todayString = getTodayString();

        const days = await getActiveNonInstructionalDays();
        if (days.length === 0) return 'normal';
        // s730: the one range check (start-end; an older row's date too)
        const match = nonInstructionalDayOn(todayString, days);

        if (!match) return 'normal';

        // Map non-instructional day type to schedule key
        const typeToSchedule = {
            'delay-2hr': '2-hour-delay',
            'delay-3hr': '3-hour-delay',
            'early-dismissal': 'early-dismissal'
        };

        return typeToSchedule[match.type] || 'normal';
    } catch (e) {
        console.error('Error auto-detecting schedule:', e);
        return 'normal';
    }
},

renderQuickActions: async function() {
    const container = document.getElementById('dashboard-quick-actions-container');
    if (!container) return;

    const setting = await db.settings.get('dashboard-quick-actions');
    let actionConfig;

    if (setting && Array.isArray(setting.value)) {
        actionConfig = setting.value;
        // Merge in any new actions from registry not in saved config
        QUICK_ACTION_REGISTRY.forEach(regAction => {
            if (!actionConfig.find(a => a.id === regAction.id)) {
                actionConfig.push({ id: regAction.id, label: regAction.label, enabled: true });
            }
        });
        // Remove saved actions that no longer exist in registry
        actionConfig = actionConfig.filter(a => QUICK_ACTION_REGISTRY.find(r => r.id === a.id));
    } else {
        actionConfig = QUICK_ACTION_REGISTRY.map(a => ({ id: a.id, label: a.label, enabled: true }));
    }

    const enabledActions = actionConfig.filter(a => a.enabled);
    let html = '';
    enabledActions.forEach(action => {
        const reg = QUICK_ACTION_REGISTRY.find(r => r.id === action.id);
        if (!reg) return;
        // R2: the Now card holds the screen's one red button; quick actions are secondary here
        const cls = reg.btnClass === 'btn--primary' ? 'btn--secondary' : reg.btnClass;
        html += `<button class="btn ${cls}" onclick="${reg.onclick}">${escapeHtml(reg.label)}</button>`;
    });

    if (html === '') {
        html = '<p style="color: var(--color-text-tertiary); font-style: italic;">No quick actions enabled. Configure in Settings → Preferences.</p>';
    }

    container.innerHTML = html;
},

loadActiveAssignments: async function() {
    const container = document.getElementById('dashboard-active-assignments');
    if (!container) return;

    try {
        const todayStr = getTodayString();
        const niDays = await getActiveNonInstructionalDays();
        const activeYear = await getActiveSchoolYear();

        // Get all active-by-date activities
        const allActivities = excludeDeleted(await db.activities.toArray());
        const activeActivities = allActivities.filter(a =>
            a.startDate && a.endDate && todayStr >= a.startDate && todayStr <= a.endDate
        );

        if (activeActivities.length === 0) {
            const totalActivities = allActivities.length;
            if (totalActivities === 0) {
                container.innerHTML = '<p style="color: var(--color-text-secondary); padding: var(--space-sm);">No assignments yet. <a href="#" onclick="router.navigate(\'activities\'); return false;" style="color: var(--color-primary); text-decoration: underline;">Go to Assignments</a> in the sidebar to create your first one.</p>';
            } else {
                container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No active assignments right now.</p>';
            }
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

        // Sort activities by class then name
        activeActivities.sort((a, b) => {
            const classA = classMap.get(a.classId)?.name || '';
            const classB = classMap.get(b.classId)?.name || '';
            if (classA !== classB) return classA.localeCompare(classB);
            return (a.name || '').localeCompare(b.name || '');
        });

        let html = '';

        for (const activity of activeActivities) {
            const cls = classMap.get(activity.classId);
            const className = cls ? escapeHtml(cls.name) : 'Unknown Class';
            const dayPos = getSchoolDayPosition(todayStr, activity.startDate, activity.endDate, niDays);
            const dayPercent = dayPos ? Math.round((dayPos.currentDay / dayPos.totalDays) * 100) : 0;
            const dayLabel = dayPos ? `Day ${dayPos.currentDay} of ${dayPos.totalDays}` : '';

            // Get checkpoints for this activity
            const checkpoints = allCheckpoints.filter(cp => cp.activityId === activity.id).sort((a, b) => a.number - b.number);
            const totalCps = checkpoints.length;

            // Get students enrolled in this activity's class
            const periodsForClass = Object.entries(classPeriodsMap)
                .filter(([period, cId]) => parseInt(cId) === activity.classId)
                .map(([period]) => period);

            const enrolledStudentIds = [...new Set(
                allEnrollments
                    .filter(e => periodsForClass.includes(String(e.period)) && (!e.schoolYear || e.schoolYear === activeYear))
                    .map(e => e.studentId)
            )].filter(sid => studentMap.has(sid));

            // Get teams for this class
            const classTeams = allTeams.filter(t => t.classId === activity.classId);

            // Build team data
            const teamsData = [];
            const studentsOnTeams = new Set();

            for (const team of classTeams) {
                const memberIds = allTeamMembers
                    .filter(tm => tm.teamId === team.id)
                    .map(tm => tm.studentId)
                    .filter(sid => enrolledStudentIds.includes(sid) && studentMap.has(sid));

                if (memberIds.length === 0) continue;

                memberIds.forEach(sid => studentsOnTeams.add(sid));

                // Team checkpoint progress: a checkpoint is "team complete" when ALL members have completed it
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

                teamsData.push({
                    team,
                    memberIds,
                    teamCompletedCps,
                    memberProgress
                });
            }

            // Unaffiliated students (enrolled but not on any team)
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

            // Day progress bar color — accent; caution past 75%, warn past 90% (B06: the progress block)
            let dayBarClass = '';
            if (dayPercent > 90) dayBarClass = ' progress-bar__fill--warn';
            else if (dayPercent > 75) dayBarClass = ' progress-bar__fill--caution';

            const activityId = activity.id;

            html += `
            <div class="card" style="margin-bottom: var(--space-sm); padding: var(--space-sm) var(--space-base);">
                <div style="display: flex; align-items: center; gap: var(--space-sm); cursor: pointer;"
                      onclick="pages.dashboard.toggleAssignmentExpand(${activityId})">
                    <span id="assign-chevron-${activityId}" style="font-size: var(--type-label-size); color: var(--color-text-tertiary); transition: transform 0.2s; width: 16px;">▸</span>
                    <div style="flex: 1; min-width: 0;">
                        <div style="display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-sm);">
                            <strong style="font-size: var(--font-size-body); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(activity.name)}</strong>
                            <span style="font-size: var(--font-size-body-small); color: var(--color-text-tertiary); white-space: nowrap;">${className}</span>
                        </div>
                        <div class="progress" style="margin-top: 4px;">
                            <div class="progress-bar">
                                <div class="progress-bar__fill${dayBarClass}" style="width: ${dayPercent}%; transition: width 0.3s;"></div>
                            </div>
                            <span class="progress__pct">${Math.round(dayPercent)}%</span>
                            <span class="progress__note">${dayLabel}</span>
                        </div>
                    </div>
                </div>

                <div id="assign-expand-${activityId}" style="display: none; margin-top: var(--space-sm); padding-left: 24px;">
                    ${this._renderAssignmentLevel2(teamsData, unaffiliatedProgress, totalCps, activityId)}
                </div>
            </div>`;
        }

        container.innerHTML = html;

    } catch (err) {
        console.error('Error loading active assignments:', err);
        container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">Could not load active assignments.</p>';
    }
},

_renderAssignmentLevel2: function(teamsData, unaffiliatedProgress, totalCps, activityId) {
    let html = '';

    // Render teams
    for (const td of teamsData) {
        const teamPercent = totalCps > 0 ? Math.round((td.teamCompletedCps / totalCps) * 100) : 0;
        const teamId = td.team.id;

        html += `
        <div style="margin-bottom: var(--space-xs);">
            <div style="display: flex; align-items: center; gap: var(--space-sm); cursor: pointer; padding: 4px 0;"
                  onclick="pages.dashboard.toggleTeamExpand(${activityId}, ${teamId})">
                <span id="team-chevron-${activityId}-${teamId}" style="font-size: var(--type-label-size); color: var(--color-text-tertiary); width: 14px;">▸</span>
                <span style="font-size: var(--font-size-body-small); font-weight: 500; min-width: 80px;">${escapeHtml(td.team.name)}</span>
                <div style="flex: 1; height: 5px; background: var(--color-background-secondary); border-radius: var(--radius-sm); overflow: hidden;">
                    <div style="width: ${teamPercent}%; height: 100%; background: var(--color-primary); border-radius: var(--radius-sm);"></div>
                </div>
                <span style="font-size: var(--type-label-size); color: var(--color-text-tertiary); white-space: nowrap;">${td.teamCompletedCps}/${totalCps}</span>
            </div>

            <div id="team-expand-${activityId}-${teamId}" style="display: none; padding-left: 22px;">
                ${privacyMode.isOn() ? privacyMode.countHtml(privacyMode.plural(td.memberProgress.length, 'student', 'students')) : td.memberProgress.map(mp => {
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

    // Render unaffiliated students (s920: a count only in privacy mode)
    if (unaffiliatedProgress.length > 0 && privacyMode.isOn()) {
        html += `<div style="margin-top: var(--space-xs); padding-top: var(--space-xs); border-top: 1px solid var(--color-border);">
            ${privacyMode.countHtml(`Individual students: ${unaffiliatedProgress.length}`)}</div>`;
    } else if (unaffiliatedProgress.length > 0) {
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

toggleAssignmentExpand: function(activityId) {
    const expandEl = document.getElementById(`assign-expand-${activityId}`);
    const chevron = document.getElementById(`assign-chevron-${activityId}`);
    if (!expandEl) return;
    const isHidden = expandEl.style.display === 'none';
    expandEl.style.display = isHidden ? '' : 'none';
    if (chevron) chevron.textContent = isHidden ? '▼' : '▸';
},

toggleTeamExpand: function(activityId, teamId) {
    const expandEl = document.getElementById(`team-expand-${activityId}-${teamId}`);
    const chevron = document.getElementById(`team-chevron-${activityId}-${teamId}`);
    if (!expandEl) return;
    const isHidden = expandEl.style.display === 'none';
    expandEl.style.display = isHidden ? '' : 'none';
    if (chevron) chevron.textContent = isHidden ? '▼' : '▸';
},

loadTasks: async function() {
    const container = document.getElementById('dashboard-tasks-list');
    
    try {
        const allTasks = await db.tasks.toArray();
        const pendingTasks = allTasks.filter(t => !t.completed);
        
        // Sort: overdue first, then by due date, then by created date
        const now = new Date();
        pendingTasks.sort((a, b) => {
            // s730: a date-only due date ('YYYY-MM-DD') is overdue once that day ends on her calendar
            const aOverdue = a.dueDate && dueMoment(a.dueDate) < now ? 0 : 1;
            const bOverdue = b.dueDate && dueMoment(b.dueDate) < now ? 0 : 1;
            if (aOverdue !== bOverdue) return aOverdue - bOverdue;
            if (!a.dueDate && !b.dueDate) {
                return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
            }
            if (!a.dueDate) return 1;
            if (!b.dueDate) return -1;
            return parseDateString(a.dueDate) - parseDateString(b.dueDate);
        });
        
        if (pendingTasks.length === 0) {
            const classCount = await db.classes.count();
            if (classCount === 0) {
                container.innerHTML = '<p style="color: var(--color-text-secondary); padding: var(--space-sm);">No classes configured yet. <a href="#" onclick="router.navigate(\'settings\'); setTimeout(() => { const tab = document.querySelector(\'[data-tab=\\\'classes\\\']\'); if (tab) tab.click(); }, 100); return false;" style="color: var(--color-primary); text-decoration: underline;">Go to Settings → Classes</a> to create your first class.</p>';
            } else {
                container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">All caught up!</p>';
            }
            return;
        }

        // Split into 3 groups
        const manualTasks = pendingTasks.filter(t => t.type !== 'auto');
        const absenceFollowUps = pendingTasks.filter(t => t.type === 'auto' && t.subtype === 'absence-followup');
        const otherAutoTasks = pendingTasks.filter(t => t.type === 'auto' && t.subtype !== 'absence-followup');
        
        container.innerHTML = '';

        // s920: counts only (task text can carry names)
        if (privacyMode.isOn()) {
            const lines = [];
            if (manualTasks.length) lines.push(`Tasks: ${manualTasks.length}`);
            if (absenceFollowUps.length) lines.push(`Absence follow-ups: ${absenceFollowUps.length}`);
            if (otherAutoTasks.length) lines.push(`Auto-generated: ${otherAutoTasks.length}`);
            container.innerHTML = lines.map(l => privacyMode.countHtml(l)).join('');
            return;
        }

        // Render manual tasks directly (always visible)
        if (manualTasks.length > 0) {
            manualTasks.forEach(task => {
                container.appendChild(this.renderTaskRow(task));
            });
        }

        // Render absence follow-ups in a collapsible accordion (open by default — urgent)
        if (absenceFollowUps.length > 0) {
            const details = document.createElement('details');
            details.className = 'action-accordion';
            details.open = true;
            details.innerHTML = `<summary>Absence follow-ups <span class="action-accordion__count action-accordion__count--warning">${absenceFollowUps.length}</span></summary>`;
            const content = document.createElement('div');
            absenceFollowUps.forEach(task => {
                content.appendChild(this.renderTaskRow(task));
            });
            details.appendChild(content);
            container.appendChild(details);
        }

        // Render other auto-tasks in a collapsible accordion (closed by default)
        if (otherAutoTasks.length > 0) {
            const details = document.createElement('details');
            details.className = 'action-accordion';
            details.innerHTML = `<summary>Auto-generated <span class="action-accordion__count">${otherAutoTasks.length}</span></summary>`;
            const content = document.createElement('div');
            otherAutoTasks.forEach(task => {
                content.appendChild(this.renderTaskRow(task));
            });
            details.appendChild(content);
            container.appendChild(details);
        }
        
    } catch (error) {
        console.error('Error loading tasks:', error);
        container.innerHTML = '<p style="color: var(--color-error);">Failed to load tasks</p>';
    }
},

renderTaskRow: function(task) {
    return renderTaskCard(task, {
        compact: true,
        showDelete: false,
        onComplete: (id) => this.completeTask(id),
        onNavigate: (id) => this.navigateToTask(id),
        refreshAll: () => pages.dashboard.loadTasks()
    });
},

completeTask: async function(taskId) {
    try {
        await db.tasks.update(taskId, {
            completed: true,
            status: 'completed',
            completedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        });
        
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        ui.showToast('Task completed!', 'success');
        this.loadTasks();
    } catch (error) {
        console.error('Error completing task:', error);
        ui.showToast('Failed to complete task', 'error');
    }
},

navigateToTask: async function(taskId) {
    try {
        const task = await db.tasks.get(taskId);
        if (!task || !task.linkedEntityType) return;

        if (task.linkedEntityType === 'activity' && task.linkedEntityId) {
            state.selectedActivity = task.linkedEntityId;
            // If it's a grading task, jump straight to the Grading tab
            if (task.subtype === 'grading-needed') {
                state.activityDetailInitialTab = 'grading';
            }
            router.navigate('activity-detail');
        } else if (task.linkedEntityType === 'student' && task.linkedEntityId) {
            router.navigate('student-detail', task.linkedEntityId);
        } else if (task.linkedEntityType === 'inventory' && task.linkedEntityId) {
            router.navigate('inventory');
        } else if (task.linkedEntityType === 'team' && task.linkedEntityId) {
            router.navigate('team-detail', task.linkedEntityId);
        }
    } catch (err) {
        console.error('Task navigation failed:', err);
    }
},

checkAllFormSubmissions: async function(btn) {
    const automationsEnabled = appStorage.local.getItem('automations-enabled') === 'true';
    const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
    if (!automationsEnabled || !webhookUrl) {
        ui.showToast('Email automations must be enabled in Settings', 'error');
        return;
    }

    // Find all active assignments with a linked form spreadsheet
    const activities = excludeDeleted(await db.activities.toArray())
        .filter(a => a.formSpreadsheetId);

    if (activities.length === 0) {
        ui.showToast('No assignments have linked Google Forms', 'info');
        return;
    }

    // Disable button and show progress
    const originalText = btn.textContent;
    btn.disabled = true;

    let totalMatched = 0;
    let totalUnmatched = 0;
    let totalAutoGraded = 0;
    let assignmentsUpdated = 0;
    let errors = 0;
    let firstError = '';  // shown in the summary, so a failure says why (i156)

    for (let i = 0; i < activities.length; i++) {
        const activity = activities[i];
        btn.textContent = `Checking ${i + 1} of ${activities.length}...`;

        try {
            // One import for both Check Submissions buttons (plan row 3-02)
            const c = await formImport.importForActivity(activity, webhookUrl);
            if (c.changed > 0) assignmentsUpdated++;
            totalMatched += c.changed;
            totalUnmatched += c.unmatched;
            totalAutoGraded += c.autoGraded;
        } catch (err) {
            console.error(`Form check failed for ${activity.name}:`, err);
            if (!firstError) firstError = `${activity.name}: ${err && err.message ? err.message : 'unknown error'}`;
            errors++;
        }
    }

    // Restore button
    btn.disabled = false;
    btn.textContent = originalText;

    // Show summary
    let msg = `✓ ${totalMatched} new submission${totalMatched !== 1 ? 's' : ''} across ${assignmentsUpdated} assignment${assignmentsUpdated !== 1 ? 's' : ''}`;
    if (totalAutoGraded > 0) msg += ` · ${totalAutoGraded} auto-graded`;
    if (totalUnmatched > 0) msg += ` (${totalUnmatched} unmatched emails)`;
    if (errors > 0) msg += ` — ${errors} assignment${errors !== 1 ? 's' : ''} failed (${firstError})`;
    ui.showToast(msg, totalMatched > 0 ? 'success' : 'info', 8000);
    driveSync.markDirty();

    // Re-run auto-tasks so grading tasks appear immediately
    const existingTasks = await db.tasks.toArray();
    await autoTasks.checkGradingNeeded(existingTasks);
    this.loadTasks();
},

startAutoCheckTimer: function() {
    // Clear any existing timer
    if (this._autoCheckInterval) clearInterval(this._autoCheckInterval);

    this._autoCheckFiredToday = this._autoCheckFiredToday || new Set();

    // Reset the fired set at midnight
    
    const todayKey = getTodayString();
    if (this._autoCheckDate !== todayKey) {
        this._autoCheckFiredToday = new Set();
        this._autoCheckDate = todayKey;
    }

    this._autoCheckInterval = setInterval(() => {
        const automationsEnabled = appStorage.local.getItem('automations-enabled') === 'true';
        if (!automationsEnabled) return;

        const time1 = appStorage.local.getItem('auto-check-time-1') || '';
        const time2 = appStorage.local.getItem('auto-check-time-2') || '';
        if (!time1 && !time2) return;

        const now = new Date();
        const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const todayKey = getTodayString();

        // Reset fired set if day changed
        if (this._autoCheckDate !== todayKey) {
            this._autoCheckFiredToday = new Set();
            this._autoCheckDate = todayKey;
        }

        // Fires once the time has come, not only on its exact minute (BUG21); if the app was
        // closed at 8:00 and 12:00, one check covers both.
        const checkTimes = [time1, time2].filter(t => t);
        const due = checkTimes.filter(t => currentTime >= t && !this._autoCheckFiredToday.has(`${todayKey}-${t}`));
        if (due.length > 0) {
            due.forEach(t => this._autoCheckFiredToday.add(`${todayKey}-${t}`));
            const scheduled = due[due.length - 1];
            {
                console.log(`Scheduled auto-check firing (${due.join(', ')})`);
                ui.showToast(`Auto-checking form submissions (${scheduled})...`, 'info', 5000);

                // Use a fake button object so checkAllFormSubmissions can update it
                const fakeBtn = { 
                    textContent: '', 
                    disabled: false, 
                    _original: 'Check Submissions' 
                };
                this.checkAllFormSubmissions(fakeBtn).then(() => {
                    ui.showToast('Scheduled submission check complete!', 'success', 5000);
                });
            }
        }
    }, 60000); // Check every 60 seconds
},

loadAlerts: async function() {
    const container = document.getElementById('dashboard-alerts-accordion');
    if (!container) return;

    try {
        // s910: alerts and the D16 auto tasks in one list, in her order (alertOrder.compare)
        const all = alertOrder.sort(alertOrder.collect(await db.alerts.toArray(), await db.tasks.toArray()));
        // q40 (i448): on a quiet day only the urgent group shows (and counts); the rest is held, folded
        const { shown: items, held } = quietDays.split(all, await quietDays.isTodayQuiet());
        this.updateNavBadge(items.length);

        if (items.length === 0 && held.length === 0) {
            container.innerHTML = '';
            return;
        }

        // s920: counts only, by kind (alert titles name students)
        if (privacyMode.isOn()) {
            container.innerHTML = this.privacyAlertCounts(items, held.length);
            return;
        }

        const board = document.createElement('div');
        board.className = 'alert-board';
        board.innerHTML = `<h4 class="alert-board__title">Needs you <span class="action-accordion__count${items.length > 10 ? ' action-accordion__count--urgent' : ''}">${items.length}</span></h4>`;

        const content = document.createElement('div');
        content.className = 'alert-board__list';
        const top = alertOrder.TOP_COUNT;
        const groupCounts = {};
        items.forEach(it => { groupCounts[it.group] = (groupCounts[it.group] || 0) + 1; });
        const groupLabel = Object.fromEntries(alertOrder.GROUPS.map(g => [g.id, g.label]));

        let lastGroup = null;
        let header = null;
        const makeRow = (it) => {
            const hasLink = it.source === 'task'
                ? !!it.linkedEntityType
                : (it.linkedEntityType === 'student' || it.linkedEntityType === 'team') && it.linkedEntityId;
            const row = document.createElement(hasLink ? 'button' : 'div');
            row.className = 'alert-row alert-board-row';
            row.dataset.kind = it.kind;
            row.dataset.group = it.group;

            if (hasLink) {
                row.type = 'button';
                row.setAttribute('aria-label', it.title);
                row.style.cssText = 'cursor: pointer; background: none; border: none; width: 100%; text-align: left; font: inherit;';
                row.onclick = () => {
                    if (it.source === 'task') {
                        this.navigateToTask(it.row.id);
                    } else if (it.linkedEntityType === 'student') {
                        router.navigate('student-detail', it.linkedEntityId);
                    } else if (it.linkedEntityType === 'team') {
                        router.navigate('team-detail', it.linkedEntityId);
                    }
                };
            }

            row.innerHTML = `
                <div class="alert-row__kind">${escapeHtml(alertOrder.LABEL[it.kind] || '')}</div>
                <div class="alert-row__body">
                    <div class="alert-row__title">${escapeHtml(it.title)}</div>
                    <div class="alert-row__detail">${escapeHtml(it.detail || '')}</div>
                </div>
            `;
            return row;
        };
        items.forEach((it, i) => {
            if (it.group !== lastGroup) {
                lastGroup = it.group;
                header = document.createElement('div');
                header.className = `alert-group-header alert-group-header--${it.group}`;
                header.dataset.group = it.group;
                header.textContent = `${groupLabel[it.group] || it.group} (${groupCounts[it.group]})`;
                // A group whose rows are all past the top N starts hidden with them
                if (i >= top) header.hidden = true;
                content.appendChild(header);
            }

            const row = makeRow(it);
            if (i >= top) row.hidden = true;
            content.appendChild(row);
        });

        if (items.length > top) {
            const showMore = document.createElement('button');
            showMore.type = 'button';
            showMore.className = 'btn btn--secondary alert-board__more';
            showMore.textContent = `Show ${items.length - top} more`;
            showMore.onclick = () => {
                content.querySelectorAll('[hidden]').forEach(r => { r.hidden = false; });
                showMore.remove();
            };
            content.appendChild(showMore);
        }

        board.appendChild(content);

        // q40 (i448): a quiet day's non-urgent rows, in her order, in one closed section she can open
        if (held.length) {
            const box = document.createElement('details');
            box.className = 'alert-board__held';
            const summary = document.createElement('summary');
            summary.className = 'alert-board__held-summary';
            summary.textContent = `Held until the next school day (${held.length})`;
            box.appendChild(summary);
            held.forEach(it => box.appendChild(makeRow(it)));
            board.appendChild(box);
        }

        container.innerHTML = '';
        container.appendChild(board);

    } catch (error) {
        console.error('Error loading alerts:', error);
        container.innerHTML = '';
    }
},

// s910: the alert count on the sidebar's Dashboard link (a count only, no names). Hidden at 0.
updateNavBadge: function(count) {
    const link = document.querySelector('.sidebar__nav a[data-page="dashboard"]');
    if (!link) return;
    let badge = link.querySelector('.nav-badge');
    if (!badge) {
        badge = document.createElement('b');
        badge.className = 'nav-badge';
        badge.id = 'nav-dashboard-badge';
        link.appendChild(badge);
    }
    const n = Number(count) || 0;
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.hidden = n === 0;
    badge.setAttribute('aria-label', `${n} alert${n === 1 ? '' : 's'}`);
},

// s920: the alert list as counts by kind (alerts name students). items: alertOrder.collect() rows
privacyAlertCounts: function(items, heldCount) {
    const counts = {};
    items.forEach(it => { counts[it.kind] = (counts[it.kind] || 0) + 1; });
    const lines = Object.keys(alertOrder.RANK).filter(k => counts[k]).map(k => `${alertOrder.LABEL[k]}: ${counts[k]}`);
    if (heldCount) lines.push(`Held until the next school day: ${heldCount}`);   // q40 (i448)
    return `<div class="alert-board privacy-alerts"><div class="privacy-alerts__title">Needs you: ${items.length}</div>${lines.map(l => privacyMode.countHtml(l)).join('')}</div>`;
},

// s920: the toggle and the banner
renderPrivacyState: function() {
    const on = privacyMode.isOn();
    const btn = document.getElementById('privacy-toggle');
    if (btn) {
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.textContent = on ? 'Privacy mode: ON' : 'Privacy mode: off';
        btn.classList.toggle('privacy-toggle--on', on);
    }
    const banner = document.getElementById('privacy-banner');
    if (banner) banner.hidden = !on;
    const page = document.getElementById('page-dashboard');
    if (page) page.classList.toggle('dashboard--private', on);
},

togglePrivacy: async function() {
    privacyMode.set(!privacyMode.isOn());
    this.renderPrivacyState();
    if (privacyMode.isOn()) { const slot = document.getElementById('dashboard-for-you-slot'); if (slot) slot.innerHTML = ''; }
    // Hide the open pop-up's names at once, then draw everything again
    if (this._behindPopup) this.renderBehindPopup();
    await this.render();
},

// ---- R2 header: the sync line (Blueprint 3.5), from the existing last upload / download times ----
syncLineState: function() {
    const get = k => { try { return appStorage.local.getItem(k); } catch (e) { return null; } };
    const fmt = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    if (get('drive-sync-enabled') !== 'true') return { kind: 'off', text: 'Sync is off on this device' };
    const push = get('last-drive-sync-push');
    const pull = get('last-drive-sync-received');
    const last = [push, pull].filter(Boolean).sort().pop();
    if (get('drive-sync-paused') || get('drive-sync-format-refused')) {
        return { kind: 'failed', text: last ? `Last synced ${fmt(last)} · tap to retry` : 'Not synced yet · tap to retry' };
    }
    if (!last) return { kind: 'never', text: 'Not synced yet' };
    const other = syncThisDevice() === 'iPad' ? 'PC' : 'iPad';
    return { kind: 'ok', text: pull && pull === last ? `Synced ${fmt(last)} from ${other}` : `Synced ${fmt(last)}` };
},

renderSyncLine: function() {
    const el = document.getElementById('dashboard-sync-line');
    if (!el) return;
    const st = this.syncLineState();
    el.className = `sync-line sync-line--${st.kind}`;
    el.innerHTML = `${st.kind === 'ok' ? '<span class="sync-line__dot" aria-hidden="true"></span>' : ''}${escapeHtml(st.text)}`;
    el.disabled = st.kind !== 'failed';
},

syncLineRetry: async function() {
    if (this.syncLineState().kind !== 'failed') return;
    try { await driveSyncNow(); } catch (e) { console.error('Sync retry failed:', e); }
    this.renderSyncLine();
},

// ---- R2: the Now card and the day's period ruler ----
loadNowCard: async function() {
    const card = document.getElementById('dashboard-now-card');
    if (!card) return;
    try {
        const scheduleSelector = document.getElementById('schedule-selector');
        const scheduleName = scheduleSelector ? scheduleSelector.value : 'normal';
        const bell = await db.settings.get('bell-schedules');
        const times = (bell && bell.value && bell.value[scheduleName]) || {};
        const now = new Date();
        const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const current = state.currentPeriod ? String(state.currentPeriod) : null;
        const flex = state.flexPeriodName || 'Wildcat';
        const label = p => (p === 'wildcat' ? flex : `P${p}`);
        const periods = Object.entries(times).filter(([p, t]) => p !== 'activePeriods' && t && t.start && t.end);
        const ruler = periods.map(([p, t]) => {
            const st = String(p) === current ? 'now' : (hm > t.end ? 'done' : 'ahead');
            return `<div class="ruler__seg ruler__seg--${st}" data-period="${escapeHtml(p)}" data-state="${st}"><span class="ruler__bar"></span><span class="ruler__label">${escapeHtml(label(p))}${st === 'now' ? ' · now' : ''}</span></div>`;
        }).join('');

        let red = 'Between periods';
        let hero = 'No class right now';
        let line = '';
        if (current) {
            red = current === 'wildcat' ? `Now · ${flex}` : `Now · Period ${current}`;
            const mapRow = await db.settings.get('period-year-map');
            const classId = mapRow && mapRow.value ? mapRow.value[current] : null;
            const cls = classId != null ? await db.classes.get(Number(classId)) : null;
            hero = cls ? cls.name : (current === 'wildcat' ? flex : `Period ${current}`);
            if (cls) {
                const today = getTodayString();
                const act = excludeDeleted(await db.activities.toArray())
                    .filter(a => String(a.classId) === String(cls.id) && a.startDate && a.endDate && a.startDate <= today && today <= a.endDate)
                    .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)))[0];
                if (act) {
                    const pos = getSchoolDayPosition(today, act.startDate, act.endDate, await getActiveNonInstructionalDays());
                    line = [act.contractCode, act.name, pos ? `Day ${pos.currentDay} of ${pos.totalDays}` : ''].filter(Boolean).join(' · ');
                }
            }
        }
        card.innerHTML = `
            <p class="now-card__label">${escapeHtml(red)}</p>
            <h2 class="now-card__hero">${escapeHtml(hero)}</h2>
            ${line ? `<p class="now-card__line">${escapeHtml(line)}</p>` : ''}
            <div class="now-card__actions">
                <button type="button" class="btn btn--primary" onclick="router.navigate('attendance')">Take attendance</button>
                <button type="button" class="btn btn--secondary" onclick="state.updateCurrentPage('checkpoint')">Checkpoints</button>
                <button type="button" class="btn btn--secondary" onclick="modals.showEndClass()">End class</button>
            </div>
            ${ruler ? `<div class="ruler now-card__ruler" style="grid-template-columns: repeat(${periods.length}, 1fr);" aria-label="Today's periods">${ruler}</div>` : ''}`;
    } catch (error) {
        console.error('Error loading the Now card:', error);
    }
},

// ---- R2 keepers K1-K4: "For you" (teacher view only). Never drawn in privacy mode (K0): the
// section is removed from the DOM, not hidden, so no name in it can reach the projector. ----
loadForYou: async function() {
    const slot = document.getElementById('dashboard-for-you-slot');
    if (!slot) return;
    if (privacyMode.isOn()) { slot.innerHTML = ''; this._forYou = null; return; }
    try {
        const data = await dashKeepers.load();
        if (privacyMode.isOn()) { slot.innerHTML = ''; return; }   // turned on while loading
        this._forYou = data;
        this._forYouSnoozedOpen = !!this._forYouSnoozedOpen;
        this.renderForYou();
    } catch (error) {
        console.error('Error loading For you:', error);
        slot.innerHTML = '';
    }
},

renderForYou: function() {
    const slot = document.getElementById('dashboard-for-you-slot');
    const d = this._forYou;
    if (!slot || !d || privacyMode.isOn()) { if (slot) slot.innerHTML = ''; return; }
    const esc = escapeHtml;
    const name = s => esc(s ? displayName(s) : 'Unknown');
    const link = s => s ? `<button type="button" class="btn btn--ghost for-you__link" onclick="router.navigate('student-detail', ${Number(s.id)})">${name(s)}</button>` : name(s);
    const count = (n, one, many) => `<p class="for-you__count">${n} ${n === 1 ? one : many}</p>`;

    // K1
    const k1 = `<div class="for-you__card" data-keeper="k1"><h4 class="for-you__title">Absent 2+ of last ${dashKeepers.ABSENCE_WINDOW} days</h4>
        ${count(d.absences.length, 'student', 'students')}
        ${d.absences.map(a => `<div class="for-you__row">${link(a.student)}<span class="for-you__status">${a.count} of ${a.of}</span></div>`).join('')}</div>`;

    // K2
    const canSnooze = d.missingUid === 0;
    const k2rows = d.top.filter(p => p.top.length).map(p => `<div class="for-you__period" data-period="${esc(p.period)}"><div class="for-you__sub">Period ${esc(p.period)}</div>
        ${p.top.map(r => {
            const s = d.live.get(r.studentId);
            return `<div class="for-you__row" data-student="${esc(r.studentId)}">${link(s)}<span class="for-you__status">${esc(alertOrder.LABEL[r.item.kind] || '')}</span>
                ${canSnooze ? `<button type="button" class="btn btn--secondary for-you__btn" onclick="pages.dashboard.forYouCheckIn('${esc(r.studentId)}')">Checked in</button>` : ''}</div>`;
        }).join('')}</div>`).join('');
    const snoozedList = this._forYouSnoozedOpen ? d.snoozedStudents.map(s => `<div class="for-you__row" data-snoozed="${Number(s.id)}">${name(s)}<button type="button" class="btn btn--ghost for-you__btn" onclick="pages.dashboard.forYouUndo('${Number(s.id)}')">Undo</button></div>`).join('') : '';
    const k2 = `<div class="for-you__card" data-keeper="k2"><h4 class="for-you__title">Top ${dashKeepers.TOP_PER_PERIOD} per period</h4>
        ${canSnooze ? '' : `<p class="for-you__count">Checked in is off: ${d.missingUid} student${d.missingUid === 1 ? ' has' : 's have'} no uid yet.</p>`}
        ${k2rows || '<p class="for-you__count">Nobody needs a check-in.</p>'}
        ${d.snoozedStudents.length ? `<button type="button" class="btn btn--ghost for-you__btn" id="for-you-snoozed-btn" onclick="pages.dashboard.forYouToggleSnoozed()">Snoozed (${d.snoozedStudents.length})</button>${snoozedList}` : ''}</div>`;

    // K3
    const k3 = `<div class="for-you__card" data-keeper="k3"><h4 class="for-you__title">Skill drops</h4>
        ${count(d.regressions.length, 'flag', 'flags')}
        ${d.regressions.map(r => `<div class="for-you__row">${link(r.student)}<span>${esc(r.skill.name || '')}: <strong>${esc(r.label)}</strong> (${r.before.toFixed(1)} to ${r.after.toFixed(1)})</span></div>`).join('')}</div>`;

    // K4
    const opts = [5, 10, 15, 20].concat([d.days]).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
    const k4 = `<div class="for-you__card" data-keeper="k4"><h4 class="for-you__title">Mirror</h4>
        <label class="for-you__sub" for="for-you-mirror-days">Students I haven't rated or noted in
            <select id="for-you-mirror-days" class="form-select for-you__select" onchange="pages.dashboard.forYouSetDays(this.value)">${opts.map(v => `<option value="${v}"${v === d.days ? ' selected' : ''}>${v}</option>`).join('')}</select> school days</label>
        <div data-mirror="students">${count(d.mirrorStudents.length, 'student', 'students')}
        ${d.mirrorStudents.map(m => `<div class="for-you__row">${link(m.student)}<span class="for-you__status">${m.last ? 'last ' + esc(m.last) : 'never'}</span></div>`).join('')}</div>
        <div class="for-you__sub">Skills I've never rated this semester</div>
        <div data-mirror="skills">${count(d.mirrorSkills.length, 'skill', 'skills')}
        ${d.mirrorSkills.map(k => `<div class="for-you__row"><span>${esc(k.category || 'Other')}: ${esc(k.name || '')}</span></div>`).join('')}</div></div>`;

    slot.innerHTML = `<section id="dashboard-for-you" class="dashboard__section for-you"><h3 class="dashboard__section-title for-you__label">For you</h3><div class="for-you__grid">${k1}${k2}${k3}${k4}</div></section>`;
},

forYouCheckIn: async function(studentId) {
    const d = this._forYou;
    if (!d) return;
    const s = d.live.get(String(studentId));
    try {
        await dashKeepers.checkIn(s, d.today, d.niDays);
    } catch (e) {
        ui.showToast('Could not check in: ' + e.message, 'error');
    }
    await this.loadForYou();
},

forYouUndo: async function(studentId) {
    const d = this._forYou;
    if (!d) return;
    await dashKeepers.undoCheckIn(d.live.get(String(studentId)));
    await this.loadForYou();
},

forYouToggleSnoozed: function() {
    this._forYouSnoozedOpen = !this._forYouSnoozedOpen;
    this.renderForYou();
},

forYouSetDays: async function(value) {
    await dashKeepers.setMirrorDays(value);
    await this.loadForYou();
},

// ---- i335: who is behind, per class period (reads only; adds no alerts) ----
// The card and the pop-up open with counts only; names appear after "Show names", since her
// screen may be projected. Every render starts hidden again.
loadBehindList: async function() {
    const container = document.getElementById('dashboard-behind-list');
    if (!container) return;
    try {
        this._behind = await behindList.load();
        this._behindNames = false;
        this.renderBehindList();
    } catch (error) {
        console.error('Error loading behind list:', error);
        container.innerHTML = '<p style="color: var(--color-error);">Failed to load the behind list</p>';
    }
},

renderBehindList: function() {
    const container = document.getElementById('dashboard-behind-list');
    const btn = document.getElementById('behind-names-btn');
    if (!container || !this._behind) return;
    const { today, periods } = this._behind;
    const anyBehind = periods.some(p => p.missing.length || p.teams.length);
    if (privacyMode.isOn()) this._behindNames = false;   // s920: never names in privacy mode
    if (btn) {
        btn.style.display = (anyBehind && !privacyMode.isOn()) ? '' : 'none';
        btn.textContent = this._behindNames ? 'Hide names' : 'Show names';
    }
    if (!periods.length) {
        container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No class periods set up yet.</p>';
        return;
    }
    if (!anyBehind) {
        container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">Nobody is behind.</p>';
        return;
    }
    container.innerHTML = periods.map(p => behindList.periodHtml(p, today, this._behindNames)).join('');
},

toggleBehindNames: function() {
    if (privacyMode.isOn()) return;
    this._behindNames = !this._behindNames;
    this.renderBehindList();
},

// Once per class period per day, on this device (localStorage). Not on a no-school day, not on
// the flex period, and not while the PIN screen or another window is open (tried again next minute).
maybeShowBehindPopup: async function(period) {
    if (!period || period === 'wildcat' || this._behindPopupBusy) return;
    const today = getTodayString();
    if (behindList.popupShown(today, period)) return;
    const lock = document.getElementById('pin-lock-screen');
    if (lock && lock.style.display && lock.style.display !== 'none') return;
    if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
    this._behindPopupBusy = true;
    try {
        const data = await behindList.load(today);
        if (!behindList.isSchoolDay(today, data.niDays)) return;
        if (quietDays.isGradingDay(today, await quietDays.load())) return;   // q40 (i448): not on her grading days
        behindList.markPopupShown(today, period);
        const entry = data.periods.find(p => p.period === String(period));
        if (!entry || (!entry.missing.length && !entry.teams.length)) return;
        this._behindPopup = { today, entry, names: false };
        this.renderBehindPopup();
        ui.showModal('modal-behind-period');
    } catch (error) {
        console.error('Behind pop-up failed:', error);
    } finally {
        this._behindPopupBusy = false;
    }
},

renderBehindPopup: function() {
    const pop = this._behindPopup;
    const body = document.getElementById('behind-popup-body');
    if (!pop || !body) return;
    document.getElementById('behind-popup-title').textContent = `Period ${pop.entry.period}: who is behind`;
    if (privacyMode.isOn()) pop.names = false;   // s920
    body.innerHTML = behindList.periodHtml(pop.entry, pop.today, pop.names);
    const btn = document.getElementById('behind-popup-names-btn');
    if (btn) btn.style.display = (pop.names || privacyMode.isOn()) ? 'none' : '';
},

showBehindPopupNames: function() {
    if (!this._behindPopup || privacyMode.isOn()) return;
    this._behindPopup.names = true;
    this.renderBehindPopup();
},

hideBehindPopup: function() {
    ui.hideModal('modal-behind-period');
    this._behindPopup = null;
    const body = document.getElementById('behind-popup-body');
    if (body) body.innerHTML = '';
},

loadTodaysEvents: async function() {
    const container = document.getElementById('dashboard-events-list');
    
    try {
        const today = new Date();
        const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        
        // Get events for today
        const allEvents = await db.events.toArray();
        const todaysEvents = allEvents.filter(e => e.date === todayString);
        
        if (todaysEvents.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic; padding: var(--space-md);">No events scheduled for today.</p>';
            return;
        }
        
        // Display events
        container.innerHTML = '';
        todaysEvents.forEach(event => {
            const categoryColors = {
                'field-trip': 'var(--color-info)',
                'assembly': 'var(--color-warning)',
                'testing': 'var(--color-error)',
                'no-school': 'var(--color-text-tertiary)',
                'holiday': 'var(--color-success)',
                'general': 'var(--color-primary)',
                'other': 'var(--color-text-secondary)'
            };
            
            const color = categoryColors[event.category] || 'var(--color-primary)';
            
            const div = document.createElement('div');
            div.style.cssText = `padding: var(--space-sm); border-left: 4px solid ${color}; background: color-mix(in srgb, var(--surface-0) 2%, transparent); border-radius: var(--radius-sm); margin-bottom: var(--space-xs); cursor: pointer;`;
            div.onclick = () => modals.showEditEvent(event.id);
            div.innerHTML = `
                <div style="font-weight: 600;">${escapeHtml(event.title)}</div>
                ${escapeHtml(event.description) && !privacyMode.isOn() ? `<div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary); margin-top: var(--space-xs);">${escapeHtml(event.description)}</div>` : ''}
            `;
            container.appendChild(div);
        });
        
    } catch (error) {
        console.error('Error loading today\'s events:', error);
        container.innerHTML = '<p style="color: var(--color-error);">Failed to load events</p>';
    }
},
};
