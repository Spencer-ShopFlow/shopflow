// ============================================
// CONTRACT REPORT — item i411: deliverable marks in the Grading tab, and a printable contract report
//
// Part A, the marks. Each mark is its own row in `notes` (no Dexie change):
//   { entityType: 'deliverable-mark', entityId: <studentId>, activityId, deliverable: <trimmed text>,
//     status: '' | 'complete' | 'incomplete' | 'missing', comment: <one line>, content: '' }
//   - One row per student, assignment and deliverable, so a mark never touches the submission row
//     (grades, scores, feedback) and two devices' marks merge per deliverable: the Drive sync copies
//     notes rows by uid, and the reader keeps the newest row per (student, assignment, deliverable)
//     (identity.survives: newer updatedAt, then smaller uid), so both devices pick the same one.
//   - entityId and activityId are translated per device after the cutover (identity.REFS.notes and
//     identity.TYPED.notes 'deliverable-mark' → students).
//   - Keyed by the deliverable's text. A deliverable renamed or removed in Full Edit keeps its old
//     marks; the Grading tab lists them under "No longer on the list" and they never print.
//   - REPORT ONLY: nothing else reads these rows. Not the Hub Sheet, the widget, Classroom,
//     Progressbook, the analytics export, any email or the mastery engine (they read other
//     entityTypes or other tables).
// Part B, the printable report: read-only (toArray/get only). The teacher's comment lives only in
// the text box on screen. Printed inside #app (window.print), so the PIN lock hides it and the
// student's name never leaves this device.
// ============================================

const contractReport = {
    TYPE: 'deliverable-mark',
    STATUSES: ['complete', 'incomplete', 'missing'],
    LABELS: { '': 'Not marked', complete: 'Complete', incomplete: 'Incomplete', missing: 'Missing' },
    MARKS: { '': '–', complete: '✓', incomplete: '!', missing: '✗' },
    LEVELS: ['Beginning', 'Developing', 'Proficient', 'Advanced'],
    _panel: null,   // { activityId, deliverables, students, teams }
    _screen: null,  // { activityId, studentIds }

    // The contract's deliverables, as Full Edit shows them: a list of strings, or one string as one item
    deliverablesOf: function(activity) {
        const v = activity && activity.contractBrief ? activity.contractBrief.deliverables : null;
        const list = Array.isArray(v) ? v : (v == null || v === '' ? [] : [String(v)]);
        return list.map(x => this.keyOf(x)).filter(Boolean);
    },

    keyOf: function(text) { return String(text == null ? '' : text).trim(); },

    cleanComment: function(text) { return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 200); },

    isContract: function(activity) {
        return !!(activity && (activity.contractCode || activity.contractBrief));
    },

    // ── Part A: reading and writing marks ──
    newest: function(rows) {
        let best = null;
        for (const r of rows) {
            if (!best) { best = r; continue; }
            if (typeof identity !== 'undefined' ? identity.survives(r, best) : String(r.updatedAt || '') > String(best.updatedAt || '')) best = r;
        }
        return best;
    },

    // Pure: rows → Map studentId(text) → Map deliverable → { status, comment, id, updatedAt }
    resolve: function(rows, activityId) {
        const S = x => String(x);
        const groups = new Map();
        for (const r of rows || []) {
            if (!r || r.deletedAt || r.entityType !== this.TYPE || S(r.activityId) !== S(activityId)) continue;
            const k = S(r.entityId) + '\u0000' + this.keyOf(r.deliverable);
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(r);
        }
        const out = new Map();
        for (const rowsFor of groups.values()) {
            const r = this.newest(rowsFor);
            const sid = S(r.entityId);
            if (!out.has(sid)) out.set(sid, new Map());
            out.get(sid).set(this.keyOf(r.deliverable), {
                status: this.STATUSES.includes(r.status) ? r.status : '', comment: this.cleanComment(r.comment), id: r.id, updatedAt: r.updatedAt || ''
            });
        }
        return out;
    },

    rowsFor: async function(activityId) {
        return (await db.notes.where('entityType').equals(this.TYPE).toArray()).filter(r => String(r.activityId) === String(activityId));
    },

    load: async function(activityId) {
        return this.resolve(await this.rowsFor(activityId), activityId);
    },

    // One mark: patch is { status } and/or { comment }. Updates the row the reader shows (the newest),
    // or adds one. The sync hook stamps updatedAt, so this mark becomes the newest everywhere.
    setMark: async function(activityId, studentId, deliverable, patch) {
        const key = this.keyOf(deliverable);
        if (!key) return;
        await db.transaction('rw', db.notes, async () => {
            const rows = (await this.rowsFor(activityId)).filter(r => !r.deletedAt && String(r.entityId) === String(studentId) && this.keyOf(r.deliverable) === key);
            const cur = this.newest(rows);
            const next = {
                status: patch && 'status' in patch ? (this.STATUSES.includes(patch.status) ? patch.status : '') : (cur && this.STATUSES.includes(cur.status) ? cur.status : ''),
                comment: patch && 'comment' in patch ? this.cleanComment(patch.comment) : (cur ? this.cleanComment(cur.comment) : '')
            };
            if (cur) {
                if ((cur.status || '') === next.status && this.cleanComment(cur.comment) === next.comment) return;
                await db.notes.update(cur.id, { status: next.status, comment: next.comment });
            } else {
                if (!next.status && !next.comment) return;
                await db.notes.add({ entityType: this.TYPE, entityId: studentId, activityId, deliverable: key, status: next.status, comment: next.comment, content: '' });
            }
        });
    },

    // Copies a status (never a comment) to every member. Asks first when any member already has a
    // different status; Cancel writes nothing. Returns the number of students changed, or -1 on Cancel.
    copyToTeam: async function(activityId, studentIds, deliverable, status) {
        if (!this.STATUSES.includes(status)) return 0;
        const key = this.keyOf(deliverable);
        const marks = await this.load(activityId);
        const cur = sid => { const m = marks.get(String(sid)); const x = m && m.get(key); return x ? x.status : ''; };
        const differ = studentIds.filter(sid => cur(sid) && cur(sid) !== status);
        if (differ.length) {
            const n = differ.length;
            const ok = window.confirm(`${n} ${n === 1 ? 'student on this team already has' : 'students on this team already have'} a different status for "${key}". Replace ${n === 1 ? 'it' : 'them'} with ${this.LABELS[status]}?`);
            if (!ok) return -1;
        }
        let changed = 0;
        for (const sid of studentIds) {
            if (cur(sid) === status) continue;
            await this.setMark(activityId, sid, key, { status });
            changed++;
        }
        return changed;
    },

    // ── Part A: the Grading tab panel ──
    teamGroups: function(students, teams, teamMembers) {
        const S = x => String(x);
        const ids = new Set(students.map(s => S(s.id)));
        const placed = new Set();
        const groups = [];
        for (const t of (teams || []).slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))) {
            const memberIds = new Set((teamMembers || []).filter(m => !m.deletedAt && S(m.teamId) === S(t.id)).map(m => S(m.studentId)));
            const members = students.filter(s => memberIds.has(S(s.id)) && !placed.has(S(s.id)));
            if (!members.length) continue;
            members.forEach(s => placed.add(S(s.id)));
            groups.push({ teamId: t.id, name: t.name || 'Team', students: members });
        }
        const rest = students.filter(s => ids.has(S(s.id)) && !placed.has(S(s.id)));
        if (rest.length) groups.push({ teamId: null, name: 'No team', students: rest });
        return groups;
    },

    renderPanel: async function(activity, students) {
        let el = document.getElementById('activity-deliverables');
        if (!el) return;
        if (!this.isContract(activity)) { el.innerHTML = ''; el.classList.add('hidden'); this._panel = null; return; }
        el.classList.remove('hidden');
        const data = (typeof pages !== 'undefined' && pages.activityDetail && pages.activityDetail._data) || {};
        const deliverables = this.deliverablesOf(activity);
        const groups = this.teamGroups(students, data.teams || [], excludeDeleted(data.allTeamMembers || []));
        this._panel = { activityId: activity.id, deliverables, studentIds: students.map(s => s.id), groups };
        const marks = await this.load(activity.id);
        const E = escapeHtml;
        // Beta B18: names on the panel follow Privacy mode (s920: the id in place of the name); the printed report is unchanged
        const nm = s => (typeof pages !== 'undefined' && pages.activityDetail && pages.activityDetail.nameOf) ? pages.activityDetail.nameOf(s) : displayName(s);
        const openTeams = new Set([...el.querySelectorAll('details[data-deliv-team]')].filter(d => d.open).map(d => d.getAttribute('data-deliv-team')));

        let html = `<div class="deliv-panel__head">
                <h3 class="deliv-panel__title">Deliverables</h3>
                <span class="deliv-panel__note">For the contract report only: marks never change a rating, score, export or grade.</span>
                <span style="flex: 1;"></span>
                <button type="button" class="btn btn--secondary deliv-panel__btn" id="contract-report-print-all" onclick="contractReport.openForClass()">${icon('printer')}Print for the whole class</button>
            </div>`;
        if (!deliverables.length) {
            html += '<p class="deliv-panel__empty" id="deliv-empty">This assignment lists no deliverables. Add them in Full Edit, Contract Brief.</p>';
        }
        const opt = (v, cur) => `<option value="${v}"${cur === v ? ' selected' : ''}>${E(v ? this.LABELS[v] : '—')}</option>`;
        groups.forEach((g, gi) => {
            const gkey = g.teamId == null ? 'none' : String(g.teamId);
            let marked = 0;
            g.students.forEach(s => deliverables.forEach(d => { const m = marks.get(String(s.id)); if (m && m.get(d) && m.get(d).status) marked++; }));
            const total = g.students.length * deliverables.length;
            html += `<details class="deliv-team" data-deliv-team="${E(gkey)}"${openTeams.has(gkey) ? ' open' : ''}>
                <summary class="deliv-team__summary"><strong>${E(g.name)}</strong> · ${g.students.length} student${g.students.length === 1 ? '' : 's'}${total ? ` · ${marked} of ${total} marked` : ''}</summary>
                <div class="deliv-team__body"><table class="deliv-table"><thead><tr><th class="deliv-table__d">Deliverable</th>${g.teamId != null ? '<th class="deliv-table__team">Whole team</th>' : ''}${g.students.map(s =>
                    `<th class="deliv-table__s" data-student-id="${E(String(s.id))}">${E(nm(s))}<br><button type="button" class="btn btn--secondary deliv-panel__btn deliv-print-one" onclick="contractReport.openForStudent(${JSON.stringify(s.id).replace(/"/g, '&quot;')})">${icon('printer')}Print contract report</button></th>`).join('')}</tr></thead><tbody>`;
            deliverables.forEach((d, di) => {
                html += `<tr data-d-index="${di}"><td class="deliv-table__d">${E(d)}</td>`;
                if (g.teamId != null) {
                    html += `<td class="deliv-table__team"><select class="form-select deliv-copy" aria-label="Set for the whole team" data-group="${gi}" data-d-index="${di}" onchange="contractReport.onCopy(this)"><option value="">Set for team…</option>${this.STATUSES.map(v => `<option value="${v}">${this.LABELS[v]}</option>`).join('')}</select></td>`;
                }
                g.students.forEach(s => {
                    const m = marks.get(String(s.id));
                    const cur = (m && m.get(d)) || { status: '', comment: '' };
                    const sid = E(String(s.id));
                    html += `<td class="deliv-table__s"><select class="form-select deliv-status deliv-status--${cur.status || 'none'}" aria-label="Status" data-student-id="${sid}" data-d-index="${di}" onchange="contractReport.onStatus(this)">${opt('', cur.status)}${this.STATUSES.map(v => opt(v, cur.status)).join('')}</select>
                        <input type="text" class="form-input deliv-comment" maxlength="200" placeholder="Comment (optional)" aria-label="Comment" data-student-id="${sid}" data-d-index="${di}" value="${E(cur.comment)}" onchange="contractReport.onComment(this)"></td>`;
                });
                html += '</tr>';
            });
            html += '</tbody></table>';
            // Marks whose deliverable is no longer on the list: shown here, never printed
            const old = [];
            g.students.forEach(s => {
                const m = marks.get(String(s.id));
                if (!m) return;
                for (const [d, x] of m) if (!deliverables.includes(d) && (x.status || x.comment)) old.push({ s, d, x });
            });
            if (old.length) {
                html += `<div class="deliv-old"><strong>No longer on the list</strong> <span class="deliv-panel__note">(kept, not printed)</span><ul>${old.map(o =>
                    `<li class="deliv-old__item" data-student-id="${E(String(o.s.id))}">${E(nm(o.s))}: “${E(o.d)}”: ${E(this.LABELS[o.x.status])}${o.x.comment ? ' · ' + E(o.x.comment) : ''}</li>`).join('')}</ul></div>`;
            }
            html += '</div></details>';
        });
        el.innerHTML = html;
    },

    _deliverableAt: function(i) {
        const p = this._panel;
        return p ? p.deliverables[Number(i)] : undefined;
    },

    _studentIdFrom: function(attr) {
        const p = this._panel;
        return p ? p.studentIds.find(id => String(id) === String(attr)) : undefined;
    },

    onStatus: async function(sel) {
        const p = this._panel, d = this._deliverableAt(sel.dataset.dIndex), sid = this._studentIdFrom(sel.dataset.studentId);
        if (!p || d === undefined || sid === undefined) return;
        try {
            await this.setMark(p.activityId, sid, d, { status: sel.value });
            sel.className = `form-select deliv-status deliv-status--${sel.value || 'none'}`;
            await this.refreshCounts();
        } catch (err) {
            console.error('Deliverable mark failed', err);
            ui.showToast('Could not save the mark', 'error');
        }
    },

    onComment: async function(input) {
        const p = this._panel, d = this._deliverableAt(input.dataset.dIndex), sid = this._studentIdFrom(input.dataset.studentId);
        if (!p || d === undefined || sid === undefined) return;
        try {
            await this.setMark(p.activityId, sid, d, { comment: input.value });
        } catch (err) {
            console.error('Deliverable comment failed', err);
            ui.showToast('Could not save the comment', 'error');
        }
    },

    onCopy: async function(sel) {
        const p = this._panel, d = this._deliverableAt(sel.dataset.dIndex), g = p && p.groups[Number(sel.dataset.group)];
        const status = sel.value;
        sel.value = '';
        if (!p || d === undefined || !g || !status) return;
        try {
            const n = await this.copyToTeam(p.activityId, g.students.map(s => s.id), d, status);
            if (n >= 0) ui.showToast(`${this.LABELS[status]} set for ${g.name} (${n} changed)`, 'success');
            await this.rerender();
        } catch (err) {
            console.error('Team copy failed', err);
            ui.showToast('Could not copy the status to the team', 'error');
        }
    },

    rerender: async function() {
        const p = this._panel;
        if (!p) return;
        const activity = await db.activities.get(p.activityId);
        const all = p.groups.flatMap(g => g.students);
        const order = new Map(p.studentIds.map((id, i) => [String(id), i]));
        all.sort((a, b) => order.get(String(a.id)) - order.get(String(b.id)));
        if (activity) await this.renderPanel(activity, all);
    },

    refreshCounts: async function() {
        // The summary counts only; keeps focus in the table
        const p = this._panel;
        const el = document.getElementById('activity-deliverables');
        if (!p || !el) return;
        const marks = await this.load(p.activityId);
        p.groups.forEach(g => {
            const gkey = g.teamId == null ? 'none' : String(g.teamId);
            const sum = el.querySelector(`details[data-deliv-team="${CSS.escape(gkey)}"] > summary`);
            if (!sum) return;
            let marked = 0;
            g.students.forEach(s => p.deliverables.forEach(d => { const m = marks.get(String(s.id)); if (m && m.get(d) && m.get(d).status) marked++; }));
            const total = g.students.length * p.deliverables.length;
            sum.innerHTML = `<strong>${escapeHtml(g.name)}</strong> · ${g.students.length} student${g.students.length === 1 ? '' : 's'}${total ? ` · ${marked} of ${total} marked` : ''}`;
        });
    },

    // ── Part B: the report ──
    // The overall contract level: each skill's latest rating on this assignment → level points
    // (the class config's levelValues, 50 / 70 / 85 / 100 by default), averaged, and turned into a
    // level by the engine's own masteryEngine.levelFor. A rating belongs to this assignment when
    // skillObservations.activityId is this activity's id (Grading tab and checkpoint ratings both set it).
    overall: function(observations, studentId, activityId, skills, cfg) {
        const S = x => String(x);
        const visible = new Map((skills || []).filter(s => !isSkillHidden(s)).map(s => [S(s.id), s]));
        const bySkill = new Map();
        for (const o of observations || []) {
            if (!o || o.deletedAt || S(o.studentId) !== S(studentId) || S(o.activityId) !== S(activityId)) continue;
            if (!visible.has(S(o.skillId)) || !masteryEngine.LEVEL_KEYS[o.rating]) continue;
            if (!bySkill.has(S(o.skillId))) bySkill.set(S(o.skillId), []);
            bySkill.get(S(o.skillId)).push(o);
        }
        const rated = [];
        for (const [sid, obs] of bySkill) {
            const ordered = masteryEngine.ordered(obs);
            const last = ordered[ordered.length - 1];
            if (!last) continue;
            const sk = visible.get(sid);
            const a = progressReport.anchorsFor(sk.name || '', last.rating);
            rated.push({ skillId: sid, name: sk.name || '', rating: last.rating, value: masteryEngine.valueOf(last.rating, cfg), date: progressReport.shortDate(masteryEngine.observedTime(last)),
                nowText: a.now, nextLevel: a.now && a.nextText ? a.next : null, nextText: a.now ? a.nextText : '' });
        }
        rated.sort((a, b) => a.name.localeCompare(b.name) || a.skillId.localeCompare(b.skillId, undefined, { numeric: true }));
        if (!rated.length) return { level: null, average: null, skills: [] };
        const average = rated.reduce((t, r) => t + r.value, 0) / rated.length;
        return { level: masteryEngine.levelFor(average, cfg), average, skills: rated };
    },

    // Pure: one student's report. d: { student, activity, className, period, marks (Map deliverable →
    // mark, this student's), observations, skills, cfg, comment }
    build: function(d) {
        const deliverables = this.deliverablesOf(d.activity);
        const m = d.marks || new Map();
        const items = deliverables.map(text => {
            const x = m.get(text) || { status: '', comment: '' };
            return { text, status: x.status || '', comment: x.comment || '' };
        });
        const ov = this.overall(d.observations, d.student.id, d.activity.id, d.skills, d.cfg);
        return {
            studentId: String(d.student.id),
            name: typeof displayName === 'function' ? displayName(d.student) : `${d.student.firstName || ''} ${d.student.lastName || ''}`.trim(),
            activityName: d.activity.name || '',
            startDate: d.activity.startDate || '', dueDate: d.activity.endDate || d.activity.dueDate || '',
            className: d.className || '', period: d.period || '',
            overall: ov,
            deliverables: items,
            complete: items.filter(i => i.status === 'complete').length,
            comment: this.cleanComment(d.comment)
        };
    },

    // Pure: the printable sheet for one student
    html: function(r) {
        const E = escapeHtml;
        const sd = progressReport.shortDate;
        const dates = [r.startDate ? 'Start ' + sd.call(progressReport, r.startDate) : '', r.dueDate ? 'Due ' + sd.call(progressReport, r.dueDate) : ''].filter(Boolean).join(' · ');
        const where = [r.className, r.period ? 'Period ' + r.period : ''].filter(Boolean).join(' · ');
        const ov = r.overall;
        const skillRows = ov.skills.map(s => `<tbody class="progress-report__block${s.nowText ? ' progress-report__block--desc' : ''}"><tr class="progress-report__skill contract-report__skill" data-skill-id="${E(s.skillId)}">
                <td>${E(s.name)}</td><td class="progress-report__level">${E(s.rating)}</td><td class="progress-report__trend">${E(s.date)}</td></tr>${s.nowText ? `<tr class="progress-report__desc-row"><td colspan="3" class="progress-report__desc">
                <div class="progress-report__now">Now (${E(s.rating)}): ${E(s.nowText)}</div>${s.nextLevel && s.nextText ? `<div class="progress-report__next-level">Next (${E(s.nextLevel)}): ${E(s.nextText)}</div>` : ''}</td></tr>` : ''}</tbody>`).join('');
        const delivRows = r.deliverables.map(i => {
            const strong = i.status === 'missing' || i.status === 'incomplete';
            return `<tr class="contract-report__deliv contract-report__deliv--${i.status || 'none'}"><td class="contract-report__mark">${this.MARKS[i.status]}</td><td>${E(i.text)}</td><td class="contract-report__status">${strong ? `<strong>${E(this.LABELS[i.status].toUpperCase())}</strong>` : E(this.LABELS[i.status])}</td><td>${E(i.comment)}</td></tr>`;
        }).join('');
        return `<article class="contract-report__page" data-student-id="${E(r.studentId)}">
            <header class="progress-report__head">
                <h2 class="progress-report__name">${E(r.name)}</h2>
                <div class="progress-report__meta">Contract report · ${E(r.activityName)}${dates ? ' · ' + E(dates) : ''}${where ? ' · ' + E(where) : ''}</div>
            </header>
            <section class="progress-report__marks" aria-label="Overall contract rating">
                <div class="progress-report__mark contract-report__overall"><span>Overall contract rating</span><strong>${ov.level ? E(ov.level) : 'Not rated yet'}</strong></div>
            </section>
            ${ov.skills.length ? `<p class="contract-report__from">From the latest rating on this contract for ${ov.skills.length === 1 ? 'this skill' : 'each of these ' + ov.skills.length + ' skills'}: ${ov.skills.map(s => E(s.name)).join(', ')}.</p>` : ''}
            <h3 class="progress-report__h3">Skills on this contract</h3>
            ${ov.skills.length ? `<table class="progress-report__table"><thead><tr><th>Skill</th><th>Rating</th><th>Rated</th></tr></thead>${skillRows}</table>` : '<p class="progress-report__none">No skills rated on this contract yet.</p>'}
            <h3 class="progress-report__h3">Deliverables</h3>
            ${r.deliverables.length ? `<p class="contract-report__count"><strong>${r.complete} of ${r.deliverables.length} deliverables complete</strong></p>
                <table class="progress-report__table contract-report__table"><thead><tr><th></th><th>Deliverable</th><th>Status</th><th>Comment</th></tr></thead><tbody>${delivRows}</tbody></table>`
                : '<p class="progress-report__none">This contract lists no deliverables.</p>'}
            <div class="progress-report__comment contract-report__comment${r.comment ? '' : ' hidden'}"><strong>Teacher comment:</strong> <span class="contract-report__comment-text">${E(r.comment)}</span></div>
        </article>`;
    },

    // ── Reading the database (toArray/get only; writes nothing) ──
    gather: async function(activityId, studentIds, comment) {
        const S = x => String(x);
        const activity = await db.activities.get(activityId);
        if (!activity) return [];
        const [cls, cfg, skills, observations, rows, students, enrollments, periodMap, activeYear] = await Promise.all([
            activity.classId != null ? db.classes.get(activity.classId) : null,
            activity.classId != null ? masteryEngine.configFor(activity.classId) : masteryEngine.mergeConfig(null),
            db.skills.toArray(),
            db.skillObservations.where('activityId').equals(activityId).toArray(),
            this.rowsFor(activityId),
            db.students.toArray(),
            db.enrollments.toArray(),
            db.settings.get('period-year-map'),
            getActiveSchoolYear()
        ]);
        const marks = this.resolve(rows, activityId);
        const periods = Object.entries((periodMap && periodMap.value) || {}).filter(([, c]) => S(c) === S(activity.classId)).map(([p]) => S(p));
        const out = [];
        for (const id of studentIds) {
            const student = students.find(s => S(s.id) === S(id));
            if (!student) continue;
            const period = [...new Set(enrollments.filter(e => S(e.studentId) === S(id) && periods.includes(S(e.period)) && (!e.schoolYear || e.schoolYear === activeYear)).map(e => S(e.period)))].sort().join(', ');
            out.push(this.build({ student, activity, className: cls ? cls.name : '', period, marks: marks.get(S(id)), observations, skills, cfg, comment }));
        }
        return out;
    },

    // ── The screen (inside #app, so the PIN lock hides it with the rest of the app) ──
    openForStudent: async function(studentId) {
        const p = this._panel;
        if (!p) return;
        await this.open(p.activityId, [studentId]);
    },

    openForClass: async function() {
        const p = this._panel;
        if (!p) return;
        await this.open(p.activityId, p.studentIds.slice());
    },

    open: async function(activityId, studentIds) {
        try {
            this._screen = { activityId, studentIds };
            let el = document.getElementById('contract-report-screen');
            if (!el) {
                el = document.createElement('div');
                el.id = 'contract-report-screen';
                el.className = 'progress-report-screen contract-report-screen';
                el.setAttribute('role', 'dialog');
                el.setAttribute('aria-modal', 'true');
                el.setAttribute('aria-label', 'Contract report');
                (document.getElementById('app') || document.body).appendChild(el);
            }
            const n = studentIds.length;
            el.innerHTML = `<div class="progress-report__toolbar">
                    <div class="progress-report__toolbar-row">
                        <strong>Contract report${n > 1 ? ` · ${n} students, one per page` : ''}</strong>
                        <span style="flex: 1;"></span>
                        <button type="button" class="btn btn--primary" id="contract-report-print" onclick="contractReport.print()">${icon('printer')}Print</button>
                        <button type="button" class="btn btn--secondary" id="contract-report-close" onclick="contractReport.close()">Close</button>
                    </div>
                    <label class="progress-report__comment-label" for="contract-report-comment">Comment for this printout (optional, one line, not saved${n > 1 ? ', printed on every page' : ''})</label>
                    <input type="text" id="contract-report-comment" class="form-input" maxlength="200" autocomplete="off" oninput="contractReport.setComment(this.value)">
                    <p class="form-helper" style="margin: 4px 0 0;">Nothing here is saved or changed. Students will see this page.</p>
                </div>
                <div class="progress-report__sheet contract-report__sheet" id="contract-report-sheet"></div>`;
            document.body.classList.add('contract-report-open');
            const reports = await this.gather(activityId, studentIds, '');
            const sheet = document.getElementById('contract-report-sheet');
            if (sheet) sheet.innerHTML = reports.length ? reports.map(r => this.html(r)).join('') : '<p>No students.</p>';
        } catch (err) {
            console.error('Contract report failed', err);
            ui.showToast('Failed to build the contract report', 'error');
        }
    },

    setComment: function(text) {
        const c = this.cleanComment(text);
        document.querySelectorAll('#contract-report-screen .contract-report__comment').forEach(block => {
            const span = block.querySelector('.contract-report__comment-text');
            if (span) span.textContent = c;
            block.classList.toggle('hidden', !c);
        });
    },

    print: function() { window.print(); },

    close: function() {
        const el = document.getElementById('contract-report-screen');
        if (el) el.remove();   // the comment goes with it
        document.body.classList.remove('contract-report-open');
        this._screen = null;
    }
};
