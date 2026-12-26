// ============================================
// Beta B19 (i623): the one editor, part 1 (board G4)
// One editor for an assignment, one section at a time, with one save bar.
//   pages.assignmentEditor.open(assignmentId, sectionId)   navigates to the editor page
//   pages.assignmentEditor.mount(assignmentId, sectionId)  draws it into #ae-root (B18's Edit tab mounts it the same way)
// Sections: Basics and dates, Checkpoints, Student guide (B20: its folding parts, below),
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
        state.editorCreate = false;
        state.editorActivityId = assignmentId;
        state.editorSection = sectionId || 'basics';
        router.navigate('assignment-editor');
    },

    // Router entry
    render: function() {
        return state.editorCreate ? this.mountCreate() : this.mount(state.editorActivityId, state.editorSection);
    },

    // B20 4.4: "+ Assignment": the one editor in create mode (Basics and dates open, every field at today's create defaults)
    openCreate: function() {
        state.editorCreate = true;
        state.editorActivityId = null;
        state.editorSection = 'basics';
        router.navigate('assignment-editor');
    },
    _create: false,
    mountCreate: async function() {
        const token = ++this._token;
        const root = document.getElementById('ae-root');
        if (!root) return;
        this._create = true;
        this._id = null;
        this._section = 'basics';
        assignmentShared._cpRemovalConfirmed.clear();
        const [classes, skills, standards] = await Promise.all([db.classes.toArray(), getVisibleSkills(), db.standards.toArray()]);
        if (token !== this._token) return;
        const activity = {};
        this._ctx = { activity, classes, skills, standards, checkpoints: [], counts: {}, subs: [], repair: false, create: true };
        this.returnClassroom();
        await pages.activityEdit.render(null);   // today's Classroom controls, in today's create state
        if (token !== this._token) return;
        this._crOpened = this._classroomNow();
        this._openedAt = null;
        this._orig = this._valuesFrom(activity, [], [], []);
        this._draft = this._clone(this._orig);
        this._draw();
        guards.markClean(this.SCOPE);
        this._ready = token;
    },

    _clone: function(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); },

    // Loads the assignment and draws the editor with one section open
    mount: async function(assignmentId, sectionId) {
        const token = ++this._token;
        const root = document.getElementById('ae-root');
        if (!root) return;
        this._create = false;
        state.editorCreate = false;
        this._id = assignmentId != null ? Number(assignmentId) : null;
        this._section = this.SECTIONS.some(s => s[0] === sectionId) ? sectionId : 'basics';
        // #135/#136 (i233): a checkpoint-removal confirmation never outlives the form it was given in
        assignmentShared._cpRemovalConfirmed.clear();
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
            g: this._guideValuesFrom(activity),   // B20: the Student guide's fields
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
            + (this._classroomChanged() ? 1 : 0) + this._guideChanged().length;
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
                <button type="button" class="btn btn--secondary" data-ae="back">${this._create ? 'Back to Assignments' : 'Back to the assignment'}</button>
                <p class="ae-eyebrow">${this._create ? 'New assignment' : escapeHtml(cls ? cls.name : 'No class') + ' · Edit'}</p>
                <h2 class="page-title" id="ae-title">${this._create ? 'Create assignment' : escapeHtml(a.name || 'Untitled assignment')}</h2>
            </div>
            ${this._reimportNote(a)}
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
            ${this._create ? '' : `<div class="ae-foot">
                <button type="button" class="btn btn--secondary" data-ae="delete">Delete assignment</button>
                <p class="form-helper">It goes to Deleted items (Settings), where you can restore it.</p>
            </div>`}`;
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
        if (!this._draft || !assignmentShared._formFor || assignmentShared._formFor.id !== this._id) return;
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        set('fe-name', this._draft.name);
        set('fe-description', this._draft.description);
        set('fe-start-date', this._draft.startDate);
        set('fe-end-date', this._draft.endDate);
    },

    // What today's Classroom controls would save (Full Edit's own rule, activities.js save: links, attachments,
    // Max Points as defaultPoints, and the creates waiting for Save)
    _classroomNow: function() {
        const ae = assignmentShared;
        if (!ae._formFor || (this._create ? ae._formFor.mode !== 'create' : ae._formFor.id !== this._id)) return null;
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
        if (d.aeG !== undefined) { if (this.onGuideInput(el)) { this._refreshSums(); this._updateBar(); } return; }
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
            case 'full-edit-classroom': return this.openFullEdit('classroom');
            case 'hub-sync': return this.syncToHub(btn);
            case 'preview': return this.openPreview();
            case 'reimport': return this.openReimport();
            case 'copy': return assignmentShared.copyWidgetUrl(btn.dataset.aeCopy);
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
                    if (n > 0) assignmentShared.noteCheckpointRemovalConfirmed(cp.id);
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
            case 'g-add': case 'g-remove': case 'g-up': case 'g-down':
                if (!this.onGuideAction(act, btn)) return;
                break;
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
        if (this._create) { router.navigate('activities'); return; }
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
            if (assignmentShared._formFor && assignmentShared._formFor.id === id) { pages.activityEdit.expandSection(want); return; }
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
        if (this._create || this.changeCount() > 0) { ui.showToast('Save your changes first: Sync sends what is saved.', 'info', 6000); return; }
        await hubSync.syncFromCard(this._id, btn);
        const a = await db.activities.get(this._id);
        if (a && this._ctx) {
            this._ctx.activity = a;
            this._openedAt = a.updatedAt || this._openedAt;
            // i388: the re-import note's tag drops "not synced to students yet" once synced (Full Edit's header tag did)
            const note = document.getElementById('ae-reimport-note');
            if (note) note.outerHTML = this._reimportNote(a);
            if (this._section === 'hub') this._drawSection();
            // B19's review (META item 7): at the tap, a stopped send says what Full Edit's line says (sendWords, B2W)
            const line = document.getElementById('ae-hub-status');
            if (line && !a.lastHubSync && sendWords.off()) line.textContent = 'Not synced (sending is off)';
        }
    },

    // ── Saving ──
    // Writes only what changed. Nothing changed: nothing is written, marked or sent (i611).
    save: async function() {
        if (!this._ctx || !this._draft) return;
        const id = this._id;
        const formToken = assignmentShared._renderToken;   // this open's Full Edit render (each editor open renders it again)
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
        if (this._create) return this._saveCreate();
        const stored = await db.activities.get(id);
        if (!stored || stored.deletedAt) { ui.showToast('Save blocked: nothing was saved. This assignment is no longer on this device.', 'error', 10000); return; }
        // s370: a sync (or another screen) changed it after the editor opened: ask first
        if (assignmentShared._newerThanOpened(stored.updatedAt, this._openedAt)
            && !confirm('This assignment was changed after you opened it (a sync from your other device, or another screen). Save your changes over it?\n\nOK saves. Cancel saves nothing and keeps this form open.')) {
            ui.showToast('Not saved. Your changes are still on screen.', 'info', 8000);
            return;
        }
        // B20: the contract code is what re-imports match on: changing it asks first
        const guideChanged = this._guideChanged();
        if (guideChanged.includes('contractCode')
            && !confirm(`Change the contract code from "${this._orig.g.contractCode}" to "${d.g.contractCode.trim()}"?\n\nRe-imports match on this code: a re-import of the guide for "${this._orig.g.contractCode}" would no longer update this assignment.\n\nOK saves. Cancel saves nothing and keeps this form open.`)) {
            ui.showToast('Not saved. Your changes are still on screen.', 'info', 8000);
            return;
        }
        const patch = this._guidePatch(stored, guideChanged);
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
        const ae = assignmentShared;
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
            const sa = await assignmentShared._skillsAssessedFor(stored, this._orig.skills.map(Number), false, d.skills.map(Number));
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
                if (has('standards')) await assignmentShared._saveLinkedStandards(id, d.standards.map(Number));
                if (has('skills')) await assignmentShared._saveLinkedSkills(id, d.skills.map(Number));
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

    // B20 4.4: Save in create mode writes the record today's Full Edit create writes for the same values
    // (activities.js saveActivity, create branch): every field, in its create shape, then checkpoints and links.
    _saveCreate: async function() {
        const d = this._draft, g = d.g, ae = assignmentShared;
        const ff = formImport.cleanFormFields(d.formUrl, d.formSpreadsheetId, null);
        if (ff.error) { ui.showToast(ff.error + ' Nothing was saved.', 'error', 8000); return; }
        const maxPts = ae._maxPointsToSave(ae._formFor);
        if (maxPts.error) { ui.showToast(maxPts.error + ' Nothing was saved.', 'error', 8000); return; }
        const trimOrNull = v => String(v || '').trim() || null;
        const now0 = this._classroomNow() || { links: null };
        const data = {
            name: d.name.trim(), description: d.description.trim(), classId: parseInt(d.classId), startDate: d.startDate, endDate: d.endDate,
            status: 'active', scoringType: 'mastery', formUrl: ff.formUrl, formSpreadsheetId: ff.formSpreadsheetId,
            classroomLinks: Object.keys(now0.links || {}).length ? now0.links : null,
            materials: ae._materials || [], studentGuideText: trimOrNull(g.studentGuideText), sitePageUrl: trimOrNull(d.sitePageUrl), resourceLinks: this._clone(g.resourceLinks),
            unit: trimOrNull(g.unit), lesson: trimOrNull(g.lesson), activityType: g.activityType || null, phase: g.phase || null, scaffoldingLevel: g.scaffoldingLevel || null, classPeriods: trimOrNull(g.classPeriods),
            learningGoals: this._clone(g.learningGoals), fusionGoals: this._clone(g.fusionGoals), requiredTools: this._clone(g.requiredTools), requiredMaterials: this._clone(g.requiredMaterials),
            slidesUrl: trimOrNull(g.slidesUrl), instructionSteps: this._clone(g.instructionSteps),
            getReadyTime: trimOrNull(g.getReadyTime), getReadyTasks: this._clone(g.getReadyTasks), getReadyRoleTasks: trimOrNull(g.getReadyRoleTasks),
            conclusionQuestions: this._clone(g.conclusionQuestions), conclusionSubmissionMethod: trimOrNull(g.conclusionSubmissionMethod), assessmentQuestions: this._clone(g.assessmentQuestions),
            documentationChecklist: this._clone(g.documentationChecklist), appendixItems: this._clone(g.appendixItems), contractCode: trimOrNull(g.contractCode),
            contractBrief: { clientName: g.briefClient.trim() || '', problemStatement: g.briefProblem.trim() || '', constraints: this._clone(g.briefConstraints), deliverables: this._clone(g.briefDeliverables) },
            certificationsRequired: this._clone(g.certificationsRequired), certificationsAvailable: this._clone(g.certificationsAvailable), portfolioPrompts: this._clone(g.portfolioPrompts),
            pacingMilestones: { ahead: d.pacingAhead.trim() || '', onTime: d.pacingOnTime.trim() || '', behind: d.pacingBehind.trim() || '' },
            webxamCoverage: d.webxamCoverage.slice(),
        };
        if (maxPts.value !== undefined) data.defaultPoints = maxPts.value;
        if (d.behindListMode !== 'auto' && behindList.MODES.includes(d.behindListMode)) data.behindListMode = d.behindListMode;
        const sa = await ae._skillsAssessedFor(null, [], false, d.skills.map(Number));
        if (sa) data.skillsAssessed = sa;
        const linksBeforeCreate = { ...(data.classroomLinks || {}) };
        await ae._processPendingClassroomCreates(data, data.name, data.description, data.endDate, ae._renderToken);
        let id;
        try {
            await saveTogether(['activities', 'checkpoints', 'checkpointCompletions', 'activityStandards', 'activitySkills', 'skills'], async () => {
                const now = new Date().toISOString();
                data.createdAt = now;
                data.updatedAt = now;
                id = await db.activities.add(data);
                await this._saveCheckpoints(id, { edited: [], added: d.checkpoints, removed: [], reordered: false }, now);
                if (d.standards.length) await ae._saveLinkedStandards(id, d.standards.map(Number));
                if (d.skills.length) await ae._saveLinkedSkills(id, d.skills.map(Number));
            });
        } catch (err) {
            await keepClassroomLinksAfterFailedSave(null, data.classroomLinks, linksBeforeCreate);   // #160
            console.error('Assignment editor create error:', err);
            ui.showToast('Error saving: ' + err.message + ' Nothing was saved.', 'error', 10000);
            return;
        }
        logAction('create', 'activity', id, 'Created assignment ' + id);
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        behindList.pushMissingPlan('assignment-save');   // i435: as today's create
        state._classroomPendingCreate = {}; state._classroomLinksTemp = {};
        ui.showToast('Assignment created', 'success');
        guards.markClean(this.SCOPE);
        this._create = false;
        state.selectedActivity = id;
        router.navigate('activity-detail');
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
        const confirmed = assignmentShared._cpRemovalConfirmed;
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

    // ============================================
    // Beta B20 (i624): the one editor, part 2 (board G4): the Student guide's folding parts.
    // Ten parts (the eight drawn, plus "Guide details" first and "Get ready" before the steps, META Dec 18).
    // Each part is a real disclosure (a button with aria-expanded). Only the part she last opened in this
    // session is open (kept in memory only: no stored field, no device key). Every field edits as today's
    // Full Edit does and saves through the save bar; Save writes only the guide fields she changed (i611).
    // ============================================
    _openPart: null,   // the part she last opened in this page session (memory only)

    // Plain fields: [draft key, stored path, label, kind, teacher-only]
    GUIDE_PLAIN: [
        ['contractCode', 'contractCode', 'Contract code', 'text'],
        ['unit', 'unit', 'Unit', 'text'],
        ['lesson', 'lesson', 'Lesson', 'text'],
        ['activityType', 'activityType', 'Type', 'activityType'],
        ['phase', 'phase', 'Phase', 'phase'],
        ['scaffoldingLevel', 'scaffoldingLevel', 'Scaffolding level', 'scaffolding', true],
        ['classPeriods', 'classPeriods', 'Duration (class periods)', 'text'],
        ['studentGuideText', 'studentGuideText', 'Activity overview', 'textarea'],
        ['briefClient', 'contractBrief.clientName', 'Client', 'text'],
        ['briefProblem', 'contractBrief.problemStatement', 'Problem statement', 'textarea'],
        ['slidesUrl', 'slidesUrl', 'Student instructions (Google Slides)', 'url'],
        ['getReadyTime', 'getReadyTime', 'Get ready time', 'text'],
        ['getReadyRoleTasks', 'getReadyRoleTasks', 'Role tasks', 'textarea', true],
        ['conclusionSubmissionMethod', 'conclusionSubmissionMethod', 'Submission method', 'text'],
    ],
    // Lists: [draft key, stored path, item kind]
    GUIDE_LISTS: [
        ['briefConstraints', 'contractBrief.constraints', 'text'],
        ['briefDeliverables', 'contractBrief.deliverables', 'text'],
        ['learningGoals', 'learningGoals', 'text'],
        ['fusionGoals', 'fusionGoals', 'text'],
        ['requiredTools', 'requiredTools', 'qty'],
        ['requiredMaterials', 'requiredMaterials', 'qty'],
        ['resourceLinks', 'resourceLinks', 'link'],
        ['certificationsRequired', 'certificationsRequired', 'cert'],
        ['certificationsAvailable', 'certificationsAvailable', 'cert'],
        ['getReadyTasks', 'getReadyTasks', 'text'],
        ['instructionSteps', 'instructionSteps', 'step'],
        ['conclusionQuestions', 'conclusionQuestions', 'text'],
        ['assessmentQuestions', 'assessmentQuestions', 'aq'],
        ['documentationChecklist', 'documentationChecklist', 'text'],
        ['portfolioPrompts', 'portfolioPrompts', 'prompt'],
        ['appendixItems', 'appendixItems', 'appendix'],
    ],
    GUIDE_OPTIONS: {
        activityType: ['Activity', 'Project', 'Problem', 'Contract'],
        phase: ['Phase 1 (Onboarding)', 'Phase 2 (Bootcamp)', 'Phase 3 (PLTW Curriculum)'],
        scaffolding: ['Full', 'Moderate', 'Light'],
    },
    GUIDE_PARTS: [
        ['details', 'Guide details'],
        ['brief', 'The brief'],
        ['goals', 'Goals'],
        ['tools', 'Tools and materials'],
        ['links', 'Links and videos'],
        ['certs', 'Certifications'],
        ['getready', 'Get ready'],
        ['steps', 'Step-by-step instructions'],
        ['questions', 'Questions and submission'],
        ['portfolio', 'Portfolio and appendix'],
    ],
    // List words for labels: [one item, list name]
    LIST_WORDS: {
        briefConstraints: ['constraint', 'Constraints'], briefDeliverables: ['deliverable', 'Deliverables'],
        learningGoals: ['learning goal', 'Learning goals'], fusionGoals: ['fusion goal', 'Fusion goals'],
        requiredTools: ['tool', 'Tools'], requiredMaterials: ['material', 'Materials'],
        resourceLinks: ['link', 'Links and videos'], certificationsRequired: ['required certification', 'Required certifications'],
        certificationsAvailable: ['available certification', 'Certifications available'], getReadyTasks: ['get ready task', 'Get ready tasks'],
        instructionSteps: ['step', 'Steps'], conclusionQuestions: ['conclusion question', 'Conclusion questions'],
        assessmentQuestions: ['assessment question', 'Assessment questions'], documentationChecklist: ['checklist item', 'Submission checklist'],
        portfolioPrompts: ['portfolio prompt', 'Portfolio prompts'], appendixItems: ['appendix item', 'Appendix items'],
    },
    // Full Edit's helper texts (i185), kept word for word
    GUIDE_HELP: {
        slidesUrl: 'Link to the Google Slides workbook. The widget embeds it only when there are no instruction steps; with steps, it shows as an "Example Notebook →" link.',
    },
    STEPS_HELP: 'Shown as a step-by-step carousel whenever there is at least one step (a Slides URL then becomes an "Example Notebook →" link). Leave a role blank to hide it on that step.',
    GUIDE_TEACHER_ONLY: ['scaffoldingLevel', 'certificationsAvailable', 'getReadyRoleTasks', 'assessmentQuestions.skill'],

    _gPath: function(obj, path) {
        return path.split('.').reduce((o, k) => (o != null && typeof o === 'object' ? o[k] : undefined), obj);
    },
    _asList: function(v) { return Array.isArray(v) ? v : (v == null || v === '' ? [] : [String(v)]); },

    // The guide's editable values, read from the stored row (lists copied; a single-string brief list shows as one item, as Full Edit)
    _guideValuesFrom: function(activity) {
        const g = {};
        this._structured = new Set();
        for (const [key, path] of this.GUIDE_PLAIN) {
            const v = this._gPath(activity, path);
            if (v != null && typeof v === 'object') this._structured.add(key);
            g[key] = v == null ? '' : (typeof v === 'object' ? assignmentShared._readable(v) : String(v));
        }
        for (const [key, path] of this.GUIDE_LISTS) {
            const v = this._gPath(activity, path);
            g[key] = this._clone(path.startsWith('contractBrief.') ? this._asList(v) : (Array.isArray(v) ? v : []));
        }
        return g;
    },
    GUIDE_KEYS: function() { return this.GUIDE_PLAIN.map(p => p[0]).concat(this.GUIDE_LISTS.map(l => l[0])); },
    _guideChanged: function() {
        if (!this._orig || !this._draft || !this._orig.g) return [];
        return this.GUIDE_KEYS().filter(k => !this._same(this._orig.g[k], this._draft.g[k]));
    },

    // ── Drawing the parts ──
    _teacherOnly: function() { return ' <span class="ae-teacher-only">Teacher only</span>'; },
    _gField: function(key, label, kind, teacherOnly) {
        const v = this._draft.g[key] != null ? String(this._draft.g[key]) : '';
        const id = 'ae-g-' + key;
        const lab = `<label class="form-label" for="${id}">${escapeHtml(label)}${teacherOnly ? this._teacherOnly() : ''}</label>`;
        // Structured data from a contract import (Full Edit's _trackLoaded rule): readable, and read-only here
        const ro = this._structured && this._structured.has(key) ? ' readonly title="Set by a contract import. Re-import the guide to change it."' : '';
        const help = this.GUIDE_HELP[key] ? `<p class="form-helper">${escapeHtml(this.GUIDE_HELP[key])}</p>` : '';
        if (kind === 'textarea') return `<div class="form-group">${lab}<textarea id="${id}" class="form-input" rows="3" data-ae-g="${key}"${ro}>${escapeHtml(v)}</textarea>${help}</div>`;
        if (this.GUIDE_OPTIONS[kind]) {
            const opts = [''].concat(this.GUIDE_OPTIONS[kind]);
            const unlisted = v && !opts.includes(v);
            if (unlisted) opts.push(v);   // a stored value not in the list is shown, so Save never changes it (Full Edit's words)
            return `<div class="form-group">${lab}<select id="${id}" class="form-select" data-ae-g="${key}">${opts.map(o => `<option value="${escapeHtml(o)}"${o === v ? ' selected' : ''}${unlisted && o === v ? ' data-unlisted="1"' : ''}>${escapeHtml(o ? (unlisted && o === v ? o + ' (not in the list)' : o) : 'Select...')}</option>`).join('')}</select>${help}</div>`;
        }
        return `<div class="form-group">${lab}<input type="${kind === 'url' ? 'url' : 'text'}" id="${id}" class="form-input" value="${escapeHtml(v)}" data-ae-g="${key}"${ro}>${help}</div>`;
    },
    _plain: function(key) {
        const p = this.GUIDE_PLAIN.find(x => x[0] === key);
        return this._gField(p[0], p[2], p[3], !!p[4]);
    },
    _in: function(key, i, prop, label, value, opts = {}) {
        const id = `ae-g-${key}-${i}${prop ? '-' + prop.replace('.', '-') : ''}`;
        const attrs = `id="${id}" data-ae-g="${key}" data-ae-gi="${i}"${prop ? ` data-ae-gp="${prop}"` : ''}`;
        const lab = `<label class="form-label" for="${id}">${escapeHtml(label)}${opts.teacherOnly ? this._teacherOnly() : ''}</label>`;
        const v = value == null ? '' : (typeof value === 'object' ? assignmentShared._readable(value) : String(value));
        if (opts.textarea) return `<div class="form-group">${lab}<textarea class="form-input" rows="${opts.rows || 3}" ${attrs}>${escapeHtml(v)}</textarea></div>`;
        if (opts.options) return `<div class="form-group">${lab}<select class="form-select" ${attrs}>${opts.options.map(([o, t]) => `<option value="${escapeHtml(o)}"${o === v ? ' selected' : ''}>${escapeHtml(t)}</option>`).join('')}</select></div>`;
        return `<div class="form-group">${lab}<input type="${opts.type || 'text'}" class="form-input" value="${escapeHtml(v)}" ${attrs}${opts.list ? ` list="${opts.list}"` : ''}></div>`;
    },
    _rowButtons: function(key, i, n, word, move) {
        const N = i + 1;
        const up = move ? `<button type="button" class="btn btn--secondary" data-ae="g-up" data-ae-g="${key}" data-ae-gi="${i}" aria-label="Move ${word} ${N} up"${i === 0 ? ' disabled' : ''}>Up</button>
            <button type="button" class="btn btn--secondary" data-ae="g-down" data-ae-g="${key}" data-ae-gi="${i}" aria-label="Move ${word} ${N} down"${i === n - 1 ? ' disabled' : ''}>Down</button>` : '';
        return `${up}<button type="button" class="btn btn--secondary" data-ae="g-remove" data-ae-g="${key}" data-ae-gi="${i}" aria-label="Remove ${word} ${N}">Remove</button>`;
    },
    _list: function(key, opts = {}) {
        const [word, title] = this.LIST_WORDS[key];
        const kind = this.GUIDE_LISTS.find(l => l[0] === key)[2];
        const list = this._draft.g[key];
        const Word = word.charAt(0).toUpperCase() + word.slice(1);
        const rows = list.map((item, i) => {
            const N = i + 1;
            const head = `<div class="ae-cp__head"><span class="ae-cp__num">${escapeHtml(this._itemHead(key, item, i))}</span>${this._rowButtons(key, i, list.length, word, kind === 'step')}</div>`;
            if (kind === 'text') return `<div class="ae-row ae-g-row">${this._in(key, i, '', `${Word} ${N}`, item)}<div class="ae-g-actions">${this._rowButtons(key, i, list.length, word, false)}</div></div>`;
            if (kind === 'cert') return `<div class="ae-row ae-g-row">${this._in(key, i, 'name', `${Word} ${N}`, assignmentShared._certName(item), { teacherOnly: opts.teacherOnly })}<div class="ae-g-actions">${this._rowButtons(key, i, list.length, word, false)}</div></div>`;
            let body = '';
            if (kind === 'qty') body = `<div class="ae-two">${this._in(key, i, 'name', `${Word} ${N} name`, item.name)}${this._in(key, i, 'quantity', `${Word} ${N} quantity`, item.quantity)}</div>`;
            else if (kind === 'link') body = `<div class="ae-two">${this._in(key, i, 'title', `Link ${N} title`, item.title)}${this._in(key, i, 'url', `Link ${N} address`, item.url, { type: 'url' })}</div>`;
            else if (kind === 'prompt') body = this._in(key, i, 'title', `Prompt ${N} title`, item.title) + this._in(key, i, 'promptText', `Prompt ${N} text`, item.promptText, { textarea: true, rows: 2 }) + this._in(key, i, 'linkedCheckpoint', `Prompt ${N} linked checkpoint number (optional)`, item.linkedCheckpoint);
            else if (kind === 'appendix') body = this._in(key, i, 'title', `Appendix item ${N} title`, item.title) + this._in(key, i, 'content', `Appendix item ${N} content`, item.content, { textarea: true });
            else if (kind === 'aq') body = this._in(key, i, 'question', `Question ${N} text`, item.question, { textarea: true, rows: 2 })
                + `<div class="ae-two">${['A', 'B', 'C', 'D'].map(L => this._in(key, i, 'option' + L, `Question ${N} option ${L}`, item['option' + L])).join('')}</div>`
                + `<div class="ae-two">${this._in(key, i, 'correctAnswer', `Question ${N} answer`, item.correctAnswer, { options: [['', 'Answer'], ['A', 'A'], ['B', 'B'], ['C', 'C'], ['D', 'D']] })}${this._in(key, i, 'explanation', `Question ${N} explanation`, item.explanation)}</div>`
                + this._in(key, i, 'skill', `Question ${N} Skill (optional)`, typeof item.skill === 'string' ? item.skill : '', { list: 'ae-aq-skill-names', teacherOnly: true });
            else if (kind === 'step') {
                const banner = this._bannerOf(item);
                body = `<div class="ae-two">${this._in(key, i, 'title', `Step ${N} title`, item.title)}${banner ? '' : this._in(key, i, 'time', `Step ${N} time`, item.time)}</div>`
                    + this._in(key, i, 'body', `Step ${N} what students do`, item.body, { textarea: true })
                    + (banner ? '' : `<div class="ae-two">${stepPacket.ROLES.map(([r, name]) => this._in(key, i, 'roles.' + r, `Step ${N} ${name} (blank hides it)`, item.roles && item.roles[r])).join('')}</div>`);
            }
            return `<div class="ae-cp ae-g-item">${head}${body}</div>`;
        }).join('');
        const add = kind === 'step' ? 'Add step' : 'Add ' + word;
        return `<div class="ae-g-list" data-ae-glist="${key}"><h5 class="ae-g-list__title">${escapeHtml(title)}${opts.teacherOnly ? this._teacherOnly() : ''}</h5>${rows || `<p class="ae-empty">No ${escapeHtml(title.toLowerCase())} yet.</p>`}
            <button type="button" class="btn btn--secondary" data-ae="g-add" data-ae-g="${key}">${escapeHtml(add)}</button></div>`;
    },
    _bannerOf: function(step) {
        const k = pages.settings.stepKind(step);
        return stepPacket.BANNERS[k] ? k : '';
    },
    _itemHead: function(key, item, i) {
        const kind = this.GUIDE_LISTS.find(l => l[0] === key)[2];
        if (kind === 'step') { const b = this._bannerOf(item); return b ? `Step ${i + 1}: ${stepPacket.BANNERS[b]}` : `Step ${i + 1}`; }
        const [word] = this.LIST_WORDS[key];
        return word.charAt(0).toUpperCase() + word.slice(1) + ' ' + (i + 1);
    },

    _n: function(n, one, many) { return `${n} ${n === 1 ? one : (many || one + 's')}`; },
    // Each part's count summary, from the values on screen
    _partSummary: function(part) {
        const g = this._draft.g, d = this._draft;
        switch (part) {
            case 'details': {
                const keys = ['contractCode', 'unit', 'lesson', 'activityType', 'phase', 'scaffoldingLevel', 'classPeriods', 'studentGuideText'];
                return `${keys.filter(k => String(g[k]).trim()).length} of ${keys.length} filled`;
            }
            case 'brief': return [g.briefClient.trim() ? 'client' : 'no client', g.briefProblem.trim() ? 'problem' : 'no problem',
                this._n(g.briefConstraints.length, 'constraint'), this._n(g.briefDeliverables.length, 'deliverable')].join(', ');
            case 'goals': return this._n(g.learningGoals.length, 'learning goal') + (g.fusionGoals.length ? ', ' + this._n(g.fusionGoals.length, 'fusion goal') : '');
            case 'tools': return this._n(g.requiredTools.length, 'tool') + ', ' + this._n(g.requiredMaterials.length, 'material');
            case 'links': return this._n(g.resourceLinks.length, 'link') + (g.slidesUrl.trim() ? ', slides' : '');
            case 'certs': return this._n(g.certificationsRequired.length, 'required', 'required') + (g.certificationsAvailable.length ? ', ' + g.certificationsAvailable.length + ' available' : '');
            case 'getready': return this._n(g.getReadyTasks.length, 'task') + (g.getReadyTime.trim() ? ', ' + g.getReadyTime.trim() : '');
            case 'steps': {
                // Steps: the standard steps (banners are not counted, as the step packet numbers them);
                // days: the day list's rule (each endOfDay banner closes a day; steps after the last make one more)
                const steps = g.instructionSteps.filter(s => !this._bannerOf(s)).length;
                const days = pages.settings.contractStepDays(g.instructionSteps);
                return this._n(steps, 'step') + (days ? ' over ' + this._n(days.length, 'day') : '');
            }
            case 'questions': return this._n(g.conclusionQuestions.length + g.assessmentQuestions.length, 'question') + ', ' + (String(d.formUrl).trim() ? '1 form' : 'no form');
            case 'portfolio': return this._n(g.portfolioPrompts.length, 'prompt') + ', ' + this._n(g.appendixItems.length, 'item') + (g.documentationChecklist.length ? ', ' + this._n(g.documentationChecklist.length, 'checklist item') : '');
            default: return '';
        }
    },
    _partBody: function(part) {
        switch (part) {
            case 'details': return ['contractCode', 'unit', 'lesson', 'activityType', 'phase', 'scaffoldingLevel', 'classPeriods'].map(k => this._plain(k)).join('')
                + '<p class="form-helper">Re-imports of the contract guide match on the contract code.</p>' + this._plain('studentGuideText');
            case 'brief': return this._plain('briefClient') + this._plain('briefProblem') + this._list('briefConstraints') + this._list('briefDeliverables');
            case 'goals': return this._list('learningGoals') + this._list('fusionGoals');
            case 'tools': return this._list('requiredTools') + this._list('requiredMaterials');
            case 'links': return this._list('resourceLinks') + this._plain('slidesUrl');
            case 'certs': return this._list('certificationsRequired') + this._list('certificationsAvailable', { teacherOnly: true });
            case 'getready': return '<p class="form-helper">Get ready time is used only when steps are drafted from the checkpoints.</p>' + this._plain('getReadyTime') + this._list('getReadyTasks') + this._plain('getReadyRoleTasks');
            case 'steps': return `<p class="form-helper" id="ae-steps-help">${escapeHtml(this.STEPS_HELP)}</p>` + '<p class="form-helper">Banner steps (end of day, checkpoint, upcoming goals, before moving on) keep their banner. A step added here is a standard step.</p>' + this._list('instructionSteps');
            case 'questions': return this._list('conclusionQuestions') + this._plain('conclusionSubmissionMethod') + this._list('assessmentQuestions')
                + '<datalist id="ae-aq-skill-names">' + this._ctx.skills.filter(s => typeof s.name === 'string' && s.name.trim()).map(s => s.name).sort((a, b) => a.localeCompare(b)).map(n => `<option value="${escapeHtml(n)}"></option>`).join('') + '</datalist>'
                + `<h5 class="ae-g-list__title">Google Form</h5>${this._field('formUrl', 'Google Form link')}${this._field('formSpreadsheetId', 'Responses sheet ID')}`;
            case 'portfolio': return this._list('documentationChecklist') + this._list('portfolioPrompts') + this._list('appendixItems');
            default: return '';
        }
    },
    _section_guide: function() {
        return `<div class="ae-g-head"><p class="ae-g-lead">What students see on the assignment page. Each part opens on its own.</p>
            <button type="button" class="btn btn--secondary" data-ae="preview">Preview as a student</button></div>
            <div class="ae-parts">${this.GUIDE_PARTS.map(([part, label]) => {
                const open = this._openPart === part;
                return `<div class="ae-part" data-ae-part-box="${part}">
                    <button type="button" class="ae-part__toggle" id="ae-part-${part}" data-ae-part="${part}" aria-expanded="${open}" aria-controls="ae-part-body-${part}">
                        <span class="ae-part__name">${escapeHtml(label)}${part === 'details' ? '' : ''}</span>
                        <span class="ae-part__sum" data-ae-sum="${part}">${escapeHtml(this._partSummary(part))}</span>
                        <span class="ae-part__mark" aria-hidden="true">${open ? '-' : '+'}</span>
                    </button>
                    <div class="ae-part__body" id="ae-part-body-${part}"${open ? '' : ' hidden'}>${open ? this._partBody(part) : ''}</div>
                </div>`;
            }).join('')}</div>`;
    },
    togglePart: function(part) {
        this._openPart = this._openPart === part ? null : part;
        this._drawSection();
        const b = document.getElementById('ae-part-' + part);
        if (b) b.focus();
    },
    _refreshSums: function() {
        document.querySelectorAll('#ae-root [data-ae-sum]').forEach(el => { el.textContent = this._partSummary(el.dataset.aeSum); });
    },

    // ── Editing the guide draft ──
    onGuideInput: function(el) {
        const d = el.dataset, key = d.aeG;
        if (!this._draft.g || !(key in this._draft.g)) return false;
        if (d.aeGi === undefined) { this._draft.g[key] = el.value; return true; }
        const i = Number(d.aeGi);
        const list = this._draft.g[key];
        const kind = this.GUIDE_LISTS.find(l => l[0] === key)[2];
        if (kind === 'text') { list[i] = el.value; return true; }
        if (kind === 'cert') {
            // Full Edit's setCertName: an imported { name, toolId } keeps its shape; a changed name clears the tool link
            const cur = list[i];
            const orig = this._orig.g[key][i];
            list[i] = (cur && typeof cur === 'object') ? { ...cur, name: el.value, toolId: (orig && typeof orig === 'object' && el.value === orig.name) ? orig.toolId : (el.value === cur.name ? cur.toolId : null) } : el.value;
            return true;
        }
        const item = list[i];
        if (!item || typeof item !== 'object') return true;
        const prop = d.aeGp;
        if (prop.startsWith('roles.')) { if (!item.roles || typeof item.roles !== 'object') item.roles = {}; item.roles[prop.slice(6)] = el.value; }
        else if (kind === 'aq' && prop === 'skill') { const v = el.value.trim(); if (v) item.skill = v; else delete item.skill; }   // B27: blank removes the tag
        else item[prop] = el.value;
        return true;
    },
    onGuideAction: function(act, btn) {
        const key = btn.dataset.aeG;
        if (!this._draft.g || !(key in this._draft.g)) return false;
        const list = this._draft.g[key];
        const kind = this.GUIDE_LISTS.find(l => l[0] === key)[2];
        const i = Number(btn.dataset.aeGi);
        if (act === 'g-add') {
            // The shapes today's Full Edit adds
            const blank = { text: '', cert: '', qty: { name: '', quantity: '' }, link: { url: '', title: '' }, prompt: { title: '', promptText: '', linkedCheckpoint: '' },
                appendix: { title: '', content: '' }, aq: { question: '', optionA: '', optionB: '', optionC: '', optionD: '', correctAnswer: '', explanation: '' },
                step: { title: '', time: '', body: '', roles: { leader: '', recorder: '', materials: '', timekeeper: '' } } }[kind];
            list.push(this._clone(blank));
        } else if (act === 'g-remove') list.splice(i, 1);
        else if (act === 'g-up' || act === 'g-down') {
            const j = act === 'g-up' ? i - 1 : i + 1;
            if (j < 0 || j >= list.length) return true;
            const item = list.splice(i, 1)[0];
            list.splice(j, 0, item);
        } else return false;
        return true;
    },

    // ── Saving the guide fields: only the ones changed, by today's Full Edit rules ──
    _guidePatch: function(stored, changed) {
        const patch = {};
        const g = this._draft.g;
        const briefKeys = ['briefClient', 'briefProblem', 'briefConstraints', 'briefDeliverables'];
        for (const [key, path, , kind] of this.GUIDE_PLAIN) {
            if (!changed.includes(key) || path.startsWith('contractBrief.')) continue;
            const v = String(g[key]);
            patch[path] = this.GUIDE_OPTIONS[kind] ? (v || null) : (v.trim() || null);
        }
        for (const [key, path, kind] of this.GUIDE_LISTS) {
            if (!changed.includes(key) || path.startsWith('contractBrief.')) continue;
            patch[path] = this._clone(g[key]);
            if (kind === 'aq') patch[path].forEach(q => { if (q && typeof q.skill === 'string') { const v = q.skill.trim(); if (v) q.skill = v; else delete q.skill; } });
        }
        if (briefKeys.some(k => changed.includes(k))) {
            // Full Edit writes the brief as one object with its four keys (a single-string list becomes a one-item list);
            // any other key a guide stored in the brief is kept
            const was = stored.contractBrief && typeof stored.contractBrief === 'object' && !Array.isArray(stored.contractBrief) ? stored.contractBrief : {};
            patch.contractBrief = { ...was, clientName: g.briefClient.trim() || '', problemStatement: g.briefProblem.trim() || '',
                constraints: this._clone(g.briefConstraints), deliverables: this._clone(g.briefDeliverables) };
        }
        return patch;
    },
    // ── B20 4.2: "Preview as a student" ──
    // What students would see on the assignment page, built by the Hub payload builder (hubSync.buildPayload)
    // from the saved row plus the changes not saved yet. Read-only; it sends nothing, writes nothing and makes
    // no would-send record (the builder only reads the store). Teacher-only fields are left out (Template 12).
    PREVIEW_LEFT_OUT: ['guideVersion', 'scaffoldingLevel', 'certificationsAvailable', 'getReadyRoleTasks', 'pacingMilestones', 'webxamCoverage', 'skillsAssessed'],
    _draftActivity: async function() {
        const stored = await db.activities.get(this._id);
        const a = { ...this._clone(stored), ...this._guidePatch(stored, this._guideChanged()) };
        const d = this._draft;
        for (const k of this._changedFields()) {
            if (['name', 'description'].includes(k)) a[k] = d[k].trim();
            else if (['startDate', 'endDate', 'formUrl', 'formSpreadsheetId', 'sitePageUrl'].includes(k)) a[k] = d[k];
            else if (k === 'classId') a.classId = parseInt(d.classId);
        }
        return a;
    },
    previewPayload: async function() {
        const a = await this._draftActivity();
        const p = await hubSync.buildPayload(a, '', {});
        const act = this._clone(p.activities[0]);
        // Only student-facing fields (Template v6.10 section 12's teacher-only list; the roster rows are not guide content)
        for (const k of this.PREVIEW_LEFT_OUT) delete act[k];
        delete act.students;
        delete act.scoringType;
        act.assessmentQuestions = (act.assessmentQuestions || []).map(q => { const c = { ...q }; delete c.skill; return c; });
        return act;
    },
    openPreview: async function() {
        if (!this._ctx) return;
        const act = await this.previewPayload();
        const n = this.changeCount();
        const E = escapeHtml;
        const list = (title, items, fmt) => items && items.length ? `<h4 class="ae-sub">${E(title)}</h4><ul class="ae-pv-list">${items.map(i => `<li>${fmt ? fmt(i) : E(typeof i === 'string' ? i : assignmentShared._readable(i))}</li>`).join('')}</ul>` : '';
        const line = (label, v) => v ? `<p class="ae-pv-line"><span class="ae-pv-k">${E(label)}:</span> ${E(String(v))}</p>` : '';
        const brief = act.contractBrief || {};
        const asList = v => this._asList(v);
        // Steps by the step packet's rules (row #121): banners by their label, a checkpoint's lists as tick boxes
        const steps = (Array.isArray(act.instructionSteps) ? act.instructionSteps : []).map((s, i) => {
            const b = this._bannerOf(s);
            const head = b ? stepPacket.BANNERS[b] : 'Step ' + ((act.instructionSteps.slice(0, i + 1).filter(x => !this._bannerOf(x)).length));
            const roles = b ? '' : stepPacket.ROLES.filter(([r]) => s.roles && String(s.roles[r] || '').trim()).map(([r, name]) => `<li>${E(name)}: ${E(String(s.roles[r]).trim())}</li>`).join('');
            return `<div class="ae-pv-step${b ? ' ae-pv-step--banner' : ''}"><p class="ae-pv-step__head"><strong>${E(head)}</strong> ${E(s.title || '')}${!b && s.time ? ' · ' + E(String(s.time)) : ''}</p>
                ${String(s.body || '').trim() ? stepPacket.bodyHtml(s.body, b === 'checkpoint', (act.appendixItems || []).map(x => x && x.title).filter(Boolean)) : ''}${roles ? `<ul class="ae-pv-list">${roles}</ul>` : ''}</div>`;
        }).join('');
        const html = `
            <p class="ae-g-lead">Close to what students see. The Student Hub draws the real page.</p>
            ${n ? `<p class="ae-status" id="ae-pv-unsaved">Includes ${n} change${n === 1 ? '' : 's'} not saved yet</p>` : ''}
            <h3 class="section-title">${E(act.title || '')}</h3>
            ${line('Dates', [act.startDate, act.endDate].filter(Boolean).join(' to '))}
            ${act.description ? `<p>${E(act.description)}</p>` : ''}
            ${act.studentGuideText ? `<p>${E(act.studentGuideText)}</p>` : ''}
            ${line('Contract', act.contractCode)}${line('Unit', act.unit)}${line('Lesson', act.lesson)}${line('Type', act.activityType)}${line('Phase', act.phase)}${line('Class periods', act.classPeriods)}
            ${brief.clientName || brief.problemStatement ? `<h4 class="ae-sub">The brief</h4>${line('Client', brief.clientName)}${brief.problemStatement ? `<p>${E(brief.problemStatement)}</p>` : ''}` : ''}
            ${list('Constraints', asList(brief.constraints))}${list('Deliverables', asList(brief.deliverables))}
            ${list('Learning goals', act.learningGoals)}${list('Fusion goals', act.fusionGoals)}
            ${list('Tools', act.requiredTools, t => E(`${t.name}${t.quantity ? ' (' + t.quantity + ')' : ''}`))}${list('Materials', act.requiredMaterials, t => E(`${t.name}${t.quantity ? ' (' + t.quantity + ')' : ''}`))}
            ${list('Links and videos', act.resourceLinks, l => E(`${l.title || l.name || ''}${(l.url) ? ' · ' + l.url : ''}`))}
            ${line('Student instructions (Google Slides)', act.slidesUrl)}
            ${list('Certifications required', act.certificationsRequired, c => E(assignmentShared._certName(c)))}
            ${act.getReadyTime || (act.getReadyTasks || []).length ? `<h4 class="ae-sub">Get ready</h4>${line('Time', act.getReadyTime)}` : ''}${list('Get ready tasks', act.getReadyTasks)}
            ${steps ? `<h4 class="ae-sub">Step-by-step instructions</h4>${steps}` : ''}
            ${list('Checkpoints', act.checkpoints, c => E(`CP ${c.number}: ${c.title}${c.suggestedDate ? ' · target ' + c.suggestedDate : ''}${c.description ? ' · ' + c.description : ''}`))}
            ${list('Conclusion questions', act.conclusionQuestions)}${line('Submission', act.conclusionSubmissionMethod)}
            ${list('Questions', act.assessmentQuestions, q => E(q.question || '') + ['A', 'B', 'C', 'D'].filter(L => q['option' + L]).map(L => `<br>${L}. ${E(q['option' + L])}`).join(''))}
            ${line('Google Form', act.formUrl)}
            ${list('Submission checklist', act.documentationChecklist)}
            ${list('Portfolio prompts', act.portfolioPrompts, p => E(`${p.title || ''}${p.promptText ? ': ' + p.promptText : ''}`))}
            ${list('Appendix', act.appendixItems, x => E(`${x.title || ''}${x.content ? ': ' + x.content : ''}`))}`;
        this._sheet('ae-preview-sheet', 'Preview as a student', html);
    },
    // A sheet over the editor (B06's share-sheet look; jsSheets keeps Tab inside and Escape closes it)
    _sheet: function(id, title, html) {
        this.closeSheet();
        const wrap = document.createElement('div');
        wrap.className = 'share-sheet ae-sheet';
        wrap.id = id;
        wrap.innerHTML = `<div class="share-sheet__panel ae-sheet__panel" role="dialog" aria-modal="true" aria-labelledby="${id}-title">
            <div class="ae-sheet__head"><h2 class="section-title" id="${id}-title">${escapeHtml(title)}</h2>
            <button type="button" class="btn btn--secondary share-sheet__cancel" data-ae-sheet="close">Close</button></div>
            <div class="ae-sheet__body">${html}</div></div>`;
        document.body.appendChild(wrap);
        const c = wrap.querySelector('[data-ae-sheet="close"]');
        if (c) c.focus();
        return wrap;
    },
    closeSheet: function() {
        document.querySelectorAll('.ae-sheet').forEach(s => s.remove());
    },

    // ── B20 4.3: the re-import note and "Re-import guide" (row #278; i468) ──
    // The importer keeps the class, dates, scoring, the Form URL and responses sheet, the name and the status
    // on an update (settings.js importContractGuide, Step 6), so the note's sentence is true at this base.
    _reimportNote: function(a) {
        if (!a || typeof a.contractCode !== 'string' || !a.contractCode.trim()) return '';
        const tag = guideImportTag(a);
        const at = a.importedAt ? new Date(a.importedAt) : null;
        const day = at && !isNaN(at.getTime()) ? at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: at.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) : '';
        return `<div class="ae-reimport" id="ae-reimport-note">
            <p class="ae-reimport__text">${day ? `Imported from the contract guide on ${escapeHtml(day)}.` : 'Imported from a contract guide.'} Re-importing keeps your status and dates.</p>
            ${tag ? `<p class="ae-reimport__tag" id="ae-guide-tag">${escapeHtml(tag.label)}${tag.notSynced ? ' · <strong class="ae-reimport__unsynced">not synced to students yet</strong>' : ''}</p>` : ''}
            <button type="button" class="btn btn--secondary" data-ae="reimport">Re-import guide</button></div>`;
    },
    openReimport: function() {
        const code = this._ctx.activity.contractCode;
        const html = `<p class="ae-g-lead">Today's contract guide import, for ${escapeHtml(code)}. Checkpoint changes and removed level lines ask first; Cancel imports nothing.</p>
            <div class="form-group"><label class="form-label" for="ae-reimport-json">Contract guide JSON</label>
            <textarea id="ae-reimport-json" class="form-input" rows="8"></textarea></div>
            <div class="ae-sheet__actions">
                <button type="button" class="btn btn--secondary" data-ae-sheet="paste">Import from Paste</button>
                <label class="btn btn--secondary ae-file-btn" for="ae-reimport-file">Import from File</label>
                <input type="file" id="ae-reimport-file" class="ae-file-input" accept=".json">
            </div>
            <div id="ae-reimport-result" aria-live="polite"></div>`;
        this._sheet('ae-reimport-sheet', 'Re-import guide', html);
    },
    // Two guards, then today's importer unchanged (pages.settings.importContractGuide), then the editor reloads
    runReimport: async function(text, fileEvent) {
        let guide = null;
        try { guide = JSON.parse(text); } catch (e) { guide = null; }
        if (this.changeCount() > 0) {
            const n = this.changeCount();
            const save = confirm(`You have ${n} change${n === 1 ? '' : 's'} not saved yet. Save them before re-importing?\n\nOK saves them first. Cancel asks whether to discard them.`);
            if (save) { await this.save(); if (this.changeCount() > 0) return; }
            else if (confirm('Discard your changes and re-import?\n\nOK discards them. Cancel imports nothing.')) { this._draft = this._clone(this._orig); this._updateBar(); }
            else return;
        }
        const mine = String(this._ctx.activity.contractCode || '');
        if (guide && typeof guide.contractCode === 'string' && guide.contractCode.trim().toLowerCase() !== mine.trim().toLowerCase()) {
            const other = guide.contractCode.trim();
            if (!confirm(`This guide is for ${other}, not this assignment. It will update or create ${other}.\n\nOK imports it. Cancel imports nothing.`)) return;
        }
        const before = await db.activities.get(this._id);
        if (fileEvent) await pages.settings.importContractGuide('file', fileEvent);
        else {
            const box = document.getElementById('import-contract-json');
            const keep = box ? box.value : null;
            if (box) box.value = text;
            await pages.settings.importContractGuide('paste');
            if (box && box.value === text) box.value = keep;   // a refused or cancelled import leaves Settings' box as it was
        }
        const result = document.getElementById('ae-reimport-result');
        const warn = document.getElementById('import-contract-warnings');
        if (result) result.textContent = warn ? warn.textContent.replace(/\s+/g, ' ').trim() : '';
        const after = await db.activities.get(this._id);
        if (JSON.stringify(before) !== JSON.stringify(after)) {
            const ta = document.getElementById('ae-reimport-json');
            if (ta) ta.value = '';
        }
        await this.mount(this._id, this._section);
    },
};

// ── Wiring (no inline handlers, i475) ──
document.addEventListener('click', function(e) {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    // The editor's way in: "Edit" on today's assignment page and on each assignment card
    // B20 4.4: every create entry point opens the editor in create mode
    if (t.closest('[data-ae-create]')) { pages.assignmentEditor.openCreate(); return; }
    const opener = t.closest('[data-ae-open]');
    if (opener) {
        const id = opener.dataset.aeOpen === 'selected' ? state.selectedActivity : Number(opener.dataset.aeOpen);
        if (id) pages.assignmentEditor.open(id, opener.dataset.aeOpenSection || 'basics');
        return;
    }
    // B20: the editor's sheets (preview, re-import)
    const sb = t.closest('.ae-sheet [data-ae-sheet]');
    if (sb) {
        const ae = pages.assignmentEditor;
        if (sb.dataset.aeSheet === 'close') ae.closeSheet();
        else if (sb.dataset.aeSheet === 'paste') {
            const text = (document.getElementById('ae-reimport-json') || {}).value || '';
            if (!text.trim()) { ui.showToast('Paste contract guide JSON into the text area first.', 'error'); return; }
            ae.runReimport(text.trim(), null);
        }
        return;
    }
    if (!t.closest('#ae-root')) return;
    // Today's Classroom controls (their own handlers): count what they changed once they have run
    if (t.closest('#ae-classroom-host')) { setTimeout(() => pages.assignmentEditor._updateBar(), 300); setTimeout(() => pages.assignmentEditor._updateBar(), 1500); return; }
    const part = t.closest('button[data-ae-part]');
    if (part) { pages.assignmentEditor.togglePart(part.dataset.aePart); return; }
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
    if (el && el.id === 'ae-reimport-file' && el.files && el.files[0]) {
        // B20: the file is read once here for the guards; today's importer reads it again (and clears the input)
        el.files[0].text().then(text => pages.assignmentEditor.runReimport(text, { target: el }));
        return;
    }
    if (el && el.closest && el.closest('#ae-root') && (el.type === 'checkbox' || el.tagName === 'SELECT')) pages.assignmentEditor.onInput(el);
});
