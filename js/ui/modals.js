// ============================================
// MODAL MANAGEMENT
// ============================================

const modals = {
    // s360 (i115): each editor saves to the record it was opened for, the way Full Edit does (EP24).
    // The record's own id is kept here when its editor finishes opening; Save reads it from here and
    // never from state.editingStudentId and the like, which another open or render can change meanwhile.
    _formFor: {},     // kind -> { mode: 'edit', id } or { mode: 'create' }; missing while an edit is loading
    _openToken: {},   // kind -> number, so an older, slower open can't claim the form
    _beginEdit: function(kind) {
        this._openToken[kind] = (this._openToken[kind] || 0) + 1;
        this._formFor[kind] = null;   // saving is blocked until this open finishes
        return this._openToken[kind];
    },
    _finishEdit: function(kind, token, id) {
        if (token === this._openToken[kind]) this._formFor[kind] = { mode: 'edit', id };
    },
    _openCreate: function(kind) {
        this._openToken[kind] = (this._openToken[kind] || 0) + 1;
        this._formFor[kind] = { mode: 'create' };
    },
    _closeForm: function(kind) {
        this._openToken[kind] = (this._openToken[kind] || 0) + 1;
        this._formFor[kind] = null;
    },
    // What Save writes to: the form's own record, or null (nothing is saved) after a toast that says why
    _formTarget: async function(kind, table, label) {
        const formFor = this._formFor[kind];
        const blocked = why => ui.showToast('Save blocked — nothing was saved. ' + why + ' Close this form and open it again.', 'error', 10000);
        if (!formFor) { blocked('This form did not finish loading.'); return null; }
        if (formFor.mode === 'edit') {
            if (formFor.id === null || formFor.id === undefined) { blocked('The form lost track of which ' + label + ' it is editing.'); return null; }
            if (!(await db[table].get(formFor.id))) { blocked('The ' + label + ' this form was opened for is no longer on file.'); return null; }
        }
        return formFor;
    },

    showAddStudent: async function() { // Added 'async' here!
        state.editingStudentId = null;
        this._openCreate('student');
        document.getElementById('student-modal-title').textContent = 'Add Student';
        document.getElementById('student-form').reset();
        document.getElementById('student-anon-id-group').style.display = 'none';
        
        // Populate Teacher Dropdown ---
        await this.fillTeacherSelect(document.getElementById('student-wp-teacher'), '', '');
        // Populate Class Dropdown
        const classSelect = document.getElementById('student-class-id');
        classSelect.innerHTML = '<option value="">Select Class...</option>';
        const activeClasses = (await db.classes.toArray()).filter(c => c.status !== 'archived');
        activeClasses.forEach(cls => {
            const option = document.createElement('option');
            option.value = cls.id;
            option.textContent = cls.name;
            classSelect.appendChild(option);
        });

        ui.showModal('modal-student');
    },
    
    showEditStudent: async function(studentId) {
        state.editingStudentId = studentId;
        const openToken = this._beginEdit('student');   // s360
        document.getElementById('student-modal-title').textContent = 'Edit Student';
        
        try {
            // Fetch the student details
            const student = await db.students.get(studentId);
            
            // Fetch the student's period enrollments
            const activeYear = await getActiveSchoolYear();
            const enrollments = await db.enrollments.where('studentId').equals(studentId).toArray();
            const activeEnrollments = enrollments.filter(e => e.schoolYear === activeYear || !e.schoolYear);
            // i430: an ended enrollment isn't ticked (Undo end on the student page brings it back)
            const studentPeriods = activeEnrollments.filter(e => !enrollmentEnded(e)).map(e => e.period);

            // Build enrollment history for display
            const historicEnrollments = enrollments.filter(e => e.schoolYear && e.schoolYear !== activeYear);
            const historyByYear = {};
            historicEnrollments.forEach(e => {
                if (!historyByYear[e.schoolYear]) historyByYear[e.schoolYear] = [];
                historyByYear[e.schoolYear].push(e.period);
            });

            if (student) {
                // Populate Teacher Dropdown (keeps a teacher who isn't in the list, 2-05)
                await this.fillTeacherSelect(document.getElementById('student-wp-teacher'), student.wildcatTeacherEmail, student.wildcatTeacher);

                // Fill the Name
                document.getElementById('student-first-name').value = student.firstName || '';
                document.getElementById('student-last-name').value = student.lastName || '';
                // Show the anonymous ID (read-only) when editing
                const anonGroup = document.getElementById('student-anon-id-group');
                if (student.anonId) {
                    document.getElementById('student-anon-id').value = student.anonId;
                    anonGroup.style.display = 'block';
                } else {
                    anonGroup.style.display = 'none';
                }
                
                // Fill the Student Email
                document.getElementById('student-email').value = student.email || '';
                document.getElementById('student-progressbook-id').value = student.progressbookId || '';   // 3-04
                
                // Populate and pre-select Class Dropdown
                const classSelect = document.getElementById('student-class-id');
                classSelect.innerHTML = '<option value="">Select Class...</option>';
                const activeClasses = (await db.classes.toArray()).filter(c => c.status !== 'archived');
                activeClasses.forEach(cls => {
                    const option = document.createElement('option');
                    option.value = cls.id;
                    option.textContent = cls.name;
                    classSelect.appendChild(option);
                });
                classSelect.value = student.classId || '';
                
                // Reset all period checkboxes first
                document.querySelectorAll('.student-period-checkbox').forEach(cb => {
                    cb.checked = false;
                });

                // Check the boxes for the periods the student is actually in
                studentPeriods.forEach(period => {
                    const checkbox = document.querySelector(`.student-period-checkbox[value="${period}"]`);
                    if (checkbox) checkbox.checked = true;
                });

                // Show enrollment history if any
                const historySection = document.getElementById('enrollment-history-section');
                const historyList = document.getElementById('enrollment-history-list');
                const historyYears = Object.keys(historyByYear).sort().reverse();

                if (historyYears.length > 0) {
                    historyList.innerHTML = historyYears.map(year => 
                        `<div><strong>${escapeHtml(year)}:</strong> Periods ${historyByYear[year].map(p => escapeHtml(String(p))).join(', ')}</div>`
                    ).join('');
                    historySection.style.display = 'block';
                } else {
                    historySection.style.display = 'none';
                }

                // Show the modal
                this._finishEdit('student', openToken, student.id);   // s360: Save writes to this student only
                ui.showModal('modal-student');
            }
        } catch (error) {
            console.error('Error loading student:', error);
            ui.showToast('Failed to load student', 'error');
        }
    },
    
    hideStudentModal: function() {
        ui.hideModal('modal-student');
        document.getElementById('student-form').reset();
        state.editingStudentId = null;
        this._closeForm('student');
    },
    
    saveStudent: async function() {
        const firstName = document.getElementById('student-first-name').value.trim();
        const lastName = document.getElementById('student-last-name').value.trim();
        
        // Get all checked periods
        const checkedBoxes = document.querySelectorAll('.student-period-checkbox:checked');
        const periods = Array.from(checkedBoxes).map(cb => cb.value);
        
        if (!firstName) {
            ui.showToast('Please enter a first name', 'error');
            return;
        }
        if (!lastName) {
            ui.showToast('Please enter a last name', 'error');
            return;
        }
        
        if (periods.length === 0) {
            ui.showToast('Please select at least one period', 'error');
            return;
        }
        
        // s360: the student this form was opened for (or a new one), never a shared value read now
        const formFor = await this._formTarget('student', 'students', 'student');
        if (!formFor) return;
        const editId = formFor.mode === 'edit' ? formFor.id : null;

        try {
            const classId = parseInt(document.getElementById('student-class-id').value);

            if (!classId) {
                ui.showToast('Please select a class', 'error');
                return;
            }

            // Grab new fields ---
            const email = document.getElementById('student-email').value.trim();
            // Progressbook student number (3-04): digits only, and not another student's
            const progressbookId = cleanProgressbookNumber(document.getElementById('student-progressbook-id').value);
            if (progressbookId === null) {
                ui.showToast('The Progressbook student number is digits only. Nothing was saved.', 'error', 8000);
                return;
            }
            if (progressbookId) {
                const taken = (await db.students.toArray()).some(s => !s.deletedAt && s.id !== editId && String(s.progressbookId || '').trim() === progressbookId);
                if (taken) {
                    ui.showToast('That Progressbook number already belongs to another student. Nothing was saved.', 'error', 8000);
                    return;
                }
            }
            const teacherSelect = document.getElementById('student-wp-teacher');
            
            const selectedOption = teacherSelect.options[teacherSelect.selectedIndex];
            const teacherName = (selectedOption && selectedOption.value)
                                ? (selectedOption.dataset.name || '')
                                : "";

            const studentData = {
                firstName: firstName,
                lastName: lastName,
                name: firstName + ' ' + lastName,  // Backward compat (legacy field)
                classId: classId,
                email: email,
                wildcatTeacher: teacherName,
                wildcatTeacherEmail: teacherSelect.value,
                progressbookId: progressbookId || null
            };
            // i166: an edit keeps the student's status (archived stays archived); only a new student starts active
            // --------------------------------

            let studentId;
            const editing = formFor.mode === 'edit';

            // 3-16: the student and their enrollments are saved together, or not at all
            await saveTogether(['students', 'enrollments', 'settings'], async () => {
            const activeYear = await getActiveSchoolYear();

            if (editing) {
                // FOR UPDATES
                studentData.updatedAt = new Date().toISOString();
                
                await db.students.update(editId, studentData);
                driveSync.markDirty(); await logAction('update', 'student', editId, `Updated student ${editId}`);
                studentId = editId;
                
                // Only delete enrollments for the ACTIVE school year — preserve history
                const existingEnrollments = await db.enrollments
                    .where('studentId').equals(studentId).toArray();
                // i430: an enrollment with an end date is kept as it is (Edit Student never un-ends it;
                // a ticked period that has one is left to it: ensureEnrollment finds the row)
                const activeYearEnrollments = existingEnrollments.filter(e => e.schoolYear === activeYear && !e.endedOn);
                for (const e of activeYearEnrollments) {
                    await db.enrollments.delete(e.id);
                }
            } else {
                // FOR NEW STUDENTS
                studentData.status = 'active';
                studentData.createdAt = new Date().toISOString();
                studentData.anonId = await getNextAnonId();
                
                studentId = await db.students.add(studentData);
                driveSync.markDirty(); await logAction('create', 'student', studentId, `Added student ${studentId}`);
            }

            // Add new enrollments tagged with active school year (dedup at write time)
            for (const period of periods) {
                await ensureEnrollment(studentId, period, activeYear);
            }
            });
            driveSync.markDirty();
            ui.showToast(editing ? 'Student updated successfully' : 'Student added successfully', 'success');
            
            this.hideStudentModal();
            pages.students.render();
        } catch (error) {
            console.error('Error saving student:', error);
            ui.showToast('Failed to save student', 'error');
        }
    },

    // Removes an activity's skill links that the form shows, keeping links on retired or
    // merged-away skills (hidden history, P16 C3), before the ticked boxes are saved.
    clearVisibleSkillLinks: async function(activityId) {
        const hidden = await getHiddenSkillIds();
        const links = await db.activitySkills.where('activityId').equals(activityId).toArray();
        for (const link of links) {
            if (link.deletedAt || hidden.has(link.skillId)) continue;
            await db.activitySkills.delete(link.id);
        }
    },

    //Teacher Manager Logic
    showTeacherManager: async function() {
        ui.showModal('modal-teachers');
        await this.renderTeacherList();
    },

    hideTeacherManager: async function() {
        ui.hideModal('modal-teachers');
        document.getElementById('new-teacher-name').value = '';
        document.getElementById('new-teacher-email').value = '';
        
        // If the student modal is open, silently refresh the dropdown so the new teachers immediately appear without having to close the student modal!
        if (!document.getElementById('modal-student').classList.contains('hidden')) {
            const teacherSelect = document.getElementById('student-wp-teacher');
            const selected = teacherSelect.options[teacherSelect.selectedIndex];
            // Keep their previous selection, even if that teacher was just deleted
            await this.fillTeacherSelect(teacherSelect, teacherSelect.value, selected ? (selected.dataset.name || '') : '');
        }
    },

    // 2-05 (SEC12): the Wildcat teacher list shows name and email (two teachers can share
    // a last name), and keeps a teacher who isn't in the list instead of blanking them.
    fillTeacherSelect: async function(teacherSelect, keepEmail, keepName) {
        teacherSelect.innerHTML = '<option value="">Select a Teacher...</option>';
        let teachers = [];
        try {
            teachers = await db.teachers.orderBy('lastName').toArray();
        } catch (error) {
            console.error('Could not load teachers:', error);
        }
        teachers.forEach(teacher => {
            const option = document.createElement('option');
            option.value = teacher.email;
            option.textContent = `${teacher.lastName} — ${teacher.email}`;
            option.dataset.name = teacher.lastName;
            teacherSelect.appendChild(option);
        });
        const email = String(keepEmail || '').trim();
        const same = o => o.value && o.value.trim().toLowerCase() === email.toLowerCase();
        if (email && ![...teacherSelect.options].some(same)) {
            const option = document.createElement('option');
            option.value = email;
            option.textContent = `${keepName || 'Unknown teacher'} — ${email} (not in your teacher list)`;
            option.dataset.name = keepName || '';
            teacherSelect.appendChild(option);
        }
        const match = email ? [...teacherSelect.options].find(same) : null;
        teacherSelect.value = match ? match.value : '';
    },

    renderTeacherList: async function() {
        const listContainer = document.getElementById('teacher-list');
        listContainer.innerHTML = ''; 
        
        const teachers = await db.teachers.orderBy('lastName').toArray();
        
        if (teachers.length === 0) {
            listContainer.innerHTML = '<div style="padding: var(--space-sm); color: var(--ink-3); text-align: center;">No teachers added yet.</div>';
            return;
        }

        teachers.forEach(teacher => {
            const row = document.createElement('div');
            row.id = `teacher-row-${teacher.id}`;
            row.style.cssText = 'display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; padding: var(--space-sm); border-bottom: 1px solid var(--color-border);';
            
            row.innerHTML = `
                <div>
                    <strong>${escapeHtml(teacher.lastName)}</strong><br>
                    <span style="font-size: var(--type-label-size); color: var(--ink-3);">${escapeHtml(teacher.email)}</span>
                </div>
                <button type="button" onclick="modals.deleteTeacher(${teacher.id})" style="background: none; border: none; color: var(--warn); cursor: pointer; font-size: var(--type-label-size); padding: 5px;">Delete</button>
            `;
            listContainer.appendChild(row);
        });
    },

    addTeacher: async function() {
        const nameInput = document.getElementById('new-teacher-name');
        const emailInput = document.getElementById('new-teacher-email');
        
        const name = nameInput.value.trim();
        const email = emailInput.value.trim();
        
        if (!name || !email) {
            ui.showToast('Please provide both a name and an email', 'error');
            return;
        }
        
        try {
            await db.teachers.add({ lastName: name, email: email });
            driveSync.markDirty(); ui.showToast('Teacher added!', 'success');
            nameInput.value = '';
            emailInput.value = '';
            await this.renderTeacherList(); // Refresh the list instantly
        } catch (error) {
            console.error('Error saving teacher:', error);
            ui.showToast('Failed to save teacher', 'error');
        }
    },

    // 2-05 (SEC12): students whose Wildcat teacher is this teacher (compared by email)
    studentsWithWildcatTeacher: async function(email) {
        const e = String(email || '').trim().toLowerCase();
        if (!e) return [];
        return excludeDeleted(await db.students.toArray())
            .filter(s => String(s.wildcatTeacherEmail || '').trim().toLowerCase() === e);
    },

    deleteTeacher: async function(id) {
        const teacher = await db.teachers.get(id);
        if (!teacher) return;
        const affected = await this.studentsWithWildcatTeacher(teacher.email);
        if (affected.length === 0) {
            if (!confirm('Are you sure you want to delete this teacher?')) return;
            return this.confirmDeleteTeacher(id, null);
        }
        // 2-05 (SEC12): their students would keep emailing the old address, so ask who takes them over
        const others = (await db.teachers.orderBy('lastName').toArray()).filter(t => t.id !== id);
        const row = document.getElementById(`teacher-row-${id}`);
        if (!row) return;
        const panel = document.createElement('div');
        panel.className = 'teacher-reassign';
        panel.style.cssText = 'flex-basis: 100%; margin-top: var(--space-sm); padding: var(--space-sm); background: var(--color-background-warning); border-radius: var(--radius-md);';
        panel.innerHTML = `
            <p style="margin: 0 0 var(--space-xs);">${affected.length} student(s) have this teacher as their Wildcat teacher. Move them to:</p>
            <select id="teacher-reassign-${id}" class="form-select" style="width: 100%; margin-bottom: var(--space-xs);">
                ${others.map(t => `<option value="${t.id}">${escapeHtml(t.lastName)} — ${escapeHtml(t.email)}</option>`).join('')}
                <option value="">Nobody for now (their no-show emails won't send until you choose)</option>
            </select>
            <button type="button" class="btn btn--primary btn--sm" onclick="modals.confirmDeleteTeacher(${id}, document.getElementById('teacher-reassign-${id}').value)">Move and delete</button>
            <button type="button" class="btn btn--secondary btn--sm" onclick="modals.renderTeacherList()">Cancel</button>
        `;
        row.querySelectorAll('.teacher-reassign').forEach(p => p.remove());
        row.appendChild(panel);
    },

    confirmDeleteTeacher: async function(id, newTeacherId) {
        try {
            const teacher = await db.teachers.get(id);
            if (!teacher) return;
            const target = newTeacherId ? await db.teachers.get(parseInt(newTeacherId)) : null;
            const affected = await this.studentsWithWildcatTeacher(teacher.email);
            const now = new Date().toISOString();
            await db.transaction('rw', db.students, db.teachers, async () => {
                for (const s of affected) {
                    await db.students.update(s.id, {
                        wildcatTeacher: target ? target.lastName : '',
                        wildcatTeacherEmail: target ? target.email : '',
                        updatedAt: now
                    });
                }
                await db.teachers.delete(id);
            });
            driveSync.markDirty();
            ui.showToast(affected.length
                ? `Teacher deleted; ${affected.length} student(s) moved to ${target ? target.lastName : 'no teacher'}`
                : 'Teacher deleted', 'success');
            await this.renderTeacherList(); // Refresh the list instantly
        } catch (error) {
            console.error('Error deleting teacher:', error);
            ui.showToast('Failed to delete teacher', 'error');
        }
    },

    // Team modal functions
    showAddTeam: async function() {
        state.editingTeamId = null;
        this._openCreate('team');   // s360
        document.getElementById('team-modal-title').textContent = 'Create Team';
        document.getElementById('team-form').reset();
        document.getElementById('team-members-list').innerHTML = '';
        ui.showModal('modal-team');
        // Populate class dropdown
        const classSelect = document.getElementById('team-class-id');
        classSelect.innerHTML = '<option value="">Select Class...</option>';
        const activeClasses = (await db.classes.toArray()).filter(c => c.status !== 'archived');
        activeClasses.forEach(cls => {
            const option = document.createElement('option');
            option.value = cls.id;
            option.textContent = cls.name;
            classSelect.appendChild(option);
        });

        this.loadTeamMembersList();
    },

    showEditTeam: async function(teamId) {
        state.editingTeamId = teamId;
        const openToken = this._beginEdit('team');   // s360
        document.getElementById('team-modal-title').textContent = 'Edit Team';
        
        try {
            const team = await db.teams.get(teamId);
            if (team) {
                document.getElementById('team-name').value = team.name;
                // Populate and pre-select class dropdown
                const classSelect = document.getElementById('team-class-id');
                classSelect.innerHTML = '<option value="">Select Class...</option>';
                const activeClasses = (await db.classes.toArray()).filter(c => c.status !== 'archived');
                activeClasses.forEach(cls => {
                    const option = document.createElement('option');
                    option.value = cls.id;
                    option.textContent = cls.name;
                    classSelect.appendChild(option);
                });
                classSelect.value = team.classId || '';
                
                // Load the member checkboxes, then check the right ones
                await this.loadTeamMembersList();
                
                const teamMembers = await db.teamMembers.where('teamId').equals(teamId).toArray();
                const memberIds = teamMembers.map(m => m.studentId);
                
                memberIds.forEach(studentId => {
                    const checkbox = document.querySelector(`.team-member-checkbox[value="${studentId}"]`);
                    if (checkbox) checkbox.checked = true;
                });
                
                this._finishEdit('team', openToken, team.id);   // s360: Save writes to this team only
                ui.showModal('modal-team');
            }
        } catch (error) {
            console.error('Error loading team:', error);
            ui.showToast('Failed to load team', 'error');
        }
    },

    hideTeamModal: function() {
        ui.hideModal('modal-team');
        document.getElementById('team-form').reset();
        state.editingTeamId = null;
        this._closeForm('team');
    },

    loadTeamMembersList: async function() {
        const container = document.getElementById('team-members-list');
        container.innerHTML = '';
        
        try {
            const students = excludeDeleted(await db.students.toArray());
            students.sort(sortByStudentName);
            
            if (students.length === 0) {
                container.innerHTML = '<p style="color: var(--color-text-tertiary); padding: var(--space-base);">No students available. Add students first.</p>';
                return;
            }
            
            students.forEach(student => {
                const label = document.createElement('label');
                label.style.cssText = 'display: flex; align-items: center; gap: var(--space-sm); padding: var(--space-xs); cursor: pointer;';
                label.innerHTML = `
                    <input type="checkbox" class="team-member-checkbox" value="${student.id}">
                    ${escapeHtml(displayName(student))}
                `;
                container.appendChild(label);
            });
        } catch (error) {
            console.error('Error loading students:', error);
            container.innerHTML = '<p style="color: var(--color-error);">Failed to load students</p>';
        }
    },

    // i460: the member part of a team save, moved unchanged out of saveTeam's edit (Sprint 13.1): "left"
    // rows for members who go, the members replaced, "joined" rows for members who come. saveTeam
    // (performedBy 'manual') and the team builder ('team-builder') both call it, inside their
    // saveTogether(['teams', 'teamMembers', 'teamHistory', 'enrollments'], …).
    writeTeamMembers: async function(teamId, memberIds, performedBy) {
        // Sprint 13.1: Diff old vs new members for history tracking
        const oldMembers = await db.teamMembers.where('teamId').equals(teamId).toArray();
        const oldMemberIds = oldMembers.map(m => m.studentId);
        const addedIds = memberIds.filter(id => !oldMemberIds.includes(id));
        const removedIds = oldMemberIds.filter(id => !memberIds.includes(id));
        const now = new Date().toISOString();

        // Write history for removed members
        for (const studentId of removedIds) {
            await db.teamHistory.add({
                teamId: teamId,
                studentId: studentId,
                action: 'left',
                timestamp: now,
                updatedAt: now,
                performedBy: performedBy
            });
        }

        // Delete old team members and re-add
        await db.teamMembers.where('teamId').equals(teamId).delete();

        // Add all current members
        for (const studentId of memberIds) {
            await db.teamMembers.add({
                teamId: teamId,
                studentId: studentId,
                createdAt: now
            });
        }

        // Write history for added members
        for (const studentId of addedIds) {
            await db.teamHistory.add({
                teamId: teamId,
                studentId: studentId,
                action: 'joined',
                timestamp: now,
                updatedAt: now,
                performedBy: performedBy
            });
        }
    },

    saveTeam: async function() {
        const name = document.getElementById('team-name').value.trim();
        const classId = parseInt(document.getElementById('team-class-id').value);

        const checkedBoxes = document.querySelectorAll('.team-member-checkbox:checked');
        const memberIds = Array.from(checkedBoxes).map(cb => parseInt(cb.value));

        if (!name) {
            ui.showToast('Please enter a team name', 'error');
            return;
        }

        if (!classId) {
            ui.showToast('Please select a class', 'error');
            return;
        }
        
        if (memberIds.length === 0) {
            ui.showToast('Please select at least one team member', 'error');
            return;
        }
        
        // s360: the team this form was opened for (or a new one), never a shared value read now
        const formFor = await this._formTarget('team', 'teams', 'team');
        if (!formFor) return;

        try {
            const teamData = {
                name: name,
                classId: classId,
            };

            if (formFor.mode === 'edit') {
                teamData.updatedAt = new Date().toISOString();
            } else {
                teamData.createdAt = new Date().toISOString();
            }

            let teamId;
            const editing = formFor.mode === 'edit';
            // i429 (H1): the school year is read before the transaction (settings isn't part of it)
            const activeYear = await getActiveSchoolYear();

            // 3-16: the team, its members and their history rows are saved together, or not at all
            // (students is read inside, for the team's period: i429 H1)
            await saveTogether(['teams', 'teamMembers', 'teamHistory', 'enrollments', 'students'], async () => {
            if (editing) {
                // Update existing team
                await db.teams.update(formFor.id, teamData);
                teamId = formFor.id;

                // Sprint 13.1: Diff old vs new members for history tracking (i460: one helper, shared with the team builder)
                await this.writeTeamMembers(teamId, memberIds, 'manual');
            } else {
                // Add new team
                teamId = await db.teams.add(teamData);

                // Add team members
                const now = new Date().toISOString();
                for (const studentId of memberIds) {
                    await db.teamMembers.add({
                        teamId: teamId,
                        studentId: studentId,
                        createdAt: now
                    });
                    // Sprint 13.1: Write "joined" history for initial members
                    await db.teamHistory.add({
                        teamId: teamId,
                        studentId: studentId,
                        action: 'joined',
                        timestamp: now,
                        updatedAt: now,
                        performedBy: 'manual'
                    });
                }
            }

            // Auto-assign period based on team members
            await this.autoAssignTeamPeriod(teamId, activeYear);
            });
            driveSync.markDirty();
            ui.showToast(editing ? 'Team updated successfully' : 'Team created successfully', 'success');

            this.hideTeamModal();
            pages.teams.render();
        } catch (error) {
            console.error('Error saving team:', error);
            ui.showToast('Failed to save team', 'error');
        }
    },

    // i429 (H1): the team's period comes from this school year's enrollments only (a row with no
    // school year counts as this year), not deleted ones, of members who exist and aren't deleted:
    // the rule End Class uses (i392, PR #101; i402, PR #112). Prior-year rows are history. Each
    // member's period counts once, so a doubled sync row can't tip the count. A caller inside a
    // transaction that doesn't include settings passes activeYear in.
    autoAssignTeamPeriod: async function(teamId, activeYear) {
        if (!activeYear) activeYear = await getActiveSchoolYear();
        const teamMembers = await db.teamMembers.where('teamId').equals(teamId).toArray();
        const enrollments = await db.enrollments.toArray();
        const liveStudentIds = new Set(excludeDeleted(await db.students.toArray())
            .filter(s => s.status !== 'deleted').map(s => s.id));
        
        // Get the live students on this team
        const memberIds = teamMembers.map(tm => tm.studentId).filter(id => liveStudentIds.has(id));
        
        // Get this year's live enrollments for these students (each student and period once)
        const seen = new Set();
        const memberEnrollments = enrollments.filter(e => {
            if (!memberIds.includes(e.studentId)) return false;
            if (e.deletedAt || enrollmentEnded(e) || (e.schoolYear && e.schoolYear !== activeYear)) return false;
            const key = e.studentId + '|' + e.period;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
        
        // Count which period appears most
        const periodCounts = {};
        memberEnrollments.forEach(e => {
            periodCounts[e.period] = (periodCounts[e.period] || 0) + 1;
        });
        
        // Find the most common period
        let mostCommonPeriod = null;
        let maxCount = 0;
        for (const [period, count] of Object.entries(periodCounts)) {
            if (count > maxCount) {
                maxCount = count;
                mostCommonPeriod = period;
            }
        }
        
        // Update team with period
        if (mostCommonPeriod) {
            await db.teams.update(teamId, { period: mostCommonPeriod });
        }
    },

    // Activity modal functions
    showAddActivity: async function() {
        state.editingActivityId = null;
        this._activityFormFor = { mode: 'create' }; // EP24
        document.getElementById('activity-modal-title').textContent = 'Create Assignment';
        document.getElementById('activity-form').reset();
        document.getElementById('checkpoints-list').innerHTML = '';

        // Populate class dropdown
        const classSelect = document.getElementById('activity-class-id');
        classSelect.innerHTML = '<option value="">Select Class...</option>';
        const activeClasses = (await db.classes.toArray()).filter(c => c.status !== 'archived');
        activeClasses.forEach(cls => {
            const option = document.createElement('option');
            option.value = cls.id;
            option.textContent = cls.name;
            classSelect.appendChild(option);
        });

        // Populate standards checkboxes
        const standardsContainer = document.getElementById('activity-standards-checkboxes');
        const allStandards = await db.standards.toArray();
        if (allStandards.length > 0) {
            standardsContainer.innerHTML = allStandards.map(s =>
                `<label style="display: flex; align-items: center; gap: var(--space-xs); padding: 2px 0; cursor: pointer;">
                    <input type="checkbox" class="activity-standard-cb" value="${s.id}">
                    <strong style="font-size: var(--font-size-body-small);">${escapeHtml(s.code)}</strong>
                    <span style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">${escapeHtml(s.name)}</span>
                </label>`
            ).join('');
        } else {
            standardsContainer.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic; font-size: var(--font-size-body-small);">No standards defined yet</p>';
        }

        // Populate skills checkboxes (visible skills only, P16 C3)
        const skillsContainer = document.getElementById('activity-skills-checkboxes');
        const allSkills = await getVisibleSkills();
        if (allSkills.length > 0) {
            skillsContainer.innerHTML = allSkills.map(s =>
                `<label style="display: flex; align-items: center; gap: var(--space-xs); padding: 2px 0; cursor: pointer;">
                    <input type="checkbox" class="activity-skill-cb" value="${s.id}">
                    <span style="font-size: var(--font-size-body-small);">${escapeHtml(s.name)}</span>
                    <span style="font-size: var(--font-size-caption); color: var(--color-text-tertiary);">(${escapeHtml(s.category)})</span>
                </label>`
            ).join('');
        } else {
            skillsContainer.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic; font-size: var(--font-size-body-small);">No skills defined yet</p>';
        }
        // Reset Google Classroom fields
        document.getElementById('activity-classroom-course').innerHTML = '<option value="">Not linked</option>';
        document.getElementById('activity-classroom-coursework').innerHTML = '<option value="">Select assignment...</option>';
        document.getElementById('classroom-coursework-group').style.display = 'none';
        state._classroomLinksTemp = {};
        state._classroomPendingCreate = {};
        ui.showModal('modal-activity');
        this.addCheckpointField();
    },

    showQuickEdit: async function(activityId) {
        if (!activityId) return;
        state._quickEditActivityId = activityId;
        const activity = await db.activities.get(activityId);
        if (!activity) return;

        document.getElementById('quick-edit-name').textContent = activity.name;
        document.getElementById('qe-start-date').value = activity.startDate || '';
        document.getElementById('qe-end-date').value = activity.endDate || '';

        ui.showModal('modal-quick-edit');
    },

    hideQuickEdit: function() {
        ui.hideModal('modal-quick-edit');
        state._quickEditActivityId = null;
    },

    saveQuickEdit: async function() {
        const activityId = state._quickEditActivityId;
        if (!activityId) return;

        const activity = await db.activities.get(activityId);
        if (!activity) return;

        const updates = {
            startDate: document.getElementById('qe-start-date').value,
            endDate: document.getElementById('qe-end-date').value,
            updatedAt: new Date().toISOString()
        };

        await db.activities.update(activityId, updates);
        logAction('update', 'activity', activityId, 'Quick edit: assignment ' + activityId);
        if (typeof driveSync !== 'undefined') driveSync.markDirty();
        behindList.pushMissingPlan('assignment-save');   // i435: quiet; the save never waits for it

        modals.hideQuickEdit();
        ui.showToast('Assignment updated', 'success');

        // Re-render the Activity Detail page if we're on it
        if (state.selectedActivity === activityId) {
            pages.activityDetail.render(activityId);
        }
    },

    openFullEdit: function(activityId) {
        state.editingActivityId = activityId || null;
        router.navigate('activity-edit');
    },

    showEditActivity: async function(activityId) {
        state.editingActivityId = activityId;
        this._activityFormFor = null; // EP24: set below once the record is loaded
        document.getElementById('activity-modal-title').textContent = 'Edit Assignment';
        
        try {
            const activity = await db.activities.get(activityId);
            if (activity) {
                modals._activityFormFor = { mode: 'edit', id: activity.id, name: activity.name, contractCode: activity.contractCode || null }; // EP24
                document.getElementById('activity-name').value = activity.name;
                document.getElementById('activity-description').value = activity.description || '';
                // Populate and pre-select class dropdown
                const classSelect = document.getElementById('activity-class-id');
                classSelect.innerHTML = '<option value="">Select Class...</option>';
                const activeClasses = (await db.classes.toArray()).filter(c => c.status !== 'archived');
                activeClasses.forEach(cls => {
                    const option = document.createElement('option');
                    option.value = cls.id;
                    option.textContent = cls.name;
                    classSelect.appendChild(option);
                });
                classSelect.value = activity.classId || '';
                document.getElementById('activity-start-date').value = activity.startDate;
                document.getElementById('activity-end-date').value = activity.endDate;
                
                // Populate and check standards
                const standardsContainer = document.getElementById('activity-standards-checkboxes');
                const allStandards = await db.standards.toArray();
                const linkedStandards = (await db.activityStandards.where('activityId').equals(activityId).toArray()).map(l => l.standardId);
                if (allStandards.length > 0) {
                    standardsContainer.innerHTML = allStandards.map(s =>
                        `<label style="display: flex; align-items: center; gap: var(--space-xs); padding: 2px 0; cursor: pointer;">
                            <input type="checkbox" class="activity-standard-cb" value="${s.id}" ${linkedStandards.includes(s.id) ? 'checked' : ''}>
                            <strong style="font-size: var(--font-size-body-small);">${escapeHtml(s.code)}</strong>
                            <span style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">${escapeHtml(s.name)}</span>
                        </label>`
                    ).join('');
                } else {
                    standardsContainer.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic; font-size: var(--font-size-body-small);">No standards defined yet</p>';
                }

                // Populate and check skills
                const skillsContainer = document.getElementById('activity-skills-checkboxes');
                const allSkills = await getVisibleSkills();
                const linkedSkills = (await getLiveSkillLinks(activityId)).map(l => l.skillId);
                if (allSkills.length > 0) {
                    skillsContainer.innerHTML = allSkills.map(s =>
                        `<label style="display: flex; align-items: center; gap: var(--space-xs); padding: 2px 0; cursor: pointer;">
                            <input type="checkbox" class="activity-skill-cb" value="${s.id}" ${linkedSkills.includes(s.id) ? 'checked' : ''}>
                            <span style="font-size: var(--font-size-body-small);">${escapeHtml(s.name)}</span>
                            <span style="font-size: var(--font-size-caption); color: var(--color-text-tertiary);">(${escapeHtml(s.category)})</span>
                        </label>`
                    ).join('');
                } else {
                    skillsContainer.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic; font-size: var(--font-size-body-small);">No skills defined yet</p>';
                }
                
                // Load checkpoints
                const checkpoints = await db.checkpoints
                    .where('activityId')
                    .equals(activityId)
                    .toArray();
                
                checkpoints.sort((a, b) => a.number - b.number);
                
                document.getElementById('checkpoints-list').innerHTML = '';
                checkpoints.forEach(cp => {
                    this.addCheckpointField(cp.title, cp.questions, cp.suggestedDate || '');
                });
                
                // Add one empty field if no checkpoints
                if (checkpoints.length === 0) {
                    this.addCheckpointField();
                }
                // Populate Google Form fields
                document.getElementById('activity-form-url').value = activity.formUrl || '';
                document.getElementById('activity-form-spreadsheet').value = activity.formSpreadsheetId || '';

                // Populate Google Classroom fields (6.4b)
                const crsCourseSelect = document.getElementById('activity-classroom-course');
                const crsCwGroup = document.getElementById('classroom-coursework-group');
                const crsCwSelect = document.getElementById('activity-classroom-coursework');
                crsCourseSelect.innerHTML = '<option value="">Not linked</option>';
                crsCwSelect.innerHTML = '<option value="">Select assignment...</option>';
                crsCwGroup.style.display = 'none';

                // Store existing links so saveActivity() can preserve them
                state._classroomLinksTemp = activity.classroomLinks || {};
                state._classroomPendingCreate = {};
                // Show linked courses count if any exist
                const linkCount = Object.keys(state._classroomLinksTemp).length;
                if (linkCount > 0) {
                    // Add placeholder options for each linked course
                    Object.keys(state._classroomLinksTemp).forEach(function(cId) {
                        const opt = document.createElement('option');
                        opt.value = cId;
                        opt.textContent = 'Course ID: ' + cId + ' (click Load Courses for names)';
                        crsCourseSelect.appendChild(opt);
                    });
                }

                ui.showModal('modal-activity');
            }
        } catch (error) {
            console.error('Error loading activity:', error);
            ui.showToast('Failed to load activity', 'error');
        }
    },

    loadClassroomCourses: async function() {
        const webhook = appStorage.local.getItem('webhook_wildcat');
        if (!webhook) {
            ui.showToast('No webhook URL configured — check Settings → Automations', 'error');
            return;
        }

        const select = document.getElementById('activity-classroom-course');
        const currentVal = select.value;
        select.innerHTML = '<option value="">Loading courses...</option>';
        select.disabled = true;

        try {
            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify({
                    token: appStorage.local.getItem('webhook_token') || '',
                    action: 'list_classroom_courses'
                })
            });
            const result = await resp.json();

            if (result.status === 'success' && result.courses) {
                select.innerHTML = '<option value="">Not linked</option>';
                result.courses.forEach(function(c) {
                    const opt = document.createElement('option');
                    opt.value = c.id;
                    opt.textContent = c.name + (c.section ? ' — ' + c.section : '');
                    select.appendChild(opt);
                });

                // Re-select previous value if it still exists
                if (currentVal) select.value = currentVal;

                // Mark courses that already have links
                const links = state._classroomLinksTemp || {};
                Array.from(select.options).forEach(function(opt) {
                    if (opt.value && links[opt.value]) {
                        opt.textContent = '✓ ' + opt.textContent;
                    }
                });

                ui.showToast('Loaded ' + result.courses.length + ' courses (' + Object.keys(links).length + ' linked)', 'success');
            } else {
                select.innerHTML = '<option value="">Not linked</option>';
                ui.showToast('Failed to load courses: ' + (result.message || 'Unknown error'), 'error');
            }
        } catch (err) {
            select.innerHTML = '<option value="">Not linked</option>';
            ui.showToast('Could not reach webhook: ' + err.message, 'error');
        }

        select.disabled = false;

        // If a course is selected, load its coursework (passing saved ID to re-select)
        if (select.value) {
            const savedCwId = document.getElementById('activity-classroom-coursework').value;
            await this.loadClassroomCoursework();
            if (savedCwId) {
                document.getElementById('activity-classroom-coursework').value = savedCwId;
            }
        }
    },

    loadClassroomCoursework: async function() {
        const courseId = document.getElementById('activity-classroom-course').value;
        const cwGroup = document.getElementById('classroom-coursework-group');
        const cwSelect = document.getElementById('activity-classroom-coursework');
        const cwHelper = document.getElementById('classroom-coursework-helper');

        if (!courseId) {
            cwGroup.style.display = 'none';
            cwSelect.innerHTML = '<option value="">Select assignment...</option>';
            return;
        }

        cwGroup.style.display = '';
        cwSelect.innerHTML = '<option value="">Loading assignments...</option>';
        cwSelect.disabled = true;

        const webhook = appStorage.local.getItem('webhook_wildcat');

        try {
            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify({
                    token: appStorage.local.getItem('webhook_token') || '',
                    action: 'list_classroom_coursework',
                    courseId: courseId
                })
            });
            const result = await resp.json();

            if (result.status === 'success' && result.coursework) {
                const currentVal = cwSelect.value;
                cwSelect.innerHTML = '<option value="">Select assignment...</option>';
                result.coursework.forEach(function(cw) {
                    const opt = document.createElement('option');
                    opt.value = cw.id;
                    let label = cw.title;
                    if (cw.maxPoints) label += ' (' + cw.maxPoints + ' pts)';
                    if (cw.state !== 'PUBLISHED') label += ' [' + cw.state + ']';
                    opt.textContent = label;
                    opt.dataset.maxPoints = cw.maxPoints || '';
                    cwSelect.appendChild(opt);
                });

                // Auto-select the saved coursework for this course
                const rawCwId = (state._classroomLinksTemp || {})[courseId];
                const savedCwId = (rawCwId && rawCwId !== 'PENDING_CREATE') ? rawCwId : null;
                if (savedCwId) {
                    cwSelect.value = savedCwId;
                } else if (currentVal) {
                    cwSelect.value = currentVal;
                }

                cwHelper.textContent = result.coursework.length + ' assignments found' + (savedCwId ? ' (linked assignment selected)' : '');

                // Show Update button if a link exists
                const updateBtn = document.getElementById('update-classroom-cw-btn');
                const createBtn = document.getElementById('create-classroom-cw-btn');
                if (savedCwId) {
                    updateBtn.style.display = '';
                    createBtn.style.display = 'none';
                } else {
                    updateBtn.style.display = 'none';
                    createBtn.style.display = '';
                }
            } else {
                cwSelect.innerHTML = '<option value="">Select assignment...</option>';
                cwHelper.textContent = 'Failed: ' + (result.message || 'Unknown error');
            }
        } catch (err) {
            cwSelect.innerHTML = '<option value="">Select assignment...</option>';
            cwHelper.textContent = 'Error: ' + err.message;
        }

        cwSelect.disabled = false;
    },

    toggleCheckpointGradingSection: function() {
        const cpFields = document.querySelectorAll('.checkpoint-field');
        const hasCheckpoints = Array.from(cpFields).some(function(f) {
            return f.querySelector('.checkpoint-title').value.trim() !== '';
        });
        // Show section if there's at least one checkpoint field (even if empty, since user might be filling it in)
        },

    createClassroomCoursework: function() {
        const courseId = document.getElementById('activity-classroom-course').value;
        if (!courseId) {
            ui.showToast('Select a Classroom course first', 'error');
            return;
        }

        const title = document.getElementById('activity-name').value.trim();
        if (!title) {
            ui.showToast('Enter an assignment name first', 'error');
            return;
        }

        const maxPoints = parseInt(document.getElementById('activity-classroom-max-points').value) || 100;

        // Mark this course as pending creation (will happen on Save)
        state._classroomPendingCreate = state._classroomPendingCreate || {};
        state._classroomPendingCreate[courseId] = { maxPoints: maxPoints };

        // Update the dropdown to show it's queued
        const cwSelect = document.getElementById('activity-classroom-coursework');
        cwSelect.innerHTML = '<option value="PENDING_CREATE" selected>Will be created on Save (' + maxPoints + ' pts)</option>';

        // Mark the course with a pending indicator
        const courseSelect = document.getElementById('activity-classroom-course');
        const selectedOpt = courseSelect.options[courseSelect.selectedIndex];
        if (selectedOpt && !selectedOpt.textContent.startsWith('… ')) {
            selectedOpt.textContent = '… ' + selectedOpt.textContent.replace(/^✓ /, '');
        }

        ui.showToast('Queued — will create in Classroom when you click Save', 'info');
    },

    updateClassroomCoursework: async function() {
        const courseId = document.getElementById('activity-classroom-course').value;
        const cwId = document.getElementById('activity-classroom-coursework').value;
        if (!courseId || !cwId || cwId === 'PENDING_CREATE') {
            ui.showToast('No linked Classroom assignment to update', 'error');
            return;
        }

        const title = document.getElementById('activity-name').value.trim();
        const maxPoints = parseInt(document.getElementById('activity-classroom-max-points').value) || 100;
        const endDate = document.getElementById('activity-end-date').value;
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

            const resp = await webhookFetch(webhook, {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            const result = await resp.json();

            if (result.status === 'success') {
                sendWords.toast('✓ Updated in Classroom: ' + result.title + ' (' + result.maxPoints + ' pts)', 'success', 'Classroom not updated');
            } else {
                ui.showToast('Update failed: ' + (result.message || 'Unknown error'), 'error');
            }
        } catch (err) {
            ui.showToast('Classroom error: ' + err.message, 'error');
        }
    },

    hideActivityModal: function() {
        ui.hideModal('modal-activity');
        document.getElementById('activity-form').reset();
        state.editingActivityId = null;
        this._activityFormFor = null; // EP24
    },

    addCheckpointField: function(title = '', questions = '', suggestedDate = '') {
        const container = document.getElementById('checkpoints-list');
        const index = container.children.length + 1;
        
        // Parse questions — could be a string (legacy) or array of {question, expectedResponse}
        let qaPairs = [];
        if (Array.isArray(questions)) {
            qaPairs = questions;
        } else if (typeof questions === 'string' && questions.trim()) {
            // Legacy: treat each line as a question with no expected response
            qaPairs = questions.split('\n').filter(q => q.trim()).map(q => ({ question: q.trim(), expectedResponse: '' }));
        }
        
        const checkpointDiv = document.createElement('div');
        checkpointDiv.className = 'checkpoint-field';
        checkpointDiv.style.cssText = 'border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-sm); margin-bottom: var(--space-sm);';
        
        checkpointDiv.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-sm);">
                <strong>Checkpoint ${index}</strong>
                <button type="button" class="btn--icon" onclick="this.parentElement.parentElement.remove(); modals.toggleCheckpointGradingSection();" style="color: var(--color-error);">✕</button>
            </div>
            <input type="text" class="form-input checkpoint-title" placeholder="Checkpoint title" value="${escapeHtml(title)}" style="margin-bottom: var(--space-xs);">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-sm); margin-bottom: var(--space-xs);">
                <div>
                    <label style="font-size: var(--font-size-body-small); color: var(--color-text-secondary);">Suggested Date</label>
                    <input type="date" class="form-input checkpoint-suggested-date" value="${suggestedDate}">
                </div>
            </div>
            <div class="checkpoint-qa-pairs" style="margin-top: var(--space-sm);">
                <label style="font-size: var(--font-size-body-small); color: var(--color-text-secondary); font-weight: 600;">Questions / Checks</label>
            </div>
            <button type="button" class="btn btn--secondary" style="font-size: var(--font-size-body-small); padding: var(--space-xs) var(--space-sm); margin-top: var(--space-xs);" onclick="modals.addQAPair(this)">+ Add Question</button>
        `;
        
        container.appendChild(checkpointDiv);

        // Add existing QA pairs or one empty one
        const qaContainer = checkpointDiv.querySelector('.checkpoint-qa-pairs');
        if (qaPairs.length > 0) {
            qaPairs.forEach(qa => this.addQAPairToContainer(qaContainer, qa.question, qa.expectedResponse));
        } else {
            this.addQAPairToContainer(qaContainer, '', '');
        }
        modals.toggleCheckpointGradingSection();
    },

    addQAPair: function(buttonEl) {
        const qaContainer = buttonEl.parentElement.querySelector('.checkpoint-qa-pairs');
        this.addQAPairToContainer(qaContainer, '', '');
    },

    addQAPairToContainer: function(container, question, response) {
        const div = document.createElement('div');
        div.className = 'checkpoint-qa-row';
        div.style.cssText = 'display: grid; grid-template-columns: 1fr 1fr auto; gap: var(--space-xs); margin-top: var(--space-xs); align-items: start;';
        div.innerHTML = `
            <input type="text" class="form-input cp-question" placeholder="Teacher asks/checks..." value="${escapeHtml(question)}" style="font-size: var(--font-size-body-small);">
            <input type="text" class="form-input cp-expected-response" placeholder="Student should answer/demo..." value="${escapeHtml(response)}" style="font-size: var(--font-size-body-small);">
            <button type="button" class="btn--icon" onclick="this.parentElement.remove()" style="color: var(--color-error); font-size: var(--type-body-size); padding: 4px;">✕</button>
        `;
        container.appendChild(div);
    },

    saveActivity: async function() {
        const name = document.getElementById('activity-name').value.trim();
        const description = document.getElementById('activity-description').value.trim();
        const classId = parseInt(document.getElementById('activity-class-id').value);
        const startDate = document.getElementById('activity-start-date').value;
        const endDate = document.getElementById('activity-end-date').value;

        if (!name || !classId || !startDate || !endDate) {
            ui.showToast('Please fill in all required fields', 'error');
            return;
        }
        
        // EP24 guard: write only to the record this modal was opened for; never fall back to creating.
        const formFor = this._activityFormFor;
        const blocked = (why) => ui.showToast('Save blocked — nothing was saved. ' + why + ' Close this window and open it again.', 'error', 10000);
        if (!formFor) { blocked('This form did not finish loading.'); return; }
        if (formFor.mode === 'edit') {
            if (!formFor.id) { blocked('The form lost track of which assignment it is editing.'); return; }
            const target = await db.activities.get(formFor.id);
            if (!target || target.name !== formFor.name || (target.contractCode || null) !== formFor.contractCode) {
                console.error('EP24 modal save blocked: record missing or changed', { formFor, target });
                blocked('The assignment on file no longer matches what this form loaded.');
                return;
            }
        } else if (formFor.mode !== 'create') {
            blocked('Unknown form mode.');
            return;
        }

        // Get checkpoint data
        const checkpointFields = document.querySelectorAll('.checkpoint-field');
        const checkpoints = [];
        checkpointFields.forEach((field, index) => {
            const title = field.querySelector('.checkpoint-title').value.trim();
            const suggestedDate = field.querySelector('.checkpoint-suggested-date').value;
            
            // Gather structured QA pairs

            const qaRows = field.querySelectorAll('.checkpoint-qa-row');
            const questions = [];
            qaRows.forEach(row => {
                const q = row.querySelector('.cp-question').value.trim();
                const r = row.querySelector('.cp-expected-response').value.trim();
                if (q || r) {
                    questions.push({ question: q, expectedResponse: r });
                }
            });
            
            if (title) {
                checkpoints.push({
                    number: index + 1,
                    title: title,
                    questions: questions,
                    suggestedDate: suggestedDate
                });
            }
        });
        
        // Checkpoints are optional (e.g., tests don't need them)

        // Warn if any dates fall on non-instructional days
        // i415 (b099): the days are stored as start (and end, for a range), as Settings saves them;
        // this read ni.date, so the warning never showed. ni.date is still read for any older row.
        const niDays = await getActiveNonInstructionalDays();
        const isNonInstructional = (dateStr) => !!dateStr && niDays.some(ni => {
            const first = ni.start || ni.date;
            if (!first) return false;
            if (ni.end) return dateStr >= first && dateStr <= ni.end;
            return first === dateStr;
        });
        const badDates = [];
        if (isNonInstructional(startDate)) badDates.push('Start date');
        if (isNonInstructional(endDate)) badDates.push('Due date');
        checkpoints.forEach((cp, i) => {
            if (cp.suggestedDate && isNonInstructional(cp.suggestedDate)) {
                badDates.push(`Checkpoint ${i + 1} date`);
            }
        });
        if (badDates.length > 0) {
            ui.showToast(`${badDates.join(', ')} fall${badDates.length === 1 ? 's' : ''} on a non-instructional day`, 'warning');
        }

        // The Form fields: a Google Forms link, and the responses sheet's id (a pasted link is fine) (3-02).
        // Checked only when new or changed; an unchanged old value saves as it is (B7).
        const storedForForm = (formFor.mode === 'edit' && formFor.id) ? await db.activities.get(formFor.id) : null;
        const formFields = formImport.cleanFormFields(document.getElementById('activity-form-url').value, document.getElementById('activity-form-spreadsheet').value, storedForForm);
        if (formFields.error) { ui.showToast(formFields.error + ' Nothing was saved.', 'error', 8000); return; }

        try {
            const activityData = {
                name: name,
                description: description,
                classId: classId,
                startDate: startDate,
                endDate: endDate,
                // i123 (quick form too): an edit keeps the assignment's status and grading type, which
                // this form doesn't show; only a new assignment starts active and mastery-graded
                status: (storedForForm && storedForForm.status) || 'active',
                scoringType: (storedForForm && storedForForm.scoringType) || 'mastery',
                formUrl: formFields.formUrl,
                formSpreadsheetId: formFields.formSpreadsheetId,
                classroomLinks: (function() {
                    // Preserve existing links from the activity record
                    const existing = state._classroomLinksTemp || {};
                    const courseId = document.getElementById('activity-classroom-course').value;
                    const cwId = document.getElementById('activity-classroom-coursework').value;
                    if (courseId && cwId && cwId !== 'PENDING_CREATE') {
                        existing[courseId] = cwId;
                    }
                    return Object.keys(existing).length > 0 ? existing : null;
                    })(),
                };

            // Handle pending Classroom creations (6.4 — deferred until Save)
            const linksBeforeCreate = { ...(activityData.classroomLinks || {}) };   // 3-16
            const pendingCreates = state._classroomPendingCreate || {};
            const pendingCourseIds = Object.keys(pendingCreates);
            if (pendingCourseIds.length > 0) {
                const storedForLinks = (formFor.mode === 'edit' && formFor.id) ? await db.activities.get(formFor.id) : null;
                const webhook = appStorage.local.getItem('webhook_wildcat');
                const token = appStorage.local.getItem('webhook_token') || '';
                
                if (webhook) {
                    const links = activityData.classroomLinks || {};
                    
                    for (const courseId of pendingCourseIds) {
                        try {
                            const payload = {
                                token: token,
                                action: 'create_classroom_coursework',
                                courseId: courseId,
                                title: name,
                                maxPoints: pendingCreates[courseId].maxPoints
                            };
                            if (description) payload.description = description;
                            if (endDate && endDate > getTodayString()) payload.dueDate = endDate;   // s730: today on her calendar, not UTC
                            // Her links request (1 Oct): the assignment's links, as Full Edit's create sends them
                            let linksLeft = 0;
                            if (storedForLinks) {
                                const capped = hubSync.forCreate(hubSync.classroomMaterials(storedForLinks.sitePageUrl || null, name, storedForLinks.materials, storedForLinks.resourceLinks));
                                if (capped.materials.length > 0) payload.materials = capped.materials;
                                linksLeft = capped.left;
                            }

                            const resp = await webhookFetch(webhook, {
                                method: 'POST',
                                body: JSON.stringify(payload)
                            });
                            const result = await resp.json();

                            if (result.status === 'success') {
                                if (!betaSend.stopped(result)) links[courseId] = result.courseworkId;   // B2W (i615): no made-up link
                                sendWords.toast('✓ Created "' + result.title + '" in Classroom (' + result.maxPoints + ' pts)' + hubSync.leftNote(linksLeft), 'success', 'not created in Classroom');
                            } else {
                                ui.showToast('Classroom create failed: ' + (result.message || 'Unknown error'), 'error');
                            }
                        } catch (err) {
                            ui.showToast('Classroom error: ' + err.message, 'error');
                        }
                    }
                    
                    activityData.classroomLinks = Object.keys(links).length > 0 ? links : null;
                }
                
                state._classroomPendingCreate = {};
            }

            if (formFor.mode === 'edit') {
                activityData.updatedAt = new Date().toISOString();
            } else {
                activityData.createdAt = new Date().toISOString();
            }
            
            let activityId;
            const editing = formFor.mode === 'edit';

            // 3-16: the assignment, its checkpoints and its standard and skill links are saved together,
            // or not at all (the Classroom create above stays outside: it waits on the webhook)
            try {
            await saveTogether(['activities', 'checkpoints', 'checkpointCompletions', 'activityStandards', 'activitySkills', 'skills'], async () => {
            if (editing) {
                // Update existing activity (EP24: only the record this modal was opened for)
                await db.activities.update(formFor.id, activityData);
                activityId = formFor.id;
                driveSync.markDirty();
                
                // Load existing checkpoints
                const existingCheckpoints = await db.checkpoints
                    .where('activityId')
                    .equals(activityId)
                    .toArray();
                
                // Update existing checkpoints or add new ones
                for (let i = 0; i < checkpoints.length; i++) {
                    const cpData = checkpoints[i];
                    if (existingCheckpoints[i]) {
                        // Update existing checkpoint (keeps same ID, preserves completion data)
                        await db.checkpoints.update(existingCheckpoints[i].id, {
                            number: cpData.number,
                            title: cpData.title,
                            questions: cpData.questions,
                            suggestedDate: cpData.suggestedDate
                        });
                    } else {
                        // Add new checkpoint (if more checkpoints were added)
                        await db.checkpoints.add({
                            activityId: activityId,
                            number: cpData.number,
                            title: cpData.title,
                            questions: cpData.questions,
                            suggestedDate: cpData.suggestedDate,
                            createdAt: new Date().toISOString()
                        });
                    }
                }
                
                // Delete extra checkpoints if count decreased
                // (s620: on the synced deletion list. R5 fix 3: this older form asks nothing, so a
                // checkpoint with completion records is kept; s610 removes this unreachable path)
                if (existingCheckpoints.length > checkpoints.length) {
                    for (const cp of existingCheckpoints.slice(checkpoints.length)) {
                        if (await db.checkpointCompletions.where('checkpointId').anyOf(deletionLog.idKeys(cp.id)).count()) continue;
                        await deletionLog.removeWithChildren('checkpoints', [cp.id]);
                    }
                }
                
                // Save standards links
                await db.activityStandards.where('activityId').equals(activityId).delete();
                const checkedStandards = document.querySelectorAll('.activity-standard-cb:checked');
                for (const cb of checkedStandards) {
                    await db.activityStandards.add({ activityId, standardId: parseInt(cb.value), createdAt: new Date().toISOString() });
                }

                // Save skills links (links on hidden skills are kept, P16 C3)
                await this.clearVisibleSkillLinks(activityId);
                const checkedSkills = document.querySelectorAll('.activity-skill-cb:checked');
                for (const cb of checkedSkills) {
                    await db.activitySkills.add({ activityId, skillId: parseInt(cb.value), createdAt: new Date().toISOString() });
                }
                return;
            }
            // Add new activity
            activityId = await db.activities.add(activityData);
            driveSync.markDirty();
            
            // Add checkpoints
            for (const checkpoint of checkpoints) {
                await db.checkpoints.add({
                    activityId: activityId,
                    number: checkpoint.number,
                    title: checkpoint.title,
                    questions: checkpoint.questions,
                    suggestedDate: checkpoint.suggestedDate,
                    createdAt: new Date().toISOString()
                });
            }
            
            // Save standards links
            await db.activityStandards.where('activityId').equals(activityId).delete();
            const checkedStandards2 = document.querySelectorAll('.activity-standard-cb:checked');
            for (const cb of checkedStandards2) {
                await db.activityStandards.add({ activityId, standardId: parseInt(cb.value), createdAt: new Date().toISOString() });
            }

            // Save skills links (links on hidden skills are kept, P16 C3)
            await this.clearVisibleSkillLinks(activityId);
            const checkedSkills2 = document.querySelectorAll('.activity-skill-cb:checked');
            for (const cb of checkedSkills2) {
                await db.activitySkills.add({ activityId, skillId: parseInt(cb.value), createdAt: new Date().toISOString() });
            }
            });
            } catch (saveErr) {
                await keepClassroomLinksAfterFailedSave(editing ? formFor.id : null, activityData.classroomLinks, linksBeforeCreate);
                throw saveErr;
            }
            ui.showToast(editing ? 'Assignment updated successfully' : 'Assignment created successfully', 'success');
            behindList.pushMissingPlan('assignment-save');   // i435: quiet; the save never waits for it

            this.hideActivityModal();
            pages.activities.render();
        } catch (error) {
            console.error('Error saving activity:', error);
            ui.showToast('Failed to save assignment', 'error');
        }
    },

    // Beta B14 (i604): E3. periodOverride (optional): open on that period (B30's "Before you go" line)
    showEndClass: async function(periodOverride) {
        // Load end-class step visibility from settings
        const stepsSetting = await db.settings.get('end-class-steps');
        const steps = stepsSetting?.value || {
            stationCheckout: true,
            returnTools: true,
            pcRestart: true,
            absentNotifications: true,
            wildcatScheduling: true,
            hubSync: true
        };

        // Show/hide each step card
        document.querySelectorAll('.end-class-step').forEach(card => {
            const stepKey = card.dataset.step;
            if (stepKey && steps[stepKey] === false) {
                card.style.display = 'none';
            } else if (stepKey !== 'hubSync') {
                // hubSync has its own display logic, don't override it here
                card.style.display = '';
            }
        });

        endClassSheet.reset();
        ui.showModal('modal-end-class');
        
        // Auto-select current period
        const period = periodOverride != null ? String(periodOverride) : state.currentPeriod;
        if (period && period !== 'wildcat') {
            document.getElementById('end-class-period').value = period;
            await this.loadEndClassTeams();
            await this.loadBorrowedTools();
        }
        await endClassSheet.open();
    },

    loadBorrowedTools: async function() {
        const container = document.getElementById('end-class-borrowed-tools');
        const periodSelect = document.getElementById('end-class-period');
        const selectedPeriod = periodSelect.value;
        
        if (!selectedPeriod) {
            container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">Select a period first</p>';
            return;
        }
        
        try {
            // Beta B14 (rows #196, #197): one row per check-out of this period (the same records as Inventory's
            // check-outs, row #214): the open ones, and the ones returned today with a "Back" chip
            const allCheckouts = excludeDeleted(await db.checkouts.toArray());
            const today = getTodayString();
            const backToday = c => c.returnedAt && formatDateString(new Date(c.returnedAt)) === today;
            const rows = allCheckouts.filter(c => String(c.period) === String(selectedPeriod) && (!c.returnedAt || backToday(c)));
            const open = rows.filter(c => !c.returnedAt);
            container.innerHTML = '';
            if (rows.length === 0) { endClassSheet.refresh(); return; }

            const allStudents = excludeDeleted(await db.students.toArray());
            const allItems = await db.inventory.toArray();
            rows.sort((x, y) => (x.returnedAt ? 1 : 0) - (y.returnedAt ? 1 : 0));
            const list = document.createElement('ul');
            list.className = 'end-class-tools';
            for (const c of rows) {
                const item = allItems.find(i => i.id === c.itemId);
                const tool = item ? item.name : 'Unknown Item';
                const student = allStudents.find(st => st.id === parseInt(c.studentId));
                const li = document.createElement('li');
                li.className = 'end-class-tool';
                li.dataset.checkoutId = c.id;
                li.dataset.back = c.returnedAt ? 'true' : 'false';
                const what = document.createElement('span');
                what.className = 'end-class-tool__what';
                const t = document.createElement('span'); t.className = 'end-class-tool__name'; t.textContent = tool;
                const w = document.createElement('span'); w.className = 'end-class-tool__who'; w.textContent = student ? endClassSheet.nameOf(student) : '';
                what.append(t, w);
                li.appendChild(what);
                if (c.returnedAt) {
                    const chip = document.createElement('span');
                    chip.className = 'end-class-chip';
                    chip.textContent = 'Back';
                    li.appendChild(chip);
                } else {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'btn btn--secondary end-class-tool__back';
                    b.dataset.markBack = c.id;
                    b.textContent = 'Mark back';
                    b.setAttribute('aria-label', `${tool}, out: Mark back`);
                    li.appendChild(b);
                }
                list.appendChild(li);
            }
            container.appendChild(list);
            if (open.length > 0) {
                // Row #197: Return all, behind a question naming the count (Cancel is the safe choice)
                const all = document.createElement('button');
                all.type = 'button';
                all.id = 'end-class-return-all';
                all.className = 'btn btn--secondary end-class-tools__all';
                all.textContent = 'Return all';
                all.setAttribute('aria-label', `Return all ${open.length} tools still out`);
                const ask = document.createElement('div');
                ask.id = 'end-class-return-confirm';
                ask.className = 'end-class-confirm';
                ask.setAttribute('role', 'group');
                ask.setAttribute('aria-labelledby', 'end-class-return-confirm-text');
                ask.hidden = true;
                ask.innerHTML = `<p id="end-class-return-confirm-text" class="end-class-confirm__text">Mark all ${open.length} ${open.length === 1 ? 'tool' : 'tools'} still out as back?</p>
                    <div class="end-class-confirm__buttons"><button type="button" class="btn btn--secondary" data-return-cancel>Cancel</button>
                    <button type="button" class="btn btn--secondary" data-return-go>Mark all ${open.length} back</button></div>`;
                container.append(all, ask);
            }
            endClassSheet.refresh();
        } catch (error) {
            console.error('Error loading borrowed tools:', error);
            container.innerHTML = '<p class="end-class-step__note">Failed to load borrowed tools</p>';
        }
    },

    // Beta B14 (row #196): Mark back on one check-out writes what today's Returned button writes (returnedAt)
    returnCheckout: async function(checkoutId, period) {
        try {
            const c = await db.checkouts.get(checkoutId);
            if (!c || c.returnedAt) return;
            await db.checkouts.update(checkoutId, { returnedAt: new Date().toISOString() });
            ui.showToast('1 item(s) returned', 'success');
            await this.loadBorrowedTools();
            if (!document.getElementById('page-inventory').classList.contains('hidden')) {
                pages.inventory.render();
            }
        } catch (error) {
            console.error('Error returning a tool:', error);
            ui.showToast('Failed to return tools', 'error');
        }
    },

    returnStudentTools: async function(studentId, period) {
        try {
            // Get all active checkouts for this student in this period
            const allCheckouts = await db.checkouts.toArray();
            const studentCheckouts = allCheckouts.filter(c => 
                !c.returnedAt && 
                c.studentId === parseInt(studentId) && 
                String(c.period) === String(period)
            );
            
            // Mark all as returned
            const now = new Date().toISOString();
            for (const checkout of studentCheckouts) {
                await db.checkouts.update(checkout.id, {
                    returnedAt: now
                });
            }
            
            ui.showToast(`${studentCheckouts.length} item(s) returned`, 'success');
            
            // Reload the list
            await this.loadBorrowedTools();
            
            // Refresh inventory page if visible
            if (!document.getElementById('page-inventory').classList.contains('hidden')) {
                pages.inventory.render();
            }
            
        } catch (error) {
            console.error('Error returning tools:', error);
            ui.showToast('Failed to return tools', 'error');
        }
    },

    // Beta B14 (row #197): End class asks first in the Tools back step ("Mark all n tools still out as back?",
    // Cancel the safe choice), so this writes at once, as today's did after its confirm
    returnAllTools: async function(period) {
        try {
            // Get all active checkouts for this period
            const allCheckouts = await db.checkouts.toArray();
            const periodCheckouts = allCheckouts.filter(c => 
                !c.returnedAt && 
                String(c.period) === String(period)
            );
            
            // Mark all as returned
            const now = new Date().toISOString();
            for (const checkout of periodCheckouts) {
                await db.checkouts.update(checkout.id, {
                    returnedAt: now
                });
            }
            
            ui.showToast(`All ${periodCheckouts.length} tools returned!`, 'success');
            
            // Reload the list
            await this.loadBorrowedTools();
            
            // Refresh inventory page if visible
            if (!document.getElementById('page-inventory').classList.contains('hidden')) {
                pages.inventory.render();
            }
            
        } catch (error) {
            console.error('Error returning all tools:', error);
            ui.showToast('Failed to return tools', 'error');
        }
    },

    // Beta B12 (i597): the same absence step also draws C2's "Absence emails ... were not sent · Review"
    // sheet (opts: into, period, date), for the day of the absences; End Class passes nothing (today).
    loadEndClassAbsences: async function(opts = {}) {
        const container = document.getElementById(opts.into || 'end-class-absent-list');
        const period = opts.period != null ? String(opts.period) : document.getElementById('end-class-period').value;
        // 2-05 (X6): if the period changes while this list is loading, only the newest load may draw it
        const idKey = opts.into ? '_reviewLoadId' : '_absenceLoadId';
        const loadId = this[idKey] = (this[idKey] || 0) + 1;
        const stale = () => loadId !== this[idKey];
        if (!period || period === 'wildcat') {
            container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">Select a class period to see absences.</p>';
            return;
        }

        try {
            const todayStr = opts.date || getTodayString();   // B12: the review sheet's day, else today

            // Get today's absences for this period
            const todayAttendance = await db.attendance
                .where('[date+period]').equals([todayStr, period])
                .toArray();
            const absentRecords = todayAttendance.filter(a => a.status === 'absent');
            if (stale()) return;

            if (absentRecords.length === 0) {
                container.innerHTML = '<p style="color: var(--color-text-tertiary); font-style: italic;">No absences this period</p>';
                return;
            }

            // Load data for missed work summary
            const periodMap = await db.settings.get('period-year-map');
            const classPeriodsMap = periodMap?.value || {};
            const classId = parseInt(classPeriodsMap[period]);

            const activities = classId
                ? excludeDeleted(await db.activities.toArray()).filter(a => a.status === 'active' && a.classId === classId)
                : [];
            const allCheckpoints = await db.checkpoints.toArray();
            const niDays = await getActiveNonInstructionalDays();
            const allCompletions = await db.checkpointCompletions.toArray();
            const allTeamMembers = await db.teamMembers.toArray();
            const allTeams = excludeDeleted(await db.teams.toArray());

            // Check if emails were already sent today for these students
            const todayEmailLogs = await db.notes
                .where('entityType').equals('email-log')
                .filter(n => n.createdAt && n.createdAt.startsWith(todayStr))
                .toArray();
            const alreadyEmailedIds = new Set(todayEmailLogs.map(n => n.entityId));

            // Get completions made today
            const todayCompletions = allCompletions.filter(c =>
                c.completed && c.createdAt && c.createdAt.startsWith(todayStr)
            );

            const rows = document.createDocumentFragment();
            // Beta B14 (from B12's review): the missed-work line says "today" only for today's absences
            const dayWord = todayStr === getTodayString() ? 'today'
                : 'on ' + parseDateString(todayStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

            // Check if automations are enabled and webhook is configured
            const automationsEnabled = appStorage.local.getItem('automations-enabled') === 'true';
            const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');

            if (!automationsEnabled || !webhookUrl) {
                const notice = document.createElement('p');
                notice.style.cssText = 'font-size: var(--font-size-body-small); color: var(--color-text-warning); margin-bottom: var(--space-sm);';
                notice.textContent = automationsEnabled
                    ? 'No absence webhook URL configured. Set one in Settings → Email Automations.'
                    : 'Email automations are disabled. Enable in Settings → Email Automations.';
                rows.appendChild(notice);
            }

            for (const record of absentRecords) {
                const student = await db.students.get(parseInt(record.studentId));
                if (!student) continue;

                // Build missed work summary
                const missedItems = [];
                for (const activity of activities) {
                    const checkpoints = allCheckpoints.filter(cp => cp.activityId === activity.id);

                    // Calculate which school day of the activity this is
                    const dayPos = (activity.startDate && activity.endDate)
                        ? getSchoolDayPosition(todayStr, activity.startDate, activity.endDate, niDays)
                        : null;
                    const dayLabel = dayPos ? ` (Day ${dayPos.currentDay} of ${dayPos.totalDays})` : '';

                    // Find checkpoints completed today by the student's team
                    const studentTeam = allTeams.find(t =>
                        t.classId === classId &&
                        allTeamMembers.some(tm => tm.teamId === t.id && tm.studentId === student.id)
                    );
                    if (studentTeam) {
                        const teamMemberIds = allTeamMembers
                            .filter(tm => tm.teamId === studentTeam.id)
                            .map(tm => tm.studentId);
                        const cpsCompletedToday = checkpoints.filter(cp =>
                            todayCompletions.some(c =>
                                c.checkpointId === cp.id && teamMemberIds.includes(c.studentId)
                            )
                        );
                        if (cpsCompletedToday.length > 0) {
                            const cpNums = cpsCompletedToday.map(cp => cp.number).join(', ');
                            missedItems.push(`${activity.name}${dayLabel} — CP ${cpNums} completed by team`);
                        } else if (dayPos) {
                            // Activity is active today but no checkpoints completed — still mention it
                            missedItems.push(`${activity.name}${dayLabel} — no checkpoints completed ${dayWord}`);
                        }
                    } else if (dayPos) {
                        // Student has no team but activity is active today
                        missedItems.push(`${activity.name}${dayLabel}`);
                    }
                }

                const missedSummary = missedItems.length > 0
                    ? missedItems.join('; ')
                    : `No active assignments ${dayWord}`;

                const alreadySent = alreadyEmailedIds.has(student.id);
                const hasEmail = student.email && student.email.trim();

                const row = document.createElement('label');
                row.style.cssText = 'display: flex; align-items: flex-start; gap: var(--space-sm); padding: var(--space-sm); border: 1px solid var(--color-border); border-radius: var(--radius-md); margin-bottom: var(--space-xs); cursor: pointer;';
                row.innerHTML = `
                    <input type="checkbox" class="absent-email-checkbox"
                        data-period="${escapeHtml(String(period))}"
                        data-date="${escapeHtml(todayStr)}"
                        data-student-id="${student.id}"
                        data-student-name="${escapeHtml(displayName(student))}"
                        data-student-email="${escapeHtml(student.email || '')}"
                        data-missed="${escapeHtml(missedSummary)}"
                        ${alreadySent || !hasEmail || !automationsEnabled || !webhookUrl ? '' : 'checked'}
                        ${!hasEmail || !automationsEnabled || !webhookUrl ? 'disabled' : ''}
                        style="margin-top: 3px;">
                    <div style="flex: 1;">
                        <strong>${escapeHtml(endClassSheet.nameOf(student))}</strong>
                        ${alreadySent ? '<span style="background: var(--color-background-info); color: var(--color-text-info); padding: 1px 6px; border-radius: var(--radius-sm); font-size: var(--type-label-size); margin-left: 6px;">' + icon('send') + 'Sent</span>' : ''}
                        ${!hasEmail ? '<span style="background: var(--color-background-warning); color: var(--color-text-warning); padding: 1px 6px; border-radius: var(--radius-sm); font-size: var(--type-label-size); margin-left: 6px;">No email</span>' : ''}
                        <p style="color: var(--color-text-secondary); font-size: var(--font-size-body-small); margin-top: 2px;">
                            Missed: ${escapeHtml(missedSummary)}
                        </p>
                    </div>
                `;
                rows.appendChild(row);
            }
            if (stale()) return;
            container.innerHTML = '';
            container.appendChild(rows);
        } catch (error) {
            console.error('Error loading absences for End Class:', error);
            container.innerHTML = '<p style="color: var(--color-error);">Failed to load absence data</p>';
        }
    },

    hideEndClassModal: function() {
        ui.hideModal('modal-end-class');
        document.getElementById('end-class-period').value = '';
        document.getElementById('end-class-teams-list').innerHTML = '';
        document.getElementById('end-class-absent-list').innerHTML = '';
        document.getElementById('end-class-wildcat-list').innerHTML = '';
        endClassKeepers.clear();   // B29 (R4): the Suggested groups and the win card go with the lists
        wildcatSuggest.clear();    // B31 (i452): Behind on checkpoints goes with them
        guideDay.clear();          // B31 (i451): the guide-day line
        endClassSheet.clear();     // B14 (i604): the step states, "Where we left off" and the Wildcat sheet's section
    },

    loadEndClassTeams: async function() {
        const period = document.getElementById('end-class-period').value;
        if (!period) return;
        
        const teamsContainer = document.getElementById('end-class-teams-list');
        const wildcatContainer = document.getElementById('end-class-wildcat-list');
        
        try {
            // Load students enrolled in this period
            const allEnrollments = await db.enrollments.toArray();
            // Beta B14 (from B29's review): String-safe, as the rest of the app compares periods
            const periodEnrollments = allEnrollments.filter(e => String(e.period) === String(period) && !enrollmentEnded(e));
            const allStudents = excludeDeleted(await db.students.toArray());
            
            // i392 / i402: a student is in this period's lists (teams and Wildcat) only
            // through this school year's enrollments (no school year counts as this year)
            // that aren't deleted, of students who exist and aren't deleted.
            // Prior-year rows are history (the student detail page still shows them).
            const activeYear = await getActiveSchoolYear();
            const liveStudentIds = new Set(allStudents.filter(s => s.status !== 'deleted').map(s => s.id));
            const teamPeriodStudentIds = new Set(periodEnrollments
                .filter(e => !e.deletedAt && (!e.schoolYear || e.schoolYear === activeYear) && liveStudentIds.has(e.studentId))
                .map(e => e.studentId));
            
            const periodStudents = allStudents
                .filter(s => teamPeriodStudentIds.has(s.id))
                .sort(sortByStudentName);
            
            // Load teams for this period (get teams with students in this period)
            const allTeams = await db.teams.toArray();
            const allTeamMembers = await db.teamMembers.toArray();
            
            const periodTeams = allTeams.filter(team => {
                if (team.deletedAt) return false;
                const teamMembers = allTeamMembers.filter(tm => tm.teamId === team.id);
                const teamStudentIds = teamMembers.map(tm => tm.studentId);
                // Include team if any member is in this period this year
                return teamStudentIds.some(sid => teamPeriodStudentIds.has(sid));
            });
            
            // Render team checkout list (Beta B14, row #199: Good / Needs work per team, today's record shown)
            if (periodTeams.length === 0) {
                teamsContainer.innerHTML = '';
            } else {
                teamsContainer.innerHTML = '';
                const today = getTodayString();
                for (const team of periodTeams) {
                    const rec = await db.stationCheckouts.where('[date+teamId]').equals([today, team.id]).first();
                    const div = document.createElement('div');
                    div.className = 'end-class-station';   // B29 (R4 K3): the cleanup board counts these rows
                    div.dataset.teamId = team.id;
                    if (rec && (rec.status === 'good' || rec.status === 'needs-work')) div.dataset.status = rec.status;
                    const name = document.createElement('span');
                    name.className = 'end-class-station__name';
                    name.textContent = team.name;
                    const btns = document.createElement('div');
                    btns.className = 'end-class-station__buttons';
                    for (const [status, label] of [['good', 'Good'], ['needs-work', 'Needs work']]) {
                        const b = document.createElement('button');
                        b.type = 'button';
                        b.className = 'btn btn--secondary end-class-station__btn';
                        b.dataset.station = status;
                        b.dataset.teamId = team.id;
                        b.textContent = label;
                        b.setAttribute('aria-pressed', div.dataset.status === status ? 'true' : 'false');
                        b.setAttribute('aria-label', `${team.name}: ${label}`);
                        btns.appendChild(b);
                    }
                    div.append(name, btns);
                    teamsContainer.appendChild(div);
                }
            }
            
            // Render wildcat student selection
            if (periodStudents.length === 0) {
                wildcatContainer.innerHTML = '<p style="color: var(--color-text-tertiary);">No students in this period.</p>';
            } else {
                wildcatContainer.innerHTML = '';
                wildcatContainer.style.cssText = 'max-height: 300px; overflow-y: auto;';
                
                periodStudents.forEach(student => {
                    const label = document.createElement('label');
                    label.style.cssText = 'display: flex; align-items: center; gap: var(--space-sm); padding: var(--space-xs); cursor: pointer;';
                    label.innerHTML = `
                        <input type="checkbox" class="wildcat-student-checkbox" value="${student.id}">
                        ${escapeHtml(endClassSheet.nameOf(student))}
                    `;
                    wildcatContainer.appendChild(label);
                });
            }
        await this.loadBorrowedTools();
        await this.loadEndClassAbsences();
        await this.loadEndClassHubActivities(period);
        // B29 (R4 K1, K2): the Suggested groups in the Wildcat step and, on the wins day, This week's win
        await endClassKeepers.render(period);
        // B31 (i452, i451): Behind on checkpoints beside K1's groups (same pick list), and the guide-day line
        await wildcatSuggest.render(period);
        await guideDay.render(period);
        endClassSheet.refresh();
        } catch (error) {
            console.error('Error loading end class data:', error);
            ui.showToast('Failed to load period data', 'error');
        }
    },

    markStationStatus: async function(teamId, status, buttonElement) {
        const period = document.getElementById('end-class-period').value;
        const today = getTodayString();
        
        try {
            // Check if checkout already exists for this team today
            const existing = await db.stationCheckouts
                .where('[date+teamId]')
                .equals([today, teamId])
                .first();
            
            if (existing) {
                // Update existing record
                await db.stationCheckouts.update(existing.id, {
                    status: status,
                    period: period
                });
            } else {
                // Create new record
                await db.stationCheckouts.add({
                    date: today,
                    period: period,
                    teamId: teamId,
                    status: status,
                    notes: '',
                    createdAt: new Date().toISOString()
                });
            }
            
            // Visual feedback (Beta B14: the pressed button and the row's state; the step's line and count)
            const buttons = buttonElement.parentElement.querySelectorAll('button');
            buttons.forEach(btn => btn.setAttribute('aria-pressed', btn === buttonElement ? 'true' : 'false'));
            const row = buttonElement.closest('.end-class-station');
            if (row) row.dataset.status = status;
            endClassSheet.refresh();
            
            if (status === 'needs-work') {
                ui.showToast('Marked as needs work - saved to history', 'warning');
            } else {
                ui.showToast('Station approved - saved!', 'success');
            }
        } catch (error) {
            console.error('Error saving station checkout:', error);
            ui.showToast('Failed to save checkout status', 'error');
        }
    },

    // The day a Wildcat pick saved now is for: today, or (once today's Wildcat is over, or on a day without one)
    // the next school day. Beta B14 fix 1: also the week B31's "already scheduled that week" reads (Mon-Sun of it).
    wildcatTargetDate: async function(at) {
        // Local date helper — avoids UTC offset bug (s730: the one helper, formatDateString)
        const localDateStr = (d) => formatDateString(d);

        const now = at || new Date();
        const todayStr = localDateStr(now);
        const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

        // Check if Wildcat has already happened today by comparing current time to bell schedule
        let wildcatAlreadyHappened = false;
        try {
            const bellData = await db.settings.get('bell-schedules');
            const scheduleSelector = document.getElementById('schedule-selector');
            const activeSchedule = scheduleSelector ? scheduleSelector.value : 'normal';
            const noWildcatSchedules = ['2-hour-delay', '3-hour-delay', 'early-dismissal'];

            if (noWildcatSchedules.includes(activeSchedule)) {
                wildcatAlreadyHappened = true;
            } else if (bellData?.value?.[activeSchedule]?.wildcat?.end) {
                wildcatAlreadyHappened = currentTime > bellData.value[activeSchedule].wildcat.end;
            }
        } catch (e) { /* if no bell schedule, assume Wildcat hasn't happened */ }

        // Find the next valid Wildcat day (skips weekends and non-instructional days)
        const findNextWildcatDay = async (fromDate) => {
            const niDays = await getActiveNonInstructionalDays();

            // s730: the one range check; any type (no Wildcat on a delay or early-dismissal day either)
            const isNonInstructional = (dateStr) => !!nonInstructionalDayOn(dateStr, niDays);

            const candidate = new Date(fromDate);
            candidate.setDate(candidate.getDate() + 1);

            for (let i = 0; i < 14; i++) {
                const candidateStr = localDateStr(candidate);
                const dow = candidate.getDay();
                const isWeekend = dow === 0 || dow === 6;
                if (!isWeekend && !isNonInstructional(candidateStr)) {
                    return candidateStr;
                }
                candidate.setDate(candidate.getDate() + 1);
            }
            return localDateStr(candidate);
        };

        return wildcatAlreadyHappened ? findNextWildcatDay(now) : todayStr;
    },

    saveWildcatAttendees: async function() {
        const checkedBoxes = document.querySelectorAll('.wildcat-student-checkbox:checked');
        const studentIds = Array.from(checkedBoxes).map(cb => parseInt(cb.value));

        if (studentIds.length === 0) {
            ui.showToast('No students selected for Wildcat', 'info');
            return;
        }

        const now = new Date();
        const todayStr = formatDateString(now);
        const targetDate = await this.wildcatTargetDate(now);

        // Save to IndexedDB — skip students already scheduled for this date
        let addedCount = 0;
        for (const studentId of studentIds) {
            const existing = await db.wildcatSchedule
                .where('studentId').equals(studentId)
                .filter(r => r.targetDate === targetDate && r.status !== 'cancelled')
                .first();
            if (!existing) {
                await db.wildcatSchedule.add({
                    studentId: studentId,
                    targetDate: targetDate,
                    status: 'pending',
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                });
                addedCount++;
            }
        }

        // If target date is today, pre-create attendance records
        if (targetDate === todayStr) {
            await this.createWildcatAttendanceRecords(targetDate);
        }

        const dateLabel = targetDate === todayStr ? 'today' : targetDate;
        ui.showToast(`${addedCount} student(s) scheduled for Wildcat on ${dateLabel}`, 'success');
    },

    // Pre-create attendance records for scheduled Wildcat students
    createWildcatAttendanceRecords: async function(dateStr) {
        // 3-16: each attendance row and its schedule status change together, or not at all
        return saveTogether(['wildcatSchedule', 'attendance'], async () => {
        const scheduled = await db.wildcatSchedule
            .where('targetDate').equals(dateStr)
            .filter(r => ['pending', 'attendance-created', 'emailed'].includes(r.status))
            .toArray();

        for (const record of scheduled) {
            // Check if attendance record already exists
            const existing = await db.attendance
                .where('[studentId+date+period]')
                .equals([String(record.studentId), dateStr, 'wildcat'])
                .first();

            if (!existing) {
                await db.attendance.add({
                    studentId: String(record.studentId),
                    date: dateStr,
                    period: 'wildcat',
                    status: 'unmarked',
                    createdAt: new Date().toISOString()
                });
            }

            // Mark as attendance-created (but don't downgrade emailed records)
            if (record.status === 'pending') {
                await db.wildcatSchedule.update(record.id, { status: 'attendance-created', updatedAt: new Date().toISOString() });
            }
        }
        });
    },

    loadEndClassHubActivities: async function(period) {
        const card = document.getElementById('end-class-hub-sync-card');
        const container = document.getElementById('end-class-hub-activities');
        
        const webhook = appStorage.local.getItem('webhook_wildcat');
        const stepsSetting = await db.settings.get('end-class-steps');
        if (!webhook || stepsSetting?.value?.hubSync === false) {
            card.style.display = 'none';
            container.innerHTML = '';
            return;
        }
        
        try {
            // Find which class is assigned to this period
            const periodMap = await db.settings.get('period-year-map');
            const classPeriodsMap = periodMap?.value || {};
            const classId = classPeriodsMap[period] ? parseInt(classPeriodsMap[period]) : null;
            
            if (!classId) {
                card.style.display = 'none';
                return;
            }
            
            // Get active activities for this class
            const allActivities = excludeDeleted(await db.activities.toArray());
            const classActivities = allActivities.filter(a => a.classId === classId && a.status !== 'archived');
            
            if (classActivities.length === 0) {
                card.style.display = 'none';
                return;
            }
            
            card.style.display = '';
            container.innerHTML = '';
            
            classActivities.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
            
            for (const activity of classActivities) {
                const lastSync = activity.lastHubSync 
                    ? new Date(activity.lastHubSync).toLocaleString() 
                    : 'Never';
                
                const label = document.createElement('label');
                label.className = 'end-class-tick';
                label.innerHTML = `
                    <input type="checkbox" class="hub-sync-checkbox" value="${activity.id}" ${endClassSheet.switchOn('end-class-hub-switch') ? '' : 'disabled'}>
                    <div style="flex: 1;">
                        <strong>${escapeHtml(activity.name)}</strong>
                        <p style="color: var(--color-text-tertiary); font-size: var(--font-size-body-small); margin-top: 2px;">Last synced: ${lastSync}</p>
                    </div>
                `;
                container.appendChild(label);
            }
            endClassSheet.refresh();
        } catch (error) {
            console.error('Error loading hub activities:', error);
            card.style.display = 'none';
        }
    },

    // The absence step's send (rows #198, #259): send_absence_summary with today's fields, recipients and
    // text, unchanged. Beta B12 (i597): moved out of completeEndClass so C2's review sheet sends the same
    // way for the day of the absences. Returns the script's status ('success' also for a stopped send).
    sendAbsenceEmails: async function(checkedAbsent, period, dateStr) {
        let sent = null;
        const webhookUrl = appStorage.local.getItem('webhook_absent') || appStorage.local.getItem('webhook_wildcat');
        const automationsEnabled = appStorage.local.getItem('automations-enabled') === 'true';

        if (automationsEnabled && webhookUrl) {
            const todayStr = dateStr;
            const teacherEmail = appStorage.local.getItem('teacher_email') || '';
            const absences = [];

            for (const cb of checkedAbsent) {
                absences.push({
                    studentName: cb.dataset.studentName,
                    studentEmail: cb.dataset.studentEmail,
                    teacherEmail: teacherEmail,
                    date: todayStr,
                    missedItems: cb.dataset.missed
                });
            }

            try {
                const response = await webhookFetch(webhookUrl, {
                    method: 'POST',
                    body: JSON.stringify({
                        action: 'send_absence_summary',
                        absences: absences,
                        token: appStorage.local.getItem('webhook_token') || ''
                    })
                });
                const result = await response.json();
                sent = result.status;

                if (result.status === 'success') {
                    // Log each email in db.notes for dashboard badges (Task 4.4); B2W (i615): not for a stopped send
                    if (!betaSend.stopped(result)) for (const cb of checkedAbsent) {
                        const studentId = parseInt(cb.dataset.studentId);
                        await db.notes.add({
                            entityType: 'email-log',
                            entityId: studentId,
                            content: `Absence notification sent for ${todayStr} (Period ${period}). Missed: ${cb.dataset.missed}`,
                            createdAt: new Date().toISOString()
                        });
                    }
                    sendWords.toast(`Sent ${absences.length} absence notification(s)`, 'success', `${sendWords.count(absences.length, 'absence notice', 'absence notices')} not sent`);
                } else {
                    console.error('Absence email error:', result);
                    ui.showToast('Failed to send absence emails — check console', 'error');
                }
            } catch (err) {
                console.error('Absence email fetch failed:', err);
                ui.showToast('Failed to send absence emails — check console', 'error');
            }
        }
        return sent;
    },

    completeEndClass: async function() {
        const period = document.getElementById('end-class-period').value;
        if (!period) {
            ui.showToast('Please select a period first', 'error');
            return;
        }
        
        try {
            // Save Wildcat attendees if any are selected
            await this.saveWildcatAttendees();
        } catch (err) {
            console.error('Error saving Wildcat attendees during End Class:', err);
            ui.showToast('Warning: Wildcat save failed — check console', 'error');
        }
        // B31 (i451, app half): the guide day for this class period and date (a settings row; nothing is sent)
        try { await guideDay.save(period); } catch (err) { console.error('Error saving the guide day:', err); }
        // B14 (i450, i604): "Where we left off" (B10's field) beside the guide day, and the "End class done" mark
        try { await endClassSheet.saveLeftOff(period); await endClassSheet.markDone(period); } catch (err) { console.error('Error saving Where we left off:', err); }

        // Steps turned off in Settings are skipped, even if their boxes are ticked
        const endClassSteps = (await db.settings.get('end-class-steps'))?.value || {};
        const stepOn = key => endClassSteps[key] !== false;

        // Send absence notification emails for checked students (after confirming)
        // 2-05 (X6): only rows drawn for this period; B12: only End Class's own rows (the review sheet has its own)
        const checkedAbsent = stepOn('absentNotifications')
            ? [...document.querySelectorAll('#modal-end-class .absent-email-checkbox:checked')].filter(cb => cb.dataset.period === String(period)) : [];
        if (checkedAbsent.length > 0 &&
            !confirm(`Send absence emails for ${checkedAbsent.length} student(s) now?`)) {
            ui.showToast('Absence emails not sent', 'info');
        } else if (checkedAbsent.length > 0) {
            await this.sendAbsenceEmails(checkedAbsent, period, getTodayString());
        }
        // Beta B12 (i597): End Class's absence step reviews this period's absences for today, so C2's
        // "Absence emails for Period n were not sent" line does not offer them again
        if (stepOn('absentNotifications') && typeof attendanceEmails !== 'undefined') await attendanceEmails.markReviewed(getTodayString(), period);
        // Sync checked activities to Student Hub
        const hubCheckboxes = stepOn('hubSync') ? document.querySelectorAll('.hub-sync-checkbox:checked') : [];
        if (hubCheckboxes.length > 0) {
            const webhook = appStorage.local.getItem('webhook_wildcat');
            const token = appStorage.local.getItem('webhook_token') || '';
            
            if (webhook) {
                let syncCount = 0;
                let syncErrors = 0;
                
                for (const cb of hubCheckboxes) {
                    const activityId = parseInt(cb.value);
                    try {
                        // s370: the shared state.editingActivityId (Full Edit's) is left alone; this used to
                        // set it here and restore it only on success, so a failed sync left it set
                        const activity = await db.activities.get(activityId);
                        if (!activity) continue;
                        
                        // The same payload as Full Edit's sync (hubSync.js); End Class's Classroom link has no /details
                        const payload = await hubSync.buildPayload(activity, token, { classroomDetails: false });
                        
                        const response = await webhookFetch(webhook, {
                            method: 'POST',
                            body: JSON.stringify(payload)
                        });
                        const resultText = await response.text();
                        console.log('Hub sync response:', response.status, resultText);
                        const result = JSON.parse(resultText);
                        
                        if (result.status === 'success') {
                            const now = new Date().toISOString();
                            // B2W (i615): a stopped send (sending off) stores no sync time
                            if (!betaSend.stopped(result)) await db.activities.update(activityId, { lastHubSync: now });
                            syncCount++;
                        } else {
                            syncErrors++;
                        }
                    } catch (err) {
                        console.error('Hub sync error for activity ' + activityId + ':', err);
                        syncErrors++;
                    }
                }
                
                if (syncCount > 0) {
                    sendWords.toast(`Synced ${syncCount} activit${syncCount === 1 ? 'y' : 'ies'} to Student Hub`, 'success', `the Student Hub not updated (${sendWords.count(syncCount, 'assignment', 'assignments')})`);
                }
                if (syncErrors > 0) {
                    ui.showToast(`${syncErrors} activit${syncErrors === 1 ? 'y' : 'ies'} failed to sync`, 'error');
                }
            }
        }
        // i435: the missing-work plan for the webhook; quiet, and End Class never waits for it
        behindList.pushMissingPlan('end-class');
        ui.showToast('End of class checklist complete!', 'success');
        this.hideEndClassModal();
        
        // Refresh dashboard to show Wildcat tasks and email badges
        pages.dashboard.render();
    },  

    // Inventory modal functions
    // Beta B21 (i588): the location is a Section (A to S) and a spot, saved as "A1" (or "A") in the same
    // field as before. An old location that is not a section letter stays as stored until she picks one.
    _wireInventorySheets: function() {
        if (this._inventorySheetsWired) return;
        this._inventorySheetsWired = true;
        const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
        on('inventory-delete-btn', 'click', () => {
            const id = state.editingInventoryId;
            if (id == null) return;
            this.hideInventoryModal();
            pages.inventory.deleteItem(id);
        });
        on('inventory-section', 'change', () => this._showOldLocation());
        on('checkout-close-btn', 'click', () => this.hideCheckoutModal());
        on('checkout-cancel-btn', 'click', () => this.hideCheckoutModal());
        on('checkout-submit-btn', 'click', () => this.submitCheckout());
        on('checkout-period', 'change', () => this.renderCheckoutRoster());
        on('checkout-students-list', 'change', () => this.updateCheckoutCount());
        const backBy = document.getElementById('checkout-backby');
        if (backBy) backBy.addEventListener('change', () => this.applyBackBy());
    },

    _showOldLocation: function() {
        const old = document.getElementById('inventory-location').value;
        const note = document.getElementById('inventory-location-old');
        const keep = old && !pages.inventory.sectionOf(old) && document.getElementById('inventory-section').value === '';
        note.hidden = !keep;
        note.textContent = keep ? `Stored location: ${old}. It stays until you pick a section.` : '';
    },

    _fillLocation: function(location) {
        document.getElementById('inventory-location').value = location || '';
        const s = pages.inventory.sectionOf(location);
        document.getElementById('inventory-section').value = s ? s.letter : '';
        document.getElementById('inventory-spot').value = s && s.spot ? s.spot.slice(1) : '';
        this._showOldLocation();
    },

    // The location to save: "A1", "A", the old stored text (no section picked), or empty
    _locationFromForm: function() {
        const letter = document.getElementById('inventory-section').value;
        const spotRaw = String(document.getElementById('inventory-spot').value || '').trim();
        const old = document.getElementById('inventory-location').value;
        if (!letter) return old && !pages.inventory.sectionOf(old) ? old : '';
        const spot = /^\d+$/.test(spotRaw) && Number(spotRaw) > 0 ? String(Number(spotRaw)) : '';
        return letter + spot;
    },

    showAddInventoryItem: function() {
        this._wireInventorySheets();
        state.editingInventoryId = null;
        this._openCreate('inventory');   // s360
        document.getElementById('inventory-modal-title').textContent = 'Add Inventory Item';
        document.getElementById('inventory-form').reset();
        this._fillLocation('');
        document.getElementById('inventory-delete-btn').hidden = true;
        ui.showModal('modal-inventory');
    },

    showEditInventoryItem: async function(itemId) {
        this._wireInventorySheets();
        state.editingInventoryId = itemId;
        const openToken = this._beginEdit('inventory');   // s360
        document.getElementById('inventory-modal-title').textContent = 'Edit Inventory Item';

        try {
            const item = await db.inventory.get(itemId);
            if (item) {
                document.getElementById('inventory-name').value = item.name;
                document.getElementById('inventory-category').value = item.category;
                document.getElementById('inventory-quantity').value = item.quantity;
                document.getElementById('inventory-threshold').value = item.threshold;
                this._fillLocation(item.location || '');
                document.getElementById('inventory-source').value = item.source || '';   // q12 (i458)
                document.getElementById('inventory-delete-btn').hidden = false;

                this._finishEdit('inventory', openToken, item.id);   // s360: Save writes to this item only
                ui.showModal('modal-inventory');
            }
        } catch (error) {
            console.error('Error loading inventory item:', error);
            ui.showToast('Failed to load item', 'error');
        }
    },

    hideInventoryModal: function() {
        ui.hideModal('modal-inventory');
        document.getElementById('inventory-form').reset();
        this._fillLocation('');
        state.editingInventoryId = null;
        this._closeForm('inventory');
    },

    saveInventoryItem: async function() {
        const name = document.getElementById('inventory-name').value.trim();
        const category = document.getElementById('inventory-category').value;
        const quantity = parseInt(document.getElementById('inventory-quantity').value);
        const threshold = parseInt(document.getElementById('inventory-threshold').value);
        const location = this._locationFromForm().trim();
        const source = document.getElementById('inventory-source').value.trim();   // q12 (i458): optional

        if (!name || !category || isNaN(quantity) || isNaN(threshold)) {
            ui.showToast('Please fill in all required fields', 'error');
            return;
        }

        // s360: the item this form was opened for (or a new one), never a shared value read now
        const formFor = await this._formTarget('inventory', 'inventory', 'item');
        if (!formFor) return;

        try {
            const itemData = {
                name: name,
                category: category,
                quantity: quantity,
                threshold: threshold,
                location: location,
                source: source,
            };

            if (formFor.mode === 'edit') {
                itemData.updatedAt = new Date().toISOString();
            } else {
                itemData.createdAt = new Date().toISOString();
            }

            if (formFor.mode === 'edit') {
                await db.inventory.update(formFor.id, itemData);
                ui.showToast('Item updated successfully', 'success');
                driveSync.markDirty();
            } else {
                await db.inventory.add(itemData);
                ui.showToast('Item added successfully', 'success');
                driveSync.markDirty();
            }

            this.hideInventoryModal();
            pages.inventory.render();
        } catch (error) {
            console.error('Error saving inventory item:', error);
            ui.showToast('Failed to save item', 'error');
        }
    },

    // ---- Check-out sheet (row #212, board H2) ----
    // It opens on the period "now" (by the bell, as home does), with a way to switch period or to
    // every student. Each student shows Certified (a certification record for this item), Has one
    // out (an active check-out of this item) or Not certified. Ticking a student who is not
    // certified shows one line asking "Check out anyway?" (row #24's confirm, in the sheet); Check
    // out then goes through, Cancel saves nothing. Back by fills today's expected return date.
    _checkout: null,   // { item, period, students: [{ id, name, status }], certified: Set, out: Set }

    showCheckoutModal: async function(itemId) {
        this._wireInventorySheets();
        state.selectedInventoryItem = itemId;

        try {
            const item = await db.inventory.get(itemId);
            if (!item) {
                ui.showToast('Item not found', 'error');
                return;
            }
            const isMaterial = item.category === 'materials';
            document.getElementById('checkout-quantity-group').style.display = isMaterial ? 'block' : 'none';
            document.getElementById('checkout-duedate-group').style.display = isMaterial ? 'none' : 'block';
            document.getElementById('checkout-backby').hidden = isMaterial;
            document.getElementById('checkout-students-helper').textContent = isMaterial
                ? 'Tick each student who gets some. Set the quantity under Quantity, date and notes.'
                : 'Tick each student who takes one.';
            document.getElementById('checkout-item-info').innerHTML = `<strong>${escapeHtml(item.name)}</strong> · ${escapeHtml(pages.inventory.whereText(item) || pages.inventory.NO_SECTION)} · ${escapeHtml(pages.inventory.typeWord(item))}`;

            // The periods: today's (as home lists them), the ones with enrollments, and every student
            const periods = new Set((await homeView.dayPeriods()).map(([p]) => String(p)).filter(p => p !== 'wildcat'));
            const enrollments = await db.enrollments.toArray();
            enrollments.filter(e => !enrollmentEnded(e)).forEach(e => { if (e.period != null && e.period !== '') periods.add(String(e.period)); });
            const now = await pages.inventory.nowPeriod();
            if (now) periods.add(now);
            const list = [...periods].sort((a, b) => (a === 'wildcat') - (b === 'wildcat') || Number(a) - Number(b) || a.localeCompare(b));
            const sel = document.getElementById('checkout-period');
            sel.innerHTML = list.map(p => `<option value="${escapeHtml(p)}">${p === 'wildcat' ? 'Wildcat' : 'Period ' + escapeHtml(p)}</option>`).join('') + '<option value="all">All students</option>';
            sel.value = now && list.includes(now) ? now : (list[0] || 'all');

            const certs = await db.certifications.filter(c => c.toolId === itemId).toArray();
            const active = (await db.checkouts.toArray()).filter(c => c.itemId === itemId && !c.returnedAt);
            this._checkout = { item, isMaterial, certified: new Set(certs.map(c => c.studentId)), out: new Set(active.map(c => c.studentId)), confirmed: false };

            document.getElementById('checkout-quantity').value = '1';
            document.getElementById('checkout-due-date').value = '';
            document.getElementById('checkout-notes').value = '';
            document.querySelectorAll('input[name="checkout-backby"]').forEach(r => { r.checked = false; });
            document.getElementById('checkout-more').open = false;
            await this.renderCheckoutRoster();
            await this.refreshBackByChoices();
            ui.showModal('modal-checkout');
        } catch (error) {
            console.error('Error loading checkout modal:', error);
            ui.showToast('Failed to load checkout modal', 'error');
        }
    },

    renderCheckoutRoster: async function() {
        const c = this._checkout;
        if (!c) return;
        const period = document.getElementById('checkout-period').value;
        const ticked = new Set([...document.querySelectorAll('.checkout-student-checkbox:checked')].map(cb => Number(cb.value)));
        let students;
        if (period === 'all') students = excludeDeleted(await db.students.toArray()).filter(s => (s.status || 'active') === 'active');
        else {
            const ids = new Set((await db.enrollments.toArray())
                .filter(e => String(e.period) === String(period) && !enrollmentEnded(e)).map(e => e.studentId));   // i430
            students = excludeDeleted(await db.students.toArray()).filter(s => ids.has(s.id));
        }
        students.sort(sortByStudentName);
        c.period = period;
        const label = period === 'all' ? 'all students' : period === 'wildcat' ? 'Wildcat roster' : `Period ${period} roster`;
        document.getElementById('checkout-modal-title').textContent = `Check out · ${label.charAt(0).toUpperCase() + label.slice(1)}`;
        const status = s => c.isMaterial ? null
            : c.out.has(s.id) ? ['Has one out', 'badge--warning']
            : c.certified.has(s.id) ? ['Certified', 'badge--info']
            : ['Not certified', 'badge--error'];
        const list = document.getElementById('checkout-students-list');
        const helper = document.getElementById('checkout-students-helper');
        if (helper) helper.classList.toggle('hidden', privacyMode.isOn());
        if (privacyMode.isOn()) {
            const n = k => students.filter(s => { const st = status(s); return st && st[0] === k; }).length;
            const parts = [privacyMode.plural(students.length, 'student', 'students')];
            if (!c.isMaterial) parts.push(`${n('Certified')} certified`, `${n('Has one out')} with one out`, `${n('Not certified')} not certified`);
            list.innerHTML = `<p class="privacy-count">${escapeHtml(parts.join(' · '))}. Privacy mode is on: names are hidden, so ticks are too.</p>`;
        } else if (!students.length) {
            list.innerHTML = '<p class="inventory-empty">No students in this roster.</p>';
        } else {
            list.innerHTML = students.map(s => {
                const st = status(s);
                return `<label class="checkout-row">
                    <input type="checkbox" class="checkout-student-checkbox" value="${Number(s.id)}"${ticked.has(s.id) ? ' checked' : ''}>
                    <span class="checkout-row__name">${escapeHtml(displayName(s))}</span>
                    ${st ? `<span class="badge ${st[1]} checkout-row__status">${st[0]}</span>` : ''}
                </label>`;
            }).join('');
        }
        this.updateCheckoutCount();
    },

    // The uncertified ticked students (tools and equipment only), and the one line that asks
    _uncertifiedTicked: async function() {
        const c = this._checkout;
        if (!c || c.isMaterial) return [];
        const ids = [...document.querySelectorAll('.checkout-student-checkbox:checked')].map(cb => Number(cb.value)).filter(id => !c.certified.has(id));
        const out = [];
        for (const id of ids) { const s = await db.students.get(id); if (s) out.push(s); }
        return out;
    },

    updateCheckoutCount: async function() {
        const n = document.querySelectorAll('.checkout-student-checkbox:checked').length;
        const btn = document.getElementById('checkout-submit-btn');
        btn.textContent = n ? `Check out ${n}` : 'Check out';
        btn.disabled = !n;
        const c = this._checkout;
        const line = document.getElementById('checkout-cert-line');
        const un = await this._uncertifiedTicked();
        if (!un.length || !c) { line.hidden = true; line.textContent = ''; return; }
        const tool = String(c.item.name || '').toLowerCase();
        const who = privacyMode.isOn()
            ? privacyMode.plural(un.length, 'student', 'students')
            : un.length === 1 ? displayName(un[0]) : `${displayName(un[0])} and ${un.length - 1} more`;
        line.textContent = `${who} ${un.length === 1 ? "isn't" : "aren't"} certified on ${tool}. Check out anyway?`;
        line.hidden = false;
    },

    // End of class (today), Tomorrow (the next day), End of the contract (the period's active assignment's end date)
    _contractEnd: async function() {
        const c = this._checkout;
        const period = c && c.period && c.period !== 'all' ? c.period : await pages.inventory.nowPeriod();
        if (!period || period === 'wildcat') return null;
        const act = await homeView.activeAssignment(await homeView.classFor(period));
        return act && act.endDate ? act.endDate : null;
    },

    refreshBackByChoices: async function() {
        const end = await this._contractEnd();
        const r = document.querySelector('input[name="checkout-backby"][value="contract"]');
        if (r) { r.disabled = !end; r.closest('label').classList.toggle('is-disabled', !end); }
    },

    applyBackBy: async function() {
        const r = document.querySelector('input[name="checkout-backby"]:checked');
        if (!r) return;
        const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        let date = '';
        if (r.value === 'end-class') date = getTodayString();
        else if (r.value === 'tomorrow') { const d = new Date(); d.setDate(d.getDate() + 1); date = ymd(d); }
        else if (r.value === 'contract') date = (await this._contractEnd()) || '';
        document.getElementById('checkout-due-date').value = date;
    },

    hideCheckoutModal: function() {
        ui.hideModal('modal-checkout');

        // Clear checkboxes
        const checkboxes = document.querySelectorAll('.checkout-student-checkbox');
        checkboxes.forEach(cb => cb.checked = false);

        // Clear form fields
        document.getElementById('checkout-due-date').value = '';
        document.getElementById('checkout-notes').value = '';
        document.getElementById('checkout-quantity').value = '1';
        document.querySelectorAll('input[name="checkout-backby"]').forEach(r => { r.checked = false; });
        const line = document.getElementById('checkout-cert-line');
        if (line) { line.hidden = true; line.textContent = ''; }

        state.selectedInventoryItem = null;
        this._checkout = null;
    },

    // Row #214, on the item page (H2): one row per check-out not yet returned, with since, the due chip and Check in
    loadActiveCheckouts: async function(itemId) {
        const container = document.getElementById('checkouts-container');
        if (!container) return;

        try {
            const checkouts = await db.checkouts
                .where('itemId')
                .equals(itemId)
                .and(c => !c.returnedAt)
                .toArray();

            if (checkouts.length === 0) {
                container.innerHTML = '<p class="inventory-empty">Nobody has one out.</p>';
                return;
            }

            const allStudents = excludeDeleted(await db.students.toArray());
            const priv = privacyMode.isOn();
            const day = 24 * 60 * 60 * 1000;
            const startOf = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
            const today = startOf(new Date());

            container.innerHTML = '';
            if (priv) container.insertAdjacentHTML('beforeend', `<p class="privacy-count">${escapeHtml(privacyMode.plural(checkouts.length, 'student has', 'students have'))} one out.</p>`);
            for (const checkout of checkouts) {
                const student = allStudents.find(s => s.id === checkout.studentId);
                if (!student) continue;

                const since = new Date(checkout.checkedOutAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                // s730: the due date is a date ('YYYY-MM-DD'): overdue once that day ends, shown as that day
                let chip = '';
                if (checkout.dueDate) {
                    const due = parseDateString(checkout.dueDate) || new Date(checkout.dueDate);
                    const late = Math.round((today - startOf(due)) / day);
                    if (late > 0) chip = `<span class="badge badge--error inventory-due">${late} ${late === 1 ? 'day' : 'days'} late</span>`;
                    else if (late === 0) chip = '<span class="badge badge--warning inventory-due">Due today</span>';
                    else chip = `<span class="badge badge--info inventory-due">Due ${escapeHtml(due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))}</span>`;
                }

                const div = document.createElement('div');
                div.className = 'inventory-holder';
                div.innerHTML = `
                    <span class="inventory-holder__main">
                        <span class="inventory-holder__name">${priv ? 'A student' : escapeHtml(displayName(student))}</span>
                        <span class="inventory-holder__since">since ${escapeHtml(since)}${checkout.notes && !priv ? ' · ' + escapeHtml(checkout.notes) : ''}</span>
                    </span>
                    ${chip}
                    <button type="button" class="btn btn--secondary inventory-checkin" data-checkout-id="${Number(checkout.id)}">Check in</button>
                `;
                container.appendChild(div);
            }
        } catch (error) {
            console.error('Error loading checkouts:', error);
            container.innerHTML = '<p class="inventory-empty">Could not load who has them.</p>';
        }
    },

    submitCheckout: async function() {
        const itemId = state.selectedInventoryItem;
        const item = await db.inventory.get(itemId);
        const isMaterial = item.category === 'materials';

        const checkedBoxes = document.querySelectorAll('.checkout-student-checkbox:checked');
        const studentIds = Array.from(checkedBoxes).map(cb => parseInt(cb.value));
        const dueDate = document.getElementById('checkout-due-date').value;
        const notes = document.getElementById('checkout-notes').value.trim();
        const quantity = isMaterial ? parseInt(document.getElementById('checkout-quantity').value) : 1;

        // The roster's period (the sheet opens on the period now); "All students" records the pages' period, as before
        const chosen = this._checkout && this._checkout.period;
        const headerPeriodSelect = document.getElementById('period-select');
        const currentPeriod = chosen && chosen !== 'all' ? chosen : (headerPeriodSelect ? headerPeriodSelect.value : null);

        if (studentIds.length === 0) {
            ui.showToast('Please select at least one student', 'error');
            return;
        }

        if (isMaterial && (!quantity || quantity < 1)) {
            ui.showToast('Please enter a valid quantity', 'error');
            return;
        }

        // Tools and equipment (not materials): a student who is not certified is asked about in the sheet's
        // one line; if that line is not showing yet, show it and wait for a second Check out
        if (!isMaterial) {
            const un = await this._uncertifiedTicked();
            const line = document.getElementById('checkout-cert-line');
            if (un.length && line && line.hidden) { await this.updateCheckoutCount(); return; }
        }

        try {
            // For materials, check total quantity needed
            // For tools, check if enough individual items available
            if (isMaterial) {
                const totalNeeded = quantity * studentIds.length;
                if (item.quantity < totalNeeded) {
                    ui.showToast(`Not enough materials. Need ${totalNeeded}, only ${item.quantity} available.`, 'error');
                    return;
                }

                // 3-16: the stock change and the checkout rows are saved together, or not at all
                await saveTogether(['inventory', 'checkouts'], async () => {
                // Deduct from inventory immediately for materials (read again inside the transaction)
                const stockNow = await db.inventory.get(itemId);
                if (!stockNow || stockNow.quantity < totalNeeded) throw new Error(`Not enough materials: only ${stockNow ? stockNow.quantity : 0} left`);
                await db.inventory.update(itemId, {
                    quantity: stockNow.quantity - totalNeeded
                });

                // Create checkout records (materials are marked as returned immediately)
                for (const studentId of studentIds) {
                    await db.checkouts.add({
                        itemId: itemId,
                        studentId: studentId,
                        quantity: quantity,
                        checkedOutAt: new Date().toISOString(),
                        period: currentPeriod, // NEW: Track period
                        dueDate: null,
                        notes: notes,
                        returnedAt: new Date().toISOString(), // Materials are consumed
                        createdAt: new Date().toISOString()
                    });
                }
                });

                ui.showToast(`${totalNeeded} units distributed to ${studentIds.length} student(s)`, 'success');

            } else {
                // Tools/Equipment - check availability
                const allCheckoutsTemp = await db.checkouts.toArray();
                const activeCheckouts = allCheckoutsTemp.filter(c => c.itemId === itemId && !c.returnedAt);
                const available = item.quantity - activeCheckouts.length;

                if (available < studentIds.length) {
                    ui.showToast(`Only ${available} items available. You selected ${studentIds.length} students.`, 'error');
                    return;
                }

                // Create checkout records for tools (one per student); 3-16: all of them, or none
                await saveTogether(['checkouts'], async () => {
                for (const studentId of studentIds) {
                    await db.checkouts.add({
                        itemId: itemId,
                        studentId: studentId,
                        quantity: 1,
                        checkedOutAt: new Date().toISOString(),
                        period: currentPeriod, // NEW: Track period
                        dueDate: dueDate || null,
                        notes: notes,
                        returnedAt: null,
                        createdAt: new Date().toISOString()
                    });
                }
                });

                ui.showToast(`${studentIds.length} item(s) checked out successfully`, 'success');
            }

            this.hideCheckoutModal();

            // Refresh the inventory page (the item page's counts and who has them)
            pages.inventory.render();

        } catch (error) {
            console.error('Error checking out item:', error);
            ui.showToast('Failed to check out item', 'error');
        }
    },

    checkIn: async function(checkoutId) {
        try {
            await db.checkouts.update(checkoutId, {
                returnedAt: new Date().toISOString()
            });

            ui.showToast('Item checked in successfully', 'success');

            // Reload active checkouts
            const checkout = await db.checkouts.get(checkoutId);
            await this.loadActiveCheckouts(checkout.itemId);

            // Refresh inventory page
            pages.inventory.render();

        } catch (error) {
            console.error('Error checking in item:', error);
            ui.showToast('Failed to check in item', 'error');
        }
    },

    onTaskLinkTypeChange: async function() {
        const type = document.getElementById('task-link-type').value;
        const entityGroup = document.getElementById('task-link-entity-group');
        const entitySelect = document.getElementById('task-link-entity-id');
        const entityLabel = document.getElementById('task-link-entity-label');

        if (!type) {
            entityGroup.style.display = 'none';
            entitySelect.innerHTML = '<option value="">-- Select --</option>';
            return;
        }

        entityGroup.style.display = '';
        let options = '<option value="">-- Select --</option>';

        switch (type) {
            case 'student': {
                entityLabel.textContent = 'student';
                const students = (await db.students.toArray()).filter(s => !s.deletedAt);
                students.sort(sortByStudentName);
                options += students.map(s =>
                    `<option value="${s.id}">${escapeHtml(displayName(s))}</option>`
                ).join('');
                break;
            }
            case 'activity': {
                entityLabel.textContent = 'assignment';
                const activities = (await db.activities.toArray()).filter(a => !a.deletedAt);
                activities.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
                options += activities.map(a =>
                    `<option value="${a.id}">${escapeHtml(a.name)}</option>`
                ).join('');
                break;
            }
            case 'inventory': {
                entityLabel.textContent = 'item';
                const items = await db.inventory.toArray();
                items.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
                options += items.map(i =>
                    `<option value="${i.id}">${escapeHtml(i.name)}</option>`
                ).join('');
                break;
            }
            case 'team': {
                entityLabel.textContent = 'group';
                const teams = await db.teams.toArray();
                teams.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
                options += teams.map(t =>
                    `<option value="${t.id}">${escapeHtml(t.name)}</option>`
                ).join('');
                break;
            }
        }

        entitySelect.innerHTML = options;
    },

    // Task modal functions
    showAddTask: function() {
        this._taskForm(null);   // Beta B22: a new task (the same form opens an existing one: showEditTask)
        ui.showModal('modal-add-task');
        
        // Set default due date to tomorrow at 8am
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        tomorrow.setHours(8, 0, 0, 0);
        const formatted = tomorrow.toISOString().slice(0, 16);
        document.getElementById('task-due-date').value = formatted;
    },

    // Beta B22 (i598, row #221): the Tasks page opens a task in this same form, filled in, with its sheet's
    // extras (Open linked item, Snooze, Delete; wired in js/pages/tasks.js). Save writes to that task.
    _taskEditingRow: null,
    _taskEditing: null,
    _taskForm: function(task) {
        this._taskEditingRow = task ? task.id : null;
        this._taskEditing = task ? { ...task } : null;
        const title = document.getElementById('task-modal-title');
        if (title) title.textContent = task ? 'Task' : 'Add Task';
        const save = document.querySelector('#modal-add-task .modal__footer .btn--primary');
        if (save) save.textContent = task ? 'Save task' : 'Add Task';
        const more = document.getElementById('task-sheet-more');
        if (more) more.hidden = !task;
        const del = document.getElementById('task-delete-btn');
        if (del) del.hidden = !task;
    },
    // The datetime-local value a stored due date shows as ('YYYY-MM-DD' shows as 8:00 AM that day)
    _taskDueValue: function(due) {
        if (!due) return '';
        const s = String(due);
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + 'T08:00';
        const d = parseDateString(s);
        if (!d) return '';
        return `${formatDateString(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    },
    showEditTask: async function(task) {
        this._taskForm(task);
        ui.showModal('modal-add-task');
        document.getElementById('task-description').value = task.description || '';
        const due = this._taskDueValue(task.dueDate);
        this._taskEditing._dueShown = due;
        document.getElementById('task-due-date').value = due;
        document.getElementById('task-priority').value = ['low', 'medium', 'high'].includes(task.priority) ? task.priority : 'medium';
        const type = document.getElementById('task-link-type');
        type.value = task.linkedEntityType && [...type.options].some(o => o.value === task.linkedEntityType) ? task.linkedEntityType : '';
        if (type.value) {
            await this.onTaskLinkTypeChange();
            const sel = document.getElementById('task-link-entity-id');
            if (task.linkedEntityId != null && ![...sel.options].some(o => o.value === String(task.linkedEntityId))) {
                const o = document.createElement('option');
                o.value = String(task.linkedEntityId); o.textContent = `Linked item #${task.linkedEntityId}`;
                sel.appendChild(o);
            }
            sel.value = task.linkedEntityId != null ? String(task.linkedEntityId) : '';
        }
    },

    hideAddTask: function() {
        ui.hideModal('modal-add-task');
        this._taskForm(null);
        document.getElementById('task-description').value = '';
        document.getElementById('task-due-date').value = '';
        document.getElementById('task-priority').value = 'medium';
        // Sprint 13.6: Reset link fields
        document.getElementById('task-link-type').value = '';
        document.getElementById('task-link-entity-group').style.display = 'none';
        document.getElementById('task-link-entity-id').innerHTML = '<option value="">-- Select --</option>';
    },

    saveTask: async function() {
        const description = document.getElementById('task-description').value.trim();
        const dueDate = document.getElementById('task-due-date').value;
        const priority = document.getElementById('task-priority').value;

        if (!description) {
            ui.showToast('Please enter a task description', 'error');
            return;
        }

        const linkType = document.getElementById('task-link-type').value || null;
        const linkId = document.getElementById('task-link-entity-id').value ? parseInt(document.getElementById('task-link-entity-id').value) : null;

        // Beta B22: an open task's sheet saves to that task (its kind, status and links stay as they are)
        const editing = this._taskEditing;
        if (editing) {
            try {
                const changes = {
                    // Privacy mode shows the words with ids for names: unchanged words keep the stored ones
                    description: editing._shownDescription != null && description === editing._shownDescription.trim() ? editing.description : description,
                    // An unchanged due date keeps its stored form (a date-only due date stays date-only)
                    dueDate: dueDate === editing._dueShown ? (editing.dueDate || null) : (dueDate || null),
                    priority: priority,
                    linkedEntityType: linkType && linkId ? linkType : null,
                    linkedEntityId: linkType && linkId ? linkId : null,
                    updatedAt: new Date().toISOString()
                };
                await db.tasks.update(editing.id, changes);
                driveSync.markDirty();
                logAction('update', 'task', editing.id, changes.description);
                ui.showToast('Task saved', 'success');
                this.hideAddTask();
                if (typeof pages !== 'undefined' && pages.tasks && !document.getElementById('page-tasks').classList.contains('hidden')) await pages.tasks.loadTasks();
            } catch (error) {
                console.error('Error saving task:', error);
                ui.showToast('Failed to save task', 'error');
            }
            return;
        }

        try {
            const taskData = {
                description: description,
                dueDate: dueDate || null,
                priority: priority,
                status: 'pending',
                completed: false,
                type: 'manual',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };

            if (linkType && linkId) {
                taskData.linkedEntityType = linkType;
                taskData.linkedEntityId = linkId;
            }

            await db.tasks.add(taskData);

            driveSync.markDirty();
            logAction('create', 'task', null, linkType && linkId ? `Added a task for ${linkType} ${linkId}` : 'Added a task');
            ui.showToast('Task added!', 'success');
            this.hideAddTask();
            pages.dashboard.loadTasks();
            if (typeof pages !== 'undefined' && pages.tasks && !document.getElementById('page-tasks').classList.contains('hidden')) pages.tasks.loadTasks();   // Beta B22
        } catch (error) {
            console.error('Error saving task:', error);
            ui.showToast('Failed to save task', 'error');
        }
    },

    // Event modal functions
    showAddEvent: function(dateString = null) {
        state.editingEventId = null;
        this._openCreate('event');   // s360
        document.getElementById('event-modal-title').textContent = 'Add Event';
        document.getElementById('event-form').reset();
        document.getElementById('delete-event-btn').style.display = 'none';
        
        // Pre-fill date if provided (from calendar click)
        if (dateString) {
            document.getElementById('event-date').value = dateString;
        } else {
            // Default to today
            const today = new Date();
            const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
            document.getElementById('event-date').value = todayString;
        }
        
        ui.showModal('modal-event');
    },

    showEditEvent: async function(eventId) {
        state.editingEventId = eventId;
        const openToken = this._beginEdit('event');   // s360
        document.getElementById('event-modal-title').textContent = 'Edit Event';
        document.getElementById('delete-event-btn').style.display = 'inline-flex';
        
        try {
            const event = await db.events.get(eventId);
            if (event) {
                document.getElementById('event-title').value = event.title;
                document.getElementById('event-date').value = event.date;
                document.getElementById('event-category').value = event.category || 'general';
                document.getElementById('event-description').value = event.description || '';
                
                this._finishEdit('event', openToken, event.id);   // s360: Save writes to this event only
                ui.showModal('modal-event');
            }
        } catch (error) {
            console.error('Error loading event:', error);
            ui.showToast('Failed to load event', 'error');
        }
    },

    hideEventModal: function() {
        ui.hideModal('modal-event');
        document.getElementById('event-form').reset();
        state.editingEventId = null;
        this._closeForm('event');
    },

    saveEvent: async function() {
        const title = document.getElementById('event-title').value.trim();
        const date = document.getElementById('event-date').value;
        const category = document.getElementById('event-category').value;
        const description = document.getElementById('event-description').value.trim();
        
        if (!title || !date) {
            ui.showToast('Please fill in all required fields', 'error');
            return;
        }
        
        // s360: the event this form was opened for (or a new one), never a shared value read now
        const formFor = await this._formTarget('event', 'events', 'event');
        if (!formFor) return;

        try {
            const eventData = {
                title: title,
                date: date,
                category: category,
                description: description,
            };

            if (formFor.mode === 'edit') {
                eventData.updatedAt = new Date().toISOString();
            } else {
                eventData.createdAt = new Date().toISOString();
            }
            
            if (formFor.mode === 'edit') {
                // Update existing event
                await db.events.update(formFor.id, eventData);
                ui.showToast('Event updated successfully', 'success');
            } else {
                // Add new event
                await db.events.add(eventData);
                ui.showToast('Event created successfully', 'success');
            }
            
            this.hideEventModal();
            
            // Refresh calendar if visible
            if (!document.getElementById('page-calendar').classList.contains('hidden')) {
                pages.calendar.render();
            }
            
            // Refresh dashboard if visible
            if (!document.getElementById('page-dashboard').classList.contains('hidden')) {
                pages.dashboard.loadTodaysEvents();
            }
            
        } catch (error) {
            console.error('Error saving event:', error);
            ui.showToast('Failed to save event', 'error');
        }
    },

    deleteEvent: async function() {
        if (!confirm('Are you sure you want to delete this event?')) {
            return;
        }
        
        try {
            await db.events.delete(state.editingEventId);
            ui.showToast('Event deleted successfully', 'success');
            this.hideEventModal();
            
            // Refresh calendar if visible
            if (!document.getElementById('page-calendar').classList.contains('hidden')) {
                pages.calendar.render();
            }
            
            // Refresh dashboard if visible
            if (!document.getElementById('page-dashboard').classList.contains('hidden')) {
                pages.dashboard.loadTodaysEvents();
            }
            
        } catch (error) {
            console.error('Error deleting event:', error);
            ui.showToast('Failed to delete event', 'error');
        }
    },

}; 
