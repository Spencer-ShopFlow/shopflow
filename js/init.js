// Helper to switch to detail view and pass the ID
function viewStudent(id) {
    router.navigate('student-detail', id);
}

document.addEventListener('DOMContentLoaded', async () => {

    // ============================================
    // EVENT LISTENERS
    // ============================================

    // 3-15: busy buttons, no form submits on Enter, unsaved-changes questions
    guards.init();

    // Navigation clicks
    document.querySelectorAll('.sidebar__nav-item a').forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const page = e.target.closest('a').dataset.page;
            state.updateCurrentPage(page);
            closeSidebar();
        });
    });

    // Sidebar toggle (mobile)
    document.getElementById('sidebar-toggle')?.addEventListener('click', () => {
        const sidebar = document.getElementById('sidebar');
        const overlay = document.getElementById('sidebar-overlay');
        sidebar.classList.toggle('sidebar--open');
        overlay.classList.toggle('sidebar-overlay--visible');
    });

    window.closeSidebar = function() {
        const sidebar = document.getElementById('sidebar');
        const overlay = document.getElementById('sidebar-overlay');
        sidebar.classList.remove('sidebar--open');
        overlay.classList.remove('sidebar-overlay--visible');
    };

    // Global search
    document.getElementById('global-search')?.addEventListener('input', (e) => {
        globalSearch.run(e.target.value);
    });

    document.getElementById('global-search')?.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') globalSearch.close();
    });

    // Close topmost modal on Escape key
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const openModals = document.querySelectorAll('.modal-backdrop:not(.hidden)');
            if (openModals.length > 0) {
                const topModal = openModals[openModals.length - 1];
                guards.requestHideModal(topModal.id);   // 3-15: asks first if something was changed
            }
        }
    });

    // Trap Tab key inside open modals (WCAG focus management)
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return;
        const openModal = document.querySelector('.modal-backdrop:not(.hidden)');
        if (!openModal) return;

        const focusable = openModal.querySelectorAll(
            'button:not([disabled]), [href], input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;

        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    });

    // Quick action buttons
    document.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const action = e.target.dataset.action;
            switch(action) {
                case 'take-attendance':
                    router.navigate('attendance');
                    break;
                case 'mark-checkpoints':
                    state.updateCurrentPage('checkpoint');
                    break;
                case 'add-note':
                    ui.showModal('modal-note');
                    break;
                case 'check-inventory':
                    router.navigate('inventory');
                    break;
                case 'end-class':
                    modals.showEndClass();
                    break;
                case 'check-all-submissions':
                    pages.dashboard.checkAllFormSubmissions(e.target);
                    break;
                default:
                    console.log('Action not yet implemented:', action);
            }
        });
    });

    // Modal close buttons
    document.querySelectorAll('.modal__close').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const modal = e.target.closest('.modal-backdrop');
            guards.requestHideModal(modal.id);   // 3-15: asks first if something was changed
        });
    });

    // Activity filter buttons
    document.querySelectorAll('.activity-filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const filter = e.target.dataset.filter;
            pages.activities.setFilter(filter);
        });
    });

    // ============================================
    // APP START
    // ============================================

    // 1-16 (s390): nothing but the PIN screen shows until pinLock starts (index.html, html.pin-pending).
    // The PIN screen starts even if a step before it fails, so the app never stays blank.
    // i419 (b101): a step that fails here used to skip the automatic backup check too, with no
    // message, and the one-minute backup timer below was never started. The error is now held
    // while the PIN screen starts and the backup check runs, then thrown as before.
    let startupError = null;
    try {
        // Load configurable flex period name
        const flexSetting = await db.settings.get('flex-period-name');
        if (flexSetting && flexSetting.value) {
            state.flexPeriodName = flexSetting.value;
        }
        // Update all static HTML elements that display the flex period name
        document.querySelectorAll('[data-flex-label]').forEach(el => {
            el.textContent = state.flexPeriodName;
        });

        await initializePeriodYearMap();
        await migrateLastExportTimestamp();
        await requestStoragePersistence();
    } catch (err) {
        console.error('Start-up step failed:', err);
        startupError = err;
    }
    try {
        await pinLock.init();
    } catch (err) {
        console.error('PIN lock failed to start:', err);
        if (!startupError) startupError = err;
    }
    // i419 (b101, b102): the backup check runs after the PIN screen is up, whatever failed above.
    // checkSafely never throws. A failure is stored and shown on the dashboard, because the PIN
    // screen can cover the toast.
    await autoBackup.checkSafely();
    // i412: the noon and 4 PM auto-backups also run while the app stays open. Until now
    // runIfDue ran only when the page loaded, so a page opened before noon and left open
    // all day made none. Each slot is checked at most once a day here, because runIfDue
    // reads every stored snapshot.
    const autoBackupChecked = {};
    let autoBackupBusy = false;
    setInterval(async () => {
        const hour = new Date().getHours();
        const slot = hour >= 16 ? '4pm' : (hour >= 12 ? 'noon' : null);
        if (!slot || autoBackupBusy) return;
        const key = getTodayString() + ' ' + slot;
        if (autoBackupChecked[key]) return;
        autoBackupBusy = true;
        try {
            await autoBackup.checkSafely();
        } finally {
            autoBackupChecked[key] = true;
            autoBackupBusy = false;
        }
    }, 60 * 1000);
    if (startupError) throw startupError;   // i419: the rest of start-up stops where it did before
    await exportReminder.check();
    await deletionLog.start();   // s620: deletions left from a close go on the list before the pull
    driveSyncPull.checkOnLoad();
    router.navigate('dashboard');

    getActiveSchoolYear().then(year => {
        const el = document.getElementById('header-school-year');
        if (el) el.textContent = `School year ${year}`;
    });
});

// Offline/online indicator
function updateOfflineBar() {
    const bar = document.getElementById('offline-bar');
    if (bar) {
        bar.classList.toggle('hidden', navigator.onLine);
    }
}
window.addEventListener('online', updateOfflineBar);
window.addEventListener('offline', updateOfflineBar);
updateOfflineBar();
