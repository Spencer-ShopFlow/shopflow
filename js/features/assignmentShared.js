// ----------------------------------------
// Beta B20 (i624): the one editor's Google Classroom part and the helpers its Save, create, checkpoint
// removal and skills use (META's decision 1, Dec 25). Moved here from Full Edit (js/pages/activities.js,
// retired by B20): the Classroom controls' wiring (courses, coursework, topics, publishing, grade category,
// students, attachments, Create on Save and Update), and loadClassroom, the Classroom part of Full Edit's
// render, which the editor runs on every open, Undo and create. The controls live in index.html
// (#ae-classroom-home); the editor shows them in its Google Classroom section.
// ----------------------------------------
const assignmentShared = {
    _materials: [],
    _formFor: null,      // EP24: the record the Classroom part was loaded for (set by loadClassroom)
    _renderToken: 0,     // EP24: lets an older, slower load know it was replaced
    _data: null,         // { activity }: the stored row it was loaded from
    _resourceLinks: [],  // the stored row's resource links (Classroom attachments add them, as Full Edit's did)
    _unlinkCourses: [],

    // Full Edit's render, its Classroom part only: the controls start over from the stored row (activity = null:
    // create mode), and _formFor remembers which record they show and Max Points as it opened (s1010)
    loadClassroom: async function(activity) {
        const renderToken = ++this._renderToken;
        this._formFor = null;
        this._cpRemovalConfirmed.clear();   // s620 (R5 v2): a confirmation never outlives its form
        this._data = { activity: activity || null };
        this._materials = [];
        this._resourceLinks = [];
        this._resetClassroom();
        if (activity) {
            const maxEl = document.getElementById('fe-classroom-max-points');
            if (maxEl) maxEl.value = activity.defaultPoints || 100;
            state._classroomLinksTemp = activity.classroomLinks || {};
            state._classroomPendingCreate = {};
            this._materials = activity.materials || [];
            this.renderMaterialsList();
            this._resourceLinks = activity.resourceLinks || [];
        } else {
            state._classroomLinksTemp = {};
            state._classroomPendingCreate = {};
        }
        if (renderToken !== this._renderToken) { this._formFor = null; return; }
        const maxPtsEl = document.getElementById('fe-classroom-max-points');
        const openedMaxPoints = maxPtsEl ? maxPtsEl.value : null;
        this._formFor = activity
            ? { mode: 'edit', id: activity.id, name: activity.name, contractCode: activity.contractCode || null, updatedAt: activity.updatedAt || null, maxPoints: openedMaxPoints }
            : { mode: 'create', maxPoints: openedMaxPoints };
    },

    // Clears the Classroom part back to "Not linked" (Full Edit's resetClassroomSection, plan row 1-11, FF11)
    _resetClassroom: function() {
        const set = (id, prop, val) => { const el = document.getElementById(id); if (el) el[prop] = val; };
        const hide = id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; };
        set('fe-classroom-course', 'innerHTML', '<option value="">Not linked</option>');
        hide('fe-cw-group');
        hide('fe-topic-group');
        hide('fe-publish-group');
        hide('fe-grade-cat-group');
        hide('fe-assignees-group');
        hide('fe-materials-group');
        set('fe-classroom-cw', 'innerHTML', '<option value="">Select assignment...</option>');
        set('fe-classroom-topic', 'innerHTML', '<option value="">No topic</option>');
        set('fe-student-checklist', 'innerHTML', '');
        set('fe-materials-list', 'innerHTML', '');
        set('fe-classroom-max-points', 'value', '100');
        // s1010: the Grade Category list is filled per course when a course is chosen
        set('fe-grade-category', 'innerHTML', '<option value="">No category</option>');
        const publishRadio = document.querySelector('input[name="fe-publish-mode"][value="PUBLISHED"]');
        if (publishRadio) publishRadio.checked = true;
        const assigneeRadio = document.querySelector('input[name="fe-assignee-mode"][value="ALL_STUDENTS"]');
        if (assigneeRadio) assigneeRadio.checked = true;
        this._resetCwState();   // i302: Create/Update buttons and the helper line too
    },

    // The editor's name and dates, which Full Edit's own boxes held. B20 fixes v2, fix 1: in create mode too
    // (Full Edit's create read its own start-date box; the editor's create mode read nothing, so a Classroom
    // "On start date" create went out with no scheduled time)
    _basicsNow: function() {
        const ed = typeof pages !== 'undefined' ? pages.assignmentEditor : null;
        const d = ed && ed._draft;
        const shown = !!d && !!this._formFor && (ed._create ? this._formFor.mode === 'create' : this._formFor.id === ed._id);
        if (!shown) return { name: '', startDate: '', endDate: '' };
        return { name: d.name, startDate: d.startDate, endDate: d.endDate };
    },

    // s1010: Max Points → defaultPoints. { value } to write, {} to leave the stored value, { error }.
    _maxPointsToSave: function(formFor) {
        const el = document.getElementById('fe-classroom-max-points');
        if (!el || !formFor || el.value === formFor.maxPoints) return {};
        const raw = el.value.trim();
        const n = Number(raw);
        if (raw === '' || !Number.isFinite(n) || n <= 0) return { error: 'Max Points must be a number above 0.' };
        return { value: Math.round(n * 100) / 100 };
    },

    // Readable text for a value a text box can't hold (was "[object Object]")
    _readable: function(v) {
        if (Array.isArray(v)) return v.map(x => this._readable(x)).join('\n');
        if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}: ${this._readable(x)}`).join('\n');
        return String(v);
    },

    // s370: is the stored record's updatedAt later than the one this form loaded?
    _newerThanOpened: function(now, opened) {
        if (!now) return false;
        if (!opened) return true;
        const a = Date.parse(now), b = Date.parse(opened);
        return (isNaN(a) || isNaN(b)) ? String(now) > String(opened) : a > b;
    },

    // s370: skillsAssessed after this save, or null to leave it as stored (the ticks didn't change).
    // An unticked skill's entry goes (by id; an entry without a usable id by name, as activity detail
    // matches); a newly ticked skill gets the contract import's shape with no descriptors yet. Every
    // other entry (descriptors, checkpoints, retired or merged skills) stays as it is, in order.
    // s1010 (i071): one answer to "which skills": when it writes, every ticked skill ends up with an entry
    // (the links and skillsAssessed agree), and an entry added here is marked addedInApp, so a re-import
    // of the guide keeps it. `repair`: the two places disagreed when the form opened, so it writes even
    // when the ticks didn't change.
    _skillsAssessedFor: async function(stored, openedIds, repair, tickedIds) {
        // B19: the one editor passes its ticked ids; Full Edit reads its own boxes, as before
        const ticked = (Array.isArray(tickedIds) ? tickedIds : []).map(id => parseInt(id));
        const before = new Set((openedIds || []).map(String));
        const after = new Set(ticked.map(String));
        const removed = new Set([...before].filter(id => !after.has(id)));
        const added = ticked.filter(id => !before.has(String(id)));
        if (!removed.size && !added.length && !repair) return null;
        const byId = new Map((await db.skills.toArray()).map(s => [String(s.id), s]));
        const removedNames = new Set([...removed].map(id => byId.get(id)).filter(s => s && typeof s.name === 'string').map(s => s.name.trim().toLowerCase()));
        const hasId = e => e.skillId != null && !identity.parseSentinel(e.skillId);
        const list = (Array.isArray(stored && stored.skillsAssessed) ? stored.skillsAssessed : []).filter(e => {
            if (!e) return true;
            if (hasId(e)) return !removed.has(String(e.skillId));
            return !(typeof e.skillName === 'string' && removedNames.has(e.skillName.trim().toLowerCase()));
        });
        for (const id of ticked) {
            if (list.some(e => e && hasId(e) && String(e.skillId) === String(id))) continue;
            const s = byId.get(String(id));
            const name = s && typeof s.name === 'string' ? s.name.trim().toLowerCase() : null;
            if (name && list.some(e => e && !hasId(e) && typeof e.skillName === 'string' && e.skillName.trim().toLowerCase() === name)) continue;
            list.push({ skillName: s ? s.name : '', skillId: id, checkpoints: [], levels: {}, addedInApp: true });
        }
        return list;
    },

    // Imported certifications are { name, toolId }; typed ones are plain text (plan row 1-12).
    _certName: function(item) {
        return (item && typeof item === 'object') ? (item.name || '') : (item || '');
    },

    copyWidgetUrl: function(inputId) {
        const input = document.getElementById(inputId);
        if (!input || !input.value) return;
        navigator.clipboard.writeText(input.value).then(() => {
            ui.showToast('URL copied!', 'success');
        }).catch(() => {
            input.select();
            ui.showToast('Select All + Copy manually', 'info');
        });
    },

    loadCourses: async function() {
        const select = document.getElementById('fe-classroom-course');
        const renderToken = this._renderToken;
        select.innerHTML = '<option value="">Loading...</option>';
        select.disabled = true;

        try {
            const webhook = appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify({ token, action: 'list_classroom_courses' })
            });
            const result = await resp.json();
            if (renderToken !== this._renderToken) return;   // i302: another assignment was opened meanwhile

            select.innerHTML = '<option value="">Not linked</option>';
            if (result.status === 'success' && result.courses) {
                this._courseData = {};
                result.courses.forEach(c => {
                    this._courseData[c.id] = c;
                    select.innerHTML += `<option value="${c.id}">${escapeHtml(c.name)}${c.section ? ' — ' + escapeHtml(c.section) : ''}</option>`;
                });

                // Restore previously selected course
                const links = state._classroomLinksTemp || {};
                const existingCourseId = Object.keys(links)[0];
                if (existingCourseId) {
                    select.value = existingCourseId;
                    this.loadCoursework();
                }
            }
        } catch (err) {
            select.innerHTML = '<option value="">Error loading courses</option>';
            ui.showToast('Could not load courses: ' + err.message, 'error');
        } finally {
            select.disabled = false;
        }
    },

    loadCoursework: async function() {
        const courseId = document.getElementById('fe-classroom-course').value;
        this._courseChanged(courseId);   // i302
        const cwGroup = document.getElementById('fe-cw-group');
        const topicGroup = document.getElementById('fe-topic-group');
        const publishGroup = document.getElementById('fe-publish-group');
        const gradeCatGroup = document.getElementById('fe-grade-cat-group');
        const assigneesGroup = document.getElementById('fe-assignees-group');
        const materialsGroup = document.getElementById('fe-materials-group');
        if (!courseId) {
            [cwGroup, topicGroup, publishGroup, gradeCatGroup, assigneesGroup, materialsGroup].forEach(el => el.style.display = 'none');
            return;
        }

        // Show all sub-fields
        [cwGroup, topicGroup, publishGroup, gradeCatGroup, assigneesGroup, materialsGroup].forEach(el => el.style.display = '');
        this._fillGradeCategories(courseId);   // s1010

        // Set smart default for publish mode
        const startDate = this._basicsNow().startDate;
        const today = getTodayString();   // s730: not UTC (after 7 PM that was tomorrow)
        const publishMode = startDate && startDate > today ? 'ON_START_DATE' : 'PUBLISHED';
        const publishRadio = document.querySelector(`input[name="fe-publish-mode"][value="${publishMode}"]`);
        if (publishRadio) publishRadio.checked = true;
        this.toggleScheduleField();

        // Load coursework, topics, and students in parallel
        await Promise.all([
            this._loadCourseworkDropdown(courseId),
            this._loadTopics(courseId),
            this._loadStudentChecklist(courseId)
        ]);
    },

    // s1010: the Grade Category list is the chosen course's own categories (Load Courses brings them
    // from Classroom). It only had "No category" before, so a new Classroom assignment never got one.
    _fillGradeCategories: function(courseId) {
        const sel = document.getElementById('fe-grade-category');
        if (!sel) return;
        const course = (this._courseData || {})[courseId];
        const cats = course && Array.isArray(course.gradeCategories) ? course.gradeCategories.filter(c => c && c.id) : [];
        sel.innerHTML = '<option value="">No category</option>' + cats.map(c =>
            `<option value="${escapeHtml(String(c.id))}">${escapeHtml(c.name || String(c.id))}</option>`).join('');
        sel.value = '';
        const helper = sel.parentNode ? sel.parentNode.querySelector('.form-helper') : null;
        if (helper) helper.textContent = cats.length
            ? 'Used when "+ Create in Classroom" makes the assignment. These are this course\'s categories in Classroom.'
            : 'This course has no grade categories in Classroom (or Load Courses hasn\'t run), so a new assignment gets none.';
    },

    _loadCourseworkDropdown: async function(courseId) {
        const cwSelect = document.getElementById('fe-classroom-cw');
        const renderToken = this._renderToken;
        cwSelect.innerHTML = '<option value="">Loading...</option>';
        cwSelect.disabled = true;

        try {
            const webhook = appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify({ token, action: 'list_classroom_coursework', courseId })
            });
            const result = await resp.json();
            // i302: a reply for another open of the form, or for a course no longer chosen, changes nothing
            if (renderToken !== this._renderToken || document.getElementById('fe-classroom-course').value !== courseId) return;

            cwSelect.innerHTML = '<option value="">Select assignment...</option>';
            if (result.status === 'success' && result.coursework) {
                result.coursework.forEach(cw => {
                    cwSelect.innerHTML += `<option value="${cw.id}">${escapeHtml(cw.title)} (${cw.maxPoints || '?'} pts)</option>`;
                });
                cwSelect.dataset.loadedFor = courseId + '|' + renderToken;

                // Restore linked coursework (i302: Update only for a link that's in the list)
                const savedCwId = (state._classroomLinksTemp || {})[courseId];
                const listed = !!savedCwId && result.coursework.some(cw => String(cw.id) === String(savedCwId));
                if (this._pendingFor(courseId)) {
                    cwSelect.innerHTML = '<option value="PENDING_CREATE" selected>Will create on Save</option>';
                    this._showCwButtons('pending');
                } else if (listed) {
                    cwSelect.value = savedCwId;
                    this._showCwButtons('linked');
                } else {
                    this._showCwButtons(savedCwId ? 'missing' : null);
                }
            }
        } catch (err) {
            cwSelect.innerHTML = '<option value="">Error loading</option>';
        } finally {
            cwSelect.disabled = false;
        }
    },

    _loadTopics: async function(courseId) {
        const topicSelect = document.getElementById('fe-classroom-topic');
        topicSelect.innerHTML = '<option value="">Loading...</option>';

        try {
            const webhook = appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify({ token, action: 'list_classroom_topics', courseId })
            });
            const result = await resp.json();

            topicSelect.innerHTML = '<option value="">No topic</option>';
            if (result.status === 'success' && result.topics) {
                result.topics.forEach(t => {
                    topicSelect.innerHTML += `<option value="${t.topicId}">${escapeHtml(t.name)}</option>`;
                });
            }
        } catch (err) {
            topicSelect.innerHTML = '<option value="">Error loading topics</option>';
        }
    },

    createTopic: async function() {
        const topicName = prompt('Enter new topic name:');
        if (!topicName || !topicName.trim()) return;

        const courseId = document.getElementById('fe-classroom-course').value;
        if (!courseId) { ui.showToast('Select a course first', 'error'); return; }

        try {
            const webhook = appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify({ token, action: 'create_classroom_topic', courseId, name: topicName.trim() })
            });
            const result = await resp.json();

            if (result.status === 'success') {
                ui.showToast('Topic created: ' + result.name, 'success');
                const select = document.getElementById('fe-classroom-topic');
                const option = document.createElement('option');
                option.value = result.topicId;
                option.textContent = result.name;
                select.appendChild(option);
                select.value = result.topicId;
            } else {
                ui.showToast('Error: ' + result.message, 'error');
            }
        } catch (err) {
            ui.showToast('Network error: ' + err.message, 'error');
        }
    },

    toggleScheduleField: function() {
        const mode = document.querySelector('input[name="fe-publish-mode"]:checked')?.value;
        document.getElementById('fe-schedule-datetime').style.display = mode === 'SCHEDULED' ? '' : 'none';
    },

    toggleAssigneeList: function() {
        const mode = document.querySelector('input[name="fe-assignee-mode"]:checked')?.value;
        document.getElementById('fe-student-checklist').style.display = mode === 'INDIVIDUAL_STUDENTS' ? '' : 'none';
    },

    _loadStudentChecklist: async function(courseId) {
        const checklist = document.getElementById('fe-student-checklist');
        checklist.innerHTML = '<p class="cr-muted">Loading students...</p>';

        const classId = parseInt(this._data && this._data.activity ? this._data.activity.classId : '');   // Full Edit's class box showed the stored class (empty in create mode)
        if (!classId) {
            checklist.innerHTML = '<p class="form-helper">Select a class first to see students</p>';
            return;
        }

        // Find which periods belong to this class
        const cls = await db.classes.get(classId);
        if (!cls || !cls.periods || cls.periods.length === 0) {
            checklist.innerHTML = '<p class="form-helper">No periods assigned to this class</p>';
            return;
        }

        const activeYear = await getActiveSchoolYear();
        const allEnrollments = await db.enrollments.toArray();
        // Beta B19 (i623) fix 6: compare both sides as strings, so a class stored with number periods ([1]) finds its students
        const classPeriods = cls.periods.map(p => String(p));
        const matchingEnrollments = allEnrollments.filter(e => 
            classPeriods.includes(String(e.period)) && (e.schoolYear || '') === activeYear
        );
        const studentIds = [...new Set(matchingEnrollments.map(e => e.studentId))];

        const students = [];
        for (const sid of studentIds) {
            const s = await db.students.get(parseInt(sid));
            if (s && s.status !== 'archived' && s.email) {
                students.push(s);
            }
        }
        students.sort(sortByStudentName);

        if (students.length === 0) {
            checklist.innerHTML = '<p class="form-helper">No students with email addresses found in this class</p>';
            return;
        }

        // Beta B19 (i623): in the one editor, Privacy mode shows each student's id (no name, no email); Full Edit as before
        const ids = !!checklist.closest('#ae-classroom-host') && privacyMode.isOn();
        checklist.innerHTML = students.map(s => ids ? `
            <label class="ae-assignee">
                <input type="checkbox" class="fe-assignee-cb" value="${escapeHtml(s.email)}" checked>
                ${escapeHtml(s.anonId ? String(s.anonId) : 'Student ' + s.id)}
            </label>
        ` : `
            <label class="cr-assignee">
                <input type="checkbox" class="fe-assignee-cb" value="${escapeHtml(s.email)}" checked>
                ${escapeHtml(displayName(s))} <span class="cr-assignee__email">(${escapeHtml(s.email)})</span>
            </label>
        `).join('');
    },

    addMaterial: function(type) {
        if (type === 'link') {
            const url = prompt('Enter URL:');
            if (!url || !url.trim()) return;
            const title = prompt('Display title (optional):') || '';
            this._materials.push({ type: 'link', url: url.trim(), title: title.trim() });
        } else if (type === 'driveFile') {
            const fileId = prompt('Enter Google Drive file ID:\n(The part between /d/ and /edit in the URL)');
            if (!fileId || !fileId.trim()) return;
            const title = prompt('Display title (optional):') || 'Drive file';
            this._materials.push({ type: 'driveFile', driveFileId: fileId.trim(), title: title.trim() });
        } else if (type === 'youtubeVideo') {
            const input = prompt('Enter YouTube video URL or ID:');
            if (!input || !input.trim()) return;
            let videoId = input.trim();
            const urlMatch = videoId.match(/(?:v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
            if (urlMatch) videoId = urlMatch[1];
            const title = prompt('Display title (optional):') || 'YouTube video';
            this._materials.push({ type: 'youtubeVideo', youtubeId: videoId, title: title.trim() });
        }
        this.renderMaterialsList();
    },

    moveMaterial: function(index, direction) {
        const newIndex = index + direction;
        if (newIndex < 0 || newIndex >= this._materials.length) return;
        const item = this._materials.splice(index, 1)[0];
        this._materials.splice(newIndex, 0, item);
        this.renderMaterialsList();
    },

    removeMaterial: function(index) {
        this._materials.splice(index, 1);
        this.renderMaterialsList();
    },

    renderMaterialsList: function() {
        const container = document.getElementById('fe-materials-list');
        if (this._materials.length === 0) {
            container.innerHTML = '<p class="form-helper cr-flush">No attachments added</p>';
            return;
        }

        container.innerHTML = this._materials.map((m, i) => {
            const matIcon = m.type === 'link' ? icon('link') : m.type === 'driveFile' ? icon('file') : icon('video');
            const label = m.title || m.url || m.driveFileId || m.youtubeId;
            const upDisabled = i === 0 ? 'disabled' : '';
            const downDisabled = i === this._materials.length - 1 ? 'disabled' : '';
            return `
                <div class="fe-material-row">
                    <span class="fe-material-icon">${matIcon}</span>
                    <span class="fe-material-label">${escapeHtml(label)}</span>
                    <button type="button" class="fe-material-reorder" ${upDisabled} data-cr="moveMaterial" data-cr-arg="${i}" data-cr-dir="-1" title="Move up" aria-label="Move attachment ${i + 1} up">▲</button>
                    <button type="button" class="fe-material-reorder" ${downDisabled} data-cr="moveMaterial" data-cr-arg="${i}" data-cr-dir="1" title="Move down" aria-label="Move attachment ${i + 1} down">▼</button>
                    <button type="button" class="fe-material-remove" data-cr="removeMaterial" data-cr-arg="${i}" aria-label="Remove attachment ${i + 1}">✕</button>
                </div>
            `;
        }).join('');
    },

    // mode: 'linked' (the saved link is in the course's list), 'missing' (a saved link the list doesn't
    // have), 'pending' (created on Save, this course), or null (not linked)
    _showCwButtons: function(mode) {
        const createBtn = document.getElementById('fe-create-cw-btn');
        const updateBtn = document.getElementById('fe-update-cw-btn');
        const helper = document.getElementById('fe-cw-helper');
        if (createBtn) createBtn.style.display = (mode === 'linked' || mode === 'pending') ? 'none' : '';
        if (updateBtn) updateBtn.style.display = mode === 'linked' ? '' : 'none';
        if (helper) helper.textContent = mode === 'linked' ? 'Linked to this assignment'
            : mode === 'missing' ? 'This assignment\'s saved Classroom link was not found in this course in Classroom. Pick its assignment from the list, create a new one, or choose "Not linked" and Save to remove the link.'
            : mode === 'pending' ? 'Will be created in Classroom when you save'
            : '';
    },

    // Every open (create and edit) starts with nothing linked on screen
    _resetCwState: function() {
        this._cwCourse = null;
        this._unlinkCourses = [];
        const cwSelect = document.getElementById('fe-classroom-cw');
        if (cwSelect) delete cwSelect.dataset.loadedFor;
        this._showCwButtons(null);
    },

    // A "create on Save" chosen in this open of the form, for this course
    _pendingFor: function(courseId) {
        const p = (state._classroomPendingCreate || {})[courseId];
        return p && p.renderToken === this._renderToken ? p : null;
    },

    // The course dropdown changed: the buttons start over, and "Not linked" after a course
    // drops that course's link and its "create on Save" (picking the course again takes it back)
    _courseChanged: function(courseId) {
        const prev = this._cwCourse;
        if (!courseId && prev) {
            if ((state._classroomLinksTemp || {})[prev] && !this._unlinkCourses.includes(prev)) this._unlinkCourses.push(prev);
            if (this._pendingFor(prev)) delete state._classroomPendingCreate[prev];
        }
        if (courseId) this._unlinkCourses = this._unlinkCourses.filter(c => c !== courseId);
        this._cwCourse = courseId || null;
        const cwSelect = document.getElementById('fe-classroom-cw');
        if (cwSelect) delete cwSelect.dataset.loadedFor;
        this._showCwButtons(null);
    },

    createCoursework: function() {
        const courseId = document.getElementById('fe-classroom-course').value;
        if (!courseId) { ui.showToast('Select a course first', 'error'); return; }

        const maxPoints = parseInt(document.getElementById('fe-classroom-max-points').value) || 100;
        const topicId = document.getElementById('fe-classroom-topic').value || null;
        const publishMode = document.querySelector('input[name="fe-publish-mode"]:checked')?.value || 'PUBLISHED';
        // s730: the picker's wall-clock time ('YYYY-MM-DDTHH:MM', no zone) goes to Classroom as a full UTC time;
        // the webhook passes scheduledTime straight to Classroom, which needs the zone
        const scheduledTime = publishMode === 'SCHEDULED' ? (localDateTimeToISO(document.getElementById('fe-scheduled-time').value) || null) : null;
        const assigneeMode = document.querySelector('input[name="fe-assignee-mode"]:checked')?.value || 'ALL_STUDENTS';
        // s1010: the chosen grade category, as the webhook takes it ({ id, name })
        const catId = document.getElementById('fe-grade-category')?.value || '';
        const course = (this._courseData || {})[courseId];
        const cat = catId && course && Array.isArray(course.gradeCategories) ? course.gradeCategories.find(c => c && String(c.id) === catId) : null;
        const gradeCategory = cat ? { id: cat.id, name: cat.name || '' } : null;

        // Collect selected student emails if assigning individually
        let studentEmails = [];
        if (assigneeMode === 'INDIVIDUAL_STUDENTS') {
            studentEmails = Array.from(document.querySelectorAll('.fe-assignee-cb:checked')).map(cb => cb.value);
        }

        // Handle On Start Date mode (Opus suggestion)
        let finalPublishState = publishMode;
        let finalScheduledTime = scheduledTime;
        if (publishMode === 'ON_START_DATE') {
            const startDate = this._basicsNow().startDate;
            const now = new Date();
            // s730: 6:00 AM on the start date on her clock, in standard or daylight time (the hard-coded
            // -05:00 made it 7:00 AM after the Mar 14 clock change)
            const startIso = startDate ? localDateTimeToISO(startDate, '06:00') : null;
            const startDateTime = startIso ? new Date(startIso) : null;
            if (startDate && startDateTime > now) {
                finalPublishState = 'SCHEDULED';
                finalScheduledTime = startIso;
            } else {
                // Start date is today or past — publish immediately instead
                finalPublishState = 'PUBLISHED';
                finalScheduledTime = null;
            }
        }

        state._classroomPendingCreate = state._classroomPendingCreate || {};
        state._classroomPendingCreate[courseId] = {
            renderToken: this._renderToken,   // i302: created only by a save of this open of the form
            maxPoints,
            topicId,
            publishState: finalPublishState,
            scheduledTime: finalScheduledTime,
            assigneeMode,
            studentEmails,
            gradeCategory,
        };

        // Show visual confirmation
        const cwSelect = document.getElementById('fe-classroom-cw');
        cwSelect.innerHTML = '<option value="PENDING_CREATE" selected>Will create on Save</option>';
        this._showCwButtons('pending');

        ui.showToast('Assignment will be created in Classroom when you save', 'info');
    },

    updateCoursework: async function() {
        const courseId = document.getElementById('fe-classroom-course').value;
        const cwId = document.getElementById('fe-classroom-cw').value;
        if (!courseId || !cwId || cwId === 'PENDING_CREATE') {
            ui.showToast('No linked Classroom assignment to update', 'error');
            return;
        }

        const title = this._basicsNow().name.trim();
        const maxPoints = parseInt(document.getElementById('fe-classroom-max-points').value) || 100;
        const endDate = this._basicsNow().endDate;
        const webhook = appStorage.local.getItem('webhook_wildcat');
        const token = appStorage.local.getItem('webhook_token') || '';

        if (!webhook) {
            ui.showToast('No webhook configured', 'error');
            return;
        }

        try {
            const payload = {
                token: token,
                action: 'update_classroom_coursework',
                courseId: courseId,
                courseWorkId: cwId,
                title: title,
                maxPoints: maxPoints
            };
            if (endDate && endDate > getTodayString()) payload.dueDate = endDate;   // s730: today on her calendar, not UTC
            // The same links a new assignment gets. The webhook (P29f) lists the ones not attached yet in
            // the description; it's always sent, even empty, so removing the last link clears that list.
            payload.materials = hubSync.classroomMaterials(this._data?.activity?.sitePageUrl || null, title, this._materials, this._resourceLinks);

            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            const result = await resp.json();

            if (result.status === 'success') {
                // P29f's webhook also says how many links the description lists (older webhooks don't)
                const linkNote = result.linksInDescription > 0 ? ' · ' + result.linksInDescription + ' link' + (result.linksInDescription === 1 ? '' : 's') + ' listed in the description' : '';
                sendWords.toast('✓ Updated in Classroom: ' + result.title + ' (' + result.maxPoints + ' pts)' + linkNote, 'success', 'Classroom not updated');
                if (result.linksError) ui.showToast('Links not added to the description: ' + result.linksError, 'warning');
            } else {
                ui.showToast('Update failed: ' + (result.message || 'Unknown error'), 'error');
            }
        } catch (err) {
            ui.showToast('Classroom error: ' + err.message, 'error');
        }
    },

    _processPendingClassroomCreates: async function(activityData, name, description, endDate, formToken) {
        const pendingCreates = state._classroomPendingCreate || {};
        // i302: only the creates chosen in the form being saved, so a link lands on the assignment it was made for
        const pendingCourseIds = Object.keys(pendingCreates).filter(c => pendingCreates[c].renderToken === formToken);
        if (pendingCourseIds.length === 0) return;

        const webhook = appStorage.local.getItem('webhook_wildcat');
        const token = appStorage.local.getItem('webhook_token') || '';
        if (!webhook) return;

        const links = activityData.classroomLinks || {};

        for (const courseId of pendingCourseIds) {
            try {
                const pending = pendingCreates[courseId];
                const payload = {
                    token,
                    action: 'create_classroom_coursework',
                    courseId,
                    title: name,
                    maxPoints: pending.maxPoints
                };
                if (description) payload.description = description;
                if (endDate && endDate > getTodayString()) payload.dueDate = endDate;

                // Sprint 11 additions
                if (pending.topicId) payload.topicId = pending.topicId;
                if (pending.publishState) payload.publishState = pending.publishState;
                if (pending.scheduledTime) payload.scheduledTime = pending.scheduledTime;
                if (pending.gradeCategory) payload.gradeCategory = pending.gradeCategory;
                if (pending.assigneeMode === 'INDIVIDUAL_STUDENTS' && pending.studentEmails?.length > 0) {
                    payload.assigneeMode = 'INDIVIDUAL_STUDENTS';
                    payload.studentEmails = pending.studentEmails;
                }
                // Site Page URL from the form (so a new assignment gets it too, X15), and each link
                // only once: Classroom rejects duplicate materials (plan row 1-12, backlog #5)
                // Her links request (1 Oct): the resource links go to Classroom too, each link once
                const sitePageUrl = activityData.sitePageUrl || this._data?.activity?.sitePageUrl || null;
                const capped = hubSync.forCreate(hubSync.classroomMaterials(sitePageUrl, name, this._materials, this._resourceLinks));
                if (capped.materials.length > 0) {
                    payload.materials = capped.materials;
                }

                const resp = await webhookFetch(webhook, { method: 'POST', body: JSON.stringify(payload) });
                const result = await resp.json();

                if (result.status === 'success') {
                    if (!betaSend.stopped(result)) links[courseId] = result.courseworkId;   // B2W (i615): no made-up link
                    sendWords.toast('✓ Created "' + result.title + '" in Classroom' + hubSync.leftNote(capped.left), 'success', 'not created in Classroom');
                } else {
                    ui.showToast('Classroom create failed: ' + (result.message || 'Unknown error'), 'error');
                    // Reset UI so teacher can retry on next save
                    const cwSelect = document.getElementById('fe-classroom-cw');
                    if (cwSelect) cwSelect.innerHTML = '<option value="">Select assignment...</option>';
                    const createBtn = document.getElementById('fe-create-cw-btn');
                    if (createBtn) createBtn.style.display = '';
                }
            } catch (err) {
                ui.showToast('Classroom error: ' + err.message, 'error');
                // Reset UI so teacher can retry on next save
                const cwSelect = document.getElementById('fe-classroom-cw');
                if (cwSelect) cwSelect.innerHTML = '<option value="">Select assignment...</option>';
                const createBtn = document.getElementById('fe-create-cw-btn');
                if (createBtn) createBtn.style.display = '';
            }
        }

        activityData.classroomLinks = Object.keys(links).length > 0 ? links : null;
    },

    // R5 fix 3: checkpoint ids whose removal she confirmed in this form (#136's ✕ question calls
    // noteCheckpointRemovalConfirmed after OK). Cleared after each save.
    _cpRemovalConfirmed: new Set(),

    noteCheckpointRemovalConfirmed: function(cpId) {
        if (cpId !== undefined && cpId !== null && cpId !== '') this._cpRemovalConfirmed.add(String(cpId));
    },

    _saveLinkedStandards: async function(activityId, tickedIds) {
        // s620 (i233): a link still ticked stays the same record; only unticked links are deleted
        // (each deletion goes on the synced list), and only newly ticked ones are added
        // B19: the one editor passes its ticked ids; Full Edit reads its own boxes, as before
        const tickedList = (Array.isArray(tickedIds) ? tickedIds : []).map(id => parseInt(id));
        const existing = await db.activityStandards.where('activityId').equals(activityId).toArray();
        const ticked = new Set(tickedList.map(String));
        const have = new Set();
        for (const link of existing) {
            if (ticked.has(String(link.standardId)) && !have.has(String(link.standardId))) { have.add(String(link.standardId)); continue; }
            await db.activityStandards.delete(link.id);
        }
        const checked = tickedList.filter(id => !have.has(String(id)));
        for (const sid of checked) {
            if (have.has(String(sid))) continue;
            have.add(String(sid));
            await db.activityStandards.add({
                activityId,
                standardId: sid,
                updatedAt: new Date().toISOString()
            });
        }
    },

    _saveLinkedSkills: async function(activityId, tickedIds) {
        // Links on retired or merged-away skills aren't shown here, so they're kept as they are
        // (hidden history, P16 C3); only the visible links are replaced by the ticked boxes.
        // s620 (i233): a link still ticked stays the same record; only unticked links are deleted
        // (each deletion goes on the synced list), and only newly ticked ones are added.
        // B19: the one editor passes its ticked ids; Full Edit reads its own boxes, as before
        const tickedList = (Array.isArray(tickedIds) ? tickedIds : []).map(id => parseInt(id));
        const hidden = await getHiddenSkillIds();
        const existing = await db.activitySkills.where('activityId').equals(activityId).toArray();
        const ticked = new Set(tickedList.map(String));
        const have = new Set();
        for (const link of existing) {
            if (link.deletedAt || hidden.has(link.skillId)) continue;
            if (ticked.has(String(link.skillId)) && !have.has(String(link.skillId))) { have.add(String(link.skillId)); continue; }
            await db.activitySkills.delete(link.id);
        }
        const checked = tickedList.filter(id => !have.has(String(id)));
        for (const kid of checked) {
            if (have.has(String(kid))) continue;
            have.add(String(kid));
            await db.activitySkills.add({
                activityId,
                skillId: kid,
                updatedAt: new Date().toISOString()
            });
        }
    },

    // Moved from Full Edit with it (B20): no caller today (it was Full Edit's rubric push; item i594 is about the
    // action it asks for). Kept, word for word, so the consent screen's destination table still matches the code (s390).
    _pushRubricToClassroom: async function(activityId, activityData, rubric) {
      if (!activityData.classroomLinks) return;

      const webhook = appStorage.local.getItem('webhook_wildcat');
      const token = appStorage.local.getItem('webhook_token') || '';
      if (!webhook) return;

      const links = activityData.classroomLinks;
      const levels = rubric.levels || [];
      const pointsPerLevel = levels.map((_, i) => levels.length - i);

      const criteria = (rubric.criteria || []).map(c => ({
          title: c.name,
          description: '',
          levels: levels.map((levelName, i) => ({
              title: levelName,
              description: c.descriptions?.[i] || '',
              points: pointsPerLevel[i]
          }))
      }));

      for (const courseId of Object.keys(links)) {
          const courseWorkId = links[courseId];
          if (!courseWorkId || courseWorkId === 'PENDING_CREATE') continue;

          try {
              const resp = await webhookFetch(webhook, {
                  method: 'POST',
                  body: JSON.stringify({
                      token, action: 'create_classroom_rubric',
                      courseId, courseWorkId, criteria
                  })
              });
              const result = await resp.json();

              if (result.status === 'success') {
                  sendWords.toast('Rubric synced to Classroom', 'success', 'the rubric not sent to Classroom');
              } else {
                  console.warn('Rubric push failed:', result.message);
                  if (result.message && result.message.includes('UserIneligibleToModifyRubrics')) {
                      ui.showToast('Rubric sync requires a premium Google Workspace for Education license', 'warning');
                  } else if (result.message && result.message.includes('not found')) {
                      ui.showToast('Rubric push not available — may require Google Developer Preview enrollment', 'warning');
                  } else {
                      ui.showToast('Rubric sync error: ' + result.message, 'error');
                  }
              }
          } catch (err) {
              console.error('Rubric push error:', err);
          }
      }
  },
};

// The Classroom part's controls call the shared code through one delegated listener (no inline handlers,
// i475): data-cr names the function, data-cr-on the event (click by default), data-cr-arg its argument.
// The call goes through the object at the time of the event, so the guard wrappers (guards.js) still run.
for (const type of ['click', 'change', 'input']) {
    document.addEventListener(type, e => {
        const el = e.target && e.target.closest ? e.target.closest('[data-cr]') : null;
        if (!el || (el.dataset.crOn || 'click') !== type || el.disabled) return;
        const fn = assignmentShared[el.dataset.cr];
        if (typeof fn !== 'function') return;
        if (el.dataset.cr === 'moveMaterial') return fn.call(assignmentShared, Number(el.dataset.crArg), Number(el.dataset.crDir));
        if (el.dataset.cr === 'removeMaterial') return fn.call(assignmentShared, Number(el.dataset.crArg));
        return el.dataset.crArg !== undefined ? fn.call(assignmentShared, el.dataset.crArg) : fn.call(assignmentShared);
    });
}
