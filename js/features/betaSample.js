// ============================================
// SAMPLE DATA FOR THE BETA (Beta B03, item i578)
// Made-up classes, students and work for any device without the real copy, and for every test and
// screenshot from now on. Every student is invented, every address is @example.test, and some names
// carry awkward characters on purpose (apostrophes, accents, an ampersand, quotes; lesson 25).
// betaSample.build(today) returns a file in the app's own export shape (one list per table), which
// Settings > Beta loads through the same all-or-nothing Replace step as a copy-in (js/features/betaCopy.js).
// It covers every page: four classes in four colours, teams, assignments with checkpoints, grading,
// skills at every level, certifications, inventory and checkouts, calendar events, tasks, attendance.
// ============================================

const betaSample = {
    // The day the sample is built around ('YYYY-MM-DD'); dates are spread before and after it
    build(today) {
        const day = (offset) => {
            const d = new Date(today + 'T12:00:00Z');
            d.setUTCDate(d.getUTCDate() + offset);
            return d.toISOString().slice(0, 10);
        };
        const at = (offset, hour) => day(offset) + 'T' + String(hour || 14).padStart(2, '0') + ':00:00.000Z';
        const made = at(-30, 13);
        const year = (() => {
            const [y, m] = today.split('-').map(Number);
            return m >= 7 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
        })();

        const out = {};
        const tables = ['students', 'teachers', 'enrollments', 'teams', 'teamMembers', 'teamHistory', 'attendance', 'activities',
            'checkpoints', 'checkpointCompletions', 'submissions', 'skills', 'skillLevels', 'skillObservations', 'inventory',
            'checkouts', 'certifications', 'tasks', 'notes', 'events', 'scheduleConfig', 'settings', 'classes',
            'wildcatSchedule', 'assignmentTypes', 'standards', 'activityStandards', 'activitySkills', 'stationCheckouts'];
        for (const t of tables) out[t] = [];
        const ids = {};
        const add = (table, rec) => {
            ids[table] = (ids[table] || 0) + 1;
            const row = { id: ids[table], ...rec };
            out[table].push(row);
            return row.id;
        };

        // Four classes, one per period, in four distinct colours: the style guide's four course shades
        // (css/tokens.css), read as #rrggbb as the class form's colour field wants (js/core/constants.js)
        const classDefs = [
            ['Sample Engineering 0', '--course-pe', '1'],
            ['Sample Engineering 1', '--course-e1', '2'],
            ['Sample Engineering 2', '--course-e2', '3'],
            ['Sample Engineering 3', '--course-e3', '4']
        ];
        const classIds = classDefs.map(([name, token, period]) => add('classes', { name, color: courseShadeOptions.value(token), periods: [Number(period)], createdAt: made, updatedAt: made }));
        out.settings.push({ key: 'period-year-map', value: { 1: classIds[0], 2: classIds[1], 3: classIds[2], 4: classIds[3] }, updatedAt: made });
        out.settings.push({ key: 'active-school-year', value: year, updatedAt: made });

        add('teachers', { lastName: 'Sampleton', firstName: 'Pat', email: 'pat.sampleton@example.test', createdAt: made, updatedAt: made });
        add('teachers', { lastName: "O'Fakery", firstName: 'Lee', email: 'lee.ofakery@example.test', createdAt: made, updatedAt: made });

        // Twelve students, three per class
        const names = [
            ['Zoë', 'Exampleton'], ['Liam', "O'Sample"], ['Ana', 'García-Fixture'],
            ['Noah', 'Test & Co'], ['Mía', 'D\u2019Fake'], ['Kai', 'Nguyễn-Demo'],
            ['Ava', '"Quotes" Placeholder'], ['Eli', 'Van der Mock'], ['Sam', 'Ünit'],
            ['Ivy', 'St. Dummy'], ['Leo', 'Faux-Name'], ['Ruth', 'Ñoño']
        ];
        const studentIds = names.map(([firstName, lastName], i) => {
            const classIndex = Math.floor(i / 3);
            const slug = (firstName + '.' + lastName).normalize('NFD').replace(/[^A-Za-z.]/g, '').toLowerCase();
            const id = add('students', {
                firstName, lastName, name: `${firstName} ${lastName}`, email: `${slug}@example.test`,
                classId: classIds[classIndex], status: 'active', anonId: `SAMPLE-${String(i + 1).padStart(2, '0')}`,
                wildcatTeacher: i % 2 ? "O'Fakery" : 'Sampleton', wildcatTeacherEmail: i % 2 ? 'lee.ofakery@example.test' : 'pat.sampleton@example.test',
                createdAt: made, updatedAt: made
            });
            add('enrollments', { studentId: id, period: classDefs[classIndex][2], schoolYear: year, createdAt: made, updatedAt: made });
            return id;
        });
        const studentsOf = c => studentIds.slice(c * 3, c * 3 + 3);

        // Teams: one per class, two members each, with their history
        const teamIds = classIds.map((classId, c) => {
            const teamId = add('teams', { name: `Sample Team ${String.fromCharCode(65 + c)}`, classId, period: classDefs[c][2], createdAt: made, updatedAt: made });
            for (const sid of studentsOf(c).slice(0, 2)) {
                add('teamMembers', { teamId, studentId: sid, createdAt: made, updatedAt: made });
                add('teamHistory', { teamId, studentId: sid, action: 'joined', timestamp: made, createdAt: made, updatedAt: made });
            }
            return teamId;
        });

        // Skills and standards
        const skillIds = ['Sample Measuring', 'Sample Sketching', 'Sample Safety & Tools', 'Sample Teamwork'].map((name, i) =>
            add('skills', { name, category: ['Fabrication', 'Design', 'Safety', 'Collaboration'][i], createdAt: made, updatedAt: made }));
        const standardIds = ['SAMPLE.1', 'SAMPLE.2'].map((code, i) => add('standards', { code, name: `Sample standard ${i + 1}`, description: 'Made-up standard', createdAt: made, updatedAt: made }));
        const typeId = add('assignmentTypes', { classId: classIds[0], name: 'Sample Project', createdAt: made, updatedAt: made });

        // Assignments with checkpoints, one active and one finished per class
        const LEVELS = ['Beginning', 'Developing', 'Proficient', 'Advanced'];
        classIds.forEach((classId, c) => {
            const active = add('activities', {
                name: `Sample Bridge Build ${c}`, classId, startDate: day(-5), endDate: day(9), status: 'active',
                scoringType: 'complete-incomplete', assignmentTypeId: c === 0 ? typeId : undefined, description: 'Made-up assignment for the beta', createdAt: made, updatedAt: made
            });
            const done = add('activities', {
                name: `Sample Safety Quiz ${c}`, classId, startDate: day(-20), endDate: day(-12), status: 'completed',
                scoringType: 'points', maxPoints: 10, createdAt: made, updatedAt: made
            });
            add('activityStandards', { activityId: active, standardId: standardIds[c % 2], createdAt: made, updatedAt: made });
            for (const sk of skillIds.slice(0, 2)) add('activitySkills', { activityId: active, skillId: sk, createdAt: made, updatedAt: made });
            const cps = [1, 2, 3].map(n => add('checkpoints', {
                activityId: active, number: n, title: `Sample Checkpoint ${n}`, suggestedDate: day(-5 + n * 4),
                lookFor: 'Made-up look-for', skillsAssessable: [skillIds[0]], createdAt: made, updatedAt: made
            }));
            studentsOf(c).forEach((sid, i) => {
                if (i < 2) add('checkpointCompletions', { checkpointId: cps[0], studentId: sid, completed: true, completedAt: at(-2), pacing: 'on-time', createdAt: at(-2), updatedAt: at(-2) });
                add('submissions', { activityId: done, studentId: sid, status: 'graded', score: 6 + i, submittedAt: at(-13), gradedAt: at(-12), feedback: 'Sample feedback', createdAt: at(-13), updatedAt: at(-12) });
                add('submissions', { activityId: active, studentId: sid, status: i === 0 ? 'submitted' : 'in-progress', submittedAt: at(-1), createdAt: at(-1), updatedAt: at(-1) });
            });
        });

        // Skills at every level, with the observations behind them
        studentIds.forEach((sid, i) => {
            const level = LEVELS[i % 4];
            add('skillLevels', { studentId: sid, skillId: skillIds[i % skillIds.length], level, createdAt: at(-3), updatedAt: at(-3) });
            add('skillObservations', { studentId: sid, skillId: skillIds[i % skillIds.length], activityId: 1, checkpointId: null, rating: level, originalRating: level, evidenceType: 'observation', createdAt: at(-3, 13 + (i % 4)), updatedAt: at(-3, 13 + (i % 4)) });
        });

        // Inventory, checkouts and certifications
        const saw = add('inventory', { name: 'Sample Band Saw', category: 'tools', quantity: 1, threshold: 0, createdAt: made, updatedAt: made });
        const drill = add('inventory', { name: "Sample Drill Press (O'Brand)", category: 'tools', quantity: 2, threshold: 1, createdAt: made, updatedAt: made });
        add('inventory', { name: 'Sample Sandpaper, 120 grit', category: 'consumables', quantity: 3, threshold: 10, createdAt: made, updatedAt: made });
        add('checkouts', { itemId: drill, studentId: studentIds[0], checkedOutAt: at(-1), returnedAt: null, createdAt: at(-1), updatedAt: at(-1) });
        add('checkouts', { itemId: drill, studentId: studentIds[4], checkedOutAt: at(-6), returnedAt: at(-6, 16), createdAt: at(-6), updatedAt: at(-6, 16) });
        studentIds.slice(0, 6).forEach((sid, i) => add('certifications', { studentId: sid, toolId: i % 2 ? drill : saw, certifiedAt: at(-10), createdAt: at(-10), updatedAt: at(-10) }));
        add('stationCheckouts', { date: day(-1), period: '1', teamId: teamIds[0], status: 'returned', notes: 'Sample station', createdAt: at(-1), updatedAt: at(-1) });

        // Calendar events, tasks, notes
        add('events', { title: 'Sample Field Trip', date: day(3), category: 'general', description: 'Made-up event', createdAt: made, updatedAt: made });
        add('events', { title: 'Sample Early Release', date: day(7), category: 'general', description: '', createdAt: made, updatedAt: made });
        add('tasks', { description: 'Sample: order more sandpaper', dueDate: day(2), status: 'pending', priority: 'high', type: 'manual', createdAt: made, updatedAt: made });
        add('tasks', { description: 'Sample: grade the safety quiz', dueDate: day(-1), status: 'completed', priority: 'medium', type: 'manual', createdAt: made, updatedAt: made });
        add('notes', { entityType: 'student', entityId: studentIds[1], content: 'Sample note: likes the band saw', createdAt: made, updatedAt: made });
        add('notes', { entityType: 'activity', entityId: 1, content: 'Sample shop note', createdAt: made, updatedAt: made });
        add('wildcatSchedule', { studentId: studentIds[2], targetDate: day(1), status: 'pending', createdAt: made, updatedAt: made });

        // Attendance: the last three school days, every student, with one absence and one late each day
        for (const offset of [-3, -2, -1]) {
            studentIds.forEach((sid, i) => {
                const c = Math.floor(i / 3);
                const status = i === ((offset + 3) % 12) ? 'absent' : i === ((offset + 6) % 12) ? 'late' : 'present';
                add('attendance', { studentId: sid, date: day(offset), period: classDefs[c][2], status, lateTime: status === 'late' ? at(offset) : null, createdAt: at(offset), updatedAt: at(offset) });
            });
        }

        out.schemaVersion = null;   // set by the caller (the database version of the app that loads it)
        out.appVersion = '1.0';
        out.exportDate = at(0, 12);
        out.exportDevice = 'Sample data (made up)';
        out.webhooks = {};
        return out;
    }
};
