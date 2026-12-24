// ============================================
// Absence emails around Take attendance (Beta B12, item i597; i438's app half, Master Plan v7 A.2.2).
//
// ATTENDANCE_TIMED_EMAILS: i438's period-end timing (App items 2, 3 and 5: queue at the tap with a
// send-after time, cancel on a change, cancel the day's queue when automations go off) needs W-2's
// webhook actions, which neither the live webhook nor the i436 file has. W-2 is LATER: a separate
// file in ShopFlow_Ilias, never on the fork. Until her W-2 paste this stays false and today's path
// runs: a class period's absence emails go out at End class's absence step (send_absence_summary,
// unchanged), and a Wildcat day keeps today's 4 PM queue (queue_absence, from the no-show step).
// With it on (tests only), the timed requests go only through webhookFetch() (B02's choke point).
// Their planned W-2 action names (queue_period_absence, cancel_period_absence, cancel_absences_today)
// are on no allow-list, so in the beta each ends in a would-send record.
//
// Whatever the constant, C2 offers "Absence emails for Period n were not sent · Review" for a class
// period that ended with absences nobody reviewed (End class's absence step, or the review sheet),
// marked with its date, until she reviews it. The line never sends anything by itself.
// ============================================
const ATTENDANCE_TIMED_EMAILS = false;

const attendanceEmails = {
    // db.settings rows (teacher-only; they ride the same sync, backup and copy-in as every setting):
    REVIEW_KEY: 'absence-email-reviews',   // { value: { '<YYYY-MM-DD>|<period>': '<ISO time reviewed>' } }
    SINCE_KEY: 'absence-offer-since',      // { value: 'YYYY-MM-DD' }: the first day watched; older days are never offered
    KEEP_DAYS: 60,
    _review: null,
    _wired: false,

    timedOn: function() {
        return ATTENDANCE_TIMED_EMAILS === true;
    },

    automationsOn: function() {
        return appStorage.local.getItem('automations-enabled') === 'true';
    },

    absenceUrl: function() {
        return appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
    },

    hm: function(d) {
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    },

    // Where period end times live: the bell schedule in db.settings 'bell-schedules' (homeView.bellTimes)
    periodEnd: async function(period) {
        if (typeof homeView === 'undefined') return null;
        const times = await homeView.bellTimes();
        const t = times.find(([p]) => String(p) === String(period));
        return t && t[1] && t[1].end ? String(t[1].end) : null;
    },

    // ---- the timed path (only with ATTENDANCE_TIMED_EMAILS on) ----
    key: function(sid, date, period) {
        return `${sid}|${date}|${period}`;
    },

    post: async function(body) {
        const url = this.absenceUrl();
        if (!url) return false;
        try {
            const response = await webhookFetch(url, {
                method: 'POST',
                body: JSON.stringify(Object.assign({}, body, { token: appStorage.local.getItem('webhook_token') || '' })),
                betaAutomatic: true
            });
            const result = await response.json();
            if (betaSend.stopped(result)) return 'stopped';
            return !!result && result.status !== 'error';
        } catch (e) {
            console.error('Absence email call failed:', body.action, e);
            return false;
        }
    },

    // Called after every saved tap (js/pages/attendance.js). Off: nothing.
    onMark: async function(m) {
        if (!this.timedOn()) return null;
        // Wildcat keeps today's 4 PM queue (i438 App item 4); only today's marks queue anything
        if (m.period === 'wildcat' || m.date !== getTodayString() || !this.automationsOn() || m.before === m.after) return null;
        const key = this.key(m.studentId, m.date, m.period);
        if (m.after === 'absent') {
            const student = await db.students.get(parseInt(m.studentId));
            if (!student || !student.email) return null;
            const end = await this.periodEnd(m.period);
            const ok = await this.post({
                action: 'queue_period_absence',
                key,
                period: String(m.period),
                sendAfter: end ? `${m.date}T${end}` : null,   // null: today's 4 PM timing (no bell time for this period)
                studentName: displayName(student),
                studentEmail: student.email,
                teacherEmail: appStorage.local.getItem('teacher_email') || '',
                date: m.date,
                missedItems: ''
            });
            if (ok === false) this.failed('queuing an absence email');
            return ok;
        }
        if (m.before === 'absent') {
            const ok = await this.post({ action: 'cancel_period_absence', key, period: String(m.period), date: m.date });
            if (ok === false) this.failed('cancelling a queued absence email');
            return ok;
        }
        return null;
    },

    // i438 App item 5: automations off cancels every not-yet-sent absence email of today, all periods
    automationsOff: async function() {
        if (!this.timedOn()) return null;
        return this.post({ action: 'cancel_absences_today', date: getTodayString() });
    },

    // The failure banner's words (i438): what failed, and that the marks are safe
    failed: function(what) {
        ui.showToast(`No reply from Google for ${what}. Attendance itself is saved.`, 'error', 10000);
    },

    // ---- C2's "were not sent" line (B12-1) ----
    since: async function() {
        const row = await db.settings.get(this.SINCE_KEY);
        if (row && row.value) return String(row.value);
        const today = getTodayString();
        await db.settings.put({ key: this.SINCE_KEY, value: today, updatedAt: new Date().toISOString() });
        return today;
    },

    reviews: async function() {
        const row = await db.settings.get(this.REVIEW_KEY);
        return (row && row.value && typeof row.value === 'object') ? row.value : {};
    },

    markReviewed: async function(date, period) {
        const all = await this.reviews();
        all[`${date}|${period}`] = new Date().toISOString();
        const oldest = new Date(Date.now() - this.KEEP_DAYS * 86400000);
        const cut = `${oldest.getFullYear()}-${String(oldest.getMonth() + 1).padStart(2, '0')}-${String(oldest.getDate()).padStart(2, '0')}`;
        Object.keys(all).forEach(k => { if (k.split('|')[0] < cut) delete all[k]; });
        await db.settings.put({ key: this.REVIEW_KEY, value: all, updatedAt: new Date().toISOString() });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
    },

    // The periods whose absence emails were not sent: [{ kind: 'period' | 'wildcat', date, period, count }].
    // A class period counts once it has ended (its bell end time today; any earlier day), it had absences
    // of students with an email address, none of them was emailed for that day, and nobody reviewed it.
    // Only when today's sends could happen: automations on, a webhook set, End class's absence step on.
    offers: async function() {
        const out = [];
        if (!this.automationsOn()) return out;
        const today = getTodayString();
        const now = this.hm(new Date());
        const since = await this.since();
        if (this.absenceUrl() && !this.timedOn()) {
            const steps = (await db.settings.get('end-class-steps'))?.value || {};
            if (steps.absentNotifications !== false) {
                const reviews = await this.reviews();
                const rows = (await db.attendance.where('status').equals('absent').toArray())
                    .filter(r => !r.deletedAt && String(r.period) !== 'wildcat' && r.date >= since && r.date <= today);
                const logs = (await db.notes.where('entityType').equals('email-log').toArray());
                const students = new Map(excludeDeleted(await db.students.toArray()).map(s => [String(s.id), s]));
                const groups = new Map();
                for (const r of rows) {
                    const k = `${r.date}|${r.period}`;
                    if (reviews[k]) continue;
                    const s = students.get(String(r.studentId));
                    if (!s || !s.email || !String(s.email).trim()) continue;
                    const emailed = logs.some(n => String(n.entityId) === String(s.id) && ((n.createdAt && String(n.createdAt).startsWith(r.date)) || String(n.content || '').includes(`for ${r.date} (Period ${r.period})`)));
                    if (emailed) continue;
                    if (!groups.has(k)) groups.set(k, { kind: 'period', date: r.date, period: String(r.period), ids: new Set() });
                    groups.get(k).ids.add(String(s.id));
                }
                for (const g of groups.values()) {
                    if (g.date === today) {
                        const end = await this.periodEnd(g.period);
                        if (!end || now <= end) continue;   // still running, or no end time: from tomorrow
                    }
                    out.push({ kind: 'period', date: g.date, period: g.period, count: g.ids.size });
                }
            }
        }
        // Wildcat: today's absent drop-ins whose no-show email the app has not queued or sent yet
        // (today's rule: no-show emails go only on the same day, so this line is today's only)
        if (appStorage.local.getItem('webhook_wildcat') && typeof pages !== 'undefined' && pages.attendance) {
            const enrolled = await pages.dashboard.wildcatEnrolledIds();
            const wild = (await db.attendance.where('[date+period]').equals([today, 'wildcat']).toArray())
                .filter(r => !r.deletedAt && r.status === 'absent' && !enrolled.has(String(r.studentId))
                    && pages.attendance.wildcatEmailAction(r, 'absent', true, false) !== null);
            if (wild.length) out.push({ kind: 'wildcat', date: today, period: 'wildcat', count: wild.length });
        }
        return out.sort((a, b) => a.date.localeCompare(b.date) || String(a.period).localeCompare(String(b.period)));
    },

    // ---- the review sheet: End class's absence step for that period and day ----
    wire: function() {
        if (this._wired) return;
        this._wired = true;
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('absence-review-close', () => this.hideReview());
        on('absence-review-later', () => this.hideReview());
        on('absence-review-skip', () => this.skipReview());
        on('absence-review-send', () => this.sendReview());
    },

    showReview: async function(period, date) {
        this.wire();
        this._review = { period: String(period), date };
        const title = document.getElementById('absence-review-title');
        const day = date === getTodayString() ? 'today' : pages.attendance.dayLabel(date);
        if (title) title.textContent = `Absence emails · Period ${period} · ${day}`;
        ui.showModal('modal-absence-review');
        await modals.loadEndClassAbsences({ into: 'absence-review-list', period, date });
    },

    hideReview: function() {
        ui.hideModal('modal-absence-review');
        this._review = null;
    },

    afterReview: async function() {
        this.hideReview();
        if (typeof homeView !== 'undefined' && homeView.renderAbsenceOffers) await homeView.renderAbsenceOffers();
    },

    skipReview: async function() {
        const r = this._review;
        if (!r) return;
        await this.markReviewed(r.date, r.period);
        ui.showToast('No absence emails sent. This line is gone.', 'info');
        await this.afterReview();
    },

    sendReview: async function() {
        const r = this._review;
        if (!r) return null;
        const boxes = [...document.querySelectorAll('#absence-review-list .absent-email-checkbox:checked')].filter(cb => cb.dataset.period === r.period);
        if (!boxes.length) { ui.showToast("Tick the students to email, or choose Don't send.", 'error'); return null; }
        if (!confirm(`Send absence emails for ${boxes.length} student(s) now?`)) { ui.showToast('Absence emails not sent', 'info'); return null; }
        const status = await modals.sendAbsenceEmails(boxes, r.period, r.date);
        if (status === 'success') await this.markReviewed(r.date, r.period);
        await this.afterReview();
        return status;
    }
};
