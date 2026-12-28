// ============================================
// PEOPLE (Beta B33, item i608; i461, i464, i467; Plan keys B51, B53, B57)
//  - contactLog: "Log a contact" on the student page's Notes tab. A contact is a note in today's notes
//    store (entityType 'student', so the old app shows it as a plain note), marked noteType 'contact',
//    with contactWho, contactHow, contactOn, the words in content, and an optional followUpOn with its
//    done state followUpDoneAt. A follow-up date makes exactly one task in today's Tasks store, linked
//    to the student as today's tasks are (linkedEntityType 'student') and back to its contact by
//    contactNoteId. Ticking that task (any way the app ticks a task) marks the follow-up done; editing
//    the date moves it; clearing the date or deleting the contact removes it. Hers alone: never sent,
//    never in a Hub or widget payload, a CSV export, the would-send log or any request.
//  - teamEmail: "Email the team" on the team page. One message to every member's school address
//    (the student's email field), held 30 s with Undo through B30's heldSend, then one request
//    (action send_team_email; a script half for META) through the webhook choke point (B02), so in
//    the beta it ends in one would-send record. When the hold ends, one team note
//    "Emailed the team: <subject> · <date>" ("· not sent: beta" in the beta). Nothing at the tap or after Undo.
//  - quickLook: openQuickLook(studentId), the one opener of the quick-look card (team, current
//    checkpoint, last rating, last note, and the accommodation flags on this device). Never in
//    Privacy mode: no opener is drawn, and an open card closes. It stores nothing and makes no request.
// ============================================

const contactLog = {
    WHO: ['Family', 'Student', 'Staff', 'Other'],
    HOW: ['Phone', 'Email', 'In person', 'Note home'],
    MODAL: 'modal-contact-log',
    _editing: null,      // { studentId, contact: the note's id or null } while the sheet is open (memory only)

    isContact: function(n) { return !!n && n.noteType === 'contact'; },

    shortDate: function(ymd) {
        const d = ymd ? parseDateString(ymd) : null;
        return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    },

    // The follow-up task's words. In Privacy mode the student's id, never the name.
    taskText: function(student, note) {
        const who = (typeof privacyMode !== 'undefined' && privacyMode.isOn())
            ? (student && student.anonId ? student.anonId : 'student ' + (student ? student.id : note.entityId))
            : displayName(student);
        return `Follow up: ${who} · contact of ${this.shortDate(note.contactOn)}`;
    },

    // ---- the sheet ----
    openSheet: async function(studentId, noteId) {
        const note = noteId != null ? await db.notes.get(noteId) : null;
        if (noteId != null && !this.isContact(note)) return;
        this._editing = { studentId, contact: note ? note.id : null };
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        document.getElementById('contact-log-title').textContent = note ? 'Edit contact' : 'Log a contact';
        set('contact-log-who', note ? note.contactWho : this.WHO[0]);
        set('contact-log-how', note ? note.contactHow : this.HOW[0]);
        set('contact-log-date', note ? note.contactOn : getTodayString());
        set('contact-log-text', note ? note.content : '');
        set('contact-log-followup', note && note.followUpOn ? note.followUpOn : '');
        const status = document.getElementById('contact-log-error');
        if (status) status.textContent = '';
        if (typeof guards !== 'undefined') guards.markClean(this.MODAL);
        ui.showModal(this.MODAL);
    },

    closeSheet: function(force) {
        if (!force && typeof guards !== 'undefined' && guards.isDirty(this.MODAL) && !confirm('Close without saving? What you changed here will be lost.')) return false;
        if (typeof guards !== 'undefined') guards.markClean(this.MODAL);
        ui.hideModal(this.MODAL);
        this._editing = null;
        return true;
    },

    saveSheet: async function() {
        const ed = this._editing;
        if (!ed) return null;
        const val = id => (document.getElementById(id) || {}).value || '';
        const fields = {
            contactWho: val('contact-log-who'), contactHow: val('contact-log-how'),
            contactOn: val('contact-log-date'), content: val('contact-log-text').trim(),
            followUpOn: val('contact-log-followup') || null
        };
        const err = !this.WHO.includes(fields.contactWho) || !this.HOW.includes(fields.contactHow) ? 'Choose who and how.'
            : !DATE_ONLY_RE.test(fields.contactOn) ? 'Choose the date of the contact.'
            : !fields.content ? 'Write what was said.'
            : fields.followUpOn && !DATE_ONLY_RE.test(fields.followUpOn) ? 'The follow-up date is not a date.' : '';
        if (err) { document.getElementById('contact-log-error').textContent = err; return null; }
        const id = await this.save(ed.studentId, ed.contact, fields);
        this.closeSheet(true);
        ui.showToast(ed.contact != null ? 'Contact saved.' : 'Contact logged.', 'success');
        if (typeof pages !== 'undefined' && pages.studentDetail && pages.studentDetail.loadNotes) pages.studentDetail.loadNotes(ed.studentId);
        return id;
    },

    // Writes the contact and its one follow-up task together. Returns the note id.
    save: async function(studentId, noteId, fields) {
        const now = new Date().toISOString();
        let id = noteId;
        await db.transaction('rw', db.notes, db.tasks, db.students, async () => {
            const old = noteId != null ? await db.notes.get(noteId) : null;
            const dateMoved = !old || (old.followUpOn || null) !== (fields.followUpOn || null);
            const rec = {
                contactWho: fields.contactWho, contactHow: fields.contactHow, contactOn: fields.contactOn,
                content: fields.content, followUpOn: fields.followUpOn || null,
                followUpDoneAt: fields.followUpOn && !dateMoved && old ? (old.followUpDoneAt || null) : null,
                updatedAt: now
            };
            if (old) await db.notes.update(old.id, rec);
            else id = await db.notes.add({ entityType: 'student', entityId: studentId, noteType: 'contact', ...rec, createdAt: now });
            await this.syncTask(await db.notes.get(id));
        });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        return id;
    },

    // Exactly one task for a contact with a follow-up date; none without one
    syncTask: async function(note) {
        const tasks = (await db.tasks.toArray()).filter(t => t.contactNoteId != null && String(t.contactNoteId) === String(note.id));
        if (!note.followUpOn) { for (const t of tasks) await db.tasks.delete(t.id); return null; }
        const student = await db.students.get(note.entityId);
        const now = new Date().toISOString();
        const done = !!note.followUpDoneAt;
        const fields = { description: this.taskText(student, note), dueDate: note.followUpOn, linkedEntityType: 'student', linkedEntityId: note.entityId,
            completed: done, status: done ? 'completed' : 'pending', completedAt: done ? note.followUpDoneAt : null, updatedAt: now };
        const [keep, ...extra] = tasks;
        for (const t of extra) await db.tasks.delete(t.id);
        if (keep) { await db.tasks.update(keep.id, fields); return keep.id; }
        return db.tasks.add({ ...fields, priority: 'medium', type: 'manual', subtype: 'contact-followup', contactNoteId: note.id, createdAt: now });
    },

    remove: async function(noteId, studentId) {
        if (!confirm('Delete this contact? Its follow-up task goes too.')) return false;
        await db.transaction('rw', db.notes, db.tasks, async () => {
            await db.notes.delete(noteId);
            for (const t of (await db.tasks.toArray()).filter(t => t.contactNoteId != null && String(t.contactNoteId) === String(noteId))) await db.tasks.delete(t.id);
        });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        ui.showToast('Contact deleted.', 'success');
        if (typeof pages !== 'undefined' && pages.studentDetail && pages.studentDetail.loadNotes) pages.studentDetail.loadNotes(studentId);
        return true;
    },

    // A follow-up task was ticked or unticked (from any place that ticks tasks): its contact follows
    markDone: async function(contactNoteId, completed, completedAt) {
        const note = await db.notes.get(Number(contactNoteId));
        if (!this.isContact(note)) return;   // an orphan task (its contact deleted on another device): nothing to mark
        const at = completed ? (completedAt || new Date().toISOString()) : null;
        if ((note.followUpDoneAt || null) === at) return;
        await db.notes.update(note.id, { followUpDoneAt: at, updatedAt: new Date().toISOString() });
    },

    // The one listener for every way a task is ticked (Tasks page, the dashboard row, a swipe and its Undo)
    watchTasks: function() {
        if (typeof db === 'undefined' || !db.tasks || this._watching) return;
        this._watching = true;
        const self = this;
        db.tasks.hook('updating', function(mods, key, obj, tx) {
            if (!obj || obj.contactNoteId == null || !Object.prototype.hasOwnProperty.call(mods, 'completed')) return;
            if (!!mods.completed === !!obj.completed) return;
            const done = !!mods.completed, at = mods.completedAt || null, cid = obj.contactNoteId;
            tx.on('complete', () => { self.markDone(cid, done, at).catch(e => console.error('Contact follow-up:', e)); });
        });
    },

    // ---- the Notes tab's pieces ----
    metaLine: function(n) {
        const bits = [n.contactWho, n.contactHow, this.shortDate(n.contactOn)].filter(Boolean);
        let follow = '';
        if (n.followUpOn) follow = n.followUpDoneAt ? ` · Follow-up done` : ` · Follow up ${this.shortDate(n.followUpOn)}`;
        return bits.join(' · ') + follow;
    },

    init: function() {
        this.watchTasks();
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('contact-log-save', () => this.saveSheet());
        on('contact-log-cancel', () => this.closeSheet());
        on('contact-log-close', () => this.closeSheet());
        const fill = (id, list) => { const sel = document.getElementById(id); if (sel && !sel.options.length) list.forEach(v => sel.add(new Option(v, v))); };
        fill('contact-log-who', this.WHO);
        fill('contact-log-how', this.HOW);
        quickLook.init();
        teamEmail.init();
    }
};

const teamEmail = {
    MODAL: 'modal-team-email',
    ACTION: 'send_team_email',
    _team: null,     // { team, withEmail: [students], without: [students] } while the sheet is open
    _sending: {},

    members: async function(teamId) {
        const id = Number(teamId);
        const team = await db.teams.get(id);
        const rows = await db.teamMembers.where('teamId').equals(id).toArray();
        const students = (await Promise.all(rows.map(m => db.students.get(m.studentId)))).filter(s => s && !s.deletedAt);
        const seen = new Set();
        const list = students.filter(s => !seen.has(s.id) && seen.add(s.id)).sort(sortByStudentName);
        const email = s => String(s.email || '').trim();
        return { team, withEmail: list.filter(s => email(s)), without: list.filter(s => !email(s)) };
    },

    who: function(s) {
        return (typeof privacyMode !== 'undefined' && privacyMode.isOn()) ? (s.anonId || 'student ' + s.id) : displayName(s);
    },

    open: async function(teamId) {
        const m = await this.members(teamId);
        if (!m.team) return;
        this._team = m;
        const n = m.withEmail.length, k = m.without.length;
        document.getElementById('team-email-title').textContent = `Email the team: ${m.team.name}`;
        document.getElementById('team-email-count').textContent = `${n} ${n === 1 ? 'member' : 'members'}`;
        document.getElementById('team-email-names').textContent = m.withEmail.map(s => this.who(s)).join(', ');
        const missing = document.getElementById('team-email-missing');
        missing.textContent = k ? `${k} without an address (skipped): ${m.without.map(s => this.who(s)).join(', ')}` : '';
        missing.hidden = !k;
        document.getElementById('team-email-subject').value = '';
        document.getElementById('team-email-message').value = '';
        document.getElementById('team-email-error').textContent = '';
        document.getElementById('team-email-send').disabled = n === 0;
        if (typeof guards !== 'undefined') guards.markClean(this.MODAL);
        ui.showModal(this.MODAL);
    },

    close: function(force) {
        if (!force && typeof guards !== 'undefined' && guards.isDirty(this.MODAL) && !confirm('Close without sending? What you wrote will be lost.')) return false;
        if (typeof guards !== 'undefined') guards.markClean(this.MODAL);
        ui.hideModal(this.MODAL);
        return true;
    },

    // The request, in the shape today's student email action (send_feedback) uses: action, the
    // message's parts, one row per recipient (student id and school address; no names), and the token last
    body: function(team, students, subject, message, token) {
        return {
            action: 'send_team_email',
            teamName: team.name,
            subject,
            message,
            recipients: students.map(s => ({ studentId: s.id, email: String(s.email).trim() })),
            token
        };
    },

    send: async function() {
        const m = this._team;
        if (!m) return null;
        const subject = document.getElementById('team-email-subject').value.trim();
        const message = document.getElementById('team-email-message').value.trim();
        const err = !subject ? 'Write a subject.' : !message ? 'Write the message.' : !m.withEmail.length ? 'No member has a school address.' : '';
        if (err) { document.getElementById('team-email-error').textContent = err; return null; }
        const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
        if (!webhookUrl) { document.getElementById('team-email-error').textContent = 'Set up the email webhook in Settings first.'; return null; }
        const token = appStorage.local.getItem('webhook_token') || '';
        const team = m.team;
        const holdKey = 'team-email-' + team.id;   // heldSend's in-page key (device-only), not a stored record key
        if (this._sending[holdKey] || heldSend.isHeld(holdKey)) { ui.showToast('That is already waiting to send. Undo is on the bar.', 'info'); return false; }
        this._sending[holdKey] = true;
        this.close(true);
        try {
            const response = await heldSend.hold({ key: holdKey, what: 'the team email', urlKeys: ['webhook_absent', 'webhook_wildcat'],
                after: { type: 'team-email', teamId: team.id, subject } }, webhookUrl, {
                method: 'POST',
                body: JSON.stringify(this.body(team, m.withEmail, subject, message, token))
            });
            if (!response) return null;   // undone, or already waiting: nothing was sent, nothing logged
            const result = await response.json();
            if (!result || result.status !== 'success') throw new Error((result && result.message) || 'no reply from the script');
            await this.logSent(team.id, subject, betaSend.stopped(result));
            sendWords.toast('The team email: sent', 'success', 'the team email not sent');
            return result;
        } catch (e) {
            console.error('Team email failed:', e);
            ui.showToast(`The team email failed to send (${e.message}). Nothing was logged.`, 'error', 8000);
            return null;
        } finally { delete this._sending[holdKey]; }
    },

    // The one team note, written when the hold ends (never at the tap, never after Undo)
    logSent: async function(teamId, subject, stopped) {
        const now = new Date();
        const date = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        await db.notes.add({ entityType: 'team', entityId: Number(teamId), content: `Emailed the team: ${subject} · ${date}${stopped ? ' · not sent: beta' : ''}`,
            createdAt: now.toISOString(), updatedAt: now.toISOString() });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        if (document.getElementById('notes-list-team') && typeof notesManager !== 'undefined') notesManager.loadNotes('team', teamId, 'notes-list-team');
    },

    init: function() {
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('team-email-send', () => this.send());
        on('team-email-cancel', () => this.close());
        on('team-email-close', () => this.close());
    }
};

const quickLook = {
    MODAL: 'modal-quick-look',
    _open: null,

    private: function() { return typeof privacyMode !== 'undefined' && privacyMode.isOn(); },

    // The opener: one labelled button (44 px or more), drawn only outside Privacy mode
    buttonHtml: function(student) {
        if (this.private() || !student) return '';
        return `<button type="button" class="btn btn--ghost quick-look-btn" data-quick-look="${Number(student.id)}" aria-label="Quick look: ${escapeHtml(displayName(student))}">${icon('search')}<span>Quick look</span></button>`;
    },

    // Wires every opener inside `root`; a tap opens the card and goes no further (the row's own tap stays)
    wire: function(root) {
        if (!root) return;
        root.querySelectorAll('[data-quick-look]').forEach(b => {
            if (b.dataset.qlWired) return;
            b.dataset.qlWired = '1';
            b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); openQuickLook(Number(b.dataset.quickLook)); });
        });
    },

    // The card's facts for one student (read only)
    facts: async function(studentId) {
        const id = Number(studentId);
        const student = await db.students.get(id);
        if (!student || student.deletedAt) return null;
        // Team: the student's team in their own course first
        const memberships = await db.teamMembers.where('studentId').equals(id).toArray();
        const teams = excludeDeleted((await Promise.all(memberships.map(m => db.teams.get(m.teamId)))).filter(Boolean));
        const team = teams.find(t => String(t.classId) === String(student.classId)) || teams[0] || null;
        const teamCount = team ? new Set((await db.teamMembers.where('teamId').equals(team.id).toArray()).map(m => String(m.studentId))).size : 0;
        // Current checkpoint on the active assignment: the first checkpoint, by number, the student has not
        // completed (the rule of the assignment page's "Working on CP n", activityDetail.js, R3's count)
        const cls = student.classId != null ? await db.classes.get(student.classId) : null;
        const act = cls && typeof homeView !== 'undefined' ? await homeView.activeAssignment(cls) : null;
        let checkpoint = null;
        if (act) {
            const cps = excludeDeleted(await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((a, b) => a.number - b.number);
            const done = new Set((await db.checkpointCompletions.where('studentId').anyOf([id, String(id)]).toArray()).filter(c => c.completed).map(c => c.checkpointId));
            const cur = cps.find(cp => !done.has(cp.id));
            checkpoint = { activity: act.name, cp: cur ? `CP ${cur.number}: ${cur.title || ''}`.trim() : (cps.length ? 'All checkpoints done' : 'No checkpoints') };
        }
        // Last rating: the newest skill level saved for the student
        const levels = excludeDeleted(await db.skillLevels.where('studentId').anyOf([id, String(id)]).toArray());
        const when = r => r.demonstratedAt || r.createdAt || r.updatedAt || '';   // when it was rated, not when a later pass touched the row
        levels.sort((a, b) => String(when(b)).localeCompare(String(when(a))));
        let rating = null;
        if (levels[0]) {
            const skill = await db.skills.get(levels[0].skillId);
            rating = { skill: skill ? skill.name : 'Skill', level: levels[0].level, date: when(levels[0]) };
        }
        // Last note: her newest note on the student, a contact included
        const notes = (await db.notes.where('entityType').equals('student').toArray()).filter(n => String(n.entityId) === String(id));
        notes.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const note = notes[0] ? { line: String(notes[0].content || '').split('\n')[0], date: notes[0].createdAt, contact: contactLog.isContact(notes[0]) } : null;
        // The accommodation flags on this device (B28), read with the student row
        const flags = typeof accommodations !== 'undefined' ? accommodations.flagsFor(student) : [];
        return { student, team, teamCount, checkpoint, rating, note, flags };
    },

    dateText: function(iso) {
        const d = iso ? new Date(iso) : null;
        return d && !isNaN(d) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    },

    open: async function(studentId) {
        if (this.private()) return false;
        const f = await this.facts(studentId);
        if (!f || this.private()) return false;
        const row = (label, value) => `<div class="card__row quick-look__row"><span class="card__label">${escapeHtml(label)}</span><span class="quick-look__value">${value}</span></div>`;
        const flags = f.flags.length ? f.flags.map(x => escapeHtml(x.label + (x.days ? ` (${x.days} school days)` : ''))).join(', ') : 'None on this device';
        document.getElementById('quick-look-title').textContent = displayName(f.student);
        document.getElementById('quick-look-body').innerHTML = [
            row('Team', f.team ? `${escapeHtml(f.team.name)} · ${f.teamCount} ${f.teamCount === 1 ? 'member' : 'members'}` : 'No team'),
            row('Current checkpoint', f.checkpoint ? `${escapeHtml(f.checkpoint.activity)} · ${escapeHtml(f.checkpoint.cp)}` : 'No active assignment'),
            row('Last rating', f.rating ? `${escapeHtml(f.rating.skill)} · ${escapeHtml(f.rating.level)} · ${escapeHtml(this.dateText(f.rating.date))}` : 'No ratings yet'),
            row('Last note', f.note ? `${f.note.contact ? 'Contact · ' : ''}${escapeHtml(f.note.line)} · ${escapeHtml(this.dateText(f.note.date))}` : 'No notes yet'),
            row('Accommodations', flags)
        ].join('');
        this._open = f.student.id;
        ui.showModal(this.MODAL);
        return true;
    },

    close: function() {
        const m = document.getElementById(this.MODAL);
        if (m && !m.classList.contains('hidden')) ui.hideModal(this.MODAL);
        const body = document.getElementById('quick-look-body');
        if (body) body.innerHTML = '';
        this._open = null;
    },

    init: function() {
        const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        on('quick-look-close', () => this.close());
        on('quick-look-done', () => this.close());
        on('quick-look-open-page', () => { const id = this._open; this.close(); if (id != null) router.navigate('student-detail', id); });
    }
};

// The one way to open the quick-look card
function openQuickLook(studentId) { return quickLook.open(studentId); }

contactLog.watchTasks();   // at load, before anything can tick a task

if (typeof document !== 'undefined') {
    const peopleReady = () => contactLog.init();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', peopleReady); else peopleReady();
}
