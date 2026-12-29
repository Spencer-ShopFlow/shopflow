// ============================================
// Beta B16 (i620): the course page's Skills tab, board F4 (the class skills grid).
// - One engine: every square is the mastery engine's level, read through R5's reader. The grid calls
//   masteryEngine.recomputeAll(classId, today) once (the call R5's Skills tab, the Students tab's Eng. skills
//   and the Progressbook export make) and reads each student's entry with skillsSummary.entryFor and each
//   skill with skillsSummary.rows (B08). Nothing here computes, caches or rounds a level.
//   Amendment 6 (B26): recomputeAll passes schoolYear itself once B26 is in; this file makes no direct compute() call.
// - Columns: "This unit" = the skills the course's current assignment rates (masteryEngine.activitySkillIds, the
//   rule C4's "Skills this unit" uses); "All open skills" = every skill in the shown students' opportunity sets
//   (the engine's per-student set, R5's "n skills open so far").
// - Rows: the course's students in the period switch's periods (pages.course.load, as F1).
// - The header row and the name column are frozen (css/course.css, .cskills-*), each on an opaque surface-1
//   background with an 8 px solid edge, so nothing that scrolls under them shows through.
// - A cell opens the level sheet (#modal-skill-cell): it saves through today's pages.skills.saveSkillLevel (row
//   #233, unchanged), and "Show workings" there reads progressbookExport.workingsOf, the export's own function.
// - The column choice is view state only (in memory). No inline handlers: every control uses addEventListener.
// ============================================
/* global skillsSummary */
const courseSkills = {
    columns: 'unit',         // 'unit' | 'open' (view state only, never stored)
    _last: null,              // { d, result, students, skills, cells }
    _cell: null,              // the cell the sheet is open for
    LETTER: { Beginning: 'B', Developing: 'D', Proficient: 'P', Advanced: 'A' },
    SHADE: { Beginning: 'b', Developing: 'd', Proficient: 'p', Advanced: 'a' },
    LEVELS: ['Beginning', 'Developing', 'Proficient', 'Advanced'],

    el: function(tag, cls, text) { return pages.course.el(tag, cls, text); },
    btn: function(text, cls, fn, attrs) { return pages.course.btn(text, cls, fn, attrs); },

    // ---------- Data (reads only) ----------
    // The engine's result for the course and, per shown student, the level of each skill through R5's reader
    load: async function(d) {
        const mode = await getClassMasteryMode(d.cls.id);
        if (!isSkillsGradedMode(mode)) return { off: true };
        const result = await masteryEngine.recomputeAll(d.cls.id, d.today);
        const skills = (await db.skills.toArray()).filter(s => !isSkillHidden(s));
        const skillById = new Map(skills.map(s => [String(s.id), s]));
        const levels = new Map();   // "student|skill" -> R5's row (level null = not rated)
        const open = new Set();
        for (const s of d.students) {
            const entry = skillsSummary.entryFor(result, s.id);
            if (!entry) continue;
            for (const key of ['technical', 'professional']) {
                for (const r of skillsSummary.rows(entry[key])) {
                    levels.set(String(s.id) + '|' + r.skillId, r);
                    open.add(r.skillId);
                }
            }
        }
        let unit = new Set();
        if (d.current) {
            const snap = { activitySkills: await db.activitySkills.toArray() };
            unit = masteryEngine.activitySkillIds(snap, d.current);
        }
        const pick = ids => [...ids].map(id => skillById.get(String(id))).filter(Boolean).sort((a, b) => skillsSummary.byName(a, b));
        return { off: false, result, levels, unitSkills: pick(unit), openSkills: pick(open) };
    },

    levelOf: function(L, studentId, skillId) {
        const r = L.levels.get(String(studentId) + '|' + String(skillId));
        return r && r.level ? r.level : null;
    },

    // ---------- Render ----------
    render: async function(d, panel, token) {
        const L = await this.load(d);
        if (token != null && token !== pages.course._token) return;
        if (L.off) return this.renderOff(d, panel);
        const skills = this.columns === 'open' ? L.openSkills : L.unitSkills;
        this._last = { d, L, skills };
        panel.appendChild(this.titleLine(d));
        if (!d.students.length) {
            pages.course.empty(panel, pages.course.period === 'all' ? 'No students in this course yet.' : `No students in period ${pages.course.period} yet.`, 'Open the Students tab', () => pages.course.setTab('students')).id = 'cskills-empty-students';
            return;
        }
        if (!skills.length) {
            const box = this.columns === 'open'
                ? pages.course.empty(panel, 'No skills are open for this course yet.', 'Open the Assignments tab', () => pages.course.setTab('assignments'))
                : (d.current
                    ? pages.course.empty(panel, 'No skills rated in this unit yet.', `Open ${d.current.name}`, () => pages.activityDetail.open(d.current.id))
                    : pages.course.empty(panel, 'No skills rated in this unit yet: no assignment is running in this course.', 'Open the Assignments tab', () => pages.course.setTab('assignments')));
            box.id = 'cskills-empty-skills';
            return;
        }
        const t0 = performance.now();
        panel.appendChild(this.grid(d, L, skills));
        panel.appendChild(this.legend());
        const foot = this.el('p', 'card__label cskills-foot', `${d.students.length} ${d.students.length === 1 ? 'student' : 'students'} · ${skills.length} ${skills.length === 1 ? 'skill' : 'skills'} · scroll down and across`);
        foot.id = 'cskills-foot';
        panel.appendChild(foot);
        this.renderMs = performance.now() - t0;   // measured for the report (B16 test 1); not shown
    },

    titleLine: function(d) {
        const bar = this.el('div', 'course-toolbar cskills-title');
        const left = this.el('div', 'cskills-title__text');
        const h = this.el('h3', 'course-toolbar__title', this.columns === 'open' ? 'All open skills' : 'Skills open this unit');
        h.id = 'cskills-title';
        left.append(h, this.el('p', 'card__label', 'Names and skill names stay in place when you scroll.'));
        const sw = this.el('div', 'filter-switch course-filter cskills-columns');
        sw.id = 'cskills-columns';
        sw.setAttribute('role', 'group');
        sw.setAttribute('aria-label', 'Which skills');
        [['unit', 'This unit'], ['open', 'All open skills']].forEach(([v, text]) => {
            const b = this.btn(text, 'course-switch__btn', () => { this.columns = v; pages.course.render(); }, { 'aria-pressed': this.columns === v ? 'true' : 'false', 'data-columns': v });
            if (this.columns === v) b.classList.add('active');
            sw.appendChild(b);
        });
        left.appendChild(sw);
        const actions = this.el('div', 'page-header__actions cskills-actions');
        actions.append(
            this.btn('Skill library', 'btn btn--secondary', () => this.openLibrary(), { id: 'cskills-library' }),
            this.btn('Bulk update', 'btn btn--secondary', () => pages.skills.showBulkUpdateModal(), { id: 'cskills-bulk' }),
            this.btn('Export ratings (CSV)', 'btn btn--secondary', () => ratingsExport.open(), { id: 'cskills-ratings-export' }),
            this.btn('Progressbook export', 'btn btn--primary', () => progressbookExport.open(d.cls.id), { id: 'cskills-progressbook' })
        );
        bar.append(left, actions);
        return bar;
    },

    // Skills grading off for this course: the engine gives no levels (row #241), so the grid says so and
    // keeps the way to today's Student Skills grid, which shows the stored levels as before
    renderOff: function(d, panel) {
        const box = pages.course.empty(panel, 'Skills grading is off for this course (Settings, Classes), so the grading engine gives no levels to show here. Today\'s Student Skills grid still shows the levels set by hand.', 'Open the Student Skills grid', () => pages.course.openSkillsGrid(d.cls.id));
        box.id = 'cskills-off';
        box.querySelector('button').id = 'course-open-skills';
        box.querySelector('button').dataset.interim = 'B16';
    },

    // B23 is not in this base: the Skill library is today's Skills page, Skill Library tab
    openLibrary: function() {
        pages.skills.currentTab = 'library';
        router.navigate('skills');
        document.querySelectorAll('#page-skills .tab-btn').forEach(b => b.classList.toggle('active', /Skill Library/.test(b.textContent)));
    },

    grid: function(d, L, skills) {
        const box = this.el('div', 'cskills-box');
        box.id = 'cskills-box';
        box.setAttribute('role', 'region');
        box.setAttribute('aria-label', 'Skills grid, scrolls both ways');
        box.tabIndex = -1;
        const table = this.el('table', 'cskills-grid');
        table.id = 'cskills-grid';
        const thead = this.el('thead');
        const hr = this.el('tr');
        const corner = this.el('th', 'cskills-corner', 'Student');
        corner.scope = 'col';
        hr.appendChild(corner);
        skills.forEach(s => {
            const th = this.el('th', 'cskills-skill');
            th.scope = 'col';
            th.dataset.skillId = s.id;
            th.title = s.name;
            th.setAttribute('aria-label', s.name);
            th.appendChild(this.el('span', 'cskills-skill__name', s.name));
            hr.appendChild(th);
        });
        thead.appendChild(hr);
        const tbody = this.el('tbody');
        let first = true;
        d.students.forEach((st, r) => {
            const tr = this.el('tr');
            tr.dataset.studentId = st.id;
            const name = this.el('th', 'cskills-name', pages.course.nameOf(st));
            name.scope = 'row';
            tr.appendChild(name);
            skills.forEach((s, c) => {
                const level = this.levelOf(L, st.id, s.id);
                const td = this.el('td', 'cskills-td');
                const b = this.el('button', 'cskills-cell cskills-cell--' + (level ? this.SHADE[level] : 'none'), level ? this.LETTER[level] : '');
                b.type = 'button';
                b.dataset.studentId = st.id;
                b.dataset.skillId = s.id;
                b.dataset.row = r;
                b.dataset.col = c;
                b.dataset.level = level || '';
                b.tabIndex = first ? 0 : -1;
                first = false;
                b.setAttribute('aria-label', `${pages.course.nameOf(st)}, ${s.name}: ${level || 'not rated'}`);
                td.appendChild(b);
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
        table.append(thead, tbody);
        box.appendChild(table);
        // One Tab stop (the last cell used); arrow keys, Home and End move inside the grid; Enter opens a cell
        table.addEventListener('click', e => { const b = e.target.closest('.cskills-cell'); if (b) this.openCell(b); });
        table.addEventListener('keydown', e => this.onKey(e, table));
        return box;
    },

    onKey: function(e, table) {
        const b = e.target.closest && e.target.closest('.cskills-cell');
        if (!b) return;
        const r = Number(b.dataset.row), c = Number(b.dataset.col);
        const move = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[e.key];
        let next = null;
        if (move) next = table.querySelector(`.cskills-cell[data-row="${r + move[0]}"][data-col="${c + move[1]}"]`);
        else if (e.key === 'Home') next = table.querySelector(`.cskills-cell[data-row="${r}"][data-col="0"]`);
        else if (e.key === 'End') { const row = table.querySelectorAll(`.cskills-cell[data-row="${r}"]`); next = row[row.length - 1]; }
        else return;
        e.preventDefault();
        if (!next) return;
        b.tabIndex = -1;
        next.tabIndex = 0;
        next.focus();
    },

    legend: function() {
        const l = this.el('div', 'cskills-legend');
        l.id = 'cskills-legend';
        l.setAttribute('aria-label', 'Levels');
        this.LEVELS.concat([null]).forEach(level => {
            const item = this.el('span', 'cskills-legend__item');
            const sq = this.el('span', 'cskills-sq cskills-cell--' + (level ? this.SHADE[level] : 'none'), level ? this.LETTER[level] : '');
            sq.setAttribute('aria-hidden', 'true');
            item.append(sq, this.el('span', 'card__label', level || 'Not rated'));
            l.appendChild(item);
        });
        return l;
    },

    // ---------- The level sheet (row #233) and Show workings (M-6, row #243) ----------
    openCell: async function(b) {
        const L = this._last && this._last.L;
        if (!L) return;
        const S = x => String(x);
        const sid = this._last.d.students.find(s => S(s.id) === b.dataset.studentId);
        const skill = this._last.skills.find(s => S(s.id) === b.dataset.skillId);
        if (!sid || !skill) return;
        this._cell = { studentId: sid.id, skillId: skill.id, button: b };
        const level = this.levelOf(L, sid.id, skill.id);
        const stored = (await db.skillLevels.where('studentId').equals(sid.id).filter(l => l.skillId === skill.id && isLevelLive(l)).first()) || null;
        document.getElementById('skill-cell-who').textContent = `${pages.course.nameOf(sid)} · ${skill.name}`;
        document.getElementById('skill-cell-now').textContent = `Level from the ratings: ${level || 'not rated'}`;
        document.getElementById('skill-cell-stored').textContent = `Level set by hand on the skills grid: ${stored ? stored.level : 'none'}`;
        document.querySelectorAll('#skill-cell-levels input[name="skill-cell-level"]').forEach(r => { r.checked = r.value === (stored ? stored.level : ''); });
        const w = document.getElementById('skill-cell-workings');
        w.hidden = true;
        w.textContent = '';
        const t = document.getElementById('skill-cell-show-workings');
        t.setAttribute('aria-expanded', 'false');
        t.textContent = 'Show workings';
        ui.showModal('modal-skill-cell');
    },

    selectedLevel: function() {
        const r = document.querySelector('#skill-cell-levels input[name="skill-cell-level"]:checked');
        return r ? r.value : null;
    },

    // Save: today's grid cell's own save (pages.skills.saveSkillLevel: a skillLevels record), the same arguments
    saveCell: async function() {
        const c = this._cell;
        const level = this.selectedLevel();
        if (!c || level === null) { ui.hideModal('modal-skill-cell'); return; }
        await pages.skills.saveSkillLevel(c.studentId, c.skillId, level);
        ui.hideModal('modal-skill-cell');
        await pages.course.render();
    },

    // The engine display for this student and skill: its ratings in order, the result and the category,
    // from progressbookExport.workingsOf (the Progressbook export's own show-workings function)
    toggleWorkings: async function() {
        const c = this._cell;
        const w = document.getElementById('skill-cell-workings');
        const t = document.getElementById('skill-cell-show-workings');
        if (!c || !w) return;
        if (!w.hidden) { w.hidden = true; t.setAttribute('aria-expanded', 'false'); t.textContent = 'Show workings'; return; }
        const line = progressbookExport.workingsOf(this._last.L.result, c.studentId).find(x => String(x.skillId) === String(c.skillId)) || null;
        const obs = new Map((await db.skillObservations.where('studentId').equals(c.studentId).toArray()).map(o => [String(o.id), o]));
        w.textContent = '';
        w.appendChild(this.workingsBlock(line, obs, this._last.L.result));
        w.hidden = false;
        t.setAttribute('aria-expanded', 'true');
        t.textContent = 'Hide workings';
    },

    workingsBlock: function(line, obs, result) {
        const box = this.el('div', 'cskills-workings');
        if (!line) {
            box.appendChild(this.el('p', 'card__label', 'This skill is not open for this student yet, so it does not count in either mark.'));
            return box;
        }
        box.appendChild(this.el('p', 'cskills-workings__cat', `Category: ${line.category}`));
        if (!line.steps.length) {
            box.appendChild(this.el('p', 'card__label', `No ratings yet: it counts as ${result.config.levelValues.beginning} (Beginning) in the ${line.category} mark.`));
            return box;
        }
        const table = this.el('table', 'cskills-workings__table');
        const head = this.el('tr');
        ['Date', 'Source', 'Rating', 'Score after'].forEach(x => { const th = this.el('th', '', x); th.scope = 'col'; head.appendChild(th); });
        const thead = this.el('thead');
        thead.appendChild(head);
        const tbody = this.el('tbody');
        line.steps.forEach(st => {
            const o = obs.get(String(st.id));
            const tr = this.el('tr', 'cskills-workings__step');
            tr.append(
                this.el('td', '', String(st.at || '').slice(0, 10)),
                this.el('td', '', (o && o.evidenceType) || 'rating'),
                this.el('td', '', st.rating),
                this.el('td', 'course-num', String(st.score))
            );
            tbody.appendChild(tr);
        });
        table.append(thead, tbody);
        box.appendChild(table);
        const res = this.el('p', 'cskills-workings__result', `Result: ${line.score} (${line.level})`);
        box.appendChild(res);
        return box;
    },

    init: function() {
        const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
        on('skill-cell-close', 'click', () => ui.hideModal('modal-skill-cell'));   // the guard asks first when a level was picked (row #28)
        on('skill-cell-cancel', 'click', () => ui.hideModal('modal-skill-cell'));
        on('skill-cell-save', 'click', () => this.saveCell());
        on('skill-cell-show-workings', 'click', () => this.toggleWorkings());
        // Bulk update closes: the grid shows what it saved
        const bulk = document.getElementById('modal-bulk-skill');
        if (bulk) new MutationObserver(() => { if (bulk.classList.contains('hidden') && pages.course.isShown() && pages.course.tab === 'skills') pages.course.render(); }).observe(bulk, { attributes: true, attributeFilter: ['class'] });
    }
};
