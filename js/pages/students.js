// ----------------------------------------
// STUDENTS PAGE
// ----------------------------------------
pages.students = {
    // Keep track of what we are currently looking at
    currentFilter: 'active',

    // New function to handle the filter button clicks
    setFilter: function(filterType) {
        this.currentFilter = filterType;
        
        // Update button colors (make active button primary, others secondary)
        const buttons = document.querySelectorAll('.student-filter-btn');
        buttons.forEach(btn => {
            if (btn.dataset.filter === filterType) {
                btn.classList.remove('btn--secondary');
                btn.classList.add('btn--primary');
            } else {
                btn.classList.remove('btn--primary');
                btn.classList.add('btn--secondary');
            }
            btn.setAttribute('aria-pressed', btn.dataset.filter === filterType ? 'true' : 'false');   // Beta B15
        });

        // Redraw the grid with the new filter
        this.render();
    },

    render: async function() {
        const grid = document.getElementById('students-grid');
        if (pages.course) pages.course.refreshIfShown();   // Beta B15: a save from the course page redraws it
        this.wireTools();
        const token = this._renderToken = (this._renderToken || 0) + 1;
        grid.innerHTML = '';
        
        try {
            // Load all students
            let students = excludeDeleted(await db.students.toArray());
            
            // --- CHANGE 1: Apply Status Filter ---
            if (this.currentFilter === 'all') {
                // "All" button: Show all UNARCHIVED students
                students = students.filter(s => (s.status || 'active') !== 'archived');
            } else {
                // Other buttons ('active', 'archived'): Filter exactly by status
                students = students.filter(s => (s.status || 'active') === this.currentFilter);
            }
            
            // i402: the period chips (and the period filter) read only this school year's
            // enrollments that aren't deleted (no school year counts as this year), the
            // same rule End Class uses (i392). The student detail page keeps full history.
            const activeYear = await getActiveSchoolYear();
            const enrollments = (await db.enrollments.toArray())
                .filter(e => !e.deletedAt && (!e.schoolYear || e.schoolYear === activeYear) && !enrollmentEnded(e));
            
            // Create a map of studentId to periods array (each period once)
            const studentPeriods = {};
            enrollments.forEach(enroll => {
                if (!studentPeriods[enroll.studentId]) {
                    studentPeriods[enroll.studentId] = [];
                }
                if (!studentPeriods[enroll.studentId].includes(enroll.period)) {
                    studentPeriods[enroll.studentId].push(enroll.period);
                }
            });
            
            // Add periods to each student
            students = students.map(student => ({
                ...student,
                periods: studentPeriods[student.id] || []
            }));
            
            // Get the selected period from the HEADER dropdown
            const headerPeriodSelect = document.getElementById('period-select');
            const selectedPeriod = headerPeriodSelect ? headerPeriodSelect.value : '';
            
            // --- CHANGE 2: Apply Period Filter ---
            // ONLY filter by the current period if the user is NOT on the "All" tab
            if (this.currentFilter !== 'all' && selectedPeriod && selectedPeriod !== '') {
                students = students.filter(s => s.periods.includes(selectedPeriod));
            }
            
            // Show message if no students
            if (students.length === 0) {
                if (token !== this._renderToken) return;
                grid.innerHTML = '<p style="grid-column: 1/-1; text-align: center; color: var(--color-text-tertiary); padding: var(--space-2xl);">No students found for current filters.</p>';
                return;
            }

            // Sort alphabetically by name first
            students.sort(sortByStudentName);

            // Load all classes for grouping
            const allClasses = await db.classes.toArray();
            if (token !== this._renderToken) return;   // Beta B15: a newer render is drawing (two renders no longer draw the list twice)
            grid.innerHTML = '';
            const classMap = {};
            allClasses.forEach(cls => classMap[cls.id] = cls);

            // Group students by classId
            const groups = {};
            allClasses.forEach(cls => groups[cls.id] = []);

            students.forEach(student => {
                const classId = student.classId;
                if (classId && groups[classId] !== undefined) {
                    groups[classId].push(student);
                } else {
                    // Uncategorized students
                    if (!groups['none']) groups['none'] = [];
                    groups['none'].push(student);
                }
            });

            // Render each group in class order
            allClasses.forEach(cls => {
                const groupStudents = groups[cls.id] || [];
                if (groupStudents.length === 0) return;

                // Add group header
                const header = document.createElement('div');
                header.style.cssText = `
                    grid-column: 1 / -1;
                    padding: var(--space-base) 0 var(--space-sm) 0;
                    font-size: var(--font-size-h3);
                    font-weight: 600;
                    color: var(--color-text-primary);
                    border-bottom: 2px solid ${courseShade(cls)};
                    margin-top: var(--space-lg);
                `;
                header.textContent = cls.name;
                grid.appendChild(header);

                groupStudents.forEach(student => {
                    const card = this.createStudentCard(student);
                    grid.appendChild(card);
                });
            });

            // Render uncategorized students if any
            if (groups['none'] && groups['none'].length > 0) {
                const header = document.createElement('div');
                header.style.cssText = `
                    grid-column: 1 / -1;
                    padding: var(--space-base) 0 var(--space-sm) 0;
                    font-size: var(--font-size-h3);
                    font-weight: 600;
                    color: var(--color-text-primary);
                    border-bottom: 2px solid var(--color-text-tertiary);
                    margin-top: var(--space-lg);
                `;
                header.textContent = 'Unassigned';
                grid.appendChild(header);
                groups['none'].forEach(student => {
                    const card = this.createStudentCard(student);
                    grid.appendChild(card);
                });
            }
            this.applySearch();
        } catch (error) {
            console.error('Error loading students:', error);
            grid.innerHTML = '<p style="color: var(--color-error);">Failed to load students. Check console for details.</p>';
        }
    },
        
    // Beta B15 (i619): the shop-wide page's row: the name, course and period; tap the row for the student page
    // (row #68, the same viewStudent); "More for <name>" holds today's card's Edit, Archive / Unarchive and Delete
    // (rows #69-#71), marked data-interim="B17" until D2's Edit holds them. Names become ids in Privacy mode.
    createStudentCard: function(student) {
        const card = document.createElement('div');
        card.className = 'card student-card student-row';
        card.dataset.studentId = student.id;
        const isArchived = student.status === 'archived';
        if (isArchived) card.classList.add('student-row--archived');
        const shown = typeof pages.course !== 'undefined' ? pages.course.nameOf(student) : displayName(student);
        const displayPeriod = student.periods.find(p => p !== 'wildcat') || student.periods[0] || '?';
        const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
        const head = el('div', 'card__header student-card__header');
        const open = el('button', 'student-row__open');
        open.type = 'button';
        open.setAttribute('aria-label', `Open ${shown}`);
        const avatar = el('span', 'student-card__avatar', String(displayPeriod));
        avatar.id = `avatar-${student.id}`;
        avatar.setAttribute('aria-hidden', 'true');
        const info = el('span', 'student-card__info');
        const h4 = el('h4', '', shown);
        if (isArchived) h4.appendChild(el('span', 'student-row__archived', ' (Archived)'));
        const per = el('p');
        (student.periods.length ? student.periods.map(p => (p === 'wildcat' ? 'Wildcat' : `Period ${p}`)) : ['No periods assigned']).forEach((t, i) => { if (i) per.appendChild(document.createElement('br')); per.appendChild(document.createTextNode(t)); });
        info.append(h4, per);
        open.append(avatar, info);
        open.addEventListener('click', () => window.viewStudent(student.id));
        head.appendChild(open);
        card.appendChild(head);
        const foot = el('div', 'card__footer student-row__foot');
        const menuId = `student-more-${student.id}`;
        const more = el('button', 'btn btn--secondary student-row__more', 'More');
        more.type = 'button';
        more.setAttribute('aria-label', `More for ${shown}`);
        more.setAttribute('aria-haspopup', 'true');
        more.setAttribute('aria-expanded', 'false');
        more.setAttribute('aria-controls', menuId);
        const menu = el('div', 'course-menu student-row__menu');
        menu.id = menuId;
        menu.hidden = true;
        menu.setAttribute('role', 'group');
        menu.setAttribute('aria-label', `More for ${shown}`);
        const item = (text, cls, action, fn) => { const x = el('button', cls, text); x.type = 'button'; x.dataset.interim = 'B17'; x.dataset.action = action; x.addEventListener('click', () => { menu.hidden = true; more.setAttribute('aria-expanded', 'false'); fn(); }); menu.appendChild(x); };
        item('Edit', 'btn btn--secondary', 'edit', () => modals.showEditStudent(student.id));
        item(isArchived ? 'Unarchive' : 'Archive', 'btn btn--secondary', 'archive', () => this.toggleArchiveStatus(student.id, student.status || 'active'));
        item('Delete', 'btn btn--danger', 'delete', () => this.deleteStudent(student.id));
        more.addEventListener('click', () => { const o = menu.hidden; menu.hidden = !o; more.setAttribute('aria-expanded', o ? 'true' : 'false'); });
        // Beta B33 (i467) meeting B15: the quick-look opener stays a separate 44 px button on the row; the row's own tap still opens the student page
        if (typeof quickLook !== 'undefined') foot.insertAdjacentHTML('beforeend', quickLook.buttonHtml(student));
        foot.appendChild(more);
        card.append(foot, menu);
        if (typeof quickLook !== 'undefined') quickLook.wire(card);   // Beta B33 (i467)
        if (student.classId && !isArchived) {
            db.classes.get(student.classId).then(cls => {
                if (cls) { avatar.style.backgroundColor = 'var(--surface-2)'; avatar.style.color = courseShade(cls); }
            });
        }
        return card;
    },

    // Beta B15: Find a student filters the drawn rows only (the global search, row #8, is the menu's)
    applySearch: function() {
        const f = document.getElementById('students-search');
        const q = f ? f.value.trim().toLowerCase() : '';
        document.querySelectorAll('#students-grid .student-row').forEach(r => { r.hidden = !!q && !r.querySelector('h4').textContent.toLowerCase().includes(q); });
    },

    wireTools: function() {
        const sw = document.getElementById('students-filter-switch');
        if (sw && !sw.dataset.wired) {
            sw.dataset.wired = 'true';
            sw.addEventListener('click', e => { const b = e.target.closest('.student-filter-btn'); if (b) this.setFilter(b.dataset.filter); });
        }
        const f = document.getElementById('students-search');
        if (f && !f.dataset.wired) { f.dataset.wired = 'true'; f.addEventListener('input', () => this.applySearch()); }
    },

    toggleArchiveStatus: async function(id, currentStatus) {
        try {
            const newStatus = currentStatus === 'active' ? 'archived' : 'active';
            await db.students.update(id, { 
                status: newStatus,
                updatedAt: new Date().toISOString()
            });
            ui.showToast(`Student ${newStatus} successfully!`, 'success');
            this.render(); // Re-render the grid to show changes
        } catch (error) {
            console.error('Error toggling student status:', error);
            ui.showToast('Failed to update student status', 'error');
        }
    },

    // ── i428 (s650): the student CSV import, preview first ──
    // Reads the export's columns (First Name, Last Name, Anonymous ID, Class, Period, Email, Wildcat
    // Teacher) or the legacy ones (Name, Class, Period, Email, Wildcat Teacher), by position as before,
    // plus an optional "Wildcat Teacher Email" column found by its header (named after the student field
    // wildcatTeacherEmail; no column for it existed before). Excel's hidden start character (the UTF-8
    // byte-order mark) is taken off. Deleted students are never matched. A row matches a student by
    // school email first (any case, spaces ignored), then by name. Nothing is written until she presses
    // Import; then everything is written in one transaction, after a "Before roster import" snapshot.
    // Nothing is ever deleted: existing enrollments, and students not in the file, are left alone.
    _rosterPlan: null,
    ROSTER_TEACHER_EMAIL_HEADERS: ['wildcat teacher email', 'wildcatteacheremail'],

    // One CSV line → its cells (quoted cells may hold commas), as the import has always read them
    _rosterCells: function(line) {
        const fields = [];
        let current = '';
        let inQuotes = false;
        for (let c = 0; c < line.length; c++) {
            const char = line[c];
            if (char === '"') {
                inQuotes = !inQuotes;
            } else if (char === ',' && !inQuotes) {
                fields.push(current.trim());
                current = '';
            } else {
                current += char;
            }
        }
        fields.push(current.trim());
        return fields;
    },

    // A single cell, cleaned as before
    _rosterField: function(value) {
        if (!value) return '';
        return String(value)
            .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
            .replace(/[<>]/g, '')
            .replace(/\0/g, '')
            .trim()
            .substring(0, 500); // Hard cap at 500 chars per field
    },

    // The file's text → { rows, teacherEmailColumn } (rows carry their line number in the file)
    _rosterRows: function(text) {
        const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).filter(line => line.trim() !== '');
        if (lines.length < 2) return { rows: [], teacherEmailColumn: null };
        const headerLower = this._rosterCells(lines[0]).map(h => h.replace(/^﻿/, '').toLowerCase().trim());
        const isNewFormat = headerLower.includes('first name') && headerLower.includes('last name');
        const squash = h => h.replace(/[\s_-]+/g, ' ').trim();
        let emailCol = headerLower.findIndex(h => this.ROSTER_TEACHER_EMAIL_HEADERS.includes(squash(h)) || this.ROSTER_TEACHER_EMAIL_HEADERS.includes(h.replace(/[\s_-]+/g, '')));
        const f = v => this._rosterField(v);
        const rows = [];
        for (let i = 1; i < lines.length; i++) {
            const row = this._rosterCells(lines[i]);
            let firstName, lastName, fullName, className, period, email, teacher;
            if (isNewFormat) {
                // First Name, Last Name, Anonymous ID (never imported: made here), Class, Period, Email, Wildcat Teacher
                firstName = f(row[0]);
                lastName = f(row[1]);
                className = f(row[3]);
                period = f(row[4]);
                email = f(row[5]);
                teacher = f(row[6]);
                fullName = (firstName + ' ' + lastName).trim();
            } else {
                // Legacy: Name, Class, Period, Email, Wildcat Teacher
                fullName = f(row[0]);
                className = f(row[1]);
                period = f(row[2]);
                email = f(row[3]);
                teacher = f(row[4]);
                if (fullName.includes(',')) {
                    const parts = fullName.split(',').map(s => s.trim());
                    lastName = parts[0];
                    firstName = parts.slice(1).join(' ');
                } else {
                    const parts = fullName.trim().split(/\s+/);
                    if (parts.length === 1) {
                        firstName = parts[0];
                        lastName = '';
                    } else {
                        firstName = parts.slice(0, -1).join(' ');
                        lastName = parts[parts.length - 1];
                    }
                }
            }
            const teacherEmail = emailCol >= 0 ? f(row[emailCol]) : '';
            rows.push({ line: i + 1, firstName, lastName, fullName, className, period, email, teacher, teacherEmail });
        }
        return { rows, teacherEmailColumn: emailCol >= 0 ? this._rosterCells(lines[0])[emailCol].replace(/^﻿/, '').trim() : null };
    },

    // What the import would do, with nothing written. data: { students, enrollments, classes, teachers, activeYear }
    _rosterPlanFor: function(rows, data) {
        const normEmail = v => String(v || '').replace(/\s+/g, '').toLowerCase();
        const normName = v => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const blank = v => (v === undefined || v === null ? '' : v);
        const isDeleted = s => !!s.deletedAt || s.status === 'deleted';
        const live = data.students.filter(s => !isDeleted(s));
        const byEmail = new Map(), byName = new Map();
        const put = (map, k, s) => { if (!k) return; if (!map.has(k)) map.set(k, new Set()); map.get(k).add(s); };
        for (const s of live) {
            put(byEmail, normEmail(s.email), s);
            put(byName, normName(`${s.firstName || ''} ${s.lastName || ''}`), s);
            put(byName, normName(s.name), s);
        }
        const classes = data.classes.filter(c => !c.deletedAt);
        const teachers = (data.teachers || []).filter(t => !t.deletedAt);
        // i392: this school year's enrollments (no school year counts as this year), deleted ones aside
        const enrolledNow = new Set(data.enrollments
            .filter(e => !e.deletedAt && (!e.schoolYear || e.schoolYear === data.activeYear))
            .map(e => `${e.studentId}|${String(e.period)}`));

        const plan = { adds: [], updates: [], unchanged: [], skipped: [], notes: [], endCandidates: [], classNames: Object.fromEntries(data.classes.map(c => [c.id, c.name])) };
        // i430: the classes the file holds, and which (student, class, period) its rows name
        const fileClassIds = new Set();
        const named = new Set();
        const groups = new Map();          // student id → its group (one student, any number of rows)
        const newByEmail = new Map(), newByName = new Map();
        const label = r => `${r.firstName} ${r.lastName}`.trim();

        for (const r of rows) {
            const who = label(r) || '(no name)';
            if (!r.firstName && !r.lastName) { plan.skipped.push({ line: r.line, who, reason: 'no name' }); continue; }
            const matchedClass = r.className
                ? (classes.filter(c => String(c.name || '').trim().toLowerCase() === r.className.trim().toLowerCase())
                    .sort((a, b) => (a.status === 'archived') - (b.status === 'archived'))[0] || null)
                : null;
            if (r.className && !matchedClass) { plan.skipped.push({ line: r.line, who, reason: `no class named "${r.className}"` }); continue; }
            if (matchedClass) fileClassIds.add(String(matchedClass.id));

            const em = normEmail(r.email);
            const nameKeys = [normName(`${r.firstName} ${r.lastName}`), normName(r.fullName)].filter(Boolean);
            let student = null, group = null;
            if (em && byEmail.has(em)) {
                const found = [...byEmail.get(em)];
                if (found.length > 1) { plan.skipped.push({ line: r.line, who, reason: `the school email matches ${found.length} students; check them by hand` }); continue; }
                student = found[0];
            }
            if (!student) {
                const found = new Set();
                for (const k of nameKeys) for (const s of (byName.get(k) || [])) found.add(s);
                // A student with another school email may be someone else with the same name: never merged
                const same = [...found].filter(s => !em || !normEmail(s.email) || normEmail(s.email) === em);
                if (same.length > 1) { plan.skipped.push({ line: r.line, who, reason: `the name matches ${same.length} students; add their school email to the file, or check by hand` }); continue; }
                if (same.length === 1) student = same[0];
                else if (found.size) { plan.skipped.push({ line: r.line, who, reason: 'a student with this name has a different school email; check by hand' }); continue; }
            }
            if (!student && em && data.students.some(s => isDeleted(s) && normEmail(s.email) === em)) {
                plan.notes.push(`Row ${r.line} (${who}): a deleted student has this school email; this row adds a new student (to bring the old one back instead, cancel and restore them first)`);
            }
            if (student) {
                group = groups.get(student.id);
                if (!group) {
                    group = { kind: 'update', student, lines: [], changes: {}, enroll: [] };
                    groups.set(student.id, group);
                }
            } else {
                // A row for a student not in ShopFlow: rows of the same file for the same person become one student
                const sameName = nameKeys.map(k => newByName.get(k)).filter(Boolean);
                group = (em && newByEmail.get(em))
                    || (em ? sameName.find(g => !g.email) : sameName[0])
                    || null;
                if (group && em && !group.email) group.email = em;
                if (!group) {
                    group = { kind: 'add', lines: [], record: { firstName: r.firstName, lastName: r.lastName, name: r.firstName + ' ' + r.lastName,
                        classId: matchedClass ? matchedClass.id : null, email: r.email, wildcatTeacher: r.teacher, status: 'active' }, enroll: [], email: em };
                    plan.adds.push(group);
                }
                if (em && !newByEmail.has(em)) newByEmail.set(em, group);
                for (const k of nameKeys) if (!newByName.has(k)) newByName.set(k, group);
            }
            group.lines.push(r.line);
            if (student && matchedClass) {
                named.add(`${student.id}|${matchedClass.id}|${r.period ? String(r.period) : '*'}`);
                // i430: a row for an enrollment she ended: the import leaves it ended
                const endedRow = r.period && data.enrollments.find(e => e.studentId === student.id && String(e.period) === String(r.period)
                    && !e.deletedAt && (!e.schoolYear || e.schoolYear === data.activeYear) && e.endedOn);
                if (endedRow) plan.notes.push(`Row ${r.line} (${who}): their enrollment in period ${r.period} ended ${formatEndedOn(endedRow.endedOn)}; the import leaves it ended (Undo end on their page brings it back)`);
            }

            // The fields this row sets (a blank cell changes nothing)
            const set = {};
            if (r.email) set.email = r.email;
            if (r.firstName) set.firstName = r.firstName;
            if (r.lastName) set.lastName = r.lastName;
            if (r.firstName || r.lastName) set.name = (r.firstName + ' ' + r.lastName).trim();
            if (matchedClass) set.classId = matchedClass.id;
            // The Wildcat teacher: the email column when it has one, else the teacher list by name
            if (r.teacherEmail) {
                const t = teachers.find(t => normEmail(t.email) === normEmail(r.teacherEmail));
                if (t) set.wildcatTeacher = t.lastName;
                else if (r.teacher) set.wildcatTeacher = r.teacher;
                set.wildcatTeacherEmail = t ? t.email : r.teacherEmail;
                if (!t) plan.notes.push(`Row ${r.line} (${who}): Wildcat teacher email ${r.teacherEmail} isn't in your teacher list; it is saved on the student anyway`);
            } else if (r.teacher) {
                const t = teachers.find(t => String(t.lastName || '').trim().toLowerCase() === r.teacher.trim().toLowerCase());
                if (t) { set.wildcatTeacher = t.lastName; set.wildcatTeacherEmail = t.email; }
                else plan.notes.push(`Row ${r.line} (${who}): Wildcat teacher "${r.teacher}" isn't in your teacher list, so no Wildcat teacher email is set`);
            }

            if (group.kind === 'add') {
                if (set.email && normEmail(set.email) === normEmail(group.record.email)) delete set.email;   // the first spelling stays
                Object.assign(group.record, set);
                if (set.name) group.record.name = r.firstName + ' ' + r.lastName;
            } else {
                for (const [k, v] of Object.entries(set)) {
                    const same = /^(email|wildcatTeacherEmail)$/.test(k) ? normEmail(group.student[k]) === normEmail(v) : blank(group.student[k]) === v;
                    if (same) delete group.changes[k];
                    else group.changes[k] = v;
                }
                if (group.lines.length === 1 && group.student.status === 'archived') plan.notes.push(`Row ${r.line} (${who}): this student is archived; the import doesn't change that (restore them on the Students page if they're back)`);
            }
            // This school year's enrollment in the row's period (the import has always needed a class and a period)
            if (matchedClass && r.period) {
                const p = String(r.period);
                const have = group.kind === 'update' && enrolledNow.has(`${group.student.id}|${p}`);
                if (!have && !group.enroll.some(e => e.period === p)) group.enroll.push({ period: p, classId: matchedClass.id });
            }
        }
        for (const g of groups.values()) {
            if (Object.keys(g.changes).length || g.enroll.length) plan.updates.push(g);
            else plan.unchanged.push(g);
        }

        // i430: for each class in the file, this year's current enrollments (not ended, not deleted, of
        // students who aren't deleted) that no row names: "Not in this file". Only listed: she ticks the
        // ones to end. An enrollment's class is its own classId, else the period map's class for its period.
        const periodMap = data.periodMap || {};
        const classOfEnrollment = e => String(e.classId || periodMap[String(e.period)] || '');
        const liveById = new Map(live.map(s => [s.id, s]));
        for (const e of data.enrollments) {
            if (e.deletedAt || e.endedOn || (e.schoolYear && e.schoolYear !== data.activeYear)) continue;
            const cid = classOfEnrollment(e);
            if (!cid || !fileClassIds.has(cid)) continue;
            const s = liveById.get(e.studentId);
            if (!s) continue;
            if (named.has(`${s.id}|${cid}|${String(e.period)}`) || named.has(`${s.id}|${cid}|*`)) continue;
            const eid = e.id;   // the preview's own list (never stored)
            plan.endCandidates.push({ eid, studentId: s.id, classId: cid, period: String(e.period),
                who: `${s.firstName || ''} ${s.lastName || ''}`.trim() || s.name || '(no name)', archived: s.status === 'archived' });
        }
        const sortName = (a, b) => String(a.who).localeCompare(String(b.who));
        plan.endCandidates.sort((a, b) => String(plan.classNames[a.classId] || '').localeCompare(String(plan.classNames[b.classId] || '')) || sortName(a, b) || a.period.localeCompare(b.period));
        return plan;
    },

    // The same plan, as plain values: the preview and the write must agree on this exactly
    _rosterPlanKey: function(plan) {
        return JSON.stringify({
            adds: plan.adds.map(g => [g.record, g.enroll]),
            updates: plan.updates.map(g => [g.student.id, g.changes, g.enroll]),
            unchanged: plan.unchanged.map(g => g.student.id),
            skipped: plan.skipped,
            ends: (plan.endCandidates || []).map(c => c.eid)
        });
    },

    _rosterData: async function() {
        const [students, enrollments, classes, teachers, activeYear, periodMapRow] = await Promise.all([
            db.students.toArray(), db.enrollments.toArray(), db.classes.toArray(), db.teachers.toArray(), getActiveSchoolYear(),
            db.settings.get('period-year-map')   // i430: which class a period is, for enrollments with no classId
        ]);
        return { students, enrollments, classes, teachers, activeYear, periodMap: (periodMapRow && periodMapRow.value) || {} };
    },

    importFromCSV: async function(event) {
        const file = event.target.files[0];
        if (!file) return;
        event.target.value = ''; // Reset the file input (the same file can be picked again)
        try {
            const text = await file.text();
            const parsed = this._rosterRows(text);
            if (!parsed.rows.length) {
                ui.showToast('CSV is empty or missing data.', 'error');
                return;
            }
            const plan = this._rosterPlanFor(parsed.rows, await this._rosterData());
            this._rosterPlan = { rows: parsed.rows, key: this._rosterPlanKey(plan), plan, fileName: file.name };
            this.showRosterPreview(plan, parsed.teacherEmailColumn);
        } catch (error) {
            console.error("CSV Import Error:", error);
            ui.showToast("Failed to process CSV file. Nothing was changed.", "error");
        }
    },

    showRosterPreview: function(plan, teacherEmailColumn) {
        const labels = { email: 'school email', firstName: 'first name', lastName: 'last name', name: 'full name', classId: 'class',
            wildcatTeacher: 'Wildcat teacher', wildcatTeacherEmail: 'Wildcat teacher email' };
        const show = v => (v === undefined || v === null || v === '' ? '(blank)' : String(v));
        const periods = g => g.enroll.length ? `; new enrollment: period ${g.enroll.map(e => e.period).join(', period ')}` : '';
        const name = s => `${s.firstName || ''} ${s.lastName || ''}`.trim() || s.name || '(no name)';
        const list = (title, items, id) => items.length
            ? `<p style="margin: var(--space-sm) 0 0;"><strong>${escapeHtml(title)}</strong></p><ul id="${id}" style="margin: 0; padding-left: 1.2em; max-height: 160px; overflow: auto;">${items.map(t => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : '';
        const adds = plan.adds.map(g => `${name(g.record)}${g.record.email ? ' (' + g.record.email + ')' : ''}${periods(g)}`);
        const updates = plan.updates.map(g => {
            const parts = Object.keys(g.changes).filter(k => k !== 'name')
                .map(k => k === 'classId' ? `class ${show(plan.classNames[g.student.classId])} → ${show(plan.classNames[g.changes.classId])}` : `${labels[k]} ${show(g.student[k])} → ${show(g.changes[k])}`);
            if (g.enroll.length) parts.push(`new enrollment: period ${g.enroll.map(e => e.period).join(', period ')}`);
            return `${name(g.student)}: ${parts.join('; ')}`;
        });
        const skipped = plan.skipped.map(s => `Row ${s.line} (${s.who}): ${s.reason}`);
        const total = plan.adds.length + plan.updates.length;
        document.getElementById('roster-import-body').innerHTML = `
            <p id="roster-import-counts"><strong>${plan.adds.length}</strong> will add · <strong>${plan.updates.length}</strong> will update · <strong>${plan.unchanged.length}</strong> unchanged · <strong>${plan.skipped.length}</strong> skipped</p>
            <p style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Students are matched by school email first, then by name; deleted students are never matched. Nothing is deleted: students not in the file, and their enrollments, stay as they are${(plan.endCandidates || []).length ? ', unless you tick them under "Not in this file" below (that only ends the enrollment, on the date you choose)' : ''}. ${teacherEmailColumn ? `Wildcat teacher emails come from the "${escapeHtml(teacherEmailColumn)}" column.` : 'This file has no "Wildcat Teacher Email" column, so Wildcat teacher emails come from your teacher list by name.'} Nothing has been changed yet.</p>
            ${list('Will add', adds, 'roster-add-list')}
            ${list('Will update', updates, 'roster-update-list')}
            ${list('Skipped', skipped, 'roster-skip-list')}
            ${list('Notes', plan.notes, 'roster-note-list')}
            ${this._rosterEndSection(plan)}`;
        document.getElementById('roster-import-apply').disabled = total === 0;
        this.updateRosterEnds();
        ui.showModal('modal-roster-import');
    },

    // i430: "Not in this file": per class in the file, the students enrolled in it now whom no row names.
    // Each has a tick box, unchecked; one end date for all (default the import date). Only ticked ones
    // are ended, by Import, in the same transaction.
    _rosterEndSection: function(plan) {
        const list = plan.endCandidates || [];
        if (!list.length) return '';
        const byClass = new Map();
        for (const c of list) { if (!byClass.has(c.classId)) byClass.set(c.classId, []); byClass.get(c.classId).push(c); }
        const today = getTodayString();
        let html = `<div id="roster-end-section" style="margin-top: var(--space-base); padding-top: var(--space-sm); border-top: 1px solid var(--color-border);">
            <div style="display: flex; align-items: center; gap: var(--space-sm); flex-wrap: wrap;">
                <label for="roster-end-date"><strong>End date for the ticked students:</strong></label>
                <input type="date" id="roster-end-date" class="form-input" value="${today}" style="min-height: 44px; max-width: 12em;" onchange="pages.students.updateRosterEnds()" oninput="pages.students.updateRosterEnds()">
            </div>`;
        for (const [classId, items] of byClass) {
            html += `<p style="margin: var(--space-sm) 0 0;"><strong>Not in this file: end their enrollment in ${escapeHtml(plan.classNames[classId] || 'this class')} on <span class="roster-end-date-text">${escapeHtml(formatEndedOn(today))}</span>?</strong></p>
                <ul id="roster-end-list-${escapeHtml(classId)}" style="margin: 0; padding-left: 0; list-style: none; max-height: 200px; overflow: auto;">${items.map(c => `<li><label style="display: flex; align-items: center; gap: var(--space-sm); min-height: 44px; cursor: pointer;"><input type="checkbox" class="roster-end-check" id="roster-end-check-${c.eid}" value="${c.eid}" data-student-id="${c.studentId}" style="width: 22px; height: 22px;" onchange="pages.students.updateRosterEnds()"> ${escapeHtml(c.who)} (period ${escapeHtml(c.period)})${c.archived ? ' · archived' : ''}</label></li>`).join('')}</ul>`;
        }
        html += `<p id="roster-end-count" style="font-size: var(--font-size-body-small); color: var(--color-text-secondary); margin-top: var(--space-xs);"></p>`;
        if (plan.skipped.length) html += `<p style="font-size: var(--font-size-body-small); color: var(--color-warning);">Some rows were skipped, so a student in a skipped row may be listed here. Check before ticking.</p>`;
        return html + '</div>';
    },

    // The ticked enrollments and the end date, as the preview shows them now
    _rosterEndChoice: function() {
        const ids = [...document.querySelectorAll('#roster-end-section .roster-end-check')].filter(c => c.checked).map(c => Number(c.value));
        const input = document.getElementById('roster-end-date');
        const date = input ? input.value : '';
        return { ids, date, valid: /^\d{4}-\d{2}-\d{2}$/.test(date) };
    },

    updateRosterEnds: function() {
        const held = this._rosterPlan;
        const choice = this._rosterEndChoice();
        document.querySelectorAll('#roster-end-section .roster-end-date-text').forEach(el => { el.textContent = choice.valid ? formatEndedOn(choice.date) : '(choose a date)'; });
        const count = document.getElementById('roster-end-count');
        if (count) count.textContent = `${choice.ids.length} will end${choice.ids.length && !choice.valid ? ': choose an end date first' : ''}. Nothing is ended unless you tick it; nothing is deleted, and Undo end on the student's page brings an enrollment back.`;
        const apply = document.getElementById('roster-import-apply');
        if (apply && held) {
            const total = held.plan.adds.length + held.plan.updates.length;
            apply.disabled = (total === 0 && choice.ids.length === 0) || (choice.ids.length > 0 && !choice.valid);
        }
    },

    cancelRosterImport: function() {
        this._rosterPlan = null;
        ui.hideModal('modal-roster-import');
    },

    applyRosterImport: async function() {
        const held = this._rosterPlan;
        const ends = this._rosterEndChoice();   // i430: the ticked "Not in this file" enrollments
        if (!held || !(held.plan.adds.length || held.plan.updates.length || ends.ids.length)) return;
        if (ends.ids.length && !ends.valid) { ui.showToast('Choose an end date for the ticked students first. Nothing was changed.', 'warning'); return; }
        const snapshotId = await autoBackup.saveSafety('Before roster import');
        if (!snapshotId) {
            ui.showToast('Could not save a safety snapshot first, so nothing was imported.', 'error');
            return;
        }
        let plan, ended = 0;
        try {
            // 3-16: the whole file's students and enrollments are imported together, or not at all
            // (classes and teachers are only read, so the check below sees the same data as the preview)
            await saveTogether(['students', 'enrollments', 'classes', 'teachers', 'settings'], async () => {
                const data = await this._rosterData();
                plan = this._rosterPlanFor(held.rows, data);
                // Something changed since the preview (a sync, another tab): write nothing
                if (this._rosterPlanKey(plan) !== held.key) throw new Error('the students changed since the preview');
                const now = new Date().toISOString();
                const enroll = async (studentId, list) => {
                    for (const e of list) {
                        await db.enrollments.add({ studentId, classId: e.classId, period: e.period, schoolYear: data.activeYear, createdAt: now });
                    }
                };
                for (const g of plan.adds) {
                    const anonId = await getNextAnonId();
                    const id = await db.students.add({ ...g.record, anonId, createdAt: now });
                    await enroll(id, g.enroll);
                }
                for (const g of plan.updates) {
                    if (Object.keys(g.changes).length) await db.students.update(g.student.id, { ...g.changes, updatedAt: now });
                    await enroll(g.student.id, g.enroll);
                }
                // i430: only the ticked enrollments, and only ones the preview listed
                const listed = new Set(plan.endCandidates.map(c => c.eid));
                ended = 0;
                for (const id of ends.ids) {
                    if (!listed.has(id)) throw new Error('the list of students not in the file changed since the preview');
                    await db.enrollments.update(id, { endedOn: ends.date, updatedAt: now });
                    ended++;
                }
                await logAction('import', 'student', null, `CSV roster import: ${plan.adds.length} added, ${plan.updates.length} updated, ${plan.unchanged.length} unchanged, ${plan.skipped.length} skipped` +
                    (ended ? `, ${ended} enrollment${ended === 1 ? '' : 's'} ended on ${ends.date}` : ''));
            });
        } catch (error) {
            console.error('Roster import failed:', error);
            ui.showToast(`The roster import failed, so nothing was changed: ${error.message}. Import the file again to see a new preview.`, 'error', 10000);
            this.cancelRosterImport();
            return;
        }
        this._rosterPlan = null;
        ui.hideModal('modal-roster-import');
        driveSync.markDirty();
        ui.showToast(`Roster import: ${plan.adds.length} added, ${plan.updates.length} updated, ${plan.unchanged.length} unchanged, ${plan.skipped.length} skipped${ended ? `, ${ended} enrollment${ended === 1 ? '' : 's'} ended on ${formatEndedOn(ends.date)}` : ''}. A "Before roster import" snapshot is under Auto-Backups.`, 'success', 8000);
        this.render(); // Re-render the page
    },

    exportToCSV: async function(ferpa) {
        try {
            const students = await db.students.toArray();
            const enrollments = await db.enrollments.toArray();
            const classes = await db.classes.toArray();
            const classMap = {};
            classes.forEach(c => classMap[c.id] = c.name);
            // i167: an enrollment has a period, not a class; the period map says which class a period is
            const periodMapRow = await db.settings.get('period-year-map');
            const periodMap = (periodMapRow && periodMapRow.value) || {};

            let csvContent;
            if (ferpa) {
                csvContent = "Anonymous ID,Class,Period\n";
            } else {
                csvContent = "First Name,Last Name,Anonymous ID,Class,Period,Email,Wildcat Teacher\n";
            }

            students.filter(s => !s.deletedAt && s.status !== 'archived').forEach(student => {
                const studentEnrollments = enrollments.filter(e => e.studentId === student.id);
                const anonId = student.anonId || '';

                if (studentEnrollments.length > 0) {
                    studentEnrollments.forEach(enroll => {
                        const className = classMap[periodMap[enroll.period]] || classMap[student.classId] || '';
                        const period = enroll.period || '';
                        // SEC16: every cell escaped, and formula-like values neutralised (csvCell)
                        if (ferpa) {
                            csvContent += csvRow([anonId, className, period]);
                        } else {
                            csvContent += csvRow([student.firstName || '', student.lastName || '', anonId, className, period, student.email || '', student.wildcatTeacher || '']);
                        }
                    });
                } else if (!ferpa) {
                    const legacyClassName = classMap[student.classId] || '';
                    csvContent += csvRow([student.firstName || '', student.lastName || '', anonId, legacyClassName, '', student.email || '', student.wildcatTeacher || '']);
                }
            });

            const suffix = ferpa ? 'FERPA_Safe' : 'Full';
            downloadCSV(csvContent, `Students_Export_${suffix}`);
            ui.showToast(ferpa ? "FERPA-safe student data exported!" : "Student data exported!", "success");
        } catch (error) {
            console.error("Export Error:", error);
            ui.showToast("Failed to export student data.", "error");
        }
    },
    
    deleteStudent: async function(id) {
        try {
            // Capture the student's current state BEFORE soft-deleting
            const student = await db.students.get(id);
            if (!student) return;
            const previousStatus = student.status;

            // Perform the soft-delete immediately (no confirm dialog).
            // statusBeforeDelete lets Settings → Deleted Items → Restore bring them back as they were.
            const deletedAt = new Date().toISOString();
            await db.students.update(id, {
                deletedAt,
                status: 'deleted',
                statusBeforeDelete: previousStatus || 'active',
                updatedAt: deletedAt
            });

            driveSync.markDirty(); await logAction('delete', 'student', id, `Deleted student ${id}`);

            // Re-render the list so the student disappears immediately
            this.render();

            // Show undo toast
            ui.showUndoToast(`Student "${displayName(student)}" deleted`, async () => {
                // restoredAt: an Undo after the deletion has synced wins over the other device's copy
                const now = new Date().toISOString();
                await db.students.update(id, {
                    deletedAt: null,
                    status: previousStatus || 'active',
                    restoredAt: now,
                    updatedAt: now
                });
                driveSync.markDirty(); await logAction('undo', 'student', id, `Undid delete of student ${id}`);
                this.render();
            });
        } catch (error) {
            console.error('Error deleting student:', error);
            ui.showToast('Failed to delete student', 'error');
        }
    },

    // ── Progressbook student numbers (plan row 3-04): one list, one box each ──
    // Active = not deleted and not archived. The number (progressbookId) is kept as text of
    // digits, synced like any student field, and never sent to the webhook.
    _pbStudents: [],

    progressbookActiveStudents: async function() {
        const all = await db.students.toArray();
        return all.filter(s => !s.deletedAt && (s.status || 'active') !== 'archived')
            .sort((a, b) => (a.lastName || '').localeCompare(b.lastName || '') || (a.firstName || '').localeCompare(b.firstName || ''));
    },

    openProgressbookNumbers: async function() {
        try {
            const activeYear = await getActiveSchoolYear();
            const enrollments = (await db.enrollments.toArray()).filter(e => !e.deletedAt && (!e.schoolYear || e.schoolYear === activeYear));
            const periodsOf = new Map();
            for (const e of enrollments) {
                if (!periodsOf.has(e.studentId)) periodsOf.set(e.studentId, new Set());
                periodsOf.get(e.studentId).add(String(e.period));
            }
            this._pbStudents = (await this.progressbookActiveStudents()).map(s => ({
                id: s.id, name: displayName(s), periods: [...(periodsOf.get(s.id) || [])].sort().join(', '), saved: s.progressbookId || ''
            }));
            document.getElementById('progressbook-missing-only').checked = false;
            document.getElementById('progressbook-list').innerHTML = '';   // nothing typed last time carries over
            this.renderProgressbookNumbers();
            ui.showModal('modal-progressbook');
        } catch (error) {
            console.error('Progressbook numbers: load failed', error);
            ui.showToast('Failed to load students', 'error');
        }
    },

    closeProgressbookNumbers: function() {
        ui.hideModal('modal-progressbook');
    },

    // Keeps what's typed in boxes that are being hidden or shown again
    _pbTyped: function() {
        const typed = new Map();
        document.querySelectorAll('#progressbook-list .progressbook-input').forEach(i => typed.set(parseInt(i.dataset.studentId), i.value));
        return typed;
    },

    renderProgressbookNumbers: function() {
        const list = document.getElementById('progressbook-list');
        if (!list) return;
        const typed = this._pbTyped();
        for (const s of this._pbStudents) if (typed.has(s.id)) s.typed = typed.get(s.id);
        const missingOnly = document.getElementById('progressbook-missing-only').checked;
        const rows = this._pbStudents.filter(s => !missingOnly || !String(s.typed ?? s.saved).trim());
        const have = this._pbStudents.filter(s => String(s.saved).trim()).length;
        document.getElementById('progressbook-summary').textContent =
            `${have} of ${this._pbStudents.length} active students have a number; ${this._pbStudents.length - have} without one.`;
        list.innerHTML = rows.length ? rows.map(s => `
            <label style="display: grid; grid-template-columns: 1fr 9em; gap: var(--space-sm); align-items: center; padding: 4px 0; border-bottom: 1px solid var(--color-border);">
                <span>${escapeHtml(s.name)}${s.periods ? ` <span style="color: var(--color-text-tertiary); font-size: var(--font-size-body-small);">P${escapeHtml(s.periods)}</span>` : ''}</span>
                <input type="text" class="form-input progressbook-input" data-student-id="${s.id}" inputmode="numeric" autocomplete="off" value="${escapeHtml(String(s.typed ?? s.saved))}">
            </label>`).join('') : '<p style="padding: var(--space-sm); color: var(--color-text-tertiary);">Every active student has a number.</p>';
        // Enter moves to the next box (the iPad's Go/Next key)
        const inputs = [...list.querySelectorAll('.progressbook-input')];
        inputs.forEach((input, i) => input.addEventListener('keydown', e => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (inputs[i + 1]) inputs[i + 1].focus(); else document.getElementById('progressbook-save-btn').focus();
        }));
    },

    saveProgressbookNumbers: async function() {
        const btn = document.getElementById('progressbook-save-btn');
        if (btn && btn.disabled) return;
        const typed = this._pbTyped();
        for (const s of this._pbStudents) if (typed.has(s.id)) s.typed = typed.get(s.id);
        // What changed, cleaned; anything that isn't digits stops the save
        const changes = [];
        const bad = [];
        for (const s of this._pbStudents) {
            if (s.typed === undefined) continue;
            const clean = cleanProgressbookNumber(s.typed);
            if (clean === null) { bad.push(s.name); continue; }
            if (clean !== String(s.saved).trim()) changes.push({ s, value: clean });
        }
        if (bad.length) { ui.showToast(`Progressbook numbers are digits only. Check: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}. Nothing was saved.`, 'error', 8000); return; }
        if (!changes.length) { ui.showToast('No numbers changed.', 'info'); return; }
        // No two students may share a number (this list, the other students, and archived ones)
        const all = (await db.students.toArray()).filter(s => !s.deletedAt);
        const final = new Map(all.map(s => [s.id, String(s.progressbookId || '').trim()]));
        for (const c of changes) final.set(c.s.id, c.value);
        const owners = new Map();
        const clash = new Set();
        for (const [id, num] of final) {
            if (!num) continue;
            if (owners.has(num)) clash.add(num); else owners.set(num, id);
        }
        const clashing = changes.filter(c => clash.has(c.value));
        if (clashing.length) { ui.showToast(`Two students can't share a Progressbook number (${clashing.slice(0, 3).map(c => c.value).join(', ')}). Nothing was saved.`, 'error', 8000); return; }
        if (btn) btn.disabled = true;
        try {
            const now = new Date().toISOString();
            await db.transaction('rw', db.students, async () => {
                for (const c of changes) await db.students.update(c.s.id, { progressbookId: c.value || null, updatedAt: now });
            });
            for (const c of changes) { c.s.saved = c.value; delete c.s.typed; }
            driveSync.markDirty();
            await logAction('update', 'student', null, `Progressbook numbers: ${changes.length} changed`);
            ui.showToast(`Saved ${changes.length} Progressbook number(s).`, 'success');
            if (typeof guards !== 'undefined') guards.markClean('modal-progressbook');   // 3-15: saved; closing doesn't ask
            this.renderProgressbookNumbers();
        } catch (error) {
            console.error('Progressbook numbers: save failed', error);
            ui.showToast('Failed to save the Progressbook numbers. Nothing was saved.', 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    },
};

// A Progressbook student number: digits only (spaces ignored). '' for none; null if it isn't digits.
function cleanProgressbookNumber(raw) {
    const s = String(raw == null ? '' : raw).replace(/\s+/g, '');
    if (s === '') return '';
    return /^\d{1,12}$/.test(s) ? s : null;
}

// ----------------------------------------
// STUDENT DETAIL PAGE
// ----------------------------------------
pages.studentDetail = {
    _data: null,
    _tabsRendered: {},

    // Beta B11 (i587): Alerts is the first tab (board D1); it opens when the page is reached from a check-in
    // list (openAlerts), and Overview stays the default otherwise
    TABS: ['alerts', 'overview', 'assignments', 'attendance', 'skills', 'standards', 'notes'],
    _startTab: null,

    openAlerts: function(studentId) {
        this._startTab = 'alerts';
        router.navigate('student-detail', Number(studentId));
    },

    setTab: function(tabId, btn) {
        if (!btn) btn = document.querySelector(`#page-student-detail .tab-btn[data-tab="${tabId}"]`);
        this.TABS.forEach(t => {
            const el = document.getElementById(`sd-tab-${t}`);
            if (el) el.classList.toggle('hidden', t !== tabId);
        });

        if (btn) {
            const tabButtons = btn.parentElement.querySelectorAll('.tab-btn');
            tabButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        }

        if (this._data && !this._tabsRendered[tabId]) {
            this._tabsRendered[tabId] = true;
            if (tabId === 'assignments') this.renderAssignmentsTab();
            if (tabId === 'attendance') this.renderAttendanceTab();
            if (tabId === 'skills') this.renderSkillsPortfolio(this._data.student.id);
            if (tabId === 'notes') this.renderNotesTab();
            if (tabId === 'standards') this.renderStandardsTab();
        }
        if (this._data && tabId === 'alerts') studentAlertsTab.render(this._data.student);
    },

    render: async function(studentId) {
        this._tabsRendered = { overview: true };
        this._data = null;
        const startTab = this._startTab || 'overview';
        this._startTab = null;

        // Reset to Overview tab visually (Alerts when reached from a check-in list)
        this.TABS.forEach(t => {
            const el = document.getElementById(`sd-tab-${t}`);
            if (el) el.classList.toggle('hidden', t !== startTab);
        });
        document.querySelectorAll('#page-student-detail .tab-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.tab === startTab);
        });

        const student = await db.students.get(studentId);
        if (!student) { ui.showToast('Student not found.', 'error'); return; }

        let [
            allEnrollments, allClasses, allAttendance,
            allActivities, allSubmissions, allCheckpoints,
            allCompletions, allSkillLevels, allCertifications,
            allInventory, allSkills, allStandards,
            allActivityStandards, allActivitySkills, allTeamMembers,
            allTeams, niData, allNotes, allSkillObservations
        ] = await Promise.all([
            db.enrollments.toArray(),
            db.classes.toArray(),
            db.attendance.toArray(),
            db.activities.toArray(),
            db.submissions.toArray(),
            db.checkpoints.toArray(),
            db.checkpointCompletions.toArray(),
            db.skillLevels.toArray(),
            db.certifications.toArray(),
            db.inventory.toArray(),
            db.skills.toArray(),
            db.standards.toArray(),
            db.activityStandards.toArray(),
            db.activitySkills.toArray(),
            db.teamMembers.toArray(),
            db.teams.toArray(),
            getActiveNonInstructionalDays(),
            db.notes.toArray(),
            db.skillObservations.toArray().then(excludeDeleted)   // a removed rating (3-03) isn't counted
        ]);

        const activeYear = await getActiveSchoolYear();
        let periodYearMap = {};
            try {
                const periodYearMapSetting = await db.settings.get('period-year-map');
                if (periodYearMapSetting && periodYearMapSetting.value) {
                    periodYearMap = periodYearMapSetting.value;
                }
            } catch(e) {
                console.warn('Could not load period-year-map', e);
            }
        const niDays = niData || [];
        // i429 (H3): no-school days are stored as a start-end range; this read ni.date, so no day was
        // ever left out of the rate. isNoSchoolDate (js/core/utils.js) checks the range.
        const isNonInstructionalDay = (dateStr) => isNoSchoolDate(dateStr, niDays);

        const studentAttendance = allAttendance.filter(r =>
            String(r.studentId) === String(student.id) &&
            !isNonInstructionalDay(r.date)
        );
        const total = studentAttendance.length;
        const absent = studentAttendance.filter(r => (r.status||'').toLowerCase() === 'absent').length;
        const late = studentAttendance.filter(r => (r.status||'').toLowerCase() === 'late').length;
        const present = total - absent - late;
        const pct = total > 0 ? Math.round((present/total)*100) : 0;

        // This year's enrollments, ended ones included (i430: the overview shows them as "ended <date>")
        const enrollments = allEnrollments.filter(e =>
            e.studentId === student.id && !e.deletedAt &&
            (e.schoolYear === activeYear || !e.schoolYear)
        );
        const classMap = new Map(allClasses.map(c => [c.id, c]));

        const teamMembership = allTeamMembers.find(tm => tm.studentId === student.id);
        const team = teamMembership ? allTeams.find(t => t.id === teamMembership.teamId) : null;

        // Retired and merged-away skills, their links, ratings and marked levels are hidden (P16 C3)
        const hiddenSkillIds = new Set(allSkills.filter(isSkillHidden).map(s => s.id));
        allSkills = allSkills.filter(s => !isSkillHidden(s));
        allSkillLevels = allSkillLevels.filter(l => isLevelLive(l) && !hiddenSkillIds.has(l.skillId));
        allActivitySkills = allActivitySkills.filter(l => !l.deletedAt && !hiddenSkillIds.has(l.skillId));
        allSkillObservations = allSkillObservations.filter(o => !hiddenSkillIds.has(o.skillId));

        // i429 (H2): every year's enrollments of this student, for the Past Enrollments section
        // (renderOverviewTab reads this._data.allEnrollments; it was never stored, so the section
        // never showed). Deleted rows are left out: the section has no way to mark them.
        const studentAllEnrollments = allEnrollments.filter(e => e.studentId === student.id && !e.deletedAt);

        this._data = {
            student, enrollments, classMap, allAttendance,
            allEnrollments: studentAllEnrollments,
            allActivities, allSubmissions, allCheckpoints,
            allCompletions, allSkillLevels, allCertifications,
            allInventory, allSkills, allStandards,
            allActivityStandards, allActivitySkills,
            allTeamMembers, allTeams, team, allNotes,
            allSkillObservations,
            activeYear, isNonInstructionalDay, periodYearMap,
            attendanceStats: { total, absent, late, present, pct }
        };

        // Render student header
        const headerEl = document.getElementById('student-detail-header');
        if (headerEl) {
            const cls = student.classId ? classMap.get(student.classId) : null;
            const statusColors = { active: 'var(--color-success)', inactive: 'var(--color-text-tertiary)', archived: 'var(--color-warning)' };
            headerEl.innerHTML = `
                <div class="card__body" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: var(--space-sm);">
                    <div>
                        <h3 style="margin: 0 0 var(--space-xs) 0; font-size: var(--font-size-heading);">
                            ${privacyMode.isOn() ? escapeHtml(student.anonId || `Student ${student.id}`) : `${escapeHtml(student.firstName || '')} ${escapeHtml(student.lastName || '')}`}
                        </h3>
                        <div style="display: flex; gap: var(--space-sm); flex-wrap: wrap; align-items: center;">
                            <span style="background: ${statusColors[student.status] || 'var(--color-text-tertiary)'}22; color: ${statusColors[student.status] || 'var(--color-text-tertiary)'}; padding: 2px 8px; border-radius: var(--radius-md); font-size: var(--font-size-body-small); font-weight: 600;">
                                ${student.status || 'active'}
                            </span>
                            ${cls ? `<span style="background: var(--color-surface-raised); padding: 2px 8px; border-radius: var(--radius-md); font-size: var(--font-size-body-small);">${escapeHtml(cls.name)}</span>` : ''}
                            ${student.anonId ? `<span style="color: var(--color-text-tertiary); font-size: var(--font-size-body-small);">ID: ${escapeHtml(student.anonId)}</span>` : ''}
                        </div>
                    </div>
                    <div style="display: flex; gap: var(--space-sm); flex-wrap: wrap;">
                        <button class="btn btn--secondary" id="student-print-progress" onclick="progressReport.open(${student.id})">${icon('printer')}Print progress report</button>
                        <button type="button" class="btn btn--secondary" id="student-print-conference" data-student-id="${student.id}">${icon('printer')}Print conference sheet</button>
                        <button class="btn btn--secondary" onclick="modals.showEditStudent(${student.id})">Edit</button>
                    </div>
                </div>
            `;
        }

        // Render Overview tab immediately
        await this.renderOverviewTab();
        if (typeof studentAlertsTab !== 'undefined') {
            studentAlertsTab.renderCount(student.id);
            if (startTab === 'alerts') await studentAlertsTab.render(student);
        }
    },

    renderOverviewTab: async function() {
        const { student, enrollments, classMap, attendanceStats, team } = this._data;
        const { total, absent, late, present, pct } = attendanceStats;
        const container = document.getElementById('student-detail-content');
        if (!container) return;

        // Past Enrollments: this student's rows from other school years, newest year first (i429 H2)
        const pastEnrollments = (this._data.allEnrollments || []).filter(e =>
            e.studentId === student.id && !e.deletedAt &&
            e.schoolYear && e.schoolYear !== this._data.activeYear
        ).sort((a, b) => String(b.schoolYear).localeCompare(String(a.schoolYear)));

        let html = `
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: var(--space-lg);">
                <div>
                    <h4 style="margin-bottom: var(--space-sm);">Attendance Summary</h4>
                    <div class="card" style="padding: var(--space-base);">
                        <div style="display: grid; grid-template-columns: repeat(4, 1fr); text-align: center; gap: var(--space-sm);">
                            <div><div style="font-size: 1.5em; font-weight: 700; color: var(--color-success);">${present}</div><div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Present</div></div>
                            <div><div style="font-size: 1.5em; font-weight: 700; color: var(--color-danger);">${absent}</div><div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Absent</div></div>
                            <div><div style="font-size: 1.5em; font-weight: 700; color: var(--color-warning);">${late}</div><div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Late</div></div>
                            <div><div style="font-size: 1.5em; font-weight: 700;">${pct}%</div><div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Rate</div></div>
                        </div>
                    </div>

                    <h4 style="margin: var(--space-lg) 0 var(--space-sm) 0;">Current Enrollments</h4>
                    ${(() => {
                        // i430: each current enrollment has End enrollment (a date, default today, then
                        // confirm); an ended one stays here as "ended <date>" with Undo end
                        const periodMap = this._data.periodYearMap || {};
                        const clsOf = e => {
                            const classIdFromPeriod = periodMap[String(e.period)];
                            return classMap.get(Number(classIdFromPeriod)) || classMap.get(classIdFromPeriod) || classMap.get(e.classId) || classMap.get(student.classId);
                        };
                        const nameOf = e => { const cls = clsOf(e); return `${cls ? escapeHtml(cls.name) : 'Unknown Class'} — Period ${escapeHtml(e.period || '?')}`; };
                        const current = enrollments.filter(e => !enrollmentEnded(e));
                        const ended = enrollments.filter(e => enrollmentEnded(e));
                        const today = getTodayString();
                        const btn = 'min-height: 44px; padding: var(--space-xs) var(--space-sm);';
                        let out = current.length ? current.map(e => `<div class="card" id="enrollment-card-${e.id}" style="padding: var(--space-sm) var(--space-base); margin-bottom: var(--space-sm);">
                                <div style="display: flex; align-items: center; justify-content: space-between; gap: var(--space-sm); flex-wrap: wrap;">
                                    <span>${nameOf(e)}${e.endedOn ? ` <span style="color: var(--color-warning);">· ends ${escapeHtml(formatEndedOn(e.endedOn))}</span>` : ''}</span>
                                    ${e.endedOn
                                        ? `<button type="button" class="btn btn--secondary" style="${btn}" id="undo-end-enrollment-${e.id}" onclick="pages.studentDetail.undoEndEnrollment(${e.id})">Undo end</button>`
                                        : `<button type="button" class="btn btn--secondary" style="${btn}" id="end-enrollment-btn-${e.id}" onclick="pages.studentDetail.showEndEnrollment(${e.id})">End enrollment</button>`}
                                </div>
                                <div id="end-enrollment-form-${e.id}" style="display: none; margin-top: var(--space-sm);">
                                    <label for="end-enrollment-date-${e.id}" style="display: block; font-size: var(--font-size-body-small); color: var(--color-text-secondary);">From this date on, the student is off this period's attendance, End Class and Wildcat lists. Earlier days stay as they are, and nothing is deleted.</label>
                                    <div style="display: flex; gap: var(--space-sm); flex-wrap: wrap; align-items: center; margin-top: var(--space-xs);">
                                        <input type="date" class="form-input" id="end-enrollment-date-${e.id}" value="${today}" style="min-height: 44px; max-width: 12em;">
                                        <button type="button" class="btn btn--danger" style="${btn}" id="end-enrollment-confirm-${e.id}" onclick="pages.studentDetail.confirmEndEnrollment(${e.id})">End on this date</button>
                                        <button type="button" class="btn btn--secondary" style="${btn}" onclick="pages.studentDetail.hideEndEnrollment(${e.id})">Cancel</button>
                                    </div>
                                </div>
                            </div>`).join('') : '<p style="color: var(--color-text-tertiary);">No current enrollments.</p>';
                        if (ended.length) {
                            out += `<p style="margin: var(--space-sm) 0 var(--space-xs); font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Ended this year</p>` +
                                ended.map(e => `<div class="card" id="enrollment-card-${e.id}" style="padding: var(--space-sm) var(--space-base); margin-bottom: var(--space-sm); display: flex; align-items: center; justify-content: space-between; gap: var(--space-sm); flex-wrap: wrap;">
                                    <span>${nameOf(e)} <span style="color: var(--color-text-secondary);">· ended ${escapeHtml(formatEndedOn(e.endedOn))}</span></span>
                                    <button type="button" class="btn btn--secondary" style="${btn}" id="undo-end-enrollment-${e.id}" onclick="pages.studentDetail.undoEndEnrollment(${e.id})">Undo end</button>
                                </div>`).join('');
                        }
                        return out;
                    })()}

                    ${team ? `
                    <h4 style="margin: var(--space-lg) 0 var(--space-sm) 0;">Team</h4>
                    <div class="card" style="padding: var(--space-sm) var(--space-base);">${escapeHtml(team.name)}</div>
                    ` : ''}
                    <div id="student-team-history-container"></div>
                </div>

                <div>
                    ${this.accommodationsHtml(student)}
                    ${pastEnrollments.length > 0 ? `
                    <details>
                        <summary style="cursor: pointer; font-weight: 600; margin-bottom: var(--space-sm);">Past Enrollments (${pastEnrollments.length})</summary>
                        ${pastEnrollments.map(e => {
                            const cls = classMap.get(e.classId);
                            return `<div class="card" style="padding: var(--space-sm) var(--space-base); margin-bottom: var(--space-sm);">
                                ${cls ? escapeHtml(cls.name) : 'Unknown'} — Period ${e.period || '?'} (${e.schoolYear || 'Unknown Year'})${e.endedOn ? ' · ended ' + escapeHtml(formatEndedOn(e.endedOn)) : ''}
                            </div>`;
                        }).join('')}
                    </details>
                    ` : ''}
                </div>
            </div>
        `;

        container.innerHTML = html;
        this.wireAccommodations(student);

        // Sprint 13.1: Load student team history
        try {
            const teamHistoryRecords = await db.teamHistory.where('studentId').equals(student.id).toArray();
            if (teamHistoryRecords.length > 0) {
                teamHistoryRecords.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
                const allTeamsForHistory = await db.teams.toArray();
                const teamMapForHistory = new Map(allTeamsForHistory.map(t => [t.id, t]));
                const historyHtml = teamHistoryRecords.map(record => {
                    const histTeam = teamMapForHistory.get(record.teamId);
                    const teamName = histTeam ? escapeHtml(histTeam.name) : 'Unknown Group';
                    const verb = record.action === 'joined' ? 'Joined' : 'Left';
                    const dateStr = record.timestamp ? new Date(record.timestamp).toLocaleDateString() : '';
                    return `<div style="padding: 2px 0; font-size: var(--font-size-body-small);">${verb} <strong>${teamName}</strong> — ${dateStr}</div>`;
                }).join('');

                const histContainer = document.getElementById('student-team-history-container');
                if (histContainer) {
                    histContainer.innerHTML = `
                        <h4 style="margin: var(--space-lg) 0 var(--space-sm) 0;">Team History</h4>
                        <div class="card" style="padding: var(--space-sm) var(--space-base);">${historyHtml}</div>
                    `;
                }
            }
        } catch (err) {
            console.error('Error loading student team history:', err);
        }
    },

    // ── B28 (i446): the Accommodations card, on this device only ──
    // One self-contained block (#student-accommodations) at the top of the Overview's right-hand column,
    // so B17 can move it into the new tabs as one piece. Built from ACCOMMODATION_FLAGS (a PLACEHOLDER
    // list, js/core/utils.js); read and written only through accommodations (never the database).
    // In Privacy mode nothing is drawn, not even the heading.
    accommodationsHtml: function(student) {
        if (typeof privacyMode !== 'undefined' && privacyMode.isOn()) return '';
        const set = accommodations.flagsFor(student);   // keyed by the student's uid (id if none)
        const rows = ACCOMMODATION_FLAGS.map(f => {
            const on = set.find(x => x.flag === f.id);
            const name = `accommodation-${f.id}`;
            const days = f.days ? `<div class="accommodations__days"${on ? '' : ' hidden'}>
                    <label for="${name}-days" class="card__label">School days added to this student's due dates</label>
                    <input type="number" class="form-input accommodations__days-input" id="${name}-days" data-flag="${f.id}" min="1" max="${accommodations.MAX_DAYS}" step="1" inputmode="numeric" value="${on ? on.days : accommodations.DEFAULT_DAYS}">
                </div>` : '';
            return `<div class="card__row accommodations__row" data-flag="${f.id}">
                <div class="accommodations__line">
                    <span class="accommodations__name" id="${name}-label">${escapeHtml(f.label)}</span>
                    <div class="filter-switch accommodations__switch" role="group" aria-labelledby="${name}-label">
                        <button type="button" class="btn btn--secondary${on ? '' : ' active'}" data-flag="${f.id}" data-on="0" aria-pressed="${on ? 'false' : 'true'}">Off</button>
                        <button type="button" class="btn btn--secondary${on ? ' active' : ''}" data-flag="${f.id}" data-on="1" aria-pressed="${on ? 'true' : 'false'}">On</button>
                    </div>
                </div>
                ${days}
            </div>`;
        }).join('');
        return `<section class="card accommodations" id="student-accommodations" aria-labelledby="student-accommodations-title">
                <h4 class="card__title" id="student-accommodations-title">Accommodations</h4>
                <p class="card__label accommodations__where">Saved on this device only. Your other device keeps its own list, and students never see it.</p>
                ${rows}
                <p class="card__label accommodations__status" id="student-accommodations-status" role="status" aria-live="polite"></p>
            </section>`;
    },

    wireAccommodations: function(student) {
        const who = { id: student.id, uid: student.uid };   // the flags are keyed by uid (id if none)
        const box = document.getElementById('student-accommodations');
        if (!box) return;
        const status = msg => { const el = document.getElementById('student-accommodations-status'); if (el) el.textContent = msg; };
        const redraw = () => {
            const html = this.accommodationsHtml(who);
            const now = document.getElementById('student-accommodations');
            if (!now || !now.isConnected || !html) return;
            const tmp = document.createElement('div');
            tmp.innerHTML = html;
            now.replaceWith(tmp.firstElementChild);
            this.wireAccommodations(who);
        };
        box.querySelectorAll('.accommodations__switch button').forEach(btn => btn.addEventListener('click', () => {
            const flag = btn.dataset.flag;
            const on = btn.dataset.on === '1';
            const daysEl = document.getElementById(`accommodation-${flag}-days`);
            const ok = accommodations.set(who, flag, on, daysEl ? daysEl.value : undefined);
            redraw();
            status(ok ? 'Saved on this device.' : 'Not saved: this device would not keep it. Try again.');
        }));
        // The days field saves in place (no redraw): its change fires on blur, often inside a tap on a switch
        box.querySelectorAll('.accommodations__days-input').forEach(input => input.addEventListener('change', () => {
            const flag = input.dataset.flag;
            if (!accommodations.flagsFor(who).some(x => x.flag === flag)) return;
            const ok = accommodations.set(who, flag, true, input.value);
            const kept = accommodations.flagsFor(who).find(x => x.flag === flag);
            if (kept && kept.days != null) input.value = kept.days;
            status(ok ? 'Saved on this device.' : 'Not saved: this device would not keep it. Try again.');
        }));
    },

    // ── i430: ending an enrollment (her own action; nothing is deleted) ──
    showEndEnrollment: function(enrollmentId) {
        const form = document.getElementById('end-enrollment-form-' + enrollmentId);
        if (form) form.style.display = 'block';
        const input = document.getElementById('end-enrollment-date-' + enrollmentId);
        if (input) { if (!input.value) input.value = getTodayString(); input.focus(); }
    },

    hideEndEnrollment: function(enrollmentId) {
        const form = document.getElementById('end-enrollment-form-' + enrollmentId);
        if (form) form.style.display = 'none';
    },

    // Sets (a YYYY-MM-DD date) or removes (null) an enrollment's end date, with updatedAt, so the
    // change syncs like any edit (newer wins). endedOn is a plain field: no index, no Dexie change.
    setEnrollmentEnd: async function(enrollmentId, endedOn) {
        if (endedOn !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(endedOn || ''))) throw new Error('Choose an end date.');
        let period = '';
        await saveTogether(['enrollments'], async () => {
            const e = await db.enrollments.get(enrollmentId);
            if (!e || e.deletedAt) throw new Error('That enrollment is no longer here.');
            period = e.period;
            // undefined removes the field (Dexie), so Undo end leaves no endedOn behind
            await db.enrollments.update(enrollmentId, { endedOn: endedOn || undefined, updatedAt: new Date().toISOString() });
            await logAction('update', 'enrollment', enrollmentId, endedOn
                ? `Ended enrollment in period ${e.period} on ${endedOn}`
                : `Undid the end of the enrollment in period ${e.period}`);
        });
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        return period;
    },

    confirmEndEnrollment: async function(enrollmentId) {
        const input = document.getElementById('end-enrollment-date-' + enrollmentId);
        const date = input ? input.value : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { ui.showToast('Choose an end date first.', 'warning'); return; }
        try {
            const period = await this.setEnrollmentEnd(enrollmentId, date);
            ui.showToast(`Enrollment in period ${period} ends ${formatEndedOn(date)}. Undo end brings it back.`, 'success');
        } catch (error) {
            console.error('End enrollment failed:', error);
            ui.showToast('Could not end the enrollment, so nothing was changed: ' + error.message, 'error');
            return;
        }
        if (this._data && this._data.student) await this.render(this._data.student.id);
    },

    undoEndEnrollment: async function(enrollmentId) {
        try {
            const period = await this.setEnrollmentEnd(enrollmentId, null);
            ui.showToast(`Enrollment in period ${period} is current again.`, 'success');
        } catch (error) {
            console.error('Undo end failed:', error);
            ui.showToast('Could not undo the end, so nothing was changed: ' + error.message, 'error');
            return;
        }
        if (this._data && this._data.student) await this.render(this._data.student.id);
    },

    renderAttendanceTab: function() {
        const { student, allAttendance, isNonInstructionalDay } = this._data;
        const container = document.getElementById('student-attendance-content');
        if (!container) return;

        const records = allAttendance
            .filter(r => String(r.studentId) === String(student.id) && !isNonInstructionalDay(r.date))
            .sort((a, b) => b.date.localeCompare(a.date));

        if (records.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No attendance records found.</p>';
            return;
        }

        const statusColors = { present: 'var(--color-success)', absent: 'var(--color-danger)', late: 'var(--color-warning)' };

        let html = '<div style="overflow-x: auto;"><table style="width: 100%; border-collapse: collapse;">';
        html += '<thead><tr style="border-bottom: 2px solid var(--color-border);">';
        html += '<th style="text-align: left; padding: var(--space-sm);">Date</th>';
        html += '<th style="text-align: left; padding: var(--space-sm);">Period</th>';
        html += '<th style="text-align: left; padding: var(--space-sm);">Status</th>';
        html += '<th style="text-align: left; padding: var(--space-sm);">Notes</th>';
        html += '</tr></thead><tbody>';

        records.forEach(r => {
            const color = statusColors[(r.status||'').toLowerCase()] || 'var(--color-text-tertiary)';
            html += `<tr style="border-bottom: 1px solid var(--color-border);">
                <td style="padding: var(--space-sm);">${r.date}</td>
                <td style="padding: var(--space-sm);">${r.period || '—'}</td>
                <td style="padding: var(--space-sm); color: ${color}; font-weight: 600; text-transform: capitalize;">${r.status || '—'}</td>
                <td style="padding: var(--space-sm); color: var(--color-text-secondary);">${escapeHtml(r.notes || '')}</td>
            </tr>`;
        });

        html += '</tbody></table></div>';
        container.innerHTML = html;
    },

    renderNotesTab: function() {
        const { student } = this._data;
        const saveBtn = document.getElementById('save-note-btn-student');
        if (saveBtn) {
            saveBtn.onclick = () => this.saveNote(student.id);
        }
        // Beta B33 (i608, i461): Log a contact, and the Contact filter (all notes, or contacts only)
        const logBtn = document.getElementById('log-contact-btn-student');
        if (logBtn) logBtn.onclick = () => contactLog.openSheet(student.id, null);
        document.querySelectorAll('[data-notes-filter]').forEach(b => {
            b.onclick = () => { this._notesFilter = b.dataset.notesFilter; this.loadNotes(student.id); };
        });
        this.loadNotes(student.id);
    },

    saveNote: async function(studentId) {
        const input = document.getElementById('note-input-student');
        const text = input ? input.value.trim() : '';
        if (!text) return;
        await db.notes.add({
            entityType: 'student',
            entityId: studentId,
            content: text,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        });
        driveSync.markDirty();
        if (input) input.value = '';
        this.loadNotes(studentId);
        ui.showToast('Note saved.', 'success');
    },

    loadNotes: async function(studentId) {
        const container = document.getElementById('notes-list-student');
        if (!container) return;
        const notes = await db.notes
            .where('entityType').equals('student')
            .filter(n => n.entityId === studentId)
            .toArray();
        notes.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        // Beta B33 (i608): the Contact filter; contacts carry a "Contact" chip, Edit and Delete
        const filter = this._notesFilter === 'contact' ? 'contact' : 'all';
        document.querySelectorAll('[data-notes-filter]').forEach(b => {
            const on = b.dataset.notesFilter === filter;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        const shown = filter === 'contact' ? notes.filter(n => contactLog.isContact(n)) : notes;
        if (shown.length === 0) {
            container.innerHTML = filter === 'contact'
                ? '<p style="color: var(--color-text-tertiary); font-style: italic;">No contacts logged yet.</p>'
                : '<p style="color: var(--color-text-tertiary); font-style: italic;">No notes yet.</p>';
            return;
        }
        container.innerHTML = shown.map(n => contactLog.isContact(n) ? `
            <div class="card contact-log__entry" data-contact-id="${Number(n.id)}" style="padding: var(--space-sm) var(--space-base); margin-bottom: var(--space-sm);">
                <div class="contact-log__head">
                    <span class="chip contact-log__chip">Contact</span>
                    <span class="contact-log__meta">${escapeHtml(contactLog.metaLine(n))}</span>
                </div>
                <div style="white-space: pre-wrap;">${escapeHtml(n.content)}</div>
                <div class="contact-log__actions">
                    <button type="button" class="btn btn--secondary" data-contact-edit="${Number(n.id)}" aria-label="Edit contact of ${escapeHtml(contactLog.shortDate(n.contactOn))}">Edit</button>
                    <button type="button" class="btn btn--ghost" data-contact-delete="${Number(n.id)}" aria-label="Delete contact of ${escapeHtml(contactLog.shortDate(n.contactOn))}">Delete</button>
                </div>
            </div>` : `
            <div class="card" style="padding: var(--space-sm) var(--space-base); margin-bottom: var(--space-sm);">
                <div style="font-size: var(--font-size-body-small); color: var(--color-text-tertiary); margin-bottom: 4px;">${new Date(n.createdAt).toLocaleDateString()}</div>
                <div>${escapeHtml(n.content)}</div>
            </div>
        `).join('');
        container.querySelectorAll('[data-contact-edit]').forEach(b => b.addEventListener('click', () => contactLog.openSheet(studentId, Number(b.dataset.contactEdit))));
        container.querySelectorAll('[data-contact-delete]').forEach(b => b.addEventListener('click', () => contactLog.remove(Number(b.dataset.contactDelete), studentId)));
    },

    renderAssignmentsTab: async function() {
        const { student, allActivities, allSubmissions, allCheckpoints, allCompletions, allSkills, allActivitySkills } = this._data;
        const container = document.getElementById('student-assignments-content');
        if (!container) return;

        container.innerHTML = '<p style="color: var(--color-text-tertiary);">Loading assignments...</p>';

        const studentClassId = student.classId;
        const activities = excludeDeleted(allActivities)
            .filter(a => a.classId === studentClassId)
            .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));

        if (activities.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No assignments found for this student\'s class.</p>';
            return;
        }

        const studentSubs = allSubmissions.filter(s => s.studentId === student.id);
        const subMap = new Map(studentSubs.map(s => [s.activityId, s]));

        const today = getTodayString();
        let totalCount = 0, submittedCount = 0, missingCount = 0, gradedCount = 0;

        const rows = activities.map(activity => {
            const sub = subMap.get(activity.id);
            const status = sub ? sub.status : 'not-started';
            const actCheckpoints = allCheckpoints.filter(cp => cp.activityId === activity.id);
            const cpDone = actCheckpoints.length > 0 ? allCompletions.filter(c =>
                String(c.studentId) === String(student.id) &&
                c.completed &&
                actCheckpoints.some(cp => cp.id === c.checkpointId)
            ).length : 0;

            const maxPoints = activity.defaultPoints || 100;
            let scoreDisplay = '—';
            if (sub) {
                const scoringType = activity.scoringType || 'complete-incomplete';
                if ((activity.checkpointGradeWeight || 0) > 0 && actCheckpoints.length > 0) {
                    const result = calculateFinalGrade(activity, student.id, sub, actCheckpoints, allCompletions);
                    scoreDisplay = `${Math.round(result.finalScore * maxPoints * 10) / 10} / ${maxPoints}`;
                } else if (scoringType === 'points' && sub.score != null) {
                    scoreDisplay = `${sub.score} / ${maxPoints}`;
                } else if (scoringType === 'complete-incomplete') {
                    scoreDisplay = (status === 'graded' || status === 'submitted') ? `${maxPoints} / ${maxPoints}` : `0 / ${maxPoints}`;
                } else if (scoringType === 'rubric') {
                    scoreDisplay = status === 'graded' ? 'Graded' : '—';
                }
            }

            const isPastDue = activity.dueDate && activity.dueDate < today;
            const isMissing = isPastDue && (!sub || sub.status === 'not-started');
            if (isMissing) missingCount++;
            if (status === 'graded') gradedCount++;
            if (status === 'submitted' || status === 'graded') submittedCount++;
            totalCount++;

            const feedbackLogs = this._data.allNotes ? this._data.allNotes.filter(n =>
                n.entityType === 'feedback-log' &&
                n.entityId === student.id &&
                formImport.feedbackLogIsFor(n, activity)
            ) : [];
            const feedbackStatus = feedbackLogs.length > 0 ? 'Sent' : (sub?.feedback ? 'Draft' : '—');

            const statusColors = { graded: 'var(--color-success)', submitted: 'var(--accent-text)', 'in-progress': 'var(--color-warning)', 'not-started': 'var(--color-text-tertiary)' };
            const statusColor = isMissing ? 'var(--color-danger)' : (statusColors[status] || 'var(--color-text-tertiary)');
            const statusLabel = isMissing ? 'Missing' : status;

            return { activity, sub, status, statusColor, statusLabel, scoreDisplay, actCheckpoints, cpDone, feedbackStatus };
        });

        // Summary cards
        let html = `
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: var(--space-sm); margin-bottom: var(--space-lg);">
                <div class="card" style="padding: var(--space-sm); text-align: center;">
                    <div style="font-size: 1.4em; font-weight: 700;">${totalCount}</div>
                    <div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Total</div>
                </div>
                <div class="card" style="padding: var(--space-sm); text-align: center;">
                    <div style="font-size: 1.4em; font-weight: 700; color: var(--color-success);">${gradedCount}</div>
                    <div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Graded</div>
                </div>
                <div class="card" style="padding: var(--space-sm); text-align: center;">
                    <div style="font-size: 1.4em; font-weight: 700; color: var(--color-danger);">${missingCount}</div>
                    <div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Missing</div>
                </div>
            </div>
            <div style="overflow-x: auto;">
            <table style="width: 100%; border-collapse: collapse;">
                <thead><tr style="border-bottom: 2px solid var(--color-border);">
                    <th style="text-align: left; padding: var(--space-sm);">Assignment</th>
                    <th style="text-align: left; padding: var(--space-sm);">Status</th>
                    <th style="text-align: left; padding: var(--space-sm);">Score</th>
                    <th style="text-align: left; padding: var(--space-sm);">Checkpoints</th>
                    <th style="text-align: left; padding: var(--space-sm);">Feedback</th>
                </tr></thead>
                <tbody>
        `;

        rows.forEach(({ activity, sub, status, statusColor, statusLabel, scoreDisplay, actCheckpoints, cpDone, feedbackStatus }) => {
            const cpDisplay = actCheckpoints.length > 0
                ? `<div style="display: flex; align-items: center; gap: var(--space-xs);">
                    <div style="flex: 1; background: var(--color-border); border-radius: var(--radius-sm); height: 6px; min-width: 60px;">
                        <div style="width: ${Math.round((cpDone/actCheckpoints.length)*100)}%; background: var(--color-success); height: 6px; border-radius: var(--radius-sm);"></div>
                    </div>
                    <span style="font-size: var(--font-size-body-small); white-space: nowrap;">${cpDone}/${actCheckpoints.length}</span>
                  </div>`
                : '—';

            html += `<tr style="border-bottom: 1px solid var(--color-border); cursor: pointer;" onclick="state.selectedActivity = ${activity.id}; router.navigate('activity-detail');">
                <td style="padding: var(--space-sm); font-weight: 500;">${escapeHtml(activity.name || '')}</td>
                <td style="padding: var(--space-sm); color: ${statusColor}; font-weight: 600; text-transform: capitalize;">${statusLabel}${status === 'graded' && sub?.gradedAt ? `<div style="font-size: var(--font-size-body-small); color: var(--color-text-tertiary); font-weight: 400; text-transform: none;">Graded: ${new Date(sub.gradedAt).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'})}</div>` : ''}</td>
                <td style="padding: var(--space-sm);">${scoreDisplay}</td>
                <td style="padding: var(--space-sm); min-width: 120px;">${cpDisplay}</td>
                <td style="padding: var(--space-sm); color: var(--color-text-secondary);">${feedbackStatus}</td>
            </tr>`;
        });

        html += '</tbody></table></div>';
        container.innerHTML = html;
    },

    renderStandardsTab: async function() {
        const container = document.getElementById('student-standards-content');
        if (!container || !this._data) return;

        const { student, allStandards, allActivityStandards, allActivities, allSubmissions } = this._data;
        container.innerHTML = '<p style="color: var(--color-text-tertiary);">Loading standards...</p>';

        if (allStandards.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No standards defined in the system.</p>';
            return;
        }

        const classActivities = excludeDeleted(allActivities).filter(a => a.classId === student.classId);
        const classActivityIds = new Set(classActivities.map(a => a.id));
        const relevantLinks = allActivityStandards.filter(as => classActivityIds.has(as.activityId));

        const standardData = [];
        for (const standard of allStandards) {
            const linkedActivityIds = relevantLinks
                .filter(as => as.standardId === standard.id)
                .map(as => as.activityId);

            if (linkedActivityIds.length === 0) continue;

            const activities = classActivities.filter(a => linkedActivityIds.includes(a.id));
            const studentSubs = allSubmissions.filter(s => s.studentId === student.id && linkedActivityIds.includes(s.activityId));

            let totalScore = 0, totalPossible = 0, gradedCount = 0;
            let lastDate = null;

            for (const activity of activities) {
                const sub = studentSubs.find(s => s.activityId === activity.id);
                if (!sub || sub.status !== 'graded') continue;

                const maxPoints = activity.defaultPoints || 100;
                let score = 0;

                if (activity.scoringType === 'points' && sub.score != null) {
                    score = sub.score;
                } else if (activity.scoringType === 'complete-incomplete') {
                    score = maxPoints;
                } else if (activity.scoringType === 'rubric' && sub.rubricScores) {
                    if (typeof calculateFinalGrade === 'function') {
                        const allCheckpoints = this._data.allCheckpoints || [];
                        const allCompletions = this._data.allCompletions || [];
                        const result = calculateFinalGrade(activity, student.id, sub, allCheckpoints.filter(cp => cp.activityId === activity.id), allCompletions);
                        score = result.finalScore * maxPoints;
                    }
                }

                totalScore += score;
                totalPossible += maxPoints;
                gradedCount++;

                const actDate = sub.gradedAt || sub.updatedAt || activity.endDate;
                if (!lastDate || actDate > lastDate) lastDate = actDate;
            }

            const avgPercent = totalPossible > 0 ? Math.round((totalScore / totalPossible) * 100) : null;

            standardData.push({
                standard,
                linkedCount: activities.length,
                gradedCount,
                avgPercent,
                lastDate
            });
        }

        if (standardData.length === 0) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No standards linked to assignments for this student\'s class.</p>';
            return;
        }

        standardData.sort((a, b) => (a.standard.code || a.standard.name || '').localeCompare(b.standard.code || b.standard.name || ''));

        let html = `
            <div style="overflow-x: auto;">
            <table style="width: 100%; border-collapse: collapse;">
                <thead><tr style="border-bottom: 2px solid var(--color-border);">
                    <th style="text-align: left; padding: var(--space-sm); cursor: pointer;" onclick="pages.studentDetail.sortStandards('code')">Standard</th>
                    <th style="text-align: left; padding: var(--space-sm);">Assignments</th>
                    <th style="text-align: left; padding: var(--space-sm); cursor: pointer;" onclick="pages.studentDetail.sortStandards('avg')">Average</th>
                    <th style="text-align: left; padding: var(--space-sm);">Last Activity</th>
                </tr></thead>
                <tbody>
        `;

        standardData.forEach(sd => {
            const avgDisplay = sd.avgPercent != null ? `${sd.avgPercent}%` : '—';
            const avgColor = sd.avgPercent == null ? 'var(--color-text-tertiary)'
                : sd.avgPercent >= 80 ? 'var(--color-success)'
                : sd.avgPercent >= 60 ? 'var(--color-warning)'
                : 'var(--color-error)';
            // s730: lastDate can be an assignment's end date ('YYYY-MM-DD'), which new Date() reads as the evening before
            const dateDisplay = sd.lastDate ? parseDateString(sd.lastDate).toLocaleDateString('en-US', {month: 'short', day: 'numeric'}) : '—';

            html += `<tr style="border-bottom: 1px solid var(--color-border);">
                <td style="padding: var(--space-sm);">
                    <strong>${escapeHtml(sd.standard.code || '')}</strong>
                    <div style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">${escapeHtml(sd.standard.name || '')}</div>
                </td>
                <td style="padding: var(--space-sm);">${sd.gradedCount} / ${sd.linkedCount}</td>
                <td style="padding: var(--space-sm); color: ${avgColor}; font-weight: 600;">${avgDisplay}</td>
                <td style="padding: var(--space-sm); color: var(--color-text-tertiary);">${dateDisplay}</td>
            </tr>`;
        });

        html += '</tbody></table></div>';
        container.innerHTML = html;

        this._standardsData = standardData;
    },

    sortStandards: function(field) {
        if (!this._standardsData) return;
        if (field === 'avg') {
            this._standardsData.sort((a, b) => (b.avgPercent || 0) - (a.avgPercent || 0));
        } else {
            this._standardsData.sort((a, b) => (a.standard.code || a.standard.name || '').localeCompare(b.standard.code || b.standard.name || ''));
        }
        this._tabsRendered['standards'] = false;
        this._tabsRendered['standards'] = true;
        this.renderStandardsTab();
    },
    
    renderSkillsPortfolio: async function(studentId) {
        const container = document.getElementById('student-skills-portfolio');
        if (!container) return;
        const { allSkills, allSkillLevels, allCertifications, allInventory,
                allActivities, allSubmissions, allCheckpoints,
                allSkillObservations } = this._data;

        // --- Helpers ---
        const levelValues = { 'Beginning': 1, 'Developing': 2, 'Proficient': 3, 'Advanced': 4 };
        const levelPct = { 'Beginning': 25, 'Developing': 50, 'Proficient': 75, 'Advanced': 100 };
        // Beta B05: level shades, with the guide's text on each (LEVEL_TEXT)
        const levelColors = LEVEL_FILL;

        function getTrajectory(observations) {
            if (!observations || observations.length < 2) return null;
            const sorted = [...observations].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
            const latest = levelValues[sorted[0].rating] || 0;
            const prior = levelValues[sorted[1].rating] || 0;
            if (latest > prior) return 'improving';
            if (latest < prior) return 'declining';
            return 'stable';
        }

        function trajectoryIcon(t) {
            if (t === 'improving') return '<span class="sp-trajectory sp-trajectory--up">↑</span>';
            if (t === 'declining') return '<span class="sp-trajectory sp-trajectory--down">↓</span>';
            if (t === 'stable') return '<span class="sp-trajectory sp-trajectory--stable">→</span>';
            return '<span class="sp-trajectory sp-trajectory--none">—</span>';
        }

        function ratingBadge(level) {
            if (!level) return '';
            const color = levelColors[level] || 'var(--color-text-tertiary)';
            return `<span class="sp-rating-badge" style="background: ${color}; color: ${LEVEL_TEXT[level] || 'var(--ink)'};">${escapeHtml(level)}</span>`;
        }

        function formatDate(dateStr) {
            if (!dateStr) return '—';
            const d = new Date(dateStr);
            return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        }

        // --- Data lookups ---
        const studentLevels = allSkillLevels.filter(sl => sl.studentId === studentId);
        const levelMap = new Map(studentLevels.map(sl => [sl.skillId, sl]));
        const studentObs = allSkillObservations.filter(o => o.studentId === studentId);
        const obsBySkill = new Map();
        studentObs.forEach(o => {
            if (!obsBySkill.has(o.skillId)) obsBySkill.set(o.skillId, []);
            obsBySkill.get(o.skillId).push(o);
        });
        const activityMap = new Map(allActivities.map(a => [a.id, a]));
        const checkpointMap = new Map(allCheckpoints.map(cp => [cp.id, cp]));

        // --- Assessed vs unassessed skills ---
        const assessedSkills = allSkills.filter(s => levelMap.has(s.id));

        // --- R5 (i399, s950): the grading engine's numbers, three cards and the skills table ---
        // Replaces the old summary bar (its "Skill Mastery" percent mixed every skill's marked level into one
        // number, and its Professional Practice percent came from submissions, not the engine).
        let html = await this.renderSkillsR5(studentId);

        // --- Ratings history: each rated skill, tap to open its ratings (unchanged) ---
        if (assessedSkills.length > 0) html += '<h3 class="sk5__h3" id="sk5-history-heading">Ratings history</h3>';

        // --- Skills grouped by category ---
        if (assessedSkills.length > 0) {
            const categories = new Map();
            assessedSkills.forEach(skill => {
                const cat = skill.category || 'Uncategorized';
                if (!categories.has(cat)) categories.set(cat, []);
                categories.get(cat).push(skill);
            });

            categories.forEach((skills, catName) => {
                html += `<div class="sp-category-group">
                    <h4 class="sp-category-header">${escapeHtml(catName)}</h4>`;

                skills.forEach(skill => {
                    const lvl = levelMap.get(skill.id);
                    const obs = obsBySkill.get(skill.id) || [];
                    const trajectory = getTrajectory(obs);
                    const sortedObs = [...obs].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
                    const lastObs = sortedObs[0];
                    const lastActivity = lastObs ? activityMap.get(lastObs.activityId) : null;
                    const skillRowId = `sp-obs-${skill.id}`;

                    html += `<div class="sp-skill-row">
                        <div class="sp-skill-main" onclick="document.getElementById('${skillRowId}').classList.toggle('hidden')">
                            <span class="sp-skill-name">${escapeHtml(skill.name || '')}</span>
                            ${ratingBadge(lvl ? lvl.level : null)}
                            ${trajectoryIcon(trajectory)}
                            ${lastObs ? `<span class="sp-last-observed">${formatDate(lastObs.createdAt)}${lastActivity ? ' · ' + escapeHtml(lastActivity.title || '') : ''}</span>` : ''}
                            <span class="sp-expand-toggle">${obs.length > 0 ? '▸ History (' + obs.length + ')' : ''}</span>
                        </div>`;

                    // Expandable observation history
                    if (obs.length > 0) {
                        html += `<div id="${skillRowId}" class="sp-obs-history hidden">`;

                        // Progression dots
                        html += '<div class="sp-progression-dots">';
                        [...obs].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')).forEach(o => {
                            const color = levelColors[o.rating] || 'var(--color-text-tertiary)';
                            html += `<span class="sp-dot" style="background: ${color};" title="${escapeHtml(o.rating || '')}"></span>`;
                        });
                        html += '</div>';

                        sortedObs.forEach(o => {
                            const act = activityMap.get(o.activityId);
                            const cp = o.checkpointId ? checkpointMap.get(o.checkpointId) : null;
                            html += `<div class="sp-obs-entry">
                                <span class="sp-obs-date">${formatDate(o.createdAt)}</span>
                                <span class="sp-obs-activity">${escapeHtml(act ? (act.title || '') : '—')}</span>
                                ${cp ? `<span class="sp-obs-checkpoint">CP: ${escapeHtml(cp.title || '')}</span>` : ''}
                                ${ratingBadge(o.rating)}
                                ${o.evidenceType ? `<span class="sp-obs-evidence">${escapeHtml(o.evidenceType === 'migrated' ? 'Migrated' : o.evidenceType)}</span>` : ''}
                                ${o.note ? `<span class="sp-obs-note">${escapeHtml(o.note)}</span>` : ''}
                            </div>`;
                        });
                        html += '</div>';
                    }
                    html += '</div>';
                });
                html += '</div>';
            });
        }

        // --- Certifications (preserved from existing code) ---
        const studentCerts = allCertifications.filter(c => c.studentId === studentId);
        if (studentCerts.length > 0) {
            const inventoryMap = new Map(allInventory.map(i => [i.id, i]));
            html += '<div class="sp-certs-section">';
            html += '<h4 class="sp-category-header">Certifications</h4>';
            html += '<div style="display: flex; flex-wrap: wrap; gap: var(--space-sm);">';
            studentCerts.forEach(cert => {
                const item = inventoryMap.get(cert.toolId);
                html += `<div style="padding: var(--space-xs) var(--space-sm); border-radius: var(--radius-md); background: var(--color-success)22; color: var(--color-success); font-size: var(--font-size-body-small); font-weight: 600;">
                    ✓ ${escapeHtml(item ? item.name : 'Unknown Tool')}
                </div>`;
            });
            html += '</div></div>';
        }

        // --- Empty state ---
        if (!html) {
            html = '<p style="color: var(--color-text-tertiary); font-style: italic;">No skills or certifications recorded yet.</p>';
        }

        container.innerHTML = html;
    },

    // R5 (i399, s950, spec §3.6 "Student skills"): the engine's two category numbers (never one combined
    // mark: Amendment 4), the Fastest way up card (skillsSummary.fastestWayUp, R5-2) and the skills table
    // for the student's first class graded by skills (the class the progress report opens with). Reads only.
    renderSkillsR5: async function(studentId) {
        const E = escapeHtml;
        const student = this._data && this._data.student;
        if (!student) return '';
        const options = await progressReport.classOptions(student);
        const opt = options.find(o => o.graded);
        if (!opt) return '<section class="sk5" id="sk5"><p class="sk5__none" id="sk5-not-graded">No class of this student is graded by skills, so there are no category numbers.</p></section>';
        const result = await masteryEngine.recomputeAll(opt.classId);
        const entry = skillsSummary.entryFor(result, studentId);
        if (!entry || (!entry.technical.count && !entry.professional.count)) {
            return `<section class="sk5" id="sk5"><p class="sk5__class">${E(opt.name)}</p><p class="sk5__none" id="sk5-empty">No skills in the opportunity set yet.</p></section>`;
        }
        const card = key => {
            const cat = entry[key];
            const avg = skillsSummary.average(cat);
            const n = cat.count;
            return `<div class="sk5-card" id="sk5-card-${key}">
                <div class="sk5-card__label">${E(skillsSummary.CATEGORY_LABELS[key])}</div>
                <div class="sk5-card__num" id="sk5-num-${key}">${avg == null ? '—' : avg}</div>
                <div class="sk5-card__sub">${n} skill${n === 1 ? '' : 's'} open so far · ${E(skillsSummary.CATEGORY_SHARE[key])} in Progressbook</div>
            </div>`;
        };
        const fast = skillsSummary.fastestWayUp(entry, result.config, result.mode, 2);
        const fastHtml = fast.length
            ? `<ol class="sk5-fast">${fast.map(f => `<li class="sk5-fast__item" data-skill-id="${E(f.skillId)}"><strong>${E(f.name)}</strong>: a ${f.first ? 'first' : 'next'} Proficient moves ${E(f.categoryLabel)} <span class="sk5-fast__nums">${f.from} → ${f.to}</span></li>`).join('')}</ol>`
            : '<p class="sk5-fast__none" id="sk5-fast-none">No skill would move a category right now.</p>';
        const table = key => {
            const rows = skillsSummary.rows(entry[key]);
            if (!rows.length) return '';
            return `<h3 class="sk5__h3">${E(skillsSummary.CATEGORY_LABELS[key])}</h3>
            <table class="sk5-table" id="sk5-table-${key}"><thead><tr><th>Skill</th><th>Level</th><th class="sk5-table__score">Score</th><th>History</th></tr></thead><tbody>
            ${rows.map(r => r.assessed
                ? `<tr class="sk5-row" data-skill-id="${E(r.skillId)}"><td>${E(r.name)}</td><td>${E(r.level)}</td><td class="sk5-table__score" title="Score after each rating: ${E(r.stepScores.map(x => x.toFixed(1)).join(', '))}">${r.score}</td><td class="sk5-row__history">${E(r.history)}</td></tr>`
                : `<tr class="sk5-row sk5-row--unshown" data-skill-id="${E(r.skillId)}"><td>${E(r.name)}</td><td class="sk5-row__unshown">Not shown yet</td><td class="sk5-table__score">${r.score}</td><td class="sk5-row__history">Counts as Beginning until shown</td></tr>`).join('')}
            </tbody></table>`;
        };
        return `<section class="sk5" id="sk5" data-class-id="${E(String(opt.classId))}">
            <p class="sk5__class">${E(opt.name)}</p>
            <div class="sk5__cards">
                ${card('technical')}
                ${card('professional')}
                <div class="sk5-card sk5-card--accent" id="sk5-card-fastest">
                    <div class="sk5-card__label sk5-card__label--accent">Fastest way up</div>
                    ${fastHtml}
                </div>
            </div>
            <section class="sk5-summary" id="sk5-summary" aria-label="Summary">
                <h3 class="sk5__h3">Summary</h3>
                <ul class="sk5-summary__list">${skillsSummary.summaryFor(result, studentId).map(t => `<li>${E(t)}</li>`).join('')}</ul>
            </section>
            ${table('technical')}
            ${table('professional')}
        </section>`;
    },
};
