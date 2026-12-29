// ============================================
// Building blocks (Beta B06, item i581): the header's menu button and "where you are" label.
// The label names the page that is showing. No inline handlers. (Beta B10: the menu button opens the
// menu sheet, wired in js/ui/menu.js.)
// ============================================
const headerBlocks = {
    PLACES: {
        'dashboard': 'Home', 'students': 'Students', 'student-detail': 'Students · Student',
        'attendance': 'Attendance', 'teams': 'Teams', 'team-detail': 'Teams · Team',
        'activities': 'Assignments', 'activity-detail': 'Assignments · Assignment', 'activity-edit': 'Assignments · Full Edit',
        'checkpoint': 'Checkpoints', 'inventory': 'Inventory', 'calendar': 'Calendar', 'tasks': 'Tasks',
        'progress': 'Progress', 'skills': 'Skills', 'settings': 'Settings', 'course': 'Courses'
    },
    update: function() {
        const label = document.getElementById('header-where');
        if (!label) return;
        const shown = document.querySelector('main .page:not(.hidden), .page:not(.hidden)');
        const id = shown ? shown.id.replace(/^page-/, '') : '';
        label.textContent = this.PLACES[id] || '';
    },
    init: function() {
        const watch = new MutationObserver(() => { this.update(); if (typeof syncPill !== 'undefined') syncPill.render(); });
        document.querySelectorAll('.page').forEach(p => watch.observe(p, { attributes: true, attributeFilter: ['class'] }));
        this.update();
    }
};

// ============================================
// The header's sync pill (META's D2): the dashboard sync line's own state (the same words and
// kinds, the sync-dot when synced), on every page. A display, not a control: no tap behaviour.
// ============================================
const syncPill = {
    render: function() {
        const pill = document.getElementById('header-sync-pill');
        if (!pill || typeof pages === 'undefined' || !pages.dashboard || !pages.dashboard.syncLineState) return;
        const st = pages.dashboard.syncLineState();
        pill.dataset.kind = st.kind;
        pill.setAttribute('aria-label', st.text);
        pill.title = st.text;
        pill.textContent = '';
        if (st.kind === 'ok') {
            const dot = document.createElement('span');
            dot.className = 'sync-pill__dot';
            dot.setAttribute('aria-hidden', 'true');
            pill.appendChild(dot);
        }
        const text = document.createElement('span');
        text.className = 'sync-pill__text';
        // Beta B10 v2 (fix 2): short words that read whole at 820 px; the full words are its label and title
        text.textContent = this.shortText(st);
        pill.appendChild(text);
        // Beta B10 v2 (fix 8): one sync display only. Home's sync line is folded into this pill, so after a
        // failure the pill is the retry the line was (a button by role, tap or Enter); otherwise a display.
        const retry = st.kind === 'failed';
        if (retry) { pill.setAttribute('role', 'button'); pill.tabIndex = 0; } else { pill.setAttribute('role', 'status'); pill.removeAttribute('tabindex'); }
    },
    shortText: function(st) {
        if (st.kind === 'off') return 'Sync off';
        if (st.kind === 'failed') return st.text.replace(/^Last synced /, 'Synced ').replace(/ · tap to retry$/, ' · Retry');
        return st.text.replace(/ from (iPad|PC)$/, '');
    },
    retry: function() {
        if (typeof pages === 'undefined' || !pages.dashboard || pages.dashboard.syncLineState().kind !== 'failed') return;
        pages.dashboard.syncLineRetry();
    },
    init: function() {
        if (typeof pages !== 'undefined' && pages.dashboard && typeof pages.dashboard.renderSyncLine === 'function' && !pages.dashboard.renderSyncLine.__pill) {
            const orig = pages.dashboard.renderSyncLine;
            pages.dashboard.renderSyncLine = function() { const r = orig.apply(this, arguments); syncPill.render(); return r; };
            pages.dashboard.renderSyncLine.__pill = true;
        }
        window.addEventListener('storage', () => this.render());
        const pill = document.getElementById('header-sync-pill');
        if (pill) {
            pill.addEventListener('click', () => this.retry());
            pill.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && pill.getAttribute('role') === 'button') { e.preventDefault(); this.retry(); } });
        }
        setInterval(() => this.render(), 30000);
        this.render();
    }
};

// ============================================
// The save bar: "n changes not saved yet" (caution) in a form's save bar, counted from the
// unsaved-changes guard (js/ui/guards.js): each field changed counts once, each list edit
// (add, remove or move a row) once. Cleared whenever the guard marks the form clean (opened,
// saved, closed). Nothing else changes: Cancel, Save and "Close without saving?" act as before.
// ============================================
const saveBar = {
    _changes: new Map(),   // scope id -> Set of changed field keys
    _field: null,          // the field being edited right now (set before the guard hears of it)
    _skip: false,          // the guard is hearing a text field's closing "change": nothing new to count
    _n: 0,
    keyOf: function(el) {
        if (el.id) return '#' + el.id;
        if (el.name) return 'name:' + el.name + (el.type === 'radio' ? '' : ':' + [...document.getElementsByName(el.name)].indexOf(el));
        const path = [];
        for (let e = el; e && e.parentElement && !(e.classList && (e.classList.contains('modal-backdrop') || e.classList.contains('page'))); e = e.parentElement) {
            path.unshift([...e.parentElement.children].indexOf(e));
        }
        return 'path:' + path.join('.');
    },
    render: function(scopeId) {
        const host = scopeId && document.getElementById(scopeId);
        if (!host) return;
        const n = (this._changes.get(scopeId) || new Set()).size;
        host.querySelectorAll('.save-bar__status').forEach(st => {
            st.textContent = n === 0 ? '' : n === 1 ? '1 change not saved yet' : `${n} changes not saved yet`;
        });
    },
    init: function() {
        if (typeof guards === 'undefined' || guards.markDirty.__saveBar) return;
        // A text field's "change" (fired on leaving it) repeats what its typing already counted, and can
        // arrive after Save has cleared the form, so it adds nothing; ticks, selects and pickers count on change
        const typed = el => el.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]):not([type=color])');
        const note = e => {
            if (!e.isTrusted || !e.target || e.target.nodeType !== 1) return;
            this._skip = e.type === 'change' && typed(e.target);
            this._field = this._skip ? null : this.keyOf(e.target);
            setTimeout(() => { this._skip = false; this._field = null; }, 0);   // only for this event
        };
        // Registered before the guard's own listeners (guards.init runs later), so the field is known first
        document.addEventListener('input', note, true);
        document.addEventListener('change', note, true);
        const self = this;
        const dirty = guards.markDirty, clean = guards.markClean;
        guards.markDirty = function(scopeId) {
            const r = dirty.apply(this, arguments);
            if (scopeId && self._skip) { self._skip = false; return r; }
            if (scopeId) {
                if (!self._changes.has(scopeId)) self._changes.set(scopeId, new Set());
                self._changes.get(scopeId).add(self._field || 'edit:' + (++self._n));
                self._field = null;
                self.render(scopeId);
            }
            return r;
        };
        guards.markDirty.__saveBar = true;
        guards.markClean = function(scopeId) {
            const r = clean.apply(this, arguments);
            self._changes.delete(scopeId);
            self.render(scopeId);
            return r;
        };
    }
};

// ============================================
// Sheets built in js/ (the step packet, the contract and progress reports, the iPad backup
// share): Escape closes the top one with its own Close or Cancel button, and Tab stays inside
// it, as the modals in index.html do (row #27). The modals' own handling (js/init.js) is unchanged.
// ============================================
const jsSheets = {
    // B29 (R4 K3): the cleanup board too, for Tab (its Escape is endClassKeepers' own, so End Class stays open)
    SHEETS: '.print-screen, .progress-report-screen, .share-sheet, .cleanup-board',
    CLOSE: '#step-packet-close, #contract-report-close, #progress-report-close, #printouts-close, .share-sheet__cancel, #cleanup-board-close',
    top: function() {
        if (document.querySelector('.modal-backdrop:not(.hidden)')) return null;
        const all = [...document.querySelectorAll(this.SHEETS)].filter(s => s.getClientRects().length);
        return all.length ? all[all.length - 1] : null;
    },
    focusables: function(sheet) {
        return [...sheet.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [tabindex]:not([tabindex="-1"])')]
            .filter(el => !el.disabled && el.getClientRects().length);
    },
    init: function() {
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape' && e.key !== 'Tab') return;
            const sheet = this.top();
            if (!sheet) return;
            if (e.key === 'Escape') {
                const close = sheet.querySelector(this.CLOSE);
                if (close) { e.preventDefault(); close.click(); }
                return;
            }
            const f = this.focusables(sheet);
            if (!f.length) return;
            const first = f[0], last = f[f.length - 1];
            if (!sheet.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
            else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        });
        // The unused confirm sheet (#modal-confirm, row #24): its Cancel, the safe choice, closes it
        const cancel = document.querySelector('#modal-confirm [data-action="cancel"]');
        if (cancel) cancel.addEventListener('click', () => ui.hideModal('modal-confirm'));
    }
};

const blocksInit = () => { headerBlocks.init(); saveBar.init(); syncPill.init(); jsSheets.init(); };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', blocksInit);
else blocksInit();
