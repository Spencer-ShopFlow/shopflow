// ============================================
// UNDO-SEND (Beta B30, item i600; i449, Plan key B38)
// The emails she sends by tapping a button (Notify teachers, the feedback emails) wait HOLD_SECONDS
// before they go. A bar says "Sending <what> in 30 seconds" with Undo; Undo means nothing was sent
// (no request, no would-send record, no "sent" mark). After the hold the caller's own request goes,
// unchanged (the same url and options object), so in the beta it reaches B02's choke point and the
// "Sending is off in the beta" sheet, exactly as the tap did before.
// If the app closes during the hold, the held send stays on this device only (Local Storage through
// appStorage, key held-sends; never in the sync file, a backup, an export, the Hub or the widget). The
// next open asks once: "<n> emails were waiting when ShopFlow closed", Send or Discard for each and all.
// The record holds what the send would carry, without the token, and is cleared the moment it is
// sent or discarded. Nothing is sent without her tap.
// ============================================

const heldSend = {
    HOLD_SECONDS: 30,
    STORE_KEY: 'held-sends',
    _live: {},          // key -> { id, timers, resolve, bar }
    _seq: 0,

    // ---- the device-only store ----
    readStore: function() {
        try { const v = JSON.parse(appStorage.local.getItem(this.STORE_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
    },
    writeStore: function(list) {
        try {
            if (list.length) appStorage.local.setItem(this.STORE_KEY, JSON.stringify(list));
            else appStorage.local.removeItem(this.STORE_KEY);
        } catch (e) { console.error('Held sends: could not save on this device:', e); }
    },
    dropRecord: function(id) {
        this.writeStore(this.readStore().filter(r => r.id !== id));
    },
    // The held sends that are not counting down in this page: the ones the app closed on
    waiting: function() {
        const live = new Set(Object.values(this._live).map(l => l.id));
        return this.readStore().filter(r => !live.has(r.id));
    },
    isHeld: function(key) {
        return !!this._live[key];
    },

    // hold(spec, url, options): resolves with the webhook's Response once the hold ends and the request
    // has gone; null after Undo; false for a second tap of the same send while it is held.
    // spec: { key, what, urlKeys: ['webhook_absent', ...], after: { type, ... } }
    hold: function(spec, url, options) {
        if (!(this.HOLD_SECONDS > 0)) return webhookFetch(url, options);
        if (this._live[spec.key]) {
            ui.showToast('That is already waiting to send. Undo is on the bar.', 'info');
            return Promise.resolve(false);
        }
        let body = {};
        try { body = JSON.parse(options && options.body) || {}; } catch (e) { body = {}; }
        const rest = { ...body };
        delete rest.token;   // the token is read again at send time, never stored here
        const d = typeof betaSend !== 'undefined' ? betaSend.describe(body.action, body) : { recipients: 0 };
        const id = 'held-' + Date.now() + '-' + (++this._seq);
        const record = { id, key: spec.key, what: spec.what, action: body.action || '', urlKeys: spec.urlKeys || [], body: rest,
            recipients: d.recipients || 0, at: new Date().toISOString(), date: getTodayString(), after: spec.after || null };
        const list = this.readStore();
        list.push(record);
        this.writeStore(list);
        return new Promise(resolve => {
            const live = { id, resolve, timers: [], bar: null };
            this._live[spec.key] = live;
            live.bar = this.showBar(spec.key, spec.what);
            const total = this.HOLD_SECONDS;
            // The countdown in words, every 10 seconds (not a number ticking each second)
            for (let left = total - 10; left > 0; left -= 10) {
                const n = left;
                live.timers.push(setTimeout(() => this.setBarText(live.bar, spec.what, n), (total - n) * 1000));
            }
            live.timers.push(setTimeout(() => {
                this.finish(spec.key);
                resolve(webhookFetch(url, options));   // the caller's own request, unchanged
            }, total * 1000));
        });
    },

    finish: function(key) {
        const live = this._live[key];
        if (!live) return null;
        live.timers.forEach(t => clearTimeout(t));
        delete this._live[key];
        this.dropRecord(live.id);          // cleared before the request goes, so a reopen never sends it twice
        if (live.bar) live.bar.remove();
        return live;
    },

    undo: function(key) {
        const live = this.finish(key);
        if (!live) return;
        live.resolve(null);
        ui.showToast('Not sent. Nothing went.', 'info');
    },

    // ---- the hold bar (B06's toast) ----
    barText: function(what, seconds) {
        return `Sending ${what.charAt(0).toLowerCase() + what.slice(1)} in ${seconds} seconds`;
    },
    setBarText: function(bar, what, seconds) {
        const t = bar && bar.querySelector('.held-send-bar__text');
        if (t) t.textContent = this.barText(what, seconds);
    },
    showBar: function(key, what) {
        const container = document.getElementById('toast-container');
        if (!container) return null;
        const bar = document.createElement('div');
        bar.className = 'toast toast--info held-send-bar';
        bar.setAttribute('role', 'status');
        bar.dataset.heldKey = key;
        const text = document.createElement('span');
        text.className = 'held-send-bar__text';
        text.textContent = this.barText(what, this.HOLD_SECONDS);
        const undo = document.createElement('button');
        undo.type = 'button';
        undo.className = 'btn btn--secondary held-send-bar__undo';
        undo.textContent = 'Undo';
        undo.setAttribute('aria-label', 'Undo: do not send ' + what.charAt(0).toLowerCase() + what.slice(1));
        undo.addEventListener('click', () => this.undo(key));
        bar.append(text, undo);
        container.appendChild(bar);
        return bar;
    },

    // ---- the next open: "<n> emails were waiting when ShopFlow closed" ----
    lineText: function(r) {
        const n = Number(r.recipients) || 0;
        let when = '';
        if (r.date && r.date !== getTodayString()) {
            const [y, m, d] = String(r.date).split('-').map(Number);
            when = ' · from ' + new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
        }
        return `${r.what.charAt(0).toUpperCase() + r.what.slice(1)} · ${n} ${n === 1 ? 'recipient' : 'recipients'}${when}`;
    },

    renderSheet: function() {
        const list = document.getElementById('held-sends-list');
        const title = document.getElementById('held-sends-title');
        if (!list) return 0;
        const rows = this.waiting();
        const n = rows.length;
        if (title) title.textContent = `${n} ${n === 1 ? 'email was' : 'emails were'} waiting when ShopFlow closed`;
        list.textContent = '';
        rows.forEach(r => {
            const row = document.createElement('div');
            row.className = 'held-sends__row';
            row.dataset.heldId = r.id;
            const text = document.createElement('span');
            text.className = 'held-sends__what';
            text.textContent = this.lineText(r);
            const send = document.createElement('button');
            send.type = 'button';
            send.className = 'btn btn--secondary held-sends__send';
            send.textContent = 'Send';
            send.setAttribute('aria-label', 'Send: ' + this.lineText(r));
            send.addEventListener('click', () => this.sendWaiting([r.id]));
            const discard = document.createElement('button');
            discard.type = 'button';
            discard.className = 'btn btn--ghost held-sends__discard';
            discard.textContent = 'Discard';
            discard.setAttribute('aria-label', 'Discard: ' + this.lineText(r));
            discard.addEventListener('click', () => this.discardWaiting([r.id]));
            row.append(text, send, discard);
            list.appendChild(row);
        });
        return n;
    },

    // Shows the sheet when anything is waiting; returns how many
    offerWaiting: function() {
        const n = this.renderSheet();
        if (n) ui.showModal('modal-held-sends');
        return n;
    },

    closeSheet: function() {
        ui.hideModal('modal-held-sends');
        if (typeof homeView !== 'undefined' && homeView.render) homeView.render();
    },

    afterSheetChange: function() {
        if (!this.renderSheet()) this.closeSheet();
    },

    discardWaiting: function(ids) {
        const set = new Set(ids || this.waiting().map(r => r.id));
        this.writeStore(this.readStore().filter(r => !set.has(r.id)));
        ui.showToast(`${set.size === 1 ? 'Discarded. It was' : 'Discarded. They were'} not sent.`, 'info');
        this.afterSheetChange();
    },

    sendWaiting: async function(ids) {
        const set = new Set(ids || this.waiting().map(r => r.id));
        const rows = this.waiting().filter(r => set.has(r.id));
        for (const r of rows) await this.sendRecord(r);
        this.afterSheetChange();
    },

    // Sends one waiting record with today's send function's request: its body as held, the token read now
    sendRecord: async function(r) {
        // Only the emails this file holds are ever sent from a stored record (never any other stored action)
        const known = r.action === 'send_roster_notifications' || r.action === 'send_feedback' || r.action === 'send_team_email';   // B33: the team email
        if (!known) { this.dropRecord(r.id); ui.showToast('A waiting item this app does not know was discarded. Nothing was sent.', 'warning', 8000); return; }
        const url = (r.urlKeys || []).map(k => appStorage.local.getItem(k)).find(Boolean);
        const what = r.what.charAt(0).toUpperCase() + r.what.slice(1);
        if (!url) { ui.showToast(`${what}: no webhook is set up, so it stays waiting. Set it up in Settings.`, 'error', 8000); return; }
        this.dropRecord(r.id);   // cleared before the request goes
        try {
            const response = await webhookFetch(url, { method: 'POST', body: JSON.stringify({ ...r.body, token: appStorage.local.getItem('webhook_token') || '' }) });
            const result = await response.json();
            if (!result || result.status !== 'success') throw new Error((result && result.message) || 'no reply from the script');
            await this.recordAfter(r, result);
            sendWords.toast(`${what}: sent`, 'success', `${r.what.charAt(0).toLowerCase() + r.what.slice(1)} not sent`);
        } catch (err) {
            console.error('Held send failed:', err);
            ui.showToast(`${what}: failed to send (${err.message}). Tap the send button again when you are ready.`, 'error', 8000);
        }
    },

    // What today's send functions record after a real send (never for a stopped one, B2W)
    recordAfter: async function(r, result) {
        const a0 = r.after || {};
        if (a0.type === 'team-email' && typeof teamEmail !== 'undefined' && typeof betaSend !== 'undefined' && betaSend.stopped(result)) { await teamEmail.logSent(a0.teamId, a0.subject || '', true); return; }
        if (typeof betaSend !== 'undefined' && betaSend.stopped(result)) return;
        const a = r.after || {};
        if (a.type === 'roster') await rosterNotified.add(a.date, a.sentIds || []);
        else if (a.type === 'feedback') {
            const activity = await db.activities.get(a.activityId);
            if (activity) for (const sid of a.studentIds || []) await db.notes.add(formImport.feedbackLog(activity, sid));
        } else if (a.type === 'team-email' && typeof teamEmail !== 'undefined') await teamEmail.logSent(a.teamId, a.subject || '', false);
    },

    init: function() {
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('held-sends-send-all', () => this.sendWaiting(null));
        on('held-sends-discard-all', () => this.discardWaiting(null));
        on('held-sends-close', () => this.closeSheet());
        const modal = document.getElementById('modal-held-sends');
        if (modal) modal.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); this.closeSheet(); } }, true);
    }
};

if (typeof document !== 'undefined') {
    const heldReady = () => { heldSend.init(); heldSend.offerWaiting(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', heldReady); else heldReady();
}
