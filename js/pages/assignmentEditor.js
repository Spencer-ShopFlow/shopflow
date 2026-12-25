// ============================================
// Beta B19 (i623): the one editor, part 1 (board G4)
// One editor for an assignment, one section at a time, with one save bar.
//   pages.assignmentEditor.open(assignmentId, sectionId)   navigates to the editor page
//   pages.assignmentEditor.mount(assignmentId, sectionId)  draws it into #ae-root (B18's Edit tab mounts it the same way)
// Sections: Basics and dates, Checkpoints, Student guide (B20 builds it; a pointer to Full Edit for now),
// Skills and standards, Grading setup, Google Classroom, Student Hub.
// Today's Quick Edit and Full Edit stay as they are until B20 retires them.
// Save writes only what she changed (i611: a Save with no edits writes nothing and sends nothing).
// Fields the editor does not show (the guide fields, scoringType, contractBrief, ...) are never written.
// No inline handlers: every control is wired by the delegated listeners at the end of this file.
// ============================================

pages.assignmentEditor = {
    SECTIONS: [
        ['basics', 'Basics and dates'],
        ['checkpoints', 'Checkpoints'],
        ['guide', 'Student guide'],
        ['skills', 'Skills and standards'],
        ['grading', 'Grading setup'],
        ['classroom', 'Google Classroom'],
        ['hub', 'Student Hub'],
    ],
    SCOPE: 'page-assignment-editor',
    _id: null,
    _section: 'basics',
    _token: 0,
    _ready: 0,
    _ctx: null,      // what the editor loaded: the stored record, classes, skills, standards, completion counts
    _orig: null,     // the editable values as loaded (or as last saved)
    _draft: null,    // the editable values on screen
    _openedAt: null, // the record's updatedAt when it opened (s370: ask before saving over a newer copy)
    _newCpKey: 0,

    open: function(assignmentId, sectionId) {
        state.editorActivityId = assignmentId;
        state.editorSection = sectionId || 'basics';
        router.navigate('assignment-editor');
    },

    // Router entry
    render: function() {
        return this.mount(state.editorActivityId, state.editorSection);
    },

    _clone: function(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); },

    // Loads the assignment and draws the editor with one section open
    mount: async function(assignmentId, sectionId) {
        const token = ++this._token;
        const root = document.getElementById('ae-root');
        if (!root) return;
        this._id = assignmentId != null ? Number(assignmentId) : null;
        this._section = this.SECTIONS.some(s => s[0] === sectionId) ? sectionId : 'basics';
        // #135/#136 (i233): a checkpoint-removal confirmation never outlives the form it was given in
        pages.activityEdit._cpRemovalConfirmed.clear();
        const activity = this._id ? await db.activities.get(this._id) : null;
        if (token !== this._token) return;
        if (!activity || activity.deletedAt) {
            this._ctx = null;
            root.innerHTML = '<p class="ae-empty">This assignment is not on this device. <button type="button" class="btn btn--secondary" data-ae="back">Back to Assignments</button></p>';
            return;
        }
        const [classes, skills, standards, checkpoints, stdLinks, skillLinks] = await Promise.all([
            db.classes.toArray(),
            getVisibleSkills(),
            db.standards.toArray(),
            db.checkpoints.where('activityId').equals(this._id).toArray(),
            db.activityStandards.where('activityId').equals(this._id).toArray(),
            getLiveSkillLinks(this._id),
        ]);
        if (token !== this._token) return;
        checkpoints.sort((a, b) => (a.number || 0) - (b.number || 0));
        const cpIds = checkpoints.map(c => c.id);
        const counts = {};
        if (cpIds.length) {
            const comps = await db.checkpointCompletions.where('checkpointId').anyOf(cpIds).toArray();
            for (const c of comps) counts[c.checkpointId] = (counts[c.checkpointId] || 0) + 1;
        }
        const subs = await db.submissions.where('activityId').equals(this._id).toArray();
        if (token !== this._token) return;
        // s1010 (i071): the skills ticked are its live links plus any skill skillsAssessed lists without a link
        const visibleIds = new Set(skills.map(s => String(s.id)));
        const ticked = new Set(skillLinks.map(l => String(l.skillId)).filter(id => visibleIds.has(id)));
        const repairIds = [];
        for (const e of (Array.isArray(activity.skillsAssessed) ? activity.skillsAssessed : [])) {
            if (!e || e.skillId == null || ticked.has(String(e.skillId)) || !visibleIds.has(String(e.skillId))) continue;
            ticked.add(String(e.skillId));
            repairIds.push(String(e.skillId));
        }
        this._ctx = { activity, classes, skills, standards, checkpoints, counts, subs, repair: repairIds.length > 0, repairIds };
        // Google Classroom: today's controls (Full Edit's Classroom part, rows #166-#171, with #70's i302 fixes) are
        // shown in this section, loaded for this assignment by today's Full Edit render; Save writes what they hold
        this.returnClassroom();
        await pages.activityEdit.render(this._id);
        if (token !== this._token) return;
        this._crOpened = this._classroomNow();
        this._openedAt = activity.updatedAt || null;
        this._orig = this._valuesFrom(activity, checkpoints, stdLinks, [...ticked]);
        this._draft = this._clone(this._orig);
        this._draw();
        guards.markClean(this.SCOPE);
        this._ready = token;   // drawn for this open
    },

    // The values the editor edits, read from the stored rows
    _valuesFrom: function(activity, checkpoints, stdLinks, tickedSkills) {
        const pm = activity.pacingMilestones && typeof activity.pacingMilestones === 'object' ? activity.pacingMilestones : {};
        const crit = activity.rubric && Array.isArray(activity.rubric.criteria) ? activity.rubric.criteria : [];
        return {
            name: activity.name || '',
            description: activity.description || '',
            classId: activity.classId != null ? String(activity.classId) : '',
            startDate: activity.startDate || '',
            endDate: activity.endDate || '',
            behindListMode: behindList.modeOf(activity),
            formUrl: activity.formUrl || '',
            formSpreadsheetId: activity.formSpreadsheetId || '',
            sitePageUrl: activity.sitePageUrl || '',
            pacingAhead: pm.ahead || '',
            pacingOnTime: pm.onTime || '',
            pacingBehind: pm.behind || '',
            webxamCoverage: Array.isArray(activity.webxamCoverage) ? activity.webxamCoverage.map(String) : [],
            mapping: crit.map(c => ({ from: c.formQuestionFrom != null ? String(c.formQuestionFrom) : '', to: c.formQuestionTo != null ? String(c.formQuestionTo) : '' })),
            standards: [...new Set(stdLinks.map(l => String(l.standardId)))].sort(),
            skills: [...new Set(tickedSkills.map(String))].sort(),
            checkpoints: checkpoints.map(cp => this._cpValues(cp)),
        };
    },

    _cpValues: function(cp) {
        const levels = {};
        for (const e of (Array.isArray(cp.skillLevels) ? cp.skillLevels : [])) {
            if (!e || e.skillId == null) continue;
            const l = e.levels || {};
            levels[String(e.skillId)] = Object.fromEntries(LEVEL_LINE_ORDER.map(k => [k, l[k] != null ? String(l[k]).replace(/\r\n?/g, '\n') : '']));
        }
        return {
            key: 'cp' + cp.id,
            id: cp.id,
            title: cp.title || '',
            description: cp.description || '',
            suggestedDate: cp.suggestedDate || '',
            milestone: cp.milestone || '',
            lookFor: cp.lookFor || '',
            questions: (Array.isArray(cp.questions) ? cp.questions : []).map(q => ({ question: (q && q.question) || '', expectedResponse: (q && q.expectedResponse) || '' })),
            levels,
        };
    },

    // ── Counting changes ──
    FIELD_KEYS: ['name', 'description', 'classId', 'startDate', 'endDate', 'behindListMode', 'formUrl', 'formSpreadsheetId',
        'sitePageUrl', 'pacingAhead', 'pacingOnTime', 'pacingBehind', 'webxamCoverage', 'mapping', 'standards', 'skills'],

    _same: function(a, b) { return JSON.stringify(a) === JSON.stringify(b); },

    _changedFields: function() {
        if (!this._orig || !this._draft) return [];
        return this.FIELD_KEYS.filter(k => !this._same(this._orig[k], this._draft[k]));
    },

    // Checkpoints: one change per row edited, added or removed, and one if the order changed
    _cpChanges: function() {
        if (!this._orig || !this._draft) return { edited: [], added: [], removed: [], reordered: false };
        const before = new Map(this._orig.checkpoints.map(c => [c.key, c]));
        const after = this._draft.checkpoints;
        const edited = [], added = [];
        for (const c of after) {
            const was = before.get(c.key);
            if (!was) added.push(c);
            else if (!this._same(was, c)) edited.push(c);
        }
        const keys = new Set(after.map(c => c.key));
        const removed = this._orig.checkpoints.filter(c => !keys.has(c.key));
        const kept = this._orig.checkpoints.filter(c => keys.has(c.key)).map(c => c.key);
        const keptAfter = after.filter(c => before.has(c.key)).map(c => c.key);
        return { edited, added, removed, reordered: !this._same(kept, keptAfter) };
    },

    changeCount: function() {
        const cp = this._cpChanges();
        return this._changedFields().length + cp.edited.length + cp.added.length + cp.removed.length + (cp.reordered ? 1 : 0)
            + (this._classroomChanged() ? 1 : 0);
    },

    _updateBar: function() {
        const n = this.changeCount();
        const status = document.getElementById('ae-save-status');
        if (status) status.textContent = n ? `${n} change${n === 1 ? '' : 's'} not saved yet` : '';
        const undo = document.getElementById('ae-undo');
        if (undo) undo.disabled = n === 0;
        if (n) guards.markDirty(this.SCOPE); else guards.markClean(this.SCOPE);
    },

    // ── Drawing ──
    _draw: function() {
        const root = document.getElementById('ae-root');
        if (!root || !this._ctx) return;
        const a = this._ctx.activity;
        const cls = this._ctx.classes.find(c => String(c.id) === String(a.classId));
        root.innerHTML = `
            <div class="ae-head">
                <button type="button" class="btn btn--secondary" data-ae="back">Back to the assignment</button>
                <p class="ae-eyebrow">${escapeHtml(cls ? cls.name : 'No class')} · Edit</p>
                <h2 class="page-title" id="ae-title">${escapeHtml(a.name || 'Untitled assignment')}</h2>
            </div>
            <div class="ae-layout">
                <nav class="ae-nav" aria-label="Edit sections">
                    ${this.SECTIONS.map(([id, label]) => `<button type="button" class="ae-nav__item" data-ae-section="${id}"${id === this._section ? ' aria-current="true"' : ''}>${escapeHtml(label)}</button>`).join('')}
                </nav>
                <div class="ae-main">
                    <section class="ae-section card" id="ae-section" aria-labelledby="ae-section-title"></section>
                    <div class="save-bar ae-save-bar">
                        <span class="ae-status" id="ae-save-status" aria-live="polite"></span>
                        <button type="button" class="btn btn--secondary" id="ae-undo" data-ae="undo">Undo</button>
                        <button type="button" class="btn btn--primary" id="ae-save" data-ae="save">Save</button>
                    </div>
                </div>
            </div>`;
        this._drawSection();
        this._updateBar();
    },

    _drawSection: function() {
        const box = document.getElementById('ae-section');
        if (!box) return;
        const label = (this.SECTIONS.find(s => s[0] === this._section) || [])[1] || '';
        const body = this['_section_' + this._section] ? this['_section_' + this._section]() : '';
        this.returnClassroom();
        box.innerHTML = `<h3 class="section-title" id="ae-section-title">${escapeHtml(label)}</h3>${body}`;
        if (this._section === 'classroom') this._hostClassroom();
        document.querySelectorAll('#ae-root .ae-nav__item').forEach(b => {
            if (b.dataset.aeSection === this._section) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
        });
    },

    showSection: function(sectionId) {
        if (!this.SECTIONS.some(s => s[0] === sectionId)) return;
        this._section = sectionId;
        state.editorSection = sectionId;
        this._drawSection();
    },

    _field: function(key, label, opts = {}) {
        const v = this._draft[key] != null ? String(this._draft[key]) : '';
        const id = 'ae-f-' + key;
        const help = opts.help ? `<p class="form-helper">${escapeHtml(opts.help)}</p>` : '';
        if (opts.textarea) return `<div class="form-group"><label class="form-label" for="${id}">${escapeHtml(label)}</label><textarea id="${id}" class="form-input" rows="${opts.rows || 3}" data-ae-field="${key}">${escapeHtml(v)}</textarea>${help}</div>`;
        if (opts.options) return `<div class="form-group"><label class="form-label" for="${id}">${escapeHtml(label)}</label><select id="${id}" class="form-select" data-ae-field="${key}">${opts.options.map(([val, text]) => `<option value="${escapeHtml(val)}"${String(val) === v ? ' selected' : ''}>${escapeHtml(text)}</option>`).join('')}</select>${help}</div>`;
        return `<div class="form-group"><label class="form-label" for="${id}">${escapeHtml(label)}</label><input type="${opts.type || 'text'}" id="${id}" class="form-input" value="${escapeHtml(v)}" data-ae-field="${key}">${help}</div>`;
    },

    _section_basics: function() {
        const classOpts = [['', 'Select class...']].concat(this._ctx.classes.map(c => [String(c.id), c.name]));
        // A stored class that is no longer in the list is shown, so Save never changes it by accident
        if (this._draft.classId && !classOpts.some(o => o[0] === this._draft.classId)) classOpts.push([this._draft.classId, 'Class ' + this._draft.classId + ' (not in the list)']);
        return `
            <div class="ae-card">
                <h4 class="ae-sub">Basic info</h4>
                ${this._field('name', 'Assignment name')}
                ${this._field('description', 'Description', { textarea: true })}
                ${this._field('classId', 'Class', { options: classOpts })}
            </div>
            <div class="ae-card">
                <h4 class="ae-sub">Dates</h4>
                <div class="ae-two">
                    ${this._field('startDate', 'Start date', { type: 'date' })}
                    ${this._field('endDate', 'End date', { type: 'date' })}
                </div>
                ${this._field('behindListMode', 'Behind list', { options: behindList.MODES.map(m => [m, behindList.MODE_LABELS[m]]) })}
            </div>
            <div class="ae-foot">
                <button type="button" class="btn btn--secondary" data-ae="delete">Delete assignment</button>
                <p class="form-helper">It goes to Deleted items (Settings), where you can restore it.</p>
            </div>`;
    },

    _section_guide: function() {
        return `<p>What students see on the assignment page.</p>
            <p><button type="button" class="btn btn--secondary" data-ae="full-edit-guide">Edit the student guide in Full Edit for now</button></p>`;
    },

    _levelSkillsFor: function(cp) {
        // The skills a checkpoint's level lines cover: the skills it rates (skillsAssessable), then any with stored lines
        const stored = this._ctx.checkpoints.find(c => c.id === cp.id) || {};
        const byId = new Map(this._ctx.skills.map(s => [String(s.id), s]));
        const out = [];
        for (const id of (Array.isArray(stored.skillsAssessable) ? stored.skillsAssessable : [])) {
            const s = byId.get(String(id));
            if (s && !out.some(o => o.id === String(id))) out.push({ id: String(id), name: s.name, rated: true });
        }
        for (const e of (Array.isArray(stored.skillLevels) ? stored.skillLevels : [])) {
            if (!e || out.some(o => o.id === String(e.skillId))) continue;
            const s = byId.get(String(e.skillId));
            out.push({ id: String(e.skillId), name: s ? s.name : (e.skillName || 'Unknown skill'), rated: false });
        }
        return out;
    },

    _section_checkpoints: function() {
        const cps = this._draft.checkpoints;
        const rows = cps.map((cp, i) => {
            const n = i + 1;
            const stored = cp.id ? (this._ctx.checkpoints.find(c => c.id === cp.id) || {}) : {};
            const qa = cp.questions.map((q, j) => `
                <div class="ae-qa">
                    <input type="text" class="form-input" aria-label="Checkpoint ${n} question ${j + 1}" placeholder="Teacher asks or checks" value="${escapeHtml(q.question)}" data-ae-cp="${cp.key}" data-ae-qa="${j}" data-ae-qa-part="question">
                    <input type="text" class="form-input" aria-label="Checkpoint ${n} expected answer ${j + 1}" placeholder="Student should answer or show" value="${escapeHtml(q.expectedResponse)}" data-ae-cp="${cp.key}" data-ae-qa="${j}" data-ae-qa-part="expectedResponse">
                    <button type="button" class="btn btn--secondary" aria-label="Remove checkpoint ${n} question ${j + 1}" data-ae="qa-remove" data-ae-cp-key="${cp.key}" data-ae-qa-index="${j}">Remove</button>
                </div>`).join('');
            const recap = [['sinceLastCheckpoint', 'Since the last checkpoint'], ['beforeNextCheckpoint', 'Before the next checkpoint']]
                .filter(([k]) => Array.isArray(stored[k]) && stored[k].length)
                .map(([k, label]) => `<details class="ae-fold"><summary>From the guide: ${escapeHtml(label)}, ${stored[k].length} line${stored[k].length === 1 ? '' : 's'}</summary><ul>${stored[k].map(t => `<li>${escapeHtml(typeof t === 'string' ? t : JSON.stringify(t))}</li>`).join('')}</ul></details>`).join('');
            const skills = cp.id ? this._levelSkillsFor(cp) : [];
            const sa = Array.isArray(this._ctx.activity.skillsAssessed) ? this._ctx.activity.skillsAssessed : [];
            const levels = cp.id ? `<details class="ae-fold" data-ae-levels="${cp.key}"><summary>Level lines by skill (teacher only)</summary>${skills.length === 0
                ? '<p class="form-helper">This checkpoint rates no skills. (Which skills it rates comes from the contract guide.)</p>'
                : skills.map(s => {
                    const g = sa.find(x => x && String(x.skillId) === s.id);
                    return `<div class="ae-levels"><p class="ae-levels__name">${escapeHtml(s.name)}${s.rated ? '' : ' (not rated at this checkpoint)'}</p>${LEVEL_LINE_ORDER.map(level => {
                        const line = g && g.levels && g.levels[level] != null && String(g.levels[level]).trim() !== '' ? String(g.levels[level]) : '';
                        const v = (cp.levels[s.id] || {})[level] || '';
                        return `<label class="ae-level"><span>${escapeHtml(level)}</span><textarea class="form-input" rows="2" aria-label="Checkpoint ${n}, ${escapeHtml(s.name)}, ${level}" placeholder="${escapeHtml(line ? 'Uses the contract line: ' + line : 'No line')}" data-ae-cp="${cp.key}" data-ae-level-skill="${s.id}" data-ae-level="${level}">${escapeHtml(v)}</textarea></label>`;
                    }).join('')}</div>`;
                }).join('')}</details>` : '';
            return `<div class="ae-cp" data-ae-cp-row="${cp.key}">
                <div class="ae-cp__head"><span class="ae-cp__num">CP${n}</span>
                    <button type="button" class="btn btn--secondary" aria-label="Move checkpoint ${n} up" data-ae="cp-up" data-ae-cp-key="${cp.key}"${i === 0 ? ' disabled' : ''}>Up</button>
                    <button type="button" class="btn btn--secondary" aria-label="Move checkpoint ${n} down" data-ae="cp-down" data-ae-cp-key="${cp.key}"${i === cps.length - 1 ? ' disabled' : ''}>Down</button>
                    <button type="button" class="btn btn--secondary" aria-label="Remove checkpoint ${n}" data-ae="cp-remove" data-ae-cp-key="${cp.key}">Remove</button>
                </div>
                <div class="ae-two">
                    <div class="form-group"><label class="form-label" for="ae-cp-${cp.key}-title">Checkpoint ${n} title</label><input type="text" id="ae-cp-${cp.key}-title" class="form-input" value="${escapeHtml(cp.title)}" data-ae-cp="${cp.key}" data-ae-cp-field="title"></div>
                    <div class="form-group"><label class="form-label" for="ae-cp-${cp.key}-date">Checkpoint ${n} target date</label><input type="date" id="ae-cp-${cp.key}-date" class="form-input" value="${escapeHtml(cp.suggestedDate)}" data-ae-cp="${cp.key}" data-ae-cp-field="suggestedDate"></div>
                </div>
                <div class="form-group"><label class="form-label" for="ae-cp-${cp.key}-desc">Checkpoint ${n} description</label><input type="text" id="ae-cp-${cp.key}-desc" class="form-input" value="${escapeHtml(cp.description)}" data-ae-cp="${cp.key}" data-ae-cp-field="description"></div>
                <div class="form-group"><label class="form-label" for="ae-cp-${cp.key}-milestone">Checkpoint ${n} milestone (students see it)</label><input type="text" id="ae-cp-${cp.key}-milestone" class="form-input" value="${escapeHtml(cp.milestone)}" data-ae-cp="${cp.key}" data-ae-cp-field="milestone"></div>
                <div class="form-group"><label class="form-label" for="ae-cp-${cp.key}-lookfor">Checkpoint ${n} what to look for (teacher only)</label><textarea id="ae-cp-${cp.key}-lookfor" class="form-input" rows="2" data-ae-cp="${cp.key}" data-ae-cp-field="lookFor">${escapeHtml(cp.lookFor)}</textarea></div>
                <div class="ae-qas"><p class="form-label">Checkpoint ${n} questions and expected answers</p>${qa}
                    <button type="button" class="btn btn--secondary" data-ae="qa-add" data-ae-cp-key="${cp.key}">+ Add question</button></div>
                ${recap}${levels}
            </div>`;
        }).join('');
        return `
            ${cps.length ? rows : '<p class="ae-empty">No checkpoints yet.</p>'}
            <p><button type="button" class="btn btn--secondary" data-ae="cp-add">+ Add checkpoint</button></p>
            <div class="ae-card">
                <h4 class="ae-sub">Pacing guidance (teacher only)</h4>
                ${this._field('pacingAhead', 'Ahead', { textarea: true, rows: 2 })}
                ${this._field('pacingOnTime', 'On time', { textarea: true, rows: 2 })}
                ${this._field('pacingBehind', 'Behind', { textarea: true, rows: 2 })}
            </div>`;
    },

    // s1010 (i071): Full Edit's note for skills ticked from skillsAssessed without a link, in the editor's words
    _unlinkedNote: function() {
        const ids = (this._ctx.repairIds || []).filter(id => this._draft.skills.includes(id));
        if (!ids.length) return '';
        const names = ids.map(id => (this._ctx.skills.find(s => String(s.id) === id) || {}).name || ('Skill ' + id)).join(', ');
        const one = ids.length === 1;
        return `<p class="form-helper ae-note" id="ae-skills-unlinked-note">Ticked because the contract guide lists ${one ? 'it' : 'them'}, though ${one ? 'it wasn\'t' : 'they weren\'t'} linked: ${escapeHtml(names)}. Grading already counts ${one ? 'it' : 'them'}. Your next Save links ${one ? 'it' : 'them'}; untick to remove.</p>`;
    },

    _section_skills: function() {
        const std = new Set(this._draft.standards);
        const sk = new Set(this._draft.skills);
        const stdHtml = this._ctx.standards.length === 0 ? '<p class="ae-empty">No standards yet.</p>'
            : this._ctx.standards.map(s => `<label class="ae-tick"><input type="checkbox" data-ae-tick="standards" value="${s.id}"${std.has(String(s.id)) ? ' checked' : ''}> ${escapeHtml(s.code || '')} ${s.description ? '· ' + escapeHtml(s.description) : ''}</label>`).join('');
        const skHtml = this._ctx.skills.length === 0 ? '<p class="ae-empty">No skills yet.</p>'
            : this._ctx.skills.map(s => `<label class="ae-tick"><input type="checkbox" data-ae-tick="skills" value="${s.id}"${sk.has(String(s.id)) ? ' checked' : ''}> ${escapeHtml(s.name)}</label>`).join('');
        const wx = this._draft.webxamCoverage.map((code, i) => `<div class="ae-row"><input type="text" class="form-input" aria-label="WebXam code ${i + 1}" value="${escapeHtml(code)}" data-ae-list="webxamCoverage" data-ae-index="${i}"><button type="button" class="btn btn--secondary" aria-label="Remove WebXam code ${i + 1}" data-ae="list-remove" data-ae-list-name="webxamCoverage" data-ae-index="${i}">Remove</button></div>`).join('');
        return `
            <div class="ae-card"><h4 class="ae-sub">Standards (${std.size} linked)</h4><div class="ae-ticks">${stdHtml}</div></div>
            <div class="ae-card"><h4 class="ae-sub">Skills (${sk.size} linked)</h4><div class="ae-ticks">${skHtml}</div>
                <p class="form-helper">The skills this assignment assesses. Once its due date passes, each ticked skill counts in skills grading. The contract guide's level lines for each skill are kept.</p>${this._unlinkedNote()}</div>
            <div class="ae-card"><h4 class="ae-sub">WebXam competency codes (teacher only)</h4>${wx || '<p class="ae-empty">No codes yet.</p>'}
                <button type="button" class="btn btn--secondary" data-ae="list-add" data-ae-list-name="webxamCoverage">+ Add code</button></div>`;
    },

    _section_grading: function() {
        const a = this._ctx.activity;
        const st = a.scoringType ? String(a.scoringType) : '';
        const stText = { mastery: 'Skills grading (mastery)', rubric: 'Rubric', points: 'Points', 'complete-incomplete': 'Complete / incomplete' }[st] || (st || 'Not set (counts as skills grading)');
        const crit = a.rubric && Array.isArray(a.rubric.criteria) ? a.rubric.criteria : [];
        const sample = this._ctx.subs.find(s => s && s.formResponses && Array.isArray(s.formResponses.answers) && s.formResponses.answers.length);
        const qCount = sample ? sample.formResponses.answers.length : 0;
        let mapping;
        if (!crit.length) mapping = '<p class="ae-empty">This assignment has no rubric criteria, so there is nothing to map.</p>';
        else if (!this._draft.formSpreadsheetId) mapping = '<p class="ae-empty">Add the form\'s responses sheet above, then check submissions on the Grading tab, to map questions.</p>';
        else if (!qCount) mapping = '<p class="ae-empty">No form data yet. Check submissions on the Grading tab first.</p>';
        else mapping = `<p class="form-helper">Form questions 1 to ${qCount}. The same mapping as the Grading tab's.</p>` + crit.map((c, i) => `
            <div class="ae-map"><span class="ae-map__name">${escapeHtml(c.name || 'Criterion ' + (i + 1))}</span>
                <label>From Q <input type="number" min="1" max="${qCount}" class="form-input" aria-label="${escapeHtml(c.name || 'Criterion ' + (i + 1))}: first question" value="${escapeHtml(this._draft.mapping[i] ? this._draft.mapping[i].from : '')}" data-ae-map="${i}" data-ae-map-part="from"></label>
                <label>to Q <input type="number" min="1" max="${qCount}" class="form-input" aria-label="${escapeHtml(c.name || 'Criterion ' + (i + 1))}: last question" value="${escapeHtml(this._draft.mapping[i] ? this._draft.mapping[i].to : '')}" data-ae-map="${i}" data-ae-map-part="to"></label>
            </div>`).join('');
        return `
            <div class="ae-card"><h4 class="ae-sub">Scoring</h4><p>Scoring type: <strong id="ae-scoring-type">${escapeHtml(stText)}</strong></p>
                <p class="form-helper">${crit.length ? crit.length + ' rubric criteria, set by the contract guide.' : 'No rubric criteria.'} Full Edit has no scoring controls since skills grading (s1010); this shows what is stored and never changes it.</p></div>
            <div class="ae-card"><h4 class="ae-sub">Google Form</h4>
                ${this._field('formUrl', 'Google Form link (optional)', { type: 'url', help: 'The link students open (.../viewform); the Student Hub shows it to them.' })}
                ${this._field('formSpreadsheetId', 'Form responses sheet ID (optional)', { help: 'The ID from the responses sheet\'s address (between /d/ and /edit). A pasted link is fine.' })}
            </div>
            <div class="ae-card"><h4 class="ae-sub">Form questions to rubric criteria</h4>${mapping}</div>`;
    },

    _section_classroom: function() {
        return `<p class="form-helper">Course, assignment, points, topic, publishing, grade category, students and attachments. Create in Classroom happens when you Save; Update sends now.</p>
            <div id="ae-classroom-host"></div>`;
    },

    // Moves today's Classroom controls (with their ids, wiring and state) into this section, and back
    _hostClassroom: function() {
        const host = document.getElementById('ae-classroom-host');
        const body = document.querySelector('#edit-section-classroom > .edit-section__body');
        if (!host || !body) return;
        if (!this._crMark) { this._crMark = document.createComment('B19: Full Edit\'s Classroom part'); }
        if (!this._crMark.parentNode) body.parentNode.insertBefore(this._crMark, body);
        this._syncFullEditBasics();
        body.style.display = '';
        // The form link and responses sheet sit in this part of Full Edit; in the editor they are in Grading setup
        const form = document.getElementById('fe-form-url');
        const formBlock = form ? form.closest('.form-group') && form.closest('.form-group').parentElement : null;
        if (formBlock && body.contains(formBlock)) { formBlock.hidden = true; formBlock.dataset.aeHidden = '1'; }
        host.appendChild(body);
        this._crHosted = body;
    },

    returnClassroom: function() {
        const body = this._crHosted;
        if (!body) return;
        this._crHosted = null;
        body.querySelectorAll('[data-ae-hidden]').forEach(el => { el.hidden = false; delete el.dataset.aeHidden; });
        if (this._crMark && this._crMark.parentNode) {
            this._crMark.parentNode.insertBefore(body, this._crMark);
            this._crMark.remove();
        }
        body.style.display = 'none';
    },

    // Create and Update read the name, description and dates from Full Edit's own boxes: give them the editor's
    _syncFullEditBasics: function() {
        if (!this._draft || !pages.activityEdit._formFor || pages.activityEdit._formFor.id !== this._id) return;
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        set('fe-name', this._draft.name);
        set('fe-description', this._draft.description);
        set('fe-start-date', this._draft.startDate);
        set('fe-end-date', this._draft.endDate);
    },

    // What today's Classroom controls would save (Full Edit's own rule, activities.js save: links, attachments,
    // Max Points as defaultPoints, and the creates waiting for Save)
    _classroomNow: function() {
        const ae = pages.activityEdit;
        if (!ae._formFor || ae._formFor.id !== this._id) return null;
        const links = { ...(state._classroomLinksTemp || {}) };
        for (const c of ae._unlinkCourses || []) delete links[c];
        const courseEl = document.getElementById('fe-classroom-course');
        const cwSelect = document.getElementById('fe-classroom-cw');
        const courseId = courseEl ? courseEl.value : '';
        const cwId = cwSelect ? cwSelect.value : '';
        if (courseId && cwId && cwId !== 'PENDING_CREATE' && cwSelect.dataset.loadedFor === courseId + '|' + ae._renderToken) links[courseId] = cwId;
        const pending = Object.keys(state._classroomPendingCreate || {}).filter(c => ae._pendingFor(c));
        const maxEl = document.getElementById('fe-classroom-max-points');
        return {
            links: Object.keys(links).length > 0 ? links : null,
            materials: JSON.stringify(ae._materials || []),
            maxPoints: maxEl ? maxEl.value : null,
            pending: pending.sort(),
        };
    },

    _classroomChanged: function() {
        const now = this._classroomNow();
        if (!now || !this._crOpened) return false;
        return !this._same(now, this._crOpened);
    },

    _section_hub: function() {
        const a = this._ctx.activity;
        const base = appStorage.local.getItem('webhook_widget-base');
        const name = (this._orig && this._orig.name) || '';
        const urls = base && name && a.lastHubSync ? [['Progress widget', base + '?activity=' + encodeURIComponent(name)], ['Assignment page widget', base + '?mode=assignment&activity=' + encodeURIComponent(name)]] : [];
        const status = a.lastHubSync
            ? (betaCopy.isBeta() ? 'Last synced in your live app: ' : 'Last synced: ') + new Date(a.lastHubSync).toLocaleString()
            : 'Not synced yet';
        return `
            <div class="ae-card">
                ${this._field('sitePageUrl', 'Site page URL', { type: 'url', help: 'Paste the Google Sites page URL for this assignment.' })}
            </div>
            <div class="ae-card"><h4 class="ae-sub">Sync</h4>
                <p id="ae-hub-status">${escapeHtml(status)}</p>
                <button type="button" class="btn btn--secondary" data-ae="hub-sync">Sync to Student Hub</button>
                <p class="form-helper">Sync sends what is saved. Save your changes first.</p></div>
            <div class="ae-card"><h4 class="ae-sub">Widget links</h4>${urls.length ? urls.map(([label, url], i) => `
                <div class="form-group"><label class="form-label" for="ae-widget-${i}">${escapeHtml(label)}</label>
                    <div class="ae-row"><input type="text" readonly id="ae-widget-${i}" class="form-input" value="${escapeHtml(url)}"><button type="button" class="btn btn--secondary" aria-label="Copy the ${escapeHtml(label)} link" data-ae="copy" data-ae-copy="ae-widget-${i}">Copy</button></div></div>`).join('')
                : '<p class="ae-empty">The widget links show once the assignment has been synced and the widget address is set in Settings.</p>'}</div>`;
    },

    // ── Editing the draft ──
    _cp: function(key) { return this._draft.checkpoints.find(c => c.key === key); },

    onInput: function(el) {
        if (!this._draft) return;
        const d = el.dataset;
        if (el.closest && el.closest('#ae-classroom-host')) { this._updateBar(); return; }
        if (d.aeField) { this._draft[d.aeField] = el.value; if (['name', 'description', 'startDate', 'endDate'].includes(d.aeField)) this._syncFullEditBasics(); }
        else if (d.aeTick) {
            const set = new Set(this._draft[d.aeTick]);
            if (el.checked) set.add(String(el.value)); else set.delete(String(el.value));
            this._draft[d.aeTick] = [...set].sort();
        } else if (d.aeList) this._draft[d.aeList][Number(d.aeIndex)] = el.value;
        else if (d.aeMap) {
            const i = Number(d.aeMap);
            while (this._draft.mapping.length <= i) this._draft.mapping.push({ from: '', to: '' });
            this._draft.mapping[i][d.aeMapPart] = el.value;
        } else if (d.aeCp) {
            const cp = this._cp(d.aeCp);
            if (!cp) return;
            if (d.aeCpField) cp[d.aeCpField] = el.value;
            else if (d.aeQa) cp.questions[Number(d.aeQa)][d.aeQaPart] = el.value;
            else if (d.aeLevelSkill) {
                const lv = cp.levels[d.aeLevelSkill] || (cp.levels[d.aeLevelSkill] = Object.fromEntries(LEVEL_LINE_ORDER.map(k => [k, ''])));
                lv[d.aeLevel] = el.value;
            }
        } else return;
        this._updateBar();
    },

    onAction: async function(btn) {
        const act = btn.dataset.ae;
        const key = btn.dataset.aeCpKey;
        const list = this._draft ? this._draft.checkpoints : [];
        const idx = key ? list.findIndex(c => c.key === key) : -1;
        switch (act) {
            case 'back': return this.back();
            case 'save': return this.save();
            case 'undo': return this.undo();
            case 'delete': return this.deleteAssignment();
            case 'full-edit-guide': return this.openFullEdit('student-guide');
            case 'full-edit-classroom': return this.openFullEdit('classroom');
            case 'hub-sync': return this.syncToHub(btn);
            case 'copy': return pages.activityEdit.copyWidgetUrl(btn.dataset.aeCopy);
            case 'cp-add':
                list.push({ key: 'new' + (++this._newCpKey), id: null, title: '', description: '', suggestedDate: '', milestone: '', lookFor: '', questions: [], levels: {} });
                break;
            case 'cp-remove': {
                if (idx < 0) return;
                const cp = list[idx];
                if (cp.id) {
                    // #136's question, word for word (META, Dec 10: the records go too, on both devices)
                    const n = this._ctx.counts[cp.id] || 0;
                    const records = n === 0 ? 'No students have completion records on it.'
                        : `Removing this checkpoint deletes its ${n} completion record${n === 1 ? '' : 's'} on both devices. This can't be undone.`;
                    const title = (cp.title || '').trim();
                    if (!confirm(`Remove checkpoint ${idx + 1}${title ? ` ("${title}")` : ''}?\n\n${records}\n\nOK takes it off this form; it's deleted when you Save. Cancel keeps it.`)) return;
                    if (n > 0) pages.activityEdit.noteCheckpointRemovalConfirmed(cp.id);
                }
                list.splice(idx, 1);
                break;
            }
            case 'cp-up': case 'cp-down': {
                const j = act === 'cp-up' ? idx - 1 : idx + 1;
                if (idx < 0 || j < 0 || j >= list.length) return;
                [list[idx], list[j]] = [list[j], list[idx]];
                break;
            }
            case 'qa-add': if (idx >= 0) list[idx].questions.push({ question: '', expectedResponse: '' }); break;
            case 'qa-remove': if (idx >= 0) list[idx].questions.splice(Number(btn.dataset.aeQaIndex), 1); break;
            case 'list-add': this._draft[btn.dataset.aeListName].push(''); break;
            case 'list-remove': this._draft[btn.dataset.aeListName].splice(Number(btn.dataset.aeIndex), 1); break;
            default: return;
        }
        this._drawSection();
        this._updateBar();
    },

    undo: async function() {
        if (!this._orig) return;
        const classroom = this._classroomChanged();
        this._draft = this._clone(this._orig);
        if (classroom) {
            // Today's Classroom controls start over from what is saved (Full Edit's own open)
            this.returnClassroom();
            await pages.activityEdit.render(this._id);
            this._crOpened = this._classroomNow();
        }
        this._drawSection();
        this._updateBar();
    },

    // Leaving asks first when something is not saved (the router asks through guards.confirmLeave)
    back: function() {
        if (this._id && this._ctx) { state.selectedActivity = this._id; router.navigate('activity-detail'); }
        else router.navigate('activities');
    },

    openFullEdit: function(sectionName) {
        if (!guards.confirmLeave()) return;
        const id = this._id;
        modals.openFullEdit(id);
        // Today's Full Edit opens with Basic info; this opens the part asked for once it has drawn
        const want = sectionName;
        const t0 = Date.now();
        const tick = () => {
            if (pages.activityEdit._formFor && pages.activityEdit._formFor.id === id) { pages.activityEdit.expandSection(want); return; }
            if (Date.now() - t0 < 5000) setTimeout(tick, 50);
        };
        tick();
    },

    deleteAssignment: async function() {
        const id = this._id;
        if (!id) return;
        const before = await db.activities.get(id);
        // Today's Delete (the card's): its confirm, soft delete, Undo toast and Deleted items
        await pages.activities.deleteActivity(id);
        const after = await db.activities.get(id);
        if (before && after && after.deletedAt && !before.deletedAt) {
            guards.markClean(this.SCOPE);
            this._ctx = null;
            router.navigate('activities');
        }
    },

    syncToHub: async function(btn) {
        if (this.changeCount() > 0) { ui.showToast('Save your changes first: Sync sends what is saved.', 'info', 6000); return; }
        await hubSync.syncFromCard(this._id, btn);
        const a = await db.activities.get(this._id);
        if (a && this._ctx) {
            this._ctx.activity = a;
            this._openedAt = a.updatedAt || this._openedAt;
            if (this._section === 'hub') this._drawSection();
        }
    },

    // ── Saving ──
    // Writes only what changed. Nothing changed: nothing is written, marked or sent (i611).
    save: async function() {
        if (!this._ctx || !this._draft) return;
        const id = this._id;
        const formToken = pages.activityEdit._renderToken;   // this open's Full Edit render (each editor open renders it again)
        const fields = this._changedFields();
        const cpc = this._cpChanges();
        const n = this.changeCount();
        if (n === 0) { ui.showToast('Nothing to save: no changes.', 'info'); return; }
        // s1010 (i071), as Full Edit's Save: a skill skillsAssessed lists without a link opens ticked, and a Save that
        // writes anything links it too (fix 2, Dec 24). A Save with no edits still writes nothing (i611).
        if (this._ctx.repair && !fields.includes('skills')) fields.push('skills');
        const d = this._draft;
        if (!d.name.trim()) { ui.showToast('Assignment name is required', 'error'); return; }
        if (!d.classId) { ui.showToast('Please select a class', 'error'); return; }
        if (!d.startDate || !d.endDate) { ui.showToast('Start and end dates are required', 'error'); return; }
        const stored = await db.activities.get(id);
        if (!stored || stored.deletedAt) { ui.showToast('Save blocked: nothing was saved. This assignment is no longer on this device.', 'error', 10000); return; }
        // s370: a sync (or another screen) changed it after the editor opened: ask first
        if (pages.activityEdit._newerThanOpened(stored.updatedAt, this._openedAt)
            && !confirm('This assignment was changed after you opened it (a sync from your other device, or another screen). Save your changes over it?\n\nOK saves. Cancel saves nothing and keeps this form open.')) {
            ui.showToast('Not saved. Your changes are still on screen.', 'info', 8000);
            return;
        }
        const patch = {};
        const has = k => fields.includes(k);
        if (has('name')) patch.name = d.name.trim();
        if (has('description')) patch.description = d.description.trim();
        if (has('classId')) patch.classId = parseInt(d.classId);
        if (has('startDate')) patch.startDate = d.startDate;
        if (has('endDate')) patch.endDate = d.endDate;
        if (has('behindListMode') && behindList.MODES.includes(d.behindListMode)) patch.behindListMode = d.behindListMode;
        if (has('formUrl') || has('formSpreadsheetId')) {
            // 3-02: the same check as Full Edit; an unchanged old value saves as it is
            const ff = formImport.cleanFormFields(d.formUrl, d.formSpreadsheetId, stored);
            if (ff.error) { ui.showToast(ff.error + ' Nothing was saved.', 'error', 8000); return; }
            if ((ff.formUrl || null) !== (stored.formUrl || null)) patch.formUrl = ff.formUrl;
            if ((ff.formSpreadsheetId || null) !== (stored.formSpreadsheetId || null)) patch.formSpreadsheetId = ff.formSpreadsheetId;
        }
        if (has('sitePageUrl')) patch.sitePageUrl = d.sitePageUrl.trim() || null;
        if (has('pacingAhead') || has('pacingOnTime') || has('pacingBehind')) {
            const pm = stored.pacingMilestones && typeof stored.pacingMilestones === 'object' && !Array.isArray(stored.pacingMilestones) ? stored.pacingMilestones : {};
            patch.pacingMilestones = { ...pm, ahead: d.pacingAhead.trim(), onTime: d.pacingOnTime.trim(), behind: d.pacingBehind.trim() };
        }
        if (has('webxamCoverage')) patch.webxamCoverage = d.webxamCoverage.map(s => String(s).trim()).filter(Boolean);
        if (has('mapping') && stored.rubric && Array.isArray(stored.rubric.criteria)) {
            const rubric = this._clone(stored.rubric);
            rubric.criteria.forEach((c, i) => {
                const m = d.mapping[i] || { from: '', to: '' };
                const o = this._orig.mapping[i] || { from: '', to: '' };
                if (m.from !== o.from) c.formQuestionFrom = parseInt(m.from) || null;
                if (m.to !== o.to) c.formQuestionTo = parseInt(m.to) || null;
            });
            patch.rubric = rubric;
        }
        // Google Classroom (rows #166-#171): today's save rule for links, attachments and Max Points; creates run here, as Full Edit's Save runs them
        const ae = pages.activityEdit;
        const crChanged = this._classroomChanged();
        let linksBeforeCreate = null, crData = null;
        if (crChanged) {
            const maxPts = ae._maxPointsToSave(ae._formFor);
            if (maxPts.error) { ui.showToast(maxPts.error + ' Nothing was saved.', 'error', 8000); return; }
            const now = this._classroomNow();
            crData = { classroomLinks: now.links };
            if (maxPts.value !== undefined) crData.defaultPoints = maxPts.value;
            linksBeforeCreate = { ...(crData.classroomLinks || {}) };
            await ae._processPendingClassroomCreates(crData, d.name.trim(), d.description.trim(), d.endDate, formToken);
            if (!this._same(crData.classroomLinks || null, stored.classroomLinks || null)) patch.classroomLinks = crData.classroomLinks;
            if (crData.defaultPoints !== undefined && crData.defaultPoints !== stored.defaultPoints) patch.defaultPoints = crData.defaultPoints;
            if (now.materials !== JSON.stringify(stored.materials || [])) patch.materials = ae._materials || [];
        }
        if (has('skills')) {
            const sa = await pages.activityEdit._skillsAssessedFor(stored, this._orig.skills.map(Number), false, d.skills.map(Number));
            if (sa) patch.skillsAssessed = sa;
        }
        try {
            await saveTogether(['activities', 'checkpoints', 'checkpointCompletions', 'activityStandards', 'activitySkills', 'skills'], async () => {
                const now = new Date().toISOString();
                if (Object.keys(patch).length) {
                    patch.updatedAt = now;
                    await db.activities.update(id, patch);
                }
                await this._saveCheckpoints(id, cpc, now);
                if (has('standards')) await pages.activityEdit._saveLinkedStandards(id, d.standards.map(Number));
                if (has('skills')) await pages.activityEdit._saveLinkedSkills(id, d.skills.map(Number));
                // A change to checkpoints or links only still marks the assignment changed (Full Edit always did)
                if (!Object.keys(patch).length) await db.activities.update(id, { updatedAt: now });
            });
        } catch (err) {
            if (crData) await keepClassroomLinksAfterFailedSave(id, crData.classroomLinks, linksBeforeCreate);   // #160
            console.error('Assignment editor save error:', err);
            ui.showToast('Error saving: ' + err.message + ' Nothing was saved.', 'error', 10000);
            return;
        }
        await logAction('update', 'activity', id, 'Edit: assignment ' + id + ' (' + n + ' change' + (n === 1 ? '' : 's') + ')');
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        behindList.pushMissingPlan('assignment-save');   // i435: quiet; the save never waits for it
        // i302 (#70), as Full Edit's Save: a save still waiting on Classroom when another assignment was opened in the
        // editor leaves that other assignment alone (its links, its "create on Save" choice, its unsaved changes, the screen)
        const stillOpen = ae._renderToken === formToken || this._id === id;
        if (stillOpen && crData) { state._classroomPendingCreate = {}; state._classroomLinksTemp = {}; }
        ui.showToast('Assignment updated', 'success');
        if (!stillOpen) return;
        guards.markClean(this.SCOPE);
        await this.mount(id, this._section);
    },

    // Checkpoints: edited rows update only their own fields; new rows with a title are added; removed rows go
    // as Full Edit's do (#135/#136: one with completion records only after her OK, with its records, on both devices)
    _saveCheckpoints: async function(activityId, cpc, now) {
        const list = this._draft.checkpoints;
        const editedKeys = new Set(cpc.edited.map(c => c.key));
        for (let i = 0; i < list.length; i++) {
            const c = list[i];
            const number = i + 1;
            if (!c.id) {
                if (!c.title.trim()) continue;
                const add = { activityId, number, title: c.title.trim(), description: c.description.trim(), suggestedDate: c.suggestedDate || null,
                    milestone: c.milestone.trim(), lookFor: c.lookFor.trim(),
                    questions: c.questions.map(q => ({ question: q.question.trim(), expectedResponse: q.expectedResponse.trim() })).filter(q => q.question || q.expectedResponse),
                    createdAt: now, updatedAt: now };
                await db.checkpoints.add(add);
                continue;
            }
            const was = this._orig.checkpoints.find(o => o.key === c.key);
            const stored = await db.checkpoints.get(c.id);
            if (!stored) continue;
            const upd = {};
            if (editedKeys.has(c.key) && was) {
                for (const f of ['title', 'description', 'milestone', 'lookFor']) if (c[f] !== was[f]) upd[f] = c[f].trim();
                if (c.suggestedDate !== was.suggestedDate) upd.suggestedDate = c.suggestedDate || null;
                if (!this._same(c.questions, was.questions)) upd.questions = c.questions.map(q => ({ question: q.question.trim(), expectedResponse: q.expectedResponse.trim() })).filter(q => q.question || q.expectedResponse);
                if (!this._same(c.levels, was.levels)) upd.skillLevels = this._levelsToStore(stored, c, was);
            }
            if ((stored.number || 0) !== number) upd.number = number;
            if (Object.keys(upd).length) { upd.updatedAt = now; await db.checkpoints.update(c.id, upd); }
        }
        if (!cpc.removed.length) return;
        const confirmed = pages.activityEdit._cpRemovalConfirmed;
        const go = [], keptBack = [];
        for (const c of cpc.removed) {
            const n = await db.checkpointCompletions.where('checkpointId').anyOf(deletionLog.idKeys(c.id)).count();
            if (n > 0 && !confirmed.has(String(c.id))) keptBack.push(c.id); else go.push(c.id);
        }
        if (go.length) await deletionLog.removeWithChildren('checkpoints', go);
        for (let i = 0; i < keptBack.length; i++) await db.checkpoints.update(keptBack[i], { number: list.length + i + 1 });
        confirmed.clear();
        if (keptBack.length) ui.showToast(`${keptBack.length} checkpoint${keptBack.length === 1 ? '' : 's'} with completion records ${keptBack.length === 1 ? 'was' : 'were'} kept (added back at the end).`, 'warning', 12000);
    },

    // i422's rule: an edited box is trimmed; a box left alone keeps the stored text; a skill with four empty boxes has no entry
    _levelsToStore: function(stored, c, was) {
        const list = Array.isArray(stored.skillLevels) ? stored.skillLevels.slice() : [];
        const names = new Map(this._ctx.skills.map(s => [String(s.id), s.name]));
        for (const skillId of new Set([...Object.keys(c.levels), ...Object.keys(was.levels)])) {
            const now = c.levels[skillId] || {};
            const then = was.levels[skillId] || {};
            if (this._same(now, then)) continue;
            const i = list.findIndex(e => e && String(e.skillId) === skillId);
            const current = i >= 0 && list[i].levels ? list[i].levels : {};
            const out = {};
            for (const level of LEVEL_LINE_ORDER) {
                if ((now[level] || '') === (then[level] || '')) { if (current[level] !== undefined) out[level] = current[level]; continue; }
                const t = String(now[level] || '').trim();
                if (t) out[level] = t;
            }
            if (i >= 0) {
                if (hasLevelLines(out)) list[i] = { ...list[i], levels: out }; else list.splice(i, 1);
            } else if (hasLevelLines(out)) {
                const idNum = Number(skillId);
                list.push({ skillId: Number.isNaN(idNum) ? skillId : idNum, skillName: names.get(skillId) || '', levels: out });
            }
        }
        return list;
    },
};

// ── Wiring (no inline handlers, i475) ──
document.addEventListener('click', function(e) {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    // The editor's way in: "Edit" on today's assignment page and on each assignment card
    const opener = t.closest('[data-ae-open]');
    if (opener) {
        const id = opener.dataset.aeOpen === 'selected' ? state.selectedActivity : Number(opener.dataset.aeOpen);
        if (id) pages.assignmentEditor.open(id, opener.dataset.aeOpenSection || 'basics');
        return;
    }
    if (!t.closest('#ae-root')) return;
    // Today's Classroom controls (their own handlers): count what they changed once they have run
    if (t.closest('#ae-classroom-host')) { setTimeout(() => pages.assignmentEditor._updateBar(), 300); setTimeout(() => pages.assignmentEditor._updateBar(), 1500); return; }
    const nav = t.closest('[data-ae-section]');
    if (nav) { pages.assignmentEditor.showSection(nav.dataset.aeSection); return; }
    const btn = t.closest('button[data-ae]');
    if (btn && !btn.disabled) pages.assignmentEditor.onAction(btn);
});
document.addEventListener('input', function(e) {
    if (e.target && e.target.closest && e.target.closest('#ae-root')) pages.assignmentEditor.onInput(e.target);
});
document.addEventListener('change', function(e) {
    const el = e.target;
    if (el && el.closest && el.closest('#ae-root') && (el.type === 'checkbox' || el.tagName === 'SELECT')) pages.assignmentEditor.onInput(el);
});
