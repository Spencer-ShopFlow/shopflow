// ----------------------------------------
// SETTINGS PAGE
// ----------------------------------------
pages.settings = {
    render: async function() {
        this.initShell();   // Beta B23: the grouped menu's wiring, before any list draws
        // Load classes
        await this.renderClasses();
        // Load period mappings
        await this.loadPeriodMappings();
        // Load all webhook URLs
        this.loadWebhooks();
        // Load school calendar
        await this.loadSchoolCalendar();
        // Load bell schedules
        await this.loadBellSchedules();
        // Load auto-backup list
        await autoBackup.renderList('auto-backup-list');
        // Initialize Drive sync toggle (Sprint 8)
        this.initDriveSyncToggle();
        // Sprint 13.2: Load default period preference
        await this.loadDefaultPeriod();
        // Sprint 13.4: Load backup reminder preference
        await this.loadBackupReminderDays();
        // Sprint 13.3: Load quick actions preference
        await this.loadQuickActions();
        // Sprint 15: Load flex period name + end class steps
        await this.loadFlexPeriodName();
        await this.loadEndClassSteps();
        // Beta B23: the grouped menu and the last section used (a narrow screen shows the menu as a list first)
        this.initShell();
        this.showBetaGroup();
        const key = this.currentSection && this.sectionAvailable(this.currentSection) ? this.currentSection : this.sectionToOpen();
        this.openSection(key, { force: true, fromRender: true });
        const layout = document.getElementById('settings-layout');
        if (layout && this.isNarrow() && !this._keepSection) layout.dataset.view = 'menu';
        this._keepSection = false;
    },

    // ---- Beta B23 (i605, board J1): the grouped menu and its sections ----
    // Every menu item opens one section. A section pulls today's controls in by id (its data-parts), so every
    // element, id and handler stays the same; the old tab names still open the section that now holds them.
    // The last section opened is remembered on this device (appStorage 'settings-section'); no stored field.
    SECTIONS: ['calendar', 'bells', 'courses', 'teachers', 'skills', 'standards', 'certs', 'endclass', 'emails', 'autotasks',
        'drive', 'hub', 'classroom', 'backups', 'imports', 'exports', 'deleted', 'pin', 'prefs', 'about', 'beta'],
    // Today's ten tabs (and Beta) -> the section that holds their controls now
    TAB_SECTION: { classes: 'courses', schedule: 'bells', calendar: 'calendar', periods: 'courses', email: 'emails',
        data: 'backups', pin: 'pin', deleted: 'deleted', about: 'about', preferences: 'prefs', beta: 'beta' },
    NARROW: '(max-width: 900px)',
    currentSection: null,
    _shellReady: false,
    initShell: function() {
        if (this._shellReady) return;
        const layout = document.getElementById('settings-layout');
        if (!layout) return;
        this._shellReady = true;
        // Pull today's controls into their sections (moved, not copied: same elements, ids and handlers)
        layout.querySelectorAll('[data-parts]').forEach(slot => {
            slot.dataset.parts.split(',').map(s => s.trim()).filter(Boolean).forEach(sel => {
                const el = document.querySelector(sel);
                if (!el) { console.warn('Settings: nothing to move for ' + sel); return; }
                if (el.classList.contains('settings-content')) el.classList.remove('settings-content', 'hidden');
                slot.appendChild(el);
            });
        });
        const menu = document.getElementById('settings-menu');
        menu.addEventListener('click', e => {
            const b = e.target.closest('.settings-menu__item');
            if (b && !b.hidden) this.openSection(b.dataset.section);
        });
        document.getElementById('settings-back').addEventListener('click', () => this.showMenu());
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('settings-add-course', () => this.showAddClassModal());
        on('settings-periods-save', () => this.savePeriodMappingsFromBar());
        on('settings-periods-cancel', () => this.loadPeriodMappings());
        on('archive-class-btn', () => this.archiveOrRestoreFromForm());
        on('settings-teacher-add', () => this.addTeacherFromSettings());
        on('settings-skill-categories', () => pages.skills.showCategoryManager());
        on('settings-skill-add', () => pages.skills.showAddSkillModal());
        on('settings-standard-add', () => pages.skills.showAddStandardModal());
        on('settings-certify', () => pages.skills.showCertifyModal());
        // Course rows: one delegated listener (no inline handlers)
        const list = document.getElementById('classes-list');
        list.addEventListener('click', e => {
            const b = e.target.closest('button[data-act]');
            if (!b) return;
            const id = Number(b.dataset.classId);
            if (b.dataset.act === 'edit') this.showEditClassModal(id);
            if (b.dataset.act === 'progressbook') progressbookExport.open(id);
        });
        list.addEventListener('change', e => {
            const t = e.target;
            if (t.matches('input.class-skills-grading-toggle')) this.toggleSkillsGrading(Number(t.dataset.classId), t.checked);
        });
        // The period pickers: the save bar counts changes; Save is today's Save Mappings
        const grid = document.getElementById('period-mapping-grid');
        grid.addEventListener('change', e => { if (e.target.matches('select')) this._markSection('periods', e.target.id); });
        document.getElementById('settings-teacher-list').addEventListener('click', e => {
            const b = e.target.closest('button[data-act]');
            if (!b) return;
            const id = Number(b.dataset.teacherId);
            if (b.dataset.act === 'delete') this.deleteTeacherFromSettings(id);
            if (b.dataset.act === 'move') {
                const sel = document.getElementById('settings-teacher-reassign-' + id);
                modals.confirmDeleteTeacher(id, sel ? sel.value : '');
            }
            if (b.dataset.act === 'cancel') this.renderTeachers();
        });
        document.getElementById('settings-skill-list').addEventListener('click', e => {
            const b = e.target.closest('button[data-act]');
            if (!b) return;
            if (b.dataset.act === 'edit') pages.skills.showEditSkillModal(Number(b.dataset.skillId));
            if (b.dataset.act === 'restore') pages.skills.restoreSkill(Number(b.dataset.skillId));
        });
        document.getElementById('settings-standard-list').addEventListener('click', e => {
            const b = e.target.closest('button[data-act="edit"]');
            if (b) pages.skills.showEditStandardModal(Number(b.dataset.standardId));
        });
        // The Skills page's own code saves; when it redraws its lists, Program's lists redraw too
        const after = (name, fn) => {
            const orig = pages.skills[name];
            if (typeof orig !== 'function' || orig.__b23) return;
            const self = this;
            const wrapped = async function(...args) { const r = await orig.apply(this, args); try { await fn.call(self); } catch (err) { console.error(err); } return r; };
            wrapped.__b23 = true;
            pages.skills[name] = wrapped;
        };
        after('renderLibrary', function() { if (this.currentSection === 'skills') return this.renderSkillList(); });
        after('renderStandards', function() { if (this.currentSection === 'standards') return this.renderStandardList(); });
        after('renderCertifications', function() { if (this.currentSection === 'certs') return this.renderCertList(); });
        // The teachers dialog (the student form's way in) and this section show the same list
        const origList = modals.renderTeacherList;
        if (typeof origList === 'function' && !origList.__b23) {
            const self = this;
            modals.renderTeacherList = async function(...args) { const r = await origList.apply(this, args); if (self.currentSection === 'teachers') await self.renderTeachers(); return r; };
            modals.renderTeacherList.__b23 = true;
        }
        // Leaving Settings, or opening another section, with unsaved changes asks first (row #28)
        if (typeof guards !== 'undefined' && !guards.confirmLeave.__b23) {
            const orig = guards.confirmLeave;
            const self = this;
            guards.confirmLeave = function() {
                const cur = document.querySelector('.page:not(.hidden)');
                if (cur && cur.id === 'page-settings' && !self.confirmLeaveSection()) return false;
                return orig.apply(this, arguments);
            };
            guards.confirmLeave.__b23 = true;
        }
        this.initJ2();
        this.showBetaGroup();
    },

    // ---- Beta B24 (i606, board J2): Connections, Safety and data, You. Written without inline handlers;
    // each button calls today's code for it (same functions, same ids, same results). ----
    initJ2: function() {
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        const pick = (btnId, inputId, fn) => {
            on(btnId, () => { const f = document.getElementById(inputId); if (f) f.click(); });
            const f = document.getElementById(inputId);
            if (f) f.addEventListener('change', e => fn(e));
        };
        // Connections > Google Drive sync (rows #260-#262): today's calls; in the beta they end where B02/B03 made them end
        on('drive-sync-now-btn', () => driveSyncNow());
        on('drive-sync-check-btn', () => driveSyncPull.checkOnLoad({ manual: true }));
        on('drive-sync-save-password', () => this.saveSyncPassword());
        on('drive-sync-paused-clear', () => driveSync.clearSyncPaused());
        on('drive-upload-only-btn', () => driveSyncUploadOnly());
        on('drive-upload-undo-btn', () => driveSyncUploadOnly({ formatReset: true }));
        // Student Hub and widget (rows #256, #257): today's saveWebhook
        const hub = document.getElementById('webhook-config-section');
        if (hub) hub.addEventListener('click', e => { const b = e.target.closest('button[data-webhook]'); if (b) this.saveWebhook(b.dataset.webhook); });
        // Backups and data check (J2)
        on('backup-now-btn', () => this.backUpNow());
        on('backup-choose-btn', () => this.toggleBackupList());
        on('backup-export-btn', () => this.exportData());
        on('data-check-again', () => this.checkAgain());
        on('data-check-copy', () => this.copyDataCheck());
        on('drive-look-btn', () => driveSyncLook.run());
        on('release-check-record-btn', () => releaseCheck.recordNow());
        // Imports (rows #270, #274, #275, #277, #278)
        pick('import-json-btn', 'import-file-input', e => this.importData(e));
        pick('import-skills-btn', 'import-skills-file', e => this.importSkillsLibrary(e));
        pick('import-equipment-btn', 'import-equipment-file', e => this.importEquipment(e));
        pick('update-equipment-btn', 'update-equipment-file', e => this.updateEquipmentPreview(e));
        pick('import-standards-btn', 'import-standards-file', e => this.importStandards(e));
        on('import-contract-paste-btn', () => this.importContractGuide('paste'));
        pick('import-contract-file-btn', 'import-contract-file', e => this.importContractGuide('file', e));
        // Exports (rows #90, #91, #271-#273): today's export step (row #25) and today's files
        on('export-attendance-daily-btn', () => exportManager.prompt(ferpa => pages.attendance.exportAttendanceCSV('daily', ferpa)));
        on('export-attendance-summary-btn', () => exportManager.prompt(ferpa => pages.attendance.exportAttendanceCSV('summary', ferpa)));
        on('export-analytics-btn', () => this.exportStudentAnalytics());
        on('ratings-export-btn', () => ratingsExport.open());
        // PIN lock (row #283) and You (rows #284, #285)
        on('settings-pin-update', () => pinLock.changePin());
        const dp = document.getElementById('setting-default-period');
        if (dp) dp.addEventListener('change', () => this.saveDefaultPeriod());
        const br = document.getElementById('setting-backup-reminder-days');
        if (br) br.addEventListener('change', () => this.saveBackupReminderDays());
        // Section save bars (from B23's review): School year and Bell schedules count unsaved changes
        const cal = document.getElementById('settings-tab-calendar');
        if (cal) cal.addEventListener('input', e => { if (e.target.matches('#school-year-start, #school-year-end')) this._markSection('calendar'); });
        const bells = document.getElementById('settings-tab-schedule');
        if (bells) {
            const mark = e => { if (this.isEditingSchedules && e.target.matches('#bell-schedule-inputs input, #num-periods')) this._markSection('bells'); };
            bells.addEventListener('input', mark);
            bells.addEventListener('change', mark);
        }
        on('settings-calendar-cancel', () => { this._cleanSection('calendar'); this.loadSchoolCalendar(); });
        on('settings-bells-cancel', () => { this._cleanSection('bells'); this.updatePeriodInputs(); });
        on('settings-bells-save', () => this.saveCurrentScheduleTab());
    },

    // Beta B24: open Settings at one section from anywhere (home's openCalendarSettings does the same).
    // Links elsewhere carry data-settings-go="<section>"; one listener on the document opens them.
    go: function(key) {
        this._keepSection = true;
        this.currentSection = key;
        router.navigate('settings');
        this.openSection(key, { force: true });
    },
    _goWired: false,
    wireGoLinks: function() {
        if (this._goWired) return;
        this._goWired = true;
        document.addEventListener('click', e => {
            const a = e.target.closest && e.target.closest('[data-settings-go]');
            if (!a) return;
            e.preventDefault();
            this.go(a.dataset.settingsGo);
        });
    },

    // Save Password (row #260), as today's inline button did
    saveSyncPassword: function() {
        const newPass = document.getElementById('drive-sync-password-input').value.trim();
        if (!newPass) { ui.showToast('Enter a password first', 'error'); return; }
        appStorage.local.setItem('drive-sync-password', newPass);
        ui.showToast('Sync password saved!', 'success');
    },

    // The status card (rows #36, #22, #261) and the four tiles. In the beta it says what the copy is
    // (B03's line) and never claims "in sync"; after switch-over it shows the real state.
    _fmtWhen: function(iso) {
        if (!iso) return null;
        const d = new Date(iso);
        if (isNaN(d)) return null;
        const t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        return getTodayString() === formatDateString(d) ? `${t} today` : `${t} on ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
    },
    backupStatus: async function() {
        const device = syncThisDevice();
        const other = device === 'iPad' ? 'PC' : 'iPad';
        const version = await releaseCheck._newestVersion();
        const all = await backupDb.backups.orderBy('createdAt').toArray();
        const last = all.length ? all[all.length - 1] : null;
        const lastWhen = last ? this._fmtWhen(last.createdAt) : null;
        const backupLine = lastWhen ? `Last backup ${lastWhen} on this ${device}` : `No backup on this ${device} yet`;
        if (betaCopy.isBeta()) {
            const build = SHOPFLOW_BUILD.buildNumber ? `ShopFlow Beta, build ${SHOPFLOW_BUILD.buildNumber}` : 'ShopFlow Beta';
            return { state: 'beta', title: betaCopy.copiedLine(await betaCopy.info()),
                line: `${backupLine} · ${build} (${version}) · The beta never uploads, so it is never in sync with your app.` };
        }
        const get = k => { try { return appStorage.local.getItem(k); } catch (e) { return null; } };
        const syncOn = get('drive-sync-enabled') === 'true';
        const paused = get('drive-sync-paused') || get('drive-sync-format-refused');
        const failed = get('auto-backup-last-failure');
        const pulled = this._fmtWhen(get('last-drive-sync-received'));
        const parts = [backupLine, pulled ? `${other} synced ${pulled}` : `nothing from the ${other} yet`, `this ${device} on version ${version}`];
        let title;
        if (failed) title = 'The last automatic backup failed: Back up now, or Export';
        else if (!syncOn) title = 'Drive sync is off on this device';
        else if (paused) title = 'Sync paused: see Google Drive sync';
        else if (!last) title = 'In sync, but no backup on this device yet';
        else title = 'Everything is backed up and in sync';
        return { state: title.startsWith('Everything') ? 'ok' : 'warn', title, line: parts.join(' · ') };
    },
    renderBackupStatus: async function() {
        const card = document.getElementById('settings-backup-status');
        if (!card) return;
        try {
            const s = await this.backupStatus();
            card.dataset.state = s.state;
            document.getElementById('settings-backup-status-title').textContent = s.title;
            document.getElementById('settings-backup-status-line').textContent = s.line;
        } catch (e) {
            console.error('Backup status failed:', e);
            document.getElementById('settings-backup-status-title').textContent = 'Could not read the backup status. Close and reopen the app.';
        }
        // The tiles are the Data check's counts (all records, as its table shows them)
        for (const el of document.querySelectorAll('#settings-backup-tiles [data-tile]')) {
            try { el.textContent = (await db.table(el.dataset.tile).count()).toLocaleString('en-US'); } catch (e) { el.textContent = '?'; }
        }
        const checked = document.getElementById('data-check-checked');
        if (checked) checked.textContent = 'Checked ' + new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        const keep = document.getElementById('auto-backup-keep');
        if (keep) keep.textContent = autoBackup.MAX_BACKUPS;
        const lastEl = document.getElementById('settings-last-backup');
        if (lastEl) {
            const all = await backupDb.backups.orderBy('createdAt').toArray();
            lastEl.textContent = all.length ? (this._fmtWhen(all[all.length - 1].createdAt) || 'unknown time') : 'None yet';
        }
    },
    // Back up now: one snapshot in this browser, as the noon and 4 PM ones (nothing leaves the device)
    backUpNow: async function() {
        const ok = await autoBackup.save('manual');
        if (ok) ui.showToast('Backup saved on this device', 'success');
        await autoBackup.renderList('auto-backup-list');
        await this.renderBackupStatus();
        return ok;
    },
    toggleBackupList: async function() {
        const list = document.getElementById('auto-backup-list');
        const btn = document.getElementById('backup-choose-btn');
        if (!list || !btn) return;
        const open = list.hidden;
        if (open) await autoBackup.renderList('auto-backup-list');
        list.hidden = !open;
        btn.setAttribute('aria-expanded', String(open));
    },
    checkAgain: async function() {
        await this.renderDataCheck();
        await this.renderBackupStatus();
    },
    renderAbout: async function() {
        const v = document.getElementById('about-app-version');
        if (v) v.textContent = await releaseCheck._newestVersion();
        const build = document.getElementById('about-build-number');
        const row = document.getElementById('about-build-row');
        if (row && build) row.hidden = build.hidden;
        const pin = document.getElementById('about-pin-status');
        if (pin) pin.textContent = pinLock.isConfigured() ? 'Active on this device' : 'Not set up';
    },
    showBetaGroup: function() {
        const btn = document.getElementById('settings-tab-btn-beta');
        const group = btn && btn.closest('.settings-menu__group');
        if (group) group.hidden = btn.hidden;
    },
    isNarrow: function() { return !!(window.matchMedia && window.matchMedia(this.NARROW).matches); },
    _dirty: new Set(),
    _markSection: function(key) {
        this._dirty.add(key);
        const card = document.querySelector(`[data-settings-save="${key}"]`);
        if (!card) return;
        card.querySelectorAll('.save-bar__status').forEach(st => { st.textContent = 'Changes not saved yet'; });
        card.querySelectorAll('.save-bar .btn').forEach(b => { b.hidden = false; });
    },
    _cleanSection: function(key) {
        this._dirty.delete(key);
        const card = document.querySelector(`[data-settings-save="${key}"]`);
        if (!card) return;
        card.querySelectorAll('.save-bar__status').forEach(st => { st.textContent = ''; });
        card.querySelectorAll('.save-bar .btn').forEach(b => { b.hidden = true; });
    },
    confirmLeaveSection: function() {
        if (this._dirty.size === 0) return true;
        if (!confirm('Leave without saving? What you changed here will be lost.')) return false;
        [...this._dirty].forEach(k => this._cleanSection(k));
        if (this.currentSection === 'courses') this.loadPeriodMappings();
        if (this.currentSection === 'calendar') this.loadSchoolCalendar();
        if (this.currentSection === 'bells') this.updatePeriodInputs();
        return true;
    },
    sectionToOpen: function() {
        let key = null;
        try { key = appStorage.local.getItem('settings-section'); } catch (e) { key = null; }
        return this.SECTIONS.includes(key) && this.sectionAvailable(key) ? key : 'courses';
    },
    sectionAvailable: function(key) {
        const b = document.querySelector(`.settings-menu__item[data-section="${key}"]`);
        return !!b && !b.hidden;
    },
    // Opens one section (and, on a narrow screen, shows it with Back in place of the menu)
    openSection: function(key, opts) {
        this.initShell();
        if (!this.SECTIONS.includes(key)) return false;
        if (this.currentSection && this.currentSection !== key && !(opts && opts.force) && !this.confirmLeaveSection()) return false;
        this.currentSection = key;
        document.querySelectorAll('#settings-pane .settings-section').forEach(s => { s.hidden = s.dataset.section !== key; });
        document.querySelectorAll('#settings-menu .settings-menu__item').forEach(b => {
            const open = b.dataset.section === key;
            b.classList.toggle('is-open', open);
            if (open) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
        });
        const layout = document.getElementById('settings-layout');
        if (layout) layout.dataset.view = 'section';
        try { appStorage.local.setItem('settings-section', key); } catch (e) { /* this device only */ }
        this.loadSection(key, !!(opts && opts.fromRender));
        return true;
    },
    showMenu: function() {
        if (!this.confirmLeaveSection()) return;
        const layout = document.getElementById('settings-layout');
        if (layout) layout.dataset.view = 'menu';
    },
    // What each section loads when it opens (today's tab hooks, plus the new sections' lists). Settings' own
    // render has just drawn the courses, periods, flex name, end class steps and automations: not twice.
    loadSection: function(key, fromRender) {
        if (key === 'calendar') this.populateArchiveYearDropdown();
        if (key === 'courses' && !fromRender) { this.renderClasses(); this.loadPeriodMappings(); }
        if (key === 'bells' && !fromRender) this.loadFlexPeriodName();
        if (key === 'teachers') this.renderTeachers();
        if (key === 'skills') this.renderSkillList();
        if (key === 'standards') this.renderStandardList();
        if (key === 'certs') this.renderCertList();
        if (key === 'endclass' && !fromRender) this.loadEndClassSteps();
        if ((key === 'emails' || key === 'autotasks' || key === 'hub') && !fromRender) this.loadWebhooks();
        if (key === 'autotasks' && typeof homeView !== 'undefined') homeView.loadBehindSwitch();   // Beta B10 (Decisions v2 answer 3)
        if (key === 'deleted') this.renderDeletedItems();
        if (key === 'backups') { this.renderBackupStatus(); this.renderDataCheck(); this.renderActivityLog(); skillsMigration.initCard(); releaseCheck.render(); }
        if (key === 'drive' && !fromRender) this.initDriveSyncToggle();
        if (key === 'about') this.renderAbout();
        if (key === 'beta') betaCopy.renderPanel();   // B03: copy in, refresh, sample data, storage
        if (key === 'prefs') { this.loadDefaultPeriod(); this.loadBackupReminderDays(); this.loadQuickActions(); }
    },
    // Today's tab names still work (other code and old links call setTab): each opens the section that holds it
    setTab: function(tabId, btn) {
        const key = this.TAB_SECTION[tabId] || tabId;
        return this.openSection(key);
    },

    // ---- Courses and periods (J1) ----
    // Enrolled students this school year in the course's periods (the attendance rule: not ended, not deleted)
    courseStudentCounts: async function(classes) {
        const year = await getActiveSchoolYear();
        const today = getTodayString();
        const live = new Set(excludeDeleted(await db.students.toArray()).filter(s => s.status !== 'archived').map(s => s.id));
        const enr = (await db.enrollments.toArray()).filter(e => (!e.schoolYear || e.schoolYear === year) && !enrollmentEnded(e, today) && live.has(e.studentId));
        const out = {};
        classes.forEach(c => {
            const periods = (c.periods || []).map(String);
            out[c.id] = new Set(enr.filter(e => periods.includes(String(e.period))).map(e => e.studentId)).size;
        });
        return out;
    },
    periodWords: function(periods) {
        const list = (periods || []).map(p => p === 'wildcat' ? state.flexPeriodName : 'P' + p);
        return list.length ? list.join(', ') : 'No periods';
    },
    savePeriodMappingsFromBar: async function() {
        await this.savePeriodMappings();
        this._cleanSection('periods');
    },
    archiveOrRestoreFromForm: async function() {
        const id = state.editingClassId;
        if (!id) return;
        const cls = await db.classes.get(id);
        if (!cls) return;
        const before = cls.status;
        if (cls.status === 'archived') await this.restoreClass(id);
        else await this.archiveClass(id);
        const now = await db.classes.get(id);
        if (now && now.status !== before) this.hideClassModal();
    },

    // ---- Teachers (row #76, Decisions v2): the same records as the Manage Teachers dialog ----
    renderTeachers: async function() {
        const box = document.getElementById('settings-teacher-list');
        if (!box) return;
        const teachers = await db.teachers.orderBy('lastName').toArray();
        if (teachers.length === 0) { box.innerHTML = '<p class="settings-empty">No teachers added yet.</p>'; return; }
        box.innerHTML = teachers.map(t => `
            <div class="settings-row" id="settings-teacher-row-${t.id}">
                <div class="settings-row__main"><span class="settings-row__name">${escapeHtml(t.lastName)}</span>
                    <span class="settings-row__meta">${escapeHtml(t.email)}</span></div>
                <button type="button" class="btn btn--secondary" data-act="delete" data-teacher-id="${t.id}" aria-label="Delete ${escapeHtml(t.lastName)}">Delete</button>
            </div>`).join('');
    },
    addTeacherFromSettings: async function() {
        const name = document.getElementById('settings-teacher-name');
        const email = document.getElementById('settings-teacher-email');
        const n = name.value.trim(), m = email.value.trim();
        if (!n || !m) { ui.showToast('Please provide both a name and an email', 'error'); return; }
        try {
            await db.teachers.add({ lastName: n, email: m });   // the dialog's record, field for field
            driveSync.markDirty();
            ui.showToast('Teacher added!', 'success');
            name.value = ''; email.value = '';
            await this.renderTeachers();
        } catch (error) {
            console.error('Error saving teacher:', error);
            ui.showToast('Failed to save teacher', 'error');
        }
    },
    deleteTeacherFromSettings: async function(id) {
        const teacher = await db.teachers.get(id);
        if (!teacher) return;
        const affected = await modals.studentsWithWildcatTeacher(teacher.email);
        if (affected.length === 0) {
            if (!confirm('Are you sure you want to delete this teacher?')) return;
            await modals.confirmDeleteTeacher(id, null);
            return this.renderTeachers();
        }
        // Today's move-then-delete: who takes their students over (counts only, never names)
        const others = (await db.teachers.orderBy('lastName').toArray()).filter(t => t.id !== id);
        const row = document.getElementById('settings-teacher-row-' + id);
        if (!row) return;
        row.querySelectorAll('.settings-teacher-move').forEach(p => p.remove());
        const panel = document.createElement('div');
        panel.className = 'settings-teacher-move';
        panel.innerHTML = `
            <label class="form-label" for="settings-teacher-reassign-${id}">${affected.length} student(s) have this teacher as their <span data-flex-label>${escapeHtml(state.flexPeriodName)}</span> teacher. Move them to:</label>
            <select id="settings-teacher-reassign-${id}" class="form-select">
                ${others.map(t => `<option value="${t.id}">${escapeHtml(t.lastName)} — ${escapeHtml(t.email)}</option>`).join('')}
                <option value="">Nobody for now (their no-show emails won't send until you choose)</option>
            </select>
            <span class="settings-row__actions">
                <button type="button" class="btn btn--secondary" data-act="cancel" data-teacher-id="${id}">Cancel</button>
                <button type="button" class="btn btn--secondary" data-act="move" data-teacher-id="${id}">Move and delete</button>
            </span>`;
        row.appendChild(panel);
    },

    // ---- Program: a second way in; the Skills page's code opens and saves every form ----
    renderSkillList: async function() {
        const box = document.getElementById('settings-skill-list');
        if (!box) return;
        const all = await db.skills.toArray();
        const shown = all.filter(s => !isSkillHidden(s)).sort((a, b) => (a.category || '').localeCompare(b.category || '') || (a.name || '').localeCompare(b.name || ''));
        const retired = all.filter(s => s.retiredAt && !s.deletedAt).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        let html = shown.length ? '' : '<p class="settings-empty">No skills yet. Add skill makes the first one.</p>';
        let cat = null;
        shown.forEach(s => {
            if ((s.category || 'Other') !== cat) { cat = s.category || 'Other'; html += `<h5 class="settings-rows__group">${escapeHtml(cat)}</h5>`; }
            html += `<div class="settings-row">
                <div class="settings-row__main"><span class="settings-row__name">${escapeHtml(s.name)}</span>${s.description ? `<span class="settings-row__meta">${escapeHtml(s.description)}</span>` : ''}</div>
                <button type="button" class="btn btn--secondary" data-act="edit" data-skill-id="${s.id}" aria-label="Edit ${escapeHtml(s.name)}">Edit</button>
            </div>`;
        });
        if (retired.length) {
            html += `<h5 class="settings-rows__group">Retired skills (${retired.length})</h5>` + retired.map(s => `<div class="settings-row">
                <div class="settings-row__main"><span class="settings-row__name">${escapeHtml(s.name)}</span>${s.retiredNote ? `<span class="settings-row__meta">${escapeHtml(s.retiredNote)}</span>` : ''}</div>
                <button type="button" class="btn btn--secondary" data-act="restore" data-skill-id="${s.id}" aria-label="Restore ${escapeHtml(s.name)}">Restore</button>
            </div>`).join('');
        }
        box.innerHTML = html;
    },
    renderStandardList: async function() {
        const box = document.getElementById('settings-standard-list');
        if (!box) return;
        const standards = await db.standards.toArray();
        const links = await db.activityStandards.toArray();
        box.innerHTML = standards.length ? standards.map(st => {
            const n = links.filter(l => l.standardId === st.id).length;
            return `<div class="settings-row">
                <div class="settings-row__main"><span class="settings-row__name">${escapeHtml(st.code || '')} ${escapeHtml(st.name || '')}</span>
                    <span class="settings-row__meta">${escapeHtml(st.category || 'Custom')} · ${n === 1 ? '1 assignment' : n + ' assignments'}</span></div>
                <button type="button" class="btn btn--secondary" data-act="edit" data-standard-id="${st.id}" aria-label="Edit ${escapeHtml(st.code || st.name || 'standard')}">Edit</button>
            </div>`;
        }).join('') : '<p class="settings-empty">No standards yet. Add standard makes the first one.</p>';
    },
    // Counts only (no student names, so Privacy mode needs nothing more); Certify students opens today's sheet
    renderCertList: async function() {
        const box = document.getElementById('settings-cert-list');
        if (!box) return;
        const items = excludeDeleted(await db.inventory.toArray()).filter(i => i.category === 'tools' || i.category === 'electronics' || i.category === 'safety');
        const certs = await db.certifications.toArray();
        const live = new Set(excludeDeleted(await db.students.toArray()).map(s => s.id));
        box.innerHTML = items.length ? items.map(item => {
            const n = new Set(certs.filter(c => c.toolId === item.id && live.has(c.studentId)).map(c => c.studentId)).size;
            return `<div class="settings-row">
                <div class="settings-row__main"><span class="settings-row__name">${escapeHtml(item.name)}</span>
                    <span class="settings-row__meta">${n === 1 ? '1 student certified' : n + ' students certified'}</span></div>
            </div>`;
        }).join('') : '<p class="settings-empty">No tools or equipment in Inventory yet (categories Tools, Electronics or Safety Equipment).</p>';
    },

    loadDefaultPeriod: async function() {
        const select = document.getElementById('setting-default-period');
        if (!select) return;
        const enrollments = await db.enrollments.toArray();
        const periods = [...new Set(enrollments.map(e => String(e.period)))].sort((a, b) => {
            if (a === 'wildcat') return 1;
            if (b === 'wildcat') return -1;
            return Number(a) - Number(b);
        });
        let html = '<option value="">None (auto-detect)</option>';
        periods.forEach(p => {
            const label = p === 'wildcat' ? state.flexPeriodName : `Period ${p}`;
            html += `<option value="${escapeHtml(p)}">${label}</option>`;
        });
        select.innerHTML = html;
        const setting = await db.settings.get('default-period');
        if (setting && setting.value) {
            select.value = setting.value;
        }
    },

    saveDefaultPeriod: async function() {
        const value = document.getElementById('setting-default-period').value;
        await db.settings.put({ key: 'default-period', value: value });
        driveSync.markDirty();
        logAction('update', 'settings', null, 'Default period set to: ' + (value || 'none'));
        ui.showToast('Default period saved', 'success');
    },

    loadBackupReminderDays: async function() {
        const select = document.getElementById('setting-backup-reminder-days');
        if (!select) return;
        const setting = await db.settings.get('backup-reminder-days');
        select.value = setting ? String(setting.value) : '7';
    },

    saveBackupReminderDays: async function() {
        const value = parseInt(document.getElementById('setting-backup-reminder-days').value);
        await db.settings.put({ key: 'backup-reminder-days', value: value });
        driveSync.markDirty();
        logAction('update', 'settings', null, 'Backup reminder set to: ' + (value === 0 ? 'never' : value + ' days'));
        ui.showToast('Backup reminder updated', 'success');
    },

    loadQuickActions: async function() {
        const container = document.getElementById('setting-quick-actions-list');
        if (!container) return;

        const setting = await db.settings.get('dashboard-quick-actions');
        let actionConfig;
        if (setting && Array.isArray(setting.value)) {
            actionConfig = setting.value;
            QUICK_ACTION_REGISTRY.forEach(regAction => {
                if (!actionConfig.find(a => a.id === regAction.id)) {
                    actionConfig.push({ id: regAction.id, label: regAction.label, enabled: true });
                }
            });
            actionConfig = actionConfig.filter(a => QUICK_ACTION_REGISTRY.find(r => r.id === a.id));
        } else {
            actionConfig = QUICK_ACTION_REGISTRY.map(a => ({ id: a.id, label: a.label, enabled: true }));
        }

        // Beta B24 (row #288): rows with a labelled switch and Move up / Move down, no inline handlers
        container.innerHTML = actionConfig.map(action => `
            <div class="settings-row settings-quick" data-action-id="${escapeHtml(action.id)}">
                <label class="settings-switch settings-quick__name">
                    <input type="checkbox" role="switch" data-qa-toggle="${escapeHtml(action.id)}" ${action.enabled ? 'checked' : ''}>
                    <span>${escapeHtml(action.label)}</span>
                </label>
                <span class="settings-row__actions">
                    <button type="button" class="btn btn--secondary" data-qa-move="-1" data-qa-id="${escapeHtml(action.id)}" aria-label="Move ${escapeHtml(action.label)} up">Up</button>
                    <button type="button" class="btn btn--secondary" data-qa-move="1" data-qa-id="${escapeHtml(action.id)}" aria-label="Move ${escapeHtml(action.label)} down">Down</button>
                </span>
            </div>
        `).join('');
        if (!container.dataset.wired) {
            container.dataset.wired = '1';
            container.addEventListener('click', e => { const b = e.target.closest('button[data-qa-move]'); if (b) this.moveQuickAction(b.dataset.qaId, Number(b.dataset.qaMove)); });
            container.addEventListener('change', e => { const i = e.target.closest('input[data-qa-toggle]'); if (i) this.toggleQuickAction(i.dataset.qaToggle, i.checked); });
        }
    },

    toggleQuickAction: async function(actionId, enabled) {
        const setting = await db.settings.get('dashboard-quick-actions');
        let config = setting?.value || QUICK_ACTION_REGISTRY.map(a => ({ id: a.id, label: a.label, enabled: true }));
        const item = config.find(a => a.id === actionId);
        if (item) item.enabled = enabled;
        await db.settings.put({ key: 'dashboard-quick-actions', value: config });
        driveSync.markDirty();
        ui.showToast('Quick actions updated', 'success');
    },

    moveQuickAction: async function(actionId, direction) {
        const setting = await db.settings.get('dashboard-quick-actions');
        let config = setting?.value || QUICK_ACTION_REGISTRY.map(a => ({ id: a.id, label: a.label, enabled: true }));
        const idx = config.findIndex(a => a.id === actionId);
        const newIdx = idx + direction;
        if (newIdx < 0 || newIdx >= config.length) return;
        [config[idx], config[newIdx]] = [config[newIdx], config[idx]];
        await db.settings.put({ key: 'dashboard-quick-actions', value: config });
        driveSync.markDirty();
        this.loadQuickActions();
    },

    // --- Flex Period Name (Sprint 15) ---
    loadFlexPeriodName: async function() {
        const input = document.getElementById('setting-flex-period-name');
        if (!input) return;
        const setting = await db.settings.get('flex-period-name');
        input.value = setting?.value || 'Wildcat';
    },

    saveFlexPeriodName: async function() {
        const input = document.getElementById('setting-flex-period-name');
        const value = input.value.trim() || 'Wildcat';
        await db.settings.put({ key: 'flex-period-name', value: value });
        state.flexPeriodName = value;
        // Update all display labels throughout the app
        document.querySelectorAll('[data-flex-label]').forEach(el => {
            el.textContent = value;
        });
        driveSync.markDirty();
        logAction('update', 'settings', null, 'Flex period name set to: ' + value);
        ui.showToast('Flex period name saved', 'success');
    },

    // --- End Class Steps (Sprint 15) ---
    loadEndClassSteps: async function() {
        const container = document.getElementById('setting-end-class-steps');
        if (!container) return;
        const setting = await db.settings.get('end-class-steps');
        const steps = setting?.value || {
            stationCheckout: true,
            returnTools: true,
            pcRestart: true,
            absentNotifications: true,
            wildcatScheduling: true,
            hubSync: true
        };

        const stepLabels = {
            stationCheckout: 'Team Station Checkout',
            returnTools: 'Return Borrowed Tools',
            pcRestart: 'PC Restart Reminder',
            absentNotifications: 'Absent Student Notifications',
            wildcatScheduling: state.flexPeriodName + ' Period Scheduling',
            hubSync: 'Sync to Student Hub'
        };

        container.innerHTML = Object.entries(stepLabels).map(([key, label]) => `
            <label style="display: flex; align-items: center; gap: var(--space-sm); cursor: pointer; padding: var(--space-xs) 0;">
                <input type="checkbox" ${steps[key] !== false ? 'checked' : ''} onchange="pages.settings.toggleEndClassStep('${key}', this.checked)">
                <span>${escapeHtml(label)}</span>
            </label>
        `).join('');
    },

    toggleEndClassStep: async function(stepKey, enabled) {
        const setting = await db.settings.get('end-class-steps');
        const steps = setting?.value || {
            stationCheckout: true,
            returnTools: true,
            pcRestart: true,
            absentNotifications: true,
            wildcatScheduling: true,
            hubSync: true
        };
        steps[stepKey] = enabled;
        await db.settings.put({ key: 'end-class-steps', value: steps });
        driveSync.markDirty();
        logAction('update', 'settings', null, `End class step "${stepKey}" ${enabled ? 'enabled' : 'disabled'}`);
        ui.showToast('End of class steps updated', 'success');
    },

    initDriveSyncToggle: function() {
        const toggle = document.getElementById('drive-sync-toggle');
        const label = document.getElementById('drive-sync-toggle-label');
        const config = document.getElementById('drive-sync-config');
        const passwordInput = document.getElementById('drive-sync-password-input');

        if (!toggle) return;

        // Restore saved state
        betaCopy.enforceSyncOff();   // B03: Auto-Sync is always off in the beta
        const enabled = appStorage.local.getItem('drive-sync-enabled') === 'true';
        toggle.checked = enabled;
        label.textContent = enabled ? 'On' : 'Off';
        config.style.display = '';
        // B03 (map row #260): in the beta the switch is shown off and disabled, with one line saying why
        if (betaCopy.isBeta()) {
            toggle.disabled = true;
            const why = document.getElementById('drive-sync-beta-off');
            if (why) why.hidden = false;
        }

        // Restore saved password
        const savedPassword = appStorage.local.getItem('drive-sync-password');
        if (savedPassword) passwordInput.value = savedPassword;

        // Update last push/pull times
        driveSync.updateSyncStatusUI();

        // Toggle handler: added once, however many times Settings opens (i173). Settings runs this
        // on every visit; each extra listener used to repeat the toast and the dirty mark.
        if (toggle.dataset.syncListener === '1') return;
        toggle.dataset.syncListener = '1';
        toggle.addEventListener('change', function() {
            const automationsEnabled = appStorage.local.getItem('automations-enabled') === 'true';
            const webhookUrl = appStorage.local.getItem('webhook_absent') ||
                                appStorage.local.getItem('webhook_wildcat');

            if (toggle.checked && betaCopy.isBeta()) {   // B03: never on in the beta
                toggle.checked = false;
                betaCopy.enforceSyncOff();
                return;
            }
            if (toggle.checked && (!automationsEnabled || !webhookUrl)) {
                ui.showToast('Automations must be enabled and webhook URL set before enabling sync.', 'error', 5000);
                toggle.checked = false;
                return;
            }

            if (toggle.checked) {
                const pass = passwordInput.value.trim();
                if (!pass) {
                    ui.showToast('Enter a sync password first, then enable sync.', 'error', 5000);
                    toggle.checked = false;
                    return;
                }
                appStorage.local.setItem('drive-sync-password', pass);
                appStorage.local.setItem('drive-sync-enabled', 'true');
                label.textContent = 'On';
                config.style.display = '';
                ui.showToast('Drive sync enabled! First push in 30 seconds.', 'success');
                driveSync.markDirty();
            } else {
                appStorage.local.setItem('drive-sync-enabled', 'false');
                label.textContent = 'Off';
                ui.showToast('Drive sync disabled.', 'info');
            }
            driveSync.updateSyncStatusUI(); // Upload only shows only while sync is off (P16 N4)
        });
    },

    renderDeletedItems: async function() {
        const container = document.getElementById('deleted-items-list');
        if (!container) return;

        try {
            const deletedStudents = (await db.students.toArray()).filter(s => s.deletedAt && !s.permanentlyDeleted);
            const deletedTeams = (await db.teams.toArray()).filter(t => t.deletedAt && !t.permanentlyDeleted);
            const deletedActivities = (await db.activities.toArray()).filter(a => a.deletedAt && !a.permanentlyDeleted);
            const deletedInventory = (await db.inventory.toArray()).filter(i => i.deletedAt && !i.permanentlyDeleted);

            const total = deletedStudents.length + deletedTeams.length + deletedActivities.length + deletedInventory.length;

            if (total === 0) {
                container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No deleted items.</p>';
                return;
            }

            // Beta B24 (rows #290, #71, #103): rows divided by line, no inline handlers (one listener on the list),
            // no red (Permanently Delete is secondary, behind today's confirm), and in Privacy mode a student
            // shows by id only
            const hide = typeof privacyMode !== 'undefined' && privacyMode.isOn();
            const row = (table, id, name, at) => `<div class="settings-row" data-deleted-row="${table}-${id}">
                        <div class="settings-row__main"><span class="settings-row__name">${escapeHtml(name)}</span>
                            <span class="settings-row__meta">Deleted ${escapeHtml(new Date(at).toLocaleDateString())}</span></div>
                        <span class="settings-row__actions">
                            <button type="button" class="btn btn--secondary" data-deleted-act="restore" data-table="${table}" data-id="${id}">Restore</button>
                            <button type="button" class="btn btn--secondary" data-deleted-act="purge" data-table="${table}" data-id="${id}">Permanently Delete</button>
                        </span>
                    </div>`;
            const group = (title, items) => items.length ? `<h4 class="settings-rows__group">${title}</h4><div class="settings-rows">${items.join('')}</div>` : '';
            let html = '';
            html += group('Students', deletedStudents.map(s => row('students', s.id, hide ? `Student ${s.id}` : displayName(s), s.deletedAt)));
            html += group('Teams', deletedTeams.map(t => row('teams', t.id, t.name, t.deletedAt)));
            html += group('Assignments', deletedActivities.map(a => row('activities', a.id, a.name, a.deletedAt)));
            html += group('Inventory', deletedInventory.map(i => row('inventory', i.id, i.name, i.deletedAt)));
            if (!container.dataset.wired) {
                container.dataset.wired = '1';
                container.addEventListener('click', e => {
                    const btn = e.target.closest('button[data-deleted-act]');
                    if (!btn) return;
                    const id = Number(btn.dataset.id);
                    if (btn.dataset.deletedAct === 'restore') this.restoreItem(btn.dataset.table, id);
                    else this.permanentlyDelete(btn.dataset.table, id);
                });
            }

            container.innerHTML = html;
        } catch (err) {
            console.error('Error loading deleted items:', err);
            container.innerHTML = '<p style="color: var(--color-error);">Failed to load deleted items.</p>';
        }
    },

    // ── Data check (plan row 1-04): per-table counts and sync times, counts only ──
    _dataCheckText: '',

    renderDataCheck: async function() {
        const body = document.getElementById('data-check-body');
        if (!body) return;
        try {
            const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
                          (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
            const device = isIOS ? 'iPad' : 'PC';
            let appVersion = 'unknown';
            try {
                const names = await appStorage.caches.keys();   // B01: this build's caches only
                const v = names.filter(n => /^esb-v\d+$/.test(n)).sort((a, b) => parseInt(b.slice(5)) - parseInt(a.slice(5)))[0];
                if (v) appVersion = v;
            } catch (e) { /* caches unavailable (private mode) */ }
            const when = key => {
                const iso = appStorage.local.getItem(key);
                if (!iso) return 'never';
                const d = new Date(iso);
                return isNaN(d) ? 'never' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
            };
            const syncOn = appStorage.local.getItem('drive-sync-enabled') === 'true';
            // Beta B24 (B2W's review): with sending off nothing is ever uploaded, so no upload time shows (not even one left over)
            const lastUpload = sendWords.off() ? 'none (sending is off)' : when('last-drive-sync-push');
            // P16 C4.2: one line saying whether the skills migration has run on this device
            const epochRow = await db.settings.get('sync-epoch');
            const epochVal = epochRow && epochRow.value;
            const epochText = (epochVal && epochVal.id)
                ? `done ${new Date(epochVal.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (${epochVal.id})`
                : 'not done';
            const pausedMsg = appStorage.local.getItem('drive-sync-paused') || '';
            // Tables the Drive sync never merges (driveSync.applyPulledData skips them)
            const localOnly = new Set(['activityLog']);
            // P20: after the identity cutover the epoch line names it, alerts stay on each device
            // (D-a), and standing lines show unresolved references and shared names/codes (expected 0)
            const uidMode = identity.isUidEpoch(epochVal && epochVal.id);
            const epochLabel = uidMode ? 'Identity cutover' : 'Skills migration';
            const identityLines = [];
            if (uidMode) {
                localOnly.add('alerts');
                identityLines.push(`Unresolved references: ${await identity.unresolvedCount()}`, ...(await identity.standingLines()));
            }

            const rows = [];
            for (const table of db.tables.slice().sort((a, b) => a.name.localeCompare(b.name))) {
                const records = await table.toArray();
                const deleted = records.filter(r => r && r.deletedAt).length;
                rows.push({ name: table.name, total: records.length, deleted, localOnly: localOnly.has(table.name) });
            }
            const grand = rows.filter(r => !r.localOnly).reduce((s, r) => s + r.total, 0);

            const lines = [
                `ShopFlow data check (counts only) · ${device} · ${new Date().toLocaleString('en-US')}`,
                `App version: ${appVersion} · Database version: ${db.verno} · Sync: ${syncOn ? 'on' : 'off'}`,
                `Last upload: ${lastUpload} · Last download: ${when('last-drive-sync-received')}`,
                `${epochLabel}: ${epochText}`,
                ...identityLines,
                ...(pausedMsg ? [pausedMsg] : []),
                '',
                ...rows.map(r => `${r.name}: ${r.total}${r.deleted ? ` (${r.deleted} deleted)` : ''}${r.localOnly ? ' [this device only]' : ''}`),
                '',
                `Total in synced tables: ${grand}`
            ];
            this._dataCheckText = lines.join('\n');

            body.innerHTML = `
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: var(--space-sm); margin-bottom: var(--space-base); font-size: var(--font-size-body-small);">
                    <div><strong>This device:</strong> <span id="data-check-device">${device}</span></div>
                    <div><strong>App version:</strong> ${escapeHtml(appVersion)}</div>
                    <div><strong>Database version:</strong> ${db.verno}</div>
                    <div><strong>Sync:</strong> ${syncOn ? 'on' : 'off'}</div>
                    <div><strong>Last upload:</strong> <span id="data-check-last-upload">${escapeHtml(lastUpload)}</span></div>
                    <div><strong>Last download:</strong> <span id="data-check-last-download">${escapeHtml(when('last-drive-sync-received'))}</span></div>
                    <div><strong>${epochLabel}:</strong> <span id="data-check-epoch">${escapeHtml(epochText)}</span></div>
                </div>
                ${identityLines.length ? `<p id="data-check-identity" style="font-size: var(--font-size-body-small); white-space: pre-line;">${escapeHtml(identityLines.join('\n'))}</p>` : ''}
                ${pausedMsg ? `<p id="data-check-paused" style="color: var(--color-error); font-weight: 600; font-size: var(--font-size-body-small);">✗ ${escapeHtml(pausedMsg)}</p>` : ''}
                <table class="data-check-table" style="width: 100%; border-collapse: collapse; font-size: var(--font-size-body-small);">
                    <thead><tr style="text-align: left; border-bottom: 1px solid var(--color-border);">
                        <th style="padding: 4px 6px;">Table</th>
                        <th style="padding: 4px 6px; text-align: right;">Records</th>
                        <th style="padding: 4px 6px; text-align: right;">Of which deleted</th>
                    </tr></thead>
                    <tbody>
                        ${rows.map(r => `<tr data-table="${r.name}" style="border-bottom: 1px solid var(--color-border);${r.localOnly ? ' color: var(--color-text-tertiary);' : ''}">
                            <td style="padding: 4px 6px;">${r.name}${r.localOnly ? ' <em>(this device only)</em>' : ''}</td>
                            <td class="data-check-total" style="padding: 4px 6px; text-align: right;">${r.total}</td>
                            <td style="padding: 4px 6px; text-align: right;">${r.deleted || ''}</td>
                        </tr>`).join('')}
                    </tbody>
                    <tfoot><tr><td style="padding: 6px; font-weight: 600;">Total in synced tables</td><td id="data-check-grand" style="padding: 6px; text-align: right; font-weight: 600;">${grand}</td><td></td></tr></tfoot>
                </table>`;
        } catch (e) {
            console.error('Data check failed:', e);
            body.innerHTML = '<p style="color: var(--color-error);">Could not read the counts. Close and reopen the app, then try again.</p>';
        }
    },

    copyDataCheck: async function() {
        if (!this._dataCheckText) await this.renderDataCheck();
        try {
            await navigator.clipboard.writeText(this._dataCheckText);
            ui.showToast('Counts copied (no names)', 'success');
        } catch (e) {
            ui.showToast('Could not copy. Take a screenshot of this screen instead.', 'warning');
        }
    },

    // s1070 (i473): (log) → the name of the student, group or assignment a row names by id, or ''
    _activityLogNames: async function(logs) {
        const kinds = { student: ['students', 'student', s => displayName(s)], team: ['teams', 'group', t => t.name], activity: ['activities', 'assignment', a => a.name] };
        const maps = {};
        for (const [type, [table]] of Object.entries(kinds)) {
            const wanted = [...new Set(logs.filter(l => l.entityType === type && l.entityId != null).map(l => l.entityId))];
            if (!wanted.length) continue;
            try {
                const rows = await db.table(table).bulkGet(wanted);
                maps[type] = new Map(rows.filter(Boolean).map(r => [r.id, r]));
            } catch (e) { /* names are only a help on this screen */ }
        }
        return (log) => {
            const kind = kinds[log.entityType];
            if (!kind || !maps[log.entityType] || typeof log.description !== 'string') return '';
            // only rows written the ids-only way ("student 412"), so older rows don't show a name twice
            if (!new RegExp(`\\b${kind[1]} ${log.entityId}\\b`, 'i').test(log.description)) return '';
            const rec = maps[log.entityType].get(log.entityId);
            return rec ? String(kind[2](rec) || '') : '';
        };
    },

    renderActivityLog: async function() {
        const container = document.getElementById('activity-log-list');
        if (!container) return;

        try {
            const logs = await db.activityLog.orderBy('id').reverse().toArray();

            if (logs.length === 0) {
                container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No actions recorded yet.</p>';
                return;
            }

            const actionIcons = {
                create: icon('plus'), update: icon('pencil'), delete: icon('trash'), archive: icon('box'),
                restore: icon('restore'), import: icon('upload'), export: icon('download'), grade: icon('note'),
                attendance: icon('clipboard'), undo: icon('undo')
            };

            // s1070 (i473): rows name a student, group or assignment by id; this screen (on this device
            // only) looks the name up as it draws. Rows are never rewritten.
            // Beta B24: in Privacy mode the log shows no names (its rows name ids only)
            const nameOf = (typeof privacyMode !== 'undefined' && privacyMode.isOn()) ? () => '' : await this._activityLogNames(logs);

            let html = '<div style="max-height: 400px; overflow-y: auto;">';
            for (const log of logs) {
                const icon = actionIcons[log.action] || '•';
                const timeAgo = formatTimeAgo(new Date(log.timestamp));
                const who = nameOf(log);
                html += `<div style="display: flex; gap: var(--space-sm); align-items: flex-start; padding: var(--space-sm) 0; border-bottom: 1px solid var(--color-border);">
                    <span style="flex-shrink: 0; font-size: 1.1em;">${icon}</span>
                    <div style="flex: 1; min-width: 0;">
                        <span style="font-size: var(--font-size-body-small);">${escapeHtml(log.description)}${who ? ` · ${escapeHtml(who)}` : ''}</span>
                        <div style="font-size: var(--type-label-size); color: var(--color-text-tertiary); margin-top: 2px;">${timeAgo}</div>
                    </div>
                </div>`;
            }
            html += '</div>';
            container.innerHTML = html;
        } catch (err) {
            console.error('Error loading activity log:', err);
            container.innerHTML = '<p style="color: var(--color-error);">Failed to load activity log.</p>';
        }
    },

    restoreItem: async function(table, id) {
        try {
            // 3-18: restoredAt lets the restore win over the other device's older deletion at the next sync
            const updates = { deletedAt: null, restoredAt: new Date().toISOString() };
            updates.updatedAt = updates.restoredAt;
            if (table === 'students') {
                // A student comes back with the status they had. Students deleted before this
                // fix have no statusBeforeDelete, so they come back active.
                const record = await db.students.get(id);
                updates.status = (record && record.statusBeforeDelete) || 'active';
            }
            await db[table].update(id, updates);
            driveSync.markDirty(); await logAction('restore', table, id, `Restored ${table.slice(0, -1)} from Deleted Items`);
            if (table === 'activities') behindList.pushMissingPlan('assignment-save');   // i435: quiet; the save never waits for it
            ui.showToast('Item restored successfully', 'success');
            this.renderDeletedItems();
        } catch (err) {
            console.error('Error restoring item:', err);
            ui.showToast('Failed to restore item', 'error');
        }
    },

    // s620: open checkouts of an inventory item (an item that is out can't be deleted)
    openCheckouts: async function(itemId) {
        return (await db.checkouts.toArray()).filter(c => String(c.itemId) === String(itemId) && !c.returnedAt && !c.deletedAt).length;
    },

    permanentlyDelete: async function(table, id) {
        const record = await db[table].get(id);
        const name = record ? (table === 'students' ? displayName(record) : (record.name || 'this item')) : 'this item';
        // s620: an inventory item that is checked out can't be deleted
        if (table === 'inventory') {
            const out = await this.openCheckouts(id);
            if (out > 0) {
                ui.showToast(`"${name}" is checked out (${out}). Check it back in first, then delete it.`, 'error', 8000);
                return;
            }
        }
        // s620 (R5 note B): nor a student who holds an item (the item would then show as in stock)
        if (table === 'students') {
            const held = (await db.checkouts.toArray()).filter(c => String(c.studentId) === String(id) && !c.returnedAt && !c.deletedAt).length;
            if (held > 0) {
                ui.showToast(`${held} item${held === 1 ? '' : 's'} checked out to this student: check ${held === 1 ? 'it' : 'them'} in first, then delete.`, 'error', 8000);
                return;
            }
        }
        if (!confirm(`Permanently delete "${name}"? This will remove all associated data and CANNOT be undone.`)) {
            return;
        }

        try {
            const now = new Date().toISOString();
            // s620 (i233): every row deleted here goes on the synced deletion list, so the other device
            // deletes it too and never sends it back. A student is removed everywhere (Mitch Q3): every
            // row that points at them, and their own record down to a tombstone with no name, email or
            // anonId; the stored snapshots on both devices are scrubbed the same way. A team, assignment
            // or inventory item keeps its tombstone (no student data in it), as before.
            const removed = [];
            const del = async (t, rows) => {
                for (const r of rows) {
                    if (r.uid) removed.push({ table: t, uid: r.uid });
                    await db.table(t).delete(r.id);
                }
            };
            // 3-16: the tombstone and the associated data go together, or not at all
            await saveTogether(db.tables.map(t => t.name), async () => {
            if (table === 'students') {
                for (const [t, rows] of await deletionLog.rowsPointingAt('students', [id])) await del(t, rows);
                await deletionLog.dropStudentLog([id]);   // R5 fix 2a: the log's "Added student <name>" lines
                const current = await db.students.get(id);
                await db.students.put({
                    ...deletionLog.studentTombstone(current || { id }),
                    deletedAt: (current && current.deletedAt) || now, status: 'deleted', permanentlyDeleted: true, permanentlyDeletedAt: now, updatedAt: now
                });
            } else if (table === 'teams') {
                await db.teams.update(id, {
                    deletedAt: now, permanentlyDeleted: true, permanentlyDeletedAt: now, updatedAt: now
                });
                for (const [t, rows] of await deletionLog.rowsPointingAt('teams', [id])) await del(t, rows);
            } else if (table === 'activities') {
                const checkpoints = await db.checkpoints.where('activityId').equals(id).toArray();
                const checkpointIds = checkpoints.map(cp => cp.id);
                await db.activities.update(id, {
                    deletedAt: now, permanentlyDeleted: true, permanentlyDeletedAt: now, updatedAt: now
                });
                if (checkpointIds.length > 0) {
                    await del('checkpointCompletions', await db.checkpointCompletions.where('checkpointId').anyOf(checkpointIds).toArray());
                }
                await del('checkpoints', checkpoints);
                await del('activitySkills', await db.activitySkills.where('activityId').equals(id).toArray());
                await del('activityStandards', await db.activityStandards.where('activityId').equals(id).toArray());
            } else {
                await db[table].update(id, {
                    deletedAt: now, permanentlyDeleted: true, permanentlyDeletedAt: now, updatedAt: now
                });
            }
            // R5 fix 6: the list entries in the same transaction as the deletes
            await deletionLog.flush(removed, { perm: table === 'students' });
            });
            if (table === 'students') autoBackup.scrubSoon();

            ui.showToast('Permanently deleted', 'success');
            driveSync.markDirty();
            this.renderDeletedItems();
        } catch (err) {
            console.error('Error permanently deleting:', err);
            ui.showToast('Failed to permanently delete', 'error');
        }
    },
    
    renderClasses: async function() {
        const container = document.getElementById('classes-list');
        if (!container) return;
        try {
            const classes = await db.classes.toArray();
            if (classes.length === 0) {
                container.innerHTML = '<p class="settings-empty">No courses added yet.</p>';
                return;
            }

            const active = classes.filter(c => c.status !== 'archived');
            const archived = classes.filter(c => c.status === 'archived');
            const counts = await this.courseStudentCounts(classes);   // Beta B23: "P7 · 26 students"

            container.innerHTML = '';
            // 3-01: each active class shows its "Skills grading" switch
            const modes = {};
            for (const cls of active) modes[cls.id] = await getClassMasteryMode(cls.id);
            // B27 (i589): each class's two Form-question settings (spec §3: mcq.minQuestions, mcq.levelCap)
            const mcq = {};
            const course = {};   // B26 (Amendment 6): each class's course
            for (const cls of active) { const cfg = await masteryEngine.configFor(cls.id); mcq[cls.id] = cfg.mcq; course[cls.id] = masteryEngine.courseOf(cfg); }
            active.forEach(cls => this.renderClassCard(cls, container, false, modes[cls.id], mcq[cls.id], counts[cls.id], course[cls.id]));

            if (archived.length > 0) {
                const archivedHeader = document.createElement('h5');
                archivedHeader.className = 'settings-rows__group';
                archivedHeader.textContent = 'Archived';
                container.appendChild(archivedHeader);
                archived.forEach(cls => this.renderClassCard(cls, container, true, null, null, counts[cls.id]));
            }

        } catch (error) {
            console.error('Error rendering classes:', error);
        }
    },

    // Beta B23 (J1): one row per course: its shade, its name, "P7 · 26 students", Skills grading, Progressbook
    // export (while graded by skills, as today; B16 and B18 give it its homes) and Edit. Archive / Restore is in
    // the course's form. Wired by one delegated listener (settingsShell), so no inline handlers.
    renderClassCard: function(cls, container, isArchived, masteryMode, mcq, count, course) {
        const id = escapeHtml(String(cls.id));
        const shade = isArchived ? 'var(--ink-3)' : courseShade(cls);
        const n = Number(count) || 0;
        const graded = !isArchived && isSkillsGradedMode(masteryMode);
        const row = document.createElement('div');
        row.className = 'settings-row settings-course' + (isArchived ? ' is-archived' : '');
        row.dataset.classId = String(cls.id);
        row.innerHTML = `
            <span class="settings-course__shade" style="background-color: ${shade};" data-course-shade="${isArchived ? '' : shade}" aria-hidden="true"></span>
            <div class="settings-row__main">
                <span class="settings-row__name">${escapeHtml(cls.name)}${isArchived ? ' <span class="settings-chip">Archived</span>' : ''}</span>
                <span class="settings-row__meta">${escapeHtml(this.periodWords(cls.periods))} · ${n === 1 ? '1 student' : n + ' students'}</span>
            </div>
            ${!isArchived ? `<label class="settings-switch">
                <input type="checkbox" role="switch" class="class-skills-grading-toggle" data-class-id="${id}" ${graded ? 'checked' : ''}>
                <span>Skills grading</span>
            </label>` : ''}
            <span class="settings-row__actions">
                ${graded ? `<button type="button" class="btn btn--secondary" data-act="progressbook" data-class-id="${id}" aria-label="Progressbook export for ${escapeHtml(cls.name)}">Progressbook export</button>` : ''}
                <button type="button" class="btn btn--secondary" data-act="edit" data-class-id="${id}" aria-label="Edit ${escapeHtml(cls.name)}">Edit</button>
            </span>
            ${!isArchived ? this.courseSettingsHtml(cls, masteryMode, course) : ''}
            ${!isArchived ? this.mcqSettingsHtml(cls, masteryMode, mcq) : ''}
        `;
        container.appendChild(row);
        // B27: the Form-question settings are wired here (no inline handlers)
        const mcqBox = row.querySelector('.class-mcq-settings');
        if (mcqBox) mcqBox.addEventListener('change', e => {
            if (e.target.matches('input.class-mcq-min')) this.saveMcqSetting(cls.id, { minQuestions: e.target.value });
            else if (e.target.matches('select.class-mcq-cap')) this.saveMcqSetting(cls.id, { levelCap: e.target.value });
        });
        // B26: the Course picker is wired here too (no inline handlers)
        const courseBox = row.querySelector('.class-course-settings');
        if (courseBox) courseBox.addEventListener('change', e => {
            if (e.target.matches('select.class-course-picker')) this.saveCourse(cls.id, e.target.value);
        });
    },

    // B26 (i625, Amendment 6 step 3, row #241): a skills-graded class's Course (none, E1-E4), next to its Skills
    // grading switch. Teacher-only. Hidden while the class isn't graded by skills, like the Form-question settings.
    courseSettingsHtml: function(cls, masteryMode, course) {
        const id = escapeHtml(String(cls.id));
        const pickId = 'class-course-' + id;
        return `<div class="class-course-settings" data-class-id="${id}" ${isSkillsGradedMode(masteryMode) ? '' : 'hidden'}>
                    <div style="display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-xs) var(--space-sm); margin-top: var(--space-xs); font-size: var(--font-size-body-small);">
                        <label for="${pickId}">Course</label>
                        <select id="${pickId}" class="form-input class-course-picker" data-class-id="${id}" aria-describedby="${pickId}-help" style="width: auto; min-height: 44px;">
                            <option value="" ${course ? '' : 'selected'}>None</option>
                            ${masteryEngine.COURSES.map(c => `<option value="${c}" ${course === c ? 'selected' : ''}>${c}</option>`).join('')}
                        </select>
                        <span class="class-course-help" id="${pickId}-help" style="color: var(--color-text-tertiary);">Sets which skills this class grades all year (Amendment 6).</span>
                    </div>
                </div>`;
    },

    // B26 (Amendment 6 step 3): saves the class's course into its mastery-config row, keeping every other field
    // (alwaysOpenSkillIds, B27's mcq settings, anything else) and createdAt; stamps gradedListYear with the active
    // school year and updatedAt; marks Drive sync dirty (the beta never uploads) and logs it. None takes both
    // fields out. Then this year's holistic ratings are converted (step 10, D-049 A).
    saveCourse: async function(classId, course) {
        try {
            const chosen = masteryEngine.COURSES.includes(course) ? course : null;
            const key = 'mastery-config-' + classId;
            const now = new Date().toISOString();
            const existing = await db.settings.get(key);
            const value = (existing && existing.value && typeof existing.value === 'object') ? { ...existing.value } : {};
            if (chosen) { value.course = chosen; value.gradedListYear = await getActiveSchoolYear(); }
            else { delete value.course; delete value.gradedListYear; }
            await db.settings.put({ key, value, createdAt: (existing && existing.createdAt) || now, updatedAt: now });
            driveSync.markDirty();
            logAction('update', 'settings', classId, `Course ${chosen || 'none'} for class ${classId}` + (chosen ? ` (graded skills list for ${value.gradedListYear})` : ''));
            const cls = await db.classes.get(classId);
            ui.showToast(chosen ? `Course ${chosen} set for ${cls ? cls.name : 'this class'}` : `No course set for ${cls ? cls.name : 'this class'}`, 'success');
            if (chosen) await pages.activityDetail.convertHolisticRatings(classId);
        } catch (err) {
            console.error('Could not save the course:', err);
            ui.showToast('Could not save the course', 'error');
            this.renderClasses();
        }
    },

    // B27 (i589, spec §3 and §7): a skills-graded class's two Form-question settings, under its Skills grading switch.
    // Hidden while the class isn't graded by skills. The highest rating offers Beginning to Proficient only:
    // multiple choice never gives Advanced (§7, the level cap).
    MCQ_CAPS: ['proficient', 'developing', 'beginning'],
    mcqSettingsHtml: function(cls, masteryMode, mcq) {
        const m = mcq || masteryEngine.mergeConfig(null).mcq;
        const cap = String(m.levelCap || 'proficient').toLowerCase();
        const id = escapeHtml(String(cls.id));
        return `<div class="class-mcq-settings" data-class-id="${id}" ${isSkillsGradedMode(masteryMode) ? '' : 'hidden'}>
                    <div style="display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-xs) var(--space-sm); margin-top: var(--space-xs); font-size: var(--font-size-body-small);">
                        <label style="display: flex; align-items: center; gap: var(--space-xs);">Form questions: rate a skill from
                            <input type="number" class="form-input class-mcq-min" min="1" max="20" step="1" value="${escapeHtml(String(m.minQuestions))}" style="width: 5em; min-height: 44px;">
                            questions or more,</label>
                        <label style="display: flex; align-items: center; gap: var(--space-xs);">never above
                            <select class="form-input class-mcq-cap" style="width: auto; min-height: 44px;">
                                ${this.MCQ_CAPS.map(k => `<option value="${k}" ${cap === k ? 'selected' : ''}>${masteryEngine.LEVEL_NAMES[k]}</option>`).join('')}
                            </select></label>
                    </div>
                </div>`;
    },

    // B27: saves one Form-question setting into the class's mastery-config row, keeping everything else in it
    saveMcqSetting: async function(classId, patch) {
        try {
            const out = {};
            if ('minQuestions' in patch) {
                const n = Number(patch.minQuestions);
                if (!Number.isInteger(n) || n < 1 || n > 20) { ui.showToast('Enter a whole number of questions from 1 to 20. Nothing was saved.', 'error'); this.renderClasses(); return; }
                out.minQuestions = n;
            }
            if ('levelCap' in patch) {
                if (!this.MCQ_CAPS.includes(patch.levelCap)) return;
                out.levelCap = patch.levelCap;
            }
            const key = 'mastery-config-' + classId;
            const now = new Date().toISOString();
            const existing = await db.settings.get(key);
            const value = (existing && existing.value && typeof existing.value === 'object') ? { ...existing.value } : {};
            value.mcq = { ...((value.mcq && typeof value.mcq === 'object') ? value.mcq : {}), ...out };
            await db.settings.put({ key, value, createdAt: (existing && existing.createdAt) || now, updatedAt: now });
            driveSync.markDirty();
            logAction('update', 'settings', classId, `Form question settings for class ${classId}: ${JSON.stringify(out)}`);
            const cls = await db.classes.get(classId);
            ui.showToast(`Form question settings saved for ${cls ? cls.name : 'this class'}`, 'success');
        } catch (err) {
            console.error('Could not save the Form question settings:', err);
            ui.showToast('Could not save the Form question settings', 'error');
            this.renderClasses();
        }
    },

    // 3-01: the per-class "Skills grading" switch. On writes the spec's default scoring mode
    // (weighted-average, §3), unless the class already has a mode; off writes 'off'.
    toggleSkillsGrading: async function(classId, on) {
        try {
            const current = await getClassMasteryMode(classId);
            const mode = on ? (isSkillsGradedMode(current) ? current : 'weighted-average') : 'off';
            await setClassMasteryMode(classId, mode);
            // B27: the class's Form-question settings show only while it is graded by skills
            const mcqBox = [...document.querySelectorAll('.class-mcq-settings')].find(el => el.dataset.classId === String(classId));
            if (mcqBox) mcqBox.hidden = !isSkillsGradedMode(mode);
            // B26: so does its Course picker
            const courseBox = [...document.querySelectorAll('.class-course-settings')].find(el => el.dataset.classId === String(classId));
            if (courseBox) courseBox.hidden = !isSkillsGradedMode(mode);
            const cls = await db.classes.get(classId);
            logAction('update', 'settings', classId, `Skills grading ${on ? 'on' : 'off'} for class ${classId}`);
            ui.showToast(`Skills grading ${on ? 'on' : 'off'} for ${cls ? cls.name : 'this class'}`, 'success');
        } catch (err) {
            console.error('Could not change skills grading:', err);
            ui.showToast('Could not change skills grading', 'error');
            this.renderClasses();
        }
    },

    showAddClassModal: async function() {
        state.editingClassId = null;
        modals._openCreate('class');   // s360 (i115): Save decides by the form's own record, as Full Edit does
        document.getElementById('class-modal-title').textContent = 'Add course';
        document.getElementById('class-name').value = '';
        // Beta B05: a new class starts on the accent's value (read from the tokens; offered with the four course shades)
        courseShadeOptions.fill();
        document.getElementById('class-color').value = courseShadeOptions.value('--accent');
        document.getElementById('delete-class-btn').style.display = 'none';
        const archiveBtn = document.getElementById('archive-class-btn');
        if (archiveBtn) archiveBtn.hidden = true;   // Beta B23: a new course has nothing to archive
        await this.renderClassPeriodCheckboxes([]);
        ui.showModal('modal-class');
    },

    showEditClassModal: async function(id) {
        state.editingClassId = id;
        const openToken = modals._beginEdit('class');   // s360
        document.getElementById('class-modal-title').textContent = 'Edit course';
        document.getElementById('delete-class-btn').style.display = 'inline-flex';
        const cls = await db.classes.get(id);
        document.getElementById('class-name').value = cls.name;
        courseShadeOptions.fill();
        document.getElementById('class-color').value = cls.color;
        // Beta B23 (row #245): Archive / Restore sit in the course's form, behind today's confirm
        const archiveBtn = document.getElementById('archive-class-btn');
        if (archiveBtn) { archiveBtn.hidden = false; archiveBtn.textContent = cls.status === 'archived' ? 'Restore' : 'Archive'; }
        await this.renderClassPeriodCheckboxes(cls.periods || []);
        modals._finishEdit('class', openToken, cls.id);   // s360: Save writes to this class only
        ui.showModal('modal-class');
    },

    renderClassPeriodCheckboxes: async function(selectedPeriods) {
        selectedPeriods = (selectedPeriods || []).map(String);   // Beta B24 (i637): [1] ticks Period 1, as ['1'] does
        const container = document.getElementById('class-period-checkboxes');
        const numPeriodsData = await db.settings.get('num-periods');
        const numPeriods = numPeriodsData?.value || 8;

        container.innerHTML = '';

        for (let i = 1; i <= numPeriods; i++) {
            const checked = selectedPeriods.includes(String(i)) ? 'checked' : '';
            const label = document.createElement('label');
            label.style.cssText = 'display: flex; align-items: center; gap: var(--space-xs); cursor: pointer; padding: var(--space-xs) var(--space-sm); border: 1px solid var(--color-border); border-radius: var(--radius-sm);';
            label.innerHTML = `<input type="checkbox" value="${escapeHtml(i)}" ${checked}> Period ${escapeHtml(i)}`;
            container.appendChild(label);
        }

        const wildcatChecked = selectedPeriods.includes('wildcat') ? 'checked' : '';
        const wildcatLabel = document.createElement('label');
        wildcatLabel.style.cssText = 'display: flex; align-items: center; gap: var(--space-xs); cursor: pointer; padding: var(--space-xs) var(--space-sm); border: 1px solid var(--color-border); border-radius: var(--radius-sm);';
        wildcatLabel.innerHTML = `<input type="checkbox" value="wildcat" ${wildcatChecked}> <span data-flex-label>${escapeHtml(state.flexPeriodName || 'Wildcat')}</span>`;
        container.appendChild(wildcatLabel);
    },

    hideClassModal: function() {
        ui.hideModal('modal-class');
        state.editingClassId = null;
        modals._closeForm('class');
    },

    saveClass: async function() {
        const name = document.getElementById('class-name').value.trim();
        const color = document.getElementById('class-color').value;

        if (!name) {
            ui.showToast('Course name is required', 'error');
            return;
        }

        const checkboxes = document.querySelectorAll('#class-period-checkboxes input[type="checkbox"]');
        const periods = Array.from(checkboxes)
            .filter(cb => cb.checked)
            .map(cb => cb.value);

        // s360: the class this form was opened for (or a new one), never a shared value read now
        const formFor = await modals._formTarget('class', 'classes', 'class');
        if (!formFor) return;

        const data = { name, color, periods, createdAt: new Date().toISOString() };
            if (formFor.mode !== 'edit') {
                data.status = 'active';
            }

        try {
            if (formFor.mode === 'edit') {
                await db.classes.update(formFor.id, data);
                ui.showToast('Class updated', 'success');
            } else {
                await db.classes.add(data);
                ui.showToast('Class added', 'success');
            }
            this.hideClassModal();
            this.renderClasses();
        } catch (error) {
            console.error('Error saving class:', error);
            ui.showToast('Failed to save class', 'error');
        }
    },

    deleteClass: async function() {
        if (!state.editingClassId) return;

        // Check for linked records before allowing delete
        const linkedStudents = await db.students.where('classId').equals(state.editingClassId).count();
        const linkedTeams = await db.teams.where('classId').equals(state.editingClassId).count();
        const linkedActivities = await db.activities.where('classId').equals(state.editingClassId).count();

        if (linkedStudents > 0 || linkedTeams > 0 || linkedActivities > 0) {
            const parts = [];
            if (linkedStudents > 0) parts.push(`${linkedStudents} student${linkedStudents > 1 ? 's' : ''}`);
            if (linkedTeams > 0) parts.push(`${linkedTeams} team${linkedTeams > 1 ? 's' : ''}`);
            if (linkedActivities > 0) parts.push(`${linkedActivities} assignment${linkedActivities > 1 ? 's' : ''}`);
            ui.showToast(`Cannot delete — this class has ${parts.join(', ')} linked to it. Reassign or delete them first.`, 'error', 6000);
            return;
        }

        if (!confirm('Delete this class? This cannot be undone.')) return;

        try {
            await db.classes.delete(state.editingClassId);
            ui.showToast('Class deleted', 'success');
            this.hideClassModal();
            this.renderClasses();
        } catch (error) {
            console.error('Error deleting class:', error);
            ui.showToast('Failed to delete class', 'error');
        }
    },

    archiveClass: async function(id) {
        if (!confirm('Archive this class? It will be hidden from active dropdowns but all data will be preserved.')) return;
        try {
            await db.classes.update(id, { status: 'archived' });
            ui.showToast('Class archived', 'success');
            this.renderClasses();
        } catch (error) {
            console.error('Error archiving class:', error);
            ui.showToast('Failed to archive class', 'error');
        }
    },

    restoreClass: async function(id) {
        try {
            await db.classes.update(id, { status: 'active' });
            ui.showToast('Class restored', 'success');
            this.renderClasses();
        } catch (error) {
            console.error('Error restoring class:', error);
            ui.showToast('Failed to restore class', 'error');
        }
    },
    

    // Load all webhook URLs into their input fields and set toggle state
    loadWebhooks: function() {
        // Set toggle state from localStorage
        const enabled = appStorage.local.getItem('automations-enabled') === 'true';
        this.setAutomationsUI(enabled);

        // Load saved URLs
        const webhookTypes = ['wildcat', 'absent', 'token', 'widget-base'];
        webhookTypes.forEach(type => {
            const savedUrl = appStorage.local.getItem(`webhook_${type}`) || '';
            const urlInput = document.getElementById(`webhook-${type}`);
            if (urlInput) urlInput.value = savedUrl;
        });
        // Load auto-check times
        const time1 = appStorage.local.getItem('auto-check-time-1') || '';
        const time2 = appStorage.local.getItem('auto-check-time-2') || '';
        const input1 = document.getElementById('auto-check-time-1');
        const input2 = document.getElementById('auto-check-time-2');
        if (input1) input1.value = time1;
        if (input2) input2.value = time2;
    },

    // Called when the toggle is clicked
    handleAutomationsToggle: function(isChecked) {
        if (isChecked) {
            // Show FERPA agreement modal — don't enable yet
            ui.showModal('modal-ferpa-agreement');
            // Revert toggle visually until they agree
            this.setAutomationsUI(false);
        } else {
            // Turning off — no confirmation needed
            appStorage.local.setItem('automations-enabled', 'false');
            appStorage.local.removeItem('ferpa-webhook-acknowledged');
            this.setAutomationsUI(false);
            // 1-16 (s390): automatic Drive sync stops too (driveSync.autoSyncAllowed); Sync Now still works
            if (typeof driveSync !== 'undefined') driveSync.updateSyncStatusUI();
            // Beta B12 (i438 App item 5): the day's timed absence emails are cancelled (only with ATTENDANCE_TIMED_EMAILS on)
            if (typeof attendanceEmails !== 'undefined') attendanceEmails.automationsOff();
            ui.showToast('Email automations disabled, and automatic Drive sync with them. No student data will be transmitted unless you press a button such as Sync Now.', 'info');
        }
    },

    // User clicked "I Agree & Enable" in the FERPA modal
    acceptFerpa: function() {
        appStorage.local.setItem('automations-enabled', 'true');
        appStorage.local.setItem('ferpa-webhook-acknowledged', 'true');
        ui.hideModal('modal-ferpa-agreement');
        this.setAutomationsUI(true);
        if (typeof driveSync !== 'undefined') driveSync.updateSyncStatusUI();   // 1-16: automatic sync resumes
        ui.showToast('Email automations enabled.', 'success');
    },

    // User clicked "Cancel" in the FERPA modal
    declineFerpa: function() {
        ui.hideModal('modal-ferpa-agreement');
        this.setAutomationsUI(false);
        ui.showToast('Email automations remain disabled.', 'info');
    },

    // Update all UI elements to reflect enabled/disabled state
    setAutomationsUI: function(enabled) {
        const toggle = document.getElementById('automations-enabled-toggle');
        const track = document.getElementById('automations-toggle-track');
        const thumb = document.getElementById('automations-toggle-thumb');
        const label = document.getElementById('automations-toggle-label');
        const section = document.getElementById('webhook-config-section');

        if (toggle) toggle.checked = enabled;
        if (track) track.style.background = enabled ? 'var(--color-success)' : 'var(--color-border)';
        if (thumb) thumb.style.transform = enabled ? 'translateX(22px)' : 'translateX(0)';
        if (label) label.textContent = enabled ? 'On' : 'Off';
        if (section) section.style.display = enabled ? 'block' : 'none';
        // Beta B23: the pieces now in Emails, Automatic tasks and Student Hub follow the same switch
        const notice = document.getElementById('automations-ferpa-notice');
        if (notice) notice.style.display = enabled ? 'block' : 'none';
        const times = document.getElementById('auto-check-times-block');
        if (times) times.style.display = enabled ? 'block' : 'none';
        ['auto-check-times-off', 'webhook-config-off'].forEach(id => { const el = document.getElementById(id); if (el) el.hidden = enabled; });
    },

    // Save a specific webhook URL
    saveWebhook: function(type) {
        const urlInput = document.getElementById(`webhook-${type}`);
        if (!urlInput) return;
        
        const url = urlInput.value.trim();
        
        if (url !== '') {
            appStorage.local.setItem(`webhook_${type}`, url);
            ui.showToast(`${type.charAt(0).toUpperCase() + type.slice(1)} webhook saved!`, 'success');
        } else {
            appStorage.local.removeItem(`webhook_${type}`);
            ui.showToast(`${type.charAt(0).toUpperCase() + type.slice(1)} webhook cleared.`, 'info');
        }
    },

    saveAutoCheckTimes: function() {
        const time1 = document.getElementById('auto-check-time-1').value || '';
        const time2 = document.getElementById('auto-check-time-2').value || '';
        appStorage.local.setItem('auto-check-time-1', time1);
        appStorage.local.setItem('auto-check-time-2', time2);
        ui.showToast(`Auto-check times saved${time1 ? ': ' + time1 : ''}${time2 ? ', ' + time2 : ''}`, 'success');
    },    

    // Shortest password accepted for an encrypted backup (plan row 1-02)
    EXPORT_PASSWORD_MIN: 8,

    // The Export JSON file's content (before encryption). P20: in uid mode, any row still without a
    // uid gets one first, and the file carries the epoch marker (§10.2), so an old tab can't Merge
    // or Sync Setup Only it. Before the cutover it's exactly what Export JSON always wrote.
    buildExportData: async function() {
        const uidMode = await identity.uidMode();
        if (uidMode) await identity.fillMissingUids();
        const data = {};
        for (const table of db.tables) {
            data[table.name] = await table.toArray();
        }
        data.schemaVersion = db.verno;
        data.appVersion = '1.0';
        data.exportDate = new Date().toISOString();
        data.exportDevice = navigator.userAgent;
        data.webhooks = {};
        ['wildcat', 'absent'].forEach(type => {
            const url = appStorage.local.getItem(`webhook_${type}`);
            if (url) data.webhooks[type] = url;
        });
        if (uidMode) identity.markExport(data, await identity.spaceToken());
        return data;
    },

    exportData: async function() {
        try {
            // Typed twice (plan row 1-02): one typo would make the backup file unreadable
            const password = prompt(`Enter a password to encrypt this backup (at least ${this.EXPORT_PASSWORD_MIN} characters):`);
            if (!password) {
                ui.showToast('Export cancelled. Password required for security.', 'error');
                return;
            }
            if (password.length < this.EXPORT_PASSWORD_MIN) {
                ui.showToast(`That password is too short. Use at least ${this.EXPORT_PASSWORD_MIN} characters. Nothing was exported.`, 'error');
                return;
            }
            const confirmPassword = prompt('Type the same password again to confirm:');
            if (confirmPassword === null) {
                ui.showToast('Export cancelled.', 'error');
                return;
            }
            if (confirmPassword !== password) {
                ui.showToast("The two passwords didn't match. Nothing was exported. Please try again.", 'error');
                return;
            }

            const data = await this.buildExportData();
            
            const rawJson = JSON.stringify(data);
            const encryptedJson = await secureStorage.encrypt(rawJson, password);
            
            const filename = `engineering-second-brain-SECURE-${getTodayString()}.json`;
            const blob = new Blob([encryptedJson], { type: 'application/json' });

            // Detect iPad/iOS
            const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

            if (isIOS) {
                // iPad: show overlay with a button that triggers navigator.share on tap (fresh user gesture)
                // B06: a sheet (css/blocks.css .share-sheet): the action primary, Cancel the safe choice
                const overlay = document.createElement('div');
                overlay.id = 'backup-share-sheet';
                overlay.className = 'share-sheet';
                overlay.setAttribute('role', 'dialog');
                overlay.setAttribute('aria-modal', 'true');
                overlay.setAttribute('aria-label', 'Save the backup file');
                const panel = document.createElement('div');
                panel.className = 'share-sheet__panel';

                const shareBtn = document.createElement('button');
                shareBtn.type = 'button';
                shareBtn.className = 'btn btn--primary';
                shareBtn.textContent = 'Tap to Save Backup File';
                shareBtn.onclick = async () => {
                    try {
                        const file = new File([blob], filename, { type: 'application/json' });
                        await navigator.share({ files: [file], title: 'Classroom Backup' });
                        overlay.remove();
                        await exportReminder.recordExport();
                        await logAction('export', 'settings', null, 'Exported JSON backup');
                        ui.showToast('Data safely encrypted and exported!', 'success');
                    } catch (err) {
                        if (err.name !== 'AbortError') {
                            console.error('Share failed:', err);
                            ui.showToast('Share failed. Try again.', 'error');
                        }
                    }
                };

                const closeBtn = document.createElement('button');
                closeBtn.type = 'button';
                closeBtn.className = 'btn btn--secondary share-sheet__cancel';
                closeBtn.textContent = 'Cancel';
                closeBtn.onclick = () => overlay.remove();

                panel.appendChild(shareBtn);
                panel.appendChild(closeBtn);
                overlay.appendChild(panel);
                document.body.appendChild(overlay);
                shareBtn.focus();
            } else {
                // PC: programmatic download link
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
                
                await exportReminder.recordExport();
                await logAction('export', 'settings', null, 'Exported JSON backup');
                ui.showToast('Data safely encrypted and exported!', 'success');
            }
        } catch (error) {
            console.error('Export error:', error);
            ui.showToast('Failed to export data safely.', 'error');
        }
    },

    exportStudentAnalytics: async function() {
        try {
            ui.showToast('Building analytics export...', 'info');

            // ========== GATHER ALL DATA ==========
            const activeYear = await getActiveSchoolYear();
            const [
                allStudents, allEnrollments, allClasses,
                allActivities, allCheckpoints, allCompletions,
                allSubmissions, allSkills, allSkillLevels,
                allCertifications, allInventory, allAttendance,
                allNotes, allTeams, allTeamMembers,
                allActivitySkills, niData
            ] = await Promise.all([
                db.students.toArray(),
                db.enrollments.toArray(),
                db.classes.toArray(),
                db.activities.toArray(),
                db.checkpoints.toArray(),
                db.checkpointCompletions.toArray(),
                db.submissions.toArray(),
                db.skills.toArray(),
                db.skillLevels.toArray(),
                db.certifications.toArray(),
                db.inventory.toArray(),
                db.attendance.toArray(),
                db.notes.toArray(),
                db.teams.toArray(),
                db.teamMembers.toArray(),
                db.activitySkills.toArray(),
                getActiveNonInstructionalDays()
            ]);

            // ========== SETUP LOOKUPS ==========
            const classMap = new Map(allClasses.map(c => [c.id, c]));
            const niDays = niData || [];
            // i429 (H3): no-school days are stored as a start-end range; this read ni.date, so the
            // export never left a no-school day out. isNoSchoolDate (js/core/utils.js) checks the range.
            const isNonInstructionalDay = (dateStr) => isNoSchoolDate(dateStr, niDays);

            const students = allStudents.filter(s => !s.deletedAt && s.status !== 'archived');
            if (students.length === 0) {
                ui.showToast('No active students to export.', 'error');
                return;
            }

            const activities = excludeDeleted(allActivities).sort((a, b) =>
                (a.startDate || '').localeCompare(b.startDate || '')
            );

            // One column per visible skill; retired and merged-away skills are left out (P16 C3)
            const skills = allSkills.filter(s => !isSkillHidden(s)).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
            const hiddenSkillIdSet = new Set(allSkills.filter(isSkillHidden).map(s => s.id));
            const inventoryMap = new Map(allInventory.map(i => [i.id, i]));
            const feedbackLogs = allNotes.filter(n => n.entityType === 'feedback-log');

            // ========== BUILD COLUMN HEADERS ==========
            const headers = [
                'Student ID',
                'Class',
                'Period',
                'Team',
                'Attend: Days Tracked',
                'Attend: Present',
                'Attend: Absent',
                'Attend: Late',
                'Attend: % Present',
            ];

            activities.forEach(a => {
                const safeName = (a.name || 'Activity').replace(/,/g, ' ');
                headers.push(`${safeName}: Status`);
                headers.push(`${safeName}: PP Rating`);
                headers.push(`${safeName}: PP %`);
                headers.push(`${safeName}: Skills Assessed`);
                headers.push(`${safeName}: Mastery %`);
                headers.push(`${safeName}: CP Done`);
                headers.push(`${safeName}: CP Total`);
                headers.push(`${safeName}: CP %`);
                headers.push(`${safeName}: Feedback Sent`);
            });

            skills.forEach(s => {
                headers.push(`Skill: ${s.name || ''}`);   // i111: csvEscape quotes a name with a comma
            });

            headers.push('Certifications: Count');
            headers.push('Certifications: Tools');

            // ========== BUILD ONE ROW PER STUDENT ==========
            const rows = [];

            for (const student of students) {
                const row = {};

                // --- Identity ---
                row['Student ID'] = student.anonId || '';

                // --- Class, Period, Team ---
                const enrollment = allEnrollments.find(e =>
                    e.studentId === student.id &&
                    (e.schoolYear === activeYear || !e.schoolYear)
                );
                const cls = student.classId ? classMap.get(student.classId) : null;
                row['Class'] = cls ? cls.name : '';
                row['Period'] = enrollment ? enrollment.period : '';

                const teamMembership = allTeamMembers.find(tm => tm.studentId === student.id);
                const team = teamMembership ? allTeams.find(t => t.id === teamMembership.teamId) : null;
                row['Team'] = team ? team.name : '';

                // --- Attendance ---
                const studentAttendance = allAttendance.filter(r =>
                    String(r.studentId) === String(student.id) &&
                    !isNonInstructionalDay(r.date)
                );
                const attendTotal = studentAttendance.length;
                const attendAbsent = studentAttendance.filter(r => (r.status || '').toLowerCase() === 'absent').length;
                const attendLate = studentAttendance.filter(r => (r.status || '').toLowerCase() === 'late').length;
                const attendPresent = attendTotal - attendAbsent - attendLate;
                const attendPct = attendTotal > 0 ? Math.round((attendPresent / attendTotal) * 1000) / 10 : '';

                row['Attend: Days Tracked'] = attendTotal;
                row['Attend: Present'] = attendPresent;
                row['Attend: Absent'] = attendAbsent;
                row['Attend: Late'] = attendLate;
                row['Attend: % Present'] = attendPct !== '' ? attendPct + '%' : '';

                // --- Per-Activity Data ---
                const studentSubmissions = allSubmissions.filter(s => s.studentId === student.id);
                const studentSubMap = new Map(studentSubmissions.map(s => [s.activityId, s]));
                const studentClassId = student.classId;

                const ratingToScore = { 'Beginning': 25, 'Developing': 50, 'Proficient': 75, 'Advanced': 100 };

                for (const activity of activities) {
                    const safeName = (activity.name || 'Activity').replace(/,/g, ' ');
                    const sub = studentSubMap.get(activity.id);
                    const actCheckpoints = allCheckpoints.filter(cp => cp.activityId === activity.id);
                    const isMyClass = activity.classId === studentClassId;

                    if (!isMyClass) {
                        row[`${safeName}: Status`] = '';
                        row[`${safeName}: PP Rating`] = '';
                        row[`${safeName}: PP %`] = '';
                        row[`${safeName}: Skills Assessed`] = '';
                        row[`${safeName}: Mastery %`] = '';
                        row[`${safeName}: CP Done`] = '';
                        row[`${safeName}: CP Total`] = '';
                        row[`${safeName}: CP %`] = '';
                        row[`${safeName}: Feedback Sent`] = '';
                        continue;
                    }

                    row[`${safeName}: Status`] = sub ? sub.status : 'not-started';

                    // PP Rating
                    const ppRating = sub?.professionalPractice || '';
                    row[`${safeName}: PP Rating`] = ppRating;
                    row[`${safeName}: PP %`] = ratingToScore[ppRating] != null ? ratingToScore[ppRating] + '%' : '';

                    // Skills mastery
                    const actSkills = allActivitySkills.filter(as => as.activityId === activity.id && !as.deletedAt && !hiddenSkillIdSet.has(as.skillId));
                    let skillTotal = 0, skillCount = 0;
                    for (const as of actSkills) {
                        const level = await db.skillLevels
                            .where('studentId').equals(student.id)
                            .filter(sl => sl.skillId === as.skillId && isLevelLive(sl))
                            .first();
                        if (level && ratingToScore[level.level] != null) {
                            skillTotal += ratingToScore[level.level];
                            skillCount++;
                        }
                    }
                    row[`${safeName}: Skills Assessed`] = skillCount > 0 ? skillCount : '';
                    row[`${safeName}: Mastery %`] = skillCount > 0 ? Math.round(skillTotal / skillCount) + '%' : '';

                    if (actCheckpoints.length > 0) {
                        const studentCpDone = allCompletions.filter(c =>
                            String(c.studentId) === String(student.id) &&
                            c.completed &&
                            actCheckpoints.some(cp => cp.id === c.checkpointId)
                        ).length;
                        row[`${safeName}: CP Done`] = studentCpDone;
                        row[`${safeName}: CP Total`] = actCheckpoints.length;
                        row[`${safeName}: CP %`] = Math.round((studentCpDone / actCheckpoints.length) * 100) + '%';
                    } else {
                        row[`${safeName}: CP Done`] = '';
                        row[`${safeName}: CP Total`] = 0;
                        row[`${safeName}: CP %`] = '';
                    }

                    const fbSent = feedbackLogs.some(log =>
                        log.entityId === student.id &&
                        formImport.feedbackLogIsFor(log, activity)
                    );
                    row[`${safeName}: Feedback Sent`] = fbSent ? 'Yes' : 'No';
                }

                // --- Skills ---
                const calcSkillMap = await getCalculatedSkillLevels(student.id);
                const manualSkillMap = new Map(
                    allSkillLevels.filter(sl => sl.studentId === student.id && isLevelLive(sl)).map(sl => [sl.skillId, sl.level])
                );

                skills.forEach(skill => {
                    const colName = `Skill: ${skill.name || ''}`;
                    const calc = calcSkillMap.get(String(skill.id));
                    const manual = manualSkillMap.get(skill.id);
                    if (calc) {
                        row[colName] = calc.level;
                    } else if (manual) {
                        row[colName] = manual;
                    } else {
                        row[colName] = '';
                    }
                });

                // --- Certifications ---
                const studentCerts = allCertifications.filter(c => c.studentId === student.id);
                row['Certifications: Count'] = studentCerts.length;
                row['Certifications: Tools'] = studentCerts.map(c => {
                    const item = inventoryMap.get(c.toolId);
                    return item ? item.name : 'Unknown';
                }).join('; ');

                rows.push(row);
            }

            // ========== BUILD CSV STRING ==========
            rows.sort((a, b) => (a['Student ID'] || '').localeCompare(b['Student ID'] || ''));

            let csv = headers.map(h => csvEscape(h)).join(',') + '\n';

            rows.forEach(row => {
                csv += headers.map(h => csvEscape(row[h] != null ? row[h] : '')).join(',') + '\n';
            });

            downloadCSV(csv, `Student_Analytics_FERPA_${activeYear}`);
            ui.showToast(`Analytics exported: ${rows.length} students, ${headers.length} columns.`, 'success');

        } catch (error) {
            console.error('Analytics export error:', error);
            ui.showToast('Failed to export analytics data.', 'error');
        }
    },

    // Staging area for import data — set by importData, read by executeImport
    _importStaged: null,

    // i298 (lesson 50): Merge matches most tables by id, so between devices that each added records
    // since they last synced, one device's records overwrite the other's. A backup file doesn't say
    // whether the devices were in sync, so the warning shows for every Merge.
    MERGE_WARNING: "Use Merge only if this device and the device that made this file were in sync before either added anything new. " +
        "If both have added records since they last synced, Merge can overwrite some of one device's records with the other's; Replace All is the safe choice.",

    // ── Import safety (plan row 1-01, DL3) ──
    // Tables a Replace All file must contain (every export has them, even when empty)
    _IMPORT_CORE_TABLES: ['students', 'classes', 'activities', 'enrollments', 'settings'],

    // Returns a plain-English reason the file can't be used in this mode, or null if it's fine.
    _validateImport: async function(data, mode) {
        for (const table of db.tables) {
            const v = data[table.name];
            if (v === undefined) continue;
            if (!Array.isArray(v)) return `"${table.name}" in this file is not a list of records.`;
            if (v.some(r => typeof r !== 'object' || r === null || Array.isArray(r))) return `"${table.name}" in this file contains something that isn't a record.`;
        }
        if (mode === 'replace' || mode === 'setup') {
            const need = mode === 'replace' ? this._IMPORT_CORE_TABLES : ['students', 'classes', 'activities'];
            const missing = need.filter(t => !Array.isArray(data[t]));
            if (missing.length) return `This file has no ${missing.join(', ')} table${missing.length > 1 ? 's' : ''}, so it isn't a full backup.`;
            const emptied = mode === 'replace' ? ['students', 'classes', 'activities'] : ['classes'];
            for (const t of emptied) {
                if (data[t].length === 0 && (await db.table(t).count()) > 0) {
                    return `This file has no ${t}, but this device has some. ${mode === 'replace' ? 'Replace All' : 'Sync Setup Only'} would remove them.`;
                }
            }
        }
        // P20 (§9 finding 1): Sync Setup Only puts students, assignments and checkpoints by id, so
        // it's switched off after the identity cutover. Replace All sets up a device; Merge merges.
        if (mode === 'setup' && await identity.uidMode()) {
            return 'Sync Setup Only is switched off after the identity cutover. Use Replace All to set up a device, or Merge.';
        }
        // P16 N6: a file from the other side of the skills migration can only come in by Replace All
        // (the re-seed and the undo); merging it would bring old skills back.
        if (mode === 'merge' || mode === 'setup') {
            const fileEpoch = syncEpochOf(data);
            const deviceEpoch = await localSyncEpoch();
            if (fileEpoch !== deviceEpoch) {
                return `This file is from ${epochSide(fileEpoch)} and this device is from ${epochSide(deviceEpoch)}. Only Replace All can bring it in.`;
            }
        }
        return null;
    },

    // s1070 (i473): the webhook address types a backup can bring (Export JSON writes wildcat and absent)
    WEBHOOK_LABELS: { wildcat: 'Wildcat', absent: 'Absence' },

    // A file's https:// address of one type, or null (an old file's webhookUrl is the Wildcat one)
    _webhookFromFile: function(data, type) {
        const ok = v => (typeof v === 'string' && v.trim().startsWith('https://')) ? v : null;
        const fromList = data && data.webhooks && typeof data.webhooks === 'object' ? ok(data.webhooks[type]) : null;
        if (fromList) return fromList;
        return type === 'wildcat' && data ? ok(data.webhookUrl) : null;
    },

    // The types the file has an address for and this device has none
    _webhookOffers: function(data) {
        return Object.keys(this.WEBHOOK_LABELS).filter(type => this._webhookFromFile(data, type) && !appStorage.local.getItem(`webhook_${type}`));
    },

    importData: async function(event) {
        const file = event.target.files[0];
        if (!file) return;

        try {
            const fileText = await file.text();

            const isEncryptedFile = fileText.includes('"isEncrypted":true');
            let decryptedText = fileText;

            if (isEncryptedFile) {
                const password = prompt("Enter the password to unlock this backup:");
                if (!password) {
                    ui.showToast('Import cancelled.', 'error');
                    event.target.value = '';
                    return;
                }
                decryptedText = await secureStorage.decrypt(fileText, password);
            }

            let data;
            try {
                data = JSON.parse(decryptedText);
            } catch (e) {
                ui.showToast('Invalid file — could not parse JSON.', 'error');
                event.target.value = '';
                return;
            }

            if (typeof data !== 'object' || Array.isArray(data) || data === null) {
                ui.showToast('Invalid backup file — unexpected format.', 'error');
                event.target.value = '';
                return;
            }

            const knownTables = db.tables.map(t => t.name);
            const hasKnownTable = knownTables.some(name => Array.isArray(data[name]));
            if (!hasKnownTable) {
                ui.showToast('Invalid backup file — no recognised data tables found.', 'error');
                event.target.value = '';
                return;
            }

            // Warn if from a newer schema
            if (data.schemaVersion && data.schemaVersion > db.verno) {
                if (!confirm('This backup was made with a newer version of the app (schema v' + data.schemaVersion + ', yours is v' + db.verno + '). Some data may not import correctly. Continue anyway?')) {
                    event.target.value = '';
                    return;
                }
            }

            // Sanitize all string values
            const sanitizeRecord = (record) => {
                if (typeof record !== 'object' || record === null) return record;
                const clean = {};
                for (const [key, value] of Object.entries(record)) {
                    if (typeof value === 'string') {
                        clean[key] = value.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '').replace(/\0/g, '');
                    } else {
                        clean[key] = value;
                    }
                }
                return clean;
            };

            // Sanitize webhook URLs
            if (data.webhooks && typeof data.webhooks === 'object') {
                const cleanedWebhooks = {};
                Object.entries(data.webhooks).forEach(([type, url]) => {
                    if (typeof url === 'string' && url.startsWith('https://')) {
                        cleanedWebhooks[type] = url;
                    }
                });
                data.webhooks = cleanedWebhooks;
            }
            // s1070 (i473): addresses this device lacks, offered by type only (never shown), unticked
            this._importWebhookOffers = this._webhookOffers(data);

            // Sanitize all table data
            for (const table of db.tables) {
                if (data[table.name] && Array.isArray(data[table.name])) {
                    data[table.name] = data[table.name].map(sanitizeRecord);
                }
            }

            // --- ANALYZE DIFFERENCES ---
            // Uses the same natural key logic as executeImport so the preview is accurate
            const analysisNaturalKeys = {
                attendance: ['studentId', 'date', 'period'],
                checkpointCompletions: ['checkpointId', 'studentId'],
                submissions: ['activityId', 'studentId'],
                skillLevels: ['studentId', 'skillId'],
                skillObservations: ['studentId', 'skillId', 'activityId', 'createdAt'],
                certifications: ['studentId', 'toolId'],
                wildcatSchedule: ['studentId', 'targetDate'],
                teamMembers: ['teamId', 'studentId'],
                enrollments: ['studentId', 'period', 'schoolYear'],
                settings: ['key'],
                activityStandards: ['activityId', 'standardId'],
                activitySkills: ['activityId', 'skillId']
            };

            const analysis = { tables: [] };
            let totalImportOnly = 0, totalLocalOnly = 0, totalConflicts = 0, totalIdentical = 0;
            const previewByUid = await identity.uidMode();   // P20: after the cutover, rows match by uid

            for (const table of db.tables) {
                const tableName = table.name;
                if (tableName === 'activityLog') continue;
                if (previewByUid && identity.LOCAL_IN_UID_MODE.includes(tableName)) continue;
                const importRecords = data[tableName] || [];
                const localRecords = await table.toArray();

                if (importRecords.length === 0 && localRecords.length === 0) continue;

                const natKey = analysisNaturalKeys[tableName];
                const makeKey = previewByUid
                    ? (identity.carriesUid(tableName) ? (rec) => rec.uid || null : (rec) => (rec.key !== undefined ? String(rec.key) : null))
                    : natKey
                    ? (rec) => natKey.map(f => String(rec[f] ?? '')).join('|')
                    : (rec) => rec.id !== undefined ? String(rec.id) : null;

                const importMap = new Map();
                importRecords.forEach(r => {
                    const k = makeKey(r);
                    if (k !== null) importMap.set(k, r);
                });
                const localMap = new Map();
                localRecords.forEach(r => {
                    const k = makeKey(r);
                    if (k !== null) localMap.set(k, r);
                });

                let importOnly = 0, localOnly = 0, conflicts = 0, identical = 0;

                // Records only in import
                for (const [k] of importMap) {
                    if (!localMap.has(k)) importOnly++;
                }
                // Records only in local
                for (const [k] of localMap) {
                    if (!importMap.has(k)) localOnly++;
                }
                // Records in both — compare timestamps
                for (const [k, importRec] of importMap) {
                    if (localMap.has(k)) {
                        const localRec = localMap.get(k);
                        const importTime = importRec.updatedAt || importRec.createdAt || '';
                        const localTime = localRec.updatedAt || localRec.createdAt || '';
                        if (importTime === localTime) {
                            identical++;
                        } else {
                            conflicts++;
                        }
                    }
                }

                if (importOnly > 0 || localOnly > 0 || conflicts > 0) {
                    analysis.tables.push({ name: tableName, importOnly, localOnly, conflicts, identical, importCount: importRecords.length, localCount: localRecords.length });
                }
                totalImportOnly += importOnly;
                totalLocalOnly += localOnly;
                totalConflicts += conflicts;
                totalIdentical += identical;
            }

            // Stage the data for executeImport
            this._importStaged = data;

            // Build preview HTML
            const previewBody = document.getElementById('import-preview-body');
            let html = '';

            if (data.exportDate) {
                html += `<p style="margin-bottom: var(--space-base); color: var(--color-text-secondary);">Backup from: <strong>${new Date(data.exportDate).toLocaleString()}</strong>`;
                if (data.exportDevice) {
                    const device = data.exportDevice.includes('iPad') || data.exportDevice.includes('iPhone') ? 'iPad' : 'PC';
                    html += ` (${device})`;
                }
                html += `</p>`;
            }

            html += `<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--space-sm); margin-bottom: var(--space-lg);">
                <div class="card" style="padding: var(--space-base); text-align: center;">
                    <div style="font-size: var(--font-size-h2); font-weight: bold; color: var(--color-info);">${totalImportOnly}</div>
                    <div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">New from backup</div>
                </div>
                <div class="card" style="padding: var(--space-base); text-align: center;">
                    <div style="font-size: var(--font-size-h2); font-weight: bold; color: var(--color-warning);">${totalConflicts}</div>
                    <div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Conflicts</div>
                </div>
                <div class="card" style="padding: var(--space-base); text-align: center;">
                    <div style="font-size: var(--font-size-h2); font-weight: bold; color: var(--color-error);">${totalLocalOnly}</div>
                    <div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Only in local</div>
                </div>
            </div>`;

            if (analysis.tables.length > 0) {
                html += `<div style="font-size: var(--font-size-body-small); border: 1px solid var(--color-border); border-radius: var(--radius-md); overflow: hidden;">`;
                html += `<div style="display: grid; grid-template-columns: 2fr 1fr 1fr 1fr; padding: var(--space-sm) var(--space-base); background: var(--color-background-secondary); font-weight: 600;">
                    <span>Table</span><span style="text-align:center;">New</span><span style="text-align:center;">Conflicts</span><span style="text-align:center;">Local Only</span>
                </div>`;
                analysis.tables.forEach(t => {
                    html += `<div style="display: grid; grid-template-columns: 2fr 1fr 1fr 1fr; padding: var(--space-sm) var(--space-base); border-top: 1px solid var(--color-border);">
                        <span>${escapeHtml(t.name)}</span>
                        <span style="text-align:center; color: var(--color-info);">${t.importOnly || '—'}</span>
                        <span style="text-align:center; color: var(--color-warning);">${t.conflicts || '—'}</span>
                        <span style="text-align:center; color: var(--color-error);">${t.localOnly || '—'}</span>
                    </div>`;
                });
                html += `</div>`;
            } else {
                html += `<p style="color: var(--color-text-tertiary); text-align: center;">Databases appear identical — no differences found.</p>`;
            }

            html += `<div style="margin-top: var(--space-lg); font-size: var(--font-size-body-small); color: var(--color-text-secondary);">
                <p><strong>Replace All:</strong> Wipe current data and use backup data only.</p>
                <p><strong>Sync Setup Only:</strong> Import assignments, students, teams, skills, standards, and other setup data from the backup. Students, assignments and checkpoints are <em>merged</em> (newer wins) and never removed. <em>Never touches</em> attendance, submissions, or checkpoint completions — your daily classroom data stays safe.</p>
                <p><strong>Merge (Newer Wins):</strong> Keep all local records. Add new records from backup. For conflicts, keep whichever has the newer timestamp.</p>
                <p id="import-merge-warning" style="color: var(--color-warning);">${icon('alert')}${escapeHtml(this.MERGE_WARNING)}</p>
            </div>`;

            // P16 N6: say which side of the skills migration the file and this device are on
            const fileEpoch = syncEpochOf(data);
            const deviceEpoch = await localSyncEpoch();
            if (fileEpoch || deviceEpoch) {
                const side = epochSide;   // P20: names the identity cutover too
                html += `<p id="import-epoch-line" style="margin-top: var(--space-sm); font-size: var(--font-size-body-small);"><strong>File:</strong> ${side(fileEpoch)} · <strong>This device:</strong> ${side(deviceEpoch)}</p>`;
            }

            // Import safety: switch off any button this file can't safely be used with, and say why
            const problems = [];
            for (const [mode, btnId, label] of [['replace', 'import-replace-btn', 'Replace All'], ['setup', 'import-setup-btn', 'Sync Setup Only'], ['merge', 'import-merge-btn', 'Merge']]) {
                const problem = await this._validateImport(data, mode);
                const btn = document.getElementById(btnId);
                if (btn) {
                    if (btn.dataset.defaultTitle === undefined) btn.dataset.defaultTitle = btn.title || '';
                    btn.disabled = !!problem;
                    btn.title = problem || btn.dataset.defaultTitle;
                }
                if (problem) problems.push(`<li><strong>${label} is switched off:</strong> ${escapeHtml(problem)}</li>`);
            }
            if (problems.length) {
                html = `<div id="import-safety-warning" style="margin-bottom: var(--space-base); padding: var(--space-sm) var(--space-base); border: 1px solid var(--color-warning); border-radius: var(--radius-md); font-size: var(--font-size-body-small);"><ul style="margin: 0; padding-left: 1.2em;">${problems.join('')}</ul></div>` + html;
            }
            // s1070 (i473): a webhook address this device lacks is listed by type, never by its value
            if (this._importWebhookOffers.length) {
                html += `<div id="import-webhook-offers" style="margin-top: var(--space-base); font-size: var(--font-size-body-small);">`;
                for (const type of this._importWebhookOffers) {
                    const label = this.WEBHOOK_LABELS[type];
                    const article = /^[AEIOU]/.test(label) ? 'an' : 'a';
                    html += `<p style="margin: var(--space-sm) 0 0;">The backup has ${article} ${escapeHtml(label)} webhook address; this device has none.</p>
                        <label style="display: flex; align-items: center; gap: var(--space-sm); min-height: 44px; cursor: pointer;"><input type="checkbox" id="import-webhook-use-${type}" style="width: 22px; height: 22px;"> Use it on this device</label>`;
                }
                html += `</div>`;
            }
            html += `<p style="margin-top: var(--space-base); font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Before anything is imported, the app saves a snapshot of this device's data. It's listed under Auto-Backups as "Before import", so you can restore it.</p>`;

            previewBody.innerHTML = html;
            ui.showModal('modal-import-preview');

        } catch (error) {
            console.error('Import error:', error);
            ui.showToast('Failed to read backup. Wrong password or invalid file.', 'error');
        }

        event.target.value = '';
    },

    executeImport: async function(mode) {
        const data = this._importStaged;
        if (!data) {
            ui.showToast('No import data staged.', 'error');
            return;
        }

        // i298: asked again when Merge is pressed; Cancel leaves the preview open
        if (mode === 'merge' && !confirm(this.MERGE_WARNING + '\n\nOK: merge anyway. Cancel: go back.')) return;

        // s1070 (i473): only the addresses she ticked in the preview
        const ticked = (this._importWebhookOffers || []).filter(type => {
            const box = document.getElementById(`import-webhook-use-${type}`);
            return !!(box && box.checked);
        });

        ui.hideModal('modal-import-preview');

        try {
            // Import safety (plan row 1-01): check the file, then snapshot this device, before changing anything
            const problem = await this._validateImport(data, mode);
            if (problem) {
                ui.showToast(`${problem} Nothing was changed.`, 'error');
                this._importStaged = null;
                return;
            }
            const modeLabel = { replace: 'Replace All', setup: 'Sync Setup Only', merge: 'Merge' }[mode] || mode;
            const snapshotId = await autoBackup.saveSafety(`Before import (${modeLabel})`);
            if (!snapshotId) {
                ui.showToast('Could not save a safety snapshot first, so nothing was imported.', 'error');
                this._importStaged = null;
                return;
            }

            // s1070 (i473): an import never replaces an address this device has; one it lacks is
            // written only when its box was ticked in the preview (checked again here)
            const offered = betaCopy.isBeta() ? [] : this._webhookOffers(data);
            for (const type of ticked) {
                if (!offered.includes(type)) continue;
                const url = this._webhookFromFile(data, type);
                if (url) appStorage.local.setItem(`webhook_${type}`, url);
            }
            this._importWebhookOffers = [];

            if (mode === 'replace') {
                await db.transaction('rw', db.tables, async () => {
                    syncHooks.markBulk();   // 3-17: imported records keep the backup's timestamps
                    // s620 (R5 fix 5): this device's deletion list before the file replaces it
                    const oldDeletions = (await db.settings.toArray()).filter(r => deletionLog.isKey(r.key) && deletionLog.isActive(r));
                  for (const table of db.tables) {
                        const tableName = table.name;
                        if (tableName === 'activityLog') continue; 
                        await table.clear();
                        if (data[tableName] && Array.isArray(data[tableName]) && data[tableName].length > 0) {
                            // P20 (§10.2): the epoch is stored without a file's /f2 marker, and never with another database's id-space token
                            let rows = tableName === 'settings' ? identity.stripEpochRow(data[tableName]) : data[tableName];
                            // B03: in the beta, Replace All stamps the copy like a copy-in
                            if (tableName === 'settings' && betaCopy.isBeta()) rows = betaCopy.stampSettings(rows, { route: 'import', file: 'backup', fileTime: data.exportDate || null, copiedAt: new Date().toISOString() });
                            await table.bulkAdd(rows);
                        }
                    }
                    // P20: after the cutover, the ids are now the file's, so this database gets a new id space, in this same transaction
                    if (identity.isUidEpoch(syncEpochOf(data))) await db.settings.put({ key: identity.SPACE_KEY, value: identity.newSpaceToken() });
                    // s620 (R5 fixes 5 and 6): rows the file brings back that the list says were deleted get their
                    // deletion revoked, in this transaction, so the other device keeps them and gets them back
                    const fileUids = t => new Set((Array.isArray(data[t]) ? data[t] : []).map(r => r && r.uid).filter(Boolean));
                    const uidsOf = {};
                    const back = oldDeletions.filter(r => (uidsOf[r.value.table] = uidsOf[r.value.table] || fileUids(r.value.table)).has(r.value.uid))
                        .map(r => ({ table: r.value.table, uid: r.value.uid, after: r.updatedAt }));
                    if (back.length) await deletionLog.revoke(back);
                });
                ui.showToast('Data replaced successfully! Refreshing...', 'success');

            } else if (mode === 'merge' && await identity.uidMode()) {
                // P20: after the identity cutover, Merge uses the uid merge (the same as a pull)
                const s = await identity.merge(data, { mode: 'merge-import' });
                ui.showToast(`Merged: ${s.added} added, ${s.updated + s.settings} updated, ${s.skipped} unchanged${s.unresolved ? `, ${s.unresolved} references to records this device doesn't have` : ''}${s.skippedNoUid ? `, ${s.skippedNoUid} skipped (no uid)` : ''}. Refreshing...`, 'success');
            } else if (mode === 'merge') {
                let added = 0, updated = 0, skipped = 0;

                // Natural keys for tables where both devices can independently
                // create records for the same logical entity.
                // Tables NOT listed here use the primary key (id) for matching.
                const naturalKeys = {
                    attendance: ['studentId', 'date', 'period'],
                    checkpointCompletions: ['checkpointId', 'studentId'],
                    submissions: ['activityId', 'studentId'],
                    skillLevels: ['studentId', 'skillId'],
                    skillObservations: ['studentId', 'skillId', 'activityId', 'createdAt'],
                    certifications: ['studentId', 'toolId'],
                    wildcatSchedule: ['studentId', 'targetDate'],
                    teamMembers: ['teamId', 'studentId'],
                    enrollments: ['studentId', 'period', 'schoolYear'],
                    settings: ['key'],
                    activityStandards: ['activityId', 'standardId'],
                    activitySkills: ['activityId', 'skillId']
                };

                await db.transaction('rw', db.tables, async () => {
                    syncHooks.markBulk();   // 3-17: imported records keep the backup's timestamps
                    for (const table of db.tables) {
                        const tableName = table.name;
                        const importRecords = data[tableName];
                        if (!importRecords || !Array.isArray(importRecords) || importRecords.length === 0) continue;

                        const primaryKey = table.schema.primKey.keyPath;
                        const natKey = naturalKeys[tableName];

                        if (natKey) {
                            // --- NATURAL KEY MATCHING ---
                            const localRecords = await table.toArray();
                            const makeNatKeyStr = (rec) => natKey.map(f => String(rec[f] ?? '')).join('|');
                            const localMap = new Map();
                            localRecords.forEach(r => localMap.set(makeNatKeyStr(r), r));

                            for (const importRec of importRecords) {
                                const natKeyStr = makeNatKeyStr(importRec);
                                const localRec = localMap.get(natKeyStr);

                                if (!localRec) {
                                    // New record — add it, strip id so Dexie auto-assigns
                                    const recCopy = { ...importRec };
                                    if (primaryKey === '++id' || table.schema.primKey.auto) {
                                        delete recCopy.id;
                                    }
                                    await table.add(recCopy);
                                    added++;
                                } else {
                                    const importTime = importRec.updatedAt || importRec.createdAt || '';
                                    const localTime = localRec.updatedAt || localRec.createdAt || '';
                                    // I646: rubric scores join criterion by criterion (rubricMerge, utils.js);
                                    // every other field stays newer-wins
                                    const rub = tableName === 'submissions' ? rubricMerge.merge(localRec, importRec) : null;

                                    if (importTime > localTime) {
                                        const recCopy = { ...importRec, ...(rub || {}) };
                                        recCopy[primaryKey] = localRec[primaryKey];
                                        await table.put(recCopy);
                                        if (rub) localMap.set(natKeyStr, recCopy);   // I646: a second copy in the file meets this one
                                        updated++;
                                    } else if (rub && rubricMerge.differs(localRec, rub)) {
                                        // the older row in the file still holds criteria this device lacks
                                        await table.update(localRec[primaryKey], rub);
                                        localMap.set(natKeyStr, { ...localRec, ...rub });
                                        updated++;
                                    } else {
                                        skipped++;
                                    }
                                }
                            }
                        } else {
                            // --- PRIMARY KEY MATCHING (original logic) ---
                            for (const importRec of importRecords) {
                                const recKey = importRec[primaryKey];
                                if (recKey === undefined) continue;

                                const localRec = await table.get(recKey);

                                if (!localRec) {
                                    await table.put(importRec);
                                    added++;
                                } else {
                                    const importTime = importRec.updatedAt || importRec.createdAt || '';
                                    const localTime = localRec.updatedAt || localRec.createdAt || '';

                                    if (importTime > localTime) {
                                        await table.put(importRec);
                                        updated++;
                                    } else {
                                        skipped++;
                                    }
                                }
                            }
                        }
                    }
                });
                ui.showToast(`Merged: ${added} added, ${updated} updated, ${skipped} unchanged. Refreshing...`, 'success');
            } else if (mode === 'setup') {
                // --- SETUP SYNC: Replace structural tables, skip operational tables ---
                const setupTables = [
                    'activities', 'checkpoints', 'assignmentTypes',
                    'skills', 'standards', 'activityStandards', 'activitySkills',
                    'classes', 'inventory', 'settings', 'scheduleConfig',
                    'events', 'students', 'teams', 'teamMembers',
                    'enrollments', 'teachers', 'alerts'
                ];

                // Never cleared (plan row 1-01, DL3): grades, attendance and completions point at these ids,
                // so clearing them and re-adding the backup's copies could leave daily data pointing at the wrong record.
                // They are merged by id instead (newer wins), and nothing already on this device is removed.
                const mergeNotClear = ['students', 'activities', 'checkpoints'];

                let replaced = 0;
                let tablesUpdated = 0;

                await db.transaction('rw', db.tables, async () => {
                    syncHooks.markBulk();   // 3-17: imported records keep the backup's timestamps
                    for (const table of db.tables) {
                        const tableName = table.name;
                        if (!setupTables.includes(tableName)) continue;
                        const importRecords = data[tableName];
                        if (!importRecords || !Array.isArray(importRecords)) continue;
                        if (mergeNotClear.includes(tableName)) {
                            for (const rec of importRecords) {
                                if (rec.id === undefined) continue;
                                const local = await table.get(rec.id);
                                const importTime = rec.updatedAt || rec.createdAt || '';
                                const localTime = local ? (local.updatedAt || local.createdAt || '') : '';
                                if (!local || importTime > localTime) { await table.put(rec); replaced++; }
                            }
                            tablesUpdated++;
                            continue;
                        }
                        await table.clear();
                        if (importRecords.length > 0) {
                            await table.bulkAdd(importRecords);
                            replaced += importRecords.length;
                        }
                        tablesUpdated++;
                    }
                });

                ui.showToast(`Setup synced: ${tablesUpdated} tables updated (${replaced} records). Daily data preserved. Refreshing...`, 'success');
            }

            // P20: the uid Merge has done its own de-duplication (in uid terms). Replace All keeps
            // this one (§9 finding 9, so the re-seed is as P18 proved), but never collapses a row
            // with an unresolved reference (§9 finding 3); before the cutover no row has one.
            const uidMerge = mode === 'merge' && await identity.uidMode();

            // Post-merge cleanup: deduplicate ALL natural-key tables
            // For each table with natural keys, group records by their natural key,
            // and if duplicates exist, keep the one with the newest timestamp.
            if (!uidMerge) try {
                const dedupeNaturalKeys = {
                    attendance: ['studentId', 'date', 'period'],
                    checkpointCompletions: ['checkpointId', 'studentId'],
                    submissions: ['activityId', 'studentId'],
                    skillLevels: ['studentId', 'skillId'],
                    skillObservations: ['studentId', 'skillId', 'activityId', 'createdAt'],
                    certifications: ['studentId', 'toolId'],
                    wildcatSchedule: ['studentId', 'targetDate'],
                    teamMembers: ['teamId', 'studentId'],
                    enrollments: ['studentId', 'period', 'schoolYear'],
                    settings: ['key'],
                    activityStandards: ['activityId', 'standardId'],
                    activitySkills: ['activityId', 'skillId']
                };

                let totalDeduped = 0;

                for (const [tableName, keyFields] of Object.entries(dedupeNaturalKeys)) {
                    const table = db.table(tableName);
                    if (!table) continue;

                    const allRecords = await table.toArray();
                    if (allRecords.length === 0) continue;

                    const groups = new Map();
                    for (const rec of allRecords) {
                        if (rec._unresolved) continue;   // P20: never collapsed (none before the cutover)
                        const key = keyFields.map(f => String(rec[f] ?? '')).join('|');
                        if (!groups.has(key)) {
                            groups.set(key, [rec]);
                        } else {
                            groups.get(key).push(rec);
                        }
                    }

                    for (const [, records] of groups) {
                        if (records.length <= 1) continue;

                        // Sort by timestamp descending — keep the newest
                        records.sort((a, b) => {
                            const timeA = a.updatedAt || a.createdAt || '';
                            const timeB = b.updatedAt || b.createdAt || '';
                            return timeB.localeCompare(timeA);
                        });

                        // I646: the kept row first takes every dropped copy's rubric scores, criterion
                        // by criterion; its own time stays as it is
                        const rub = tableName === 'submissions' ? rubricMerge.mergeAll(records) : null;
                        if (rub && rubricMerge.differs(records[0], rub)) {
                            await db.transaction('rw', table, async () => {
                                syncHooks.markBulk();
                                await table.update(records[0].id, rub);
                            });
                        }

                        // Delete all but the first (newest)
                        for (let i = 1; i < records.length; i++) {
                            await table.delete(records[i].id);
                            totalDeduped++;
                        }
                    }
                }

                if (totalDeduped > 0) {
                    console.log(`Post-merge cleanup: removed ${totalDeduped} duplicate record(s) across all tables`);
                }
            } catch (e) {
                console.error('Post-merge deduplication error:', e);
            }

            betaCopy.enforceSyncOff();   // B03: no import turns syncing on in the beta
            driveSync.markDirty(); await logAction('import', 'settings', null, `Imported data (${mode} mode)`);
            this._importStaged = null;
            setTimeout(() => window.location.reload(), 1200);

        } catch (error) {
            console.error('Import error:', error);
            ui.showToast('Import failed. Your existing data was not changed.', 'error');
            this._importStaged = null;
        }
    },

    loadPeriodMappings: async function() {
        const container = document.getElementById('period-mapping-grid');
        if (!container) return;

        // Load current mapping and active classes
        const mapping = await db.settings.get('period-year-map');
        const currentMapping = mapping?.value || {};
        const classes = (await db.classes.toArray()).filter(c => c.status !== 'archived');

        // Get number of periods from settings
        const numPeriodsData = await db.settings.get('num-periods');
        const numPeriods = numPeriodsData?.value || 8;

        container.innerHTML = '';

        for (let period = 1; period <= numPeriods; period++) {
            const div = document.createElement('div');
            div.className = 'form-group';

            // Build options from active classes
            const options = classes.map(cls =>
                `<option value="${cls.id}" ${currentMapping[String(period)] == cls.id ? 'selected' : ''}>${escapeHtml(cls.name)}</option>`
            ).join('');

            div.innerHTML = `
                <label class="form-label">Period ${escapeHtml(period)}</label>
                <select id="period-${escapeHtml(period)}-mapping" class="form-select">
                    <option value="">None</option>
                    ${options}
                </select>
            `;
            container.appendChild(div);
        }

        // Add Wildcat
        const wildcatDiv = document.createElement('div');
        wildcatDiv.className = 'form-group';
        const wildcatOptions = classes.map(cls =>
            `<option value="${cls.id}" ${currentMapping['wildcat'] == cls.id ? 'selected' : ''}>${cls.name}</option>`
        ).join('');
        wildcatDiv.innerHTML = `
            <label class="form-label">Wildcat</label>
            <select id="period-wildcat-mapping" class="form-select">
                <option value="">None</option>
                ${wildcatOptions}
            </select>
        `;
        container.appendChild(wildcatDiv);
    },

    savePeriodMappings: async function() {
        const newMapping = {};
        
        // Collect values from all period dropdowns
        for (let period = 1; period <= 8; period++) {
            const select = document.getElementById(`period-${period}-mapping`);
            if (select && select.value) {
                newMapping[String(period)] = select.value;
            }
        }
        // i636: the Wildcat picker's choice, under the key loadPeriodMappings reads (None leaves it out)
        const wildcatSelect = document.getElementById('period-wildcat-mapping');
        if (wildcatSelect && wildcatSelect.value) {
            newMapping['wildcat'] = wildcatSelect.value;
        }
        
        await db.settings.put({
            key: 'period-year-map',
            value: newMapping
        });
        
        driveSync.markDirty(); ui.showToast('Period mappings saved!', 'success');
    },

    // School Calendar functions
    loadSchoolCalendar: async function() {
        try {
            // Load school year dates
            const schoolYear = await db.settings.get('school-year');
            if (schoolYear && schoolYear.value) {
                document.getElementById('school-year-start').value = schoolYear.value.start || '';
                document.getElementById('school-year-end').value = schoolYear.value.end || '';
            }
            
            // Load non-instructional days
            this.renderNonInstructionalDays();
            this.renderQuietGradingDays();   // q40 (i448)
            this.loadActiveSchoolYearPicker();
            
        } catch (error) {
            console.error('Error loading school calendar:', error);
        }
    },

    renderNonInstructionalDays: async function() {
        const container = document.getElementById('non-instructional-days-list');
        
        try {
            const nonInstructionalDays = await db.settings.get('non-instructional-days');
            const allDays = nonInstructionalDays?.value || [];
            this._niShown = allDays.map(d => ({ ...d }));   // s370: the days this list shows, by position
            const activeYear = await getActiveSchoolYear();
            // Filter to active year but keep original indices for editing
            const days = allDays
                .map((day, originalIndex) => ({ ...day, _originalIndex: originalIndex }))
                .filter(d => !d.schoolYear || d.schoolYear === activeYear);
            
            if (days.length === 0) {
                container.innerHTML = '<p style="padding: var(--space-lg); text-align: center; color: var(--color-text-tertiary);">No non-instructional days added yet.</p>';
                return;
            }
            
            // Sort by start date
            days.sort((a, b) => new Date(a.start) - new Date(b.start));
            
            container.innerHTML = '';
            days.forEach((day, index) => {
                // Parse as local date to avoid timezone issues
                const startParts = day.start.split('-');
                const startDate = new Date(startParts[0], startParts[1] - 1, startParts[2]);
                const endDate = day.end ? (() => {
                    const endParts = day.end.split('-');
                    return new Date(endParts[0], endParts[1] - 1, endParts[2]);
                })() : null;
                const formattedStart = startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                const formattedEnd = endDate ? endDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;
                
                const typeLabels = {
                    'holiday': 'Holiday',
                    'break': 'Break',
                    'no-school': 'No School',
                    'delay-2hr': '2-Hour Delay',
                    'delay-3hr': '3-Hour Delay',
                    'early-dismissal': 'Early Dismissal'
                };
                
                const typeColors = {
                    'holiday': 'var(--color-success)',
                    'break': 'var(--color-info)',
                    'no-school': 'var(--color-text-secondary)',
                    'delay-2hr': 'var(--color-warning)',
                    'delay-3hr': 'var(--color-warning)',
                    'early-dismissal': 'var(--color-warning)'
                };
                
                const div = document.createElement('div');
                div.style.cssText = `padding: var(--space-sm); border-bottom: 1px solid var(--color-border); display: flex; justify-content: space-between; align-items: center;`;
                div.innerHTML = `
                    <div>
                        <div style="font-weight: 600;">${escapeHtml(day.name)}</div>
                        <div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary); margin-top: var(--space-xs);">
                            <span style="color: ${escapeHtml(typeColors[day.type])};">${escapeHtml(typeLabels[day.type])}</span>
                            &nbsp;•&nbsp;
                            ${escapeHtml(formattedStart)}${escapeHtml(formattedEnd) ? ` - ${escapeHtml(formattedEnd)}` : ''}
                        </div>
                    </div>
                    <button class="btn btn--secondary btn--sm" onclick="pages.settings.editNonInstructionalDay(${day._originalIndex})">Edit</button>
                `;
                container.appendChild(div);
            });
            
        } catch (error) {
            console.error('Error rendering non-instructional days:', error);
            container.innerHTML = '<p style="color: var(--color-error); padding: var(--space-lg);">Failed to load days</p>';
        }
    },

    // q40 (i448): her quiet grading days (quietDays in autoTasks.js; one synced settings row)
    renderQuietGradingDays: async function() {
        const list = document.getElementById('quiet-grading-days-list');
        if (!list) return;
        const ranges = await quietDays.load();
        const fmt = d => { const p = d.split('-'); return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); };
        this._quietShown = ranges.map(r => ({ start: r.start, end: r.end || null }));
        if (!ranges.length) {
            list.innerHTML = '<p class="text-secondary text-sm">No grading days marked.</p>';
            return;
        }
        list.innerHTML = ranges.map((r, i) => `<div class="quiet-grading__row">
            <span>${escapeHtml(fmt(r.start))}${r.end ? ' to ' + escapeHtml(fmt(r.end)) : ''}</span>
            <button type="button" class="btn btn--secondary" data-quiet-remove="${i}" onclick="pages.settings.removeQuietGradingDays(${i})">Remove</button>
        </div>`).join('');
    },

    addQuietGradingDays: async function() {
        const start = document.getElementById('quiet-grading-start').value;
        const end = document.getElementById('quiet-grading-end').value;
        if (!start) { ui.showToast('Choose the first grading day.', 'error'); return; }
        if (!(await quietDays.add(start, end))) { ui.showToast('Not added: the last day is before the first.', 'error'); return; }
        document.getElementById('quiet-grading-start').value = '';
        document.getElementById('quiet-grading-end').value = '';
        ui.showToast('Grading days added', 'success');
        this.renderQuietGradingDays();
    },

    removeQuietGradingDays: async function(index) {
        const range = (this._quietShown || [])[index];
        if (!range) return;
        await quietDays.remove(range);
        ui.showToast('Grading days removed', 'success');
        this.renderQuietGradingDays();
    },

    // s370 (i115): a day has no id, so the editor knows its day by the day's own stored contents.
    // Edit opens the day the list showed; Save and Delete write the day that still matches it, wherever
    // it is in the list now (a Drive pull can change the list), and nothing if none matches.
    _niFormFor: null,
    _niOpenToken: 0,
    _niShown: null,
    _niKey: function(d) {
        return JSON.stringify(Object.keys(d || {}).sort().map(k => [k, d[k]]));
    },
    _niFind: function(days, snap, prefer) {
        const key = this._niKey(snap);
        if (days[prefer] && this._niKey(days[prefer]) === key) return prefer;
        return days.findIndex(d => this._niKey(d) === key);
    },
    _niBlocked: function(why) {
        ui.showToast('Save blocked — nothing was saved. ' + why + ' Close this form and open the day again.', 'error', 10000);
    },

    showAddNonInstructionalDay: function() {
        this._niOpenToken++;
        this._niFormFor = { mode: 'create' };
        state.editingNonInstructionalIndex = null;
        document.getElementById('non-instructional-modal-title').textContent = 'Add Non-Instructional Day';
        document.getElementById('non-instructional-form').reset();
        document.getElementById('delete-non-instructional-btn').style.display = 'none';
        ui.showModal('modal-non-instructional-day');
    },

    editNonInstructionalDay: async function(index) {
        const token = ++this._niOpenToken;
        this._niFormFor = null;   // s370: Save is blocked until this open finishes
        state.editingNonInstructionalIndex = index;
        document.getElementById('non-instructional-modal-title').textContent = 'Edit Non-Instructional Day';
        document.getElementById('delete-non-instructional-btn').style.display = 'inline-flex';
        
        try {
            const nonInstructionalDays = await db.settings.get('non-instructional-days');
            const days = nonInstructionalDays?.value || [];
            // s370: the day the list showed at this position, wherever it is now
            const shown = this._niShown && this._niShown[index];
            const at = shown ? this._niFind(days, shown, index) : index;
            const day = days[at];
            if (token !== this._niOpenToken) return;
            if (!day) {
                ui.showToast('That day was changed or removed (a sync may have updated the list). The list is refreshed; open it again.', 'error', 8000);
                this.renderNonInstructionalDays();
                return;
            }
            state.editingNonInstructionalIndex = at;
            
            document.getElementById('non-instructional-name').value = day.name;
            document.getElementById('non-instructional-type').value = day.type;
            document.getElementById('non-instructional-start').value = day.start;
            document.getElementById('non-instructional-end').value = day.end || '';
            this._niFormFor = { mode: 'edit', day: { ...day }, index: at };
            
            ui.showModal('modal-non-instructional-day');
        } catch (error) {
            console.error('Error loading day:', error);
            ui.showToast('Failed to load day', 'error');
        }
    },

    hideNonInstructionalDayModal: function() {
        ui.hideModal('modal-non-instructional-day');
        document.getElementById('non-instructional-form').reset();
        state.editingNonInstructionalIndex = null;
        this._niFormFor = null;
    },

    saveNonInstructionalDay: async function() {
        const name = document.getElementById('non-instructional-name').value.trim();
        const type = document.getElementById('non-instructional-type').value;
        const start = document.getElementById('non-instructional-start').value;
        const end = document.getElementById('non-instructional-end').value;
        
        if (!name || !type || !start) {
            ui.showToast('Please fill in all required fields', 'error');
            return;
        }
        
        try {
            const nonInstructionalDays = await db.settings.get('non-instructional-days');
            const days = nonInstructionalDays?.value || [];
            
            const activeYear = await getActiveSchoolYear();
            const dayData = { name, type, start, end: end || null, schoolYear: activeYear };
            const formFor = this._niFormFor;   // s370
            if (!formFor) { this._niBlocked('This form did not finish loading.'); return; }
            // q06 (i447): this year's days before this save, for the snow-day shift's count
            const daysBefore = days.filter(d => !d.schoolYear || d.schoolYear === activeYear).map(d => ({ ...d }));
            
            if (formFor.mode === 'edit') {
                // Update existing: the day this form opened, wherever it is now
                const at = this._niFind(days, formFor.day, formFor.index);
                if (at < 0) { this._niBlocked('This day was changed or removed since you opened it (a sync may have updated the list).'); return; }
                days[at] = dayData;
            } else {
                // Add new
                days.push(dayData);
            }
            
            await db.settings.put({
                key: 'non-instructional-days',
                value: days
            });
            
            ui.showToast(formFor.mode === 'edit' ? 'Day updated' : 'Day added', 'success');
            driveSync.markDirty();
            this.hideNonInstructionalDayModal();
            this.renderNonInstructionalDays();
            if (formFor.mode === 'create') await this._maybeOfferRipple(dayData, daysBefore);   // q06 (i447)
            
        } catch (error) {
            console.error('Error saving day:', error);
            ui.showToast('Failed to save day', 'error');
        }
    },

    deleteNonInstructionalDay: async function() {
        if (!confirm('Delete this non-instructional day?')) return;
        
        try {
            const nonInstructionalDays = await db.settings.get('non-instructional-days');
            const days = nonInstructionalDays?.value || [];
            // s370: delete the day this form opened, wherever it is now; nothing if it's gone or changed
            const formFor = this._niFormFor;
            const at = formFor && formFor.mode === 'edit' ? this._niFind(days, formFor.day, formFor.index) : -1;
            if (at < 0) { ui.showToast('Delete blocked — nothing was deleted. This day was changed or removed since you opened it. Close this form and open the day again.', 'error', 10000); return; }
            
            days.splice(at, 1);
            
            await db.settings.put({
                key: 'non-instructional-days',
                value: days
            });
            
            driveSync.markDirty(); ui.showToast('Day deleted', 'success');
            this.hideNonInstructionalDayModal();
            this.renderNonInstructionalDays();
            
        } catch (error) {
            console.error('Error deleting day:', error);
            ui.showToast('Failed to delete day', 'error');
        }
    },

    // ---- q06 (i447, B36): snow-day ripple ----
    // A new no-school day (holiday, break or no-school; today or later) offers to shift the dates on or after it.
    // The preview writes nothing; Approve takes a safety snapshot, then writes every ticked date in one transaction;
    // then two optional taps: the new due dates to Classroom (due date only), and a Hub sync of the assignments
    // students already see there (META's decision 2, Dec 10). Day arithmetic is s730's helpers.
    _ripple: null,

    // How many school days the new day takes away (on the calendar before it was added)
    rippleSchoolDaysRemoved: function(oldNi, newDay) {
        if (!newDay || !NO_SCHOOL_DAY_TYPES.includes(newDay.type) || !newDay.start) return 0;
        const last = newDay.end && newDay.end > newDay.start ? newDay.end : newDay.start;
        let n = 0;
        for (let d = newDay.start, guard = 0; d && d <= last && guard < 400; d = addDaysToDateString(d, 1), guard++) {
            if (isSchoolDate(d, oldNi)) n++;
        }
        return n;
    },

    // Where a date goes: a date on or after the new day keeps its place among the school days counted from the
    // new day (on the old calendar), and takes that place on the new calendar. So a date after the range moves
    // forward by the school days removed, a date inside it takes the next school days in order, and every moved
    // date lands on a school day. A date before the new day, or one that isn't a plain date, never moves.
    rippleShiftDate: function(dateStr, oldNi, newDay) {
        if (!newDay || !newDay.start || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '')) || dateStr < newDay.start) return dateStr;
        if (!this.rippleSchoolDaysRemoved(oldNi, newDay)) return dateStr;
        const newNi = [...(oldNi || []), newDay];
        let place = 0;
        for (let d = newDay.start, guard = 0; d && d <= dateStr && guard < 800; d = addDaysToDateString(d, 1), guard++) {
            if (isSchoolDate(d, oldNi)) place++;
        }
        if (!place) return dateStr;
        for (let d = newDay.start, seen = 0, guard = 0; d && guard < 800; d = addDaysToDateString(d, 1), guard++) {
            if (isSchoolDate(d, newNi) && ++seen === place) return d;
        }
        return dateStr;
    },

    // The preview's plan (reads only): every active assignment with a date that would move
    planRipple: async function(newDay, oldNi) {
        const removed = this.rippleSchoolDaysRemoved(oldNi, newDay);
        const plan = { newDay: { ...newDay }, removed, rows: [] };
        if (!removed) return plan;
        const move = d => {
            const to = d ? this.rippleShiftDate(d, oldNi, newDay) : d;
            return d && to && to !== d ? { from: d, to } : null;
        };
        const activities = excludeDeleted(await db.activities.toArray()).filter(a => a.status === 'active');
        const actIds = new Set(activities.map(a => a.id));
        const checkpoints = excludeDeleted(await db.checkpoints.toArray()).filter(c => actIds.has(c.activityId));
        const cpIds = new Set(checkpoints.map(c => c.id));
        const completions = excludeDeleted(await db.checkpointCompletions.toArray()).filter(c => c.completed && cpIds.has(c.checkpointId));
        const liveTeams = new Set(excludeDeleted(await db.teams.toArray()).map(t => t.id));
        const teamOf = {};
        excludeDeleted(await db.teamMembers.toArray()).forEach(m => { if (liveTeams.has(m.teamId)) teamOf[m.studentId] = m.teamId; });
        for (const a of activities) {
            const endDate = move(a.endDate);
            // META's decision 1 (Dec 10): any start date on or after the new day moves, by the same rule
            const startDate = move(a.startDate);
            const cps = checkpoints.filter(c => c.activityId === a.id)
                .sort((x, y) => (Number(x.number) || 0) - (Number(y.number) || 0))
                .map(c => {
                    const m = move(c.suggestedDate);
                    if (!m) return null;
                    // i369: a checkpoint some teams have finished keeps its date unless she ticks it
                    const teams = new Set(completions.filter(x => x.checkpointId === c.id)
                        .map(x => (teamOf[x.studentId] !== undefined ? 't' + teamOf[x.studentId] : 's' + x.studentId)));
                    return { id: c.id, number: c.number, title: c.title || '', from: m.from, to: m.to, completedBy: teams.size, tick: teams.size === 0 };
                })
                .filter(Boolean);
            if (!endDate && !startDate && !cps.length) continue;
            const links = Object.entries(a.classroomLinks || {}).filter(([course, cw]) => course && cw && cw !== 'PENDING_CREATE');
            plan.rows.push({ activityId: a.id, name: a.name || '', due: a.endDate || '', endDate, startDate, checkpoints: cps, links, onHub: !!a.lastHubSync, tick: true });
        }
        plan.rows.sort((x, y) => String(x.due).localeCompare(String(y.due)) || x.name.localeCompare(y.name) || x.activityId - y.activityId);
        return plan;
    },

    _rippleDay: function(d) {
        const p = parseDateString(d);
        return p ? p.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : String(d || '');
    },

    _rippleShow: function(body, footer) {
        document.getElementById('ripple-body').innerHTML = body;
        document.getElementById('ripple-footer').innerHTML = footer;
        const modal = document.getElementById('modal-snow-day-ripple');
        if (modal.classList.contains('hidden')) ui.showModal('modal-snow-day-ripple');
    },

    // After a new day is saved: offer the shift only when the day takes away a school day, today or later
    _maybeOfferRipple: async function(newDay, oldNi) {
        try {
            if (!newDay || !NO_SCHOOL_DAY_TYPES.includes(newDay.type)) return;
            if (!newDay.start || newDay.start < getTodayString()) return;
            if (!this.rippleSchoolDaysRemoved(oldNi, newDay)) return;
            await this.offerRipple(newDay, oldNi);
        } catch (err) {
            console.error('Snow-day shift offer failed:', err);
        }
    },

    offerRipple: async function(newDay, oldNi) {
        const removed = this.rippleSchoolDaysRemoved(oldNi, newDay);
        this._ripple = { newDay: { ...newDay }, oldNi: (oldNi || []).map(d => ({ ...d })), plan: null };
        const days = removed === 1 ? '1 school day' : `${removed} school days`;
        const range = newDay.end && newDay.end > newDay.start
            ? `${this._rippleDay(newDay.start)} – ${this._rippleDay(newDay.end)}` : this._rippleDay(newDay.start);
        this._rippleShow(
            `<p style="font-weight: 600; margin: 0 0 var(--space-sm);">Shift the dates for this day?</p>
             <p style="margin: 0 0 var(--space-sm);">${escapeHtml(newDay.name || 'This day')} (${escapeHtml(range)}) takes away <strong>${days}</strong>.
             ShopFlow can move the due dates, checkpoint targets and start dates on or after it forward by ${days}, so each lands on a school day.</p>
             <p class="form-helper" style="margin: 0;">You see every change first. Nothing changes until you press Approve. Skip leaves every date as it is.</p>`,
            `<button class="btn btn--secondary" style="min-height: 44px;" onclick="pages.settings.cancelRipple()">Skip</button>
             <button class="btn btn--primary" style="min-height: 44px;" id="ripple-preview-btn" onclick="pages.settings.previewRipple()">Show the shifts</button>`
        );
    },

    previewRipple: async function() {
        const r = this._ripple;
        if (!r) return;
        try {
            r.plan = await this.planRipple(r.newDay, r.oldNi);
        } catch (err) {
            console.error('Snow-day shift preview failed:', err);
            ui.showToast('Could not build the preview: ' + err.message + '. Nothing was changed.', 'error');
            return;
        }
        const plan = r.plan;
        const plural = (n, word) => `<strong>${n}</strong> ${word}${n === 1 ? '' : 's'}`;
        const due = plan.rows.filter(x => x.endDate).length;
        const cps = plan.rows.reduce((n, x) => n + x.checkpoints.length, 0);
        const starts = plan.rows.filter(x => x.startDate).length;
        const line = (label, m) => `<li>${escapeHtml(label)}: ${escapeHtml(this._rippleDay(m.from))} → <strong>${escapeHtml(this._rippleDay(m.to))}</strong></li>`;
        const rows = plan.rows.map(x => `
            <div style="border-bottom: 1px solid var(--color-border); padding: var(--space-xs) 0;">
                <label style="display: flex; gap: var(--space-xs); align-items: center; min-height: 44px; font-weight: 600;">
                    <input type="checkbox" data-ripple-activity="${x.activityId}" checked style="width: 20px; height: 20px;"> ${escapeHtml(x.name)}
                </label>
                <ul style="margin: 0; padding-left: 2.2em;">
                    ${x.startDate ? `<li><label style="display: flex; gap: var(--space-xs); align-items: center; min-height: 44px;">
                        <input type="checkbox" data-ripple-start="${x.activityId}" checked style="width: 20px; height: 20px;">
                        <span>Start: ${escapeHtml(this._rippleDay(x.startDate.from))} → <strong>${escapeHtml(this._rippleDay(x.startDate.to))}</strong></span>
                    </label></li>` : ''}
                    ${x.endDate ? line('Due', x.endDate) : ''}
                    ${x.checkpoints.map(c => `<li><label style="display: flex; gap: var(--space-xs); align-items: center; min-height: 44px;">
                        <input type="checkbox" data-ripple-checkpoint="${c.id}" ${c.tick ? 'checked' : ''} style="width: 20px; height: 20px;">
                        <span>Checkpoint ${escapeHtml(String(c.number ?? ''))}${c.title ? ': ' + escapeHtml(c.title) : ''}: ${escapeHtml(this._rippleDay(c.from))} → <strong>${escapeHtml(this._rippleDay(c.to))}</strong>${c.completedBy
                            ? ` <span style="color: var(--color-text-secondary);">(not ticked: completed by ${c.completedBy} team${c.completedBy === 1 ? '' : 's'}: moving it would change their By date result)</span>` : ''}</span>
                    </label></li>`).join('')}
                </ul>
            </div>`).join('');
        this._rippleShow(
            `<p id="ripple-counts" style="margin: 0 0 var(--space-xs);">${plural(plan.rows.length, 'assignment')} · ${plural(due, 'due date')} · ${plural(cps, 'checkpoint target')} · ${plural(starts, 'start date')} · forward ${plural(plan.removed, 'school day')}</p>
             <p class="form-helper" style="margin: 0 0 var(--space-sm);">Dates before ${escapeHtml(this._rippleDay(plan.newDay.start))} don't move. Untick anything that should keep its date. Nothing has been changed yet.</p>
             ${plan.rows.length ? `<div style="max-height: 50vh; overflow: auto;">${rows}</div>` : '<p>No active assignment has a date on or after this day, so there is nothing to shift.</p>'}`,
            `<button class="btn btn--secondary" style="min-height: 44px;" onclick="pages.settings.cancelRipple()">Cancel</button>
             <button class="btn btn--primary" style="min-height: 44px;" id="ripple-approve-btn" onclick="pages.settings.applyRipple()" ${plan.rows.length ? '' : 'disabled'}>Approve</button>`
        );
    },

    applyRipple: async function() {
        const r = this._ripple;
        if (!r || !r.plan || r.busy || r.applied) return;
        const body = document.getElementById('ripple-body');
        const ticked = sel => { const el = body.querySelector(sel); return !!(el && el.checked); };
        const chosen = r.plan.rows
            .filter(x => ticked(`[data-ripple-activity="${x.activityId}"]`))
            .map(x => ({
                ...x,
                startDate: x.startDate && ticked(`[data-ripple-start="${x.activityId}"]`) ? x.startDate : null,
                checkpoints: x.checkpoints.filter(c => ticked(`[data-ripple-checkpoint="${c.id}"]`))
            }))
            .filter(x => x.endDate || x.startDate || x.checkpoints.length);
        if (!chosen.length) { ui.showToast('Nothing is ticked, so nothing was changed.', 'info'); return; }
        r.busy = true;
        const approve = document.getElementById('ripple-approve-btn');
        if (approve) approve.disabled = true;
        try {
            const snapshotId = await autoBackup.saveSafety('Before snow-day shift');
            if (!snapshotId) {
                ui.showToast('Could not save a safety snapshot first, so nothing was changed.', 'error');
                return;
            }
            const now = new Date().toISOString();
            const stale = 'an assignment\'s dates changed after the preview (a sync may have updated them). Close this and add the day\'s shift again from a fresh preview';
            try {
                await db.transaction('rw', db.activities, db.checkpoints, async () => {
                    for (const x of chosen) {
                        const a = await db.activities.get(x.activityId);
                        const changes = {};
                        if (x.endDate) { if (!a || a.endDate !== x.endDate.from) throw new Error(stale); changes.endDate = x.endDate.to; }
                        if (x.startDate) { if (!a || a.startDate !== x.startDate.from) throw new Error(stale); changes.startDate = x.startDate.to; }
                        if (Object.keys(changes).length) await db.activities.update(x.activityId, { ...changes, updatedAt: now });
                    }
                    for (const x of chosen) {
                        for (const c of x.checkpoints) {
                            const cp = await db.checkpoints.get(c.id);
                            if (!cp || cp.suggestedDate !== c.from) throw new Error(stale);
                            await db.checkpoints.update(c.id, { suggestedDate: c.to, updatedAt: now });
                        }
                    }
                });
            } catch (err) {
                console.error('Snow-day shift failed:', err);
                ui.showToast('The shift failed, so nothing was changed: ' + err.message + '.', 'error', 10000);
                if (approve) approve.disabled = false;
                return;
            }
            r.applied = chosen;
            const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
            const due = chosen.filter(x => x.endDate).length;
            const cps = chosen.reduce((t, x) => t + x.checkpoints.length, 0);
            const starts = chosen.filter(x => x.startDate).length;
            const summary = `${n(chosen.length, 'assignment')}: ${n(due, 'due date')}, ${n(cps, 'checkpoint target')}, ${n(starts, 'start date')} moved forward ${n(r.plan.removed, 'school day')}`;
            driveSync.markDirty();
            await logAction('update', 'activities', null, 'Snow-day shift: ' + summary);
            behindList.pushMissingPlan('assignment-save');   // i570: the shift moved due dates; quiet; Approve never waits for it
            r.summary = summary;
            r.classroom = chosen.filter(x => x.endDate && x.links.length);
            r.hub = chosen.filter(x => x.onHub);   // only assignments students already see on the Hub
            if (!r.classroom.length && !r.hub.length) {
                ui.showToast('Dates shifted: ' + summary + '.', 'success', 8000);
                this.cancelRipple();
                return;
            }
            this._rippleAfter();
        } finally {
            r.busy = false;
        }
    },

    // After Approve: what was done, then the Classroom and Hub questions (each its own tap), or their results
    _rippleAfter: function() {
        const r = this._ripple;
        if (!r) return;
        const parts = [`<p style="margin: 0 0 var(--space-sm);">Done: ${escapeHtml(r.summary)}. A "Before snow-day shift" snapshot is under Auto-Backups.</p>`];
        const buttons = [];
        if (r.classroom.length) {
            if (r.classroomResult) parts.push(r.classroomResult);
            else {
                const count = r.classroom.length;
                parts.push(`<p style="font-weight: 600; margin: var(--space-sm) 0 var(--space-xs);">Classroom has ${count} assignment${count === 1 ? '' : 's'} with these due dates. Update them in Classroom?</p>
                 <p class="form-helper" style="margin: 0;">Only the due date is sent. Titles, points and descriptions in Classroom stay as they are. Nothing goes to Classroom until you tap Update in Classroom.</p>`);
                buttons.push(`<button class="btn btn--primary" style="min-height: 44px;" id="ripple-classroom-btn" onclick="pages.settings.sendRippleToClassroom()">Update in Classroom</button>`);
            }
        }
        if (r.hub.length) {
            if (r.hubResult) parts.push(r.hubResult);
            else {
                const count = r.hub.length;
                parts.push(`<p style="font-weight: 600; margin: var(--space-sm) 0 var(--space-xs);">Sync ${count === 1 ? 'this assignment' : `these ${count} assignments`} to the Hub?</p>
                 <p class="form-helper" style="margin: 0;">${count === 1 ? 'It is' : 'They are'} on the Student Hub with the old dates. Each one is re-sent whole, as ShopFlow has it now, the same as its ${icon('upload')}Sync to Hub, so any other change you made since its last sync goes to the Hub too. Nothing goes to the Hub until you tap Sync to the Hub.</p>`);
                buttons.push(`<button class="btn btn--primary" style="min-height: 44px;" id="ripple-hub-btn" onclick="pages.settings.sendRippleToHub()">Sync to the Hub</button>`);
            }
        }
        buttons.unshift(`<button class="btn btn--secondary" style="min-height: 44px;" onclick="pages.settings.cancelRipple()">${buttons.length ? 'Not now' : 'Close'}</button>`);
        this._rippleShow(parts.join(''), buttons.join(''));
    },

    sendRippleToClassroom: async function() {
        const r = this._ripple;
        if (!r || !r.classroom || r.sending || r.classroomResult) return;
        const webhook = appStorage.local.getItem('webhook_wildcat');
        const token = appStorage.local.getItem('webhook_token') || '';
        if (!webhook) { ui.showToast('No webhook is set up on this device, so nothing was sent to Classroom. ShopFlow\'s dates are shifted.', 'error', 8000); return; }
        r.sending = true;
        const btn = document.getElementById('ripple-classroom-btn');
        if (btn) { btn.disabled = true; btn.textContent = 'Updating…'; }
        let ok = 0;
        const failed = [];
        try {
            for (const x of r.classroom) {
                for (const [courseId, courseWorkId] of x.links) {
                    if (!(x.endDate.to > getTodayString())) { failed.push({ name: x.name, why: 'the new due date is not after today' }); continue; }
                    try {
                        // Due date only: without title, maxPoints or materials the webhook patches dueDate and dueTime alone
                        const resp = await webhookFetch(webhook, {
                            method: 'POST',
                            body: JSON.stringify({ token, action: 'update_classroom_coursework', courseId, courseWorkId, dueDate: x.endDate.to })
                        });
                        const result = await resp.json();
                        if (result.status === 'success') ok++;
                        else failed.push({ name: x.name, why: result.message || 'Unknown error' });
                    } catch (err) {
                        failed.push({ name: x.name, why: err.message });
                    }
                }
            }
        } finally {
            r.sending = false;
        }
        const list = failed.length
            ? `<p style="font-weight: 600; margin: var(--space-sm) 0 var(--space-xs);">These didn't update in Classroom (ShopFlow's dates stay shifted; change them in Classroom, or press ↑ Update in Full Edit):</p>
               <ul id="ripple-classroom-failed" style="margin: 0; padding-left: 1.2em;">${failed.map(f => `<li>${escapeHtml(f.name)}: ${escapeHtml(f.why)}</li>`).join('')}</ul>` : '';
        r.classroomResult = sendWords.off()   // B06 (fix 17): the beta says what did not happen
            ? `<p style="margin: var(--space-sm) 0 0;">Sending is off: Classroom not updated (<strong>${ok}</strong> ${ok === 1 ? 'assignment' : 'assignments'})${failed.length ? ` · didn't update: <strong>${failed.length}</strong>` : ''}.</p>${list}`
            : `<p style="margin: var(--space-sm) 0 0;">Updated in Classroom: <strong>${ok}</strong>${failed.length ? ` · didn't update: <strong>${failed.length}</strong>` : ''}.</p>${list}`;
        this._rippleAfter();
        ui.showToast(failed.length ? `Classroom: ${ok} updated, ${failed.length} didn't update.` : `Classroom: ${ok} due date${ok === 1 ? '' : 's'} updated.`, failed.length ? 'warning' : 'success', 8000);
    },

    // META's decision 2 (Dec 10): one Hub sync per ticked assignment already on the Hub, as its Sync to Hub does
    // (hubSync.buildPayload, the webhook's sync_to_hub_sheet, lastHubSync on success). Nothing is sent before the tap.
    sendRippleToHub: async function() {
        const r = this._ripple;
        if (!r || !r.hub || r.hubSending || r.hubResult) return;
        const webhook = appStorage.local.getItem('webhook_wildcat');
        const token = appStorage.local.getItem('webhook_token') || '';
        if (!webhook) { ui.showToast('No webhook is set up on this device, so nothing was sent to the Hub. ShopFlow\'s dates are shifted.', 'error', 8000); return; }
        if (hubSync._busy) { ui.showToast('A Hub sync is already running. Try again in a moment.', 'warning'); return; }
        r.hubSending = true;
        hubSync._busy = true;
        const btn = document.getElementById('ripple-hub-btn');
        if (btn) { btn.disabled = true; btn.textContent = 'Syncing…'; }
        let ok = 0;
        const failed = [];
        try {
            for (const x of r.hub) {
                try {
                    const activity = await db.activities.get(x.activityId);
                    if (!activity) throw new Error('Activity not found');
                    const payload = await hubSync.buildPayload(activity, token, { classroomDetails: true });
                    const resp = await webhookFetch(webhook, { method: 'POST', body: JSON.stringify(payload) });
                    const result = await resp.json();
                    if (result.status !== 'success') throw new Error(result.message || 'Sync failed');
                    if (!betaSend.stopped(result)) {   // B2W (i615): a stopped send stores no sync time and logs no sync
                        await db.activities.update(x.activityId, { lastHubSync: new Date().toISOString() });
                        logAction('hub-sync', 'activity', x.activityId, 'Synced to Student Hub');
                    }
                    ok++;
                } catch (err) {
                    failed.push({ name: x.name, why: err.message });
                }
            }
        } finally {
            r.hubSending = false;
            hubSync._busy = false;
        }
        if (ok) driveSync.markDirty();
        const list = failed.length
            ? `<p style="font-weight: 600; margin: var(--space-sm) 0 var(--space-xs);">These didn't sync to the Hub (ShopFlow's dates stay shifted; press ${icon('upload')}Sync to Hub on each one later):</p>
               <ul id="ripple-hub-failed" style="margin: 0; padding-left: 1.2em;">${failed.map(f => `<li>${escapeHtml(f.name)}: ${escapeHtml(f.why)}</li>`).join('')}</ul>` : '';
        r.hubResult = sendWords.off()   // B06 (fix 17)
            ? `<p style="margin: var(--space-sm) 0 0;">Sending is off: the Student Hub not updated (<strong>${ok}</strong> ${ok === 1 ? 'assignment' : 'assignments'})${failed.length ? ` · didn't sync: <strong>${failed.length}</strong>` : ''}.</p>${list}`
            : `<p style="margin: var(--space-sm) 0 0;">Synced to the Hub: <strong>${ok}</strong>${failed.length ? ` · didn't sync: <strong>${failed.length}</strong>` : ''}.</p>${list}`;
        this._rippleAfter();
        if (sendWords.off()) ui.showToast(`Sending is off: the Student Hub not updated (${sendWords.count(ok, 'assignment', 'assignments')})${failed.length ? `, ${failed.length} didn't sync` : ''}.`, 'info', 8000);
        else ui.showToast(failed.length ? `Hub: ${ok} synced, ${failed.length} didn't sync.` : `Hub: ${ok} assignment${ok === 1 ? '' : 's'} synced.`, failed.length ? 'warning' : 'success', 8000);
    },

    // Skip, Cancel, Not now and Close: closes the window and writes nothing
    cancelRipple: function() {
        this._ripple = null;
        const modal = document.getElementById('modal-snow-day-ripple');
        if (modal && !modal.classList.contains('hidden')) ui.hideModal('modal-snow-day-ripple');
    },

    saveSchoolCalendar: async function() {
        const start = document.getElementById('school-year-start').value;
        const end = document.getElementById('school-year-end').value;
        
        if (!start || !end) {
            ui.showToast('Please set both start and end dates', 'error');
            return;
        }
        
        try {
            await db.settings.put({
                key: 'school-year',
                value: { start, end }
            });
            
            driveSync.markDirty(); ui.showToast('School calendar saved!', 'success');
            this._cleanSection('calendar');   // Beta B24: the section's save bar
        } catch (error) {
            console.error('Error saving school year:', error);
            ui.showToast('Failed to save school year', 'error');
        }
    },

    loadActiveSchoolYearPicker: async function() {
        const select = document.getElementById('active-school-year-select');
        if (!select) return;

        // Build a list of year options — current year and 4 surrounding years
        const currentYear = await getActiveSchoolYear();
        const now = new Date();
        const baseYear = now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;

        select.innerHTML = '<option value="">Auto-detect from dates above</option>';
        for (let y = baseYear - 2; y <= baseYear + 2; y++) {
            const yearStr = `${y}-${y + 1}`;
            const option = document.createElement('option');
            option.value = yearStr;
            option.textContent = yearStr;
            if (yearStr === currentYear) option.selected = true;
            select.appendChild(option);
        }
    },

    saveActiveSchoolYear: async function() {
        const select = document.getElementById('active-school-year-select');
        const value = select.value;

        try {
            if (!value) {
                await db.settings.delete('active-school-year');
                ui.showToast('Active year set to auto-detect', 'success');driveSync.markDirty(); ui.showToast('Active year set to auto-detect', 'success');
            } else {
                await db.settings.put({ key: 'active-school-year', value });
                ui.showToast(`Active year set to ${value}`, 'success');
            }

            // Update header display
            const year = await getActiveSchoolYear();
            const el = document.getElementById('header-school-year');
            if (el) el.textContent = `School year ${year}`;

        } catch (error) {
            console.error('Error saving active school year:', error);
            ui.showToast('Failed to save active year', 'error');
        }
    },

    populateArchiveYearDropdown: function() {
        const select = document.getElementById('archive-year-select');
        if (!select) return;

        const now = new Date();
        const baseYear = now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;

        select.innerHTML = '';
        // Only show past years (not current) as archivable
        for (let y = baseYear - 3; y < baseYear; y++) {
            const yearStr = `${y}-${y + 1}`;
            const option = document.createElement('option');
            option.value = yearStr;
            option.textContent = yearStr;
            select.appendChild(option);
        }
    },

    archiveSchoolYear: async function() {
        const select = document.getElementById('archive-year-select');
        const yearToArchive = select.value;
        if (!yearToArchive) {
            ui.showToast('Please select a year to archive.', 'error');
            return;
        }

        const activeYear = await getActiveSchoolYear();
        if (yearToArchive === activeYear) {
            ui.showToast('Cannot archive the currently active school year.', 'error');
            return;
        }

        // Count what will be affected
        const allStudents = await db.students.toArray();
        const allEnrollments = await db.enrollments.toArray();

        // Find students who ONLY have enrollments in the archived year (not in any other year)
        const studentsToArchive = [];
        for (const student of allStudents) {
            if (student.status === 'archived' || student.deletedAt) continue;

            const studentEnrollments = allEnrollments.filter(e => e.studentId === student.id);
            const hasCurrentYearEnrollment = studentEnrollments.some(e => e.schoolYear && e.schoolYear !== yearToArchive);
            const hasArchivedYearEnrollment = studentEnrollments.some(e => e.schoolYear === yearToArchive);

            // If they only have enrollments in the archived year (or no year tag = legacy), archive them
            if (hasArchivedYearEnrollment && !hasCurrentYearEnrollment) {
                studentsToArchive.push(student);
            }
        }

        const msg = `Archive school year ${yearToArchive}?\n\n` +
            `• ${studentsToArchive.length} student(s) will be marked as archived (they have no enrollments in other years)\n` +
            `• Attendance, checkpoint, and submission data is preserved\n` +
            `• Archived students can be restored from the Students page\n\n` +
            `Export a backup first if you haven't already.`;

        if (!confirm(msg)) return;

        try {
            let archivedCount = 0;
            for (const student of studentsToArchive) {
                await db.students.update(student.id, {
                    status: 'archived',
                    archivedYear: yearToArchive,
                    updatedAt: new Date().toISOString()
                });
                archivedCount++;
            }

            ui.showToast(`Archived ${archivedCount} student(s) from ${yearToArchive}`, 'success');
        } catch (err) {
            console.error('Error archiving year:', err);
            ui.showToast('Failed to archive school year', 'error');
        }
    },

    // Bell Schedule functions
    currentScheduleTab: 'normal',
    isEditingSchedules: false,

    toggleScheduleEditing: function() {
        this.isEditingSchedules = !this.isEditingSchedules;
        
        const btn = document.getElementById('toggle-schedule-edit-btn');
        const numPeriodsSelect = document.getElementById('num-periods');
        
        if (this.isEditingSchedules) {
            // Enable editing
            btn.textContent = 'Finish Editing Bell Schedules';
            btn.className = 'btn btn--success';
            numPeriodsSelect.disabled = false;
        } else {
            // Disable editing and save
            btn.textContent = 'Edit Bell Schedules';
            btn.className = 'btn btn--primary';
            numPeriodsSelect.disabled = true;
            
            // Save current tab before locking
            this.saveCurrentScheduleTab();
        }
        
        // Update inputs to reflect edit state
        this.updatePeriodInputs();
    },

    switchScheduleTab: async function(schedule) {
        // Don't switch if we're already on this tab
        if (this.currentScheduleTab === schedule) return;
        
        // If editing, auto-save current tab before switching
        if (this.isEditingSchedules) {
            await this.saveCurrentScheduleTab();
        }
        
        this.currentScheduleTab = schedule;
        
        // Update button states
        document.querySelectorAll('.schedule-tab').forEach(btn => {
            if (btn.dataset.schedule === schedule) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
        
        // Update indicator text
        const scheduleNames = {
            'normal': 'Normal Day',
            '2-hour-delay': '2-Hour Delay',
            '3-hour-delay': '3-Hour Delay',
            'early-dismissal': 'Early Dismissal'
        };
        document.getElementById('current-schedule-name').textContent = scheduleNames[schedule];
        
        // Reload inputs for this schedule
        this.updatePeriodInputs();
    },

    saveCurrentScheduleTab: async function() {
        const numPeriods = parseInt(document.getElementById('num-periods').value);
        const scheduleType = this.currentScheduleTab;
        
        try {
            // Load existing schedules
            const schedulesData = await db.settings.get('bell-schedules');
            const schedules = schedulesData?.value || {};
            
            // Initialize this schedule if it doesn't exist
            if (!schedules[scheduleType]) {
                schedules[scheduleType] = {};
            }
            
            // Save regular periods for current tab only
            for (let i = 1; i <= numPeriods; i++) {
                const startInput = document.getElementById(`period-${i}-start-${scheduleType}`);
                const endInput = document.getElementById(`period-${i}-end-${scheduleType}`);
                
                if (startInput && endInput) {
                    schedules[scheduleType][i] = {
                        start: startInput.value,
                        end: endInput.value
                    };
                }
            }
            
            // Save wildcat period
            const wildcatStart = document.getElementById(`period-wildcat-start-${scheduleType}`);
            const wildcatEnd = document.getElementById(`period-wildcat-end-${scheduleType}`);
            
            if (wildcatStart && wildcatEnd) {
                schedules[scheduleType]['wildcat'] = {
                    start: wildcatStart.value,
                    end: wildcatEnd.value
                };
            }
            
            // Set active periods
            schedules[scheduleType].activePeriods = [];
            
            if (scheduleType === 'normal') {
                for (let i = 1; i <= numPeriods; i++) {
                    schedules[scheduleType].activePeriods.push(String(i));
                }
                schedules[scheduleType].activePeriods.push('wildcat');
            } else {
                for (let i = 1; i <= numPeriods; i++) {
                    schedules[scheduleType].activePeriods.push(String(i));
                }
            }
            
            // Save to database
            await db.settings.put({
                key: 'bell-schedules',
                value: schedules
            });
            
            driveSync.markDirty(); ui.showToast('Schedule saved', 'success');
            this._cleanSection('bells');   // Beta B24: the section's save bar
            
        } catch (error) {
            console.error('Error saving schedule tab:', error);
            ui.showToast('Failed to save schedule', 'error');
        }
    },

    updatePeriodInputs: async function() {
        const numPeriods = parseInt(document.getElementById('num-periods').value);
        const container = document.getElementById('bell-schedule-inputs');
        const schedule = this.currentScheduleTab;
        const disabled = !this.isEditingSchedules ? 'disabled' : '';
        
        // Load saved schedules
        const schedulesData = await db.settings.get('bell-schedules');
        const schedules = schedulesData?.value || {};
        const currentSchedule = schedules[schedule] || {};
        
        // Build period inputs
        let html = '<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: var(--space-base);">';
        
        for (let i = 1; i <= numPeriods; i++) {
            const period = currentSchedule[i] || { start: '', end: '' };
            html += `
                <div class="form-group">
                    <label class="form-label">Period ${i}</label>
                    <div style="display: flex; gap: var(--space-xs); align-items: center;">
                        <input type="time" id="period-${i}-start-${schedule}" class="form-input" value="${period.start}" placeholder="Start" style="flex: 1;" ${disabled}>
                        <span>to</span>
                        <input type="time" id="period-${i}-end-${schedule}" class="form-input" value="${period.end}" placeholder="End" style="flex: 1;" ${disabled}>
                    </div>
                </div>
            `;
        }
        
        // Wildcat period (only show for normal schedule)
        if (schedule === 'normal') {
            const wildcatPeriod = currentSchedule['wildcat'] || { start: '', end: '' };
            html += `
                <div class="form-group">
                    <label class="form-label">${escapeHtml(state.flexPeriodName)} Period</label>
                    <div style="display: flex; gap: var(--space-xs); align-items: center;">
                        <input type="time" id="period-wildcat-start-${schedule}" class="form-input" value="${wildcatPeriod.start}" placeholder="Start" style="flex: 1;" ${disabled}>
                        <span>to</span>
                        <input type="time" id="period-wildcat-end-${schedule}" class="form-input" value="${wildcatPeriod.end}" placeholder="End" style="flex: 1;" ${disabled}>
                    </div>
                </div>
            `;
        }
        
        html += '</div>';
        container.innerHTML = html;
    },

    loadBellSchedules: async function() {
        try {
            // Load number of periods
            const numPeriodsData = await db.settings.get('num-periods');
            const numPeriods = numPeriodsData?.value || 8;
            document.getElementById('num-periods').value = numPeriods;
            document.getElementById('num-periods').disabled = true; // Start disabled
            
            // Load schedule inputs
            await this.updatePeriodInputs();
            
        } catch (error) {
            console.error('Error loading bell schedules:', error);
        }
    },

    saveBellSchedules: async function() {
        const numPeriods = parseInt(document.getElementById('num-periods').value);
        
        try {
            // Save number of periods
            await db.settings.put({
                key: 'num-periods',
                value: numPeriods
            });
            
            // Load existing schedules
            const schedulesData = await db.settings.get('bell-schedules');
            const schedules = schedulesData?.value || {};
            
            // Save all four schedule types
            const scheduleTypes = ['normal', '2-hour-delay', '3-hour-delay', 'early-dismissal'];

            for (const scheduleType of scheduleTypes) {
                // Initialize if needed
                if (!schedules[scheduleType]) {
                    schedules[scheduleType] = {};
                }
                                    
                // Save regular periods
                for (let i = 1; i <= numPeriods; i++) {
                    const startInput = document.getElementById(`period-${i}-start-${scheduleType}`);
                    const endInput = document.getElementById(`period-${i}-end-${scheduleType}`);
                    
                    if (startInput && endInput) {
                        schedules[scheduleType][i] = {
                            start: startInput.value,
                            end: endInput.value
                        };
                    }
                }
                
                // Save wildcat period
                const wildcatStart = document.getElementById(`period-wildcat-start-${scheduleType}`);
                const wildcatEnd = document.getElementById(`period-wildcat-end-${scheduleType}`);
                
                if (wildcatStart && wildcatEnd) {
                    schedules[scheduleType]['wildcat'] = {
                        start: wildcatStart.value,
                        end: wildcatEnd.value
                    };
                }

                // Set which periods are active for this schedule
                schedules[scheduleType].activePeriods = [];

                if (scheduleType === 'normal') {
                    // Normal day: all periods including wildcat
                    for (let i = 1; i <= numPeriods; i++) {
                        schedules[scheduleType].activePeriods.push(String(i));
                    }
                    schedules[scheduleType].activePeriods.push('wildcat');
                } else {
                    // Delay/Early dismissal: only numbered periods (no wildcat)
                    for (let i = 1; i <= numPeriods; i++) {
                        schedules[scheduleType].activePeriods.push(String(i));
                    }
                }
            }
            
            // Save to database
            await db.settings.put({
                key: 'bell-schedules',
                value: schedules
            });
            
            driveSync.markDirty(); ui.showToast('Bell schedules saved!', 'success');
            
            // Reinitialize schedules in the app
            await initializePeriodYearMap();
            
        } catch (error) {
            console.error('Error saving bell schedules:', error);
            ui.showToast('Failed to save bell schedules', 'error');
        }
    },

    // ----------------------------------------
    // REFERENCE DATA IMPORTS
    // ----------------------------------------

    _readJsonFile: function(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                try { resolve(JSON.parse(e.target.result)); }
                // s700: JSON copied from a word processor has curly quotes, which JSON doesn't accept
                catch (err) { reject(new Error(/[\u201C\u201D]/.test(String(e.target.result)) ? 'Invalid JSON file: it has curly quotes (“ ”), which a word processor puts in. Use straight quotes (") instead' : 'Invalid JSON file')); }
            };
            reader.onerror = () => reject(new Error('Failed to read file'));
            reader.readAsText(file);
        });
    },

    importSkillsLibrary: async function(event) {
        const file = event.target.files[0];
        if (!file) return;
        event.target.value = '';
        try {
            const data = await this._readJsonFile(file);
            if (!Array.isArray(data)) throw new Error('Expected a JSON array');
            let imported = 0, skipped = 0, noName = 0;
            // 3-16: the skills and the category list are imported together, or not at all
            await saveTogether(['skills', 'settings'], async () => {
            const existing = await db.skills.toArray();
            // s700: names match as library records do (libraryKey: curly quotes as straight, trimmed, any
            // capitals). A row with no name is skipped and counted; a name twice in the file is added once.
            const existingNames = new Set(existing.map(s => libraryKey(s.name)));
            // s700: the file's categories are added to the list she has; none is dropped
            const categories = [...await getSkillCategories()];
            const haveCategory = new Set(categories.map(c => libraryKey(c)));
            for (const item of data) {
                const name = item && typeof item.name === 'string' ? item.name.trim() : '';
                if (!name) {
                    noName++;
                    continue;
                }
                const category = typeof item.category === 'string' ? item.category.trim() : '';
                if (category && !haveCategory.has(libraryKey(category))) {
                    haveCategory.add(libraryKey(category));
                    categories.push(category);
                }
                if (existingNames.has(libraryKey(name))) {
                    skipped++;
                    continue;
                }
                existingNames.add(libraryKey(name));
                await db.skills.add({
                    name,
                    category: item.category,
                    description: item.description || '',
                    year: item.year || null,
                    createdAt: new Date().toISOString()
                });
                imported++;
            }
            // Update skill-categories setting (s700: her list, with the file's new categories added)
            await db.settings.put({ key: 'skill-categories', value: categories });
            await logAction('import', 'skills', null, `Imported ${imported} skills from library`);
            });
            driveSync.markDirty();
            ui.showToast(`Imported ${imported} skills (${skipped} skipped as duplicates${noName ? `, ${noName} skipped with no name` : ''})`, 'success');
        } catch (err) {
            console.error('Skills import error:', err);
            ui.showToast('Failed to import skills: ' + err.message, 'error');
        }
    },

    importEquipment: async function(event) {
        const file = event.target.files[0];
        if (!file) return;
        event.target.value = '';
        try {
            const data = await this._readJsonFile(file);
            if (!Array.isArray(data)) throw new Error('Expected a JSON array');
            // Names match trimmed, any case, runs of spaces as one (i079). A row with no name is
            // skipped and counted, not a stop part-way. A name listed twice in the file is added
            // once: the later row is skipped as a duplicate, like a name ShopFlow already has.
            const key = n => String(n ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
            // i415 (b100): only live items count as names ShopFlow already has, as in the newer
            // "Update existing equipment" importer (s180). A deleted item stays in Deleted Items, and
            // its name can be imported again as a new item.
            const existing = (await db.inventory.toArray()).filter(i => !i.deletedAt);
            const existingNames = new Set(existing.map(i => key(i.name)));
            const adds = [];
            let skipped = 0, noName = 0;
            for (const item of data) {
                const name = item && item.name != null ? String(item.name).trim() : '';
                if (!name) {
                    noName++;
                    continue;
                }
                if (existingNames.has(key(name))) {
                    skipped++;
                    continue;
                }
                existingNames.add(key(name));
                adds.push({
                    name,
                    category: item.category || '',
                    quantity: item.quantity || 0,
                    threshold: 0,
                    location: item.location || '',
                    itemNumber: item.itemNumber || '',
                    notes: item.notes || ''
                });
            }
            const skippedText = `${skipped} skipped as duplicates${noName ? `, ${noName} skipped with no name` : ''}`;
            if (!adds.length) {
                ui.showToast(`Imported 0 equipment items (${skippedText}). Nothing was changed.`, 'success');
                return;
            }
            // i415 (b100): a safety snapshot first, then every new item in one transaction, so a
            // failure part-way adds nothing (as applyEquipmentUpdate does)
            const snapshotId = await autoBackup.saveSafety('Before equipment import');
            if (!snapshotId) {
                ui.showToast('Could not save a safety snapshot first, so nothing was imported.', 'error');
                return;
            }
            const now = new Date().toISOString();
            await db.transaction('rw', db.inventory, async () => {
                for (const a of adds) await db.inventory.add({ ...a, createdAt: now, updatedAt: now });
            });
            driveSync.markDirty();
            await logAction('import', 'inventory', null, `Imported ${adds.length} equipment items`);
            ui.showToast(`Imported ${adds.length} equipment items (${skippedText}). A "Before equipment import" snapshot is under Auto-Backups.`, 'success', 8000);
        } catch (err) {
            console.error('Equipment import error:', err);
            ui.showToast('Failed to import equipment, so nothing was imported: ' + err.message, 'error');
        }
    },

    // ── i300 / i243 / i088: "Update existing equipment (preview first)" ──
    // Reads E4's room count as a CSV with a header row, or a JSON array, with the columns item,
    // category, shopflow_category, consumable, quantity, unit, location, source, reorder_at, notes.
    // Matches ShopFlow's items by name (trimmed, any case). Name and category are never changed
    // (i088); a category difference is only listed. Quantity, location, notes, threshold (from
    // reorder_at), unit, consumable and source (q12, i458) may change; a blank cell changes nothing. Items not in the
    // file are left alone. Nothing is written until she presses Apply, and then in one transaction.
    _equipmentPlan: null,
    EQUIPMENT_CATEGORIES: ['tools', 'materials', 'electronics', 'safety', 'other'],

    // A CSV with a header row → [{ header: value }]. Quoted cells, doubled quotes, commas and line
    // breaks inside quotes, CRLF or LF, and a byte-order mark are all handled.
    _parseCsv: function(text) {
        const s = String(text).replace(/^﻿/, '');
        const rows = [];
        let row = [], cell = '', q = false;
        for (let i = 0; i < s.length; i++) {
            const c = s[i];
            if (q) {
                if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
                else cell += c;
            } else if (c === '"') q = true;
            else if (c === ',') { row.push(cell); cell = ''; }
            else if (c === '\n' || c === '\r') {
                if (c === '\r' && s[i + 1] === '\n') i++;
                row.push(cell); cell = '';
                if (row.some(v => v.trim() !== '')) rows.push(row);
                row = [];
            } else cell += c;
        }
        row.push(cell);
        if (row.some(v => v.trim() !== '')) rows.push(row);
        if (!rows.length) return [];
        const head = rows[0].map(h => h.trim().toLowerCase());
        return rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] === undefined ? '' : r[i]])));
    },

    // One file row → the fields this mode reads (null = blank, so not changed)
    _equipmentRow: function(r) {
        const text = v => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());
        const num = v => { const t = text(v); if (t === null) return null; const n = Number(t); return isFinite(n) && n >= 0 ? n : NaN; };
        const bool = v => {
            const t = text(v); if (t === null) return null;
            if (/^(y|yes|true|1|consumable)$/i.test(t)) return true;
            if (/^(n|no|false|0)$/i.test(t)) return false;
            return undefined;
        };
        const cat = text(r.shopflow_category) || text(r.category);
        return {
            name: text(r.item) || text(r.name),
            category: cat ? cat.toLowerCase() : null,
            quantity: num(r.quantity),
            threshold: num(r.reorder_at),
            unit: text(r.unit),
            consumable: bool(r.consumable),
            location: text(r.location),
            source: text(r.source),   // q12 (i458): where she buys it; the Shopping list groups by it
            notes: text(r.notes)
        };
    },

    // The preview: what would change, with nothing written
    _equipmentPlanFor: function(fileRows, inventory) {
        const key = n => String(n || '').trim().toLowerCase();
        const live = inventory.filter(i => !i.deletedAt);
        const byName = new Map();
        for (const i of live) { const k = key(i.name); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(i); }
        const rows = fileRows.map(r => this._equipmentRow(r));
        const fileCount = new Map();
        for (const r of rows) if (r.name) fileCount.set(key(r.name), (fileCount.get(key(r.name)) || 0) + 1);
        const plan = { updates: [], adds: [], unchanged: 0, duplicates: [], categoryDiffers: [], problems: [], notInFile: 0 };
        const seenDup = new Set();
        const matched = new Set();
        rows.forEach((r, idx) => {
            const line = idx + 2;   // row 1 is the header
            if (!r.name) { plan.problems.push(`Row ${line}: no item name, skipped`); return; }
            const bad = ['quantity', 'threshold'].filter(f => Number.isNaN(r[f]));
            if (bad.length) { plan.problems.push(`Row ${line} (${r.name}): ${bad.map(f => f === 'threshold' ? 'reorder_at' : f).join(' and ')} is not a number, skipped`); return; }
            if (r.consumable === undefined) { plan.problems.push(`Row ${line} (${r.name}): consumable isn't yes or no, skipped`); return; }
            const k = key(r.name);
            const items = byName.get(k) || [];
            if (fileCount.get(k) > 1 || items.length > 1) {
                if (!seenDup.has(k)) { seenDup.add(k); plan.duplicates.push(`${r.name} (${fileCount.get(k)} in the file, ${items.length} in ShopFlow)`); }
                items.forEach(i => matched.add(i.id));
                return;
            }
            if (items.length === 0) {
                const category = this.EQUIPMENT_CATEGORIES.includes(r.category) ? r.category : 'other';
                const add = { name: r.name, category, quantity: r.quantity ?? 0, threshold: r.threshold ?? 0, location: r.location || '', notes: r.notes || '' };
                if (r.unit !== null) add.unit = r.unit;
                if (r.consumable !== null) add.consumable = r.consumable;
                if (r.source !== null) add.source = r.source;   // q12 (i458)
                plan.adds.push(add);
                return;
            }
            const item = items[0];
            matched.add(item.id);
            if (r.category && key(r.category) !== key(item.category)) plan.categoryDiffers.push(`${item.name}: ShopFlow "${item.category || ''}", file "${r.category}" (category differs, not changed)`);
            const changes = {};
            for (const f of ['quantity', 'threshold', 'unit', 'consumable', 'location', 'source', 'notes']) {
                if (r[f] === null) continue;
                const now = item[f] === undefined ? null : item[f];
                if (now !== r[f]) changes[f] = r[f];
            }
            if (Object.keys(changes).length) plan.updates.push({ id: item.id, name: item.name, changes, before: Object.fromEntries(Object.keys(changes).map(f => [f, item[f] === undefined ? null : item[f]])) });
            else plan.unchanged++;
        });
        plan.notInFile = live.filter(i => !matched.has(i.id)).length;
        return plan;
    },

    updateEquipmentPreview: async function(event) {
        const file = event.target.files[0];
        if (!file) return;
        event.target.value = '';
        try {
            const text = await file.text();
            let fileRows;
            if (/\.json$/i.test(file.name) || /^\s*\[/.test(text)) {
                fileRows = JSON.parse(text);
                if (!Array.isArray(fileRows)) throw new Error('Expected a JSON array or a CSV with a header row');
            } else fileRows = this._parseCsv(text);
            if (!fileRows.length) throw new Error('The file has no rows');
            const plan = this._equipmentPlanFor(fileRows, await db.inventory.toArray());
            this._equipmentPlan = plan;
            const list = (title, items, id) => items.length
                ? `<p style="margin: var(--space-sm) 0 0;"><strong>${escapeHtml(title)}</strong></p><ul id="${id}" style="margin: 0; padding-left: 1.2em; max-height: 160px; overflow: auto;">${items.map(t => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : '';
            const show = v => (v === null || v === '' ? '(blank)' : v === true ? 'yes' : v === false ? 'no' : String(v));
            const labels = { quantity: 'quantity', threshold: 'low-stock threshold', unit: 'unit', consumable: 'consumable', location: 'location', source: 'source', notes: 'notes' };
            document.getElementById('equipment-update-body').innerHTML = `
                <p id="equipment-update-counts"><strong>${plan.updates.length}</strong> will update · <strong>${plan.adds.length}</strong> will add · <strong>${plan.unchanged}</strong> unchanged · <strong>${plan.duplicates.length}</strong> duplicate names (not changed) · <strong>${plan.notInFile}</strong> in ShopFlow but not in the file (left alone)</p>
                <p style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Names and categories are never changed. A blank cell in the file changes nothing. Nothing has been changed yet.</p>
                ${list('Will update', plan.updates.map(u => `${u.name}: ` + Object.keys(u.changes).map(f => `${labels[f]} ${show(u.before[f])} → ${show(u.changes[f])}`).join('; ')), 'equipment-update-list')}
                ${list('Will add', plan.adds.map(a => `${a.name} (${a.category}, ${a.quantity}${a.unit ? ' ' + a.unit : ''})`), 'equipment-add-list')}
                ${list('Names that match more than one row or item: not changed, check them by hand', plan.duplicates, 'equipment-dup-list')}
                ${list('Category differs, not changed', plan.categoryDiffers, 'equipment-category-list')}
                ${list('Rows skipped', plan.problems, 'equipment-problem-list')}`;
            document.getElementById('equipment-update-apply').disabled = !(plan.updates.length || plan.adds.length);
            ui.showModal('modal-equipment-update');
        } catch (err) {
            console.error('Equipment update preview error:', err);
            ui.showToast('Could not read the equipment file: ' + err.message + '. Nothing was changed.', 'error');
        }
    },

    applyEquipmentUpdate: async function() {
        const plan = this._equipmentPlan;
        if (!plan || !(plan.updates.length || plan.adds.length)) return;
        const snapshotId = await autoBackup.saveSafety('Before equipment update');
        if (!snapshotId) {
            ui.showToast('Could not save a safety snapshot first, so nothing was changed.', 'error');
            return;
        }
        try {
            const now = new Date().toISOString();
            await db.transaction('rw', db.inventory, async () => {
                for (const u of plan.updates) await db.inventory.update(u.id, { ...u.changes, updatedAt: now });
                for (const a of plan.adds) await db.inventory.add({ ...a, itemNumber: '', createdAt: now, updatedAt: now });
            });
            this._equipmentPlan = null;
            ui.hideModal('modal-equipment-update');
            driveSync.markDirty();
            await logAction('import', 'inventory', null, `Equipment update: ${plan.updates.length} updated, ${plan.adds.length} added`);
            ui.showToast(`Equipment: ${plan.updates.length} updated, ${plan.adds.length} added, ${plan.unchanged} unchanged. A "Before equipment update" snapshot is under Auto-Backups.`, 'success', 8000);
            if (typeof pages.inventory !== 'undefined' && pages.inventory.render) pages.inventory.render();
        } catch (err) {
            console.error('Equipment update failed:', err);
            ui.showToast('The equipment update failed, so nothing was changed: ' + err.message, 'error');
        }
    },

    importStandards: async function(event) {
        const files = Array.from(event.target.files);
        if (!files.length) return;
        event.target.value = '';
        try {
            // Read and merge all selected files
            const allRecords = [];
            for (const file of files) {
                const data = await this._readJsonFile(file);
                if (!Array.isArray(data)) throw new Error(`${file.name} is not a JSON array`);
                allRecords.push(...data);
            }
            // Deduplicate by code — prefer records with more fields (E1 has weight/exam)
            const byCode = new Map();
            for (const rec of allRecords) {
                const code = rec.code;
                const existing = byCode.get(code);
                if (!existing) {
                    byCode.set(code, rec);
                } else {
                    // Prefer the one with weight/exam (E1 format)
                    if (rec.weight && !existing.weight) {
                        byCode.set(code, rec);
                    }
                }
            }
            // Normalize and import
            const existingStandards = await db.standards.toArray();
            const existingCodes = new Set(existingStandards.map(s => s.code));
            let imported = 0, skipped = 0;
            for (const [code, rec] of byCode) {
                if (existingCodes.has(code)) {
                    skipped++;
                    continue;
                }
                // Normalize: E1 has strand instead of category
                let category = rec.category || '';
                if (!category && rec.strand) {
                    category = rec.strand.replace(/^\d+\.\d+\s+/, '');
                }
                await db.standards.add({
                    code: code,
                    name: rec.name,
                    category: category,
                    description: '',
                    weight: rec.weight || null,
                    exam: rec.exam || null,
                    createdAt: new Date().toISOString()
                });
                imported++;
            }
            driveSync.markDirty();
            await logAction('import', 'standards', null, `Imported ${imported} standards`);
            ui.showToast(`Imported ${imported} standards (${skipped} skipped as duplicates)`, 'success');
        } catch (err) {
            console.error('Standards import error:', err);
            ui.showToast('Failed to import standards: ' + err.message, 'error');
        }
    },

    // --- Draft instruction steps from existing guide data ---
    generateInstructionSteps: function(guide) {
        const steps = [];

        const matList = (guide.requiredMaterials || [])
            .map(m => m.name + (m.quantity ? ' (' + m.quantity + ')' : ''))
            .join(', ');

        // Opening step — always present
        let readyBody = 'Set up your notebook and get your station ready before your team starts working.';
        if ((guide.getReadyTasks || []).length > 0) {
            readyBody += ' Your team needs to: ' + guide.getReadyTasks.join('; ') + '.';
        }

        steps.push({
            title: 'Get Ready',
            time: guide.getReadyTime || '5 min',
            body: readyBody,
            roles: {
                leader: 'Check that everyone on your team has their notebook open and dated.',
                recorder: 'Write the activity title and today\'s date at the top of your notebook page.',
                materials: matList ? 'Collect from the materials station: ' + matList + '.' : '',
                timekeeper: 'Get your team to the table and ready to work within ' + (guide.getReadyTime || '5 minutes') + '.'
            }
        });

        // One step per checkpoint
        (guide.checkpoints || []).forEach((cp, i) => {
            let body = cp.description || '';
            if (cp.lookFor) {
                body += (body ? ' ' : '') + 'You are done with this step when: ' + cp.lookFor;
            }

            steps.push({
                title: cp.title || ('Checkpoint ' + (i + 1)),
                time: cp.estimatedTime || '',
                body: body,
                roles: {
                    leader: 'Make sure your whole team agrees on the plan before anyone starts building.',
                    recorder: 'Record what your team decides and why in your notebook.',
                    materials: 'Keep your station organized and return anything your team is done using.',
                    timekeeper: cp.estimatedTime
                        ? 'This step should take about ' + cp.estimatedTime + '. Warn your team at the halfway point.'
                        : 'Watch the clock and tell your team how much time is left.'
                }
            });
        });

        // Closing step — only when there's a checklist to close against
        if ((guide.documentationChecklist || []).length > 0) {
            steps.push({
                title: 'Document and Submit',
                time: '10 min',
                body: 'Before you turn anything in, check that your notebook has all of these: '
                    + guide.documentationChecklist.join('; ') + '.',
                roles: {
                    leader: 'Check every teammate\'s notebook against the list before your team submits.',
                    recorder: 'Make sure every entry is dated and readable.',
                    materials: 'Return all materials and leave your station cleaner than you found it.',
                    timekeeper: 'Start cleanup with at least 10 minutes left in class.'
                }
            });
        }

        return steps;
    },

    // --- Contract Guide JSON Import Pipeline ---
    // Level-description keys a guide may use, in any capitals (i176), and the name each is stored under
    CONTRACT_LEVELS: { beginning: 'Beginning', developing: 'Developing', proficient: 'Proficient', advanced: 'Advanced' },

    // s1010 (i071): on a re-import whose guide lists skillsAssessed, the skills she ticked in Full Edit
    // (entries marked addedInApp) that the guide doesn't list are kept, with their descriptors, as long
    // as the skill is still visible and still linked. Before, a re-import dropped them. A new assignment,
    // or a guide without skillsAssessed (which leaves the skills alone), returns [].
    skillsAddedInAppToKeep: async function(guide, guideSkillIds) {
        if (!Object.prototype.hasOwnProperty.call(guide, 'skillsAssessed')) return [];
        const target = excludeDeleted(await db.activities.toArray()).find(a =>
            typeof a.contractCode === 'string' && a.contractCode.toLowerCase() === String(guide.contractCode).toLowerCase());
        if (!target || !Array.isArray(target.skillsAssessed)) return [];
        const inGuide = new Set((guideSkillIds || []).map(String));
        const linked = new Set((await getLiveSkillLinks(target.id)).map(l => String(l.skillId)));
        const kept = [];
        for (const e of target.skillsAssessed) {
            if (!e || !e.addedInApp || e.skillId == null || inGuide.has(String(e.skillId)) || !linked.has(String(e.skillId))) continue;
            if (kept.some(k => String(k.skillId) === String(e.skillId))) continue;
            kept.push(e);
        }
        return kept;
    },

    // One skill's levelDescriptors → { Beginning, Developing, Proficient, Advanced } (i176): keys in any
    // capitals, trimmed; an unknown key is warned about and left out; a level given twice keeps the last,
    // with a warning. `label` starts each warning. Used for skillsAssessed and for a checkpoint's
    // skillLevelDescriptors (i422), so both follow the same rules.
    contractLevelLines: function(levelDescriptors, label, warnings) {
        const levels = {};
        for (const [key, text] of Object.entries(levelDescriptors || {})) {
            const level = this.CONTRACT_LEVELS[String(key).trim().toLowerCase()];
            if (!level) {
                warnings.push(`${label}: the level description "${key}" isn't Beginning, Developing, Proficient or Advanced, so it wasn't imported.`);
                continue;
            }
            if (levels[level] !== undefined) warnings.push(`${label}: the ${level} description is given twice; the last one is kept.`);
            if (text) levels[level] = text;
        }
        return levels;
    },

    // i434 (B09): a checkpoint's recap lists, sinceLastCheckpoint and beforeNextCheckpoint (teacher-only).
    // Each is a list of plain-text lines: at most 6 lines of at most 160 characters. Never refused: a 7th
    // and later line is dropped, a long line is cut, a plain string becomes one line, empty lines and lines
    // that aren't text are dropped, and any other value is dropped; each case adds one warning line.
    // Returns the cleaned list, or null when there is nothing to store (absent, null or empty).
    RECAP_FIELDS: { sinceLastCheckpoint: 'Since the last checkpoint', beforeNextCheckpoint: 'Before the next checkpoint' },
    RECAP_MAX_LINES: 6,
    RECAP_MAX_CHARS: 160,
    contractRecapLines: function(value, cpLabel, field, warnings) {
        if (value === undefined || value === null) return null;
        const name = `${cpLabel}: '${this.RECAP_FIELDS[field]}'`;
        const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
        let lines;
        if (typeof value === 'string') {
            warnings.push(`${name} was one piece of text, not a list; it was kept as one line.`);
            lines = [value];
        } else if (Array.isArray(value)) {
            lines = value;
        } else {
            const kind = typeof value === 'number' ? 'a number' : typeof value === 'boolean' ? 'true or false' : 'an object';
            warnings.push(`${name} wasn't a list of lines (it's ${kind}), so it wasn't imported.`);
            return null;
        }
        let kept = [];
        let empty = 0, notText = 0;
        for (const line of lines) {
            if (typeof line !== 'string') { notText++; continue; }
            const text = line.trim();
            if (!text) { empty++; continue; }
            kept.push(text);
        }
        if (empty) warnings.push(`${name} had ${plural(empty, 'empty line', 'empty lines')}; ${empty === 1 ? 'it was' : 'they were'} left out.`);
        if (notText) warnings.push(`${name} had ${plural(notText, "line that wasn't text", "lines that weren't text")}; ${notText === 1 ? 'it was' : 'they were'} left out.`);
        if (kept.length > this.RECAP_MAX_LINES) {
            warnings.push(`${name} had ${kept.length} lines; the first ${this.RECAP_MAX_LINES} were kept.`);
            kept = kept.slice(0, this.RECAP_MAX_LINES);
        }
        // Cut by characters (Array.from keeps an emoji or accented letter whole), only on the lines kept
        let cut = 0;
        const out = kept.map(text => {
            const chars = Array.from(text);
            if (chars.length <= this.RECAP_MAX_CHARS) return text;
            cut++;
            return chars.slice(0, this.RECAP_MAX_CHARS).join('');
        });
        if (cut) warnings.push(`${name} had ${plural(cut, 'line', 'lines')} over ${this.RECAP_MAX_CHARS} characters; ${cut === 1 ? 'it was' : 'they were'} cut to ${this.RECAP_MAX_CHARS}.`);
        return out.length ? out : null;
    },

    // i174: the assignment field → the guide key it comes from. On an update, a field whose key is
    // absent from the guide keeps its stored value; a present key (even empty) is written.
    // (name, status and instructionSteps have their own rules in importContractGuide.)
    CONTRACT_FIELD_KEYS: {
        description: 'contractBrief', contractBrief: 'contractBrief',
        activityType: 'activityType', phase: 'phase', scaffoldingLevel: 'scaffoldingLevel',
        classPeriods: 'classPeriods', unit: 'unit', lesson: 'lesson',
        learningGoals: 'learningGoals', fusionGoals: 'fusionGoals',
        requiredTools: 'requiredTools', requiredMaterials: 'requiredMaterials', resourceLinks: 'resourceLinks',
        slidesUrl: 'slidesUrl', getReadyTime: 'getReadyTime', getReadyTasks: 'getReadyTasks',
        getReadyRoleTasks: 'getReadyRoleTasks', conclusionQuestions: 'conclusionQuestions',
        conclusionSubmissionMethod: 'conclusionSubmissionMethod', assessmentQuestions: 'assessmentQuestions',
        documentationChecklist: 'documentationChecklist', appendixItems: 'appendixItems',
        certificationsRequired: 'certificationsRequired', certificationsAvailable: 'certificationsAvailable',
        portfolioPrompts: 'portfolioPrompts', pacingMilestones: 'pacingMilestones',
        webxamCoverage: 'webxamCoverage', skillsAssessed: 'skillsAssessed'
    },

    // i175: everything in a guide the importer reads as text or as a list, checked before any write.
    // Returns plain-English problems naming the checkpoint (or list) and field; [] if the guide is fine.
    // s1040 (i468): the name a NEW imported assignment gets: "<contractCode>: <title>". <title> is the guide's
    // optional "title" key (trimmed, inner spaces collapsed, a trailing full stop dropped, and the code not
    // repeated when the title starts with it); without one, exactly the name earlier imports gave
    // (the client name up to its first "(", else "unit", else "Contract"). One place, so a copy can reuse it.
    importedActivityName: function(guide) {
        const code = guide.contractCode;
        if (typeof guide.title === 'string') {
            const esc = String(code).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const title = guide.title.replace(/\s+/g, ' ').trim()
                .replace(new RegExp('^' + esc + '\\s*(?::|-|–)?\\s*', 'i'), '')
                .replace(/\.+$/, '').trim();
            if (title) return code + ': ' + title;
        }
        return code + ': ' + (guide.contractBrief?.clientName ? guide.contractBrief.clientName.split('(')[0].trim() : guide.unit || 'Contract');
    },

    contractGuideProblems: function(guide) {
        const problems = [];
        const kind = v => v === null ? 'empty' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : typeof v === 'string' ? 'text' : `a ${typeof v}`;
        const isText = v => typeof v === 'string';
        const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
        const present = (obj, key) => obj[key] !== undefined && obj[key] !== null;
        const textList = (obj, key, where) => {
            if (!present(obj, key)) return;
            const v = obj[key];
            if (!Array.isArray(v)) { problems.push(`${where}"${key}" must be a list (it's ${kind(v)}).`); return; }
            v.forEach((item, i) => { if (!isText(item)) problems.push(`${where}"${key}" item ${i + 1} must be text (it's ${kind(item)}).`); });
        };
        if (!isText(guide.contractCode) || !guide.contractCode.trim()) problems.push(`"contractCode" must be text (it's ${kind(guide.contractCode)}).`);
        // s1040: the activity's real title (optional)
        if (present(guide, 'title') && !isText(guide.title)) problems.push(`"title" must be text (it's ${kind(guide.title)}).`);
        // i388: the guide's own version label, e.g. "v7" (a plain number is read as text)
        if (present(guide, 'guideVersion') && !isText(guide.guideVersion) && typeof guide.guideVersion !== 'number') problems.push(`"guideVersion" must be text, like "v7" (it's ${kind(guide.guideVersion)}).`);
        if (present(guide, 'contractBrief')) {
            if (!isObj(guide.contractBrief)) problems.push(`"contractBrief" must be an object (it's ${kind(guide.contractBrief)}).`);
            else for (const key of ['clientName', 'problemStatement']) {
                if (present(guide.contractBrief, key) && !isText(guide.contractBrief[key])) problems.push(`"contractBrief.${key}" must be text (it's ${kind(guide.contractBrief[key])}).`);
            }
        }
        if (present(guide, 'instructionSteps') && !Array.isArray(guide.instructionSteps)) problems.push(`"instructionSteps" must be a list (it's ${kind(guide.instructionSteps)}).`);
        for (const key of ['certificationsRequired', 'certificationsAvailable', 'webxamCoverage']) textList(guide, key, '');
        if (present(guide, 'skillsAssessed')) {
            if (!Array.isArray(guide.skillsAssessed)) problems.push(`"skillsAssessed" must be a list (it's ${kind(guide.skillsAssessed)}).`);
            else guide.skillsAssessed.forEach((sa, i) => {
                const where = `skillsAssessed item ${i + 1}${isObj(sa) && isText(sa.skillName) ? ` ("${sa.skillName}")` : ''}: `;
                if (!isObj(sa)) { problems.push(`${where}must be an object (it's ${kind(sa)}).`); return; }
                if (!isText(sa.skillName) || !sa.skillName.trim()) problems.push(`${where}"skillName" must be text (it's ${kind(sa.skillName)}).`);
                if (present(sa, 'levelDescriptors') && !isObj(sa.levelDescriptors)) problems.push(`${where}"levelDescriptors" must be an object (it's ${kind(sa.levelDescriptors)}).`);
                if (present(sa, 'checkpoints') && !Array.isArray(sa.checkpoints)) problems.push(`${where}"checkpoints" must be a list (it's ${kind(sa.checkpoints)}).`);
            });
        }
        if (present(guide, 'checkpoints')) {
            if (!Array.isArray(guide.checkpoints)) problems.push(`"checkpoints" must be a list (it's ${kind(guide.checkpoints)}).`);
            else guide.checkpoints.forEach((cp, i) => {
                const label = isObj(cp) && isText(cp.title) && cp.title.trim() ? ` ("${cp.title}")` : '';
                const where = `Checkpoint ${i + 1}${label}: `;
                if (!isObj(cp)) { problems.push(`${where}must be an object (it's ${kind(cp)}).`); return; }
                if (present(cp, 'title') && !isText(cp.title)) problems.push(`${where}"title" must be text (it's ${kind(cp.title)}).`);
                textList(cp, 'skillsAssessable', where);
                textList(cp, 'certificationDemos', where);
                // i422: the checkpoint's own level lines per skill
                if (present(cp, 'skillLevelDescriptors')) {
                    if (!Array.isArray(cp.skillLevelDescriptors)) problems.push(`${where}"skillLevelDescriptors" must be a list (it's ${kind(cp.skillLevelDescriptors)}).`);
                    else cp.skillLevelDescriptors.forEach((e, j) => {
                        const at = `${where}"skillLevelDescriptors" item ${j + 1}${isObj(e) && isText(e.skillName) ? ` ("${e.skillName}")` : ''}: `;
                        if (!isObj(e)) { problems.push(`${at}must be an object (it's ${kind(e)}).`); return; }
                        if (!isText(e.skillName) || !e.skillName.trim()) problems.push(`${at}"skillName" must be text (it's ${kind(e.skillName)}).`);
                        if (!isObj(e.levelDescriptors)) problems.push(`${at}"levelDescriptors" must be an object (it's ${kind(e.levelDescriptors)}).`);
                    });
                }
                if (present(cp, 'questions')) {
                    if (!Array.isArray(cp.questions)) problems.push(`${where}"questions" must be a list (it's ${kind(cp.questions)}).`);
                    else cp.questions.forEach((q, j) => { if (!isObj(q)) problems.push(`${where}"questions" item ${j + 1} must be an object (it's ${kind(q)}).`); });
                }
            });
        }
        return problems;
    },

    // i375: the day plan, read the way the student widget's day list reads it (Steps, Roles and Banners
    // reference v3, §3 and §3a). Each step whose "kind" is exactly "endOfDay" (trimmed, capitals
    // included) closes a day; days are numbered 1, 2, 3... in order, whatever the banner's title says, and
    // steps after the last endOfDay make one more day. The day list's "CP n" is the n-th step of kind
    // "checkpoint", and checkpoints are matched by position, so the guide's n-th checkpoint is due on the
    // day that holds the n-th checkpoint step. Returns one day number (or null: no checkpoint step for
    // it) per checkpoint, or null when the steps have no endOfDay at all (the widget shows its carousel).
    contractPlanDays: function(steps, checkpointCount) {
        const days = pages.settings.contractStepDays(steps);
        if (!days) return null;
        const cpDays = [];
        days.forEach((day, i) => day.forEach(step => { if (pages.settings.stepKind(step) === 'checkpoint') cpDays.push(i + 1); }));
        return Array.from({ length: checkpointCount }, (_, i) => cpDays[i] || null);
    },

    // i455: a step's kind as the widget reads it: trimmed, then matched exactly (capitals included).
    stepKind: function(step) {
        return (step && typeof step.kind === 'string') ? step.kind.trim() : '';
    },

    // i455: the steps split into days by the i375 rule above, shared by contractPlanDays and the printable
    // step packet (stepPacket, activityDetail.js) so the paper and the import plan can't disagree. Each
    // "endOfDay" step closes a day (and is that day's last step); steps after the last endOfDay make one
    // more day. Returns a list of days, each a list of steps in order, or null when no step is an endOfDay.
    contractStepDays: function(steps) {
        const list = Array.isArray(steps) ? steps : [];
        if (!list.some(step => pages.settings.stepKind(step) === 'endOfDay')) return null;
        const days = [];
        let day = [];
        for (const step of list) {
            day.push(step);
            if (pages.settings.stepKind(step) === 'endOfDay') { days.push(day); day = []; }
        }
        if (day.length) days.push(day);
        return days;
    },

    // s710: which stored checkpoint each of the guide's checkpoints updates. First by the id the last
    // import stored (guideCheckpointId, #66), so a checkpoint keeps its record, and its completion
    // records, wherever it moves in the list and whatever its title becomes. Then, for a guide
    // checkpoint no stored id matched, by position, as before s710, unless both sides carry ids (then
    // they are different checkpoints). existingCps: the assignment's checkpoints by number.
    // Returns { pairs: [stored index or null per guide checkpoint], how: ['id' | 'position' | null],
    // removed: [stored indexes no guide checkpoint matched] }.
    checkpointPairs: function(guideCps, existingCps) {
        const idOf = v => (v === 0 || (v !== undefined && v !== null && v !== '')) ? String(v) : null;
        const pairs = guideCps.map(() => null);
        const how = guideCps.map(() => null);
        const claimed = new Set();
        const byStored = new Map();
        existingCps.forEach((e, j) => { const s = idOf(e.guideCheckpointId); if (s !== null && !byStored.has(s)) byStored.set(s, j); });
        guideCps.forEach((cp, i) => {
            const g = idOf(cp && cp.id);
            if (g === null) return;
            const j = byStored.get(g);
            if (j === undefined || claimed.has(j)) return;
            pairs[i] = j; how[i] = 'id'; claimed.add(j);
        });
        guideCps.forEach((cp, i) => {
            if (pairs[i] !== null || i >= existingCps.length || claimed.has(i)) return;
            if (idOf(cp && cp.id) !== null && idOf(existingCps[i].guideCheckpointId) !== null) return;
            pairs[i] = i; how[i] = 'position'; claimed.add(i);
        });
        const removed = existingCps.map((_, j) => j).filter(j => !claimed.has(j));
        return { pairs, how, removed };
    },

    // i313 (#66), matching by id since s710: a re-import that would delete a checkpoint with completion
    // records, or put a differently titled checkpoint in its place when they are matched by position,
    // is refused before anything is written. A title change is allowed when only capitals or spaces
    // differ, or when the checkpoint is matched by the id stored on the record by the last import.
    // Returns { problems, added: [guide numbers], removed: [{ num, title, records }], reordered }.
    checkpointReimportPlan: async function(guide, activityId) {
        const found = [];   // [stored index, problem], listed in the stored checkpoints' order
        const existingCps = (await db.checkpoints.where('activityId').equals(activityId).toArray())
            .sort((a, b) => (a.number || 0) - (b.number || 0));
        const sameTitle = (a, b) => String(a || '').trim().replace(/\s+/g, ' ').toLowerCase()
            === String(b || '').trim().replace(/\s+/g, ' ').toLowerCase();
        const named = t => (typeof t === 'string' && t.trim()) ? `"${t}"` : 'untitled';
        const records = n => `${n} completion record${n === 1 ? '' : 's'}`;
        const len = guide.checkpoints.length;
        const { pairs, how, removed } = this.checkpointPairs(guide.checkpoints, existingCps);
        const counts = [];
        for (const old of existingCps) counts.push(await db.checkpointCompletions.where('checkpointId').equals(old.id).count());
        const storedIdOf = old => (old.guideCheckpointId !== undefined && old.guideCheckpointId !== null && old.guideCheckpointId !== '') ? old.guideCheckpointId : null;
        const removedList = [];
        for (const j of removed) {
            const old = existingCps[j];
            const n = counts[j];
            const num = old.number || j + 1;
            removedList.push({ num, title: old.title, records: n });
            if (!n) continue;
            const storedId = storedIdOf(old);
            if (storedId === null && j >= len) {
                found.push([j, `Checkpoint ${num} (${named(old.title)}) has ${records(n)}, but the new "checkpoints" list has only ${len}. Re-importing ${guide.contractCode} would delete checkpoint ${num} and its completion records. Keep it in the list, in the same place.`]);
            } else {
                found.push([j, `Checkpoint ${num} (${named(old.title)}) has ${records(n)}, but no checkpoint in the guide matches it${storedId !== null ? ` by its id "${storedId}"` : ''}. Re-importing ${guide.contractCode} would delete checkpoint ${num} and its completion records. Keep it in the list${storedId !== null ? ` with the id "${storedId}"` : ', in the same place'}.`]);
            }
        }
        for (let i = 0; i < len; i++) {
            if (how[i] !== 'position') continue;
            const old = existingCps[pairs[i]];
            const n = counts[pairs[i]];
            if (!n) continue;
            const num = old.number || i + 1;
            const cp = guide.checkpoints[i];
            if (sameTitle(cp.title, old.title)) continue;
            const storedId = storedIdOf(old);
            const hasStoredId = storedId !== null;
            found.push([pairs[i], `Checkpoint ${num} (${named(old.title)}) has ${records(n)}, but the guide's checkpoint ${i + 1} is ${named(cp.title)}. Checkpoints are matched by position, so those completion records would move to ${named(cp.title)}. A checkpoint was likely removed, inserted or moved in the list: keep each checkpoint that has completion records in its old place, and add new ones at the end. Rewriting a checkpoint's wording under the same title is still allowed.`
                + (!hasStoredId ? ' (No checkpoint id is stored for it, so only the titles were compared.)'
                    : ` (Its id from the last import is "${storedId}"; the guide's checkpoint ${i + 1} has ${(cp.id === undefined || cp.id === null) ? 'no id' : `id "${cp.id}"`}.)`)]);
        }
        const problems = found.sort((a, b) => a[0] - b[0]).map(x => x[1]);
        const added = [];
        guide.checkpoints.forEach((cp, i) => { if (pairs[i] === null) added.push(cp.number || i + 1); });
        const order = pairs.filter(j => j !== null);
        const reordered = order.some((j, k) => k > 0 && j < order[k - 1]);
        return { problems, added, removed: removedList, reordered };
    },

    checkpointReimportProblems: async function(guide, activityId) {
        return (await this.checkpointReimportPlan(guide, activityId)).problems;
    },

    importContractGuide: async function(mode, event) {
        try {
            // ── Step 1: Read JSON ──
            let jsonText;
            if (mode === 'paste') {
                jsonText = document.getElementById('import-contract-json').value.trim();
                if (!jsonText) {
                    ui.showToast('Paste contract guide JSON into the text area first.', 'error');
                    return;
                }
            } else if (mode === 'file') {
                const file = event.target.files[0];
                if (!file) return;
                jsonText = await file.text();
                event.target.value = ''; // reset file input
            }

            let guide;
            try {
                guide = JSON.parse(jsonText);
            } catch (e) {
                // s700: JSON copied from a word processor has curly quotes, which JSON doesn't accept
                ui.showToast(/[\u201C\u201D]/.test(jsonText) ? 'Invalid JSON: it has curly quotes (“ ”), which a word processor puts in. Use straight quotes (") around every name and text, then import again.' : 'Invalid JSON — check for syntax errors.', 'error', 10000);
                return;
            }

            const warningsBox = document.getElementById('import-contract-warnings');
            if (warningsBox) warningsBox.innerHTML = '';

            // Basic validation
            if (!guide || typeof guide !== 'object' || Array.isArray(guide) || !guide.contractCode) {
                ui.showToast('JSON is missing "contractCode" field.', 'error');
                return;
            }

            // i175: the whole guide's shape is checked before anything is written. A problem is
            // refused, naming the checkpoint (or list) and field, and nothing is saved.
            const problems = this.contractGuideProblems(guide);
            let cpPlan = null;   // s710: how a re-import's checkpoints match the stored ones
            if (!problems.length && Array.isArray(guide.checkpoints)) {
                const match = excludeDeleted(await db.activities.toArray()).find(a =>
                    typeof a.contractCode === 'string' && a.contractCode.toLowerCase() === guide.contractCode.toLowerCase());
                // An empty checkpoints list on a re-import would delete every checkpoint of the assignment
                // and all their completion records, so it's refused (META, 30 Sep). A new assignment may
                // have none.
                if (match && guide.checkpoints.length === 0) {
                    const n = await db.checkpoints.where('activityId').equals(match.id).count();
                    problems.push(`"checkpoints" is an empty list. Re-importing ${guide.contractCode} with it would delete all ${n} of its checkpoints and their completion records. Leave "checkpoints" out to keep them.`);
                } else if (match) {
                    cpPlan = await this.checkpointReimportPlan(guide, match.id);
                    problems.push(...cpPlan.problems);
                }
            }
            if (problems.length) {
                if (warningsBox) {
                    warningsBox.innerHTML = `<div style="padding: var(--space-sm) var(--space-base); border: 1px solid var(--color-error); border-radius: var(--radius-md);">
                        <strong>Nothing was imported. ${problems.length} problem${problems.length === 1 ? '' : 's'} to fix in the guide:</strong>
                        <ul class="import-contract-problem-list" style="margin: var(--space-xs) 0 0; padding-left: 1.2em;">${problems.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
                    </div>`;
                }
                ui.showToast(`Nothing was imported: ${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more, listed under the import box)` : ''}`, 'error', 10000);
                return;
            }

            // s710: a re-import that adds, removes or reorders checkpoints asks first. Checkpoints are
            // matched by the id the last import stored, so completion records stay with their checkpoint
            // (a removal that would delete completion records was refused above). A new assignment never asks.
            let cpChangeNote = null;
            if (cpPlan && (cpPlan.added.length || cpPlan.removed.length || cpPlan.reordered)) {
                const few = list => list.length > 10 ? `${list.slice(0, 10).join(', ')} and ${list.length - 10} more` : list.join(', ');
                const changes = [];
                if (cpPlan.added.length) changes.push(`${cpPlan.added.length} new checkpoint${cpPlan.added.length === 1 ? '' : 's'} (${few(cpPlan.added)})`);
                if (cpPlan.removed.length) changes.push(`${cpPlan.removed.length} checkpoint${cpPlan.removed.length === 1 ? '' : 's'} removed (${few(cpPlan.removed.map(r => r.num))}), with no completion records`);
                if (cpPlan.reordered) changes.push('the checkpoints change order');
                const what = changes.join('; ');
                if (!confirm(`Re-importing ${guide.contractCode} changes its checkpoints: ${what}. Completion records stay with their checkpoints. Import anyway?`)) {
                    if (warningsBox) {
                        warningsBox.innerHTML = `<div class="import-contract-cancelled" style="padding: var(--space-sm) var(--space-base); border: 1px solid var(--color-border); border-radius: var(--radius-md);">
                            <strong>Nothing was imported.</strong> ${escapeHtml(guide.contractCode)} keeps its checkpoints as they are.
                        </div>`;
                    }
                    ui.showToast(`Nothing was imported. ${guide.contractCode} keeps its checkpoints as they are.`, 'info', 8000);
                    return;
                }
                cpChangeNote = `checkpoints changed: ${what}`;
            }

            const warnings = [];
            const timestamp = new Date().toISOString();

            // ── Shape checks (plan row 1-12, B26/B27/X36): things students or Full Edit can't use.
            //    Warnings only; the guide is imported as written. ──
            if (Array.isArray(guide.assessmentQuestions)) {
                guide.assessmentQuestions.forEach((q, i) => {
                    if (typeof q === 'string') {
                        warnings.push(`Assessment question ${i + 1} is plain text, so students would see no question. Each question needs "question" and "optionA"–"optionD".`);
                    } else if (q && Array.isArray(q.options)) {
                        warnings.push(`Assessment question ${i + 1} lists its choices in "options", so students would see empty choices. Use "optionA"–"optionD".`);
                    }
                });
            } else if (guide.assessmentQuestions != null) {
                warnings.push('"assessmentQuestions" is not a list, so students would see no questions.');
            }
            for (const field of ['constraints', 'deliverables']) {
                const v = guide.contractBrief ? guide.contractBrief[field] : null;
                if (v != null && !Array.isArray(v)) {
                    warnings.push(`"contractBrief.${field}" is not a list. Full Edit will show it as a single item.`);
                }
            }

            // ── Step 2: Resolve skill names → skill IDs ──
            // Only visible skills can be linked. An old name that belongs to a retired or merged-away
            // skill gets a warning naming what happened to it, so the guide is fixed (P16 C3).
            // s700: curly quotes match straight ones (foldQuotes); otherwise names match as before, capitals
            // ignored and nothing trimmed. Every name that isn't linked is listed in the import summary.
            const skillKey = n => foldQuotes(n).toLowerCase();
            const droppedSkills = new Set();
            const allSkills = await db.skills.toArray();
            const skillNameMap = new Map(allSkills.filter(s => !isSkillHidden(s)).map(s => [skillKey(s.name), s]));
            const hiddenSkillNameMap = new Map(allSkills.filter(isSkillHidden).map(s => [skillKey(s.name), s]));
            const skillByIdForWarn = new Map(allSkills.map(s => [s.id, s]));
            const skillMissingWarning = (name, where) => {
                droppedSkills.add(String(name));
                const hidden = hiddenSkillNameMap.get(skillKey(name));
                const prefix = where ? `${where}: ` : '';
                if (hidden) {
                    const when = hidden.deletedAt || hidden.retiredAt;
                    const on = when ? ` on ${new Date(when).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })}` : '';
                    if (hidden.mergedInto) {
                        const target = skillByIdForWarn.get(hidden.mergedInto);
                        return `${prefix}'${name}' was merged into '${target ? target.name : 'another skill'}'${on} — update the guide (not linked)`;
                    }
                    return `${prefix}'${name}' was retired${on} — update the guide (not linked)`;
                }
                return `${prefix}skill not found: "${name}"`;
            };

            const resolvedSkillIds = []; // For activitySkills junction records
            const resolvedSkillsAssessed = []; // For activity.skillsAssessed (with level descriptors)

            if (guide.skillsAssessed && Array.isArray(guide.skillsAssessed)) {
                for (const sa of guide.skillsAssessed) {
                    const match = skillNameMap.get(skillKey(sa.skillName));
                    if (match) {
                        resolvedSkillIds.push(match.id);
                        // levelDescriptors keys in any capitals (i176), stored under the names the grading
                        // tab and checkpoint page read: Beginning, Developing, Proficient, Advanced
                        const levels = this.contractLevelLines(sa.levelDescriptors, `Skill "${sa.skillName}"`, warnings);
                        resolvedSkillsAssessed.push({
                            skillName: sa.skillName,
                            skillId: match.id,
                            checkpoints: sa.checkpoints || [],
                            levels: levels
                        });
                    } else {
                        const w = skillMissingWarning(sa.skillName, '');
                        warnings.push(w.startsWith('skill not found') ? `Skill not found: "${sa.skillName}"` : w);
                    }
                }
            }

            // ── Step 3: Resolve equipment names → tool IDs ──
            const allTools = await db.inventory.toArray();
            const toolNameMap = new Map(allTools.map(t => [foldQuotes(t.name).toLowerCase(), t]));   // s700: curly quotes match

            // s700: each required tool is checked against the equipment list (Inventory, the names E4 supplies),
            // the way the Hub finds a tool's location (name trimmed, any capitals). Warnings only.
            if (Array.isArray(guide.requiredTools)) {
                const hubKey = n => String(n || '').toLowerCase().trim();
                const invByHubKey = new Set(allTools.map(t => hubKey(t.name)));
                const invByLibraryKey = new Map(allTools.filter(t => !t.deletedAt).map(t => [libraryKey(t.name), t]));
                guide.requiredTools.forEach((tool, i) => {
                    if (typeof tool === 'string') {
                        warnings.push(`Required tool ${i + 1} ("${tool}") is plain text, so students would see a blank tool. Each tool needs "name" (and "quantity").`);
                        return;
                    }
                    const name = tool && typeof tool.name === 'string' ? tool.name : '';
                    if (!name.trim() || invByHubKey.has(hubKey(name))) return;
                    const near = invByLibraryKey.get(libraryKey(name));
                    warnings.push(`Tool not in the equipment list: "${name}". Students will see its location as "Unknown".`
                        + (near ? ` Inventory has "${near.name}": use that spelling.` : ' Use the name as it is in Inventory, or add the item there.'));
                });
            }

            const resolvedCertsRequired = [];
            if (guide.certificationsRequired && Array.isArray(guide.certificationsRequired)) {
                for (const certName of guide.certificationsRequired) {
                    const match = toolNameMap.get(foldQuotes(certName).toLowerCase());
                    if (match) {
                        resolvedCertsRequired.push({ name: certName, toolId: match.id });
                    } else {
                        warnings.push(`Equipment not found for certification: "${certName}"`);
                        resolvedCertsRequired.push({ name: certName, toolId: null });
                    }
                }
            }

            const resolvedCertsAvailable = [];
            if (guide.certificationsAvailable && Array.isArray(guide.certificationsAvailable)) {
                for (const certName of guide.certificationsAvailable) {
                    const match = toolNameMap.get(foldQuotes(certName).toLowerCase());
                    if (match) {
                        resolvedCertsAvailable.push({ name: certName, toolId: match.id });
                    } else {
                        warnings.push(`Equipment not found for certification: "${certName}"`);
                        resolvedCertsAvailable.push({ name: certName, toolId: null });
                    }
                }
            }

            // ── Step 4: Resolve WebXam codes → standard IDs ──
            const allStandards = await db.standards.toArray();
            const standardCodeMap = new Map(allStandards.map(s => [s.code, s]));

            const resolvedStandardIds = [];
            if (guide.webxamCoverage && Array.isArray(guide.webxamCoverage)) {
                for (const code of guide.webxamCoverage) {
                    const match = standardCodeMap.get(code);
                    if (match) {
                        resolvedStandardIds.push(match.id);
                    } else {
                        warnings.push(`WebXam standard not found: "${code}"`);
                    }
                }
            }

            // ── Step 4b (i422): each checkpoint's own level lines per skill (teacher-only) ──
            // skillLevelDescriptors [{ skillName, levelDescriptors }] → skillLevels [{ skillId, skillName, levels }],
            // names matched as skillsAssessed's are (visible skills, capitals ignored). Levels are stored in
            // B, D, P, A order; an entry with no line is left out. A checkpoint without the key gets [] on
            // import: the guide is the source (the confirm below asks before lines are removed).
            const resolvedCpSkillLevels = (Array.isArray(guide.checkpoints) ? guide.checkpoints : []).map(cp => {
                const where = `Checkpoint "${cp.title}"`;
                const list = [];
                for (const entry of cp.skillLevelDescriptors || []) {
                    const match = skillNameMap.get(skillKey(entry.skillName));
                    if (!match) {
                        const w = skillMissingWarning(entry.skillName, where);
                        warnings.push(w.endsWith('(not linked)') ? w.replace(/\(not linked\)$/, '(its level lines were not imported)') : `${w} (its level lines were not imported)`);
                        continue;
                    }
                    const given = this.contractLevelLines(entry.levelDescriptors, `${where}, skill "${entry.skillName}"`, warnings);
                    const levels = {};
                    for (const level of LEVEL_LINE_ORDER) if (given[level] !== undefined) levels[level] = given[level];
                    const stored = { skillId: match.id, skillName: entry.skillName, levels };
                    const prior = list.findIndex(e => e.skillId === match.id);
                    if (prior !== -1) {
                        warnings.push(`${where}: level lines for "${entry.skillName}" are given twice; the last ones are kept.`);
                        list[prior] = stored;
                    } else list.push(stored);
                }
                const kept = list.filter(e => hasLevelLines(e.levels));
                // Her point 1: lines for a skill this checkpoint doesn't rate are kept, never dropped silently.
                // "Rates" = its resolved skillsAssessable, exactly the skills Mark Checkpoints lists.
                const rated = new Set((cp.skillsAssessable || []).map(n => skillNameMap.get(skillKey(n))).filter(Boolean).map(s => s.id));
                for (const e of kept) {
                    if (!rated.has(e.skillId)) warnings.push(`${where}: level lines for "${e.skillName}" are saved, but this checkpoint doesn't rate that skill, so they won't show until "${e.skillName}" is added to its skillsAssessable.`);
                }
                return kept;
            });

            // Her point 3: a re-import that would remove a checkpoint's level lines asks first. Each stored
            // checkpoint is compared with the guide checkpoint it is matched to (s710: by stored id, else by
            // position); changed text isn't a removal. Removed checkpoints are i313's and s710's (above). A new
            // assignment never asks.
            let removedLinesNote = null;
            if (Array.isArray(guide.checkpoints)) {
                const target = excludeDeleted(await db.activities.toArray()).find(a =>
                    typeof a.contractCode === 'string' && a.contractCode.toLowerCase() === guide.contractCode.toLowerCase());
                const storedCps = target ? (await db.checkpoints.where('activityId').equals(target.id).toArray())
                    .sort((a, b) => (a.number || 0) - (b.number || 0)) : [];
                const losing = [];
                // s710: each stored checkpoint is compared with the guide checkpoint it is matched to
                const { pairs } = this.checkpointPairs(guide.checkpoints, storedCps);
                pairs.forEach((j, i) => {
                    if (j === null) return;
                    const old = storedCps[j];
                    const next = resolvedCpSkillLevels[i];
                    const loses = (Array.isArray(old.skillLevels) ? old.skillLevels : []).some(e => e && hasLevelLines(e.levels)
                        && !next.some(n => n.skillId === e.skillId && hasLevelLines(n.levels)));
                    if (loses) losing.push(old.number || j + 1);
                });
                losing.sort((a, b) => a - b);
                if (losing.length) {
                    const nums = losing.length > 10 ? `${losing.slice(0, 10).join(', ')} and ${losing.length - 10} more` : losing.join(', ');
                    const which = `${losing.length} checkpoint${losing.length === 1 ? '' : 's'} (${nums})`;
                    if (!confirm(`Re-importing ${guide.contractCode} will remove checkpoint level lines from ${which}, because the guide doesn't include them. Import anyway?`)) {
                        if (warningsBox) {
                            warningsBox.innerHTML = `<div class="import-contract-cancelled" style="padding: var(--space-sm) var(--space-base); border: 1px solid var(--color-border); border-radius: var(--radius-md);">
                                <strong>Nothing was imported.</strong> ${escapeHtml(guide.contractCode)} keeps its checkpoint level lines on ${escapeHtml(which)}.
                            </div>`;
                        }
                        ui.showToast(`Nothing was imported. ${guide.contractCode} keeps its checkpoint level lines.`, 'info', 8000);
                        return;
                    }
                    removedLinesNote = `checkpoint level lines removed from ${which}, because the guide doesn't include them`;
                }
            }

            // s1010 (i071): skills added in Full Edit that the guide doesn't list stay (links and descriptors)
            for (const e of await this.skillsAddedInAppToKeep(guide, resolvedSkillIds)) {
                resolvedSkillIds.push(e.skillId);
                resolvedSkillsAssessed.push(e);
                warnings.push(`Kept the skill "${e.skillName}": it was added in the app (Full Edit) and the guide doesn't list it. Untick it in Full Edit to remove it.`);
            }

            // ── Step 5: Build activity data object ──
            const builtName = pages.settings.importedActivityName(guide);
            const activityData = {
                name: builtName,   // s1040: one title format (importedActivityName)
                description: guide.contractBrief?.problemStatement || '',
                status: 'active',
                activityType: guide.activityType || 'Contract',
                phase: guide.phase || null,
                scaffoldingLevel: guide.scaffoldingLevel || null,
                classPeriods: guide.classPeriods || null,
                unit: guide.unit || null,
                lesson: guide.lesson || null,
                contractCode: guide.contractCode,
                contractBrief: guide.contractBrief || null,
                learningGoals: guide.learningGoals || [],
                fusionGoals: guide.fusionGoals || [],
                requiredTools: guide.requiredTools || [],
                requiredMaterials: guide.requiredMaterials || [],
                resourceLinks: guide.resourceLinks || [],
                slidesUrl: guide.slidesUrl || null,
                getReadyTime: guide.getReadyTime || null,
                getReadyTasks: guide.getReadyTasks || [],
                getReadyRoleTasks: guide.getReadyRoleTasks || null,
                instructionSteps: (guide.instructionSteps && guide.instructionSteps.length > 0)
                    ? guide.instructionSteps
                    : pages.settings.generateInstructionSteps(guide),
                conclusionQuestions: guide.conclusionQuestions || [],
                conclusionSubmissionMethod: guide.conclusionSubmissionMethod || null,
                assessmentQuestions: guide.assessmentQuestions || [],
                documentationChecklist: guide.documentationChecklist || [],
                appendixItems: guide.appendixItems || [],
                certificationsRequired: resolvedCertsRequired,
                certificationsAvailable: resolvedCertsAvailable,
                portfolioPrompts: guide.portfolioPrompts || [],
                pacingMilestones: guide.pacingMilestones || null,
                webxamCoverage: guide.webxamCoverage || [],
                skillsAssessed: resolvedSkillsAssessed,
                // i388: which guide this is and when it was imported (teacher-only; never in the Hub payload).
                // Written on every import, a re-import too: a guide with no version clears the stored one,
                // so the tag never names a version that isn't the one imported (unlike i174's left-out keys).
                guideVersion: (guide.guideVersion != null && String(guide.guideVersion).trim()) ? String(guide.guideVersion).trim() : null,
                importedAt: timestamp,
                updatedAt: timestamp,
            };
            // i174: which guide key each stored field comes from. On an update, a field whose key
            // is absent from the guide keeps its stored value; a key that's present, even empty,
            // is written (so an empty value clears the field).
            const has = key => Object.prototype.hasOwnProperty.call(guide, key);
            const FIELD_KEYS = this.CONTRACT_FIELD_KEYS;

            // i375: blank target dates are filled from the day plan and the school calendar
            const niDays = await getActiveNonInstructionalDays();
            const planFill = { filled: 0, unmatched: [], noStart: false, underway: 0, list: [], afterEnd: [], end: null };
            const planToday = getTodayString();

            // ── Steps 6–9 in one transaction: an error part-way leaves nothing half-written ──
            let activityId, existingMatch, checkpointCount = 0;
            await db.transaction('rw', [db.activities, db.checkpoints, db.checkpointCompletions, db.activitySkills, db.activityStandards, db.activityLog], async () => {
                // ── Step 6: Detect existing activity or create new ──
                const existingActivities = excludeDeleted(await db.activities.toArray());
                existingMatch = existingActivities.find(a =>
                    typeof a.contractCode === 'string' && a.contractCode.toLowerCase() === guide.contractCode.toLowerCase()
                );

                if (existingMatch) {
                    // Update existing — preserve class, dates, scoring, status and other manual settings
                    activityId = existingMatch.id;
                    delete activityData.status;   // i174: an update never changes the status
                    // Preserve a manually renamed activity — the name is the Hub Sheet tab name.
                    if (existingMatch.name) {
                        delete activityData.name;
                    }
                    for (const [field, key] of Object.entries(FIELD_KEYS)) {
                        if (!has(key)) delete activityData[field];
                    }
                    // Steps: left out → keep the stored steps (a draft is made only if there are none);
                    // an empty list → a fresh draft from the checkpoints.
                    if (!has('instructionSteps')) {
                        if ((existingMatch.instructionSteps || []).length > 0) delete activityData.instructionSteps;
                        else activityData.instructionSteps = pages.settings.generateInstructionSteps(guide);
                    }
                    await db.activities.update(activityId, activityData);
                    await logAction('update', 'activity', activityId, `Contract guide import: updated ${guide.contractCode}`);
                } else {
                    // Create new — teacher sets class and dates manually afterward
                    activityData.startDate = getTodayString();
                    activityData.endDate = getTodayString();
                    activityData.classId = null;
                    activityData.createdAt = timestamp;
                    activityId = await db.activities.add(activityData);
                    await logAction('create', 'activity', activityId, `Contract guide import: created ${guide.contractCode}`);
                }

                // ── Step 7: Create/update checkpoints ──
                    const checkpointIdMap = {}; // Maps "C1-CP1" → database ID for portfolioPrompt linking

                if (guide.checkpoints && Array.isArray(guide.checkpoints)) {
                    // s710: match by the id the last import stored, else by position (checkpointPairs), and
                    // update in place so checkpoint IDs, and the completion records pointing at them, survive
                    // the import.
                    const existingCps = (await db.checkpoints.where('activityId').equals(activityId).toArray())
                        .sort((a, b) => (a.number || 0) - (b.number || 0));
                    const cpMatch = pages.settings.checkpointPairs(guide.checkpoints, existingCps);
                    const storedFor = i => (cpMatch.pairs[i] === null ? null : existingCps[cpMatch.pairs[i]]);

                    // i375: a checkpoint left with no target date gets one from the day plan, counted in
                    // school days from the assignment's start date. Only blanks: a date set in the app or
                    // in the guide is never changed, and a date the guide clears (#35) stays cleared. A new
                    // assignment's start date is only today's placeholder, so a first import fills nothing.
                    // The plan is the steps the assignment keeps after this import: the guide's, or on a
                    // re-import that leaves them out, the stored ones (a generated draft has no endOfDay).
                    const planSteps = activityData.instructionSteps !== undefined ? activityData.instructionSteps
                        : (existingMatch ? existingMatch.instructionSteps : null);
                    const planDays = pages.settings.contractPlanDays(planSteps, guide.checkpoints.length);
                    const planStart = existingMatch ? existingMatch.startDate : null;
                    // A re-import of a contract already under way fills nothing for a checkpoint whose computed
                    // date is before today, or that already has a completion: a date there could turn on-time
                    // completions late and open its skills sooner. Each filled date is listed in the summary,
                    // because students see it ("Target: <date>") after a Hub sync; one after the end date is warned.
                    const planEnd = existingMatch && existingMatch.endDate ? String(existingMatch.endDate).slice(0, 10) : null;
                    planFill.end = planEnd;
                    const fillFromPlan = async (i, cpData, storedDate, storedId) => {
                        if (!planDays || storedDate) return;
                        const after = Object.prototype.hasOwnProperty.call(cpData, 'suggestedDate') ? cpData.suggestedDate : storedDate;
                        if (after) return;
                        if (!planStart) { planFill.noStart = true; return; }
                        const label = guide.checkpoints[i].number || i + 1;
                        const date = planDays[i] ? nthSchoolDayDate(planStart, planDays[i], niDays) : null;
                        if (!date) { planFill.unmatched.push(label); return; }
                        const done = storedId != null && (await db.checkpointCompletions.where('checkpointId').equals(storedId).toArray())
                            .some(c => c && !c.deletedAt && c.completed);
                        if (date < planToday || done) { planFill.underway++; return; }
                        cpData.suggestedDate = date;
                        planFill.filled++;
                        planFill.list.push({ label, date });
                        if (planEnd && date > planEnd) planFill.afterEnd.push({ label, date });
                    };

                    for (let i = 0; i < guide.checkpoints.length; i++) {
                        const cp = guide.checkpoints[i];
                        // Resolve skillsAssessable names → IDs
                        const resolvedAssessable = [];
                        if (cp.skillsAssessable && Array.isArray(cp.skillsAssessable)) {
                            for (const skillName of cp.skillsAssessable) {
                                const match = skillNameMap.get(skillKey(skillName));
                                if (match) {
                                    resolvedAssessable.push(match.id);
                                } else {
                                    warnings.push(skillMissingWarning(skillName, `Checkpoint "${cp.title}"`));
                                }
                            }
                        }

                        // Resolve certificationDemos names → IDs
                        const resolvedCertDemos = [];
                        if (cp.certificationDemos && Array.isArray(cp.certificationDemos)) {
                            for (const certName of cp.certificationDemos) {
                                const match = toolNameMap.get(foldQuotes(certName).toLowerCase());
                                if (match) {
                                    resolvedCertDemos.push(match.id);
                                } else {
                                    warnings.push(`Checkpoint "${cp.title}": equipment not found: "${certName}"`);
                                }
                            }
                        }

                        const cpData = {
                            activityId,
                            number: cp.number,
                            title: cp.title || '',
                            description: cp.description || '',
                            suggestedDate: cp.suggestedDate || null,
                            milestone: cp.milestone || '',
                            lookFor: cp.lookFor || '',
                            afterStep: (cp.afterStep === 0 || cp.afterStep) ? cp.afterStep : null,
                            // i313: the guide's own id for the checkpoint, so a later re-import can tell
                            // a renamed checkpoint from a different one in the same place
                            guideCheckpointId: (cp.id === 0 || cp.id) ? String(cp.id) : null,
                            skillsAssessable: resolvedAssessable,
                            // i422: this checkpoint's own level lines per skill (teacher-only; not indexed)
                            skillLevels: resolvedCpSkillLevels[i] || [],
                            certificationDemos: resolvedCertDemos,
                            questions: (cp.questions || []).map(q => ({
                                question: q.question || '',
                                expectedResponse: q.expectedResponse || ''
                            })),
                            createdAt: timestamp,
                            updatedAt: timestamp,
                        };

                        // i434 (B09): the recap lists ride the checkpoint record (teacher-only; not indexed). A
                        // checkpoint without them gets no new key; on an update, a guide without them clears them.
                        const recap = {};
                        for (const field of Object.keys(pages.settings.RECAP_FIELDS)) {
                            recap[field] = pages.settings.contractRecapLines(cp[field], `Checkpoint ${cp.number || i + 1}`, field, warnings);
                            if (recap[field]) cpData[field] = recap[field];
                        }

                        let newCpId;
                        const stored = storedFor(i);
                        if (stored) {
                            for (const field of Object.keys(pages.settings.RECAP_FIELDS)) {
                                if (!recap[field] && field in stored) cpData[field] = undefined;   // Dexie's update removes the key
                            }
                            newCpId = stored.id;
                            delete cpData.createdAt;   // keep the original creation timestamp
                            // #35's update rule for target dates: a guide that leaves suggestedDate out keeps the
                            // date set in the app (Full Edit); a guide that has the key, even empty, writes it.
                            if (!Object.prototype.hasOwnProperty.call(cp, 'suggestedDate')) delete cpData.suggestedDate;
                            await fillFromPlan(i, cpData, stored.suggestedDate, stored.id);
                            await db.checkpoints.update(newCpId, cpData);
                        } else {
                            await fillFromPlan(i, cpData, null, null);
                            newCpId = await db.checkpoints.add(cpData);
                        }
                        checkpointCount++;

                        // Map the JSON checkpoint ID to the database ID
                        if (cp.id) {
                            checkpointIdMap[cp.id] = newCpId;
                        }
                        checkpointIdMap[cp.number] = newCpId;
                    }

                    // Remove checkpoints the new guide no longer defines, and their completions (one with
                    // completions was refused before the import; the confirm above asked first).
                    // s710 fix (R4): completions are never deleted here. One that arrived after the check above
                    // (a Drive pull during the question) fails the import, and the transaction writes nothing.
                    for (const x of cpMatch.removed) {
                        const stale = existingCps[x];
                        const staleCompletions = await db.checkpointCompletions
                            .where('checkpointId').equals(stale.id).toArray();
                        if (staleCompletions.length > 0) {
                            const n = staleCompletions.length;
                            throw new Error(`checkpoint ${stale.number || x + 1} ("${stale.title || 'untitled'}") got ${n} completion record${n === 1 ? '' : 's'} while the import was running, so nothing was imported. Import again to see what would change.`);
                        }
                        await db.checkpoints.delete(stale.id);
                    }
                }

                // ── Step 8: activitySkills junction records (only when the guide lists skills, or it's new) ──
                if (!existingMatch || has('skillsAssessed')) {
                    const existingSkillLinks = await db.activitySkills.where('activityId').equals(activityId).toArray();
                    for (const link of existingSkillLinks) {
                        await db.activitySkills.delete(link.id);
                    }
                    for (const skillId of resolvedSkillIds) {
                        await db.activitySkills.add({ activityId, skillId, updatedAt: timestamp });
                    }
                }

                // ── Step 9: activityStandards junction records (only when the guide lists standards, or it's new) ──
                if (!existingMatch || has('webxamCoverage')) {
                    const existingStdLinks = await db.activityStandards.where('activityId').equals(activityId).toArray();
                    for (const link of existingStdLinks) {
                        await db.activityStandards.delete(link.id);
                    }
                    for (const standardId of resolvedStandardIds) {
                        await db.activityStandards.add({ activityId, standardId, updatedAt: timestamp });
                    }
                }
            });

            // ── Step 10: Mark dirty & report results ──
            driveSync.markDirty();
            behindList.pushMissingPlan('assignment-save');   // i435: quiet; the save never waits for it

            // Build summary
            const parts = [
                `Imported Contract ${guide.contractCode}`,
                existingMatch ? '(updated existing)' : `(created new, named "${builtName}")`,
                `${checkpointCount} checkpoints`,
                `${resolvedSkillIds.length} skills linked`,
                `${resolvedCertsRequired.length + resolvedCertsAvailable.length} certifications`,
                `${resolvedStandardIds.length} standards linked`,
            ];
            const planDay = d => { const p = String(d).split('-'); return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
            const planFilledText = planFill.list.map(x => `CP ${x.label} → ${planDay(x.date)}`).join(', ');
            if (planFill.filled) parts.push(`${planFill.filled} target date${planFill.filled === 1 ? '' : 's'} filled from the day plan (${planFilledText})`);
            if (planFill.underway) parts.push(`${planFill.underway} checkpoint${planFill.underway === 1 ? '' : 's'} left blank: contract already under way`);
            for (const x of planFill.afterEnd) {
                warnings.push(`CP ${x.label} → ${planDay(x.date)} is after the assignment's end date (${planDay(planFill.end)}). Check the day plan or the dates before you sync.`);
            }
            if (planFill.unmatched.length) {
                parts.push(`${planFill.unmatched.length} checkpoint${planFill.unmatched.length === 1 ? '' : 's'} with no day in the plan (left blank)`);
                warnings.push(`Checkpoint${planFill.unmatched.length === 1 ? '' : 's'} ${planFill.unmatched.join(', ')}: the day plan has no "checkpoint" step for ${planFill.unmatched.length === 1 ? 'it' : 'them'} (the n-th checkpoint step is checkpoint n's), so the target date was left blank.`);
            }
            if (planFill.noStart) parts.push('target dates not filled: set the start date, then import again to fill them from the day plan');
            if (cpChangeNote) parts.push(cpChangeNote);
            if (removedLinesNote) parts.push(removedLinesNote);
            // s1040: a re-import never renames (the name is the Hub tab name); say when the guide would name it otherwise
            if (existingMatch && existingMatch.name && existingMatch.name !== builtName) {
                parts.push(`Name kept: ${existingMatch.name} (this guide would name it ${builtName}). Assignments are renamed only after the Hub keys tabs by id`);
            }
            // s700: skill names that weren't linked, in the summary and the activity log, not only the warnings
            if (droppedSkills.size) {
                const names = [...droppedSkills].map(n => `"${n}"`);
                const listed = names.length > 10 ? `${names.slice(0, 10).join(', ')} and ${names.length - 10} more` : names.join(', ');
                const text = `${droppedSkills.size} skill name${droppedSkills.size === 1 ? '' : 's'} not linked (${listed})`;
                parts.push(text);
                await logAction('import', 'activity', activityId, `Contract guide import ${guide.contractCode}: ${text}`);
            }
            // i388: the version imported, and that students don't have it until a Hub sync
            parts.push((activityData.guideVersion ? `guide ${activityData.guideVersion}` : 'no guide version in the file') + ', not synced to students yet');

            // Clear the textarea
            const textarea = document.getElementById('import-contract-json');
            if (textarea) textarea.value = '';

            // Show results
            ui.showToast(parts.join(' · '), 'success', 8000);

            if (warnings.length > 0) {
                console.warn('Contract guide import warnings:', warnings);
                // Listed on screen under the import box (the iPad has no console), plan row 1-12
                if (warningsBox) {
                    warningsBox.innerHTML = `<div style="padding: var(--space-sm) var(--space-base); border: 1px solid var(--color-warning); border-radius: var(--radius-md);">
                        <strong>${warnings.length} warning${warnings.length === 1 ? '' : 's'} for ${escapeHtml(guide.contractCode)}:</strong>
                        <ul class="import-contract-warning-list" style="margin: var(--space-xs) 0 0; padding-left: 1.2em;">${warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>
                    </div>`;
                }
                setTimeout(() => {
                    ui.showToast(`${warnings.length} warning(s), listed under the import box.`, 'warning', 8000);
                }, 1500);
            }

            console.log('Contract guide import complete:', {
                activityId,
                contractCode: guide.contractCode,
                checkpoints: checkpointCount,
                skills: resolvedSkillIds.length,
                certifications: resolvedCertsRequired.length + resolvedCertsAvailable.length,
                standards: resolvedStandardIds.length,
                warnings,
            });

        } catch (error) {
            console.error('Contract guide import error:', error);
            ui.showToast('Import failed: ' + error.message, 'error');
        }
    },
};

// Beta B24: links elsewhere that open one Settings section (data-settings-go)
pages.settings.wireGoLinks();
