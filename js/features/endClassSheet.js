// ============================================
// Beta B14 (i604): End class, board E3. One checklist in today's End Class sheet (#modal-end-class).
// - The steps are today's steps (Settings > Preferences, "End of Class Checklist Steps", row #287), each
//   shown only when switched on, in the board's order: Tools back, Stations checked in, Absence emails,
//   Remind students to restart the PCs, Next Wildcat (not on the board), Send today's progress to the
//   Student Hub. "n of m done" counts the steps shown. Each step's done rule is in doneOf() below.
// - Nothing here sends. Finish class is today's Complete End of Class (modals.completeEndClass), unchanged
//   in what it sends and in what order; it also saves "Where we left off" (B10's field) beside B31's guide
//   day, and the per-period, per-day "End class done" mark (read by B30's "Before you go").
// - The Wildcat pick list (row #201), R4's K1 groups and B31's suggestions sit on C2's Wildcat sheet
//   (#wildcat-endclass-section in #modal-wildcat); the Next Wildcat step opens it and closing it comes back.
// - Privacy mode: student names become ids (B12's rule: anonymous id, else "Student <id>"); counts stay.
// Stored: "Where we left off" in B10's settings row ({ note, date }, through home.js); the done
// mark in settings rows end-class-done-<period>-<YYYY-MM-DD> ({ period, date, doneAt }). Neither is in any
// Hub or widget payload, and saving them makes no request.
// ============================================

const endClassSheet = {
    ORDER: ['returnTools', 'stationCheckout', 'absentNotifications', 'pcRestart', 'wildcatScheduling', 'hubSync'],
    DONE_PREFIX: 'end-class-done-',
    CLOSE_ASK: 'Close without saving? What you changed here will be lost.',

    _restartShown: false,
    _absenceReviewed: false,
    _absenceTicks: null,
    _wildcatOpened: false,
    _atWildcat: false,
    _confirmingReturn: false,
    _leftOffLoaded: '',
    _guideChanged: false,

    doneKey: function(period, date) { return this.DONE_PREFIX + String(period) + '-' + String(date); },
    privacyOn: function() { return typeof privacyMode !== 'undefined' && privacyMode.isOn(); },
    // The name End class shows for a student (never what it sends): an id in Privacy mode
    nameOf: function(student) {
        if (!student) return '';
        if (this.privacyOn()) return student.anonId ? String(student.anonId) : `Student ${student.id}`;
        return displayName(student);
    },
    flexName: function() { return (typeof state !== 'undefined' && state.flexPeriodName) || 'Wildcat'; },
    period: function() { const s = document.getElementById('end-class-period'); return s ? s.value : ''; },
    el: function(id) { return document.getElementById(id); },
    plural: function(n, one, many) { return `${n} ${n === 1 ? one : many}`; },

    // A fresh open (or another period): the in-memory step states start again
    reset: function() {
        this._restartShown = false;
        this._absenceReviewed = false;
        this._absenceTicks = null;
        this._wildcatOpened = false;
        this._confirmingReturn = false;
        this._guideChanged = false;
        this.setSwitch('end-class-absence-switch', true);
        this.setSwitch('end-class-hub-switch', true);
        this.toggleDetail('end-class-absence-change', 'end-class-absence-detail', false);
        this.toggleDetail('end-class-hub-change', 'end-class-hub-activities', false);
    },

    // Called by modals.showEndClass and by a period change, after the lists are drawn
    open: async function() {
        const period = this.period();
        await this.renderHead(period);
        await this.loadLeftOff(period);
        this.refresh();
    },

    renderHead: async function(period) {
        const eyebrow = this.el('end-class-eyebrow');
        if (!eyebrow) return;
        let text = '';
        if (period === 'wildcat') text = this.flexName();
        else if (period) {
            text = `Period ${period}`;
            try {
                const cls = (typeof homeView !== 'undefined' && homeView.classFor) ? await homeView.classFor(period) : null;
                if (cls && cls.name) text += ` · ${cls.name}`;
            } catch (e) { /* no class name: the period alone */ }
        }
        eyebrow.textContent = text;
    },

    // ---- "Where we left off" (i450): B10's row, per period; the field shows what she wrote earlier today ----
    loadLeftOff: async function(period) {
        const input = this.el('end-class-leftoff-text');
        if (!input) return;
        let note = '';
        if (period && period !== 'wildcat') {
            const v = await homeView.leftOffRow(period);   // B10's row, read through home.js
            if (v && v.date === getTodayString() && v.note) note = String(v.note);
        }
        input.value = note;
        this._leftOffLoaded = note;
        this._guideChanged = false;
        const card = this.el('end-class-leftoff-card');
        if (card) card.hidden = !period || period === 'wildcat';
    },

    // Typed-but-unsaved text, or a changed guide day (saved only by Finish class)
    unsaved: function() {
        const input = this.el('end-class-leftoff-text');
        const typed = input ? input.value.trim() !== this._leftOffLoaded.trim() : false;
        return typed || this._guideChanged;
    },

    // Finish class: B10's row for this period, only when the text changed (an emptied line clears today's)
    saveLeftOff: async function(period) {
        const input = this.el('end-class-leftoff-text');
        if (!input || !period || period === 'wildcat') return;
        const note = input.value.trim();
        if (note === this._leftOffLoaded.trim()) return;
        await homeView.writeLeftOff(period, note, getTodayString());   // B10's row, written through home.js
        this._leftOffLoaded = note;
    },

    // Finish class: the per-period, per-day "End class done" mark
    markDone: async function(period) {
        if (!period) return;
        const date = getTodayString();
        await db.settings.put({ key: this.doneKey(period, date), value: { period: String(period), date, doneAt: new Date().toISOString() }, updatedAt: new Date().toISOString() });
    },
    isDone: async function(period, date) {
        const row = await db.settings.get(this.doneKey(period, date || getTodayString()));
        return !!(row && row.value && row.value.doneAt);
    },

    // Not yet, Back to now, the Settings link: what was saved stays; unsaved "Where we left off" asks first
    requestClose: function() {
        if (this.unsaved() && !confirm(this.CLOSE_ASK)) return false;
        modals.hideEndClassModal();
        return true;
    },

    // A tap outside (B14 fix 6, META): Escape's rule (guards.requestHideModal), so it asks "Close without
    // saving?" if anything on the sheet changed (typed text, absence and Hub ticks, the switches, the period),
    // and also for a changed guide day; Cancel keeps End class open. Closing is today's hideEndClassModal.
    changed: function() {
        return (typeof guards !== 'undefined' && guards.isDirty('modal-end-class')) || this.unsaved();
    },
    requestOutsideClose: function() {
        if (this.changed() && !confirm(this.CLOSE_ASK)) return false;
        modals.hideEndClassModal();
        return true;
    },

    // ---- step states ----
    shownSteps: function() {
        return [...document.querySelectorAll('#end-class-steps > .end-class-step')].filter(li => li.style.display !== 'none' && !li.hidden);
    },
    order: function() {
        const list = this.el('end-class-steps');
        if (!list) return;
        this.ORDER.forEach(k => { const li = list.querySelector(`:scope > .end-class-step[data-step="${k}"]`); if (li) list.appendChild(li); });
    },

    doneOf: function(key) {
        const q = s => document.querySelectorAll(s).length;
        if (key === 'returnTools') return q('#end-class-borrowed-tools .end-class-tool[data-back="false"]') === 0;
        if (key === 'stationCheckout') {
            const rows = q('#end-class-teams-list .end-class-station');
            return rows === 0 || q('#end-class-teams-list .end-class-station[data-status]') === rows;
        }
        if (key === 'absentNotifications') return this._absenceReviewed || q('#end-class-absent-list .absent-email-checkbox:not(:disabled)') === 0;
        if (key === 'pcRestart') return this._restartShown;
        if (key === 'wildcatScheduling') return this._wildcatOpened || q('.wildcat-student-checkbox:checked') > 0;
        if (key === 'hubSync') return !this.switchOn('end-class-hub-switch') || q('#end-class-hub-activities .hub-sync-checkbox:checked') > 0;
        return false;
    },

    refresh: function() {
        if (!this.el('end-class-steps')) return;
        this.order();
        this.renderLines();
        const shown = this.shownSteps();
        let done = 0;
        shown.forEach((li, i) => {
            const d = this.doneOf(li.dataset.step);
            if (d) done++;
            li.classList.toggle('is-done', d);
            const n = li.querySelector('.end-class-step__n');
            const mark = li.querySelector('.end-class-step__mark');
            if (n) n.textContent = d ? '' : String(i + 1);
            if (mark) {
                let tick = mark.querySelector('.end-class-step__tick');
                if (d && !tick) { tick = document.createElement('span'); tick.className = 'end-class-step__tick'; tick.setAttribute('aria-hidden', 'true'); tick.innerHTML = icon('check'); mark.prepend(tick); }
                if (!d && tick) tick.remove();
            }
            const st = li.querySelector('.end-class-step__state');
            if (st) st.textContent = `Step ${i + 1}, ${d ? 'done' : 'not done'}`;
        });
        const count = this.el('end-class-done-count');
        if (count) count.textContent = shown.length ? `${done} of ${shown.length} done` : '';
    },

    renderLines: function() {
        const set = (id, t) => { const e = this.el(id); if (e) e.textContent = t; };
        // Tools back
        const tools = [...document.querySelectorAll('#end-class-borrowed-tools .end-class-tool')];
        const out = tools.filter(r => r.dataset.back === 'false').length;
        set('end-class-tools-line', !this.period() ? 'Select a period first.'
            : !tools.length ? 'No tools checked out this period.'
            : out === 0 ? `All ${tools.length} back.`
            : `${tools.length - out} of ${tools.length} returned. ${out} still out:`);
        // Stations
        const rows = [...document.querySelectorAll('#end-class-teams-list .end-class-station')];
        const good = rows.filter(r => r.dataset.status === 'good').length;
        const work = rows.filter(r => r.dataset.status === 'needs-work').length;
        set('end-class-stations-line', !rows.length ? 'No teams in this period.'
            : good === rows.length ? `All ${rows.length} stations are back.`
            : `${good + work} of ${rows.length} stations checked${work ? `, ${work} ${work === 1 ? 'needs' : 'need'} work` : ''}.`);
        // Absence emails: what today's step really sends (send_absence_summary: one email to each ticked student)
        const absRows = document.querySelectorAll('#end-class-absent-list .absent-email-checkbox').length;
        const ticked = document.querySelectorAll('#end-class-absent-list .absent-email-checkbox:checked').length;
        const absOn = this.switchOn('end-class-absence-switch');
        set('end-class-absence-line', !absRows ? 'No absences this period.'
            : !absOn ? `${this.plural(absRows, 'student', 'students')} absent: no absence email goes.`
            : `${this.plural(absRows, 'student', 'students')} absent: a short email about what they missed goes to each ticked student (${ticked} ticked).`);
        // Next Wildcat
        const picked = document.querySelectorAll('.wildcat-student-checkbox:checked').length;
        set('end-class-wildcat-line', `${this.plural(picked, 'student', 'students')} picked for the next ${this.flexName()}.`);
        // Student Hub: what today's sync really sends (hubSync.buildPayload for each ticked assignment)
        const hubAll = document.querySelectorAll('#end-class-hub-activities .hub-sync-checkbox').length;
        const hubTicked = document.querySelectorAll('#end-class-hub-activities .hub-sync-checkbox:checked').length;
        set('end-class-hub-line', !this.switchOn('end-class-hub-switch') ? 'Off: nothing goes to the Student Hub.'
            : `The latest progress of each ticked assignment goes to the Student Hub, so students see it on the website (${hubTicked} of ${hubAll} ticked).`);
    },

    // ---- switches (real buttons with role switch, reachable by Tab) ----
    switchOn: function(id) { const b = this.el(id); return !b || b.getAttribute('aria-checked') !== 'false'; },
    setSwitch: function(id, on) { const b = this.el(id); if (b) b.setAttribute('aria-checked', on ? 'true' : 'false'); },
    toggleDetail: function(btnId, boxId, open) {
        const b = this.el(btnId), box = this.el(boxId);
        if (!b || !box) return;
        const want = open == null ? box.hidden : open;
        box.hidden = !want;
        b.setAttribute('aria-expanded', want ? 'true' : 'false');
    },

    // Absence switch off = untick every recipient in today's ticks (no new send path, no new flag); on = put them back
    flipAbsence: function() {
        const on = !this.switchOn('end-class-absence-switch');
        const boxes = [...document.querySelectorAll('#end-class-absent-list .absent-email-checkbox:not(:disabled)')];
        if (!on) {
            this._absenceTicks = boxes.filter(b => b.checked).map(b => b.dataset.studentId);
            boxes.forEach(b => { b.checked = false; });
        } else {
            const keep = new Set(this._absenceTicks || boxes.map(b => b.dataset.studentId));
            boxes.forEach(b => { b.checked = keep.has(b.dataset.studentId); });
        }
        this.setSwitch('end-class-absence-switch', on);
        this._absenceReviewed = true;
        if (typeof guards !== 'undefined') guards.markDirty('modal-end-class');   // fix 6: the ticks changed
        this.refresh();
    },

    // Hub switch off = untick and lock every assignment box (Finish class then sends none); on = unlock them
    flipHub: function() {
        const on = !this.switchOn('end-class-hub-switch');
        document.querySelectorAll('#end-class-hub-activities .hub-sync-checkbox').forEach(b => { if (!on) b.checked = false; b.disabled = !on; });
        this.setSwitch('end-class-hub-switch', on);
        if (typeof guards !== 'undefined') guards.markDirty('modal-end-class');   // fix 6: the ticks changed
        this.refresh();
    },

    // ---- Tools back: Return all asks first, in the step (Cancel is the safe choice) ----
    askReturnAll: function() {
        const box = this.el('end-class-return-confirm');
        if (!box) return;
        box.hidden = false;
        const cancel = box.querySelector('[data-return-cancel]');
        if (cancel) cancel.focus();
    },
    cancelReturnAll: function() {
        const box = this.el('end-class-return-confirm');
        if (box) box.hidden = true;
        const b = this.el('end-class-return-all');
        if (b) b.focus();
    },

    // ---- the Next Wildcat step: C2's Wildcat sheet, and back ----
    openWildcat: function() {
        this._wildcatOpened = true;
        this._atWildcat = true;
        const p = this.period();
        const sec = this.el('wildcat-endclass-section');
        if (sec) sec.hidden = false;
        const lab = this.el('wildcat-endclass-period');
        if (lab) lab.textContent = p && p !== 'wildcat' ? ` · Period ${p}` : '';
        this.el('modal-end-class').classList.add('hidden');
        if (typeof homeView !== 'undefined' && homeView.showWildcat) homeView.showWildcat();
        else { pages.dashboard.loadWildcatRoster(); ui.showModal('modal-wildcat'); }
    },
    // The Wildcat sheet closed (its Close, ×, Escape, a tap outside or Back to End class): End class again
    backFromWildcat: function() {
        if (!this._atWildcat) return;
        this._atWildcat = false;
        const sec = this.el('wildcat-endclass-section');
        if (sec) sec.hidden = true;
        this.el('modal-end-class').classList.remove('hidden');
        this.refresh();
        const b = this.el('end-class-wildcat-open');
        if (b) b.focus();
    },

    clear: function() {
        this.reset();
        if (this._atWildcat) { this._atWildcat = false; ui.hideModal('modal-wildcat'); }
        const sec = this.el('wildcat-endclass-section');
        if (sec) sec.hidden = true;
        const input = this.el('end-class-leftoff-text');
        if (input) input.value = '';
        this._leftOffLoaded = '';
        const eyebrow = this.el('end-class-eyebrow');
        if (eyebrow) eyebrow.textContent = '';
        const count = this.el('end-class-done-count');
        if (count) count.textContent = '';
    },

    openSettings: function() {
        if (!this.requestClose()) return;
        router.navigate('settings');
        const tab = [...document.querySelectorAll('#page-settings .tabs .tab-btn')].find(b => b.textContent.trim() === 'Preferences');
        if (tab && pages.settings && pages.settings.setTab) pages.settings.setTab('preferences', tab);
    },

    init: function() {
        if (this._wired) return;
        const sheet = this.el('modal-end-class');
        if (!sheet) return;
        this._wired = true;
        const on = (id, fn) => { const e = this.el(id); if (e) e.addEventListener('click', fn); };
        on('end-class-not-yet', () => this.requestClose());
        on('end-class-back-now', () => this.requestClose());
        on('end-class-finish', () => modals.completeEndClass());
        on('end-class-settings-link', () => this.openSettings());
        on('end-class-restart-show', () => { ui.showToast('Announced: Please restart your PCs!', 'success'); this._restartShown = true; this.refresh(); });
        on('end-class-absence-switch', () => this.flipAbsence());
        on('end-class-absence-change', () => { this.toggleDetail('end-class-absence-change', 'end-class-absence-detail'); this._absenceReviewed = true; this.refresh(); });
        on('end-class-hub-switch', () => this.flipHub());
        on('end-class-hub-change', () => this.toggleDetail('end-class-hub-change', 'end-class-hub-activities'));
        on('end-class-wildcat-open', () => this.openWildcat());
        on('end-class-wildcat-save', () => modals.saveWildcatAttendees());
        on('end-class-wildcat-back', () => { if (typeof homeView !== 'undefined' && homeView.hideWildcat) homeView.hideWildcat(); else ui.hideModal('modal-wildcat'); });
        // B31's guide-day stepper (its own buttons, saved only by Finish class): a change asks before closing
        document.querySelectorAll('#end-class-leftoff-card .guide-day-row__stepper button').forEach(btn =>
            btn.addEventListener('click', () => { this._guideChanged = true; guards.markDirty('modal-end-class'); }));

        // Another period of today (row #195): today's reload of the lists, then this sheet's lines
        const sel = this.el('end-class-period');
        if (sel) {
            sel.addEventListener('focus', () => { this._shownPeriod = sel.value; });
            sel.addEventListener('change', async () => {
                if (this.unsaved() && !confirm(this.CLOSE_ASK)) { sel.value = this._shownPeriod || ''; return; }
                this._shownPeriod = sel.value;
                this.reset();
                await modals.loadEndClassTeams();
                await this.open();
            });
        }

        // Tools back: Mark back on one check-out, Return all (asks first), the stations' Good / Needs work
        const tools = this.el('end-class-borrowed-tools');
        if (tools) tools.addEventListener('click', e => {
            const t = e.target.closest('button');
            if (!t) return;
            if (t.dataset.markBack) modals.returnCheckout(Number(t.dataset.markBack), this.period());
            else if (t.id === 'end-class-return-all') this.askReturnAll();
            else if (t.hasAttribute('data-return-cancel')) this.cancelReturnAll();
            else if (t.hasAttribute('data-return-go')) modals.returnAllTools(this.period());
        });
        const teams = this.el('end-class-teams-list');
        if (teams) teams.addEventListener('click', e => {
            const t = e.target.closest('button[data-station]');
            if (t) modals.markStationStatus(Number(t.dataset.teamId), t.dataset.station, t);
        });

        // Any tick (absence, Hub, Wildcat pick) redraws the count and lines
        document.addEventListener('change', e => {
            const t = e.target;
            if (!t || !t.classList) return;
            if (t.classList.contains('absent-email-checkbox') && t.closest('#end-class-absent-list')) {
                if (t.checked) this.setSwitch('end-class-absence-switch', true);
                this._absenceReviewed = true;
            }
            if (t.classList.contains('absent-email-checkbox') || t.classList.contains('hub-sync-checkbox') || t.classList.contains('wildcat-student-checkbox')
                || t.classList.contains('wildcat-group-checkbox') || t.classList.contains('wildcat-suggest-checkbox')) {
                setTimeout(() => this.refresh(), 0);
            }
        });

        // A tap outside the sheet follows Escape's rule (B14 fix 6): it asks first if anything on the sheet changed
        sheet.addEventListener('click', e => { if (e.target === sheet) this.requestOutsideClose(); });

        // C2's Wildcat sheet closing brings End class back when it was opened from there
        const wild = this.el('modal-wildcat');
        if (wild && typeof MutationObserver !== 'undefined') {
            new MutationObserver(() => { if (wild.classList.contains('hidden')) this.backFromWildcat(); })
                .observe(wild, { attributes: true, attributeFilter: ['class'] });
        }
    }
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => endClassSheet.init());
else endClassSheet.init();
