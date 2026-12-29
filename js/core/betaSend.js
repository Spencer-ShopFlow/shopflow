// ============================================
// SENDING OFF IN THE BETA (Beta B02, item i577)
// webhookFetch() (js/core/webhook.js) is the one choke point: with the build's sending setting off,
// every action not on its allow-list of proven reads comes here instead of going to Google.
//  - Nothing leaves the app. The caller gets the script's normal success shape, marked
//    beta_would_send: true, so the app carries on as after a real send: no retry, no banner.
//  - A tap: the "Sending is off in the beta" sheet shows what would have gone (kind, how many
//    recipients, the content). Calls made while the sheet is open join it, so one tap that would
//    make several calls (End of Class) shows one sheet.
//  - Anything the app starts by itself (options.betaAutomatic): no sheet, a log record only.
//  - The would-send log: the last 50 records, in Settings > Beta. Device-only: it lives in this
//    build's own Local Storage (appStorage), which no export, sync file, Hub payload or widget reads.
// ============================================

const betaSend = {
    LOG_KEY: 'beta-would-send-log',
    LOG_MAX: 50,
    CONTENT_MAX: 6000,
    _sheetItems: [],
    _fakeSeq: 0,

    // B2W (i615): true for the answer of a send stopped here (marked beta_would_send). Nothing was
    // sent, so a caller stores no sync time, status, id or "sent" record from it; its words stay B06's.
    stopped: function(result) {
        return !!(result && result.beta_would_send);
    },

    // What each webhook action would have done, in plain words
    ACTIONS: {
        send_immediate: { kind: 'email', label: 'Wildcat no-show email' },
        queue_absence: { kind: 'email', label: 'Wildcat no-show email (queued for later)' },
        cancel_absence: { kind: 'email', label: 'Cancel a queued Wildcat no-show email' },
        update_absence_missed: { kind: 'email', label: 'Update a queued Wildcat no-show email' },
        send_queued_now: { kind: 'email', label: 'Send the queued no-show emails' },
        send_absence_summary: { kind: 'email', label: 'Absence emails' },
        send_roster_notifications: { kind: 'email', label: 'Wildcat roster emails (Notify teachers)' },
        send_feedback: { kind: 'email', label: 'Feedback emails' },
        send_team_email: { kind: 'email', label: 'Team email' },
        queue_missing_plan: { kind: 'email', label: 'Missing-work emails' },
        push_to_classroom: { kind: 'Classroom', label: 'Scores pushed to Google Classroom' },
        create_classroom_coursework: { kind: 'Classroom', label: 'New assignment in Google Classroom' },
        update_classroom_coursework: { kind: 'Classroom', label: 'Assignment updated in Google Classroom' },
        create_classroom_topic: { kind: 'Classroom', label: 'New topic in Google Classroom' },
        create_classroom_rubric: { kind: 'Classroom', label: 'Rubric added in Google Classroom' },
        sync_to_hub_sheet: { kind: 'Hub', label: 'Student Hub sync' },
        save_to_drive: { kind: 'Drive', label: 'Upload of this device\u2019s data to Google Drive' }
    },

    describe: function(action, body) {
        const known = this.ACTIONS[action] || { kind: 'other', label: 'Webhook action "' + (action || 'none') + '"' };
        const emails = new Set();
        (function walk(v, key) {
            if (key === 'token') return;
            if (typeof v === 'string') { for (const m of v.matchAll(/[^\s@,;<>"']+@[^\s@,;<>"']+\.[A-Za-z]{2,}/g)) emails.add(m[0].toLowerCase()); return; }
            if (Array.isArray(v)) { v.forEach(x => walk(x)); return; }
            if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
        })(body);
        let recipients, recipientsText;
        if (known.kind === 'email') {
            recipients = emails.size;
            recipientsText = recipients + ' email address' + (recipients === 1 ? '' : 'es');
        } else if (action === 'push_to_classroom') {
            recipients = Array.isArray(body.grades) ? body.grades.length : 0;
            recipientsText = recipients + ' student score' + (recipients === 1 ? '' : 's') + ' in 1 Classroom class';
        } else if (known.kind === 'Classroom') {
            recipients = Array.isArray(body.studentEmails) && body.studentEmails.length ? body.studentEmails.length : 1;
            recipientsText = Array.isArray(body.studentEmails) && body.studentEmails.length
                ? recipients + ' student' + (recipients === 1 ? '' : 's') + ' in 1 Classroom class' : '1 Classroom class';
        } else if (known.kind === 'Hub') {
            recipients = 1; recipientsText = 'the Student Hub';
        } else if (known.kind === 'Drive') {
            recipients = 1; recipientsText = 'the ' + (body.deviceId || 'this device\u2019s') + ' copy on Google Drive';
        } else {
            recipients = emails.size; recipientsText = recipients + ' email address' + (recipients === 1 ? '' : 'es');
        }
        const shown = {};
        for (const [k, v] of Object.entries(body || {})) {
            if (k === 'token') continue;
            shown[k] = k === 'encryptedData' && typeof v === 'string' ? '<encrypted sync file, ' + v.length + ' characters>' : v;
        }
        let content = JSON.stringify(shown, null, 2);
        if (content.length > this.CONTENT_MAX) content = content.slice(0, this.CONTENT_MAX) + '\n\u2026 (' + (content.length - this.CONTENT_MAX) + ' more characters)';
        const title = body && (body.title || body.name || body.activityName || body.subject || '');
        const summary = known.label + (title ? ': ' + String(title).slice(0, 60) : '') + ' \u2192 ' + recipientsText;
        return { kind: known.kind, label: known.label, action: action || '', recipients, recipientsText, summary, content };
    },

    // The script's normal success shape for each action, marked, so the app's flow carries on
    reply: function(action, body) {
        const r = { status: 'success', beta_would_send: true };
        const len = v => (Array.isArray(v) ? v.length : 0);
        const fakeId = () => 'beta-would-send-' + Date.now() + '-' + (++this._fakeSeq);
        switch (action) {
            case 'send_feedback': r.sent = len(body.feedbacks); r.skipped = 0; break;
            case 'send_team_email': r.sent = len(body.recipients); r.skipped = 0; break;
            case 'send_absence_summary': r.sent = len(body.absences); break;
            case 'send_roster_notifications':
                r.teacherSent = len(body.groups); r.sent = r.teacherSent;
                r.studentSent = (body.groups || []).reduce((n, g) => n + len(g && g.students), 0);
                r.rejected = 0; r.failed = 0; break;
            case 'push_to_classroom': r.pushed = len(body.grades); r.total = r.pushed; r.errors = []; break;
            case 'create_classroom_coursework': r.courseworkId = fakeId(); r.title = body.title || ''; r.maxPoints = body.maxPoints; break;
            case 'update_classroom_coursework': r.title = body.title || ''; r.maxPoints = body.maxPoints; r.linksInDescription = 0; break;
            case 'create_classroom_topic': r.topicId = fakeId(); r.name = body.name || ''; break;
            case 'save_to_drive': r.updated = true; break;
            default: r.sent = 0; r.pushed = 0; r.errors = [];
        }
        return r;
    },

    stop: function(action, options, opts) {
        let body = {};
        try { body = JSON.parse(options && options.body) || {}; } catch (e) { body = {}; }
        const d = this.describe(action, body);
        const automatic = !!(opts && opts.automatic);
        const record = { at: new Date().toISOString(), kind: d.kind, action: d.action, recipients: d.recipients,
            recipientsText: d.recipientsText, summary: d.summary, content: d.content, automatic };
        this.log(record);
        if (!automatic) this.showSheet(record);
        console.info('Beta: sending is off; stopped ' + (action || 'a call') + (automatic ? ' (automatic, logged)' : ''));
        return Promise.resolve(webhookJsonResponse(this.reply(action, body)));
    },

    // --- the device-only log (the last 50) ---
    readLog: function() {
        try { const v = JSON.parse(appStorage.local.getItem(this.LOG_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
    },
    log: function(record) {
        const list = this.readLog();
        list.push(record);
        while (list.length > this.LOG_MAX) list.shift();
        try { appStorage.local.setItem(this.LOG_KEY, JSON.stringify(list)); }
        catch (e) {   // full: keep the newest half
            try { appStorage.local.setItem(this.LOG_KEY, JSON.stringify(list.slice(-Math.floor(this.LOG_MAX / 2)))); } catch (e2) { /* nothing more to do */ }
        }
        this.renderLog();
    },

    itemHtml: function(r) {
        return `<div class="beta-send__item" data-kind="${escapeHtml(r.kind)}" data-action="${escapeHtml(r.action)}">
                <p><span class="badge badge--info">${escapeHtml(r.kind)}</span> <strong>${escapeHtml(r.summary)}</strong></p>
                <p class="text-secondary text-sm">Recipients: <span class="beta-send__count">${Number(r.recipients) || 0}</span> (${escapeHtml(r.recipientsText)})</p>
                <pre class="beta-send__content">${escapeHtml(r.content)}</pre>
            </div>`;
    },

    // --- the sheet ---
    showSheet: function(record) {
        const modal = document.getElementById('modal-beta-would-send');
        const list = document.getElementById('beta-would-send-items');
        if (!modal || !list) return;
        if (modal.classList.contains('hidden')) this._sheetItems = [];
        this._sheetItems.push(record);
        list.innerHTML = this._sheetItems.map(r => this.itemHtml(r)).join('');
        if (modal.classList.contains('hidden')) ui.showModal('modal-beta-would-send');
    },
    closeSheet: function() {
        this._sheetItems = [];
        ui.hideModal('modal-beta-would-send');
    },

    // Settings > Beta: newest first; tap one to see its content
    renderLog: function() {
        const el = document.getElementById('beta-would-send-log');
        if (!el) return;
        const list = this.readLog().slice().reverse();
        if (!list.length) { el.innerHTML = '<p class="text-secondary text-sm">Nothing stopped yet.</p>'; return; }
        el.innerHTML = list.map((r, i) => {
            const when = new Date(r.at);
            const time = isNaN(when) ? '' : when.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
            return `<details class="beta-log__row" data-action="${escapeHtml(r.action)}">
                <summary>${escapeHtml(time)} \u00b7 ${escapeHtml(r.kind)} \u00b7 ${escapeHtml(r.action)} \u00b7 ${Number(r.recipients) || 0} recipient${Number(r.recipients) === 1 ? '' : 's'}${r.automatic ? ' \u00b7 automatic' : ''}<br><span class="text-sm">${escapeHtml(r.summary)}</span></summary>
                <pre class="beta-send__content">${escapeHtml(r.content)}</pre>
            </details>`;
        }).join('');
    }
};

if (typeof document !== 'undefined') {
    const ready = () => betaSend.renderLog();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
}
