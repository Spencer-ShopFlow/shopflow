// ============================================
// ShopFlow smoke tests (fake data only)
// Run:  node tests/smoke.mjs            (all tests)
//       node tests/smoke.mjs attendance (only tests whose name contains "attendance")
// ============================================

import { run, openApp, seedFakeData, assert, WebhookStub, waitForStartup, startServer } from './harness.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as smFixture from './fixtures/skillsMigrationFixture.mjs';

// The Hub payload builder as Full Edit had it before hubSync.js (main, 1 Oct), for a byte comparison
const OLD_HUB_BUILD = `async function (activityId, token, details) {
    const activity = await db.activities.get(activityId);
    // Load checkpoints
    const checkpoints = await db.checkpoints.where('activityId').equals(activityId).toArray();
    checkpoints.sort((a, b) => a.number - b.number);

    // Load students for this class (same pattern as activityDetail)
    const periodMap = await db.settings.get('period-year-map');
    const classPeriodsMap = periodMap?.value || {};
    const periodsForClass = Object.entries(classPeriodsMap)
        .filter(([period, classId]) => parseInt(classId) === activity.classId)
        .map(([period]) => period);

    const activeYear = await getActiveSchoolYear();
    const allEnrollments = await db.enrollments.toArray();
    const enrolledStudentIds = new Set(
        allEnrollments
            .filter(e => periodsForClass.includes(String(e.period)) && (!e.schoolYear || e.schoolYear === activeYear))
            .map(e => e.studentId)
    );

    const allStudents = excludeDeleted(await db.students.toArray())
        .filter(s => (s.status || 'active') === 'active' && (s.classId === activity.classId || enrolledStudentIds.has(s.id)))
        .sort(sortByStudentName);

    // Load teams and team members
    const allTeams = excludeDeleted(await db.teams.toArray()).filter(t => t.classId === activity.classId);
    const allTeamMembers = await db.teamMembers.toArray();

    // Build team lookup: studentId → teamName
    const studentTeamMap = {};
    allTeams.forEach(team => {
        const members = allTeamMembers.filter(tm => tm.teamId === team.id);
        members.forEach(m => { studentTeamMap[m.studentId] = team.name; });
    });

    // Load submissions
    const allSubmissions = await db.submissions.where('activityId').equals(activityId).toArray();
    const subByStudent = {};
    allSubmissions.forEach(s => { subByStudent[s.studentId] = s; });

    // Load checkpoint completions
    const checkpointIds = checkpoints.map(cp => cp.id);
    const allCompletions = await db.checkpointCompletions.toArray();
    const relevantCompletions = allCompletions.filter(c => checkpointIds.includes(c.checkpointId));

    // Build completion lookup: checkpointId-studentId → completion
    const compLookup = {};
    relevantCompletions.forEach(c => { compLookup[c.checkpointId + '-' + c.studentId] = c; });

    // Assemble student rows
    const studentRows = allStudents.map(s => {
        const first = (s.firstName || '').trim();
        const last = (s.lastName || '').trim();
        const dName = last ? first + ' ' + last.charAt(0) + '.' : first || 'Unknown';

        const sub = subByStudent[s.id];
        const submissionStatus = sub ? (sub.status || 'submitted') : 'missing';
        const graded = sub ? sub.status === 'graded' : false;

        const cpCompletions = checkpoints.map(cp => {
            const comp = compLookup[cp.id + '-' + s.id];
            return {
                completed: comp ? !!comp.completed : false,
                completedAt: comp ? comp.completedAt || comp.createdAt : null
            };
        });

        const completedCount = cpCompletions.filter(c => c.completed).length;
        const cpPercent = checkpoints.length > 0 ? Math.round((completedCount / checkpoints.length) * 100) : 0;

        return {
            displayName: dName,
            teamName: studentTeamMap[s.id] || '',
            submissionStatus,
            graded,
            checkpointCompletions: cpCompletions,
            cpPercentComplete: cpPercent
        };
    });

    // Look up inventory locations for tools and materials
    const allInventory = await db.inventory.toArray();
    const inventoryByName = {};
    allInventory.forEach(item => {
        inventoryByName[item.name.toLowerCase().trim()] = item.location || 'Unknown';
    });

    const toolsWithLocation = (activity.requiredTools || []).map(t => ({
        name: t.name || '',
        quantity: t.quantity || '',
        location: inventoryByName[(t.name || '').toLowerCase().trim()] || 'Unknown'
    }));

    const materialsWithLocation = (activity.requiredMaterials || []).map(m => ({
        name: m.name || '',
        quantity: m.quantity || '',
        location: inventoryByName[(m.name || '').toLowerCase().trim()] || 'Unknown'
    }));

    // Construct Classroom URL from classroomLinks
    let classroomUrl = '';
    if (activity.classroomLinks) {
        const entries = Object.entries(activity.classroomLinks);
        if (entries.length > 0) {
            const [courseId, cwId] = entries[0];
            if (courseId && cwId && cwId !== 'PENDING_CREATE') {
                classroomUrl = 'https://classroom.google.com/c/' + courseId + '/a/' + cwId + '/details';
            }
        }
    }

    // Assemble payload
    const payload = {
        action: 'sync_to_hub_sheet',
        token,
        activities: [{
            name: activity.name,
            classroomUrl: classroomUrl,
            title: activity.name,
            description: activity.description || '',
            studentGuideText: activity.studentGuideText || '',
            startDate: activity.startDate || '',
            endDate: activity.endDate || '',
            dueDate: activity.endDate || '',
            scoringType: activity.scoringType || '',
            formUrl: activity.formUrl || '',
            resourceLinks: activity.resourceLinks || [],
            // Activity Guide fields
            unit: activity.unit || '',
            lesson: activity.lesson || '',
            activityType: activity.activityType || '',
            phase: activity.phase || '',
            scaffoldingLevel: activity.scaffoldingLevel || '',
            classPeriods: activity.classPeriods || '',
            learningGoals: activity.learningGoals || [],
            fusionGoals: activity.fusionGoals || [],
            requiredTools: toolsWithLocation,
            requiredMaterials: materialsWithLocation,
            slidesUrl: activity.slidesUrl || '',
            instructionSteps: activity.instructionSteps || [],
            getReadyTime: activity.getReadyTime || '',
            getReadyTasks: activity.getReadyTasks || [],
            getReadyRoleTasks: activity.getReadyRoleTasks || '',
            conclusionQuestions: activity.conclusionQuestions || [],
            conclusionSubmissionMethod: activity.conclusionSubmissionMethod || '',
            assessmentQuestions: activity.assessmentQuestions || [],
            documentationChecklist: activity.documentationChecklist || [],
            appendixItems: activity.appendixItems || [],
            // Contract Brief (student-facing)
            contractCode: activity.contractCode || '',
            contractBrief: activity.contractBrief || {},
            certificationsRequired: activity.certificationsRequired || [],
            certificationsAvailable: activity.certificationsAvailable || [],
            portfolioPrompts: activity.portfolioPrompts || [],
            checkpoints: checkpoints.map(cp => ({
                number: cp.number,
                title: cp.title || '',
                description: cp.description || '',
                suggestedDate: cp.suggestedDate || '',
                milestone: cp.milestone || '',
                afterStep: (cp.afterStep === 0 || cp.afterStep) ? cp.afterStep : null,
                questions: cp.questions || []
            })),
            students: studentRows
        }]
    };

    if (!details) payload.activities[0].classroomUrl = payload.activities[0].classroomUrl.replace('/details', '');
    return payload;
}`;

// Loads a skills-migration fixture into the app's database (fake data only)
async function seedMigrationFixture(page, data) {
    await page.evaluate(async d => {
        const tables = ['skills', 'skillObservations', 'skillLevels', 'activities', 'activitySkills', 'checkpoints', 'settings', 'students', 'classes'];
        await db.transaction('rw', tables.map(t => db.table(t)), async () => {
            for (const t of tables) { await db.table(t).clear(); if (d[t] && d[t].length) await db.table(t).bulkAdd(d[t]); }
        });
    }, data);
}
// A plan's numbers, without its Maps (they don't cross into the test)
const PLAN_SUMMARY = `(p => ({ refusals: p.refusals, warnings: p.warnings, stats: p.stats, expected: p.expected, folded: p.folded,
    ratingsPerTarget: p.ratingsPerTarget, newSkills: p.newSkills.map(s => ({ id: s.id, name: s.name })),
    placeholders: p.placeholders.map(x => ({ skillId: x.skillId, kind: x.migration.kind, from: x.migration.fromSkillId, createdAt: x.createdAt, rating: x.rating })) }))`;

// Polls until a table holds n records. (page.waitForFunction treats a returned promise as
// "true" at once, so it can't wait on a Dexie count.)
async function waitForCount(page, table, n, timeout = 10000) {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
        last = await page.evaluate(t => db.table(t).count(), table).catch(() => undefined);
        if (last === n) return;
        await page.waitForTimeout(100);
    }
    throw new Error(`${table}: expected ${n} records, found ${last}`);
}
// Writes a small JSON file for an import test and returns its path (fake data only).
const tempJson = (name, obj) => { const p = path.join(os.tmpdir(), `shopflow-test-${process.pid}-${name}.json`); fs.writeFileSync(p, JSON.stringify(obj)); return p; };

const PAGES = ['dashboard', 'students', 'teams', 'activities', 'inventory', 'calendar', 'tasks', 'progress', 'skills', 'settings'];

// Page errors that come from our own test stubs, not from the app.
const IGNORED = [/phosphor/i];
const real = errs => errs.filter(e => !IGNORED.some(r => r.test(e)));

// The local (New York) date of an ISO time, as the app shows it (i295)
const formatDateLocal = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

// ── P20 (identity) test helpers: two devices, the cutover, the re-seed, sync files ──
const identity_carries = t => !['settings', 'activityLog'].includes(t);
const p20Helpers = {
    // This page becomes "the iPad" for the sync (its files and _unresolved markers say iPad)
    asIPad: page => page.evaluate(() => { window.syncThisDevice = () => 'iPad'; }),
    // The cutover tool's Run on this page (sync off, a fresh export recorded first)
    cutover: page => page.evaluate(async () => {
        localStorage.setItem('drive-sync-enabled', 'false');
        await db.settings.put({ key: 'last-manual-export', value: new Date().toISOString() });
        const r = await identityMigration.run();
        if (!r.ok) throw new Error('cutover failed: ' + JSON.stringify(r));
        return r;
    }),
    // What Export JSON writes (before encryption)
    exportFile: page => page.evaluate(async () => JSON.parse(JSON.stringify(await pages.settings.buildExportData()))),
    // The re-seed: the real Replace All (Import JSON → Replace All), without the page reload after it
    reseed: (page, f) => page.evaluate(async f => {
        const st = window.setTimeout;
        window.setTimeout = (fn, ms, ...a) => (ms === 1200 && /reload/.test(String(fn))) ? 0 : st(fn, ms, ...a);
        pages.settings._importStaged = f;
        await pages.settings.executeImport('replace');
        window.setTimeout = st;
    }, f),
    syncFile: page => page.evaluate(async () => JSON.parse(JSON.stringify(await driveSync.buildSyncFile()))),
    pull: (page, f) => page.evaluate(f => driveSync.applyPulledData(f, new Date().toISOString()), f),
    counts: page => page.evaluate(async () => {
        const out = {};
        for (const t of db.tables) if (!['activityLog', 'alerts'].includes(t.name)) out[t.name] = await t.count();
        return out;
    }),
    // The "Cutover…" students and what points at them, by name (ids differ between the devices)
    describe: page => page.evaluate(async () => {
        const S = x => String(x);
        const byId = rows => new Map(rows.map(r => [S(r.id), r]));
        const [students, teams, acts, cps, inv, cos] = await Promise.all([db.students, db.teams, db.activities, db.checkpoints, db.inventory, db.checkouts].map(t => t.toArray()));
        const T = byId(teams), A = byId(acts), C = byId(cps), I = byId(inv), CO = byId(cos);
        const [enr, tm, cc, notes, tasks, att] = await Promise.all([db.enrollments, db.teamMembers, db.checkpointCompletions, db.notes, db.tasks, db.attendance].map(t => t.toArray()));
        const out = { students: {} };
        for (const s of students.filter(s => /^Cutover/.test(s.lastName || ''))) {
            const sid = S(s.id);
            out.students[s.lastName] = {
                enrollments: enr.filter(e => S(e.studentId) === sid).length,
                teams: tm.filter(m => S(m.studentId) === sid).map(m => (T.get(S(m.teamId)) || {}).name || '?'),
                completions: cc.filter(c => S(c.studentId) === sid).map(c => { const cp = C.get(S(c.checkpointId)) || {}; return (cp.title || '?') + '@' + ((A.get(S(cp.activityId)) || {}).name || '?'); }),
                notes: notes.filter(n => ['student', 'checkpoint-observation'].includes(n.entityType) && S(n.entityId) === sid)
                    .map(n => n.entityType === 'checkpoint-observation' ? n.content + '@' + ((C.get(S(n.checkpointId)) || {}).title || '?') : n.content),
                checkouts: cos.filter(c => S(c.studentId) === sid).map(c => (I.get(S(c.itemId)) || {}).name || '?'),
                tasks: tasks.filter(t => t.linkedEntityType === 'student' && S(t.linkedEntityId) === sid)
                    .map(t => { const m = /^overdue-co-(\d+)$/.exec(t.autoKey || ''); const co = m && CO.get(m[1]); return t.description + '→' + (co ? ((I.get(S(co.itemId)) || {}).name || '?') : '?'); }),
                attendance: att.filter(a => S(a.studentId) === sid && a.date === '2026-11-25').length
            };
        }
        out.unresolved = await identity.unresolvedCount();
        out.anonDupes = (await identity.standingCounts()).anonIds;
        out.masteryKeys = (await db.settings.toArray()).filter(r => /^mastery-mode-/.test(r.key)).map(r => r.key);
        return out;
    })
};

const tests = [
    {
        name: 'boot: the app opens with an empty database and no script errors',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const visible = await page.isVisible('#page-dashboard');
            assert(visible, 'dashboard is not visible after boot');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'navigation: every sidebar page renders with fake data and no script errors',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            for (const p of PAGES) {
                await page.evaluate(pg => router.navigate(pg), p);
                await page.waitForTimeout(250);
                assert(await page.isVisible(`#page-${p}`), `page ${p} not visible`);
            }
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'import: the fake roster loads through Settings → Import JSON → Replace All',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await page.evaluate(() => router.navigate('settings'));
            await page.setInputFiles('#import-file-input', new URL('./fixtures/fake-roster.json', import.meta.url).pathname);
            await page.waitForSelector('#import-replace-btn', { state: 'visible' });
            await page.click('#import-replace-btn');
            await waitForCount(page, 'students', 20).catch(() => {});
            const n = await page.evaluate(() => db.students.count());
            assert(n === 20, `expected 20 fake students after import, found ${n}`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'sync: two fake devices exchange data through the stubbed Drive webhook',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const a = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(a.page);
            await a.page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            assert(stub.callsFor('save_to_drive').length >= 1, 'device A did not upload');
            // Device B pretends to be the iPad by pulling the "PC" file.
            const b = await openApp(browser, base, { stub, localStorageInit: ls });
            await b.page.evaluate(() => {
                Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' });
            });
            await b.page.evaluate(async () => { await driveSyncPull.checkOnLoad(); if (driveSyncPull.applyPending) await driveSyncPull.applyPending(); });
            await b.page.waitForTimeout(500);
            const count = await b.page.evaluate(() => db.students.count());
            assert(stub.callsFor('load_from_drive').length >= 1, 'device B did not download');
            assert(count === 4, `device B has ${count} students after sync, expected 4`);
            await a.context.close(); await b.context.close();
        }
    },
    {
        name: 'sync (i239): uploads are base64, well under the old size; old copies still read; exports keep the old form; a newer form is named, not blamed on the password',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(pc.page);
            // Pad the fake data so the size comparison means something (a few hundred KB of text)
            await pc.page.evaluate(async () => {
                const rows = [];
                for (let i = 0; i < 400; i++) rows.push({ content: 'Padding note ' + i + ' '.padEnd(400, 'x'), createdAt: new Date(1.75e12 + i * 60000).toISOString() });
                await db.notes.bulkAdd(rows);
            });
            await pc.page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            const up = stub.callsFor('save_to_drive');
            assert(up.length === 1, `expected one upload, saw ${up.length}`);
            const pkg = JSON.parse(up[0].body.encryptedData);
            assert(pkg.isEncrypted === true && pkg.encoding === 'base64' && typeof pkg.data === 'string' && typeof pkg.salt === 'string' && typeof pkg.iv === 'string',
                'the upload is not in the base64 form: ' + JSON.stringify(Object.keys(pkg)) + ' data is ' + (Array.isArray(pkg.data) ? 'a list' : typeof pkg.data));
            const rawBytes = await pc.page.evaluate(async () => new Blob([JSON.stringify(await driveSync.buildSyncFile())]).size);
            const ratio = up[0].body.encryptedData.length / rawBytes;
            assert(ratio < 1.5, `the upload is ${ratio.toFixed(2)} times the data (the old form is about 3.6; base64 is about 1.33)`);

            // Upload only sends the same form
            await pc.page.evaluate(() => localStorage.setItem('drive-sync-enabled', 'false'));
            const r = await pc.page.evaluate(() => { window.confirm = () => true; return driveSyncUploadOnly(); });
            const up2 = stub.callsFor('save_to_drive');
            assert(r === 'uploaded' && up2.length === 2 && JSON.parse(up2[1].body.encryptedData).encoding === 'base64', `upload only: ${r}, form ${up2[1] && JSON.parse(up2[1].body.encryptedData).encoding}`);
            await pc.page.evaluate(() => localStorage.setItem('drive-sync-enabled', 'true'));

            // The "iPad" downloads the new form and merges it
            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await ipad.page.evaluate(async () => { await driveSyncPull.checkOnLoad(); if (driveSyncPull.applyPending) await driveSyncPull.applyPending(); });
            await ipad.page.waitForTimeout(500);
            const got = await ipad.page.evaluate(() => db.students.count());
            assert(got === 4, `the iPad has ${got} students after downloading the base64 copy, expected 4`);

            // The old form (every Drive copy and export made before this release) still reads
            const old = await pc.page.evaluate(async () => {
                const text = await secureStorage.encrypt(JSON.stringify(await driveSync.buildSyncFile()), 'test-sync-pass');
                const back = JSON.parse(await secureStorage.decrypt(text, 'test-sync-pass'));
                return { isList: Array.isArray(JSON.parse(text).data), encoding: JSON.parse(text).encoding, students: back.students.length };
            });
            assert(old.isList && old.encoding === undefined && old.students === 4, 'old form: ' + JSON.stringify(old));

            // Export JSON still writes the old form (it calls encrypt without { compact: true })
            const settingsSrc = await pc.page.evaluate(async () => (await fetch('js/pages/settings.js')).text());
            const exportCalls = settingsSrc.match(/secureStorage\.encrypt\([^)]*\)/g) || [];
            assert(exportCalls.length === 1 && !/compact/.test(exportCalls[0]), 'Export JSON encrypt calls: ' + exportCalls.join(' | '));

            // A form from a newer ShopFlow: Look and the download say so, and nothing changes
            stub.driveFiles.PC = { ...stub.driveFiles.PC, encryptedData: JSON.stringify({ isEncrypted: true, encoding: 'some-future-form', data: 'AAAA' }), timestamp: new Date(Date.now() + 60000).toISOString() };
            await ipad.page.evaluate(() => router.navigate('settings'));
            const look = await ipad.page.evaluate(() => driveSyncLook.run());
            assert(/newer ShopFlow/.test(look) && /Nothing was changed/.test(look), 'Look on a newer form: ' + look);
            const toasts = [];
            await ipad.page.exposeFunction('recordToast', t => toasts.push(t));
            await ipad.page.evaluate(() => { const orig = ui.showToast; ui.showToast = function (m, ...rest) { window.recordToast(String(m)); return orig.call(this, m, ...rest); }; });
            const pulled = await ipad.page.evaluate(() => driveSyncPull.checkOnLoad());
            const after = await ipad.page.evaluate(async () => ({ students: await db.students.count(), pending: !!driveSync._pendingMerge }));
            assert(pulled === 'failed' && after.students === 4 && !after.pending, `newer form download: ${pulled}, ${after.students} students, pending ${after.pending}`);
            assert(toasts.some(t => /newer ShopFlow/.test(t)) && !toasts.some(t => /sync password/.test(t)), 'toasts: ' + toasts.join(' | '));

            assert(real(pc.errors).length === 0 && real(ipad.errors).length === 0, 'page errors: ' + real(pc.errors).concat(real(ipad.errors)).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'detail pages: opening a student or team shows that record, with no errors (0-06)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const rejections = [];
            page.on('console', m => { if (/Uncaught|unhandled/i.test(m.text())) rejections.push(m.text()); });
            for (const [i, sid] of ids.studentIds.entries()) {
                await page.evaluate(id => viewStudent(id), sid);
                await page.waitForTimeout(300);
                const header = await page.textContent('#student-detail-header');
                const expected = ['Tester', "O'Brien", 'Sample', 'Fixture'][i];
                assert(header.includes(expected), `student page for id ${sid} shows the wrong student`);
            }
            // The way a dashboard alert opens a student: navigate with an id only
            await page.evaluate(id => router.navigate('student-detail', id), ids.studentIds[2]);
            await page.waitForTimeout(300);
            assert((await page.textContent('#student-detail-header')).includes('Sample'), 'alert-style navigation shows the wrong student');
            await page.evaluate(id => router.navigate('team-detail', id), ids.teamId);
            await page.waitForTimeout(300);
            assert((await page.textContent('#team-detail-title')).includes('Test Team A'), 'team page shows the wrong team');
            assert(real(errors).length === 0 && rejections.length === 0, 'errors: ' + [...real(errors), ...rejections].join(' | '));
            await context.close();
        }
    },
    {
        name: 'student Edit button opens the edit form for that student (0-06)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            await page.evaluate(id => viewStudent(id), ids.studentIds[0]);
            await page.waitForTimeout(300);
            await page.click('#student-detail-header button:has-text("Edit")');
            await page.waitForTimeout(300);
            assert(await page.isVisible('#modal-student'), 'edit form did not open');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'phone width: the menu button opens the sidebar and the overlay closes it (0-06)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await page.setViewportSize({ width: 390, height: 800 });
            await page.waitForTimeout(200);
            assert(await page.isVisible('#sidebar-toggle'), 'menu button is not visible on a phone-width screen');
            await page.click('#sidebar-toggle');
            assert(await page.evaluate(() => document.getElementById('sidebar').classList.contains('sidebar--open')), 'sidebar did not open');
            await page.evaluate(() => document.getElementById('sidebar-overlay').click());
            assert(!(await page.evaluate(() => document.getElementById('sidebar').classList.contains('sidebar--open'))), 'overlay did not close the sidebar');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i416 (b050): clicking a dashboard alert for a student shows that student, not the one opened before',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            // Open one student first, so a stale page would show the wrong name
            await page.evaluate(id => viewStudent(id), ids.studentIds[0]);
            await page.waitForTimeout(400);
            assert((await page.textContent('#student-detail-header')).includes('Tester'), 'first student did not open');
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(400);
            const clicked = await page.evaluate(async sid => {
                await db.alerts.clear();
                await db.alerts.add({ alertKey: 'fake-i416', type: 'overdue', title: 'Fake alert for a student', detail: 'fake', linkedEntityType: 'student', linkedEntityId: sid, createdAt: new Date().toISOString() });
                await pages.dashboard.loadAlerts();
                const row = [...document.querySelectorAll('#dashboard-alerts-accordion button.alert-row')].find(b => b.textContent.includes('Fake alert for a student'));
                if (!row) return false;
                const d = row.closest('details'); if (d) d.open = true;
                row.click();
                return true;
            }, ids.studentIds[2]);
            assert(clicked, 'the alert row was not drawn as a button');
            await page.waitForTimeout(400);
            assert(await page.isVisible('#page-student-detail'), 'the student page did not open');
            const header = await page.textContent('#student-detail-header');
            assert(header.includes('Sample') && !header.includes('Tester'), 'alert opened the wrong student: ' + header.trim().slice(0, 80));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i416 (b049): at phone width the menu button sits outside the hidden sidebar, is at least 44 px, and a menu link opens its page',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await page.setViewportSize({ width: 390, height: 800 });
            await page.waitForTimeout(200);
            const r = await page.evaluate(() => {
                const t = document.getElementById('sidebar-toggle'), sb = document.getElementById('sidebar');
                const box = t.getBoundingClientRect();
                return { inside: sb.contains(t), sidebarHidden: getComputedStyle(sb).display === 'none', w: box.width, h: box.height };
            });
            assert(!r.inside, 'the menu button is inside the sidebar');
            assert(r.sidebarHidden, 'the sidebar should start hidden at phone width');
            assert(r.w >= 44 && r.h >= 44, 'menu button smaller than 44 px: ' + r.w + 'x' + r.h);
            await page.click('#sidebar-toggle');
            await page.waitForTimeout(150);
            assert(await page.isVisible('#sidebar a[data-page="students"]'), 'menu links are not visible after opening');
            await page.click('#sidebar a[data-page="students"]');
            await page.waitForTimeout(300);
            assert(await page.isVisible('#page-students'), 'the Students link did not open the Students page');
            assert(!(await page.evaluate(() => document.getElementById('sidebar').classList.contains('sidebar--open'))), 'the menu stayed open after choosing a page');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'wildcat absence: the webhook call is a simple request with no JSON Content-Type header (0-07)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            await page.evaluate(() => router.navigate('attendance'));
            await page.waitForTimeout(300);
            await page.evaluate(async sid => {
                document.getElementById('attendance-period').value = 'wildcat';
                document.getElementById('attendance-date').value = getTodayString();
                pages.attendance.pendingChanges = { [String(sid)]: 'absent' };
                await pages.attendance.saveAttendance();
            }, ids.studentIds[0]);
            await page.waitForTimeout(500);
            const calls = stub.calls.filter(c => ['queue_absence', 'send_immediate'].includes(c.action));
            assert(calls.length === 1, `expected 1 absence call, got ${calls.length}`);
            assert(!/application\/json/i.test(calls[0].contentType), `absence call sent Content-Type ${calls[0].contentType}`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "permanent delete works for a name with an apostrophe (O'Brien) (0-07)",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const obrien = ids.studentIds[1];
            await page.evaluate(async id => { await db.students.update(id, { deletedAt: new Date().toISOString() }); }, obrien);
            await page.evaluate(() => router.navigate('settings'));
            await page.waitForTimeout(300);
            await page.click('button.tab-btn:has-text("Deleted Items")');
            await page.waitForTimeout(500);
            const buttons = await page.$$(`#settings-tab-deleted button:has-text("Permanently Delete")`);
            assert(buttons.length >= 1, 'no Permanently Delete button shown');
            await buttons[0].click();
            await page.waitForTimeout(500);
            const rec = await page.evaluate(id => db.students.get(id), obrien);
            assert(rec && rec.permanentlyDeleted === true, "O'Brien was not permanently deleted");
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'check submissions: a graded form submission stays graded unless a later response arrives (0-07, D2)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            const t0 = '2026-09-20T13:00:00.000Z';
            const subId = await page.evaluate(async ({ aid, sid, t0 }) => {
                await db.activities.update(aid, { formSpreadsheetId: 'FAKE-SHEET' });
                return db.submissions.add({ activityId: aid, studentId: sid, status: 'graded', score: 0, submittedAt: t0, gradedAt: t0, feedback: 'Good work', createdAt: t0 });
            }, { aid: ids.activityId, sid: ids.studentIds[0], t0 });
            const response = ts => ({ status: 'success', headers: [], submissions: [{ timestamp: ts, email: 'ada@example.test', answers: [{ question: 'Q1', answer: 'A', score: 1, maxPoints: 1 }], totalScore: 1, totalPossible: 1 }] });
            stub.reply('check_form_submissions', response(t0));
            const run = () => page.evaluate(async () => { const b = document.createElement('button'); await pages.dashboard.checkAllFormSubmissions(b); });
            await run(); await run();
            let rec = await page.evaluate(id => db.submissions.get(id), subId);
            assert(rec.status === 'graded' && rec.feedback === 'Good work' && rec.score === 0, `graded work changed by a re-import (status ${rec.status}, score ${rec.score})`);
            stub.reply('check_form_submissions', response('2026-09-25T13:00:00.000Z'));
            await run();
            rec = await page.evaluate(id => db.submissions.get(id), subId);
            assert(rec.status === 'submitted' && rec.attempts && rec.attempts.length === 1, 'a later response did not start a new attempt');
            assert(rec.attempts[0].score === 0, `archived score of 0 became ${rec.attempts[0].score}`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "check submissions: a students' form link (/d/e/) reads the response sheet, and a failure says why (i156)",
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            await page.evaluate(async aid => {
                await db.activities.update(aid, { formSpreadsheetId: 'FAKE-SHEET', formUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSfakePublishedId/viewform' });
                window.__toasts = [];
                const orig = ui.showToast.bind(ui);
                ui.showToast = (m, ...rest) => { window.__toasts.push(String(m)); return orig(m, ...rest); };
            }, ids.activityId);
            stub.reply('check_form_submissions', { status: 'success', headers: [], submissions: [] });
            const runAll = () => page.evaluate(async () => { const b = document.createElement('button'); await pages.dashboard.checkAllFormSubmissions(b); });
            await runAll();
            let calls = stub.callsFor('check_form_submissions');
            assert(calls.length === 1, `expected 1 check, got ${calls.length}`);
            assert(!('formId' in calls[0].body), `a students' link sent formId ${JSON.stringify(calls[0].body.formId)}`);
            assert(calls[0].body.spreadsheetId === 'FAKE-SHEET', 'the response sheet id was not sent');
            // An edit link still sends its editor id.
            await page.evaluate(async aid => { await db.activities.update(aid, { formUrl: 'https://docs.google.com/forms/d/1AbCfakeEditId_9/edit' }); }, ids.activityId);
            await runAll();
            calls = stub.callsFor('check_form_submissions');
            assert(calls[1].body.formId === '1AbCfakeEditId_9', `edit link sent formId ${calls[1].body.formId}`);
            // A refusal from the script is shown in plain words, on the dashboard and on the activity page.
            stub.reply('check_form_submissions', { status: 'error', message: "This form isn't one of yours, so the script won't read it." });
            await runAll();
            let toasts = await page.evaluate(() => window.__toasts);
            assert(toasts.some(t => /1 assignment failed \(.*isn't one of yours/.test(t)), 'dashboard summary did not say why: ' + toasts.slice(-1)[0]);
            await page.evaluate(async aid => { state.selectedActivity = aid; await pages.activityDetail.checkFormSubmissions(); }, ids.activityId);
            toasts = await page.evaluate(() => window.__toasts);
            assert(/^Couldn't check form submissions: This form isn't one of yours/.test(toasts.slice(-1)[0]), 'activity page did not say why: ' + toasts.slice(-1)[0]);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'wildcat save: a double tap gives 1 row and 1 email; saving again sends nothing (2-05, FF12 X1)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            stub.delay('queue_absence', 400); stub.delay('send_immediate', 400);
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            page.on('dialog', d => d.accept());
            const ids = await seedFakeData(page);
            const sid = String(ids.studentIds[0]);
            await page.evaluate(() => router.navigate('attendance'));
            await page.waitForTimeout(300);
            await page.evaluate(async sid => {
                document.getElementById('attendance-period').value = 'wildcat';
                document.getElementById('attendance-date').value = getTodayString();
                pages.attendance.pendingChanges = { [sid]: 'absent' };
                await Promise.all([pages.attendance.saveAttendance(), pages.attendance.saveAttendance()]);
            }, sid);
            await page.waitForTimeout(800);
            const rows = () => page.evaluate(sid => db.attendance.filter(r => r.studentId === sid && r.date === getTodayString() && r.period === 'wildcat').count(), sid);
            const emails = () => stub.calls.filter(c => ['queue_absence', 'send_immediate'].includes(c.action)).length;
            assert(await rows() === 1, `double tap: expected 1 attendance row, got ${await rows()}`);
            assert(emails() === 1, `double tap: expected 1 absence email call, got ${emails()}`);
            await page.evaluate(async () => {
                document.getElementById('attendance-period').value = 'wildcat';
                await pages.attendance.saveAttendance();
            });
            await page.waitForTimeout(800);
            assert(emails() === 1, `a second save re-sent: ${emails()} absence email calls`);
            const rec = await page.evaluate(sid => db.attendance.filter(r => r.studentId === sid && r.period === 'wildcat').first(), sid);
            assert(['queued', 'sent'].includes(rec.absenceNotified), `absenceNotified is ${rec.absenceNotified}`);
            // Marked present: every save sends cancel_absence (idempotent; covers the other device), never a queue.
            await page.evaluate(async id => { await db.attendance.update(id, { absenceNotified: 'queued' }); }, rec.id);
            await page.evaluate(async sid => {
                document.getElementById('attendance-period').value = 'wildcat';
                pages.attendance.pendingChanges = { [sid]: 'present' };
                await pages.attendance.saveAttendance();
                document.getElementById('attendance-period').value = 'wildcat';
                await pages.attendance.saveAttendance();
            }, sid);
            await page.waitForTimeout(500);
            assert(stub.callsFor('cancel_absence').length === 2, `expected a cancel on each of 2 saves, got ${stub.callsFor('cancel_absence').length}`);
            assert(emails() === 1, `marking present queued or sent again: ${emails()} absence email calls`);
            // The decision table, including records saved before this release (no absenceNotified field).
            const t = await page.evaluate(() => {
                const f = (e, s, today, after) => pages.attendance.wildcatEmailAction(e, s, today, after);
                return [
                    f(null, 'absent', true, false), f(null, 'absent', true, true), f(null, 'absent', false, false),
                    f({ status: 'absent', absenceNotified: 'queued' }, 'absent', true, false),
                    f({ status: 'absent', absenceNotified: null }, 'absent', true, false),
                    f({ status: 'absent' }, 'absent', true, true),
                    f({ status: 'absent' }, 'present', true, false),
                    f({ status: 'absent', absenceNotified: 'sent' }, 'late', true, false),
                    f({ status: 'unmarked' }, 'absent', true, false),
                    f(null, 'present', true, false),
                    f({ status: 'present', absenceNotified: null }, 'unmarked', true, false)
                ];
            });
            const want = ['queue_absence', 'send_immediate', null, null, 'queue_absence', null, 'cancel_absence', null, 'queue_absence', 'cancel_absence', 'cancel_absence'];
            assert(JSON.stringify(t) === JSON.stringify(want), `decision table: ${JSON.stringify(t)}`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'attendance: leaving with unsaved marks asks first; Remove reports a failure (2-05, FF12 X5)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            // The harness answers confirm() with yes; here we choose the answer and count the questions.
            await page.evaluate(() => { window.__answer = false; window.__asked = 0; window.confirm = () => { window.__asked++; return window.__answer; }; });
            await page.evaluate(() => router.navigate('attendance'));
            await page.waitForTimeout(400);
            await page.evaluate(sid => pages.attendance.setStatus(sid, 'absent', true), ids.studentIds[0]);
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(200);
            let onAttendance = await page.evaluate(() => !document.getElementById('page-attendance').classList.contains('hidden'));
            const asked = await page.evaluate(() => window.__asked);
            assert(asked === 1 && onAttendance, `Cancel should keep her on attendance (asked ${asked}, on page ${onAttendance})`);
            assert(await page.evaluate(() => Object.keys(pages.attendance.pendingChanges).length) === 1, 'unsaved mark was lost');
            // Changing the period, answering Cancel, keeps the period and the mark
            const before = await page.evaluate(() => document.getElementById('attendance-period').value);
            await page.evaluate(() => { const s = document.getElementById('attendance-period'); s.value = 'wildcat'; s.dispatchEvent(new Event('change')); });
            await page.waitForTimeout(200);
            assert(await page.evaluate(() => document.getElementById('attendance-period').value) === before, 'period changed although she chose Cancel');
            await page.evaluate(() => { window.__answer = true; });
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(300);
            onAttendance = await page.evaluate(() => !document.getElementById('page-attendance').classList.contains('hidden'));
            assert(!onAttendance, 'OK should leave the page');
            // Remove from the Wildcat list: a failure is reported, not "removed"
            await page.evaluate(async () => {
                window.__toasts = [];
                const orig = ui.showToast.bind(ui);
                ui.showToast = (m, ...r) => { window.__toasts.push(String(m)); return orig(m, ...r); };
                db.wildcatSchedule.filter = () => { throw new Error('fake storage error'); };
                router.navigate('attendance');
                await new Promise(r => setTimeout(r, 300));
                await pages.attendance.removeWildcatStudent('1');
            });
            const toasts = await page.evaluate(() => window.__toasts);
            assert(toasts.some(t => /^Couldn't remove the student/.test(t)) && !toasts.some(t => /removed from Wildcat list/.test(t)), 'toasts: ' + toasts.join(' | '));
            await context.close();
        }
    },
    {
        name: "end class: switching period while absences load shows only the new period's students (2-05, X6)",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const res = await page.evaluate(async ({ classId, sids }) => {
                const today = getTodayString(); const now = new Date().toISOString(); const year = await getActiveSchoolYear();
                await db.settings.put({ key: 'period-year-map', value: { 1: classId, 2: classId } });
                const p2 = await db.students.add({ firstName: 'Zed', lastName: 'Periodtwo', name: 'Zed Periodtwo', email: 'zed@example.test', classId, status: 'active', createdAt: now });
                await db.enrollments.add({ studentId: p2, period: '2', schoolYear: year, createdAt: now });
                for (const sid of sids) await db.attendance.add({ studentId: String(sid), date: today, period: '1', status: 'absent', createdAt: now });
                await db.attendance.add({ studentId: String(p2), date: today, period: '2', status: 'absent', createdAt: now });
                const sel = document.getElementById('end-class-period');
                for (const v of ['1', '2']) if (![...sel.options].some(o => o.value === v)) { const o = document.createElement('option'); o.value = v; o.textContent = v; sel.appendChild(o); }
                sel.value = '1';
                const first = modals.loadEndClassAbsences();
                sel.value = '2';
                const second = modals.loadEndClassAbsences();
                await Promise.all([first, second]);
                const boxes = [...document.querySelectorAll('#end-class-absent-list .absent-email-checkbox')];
                return { n: boxes.length, names: boxes.map(b => b.dataset.studentName) };
            }, { classId: ids.classId, sids: ids.studentIds.slice(0, 3) });
            assert(res.n === 1 && res.names[0] === 'Zed Periodtwo', `expected only the period-2 student, got ${res.n}: ${res.names.join(', ')}`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'wildcat teacher: shown with email, kept when not in the list, and reassigned when deleted (2-05, SEC12)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            page.on('dialog', d => d.accept());
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async sids => {
                const t1 = await db.teachers.add({ lastName: 'Smith', email: 'smith.a@example.test' });
                const t2 = await db.teachers.add({ lastName: 'Smith', email: 'smith.b@example.test' });
                await db.students.update(sids[1], { wildcatTeacher: 'Smith', wildcatTeacherEmail: 'smith.a@example.test' });
                // Student 0 has a teacher who isn't in the list (teacher@example.test from the seed)
                await modals.showEditStudent(sids[0]);
                const sel = document.getElementById('student-wp-teacher');
                const out = { keptUnknown: sel.value, texts: [...sel.options].map(o => o.textContent) };
                ui.hideModal('modal-student');
                // Deleting Smith A offers to move student 1 to Smith B
                await modals.showTeacherManager();
                await modals.deleteTeacher(t1);
                out.panel = !!document.getElementById('teacher-reassign-' + t1);
                if (out.panel) await modals.confirmDeleteTeacher(t1, String(t2));
                const s1 = await db.students.get(sids[1]);
                out.moved = s1.wildcatTeacherEmail;
                out.t1Gone = !(await db.teachers.get(t1));
                return out;
            }, ids.studentIds);
            assert(r.keptUnknown === 'teacher@example.test', `unknown teacher was blanked (value "${r.keptUnknown}")`);
            assert(r.texts.includes('Smith — smith.a@example.test') && r.texts.includes('Smith — smith.b@example.test'), 'two Smiths are not told apart: ' + r.texts.join(' | '));
            assert(r.panel, 'no reassign choice when deleting a teacher who has students');
            assert(r.moved === 'smith.b@example.test' && r.t1Gone, `student not moved (${r.moved}), teacher deleted ${r.t1Gone}`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'hidden skills: retired and merged-away skills are hidden everywhere, with Restore and the delete refusal (P16 C3)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const s = await page.evaluate(async ({ aid, sids, cpId }) => {
                const now = new Date().toISOString(); const M = new Date(Date.now() - 86400000).toISOString();
                const keep = await db.skills.add({ name: 'Fake Kept Skill', category: 'Design', createdAt: now });
                const retired = await db.skills.add({ name: 'Fake Retired Skill', category: 'Design', createdAt: now, retiredAt: M, retiredNote: 'Not in Draft 3 — retired in the skills migration', updatedAt: M });
                const target = await db.skills.add({ name: 'Fake Target Skill', category: 'Design', createdAt: M });
                const merged = await db.skills.add({ name: 'Fake Old Skill', category: 'Design', createdAt: now, deletedAt: M, mergedInto: target, updatedAt: M });
                const empty = await db.skills.add({ name: 'Fake Empty Skill', category: 'Design', createdAt: now });
                await db.skillLevels.add({ studentId: sids[0], skillId: keep, level: 'Proficient', createdAt: now });
                await db.skillLevels.add({ studentId: sids[0], skillId: target, level: 'Developing', createdAt: M });
                await db.skillLevels.add({ studentId: sids[0], skillId: merged, level: 'Developing', createdAt: now, deletedAt: M, mergedInto: target });
                await db.skillLevels.add({ studentId: sids[1], skillId: retired, level: 'Beginning', createdAt: now });
                await db.activitySkills.add({ activityId: aid, skillId: keep });
                await db.activitySkills.add({ activityId: aid, skillId: retired });
                await db.activitySkills.add({ activityId: aid, skillId: merged, deletedAt: M, mergedInto: target });
                await db.checkpoints.update(cpId, { skillsAssessable: [keep, retired, target] });
                return { keep, retired, target, merged, empty };
            }, { aid: ids.activityId, sids: ids.studentIds, cpId: ids.checkpointIds[0] });

            // Library: visible grid, Retired list with Restore, Merged list
            await page.evaluate(() => router.navigate('skills'));
            await page.evaluate(() => pages.skills.renderLibrary());
            const lib = await page.evaluate(() => ({
                grid: [...document.querySelectorAll('#skills-library-grid .card h3')].map(h => h.textContent),
                retired: document.getElementById('skills-retired-list')?.textContent || '',
                merged: document.getElementById('skills-merged-list')?.textContent || ''
            }));
            assert(!lib.grid.includes('Fake Retired Skill') && !lib.grid.includes('Fake Old Skill') && lib.grid.includes('Fake Kept Skill'), 'library grid: ' + lib.grid.join(', '));
            assert(/Retired skills \(1\)/.test(lib.retired) && /Fake Retired Skill/.test(lib.retired), 'retired list: ' + lib.retired);
            assert(/Merged into Draft 3 skills \(1\)/.test(lib.merged) && /Fake Old Skill → Fake Target Skill/.test(lib.merged), 'merged list: ' + lib.merged);

            // Matrix, bulk update, checkpoint preload, Full Edit: visible skills only
            const pickers = await page.evaluate(async ({ aid }) => {
                await pages.skills.renderMatrix();
                const matrix = [...document.querySelectorAll('#skills-matrix th')].map(t => t.textContent);
                await pages.skills.showBulkUpdateModal();
                const bulk = [...document.querySelectorAll('#bulk-skill-select option')].map(o => o.textContent);
                ui.hideModal('modal-bulk-skill');
                const act = await db.activities.get(aid);
                pages.checkpoint.selectedClass = await db.classes.get(act.classId);
                await pages.checkpoint._preloadActivityData(act);
                const preload = pages.checkpoint._preloadedData.skills.map(x => x.name);
                const levels = pages.checkpoint._preloadedData.skillLevels.length;
                return { matrix, bulk, preload, levels };
            }, { aid: ids.activityId });
            for (const [where, list] of [['matrix', pickers.matrix], ['bulk update', pickers.bulk], ['checkpoint', pickers.preload]]) {
                assert(!list.includes('Fake Retired Skill') && !list.includes('Fake Old Skill') && list.includes('Fake Kept Skill'), `${where} shows: ${list.join(', ')}`);
            }
            assert(pickers.levels === 3, `checkpoint preload has ${pickers.levels} levels, expected 3 live ones`);

            await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
            await page.waitForFunction(() => document.querySelectorAll('.fe-skill-cb').length > 0, null, { timeout: 5000 });
            await page.waitForTimeout(300);
            const fe = await page.evaluate(() => [...document.querySelectorAll('.fe-skill-cb')].map(cb => ({ name: cb.parentElement.textContent.trim(), checked: cb.checked })));
            assert(!fe.some(x => /Retired|Old Skill/.test(x.name)), 'Full Edit lists a hidden skill');
            assert(fe.find(x => x.name === 'Fake Kept Skill')?.checked, 'Full Edit lost the live link');
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(800);
            const linksAfter = await page.evaluate(aid => db.activitySkills.where('activityId').equals(aid).toArray(), ids.activityId);
            assert(linksAfter.some(l => l.skillId === s.retired) && linksAfter.some(l => l.skillId === s.merged && l.deletedAt), 'Full Edit save removed links on hidden skills (hidden history)');

            // Student Skills tab: no hidden skill under assessed or not-yet-assessed
            await page.evaluate(sid => router.navigate('student-detail', sid), ids.studentIds[1]);
            await page.waitForTimeout(600);
            const sp = await page.evaluate(() => { const d = pages.studentDetail._data; return d ? d.allSkills.map(x => x.name) : null; });
            assert(sp && !sp.includes('Fake Retired Skill') && !sp.includes('Fake Old Skill'), 'student skills tab uses hidden skills: ' + JSON.stringify(sp));

            // Levels on hidden skills are refused; a skill with data can't be deleted; an empty one can
            const r = await page.evaluate(async ({ sids, retired, keep, empty }) => {
                await pages.skills.saveSkillLevel(sids[2], retired, 'Advanced');
                const refusedLevel = await db.skillLevels.filter(l => l.studentId === sids[2] && l.skillId === retired).count();
                pages.skills.editingSkillId = keep; await pages.skills.deleteSkill();
                const keptStill = !!(await db.skills.get(keep));
                pages.skills.editingSkillId = empty; await pages.skills.deleteSkill();
                const emptyGone = !(await db.skills.get(empty));
                await pages.skills.restoreSkill(retired);
                const restored = await db.skills.get(retired);
                return { refusedLevel, keptStill, emptyGone, restoredVisible: !isSkillHidden(restored), restoredUpdated: restored.updatedAt > new Date(Date.now() - 3600000).toISOString() };
            }, { sids: ids.studentIds, retired: s.retired, keep: s.keep, empty: s.empty });
            assert(r.refusedLevel === 0, 'a level was saved on a retired skill');
            assert(r.keptStill, 'a skill with a level was deleted');
            assert(r.emptyGone, 'an empty skill could not be deleted');
            assert(r.restoredVisible && r.restoredUpdated, 'Restore did not bring the skill back with a newer updatedAt');

            // Contract import: an old name warns and is not linked
            const guide = { contractCode: 'E9-2627-C8', skillsAssessed: [{ skillName: 'Fake Old Skill', checkpoints: [1] }, { skillName: 'Fake Kept Skill', checkpoints: [1] }], checkpoints: [{ number: 1, title: 'Fake CP', skillsAssessable: ['Fake Old Skill'] }] };
            await page.evaluate(() => router.navigate('settings'));
            await page.evaluate(async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); }, guide);
            const warns = await page.$$eval('#import-contract-warnings li', lis => lis.map(li => li.textContent));
            assert(warns.filter(w => /'Fake Old Skill' was merged into 'Fake Target Skill'/.test(w)).length === 2, 'import warnings: ' + warns.join(' | '));
            const imported = await page.evaluate(() => db.activities.where('name').startsWith('E9-2627-C8').first());
            assert(imported && imported.skillsAssessed.length === 1 && imported.skillsAssessed[0].skillName === 'Fake Kept Skill', 'import linked a merged-away skill');

            // Analytics export: one column per visible skill
            const csv = await page.evaluate(async () => { let out = ''; const orig = window.downloadCSV; window.downloadCSV = c => { out = c; }; await pages.settings.exportStudentAnalytics(); window.downloadCSV = orig; return out.split('\n')[0]; });
            assert(/Skill: Fake Kept Skill/.test(csv) && !/Skill: Fake Old Skill/.test(csv), 'analytics header: ' + csv.slice(0, 300));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'sync epoch: a copy from the other side of the migration is refused, and import allows only Replace All (P16 N6)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            // Device A (the "PC"): not migrated; uploads its copy
            const a = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(a.page);
            await a.page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            // Device B (the "iPad"): migrated (has a sync-epoch), different data
            const b = await openApp(browser, base, { stub, localStorageInit: ls });
            await b.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await b.page.evaluate(async () => {
                const now = new Date().toISOString();
                await db.settings.put({ key: 'sync-epoch', value: { id: 'skills-draft3-2026-11', at: now }, createdAt: now, updatedAt: now });
                await db.students.add({ firstName: 'Only', lastName: 'OnB', name: 'Only OnB', status: 'active', createdAt: now });
            });
            const before = await b.page.evaluate(() => db.students.count());
            await b.page.evaluate(() => driveSyncNow());
            await b.page.waitForTimeout(800);
            const after = await b.page.evaluate(() => ({ n: db.students.count(), line: localStorage.getItem('last-sync-now-result'), paused: localStorage.getItem('drive-sync-paused'), ts: localStorage.getItem('last-drive-sync-remote-ts') }));
            const nAfter = await b.page.evaluate(() => db.students.count());
            assert(nAfter === before, `the migrated device merged a pre-migration copy (${before} → ${nAfter} students)`);
            assert(/⛔ Download refused/.test(after.line) && /✅ Uploaded/.test(after.line), 'Sync Now line: ' + after.line);
            assert(/from before the skills migration/.test(after.paused || '') && !after.ts, 'paused message / pull clock: ' + after.paused + ' / ' + after.ts);
            // ...and the other way round: the unmigrated device refuses the migrated copy B just uploaded
            const aBefore = await a.page.evaluate(() => db.students.count());
            const res = await a.page.evaluate(() => driveSyncPull.checkOnLoad());
            const aAfter = await a.page.evaluate(() => db.students.count());
            assert(res === 'refused' && aAfter === aBefore, `unmigrated device: ${res}, ${aBefore} → ${aAfter}`);
            // Data check shows the epoch line and the pause
            await b.page.evaluate(() => pages.settings.renderDataCheck());
            const dc = await b.page.evaluate(() => pages.settings._dataCheckText);
            assert(/Skills migration: done .*\(skills-draft3-2026-11\)/.test(dc) && /Sync paused/.test(dc), 'data check: ' + dc.slice(0, 400));
            await a.page.evaluate(() => pages.settings.renderDataCheck());
            assert(/Skills migration: not done/.test(await a.page.evaluate(() => pages.settings._dataCheckText)), 'unmigrated data check line');
            // Import across the epoch: Merge and Sync Setup Only switched off, Replace All allowed
            const v = await b.page.evaluate(async () => {
                const file = await driveSync.buildSyncFile();
                file.settings = file.settings.filter(r => r.key !== 'sync-epoch');
                return { merge: await pages.settings._validateImport(file, 'merge'), setup: await pages.settings._validateImport(file, 'setup'), replace: await pages.settings._validateImport(file, 'replace') };
            });
            assert(/Only Replace All/.test(v.merge || '') && /Only Replace All/.test(v.setup || '') && v.replace === null, 'import rules: ' + JSON.stringify(v));
            // Same epoch: sync works again and the pause clears
            await a.page.evaluate(async () => { const now = new Date().toISOString(); await db.settings.put({ key: 'sync-epoch', value: { id: 'skills-draft3-2026-11', at: now }, createdAt: now, updatedAt: now }); driveSync._dirty = true; await driveSync.push(); });
            const again = await b.page.evaluate(() => driveSyncPull.checkOnLoad());
            assert(again === 'applied' && !(await b.page.evaluate(() => localStorage.getItem('drive-sync-paused'))), 'same-epoch pull: ' + again);
            assert(real(a.errors).length === 0 && real(b.errors).length === 0, 'page errors: ' + real(a.errors).concat(real(b.errors)).join(' | '));
            await a.context.close(); await b.context.close();
        }
    },
    {
        name: "upload only and look: replace this device's Drive copy with sync off; look at the other copy without changing anything (P16 N4, N5)",
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'false', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(pc.page);
            await pc.page.evaluate(() => router.navigate('settings'));
            await pc.page.evaluate(() => pages.settings.setTab ? pages.settings.setTab('data') : null).catch(() => {});
            const visibleOff = await pc.page.evaluate(() => { driveSync.updateSyncStatusUI(); return document.getElementById('drive-upload-only-btn').style.display !== 'none'; });
            assert(visibleOff, 'Upload only is hidden while sync is off');
            const r1 = await pc.page.evaluate(() => driveSyncUploadOnly());
            const calls = stub.callsFor('save_to_drive');
            assert(r1 === 'uploaded' && calls.length === 1 && calls[0].body.deviceId === 'PC' && stub.callsFor('load_from_drive').length === 0, `upload only: ${r1}, ${calls.length} uploads`);
            const line = await pc.page.evaluate(() => localStorage.getItem('last-upload-only-result'));
            assert(/✅ PC copy replaced · sync-epoch: none/.test(line), 'result line: ' + line);
            assert(!(await pc.page.evaluate(() => localStorage.getItem('last-drive-sync-received'))), 'upload only touched the pull clock');
            // A non-JSON reply says the upload may still have worked, never "failed"
            stub.raw('save_to_drive', '<html>404</html>');
            const r2 = await pc.page.evaluate(() => driveSyncUploadOnly());
            const line2 = await pc.page.evaluate(() => localStorage.getItem('last-upload-only-result'));
            assert(r2 === 'unknown' && /❓ No reply\. The upload may still have worked/.test(line2), 'no-reply line: ' + line2);
            assert(stub.callsFor('save_to_drive').length === 3, 'a lost upload reply is retried once (2-04)');
            delete stub.raws.save_to_drive;
            // With sync on it refuses and uploads nothing
            await pc.page.evaluate(() => localStorage.setItem('drive-sync-enabled', 'true'));
            const r3 = await pc.page.evaluate(() => driveSyncUploadOnly());
            assert(r3 === 'refused' && stub.callsFor('save_to_drive').length === 3, 'upload only ran with sync on');
            const hiddenOn = await pc.page.evaluate(() => { driveSync.updateSyncStatusUI(); return document.getElementById('drive-upload-only-btn').style.display === 'none'; });
            assert(hiddenOn, 'Upload only is shown while sync is on');

            // The "iPad" looks at the PC's copy: counts shown side by side, nothing changes
            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await ipad.page.evaluate(() => router.navigate('settings'));
            const before = await ipad.page.evaluate(() => db.students.count());
            const shown = await ipad.page.evaluate(() => driveSyncLook.run());
            const look = await ipad.page.evaluate(() => ({
                text: driveSyncLook._text,
                students: document.querySelector('#drive-look-result tr[data-table="students"] .drive-look-there')?.textContent,
                mark: document.querySelector('#drive-look-result tr[data-table="students"] .drive-look-mark')?.textContent,
                received: localStorage.getItem('last-drive-sync-received'), pending: !!driveSync._pendingMerge
            }));
            const after = await ipad.page.evaluate(() => db.students.count());
            assert(shown === 'shown' && look.students === '4' && look.mark === '≠', `look: ${shown}, students ${look.students} ${look.mark}`);
            assert(/Sync-epoch: none: from before the skills migration/.test(look.text), 'look text: ' + look.text.slice(0, 300));
            assert(after === before && !look.received && !look.pending, 'Look changed something on this device');
            assert(real(pc.errors).length === 0 && real(ipad.errors).length === 0, 'page errors: ' + real(pc.errors).concat(real(ipad.errors)).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'skills migration: Preview on a Part-B-shaped fixture gives the design numbers; Run matches; Verify ✅ (P16 C5, C7)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedMigrationFixture(page, smFixture.full());
            const p = await page.evaluate(`(async () => { const snap = await skillsMigration.snapshot(); return ${PLAN_SUMMARY}(skillsMigration.plan(snap, '2026-11-05T20:31:00.000Z')); })()`);
            assert(p.refusals.length === 0, 'refusals: ' + p.refusals.join(' | '));
            const e = p.expected;
            assert(e.skills.total === 75 && e.skills.deleted === 26, `skills ${JSON.stringify(e.skills)}`);
            assert(e.skillObservations.total === 322, `ratings ${JSON.stringify(e.skillObservations)}`);
            assert(e.skillLevels.total === 229 && e.skillLevels.deleted === 55, `levels ${JSON.stringify(e.skillLevels)}`);
            assert(e.activitySkills.total === 172 && e.activitySkills.deleted === 16, `links ${JSON.stringify(e.activitySkills)}`);
            assert(e.activities.total === 60 && e.checkpoints.total === 199, 'activities/checkpoints changed count');
            const s = p.stats;
            assert(s.visibleAfter === 46 && s.ratingsMoved === 85 && s.ratingsNudged === 0 && s.placeholders === 6 && s.newLevels === 39, 'stats: ' + JSON.stringify(s));
            const pdr = p.newSkills.find(t => t.name === 'Problem Definition & Research');
            const msp = p.newSkills.find(t => t.name === 'Material Selection & Properties');
            assert(p.placeholders.every(x => x.skillId === pdr.id && x.from === 6 && x.kind === 'below-ratings'), 'placeholders: ' + JSON.stringify(p.placeholders));
            assert(p.ratingsPerTarget[pdr.id] === 88 && p.ratingsPerTarget[msp.id] === 3, 'ratings per target: ' + JSON.stringify(p.ratingsPerTarget));
            assert(s.linksFolded === 16 && s.saFoldedLive + s.saFoldedDeleted === 16 && s.checkpointDuplicatesDropped === 18, 'folds: ' + JSON.stringify(s));
            assert(p.folded.length === 16, `folded list: ${p.folded.length}`);
            // The card: Preview prints the expected table; on an iPad, Run is hidden and refused
            const ui1 = await page.evaluate(async () => {
                router.navigate('settings');
                await skillsMigration.preview();
                const out = document.getElementById('skills-migration-output').textContent;
                Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', configurable: true });
                skillsMigration.initCard();
                const hidden = document.getElementById('skills-migration-run-btn').style.display === 'none';
                const env = await skillsMigration.environmentRefusals();
                Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', configurable: true });
                skillsMigration.initCard();
                return { out, hidden, env };
            });
            assert(/skills: 75 \(26 deleted\)/.test(ui1.out) && /skillLevels: 229 \(55 deleted\)/.test(ui1.out), 'preview output: ' + ui1.out.slice(0, 400));
            assert(ui1.hidden && ui1.env.some(x => /PC only/.test(x)), 'iPad: ' + JSON.stringify(ui1));
            // Deterministic: the same data and time give the same plan
            const again = await page.evaluate(`(async () => { const snap = await skillsMigration.snapshot(); return ${PLAN_SUMMARY}(skillsMigration.plan(snap, '2026-11-05T20:31:00.000Z')); })()`);
            assert(JSON.stringify(again) === JSON.stringify(p), 'plan is not deterministic');

            // A forced error mid-write changes nothing
            const before = await page.evaluate(() => skillsMigration.currentCounts());
            const failed = await page.evaluate(async () => { skillsMigration._testFailAfterWrites = 40; const r = await skillsMigration.run(); skillsMigration._testFailAfterWrites = null; return r; });
            const afterFail = await page.evaluate(() => skillsMigration.currentCounts());
            delete before.activityLog; delete afterFail.activityLog;
            assert(!failed.ok && /forced failure/.test(failed.error || ''), 'forced failure: ' + JSON.stringify(failed));
            assert(JSON.stringify(before) === JSON.stringify(afterFail), 'a failed run changed counts');
            assert(!(await page.evaluate(() => db.settings.get('sync-epoch'))), 'a failed run wrote the epoch');

            // Refusals that depend on the device: sync on, an old export
            const env = await page.evaluate(async () => {
                localStorage.setItem('drive-sync-enabled', 'true');
                const a = await skillsMigration.environmentRefusals();
                localStorage.setItem('drive-sync-enabled', 'false');
                const keep = await db.settings.get('last-manual-export');
                await db.settings.put({ key: 'last-manual-export', value: new Date(Date.now() - 3 * 3600000).toISOString() });
                const b = await skillsMigration.environmentRefusals();
                await db.settings.put(keep);
                return { a, b };
            });
            assert(env.a.some(x => /sync off/.test(x)) && env.b.some(x => /Export JSON first/.test(x)), 'environment refusals: ' + JSON.stringify(env));

            // Run
            const r = await page.evaluate(async () => { const x = await skillsMigration.run(); return { ok: x.ok, verify: x.verify, report: skillsMigration._lastReport }; });
            assert(r.ok && r.verify.ok, 'run/verify: ' + JSON.stringify(r.verify));
            const actual = await page.evaluate(() => skillsMigration.currentCounts());
            for (const t of ['skills', 'skillObservations', 'skillLevels', 'activitySkills', 'activities', 'checkpoints']) {
                assert(actual[t].total === e[t].total && actual[t].deleted === e[t].deleted, `${t}: expected ${JSON.stringify(e[t])}, got ${JSON.stringify(actual[t])}`);
            }
            assert(actual.settings.total === before.settings.total + 1, 'settings did not gain sync-epoch');
            assert((await page.evaluate(() => getVisibleSkills().then(v => v.length))) === 46, 'visible skills after run');
            assert(/Folded skillsAssessed entries \(Q1\)[\s\S]*activity \d+/.test(r.report) && (r.report.match(/^ {2}activity \d+/gm) || []).length === 16, 'report lacks the 16 folded entries');
            assert(!/Fake\d+ Student/.test(r.report), 'report contains a student name');
            // A second run is refused; Preview says so too
            const second = await page.evaluate(() => skillsMigration.run());
            assert(!second.ok && second.refusals.some(x => /already been migrated/.test(x)), 'second run: ' + JSON.stringify(second));
            // The tool never deletes and never calls an importer
            const src = fs.readFileSync(new URL('../js/features/skillsMigration.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
            assert(!/\.delete\(|bulkDelete|\.clear\(|importContractGuide|executeImport/.test(src), 'the tool source deletes, clears or calls an importer');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'skills migration: removed ratings move with a merge but never count as live ratings (§3.3, before #23)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const M = '2026-11-05T20:31:00.000Z';
            const planOf = () => page.evaluate(`(async () => { const snap = await skillsMigration.snapshot(); return ${PLAN_SUMMARY}(skillsMigration.plan(snap, '${M}')); })()`);
            await seedMigrationFixture(page, smFixture.withRemovedRatings());
            const p = await planOf();
            assert(p.refusals.length === 0, 'refusals: ' + p.refusals.join(' | '));
            const s = p.stats;
            // The design numbers are unchanged by the removed ratings
            assert(s.placeholders === 6 && s.newLevels === 39 && s.ratingsMoved === 85, `placeholders ${s.placeholders} (6), new levels ${s.newLevels} (39), live ratings moved ${s.ratingsMoved} (85)`);
            assert(s.ratingsMovedRemoved === 2, `removed ratings moved: ${s.ratingsMovedRemoved} (expected 2)`);
            const pdr = p.newSkills.find(t => t.name === 'Problem Definition & Research');
            assert(p.ratingsPerTarget[pdr.id] === 88, 'live ratings on Problem Definition & Research: ' + p.ratingsPerTarget[pdr.id]);
            assert(s.missing.ratings === 0 && !p.warnings.some(w => /don't exist/.test(w)), 'a removed rating was reported missing: ' + JSON.stringify(s.missing));
            assert(p.expected.skillObservations.total === 326 && p.expected.skillObservations.deleted === 4, 'ratings expected: ' + JSON.stringify(p.expected.skillObservations));
            assert(p.expected.skills.total === 75 && p.expected.skillLevels.total === 229 && p.expected.skillLevels.deleted === 55, 'skills/levels expected changed');
            // Run: the two removed ratings on skill 6 now sit on the target, still removed; the others stay put
            const r = await page.evaluate(async () => {
                const res = await skillsMigration.run();
                const obs = await db.skillObservations.toArray();
                const rm = obs.filter(o => o.deletedAt).map(o => ({ s: o.studentId, skill: o.skillId, from: o.premigrationSkillId ?? null }));
                const t = (await db.skills.toArray()).find(x => x.name === 'Problem Definition & Research');
                const lvl100 = (await db.skillLevels.toArray()).filter(l => l.studentId === 100 && l.skillId === t.id).length;
                return { ok: res.ok, verify: res.verify, rm, targetId: t.id, lvl100, report: skillsMigration._lastReport };
            });
            assert(r.ok && r.verify.ok, 'run/verify: ' + JSON.stringify(r.verify));
            const rm = Object.fromEntries(r.rm.map(x => [x.s, x]));
            assert(rm[1].skill === r.targetId && rm[1].from === 6 && rm[100].skill === r.targetId && rm[100].from === 6, 'removed ratings on skill 6 did not move: ' + JSON.stringify(r.rm));
            assert(rm[80].skill === 20 && rm[80].from === null && rm[81].skill === 999, 'other removed ratings changed: ' + JSON.stringify(r.rm));
            assert(r.lvl100 === 0, 'a removed rating gave a student a level on the target');
            assert(/Ratings moved: 85 live \+ 2 removed/.test(r.report), 'report line: ' + (r.report.match(/Ratings moved:.*$/m) || [''])[0]);
            // A removed rating that would win Replace All over a live one is refused; one that would lose is only a warning
            await seedMigrationFixture(page, smFixture.withRemovedRatings({ clash: 'removed-newer' }));
            const bad = await planOf();
            assert(bad.refusals.length === 1 && /removed rating\(s\) share .* and are newer/.test(bad.refusals[0]), 'removed-newer: ' + JSON.stringify(bad.refusals));
            // The same time: which row Replace All keeps isn't certain, so it's refused too (META, 29 Sep)
            await seedMigrationFixture(page, smFixture.withRemovedRatings({ clash: 'tie' }));
            const tie = await planOf();
            assert(tie.refusals.length === 1 && /removed rating\(s\) share .* and are newer or as new/.test(tie.refusals[0]), 'tie: ' + JSON.stringify({ refusals: tie.refusals, warnings: tie.warnings }));
            await seedMigrationFixture(page, smFixture.withRemovedRatings({ clash: 'live-newer' }));
            const ok = await planOf();
            assert(ok.refusals.length === 0 && ok.warnings.some(w => /Replace All drops the removed one/.test(w)), 'live-newer: ' + JSON.stringify({ refusals: ok.refusals, warnings: ok.warnings }));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'skills migration: the worked example keeps downgrades and hand-set levels, adds placeholders, nudges a collision (P16 C2)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedMigrationFixture(page, smFixture.workedExample());
            const r = await page.evaluate(async () => {
                const res = await skillsMigration.run();
                const t = (await db.skills.toArray()).find(s => s.name === 'Technical Sketching & Visualization');
                const live = (await db.skillLevels.toArray()).filter(l => l.skillId === t.id && !l.deletedAt);
                const byStudent = Object.fromEntries(live.map(l => [l.studentId, l.level]));
                const ph = (await db.skillObservations.toArray()).filter(o => o.evidenceType === 'migrated').map(o => ({ s: o.studentId, kind: o.migration.kind, at: o.createdAt, skillId: o.skillId }));
                const moved = (await db.skillObservations.toArray()).filter(o => o.premigrationSkillId != null);
                const nudged = moved.filter(o => o.premigrationCreatedAt);
                const keys = new Set((await db.skillObservations.toArray()).map(o => skillsMigration.ratingKey(o)));
                return { ok: res.ok, verify: res.verify, targetId: t.id, byStudent, ph, moved: moved.length, nudged: nudged.length, uniqueKeys: keys.size, total: await db.skillObservations.count() };
            });
            assert(r.ok && r.verify.ok, 'run/verify: ' + JSON.stringify(r.verify));
            const want = { 9001: 'Proficient', 9002: 'Developing', 9003: 'Advanced', 9004: 'Proficient', 9005: 'Proficient' };
            assert(JSON.stringify(r.byStudent) === JSON.stringify(want), 'levels on the target: ' + JSON.stringify(r.byStudent));
            const ph = r.ph.map(x => `${x.s}:${x.kind}:${x.at.slice(0, 10)}`).sort();
            assert(JSON.stringify(ph) === JSON.stringify(['9001:no-ratings:2026-09-09', '9004:above-ratings:2026-09-25']), 'placeholders: ' + JSON.stringify(ph));
            assert(r.ph.every(x => x.skillId === r.targetId), 'placeholders not on the target');
            assert(r.moved === 11 && r.nudged === 1, `moved ${r.moved}, nudged ${r.nudged}`);
            assert(r.uniqueKeys === r.total, 'two ratings share a key after the move');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'skills migration: dashboard writes while Run asks (a submission, a task, a setting) give no ≠; only the tables it changes are compared',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedMigrationFixture(page, smFixture.full());
            const r = await page.evaluate(async () => {
                // While the Run question is open, "the dashboard" writes to a table the migration never
                // touches (submissions, tasks) and to one it does (settings). One transaction, started
                // before Run's own, so every write lands before the migration writes.
                const orig = window.confirm;
                window.confirm = () => {
                    const now = new Date().toISOString();
                    db.transaction('rw', db.submissions, db.tasks, db.settings, async () => {
                        await db.submissions.add({ activityId: 1, studentId: 1, status: 'in-progress', submittedAt: now, updatedAt: now });
                        await db.tasks.add({ title: 'Fake auto task', completed: false, createdAt: now });
                        await db.settings.put({ key: 'dismissed-auto-tasks', value: ['fake'] });
                    });
                    return true;
                };
                const res = await skillsMigration.run();
                window.confirm = orig;
                const counts = await skillsMigration.currentCounts();
                return { ok: res.ok, verifyOk: res.verify && res.verify.ok, report: skillsMigration._lastReport, settings: counts.settings.total, submissions: counts.submissions.total };
            });
            assert(r.ok && r.verifyOk, 'run failed: ' + r.report.slice(0, 400));
            assert(!/≠/.test(r.report), 'a ≠ appeared:\n' + r.report.split('\n').filter(l => /≠/.test(l)).join('\n'));
            // settings: 15 + the dashboard's row + sync-epoch, and the report expected exactly that
            assert(r.settings === 17 && /^ {2}settings: 17 \/ 17$/m.test(r.report), 'settings line: ' + (r.report.match(/^ {2}settings:.*$/m) || [''])[0]);
            const changed = r.report.split("Tables the migration doesn't change")[0];
            const others = r.report.split("Tables the migration doesn't change")[1] || '';
            assert(/Tables the migration changes \(expected \/ actual\):/.test(changed) && (changed.match(/^ {2}\w+: .* \/ /gm) || []).length === 7, 'the compared group is not the 7 tables it writes:\n' + changed.slice(0, 900));
            assert(new RegExp('^ {2}submissions: ' + r.submissions + '$', 'm').test(others) && /^ {2}tasks: 1$/m.test(others), 'the other tables are not shown as they are now:\n' + others.slice(0, 900));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'skills migration: re-seed by Replace All, Upload only on both, then sync changes nothing; Restore reaches the other device (P16 C4, C7)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'false', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedMigrationFixture(pc.page, smFixture.full());
            const ran = await pc.page.evaluate(() => skillsMigration.run().then(r => r.ok));
            assert(ran, 'migration did not run');
            const file = await pc.page.evaluate(() => driveSync.buildSyncFile());
            // The "iPad": unmigrated copy, then Replace All from the PC's migrated export
            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await seedMigrationFixture(ipad.page, smFixture.full());
            await ipad.page.evaluate(() => router.navigate('settings'));
            await ipad.page.setInputFiles('#import-file-input', tempJson('migrated-pc', file));
            await ipad.page.waitForSelector('#import-replace-btn', { state: 'visible' });
            const disabled = await ipad.page.evaluate(() => ({ merge: document.getElementById('import-merge-btn').disabled, setup: document.getElementById('import-setup-btn').disabled, replace: document.getElementById('import-replace-btn').disabled }));
            assert(disabled.merge && disabled.setup && !disabled.replace, 'import buttons across the epoch: ' + JSON.stringify(disabled));
            await ipad.page.click('#import-replace-btn');
            await ipad.page.waitForTimeout(1500);
            await waitForStartup(ipad.page).catch(() => {});
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            const iv = await ipad.page.evaluate(() => skillsMigration.verify());
            assert(iv.migrated && iv.ok, 'iPad verify after the re-seed: ' + JSON.stringify(iv.items));
            // The tables the migration writes, plus students (the reloaded iPad's own start-up writes to other tables don't matter here)
            const count = pg => pg.evaluate(async () => { const c = await skillsMigration.currentCounts(); const out = {}; for (const t of ['skills', 'skillObservations', 'skillLevels', 'activitySkills', 'activities', 'checkpoints', 'students']) out[t] = c[t]; return out; });
            const pcCounts = await count(pc.page), ipadCounts = await count(ipad.page);
            assert(JSON.stringify(pcCounts) === JSON.stringify(ipadCounts), 'counts differ after the re-seed: ' + Object.keys(pcCounts).filter(k => JSON.stringify(pcCounts[k]) !== JSON.stringify(ipadCounts[k])).map(k => `${k} ${JSON.stringify(pcCounts[k])} vs ${JSON.stringify(ipadCounts[k])}`).join('; '));
            // Upload only on both (sync off), then sync on: a pull changes nothing
            const up1 = await pc.page.evaluate(() => driveSyncUploadOnly());
            const up2 = await ipad.page.evaluate(() => driveSyncUploadOnly());
            assert(up1 === 'uploaded' && up2 === 'uploaded', `upload only: ${up1}, ${up2}`);
            for (const d of [pc, ipad]) await d.page.evaluate(() => localStorage.setItem('drive-sync-enabled', 'true'));
            const pull1 = await pc.page.evaluate(() => driveSyncPull.checkOnLoad());
            const pull2 = await ipad.page.evaluate(() => driveSyncPull.checkOnLoad());
            assert(pull1 === 'applied' && pull2 === 'applied', `pulls: ${pull1}, ${pull2}`);
            assert(JSON.stringify(await count(pc.page)) === JSON.stringify(pcCounts) && JSON.stringify(await count(ipad.page)) === JSON.stringify(ipadCounts), 'a pull changed counts');
            // Restore a retired skill on the PC; it reaches the iPad
            const restoredId = await pc.page.evaluate(async () => { const s = (await db.skills.toArray()).find(x => x.retiredAt); await pages.skills.restoreSkill(s.id); driveSync._dirty = true; await driveSync.push(); return s.id; });
            await ipad.page.evaluate(() => driveSyncPull.checkOnLoad());
            const onIpad = await ipad.page.evaluate(id => db.skills.get(id), restoredId);
            assert(onIpad && !onIpad.retiredAt, 'Restore did not reach the other device');
            assert(real(pc.errors).length === 0 && real(ipad.errors).length === 0, 'page errors: ' + real(pc.errors).concat(real(ipad.errors)).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'sync: ratings made on both devices with the same id are both kept, and an edit still reaches the other device (i162, FF4)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            // Same starting data on both (as after a re-seed): same ids, same next id
            const ids = await seedFakeData(pc.page);
            await seedFakeData(ipad.page);
            const rate = (page, sid, minute) => page.evaluate(async ({ sid, aid, minute }) => {
                let skill = await db.skills.where('name').equals('Fake Rated Skill').first();
                const skillId = skill ? skill.id : await db.skills.add({ id: 900, name: 'Fake Rated Skill', category: 'Design', createdAt: '2026-09-01T12:00:00.000Z' });
                const t = `2026-10-01T15:${String(minute).padStart(2, '0')}:00.000Z`;
                return db.skillObservations.add({ studentId: sid, skillId, activityId: aid, checkpointId: null, rating: 'Proficient', originalRating: 'Proficient', evidenceType: 'checkpoint_conversation', createdAt: t, updatedAt: t });
            }, { sid, aid: ids.activityId, minute });
            const pcRatingId = await rate(pc.page, ids.studentIds[0], 10);      // the PC rates student 1
            const ipadRatingId = await rate(ipad.page, ids.studentIds[1], 20);  // the iPad rates student 2
            assert(pcRatingId === ipadRatingId, `setup: expected the same id on both devices (${pcRatingId}, ${ipadRatingId})`);
            const push = page => page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            const pull = page => page.evaluate(() => driveSyncPull.checkOnLoad());
            await push(pc.page); await pull(ipad.page);
            await push(ipad.page); await pull(pc.page);
            const count = page => page.evaluate(() => db.skillObservations.count());
            assert(await count(pc.page) === 2 && await count(ipad.page) === 2, `ratings after a two-way sync: PC ${await count(pc.page)}, iPad ${await count(ipad.page)} (expected 2 and 2)`);
            // An edit on the PC reaches the iPad, whose copy of that rating has a different id
            await pc.page.evaluate(async id => { await db.skillObservations.update(id, { rating: 'Advanced', updatedAt: '2026-10-02T15:00:00.000Z' }); }, pcRatingId);
            await push(pc.page); await pull(ipad.page);
            const onIpad = await ipad.page.evaluate(sid => db.skillObservations.filter(o => o.studentId === sid).toArray(), ids.studentIds[0]);
            assert(onIpad.length === 1 && onIpad[0].rating === 'Advanced', 'edit on the PC: ' + JSON.stringify(onIpad.map(o => o.rating)));
            // A rating whose id is free on the other device keeps that id there
            const newId = await rate(pc.page, ids.studentIds[2], 30);
            await push(pc.page); await pull(ipad.page);
            const kept = await ipad.page.evaluate(id => db.skillObservations.get(id), newId);
            assert(kept && kept.studentId === ids.studentIds[2], 'a free id was not kept');
            assert(real(pc.errors).length === 0 && real(ipad.errors).length === 0, 'page errors: ' + real(pc.errors).concat(real(ipad.errors)).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'skills grading switch: off shows a note, on shows both panels, and it survives a reload and a sync (3-01, i152)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(pc.page);
            await pc.page.evaluate(async aid => {
                const skillId = await db.skills.add({ name: 'Fake Graded Skill', category: 'Design', createdAt: new Date().toISOString() });
                await db.activitySkills.add({ activityId: aid, skillId });
            }, ids.activityId);
            const grading = () => pc.page.evaluate(async aid => {
                const act = await db.activities.get(aid);
                const students = excludeDeleted(await db.students.toArray());
                await pages.activityDetail.renderSubmissions(act, students);
                const c = document.getElementById('activity-submissions');
                return { note: !!c.querySelector('.skills-grading-off-note'), obs: c.querySelectorAll('.mastery-obs-section').length, pp: /Professional Practice/.test(c.textContent) };
            }, ids.activityId);
            await pc.page.evaluate(aid => { state.selectedActivity = aid; router.navigate('activity-detail'); }, ids.activityId);
            await pc.page.waitForTimeout(500);
            let g = await grading();
            assert(g.note && g.obs === 0 && !g.pp, 'switch off: ' + JSON.stringify(g));
            // Turn it on in Settings → Classes
            await pc.page.evaluate(() => router.navigate('settings'));
            await pc.page.waitForTimeout(400);
            await pc.page.evaluate(() => pages.settings.renderClasses());
            await pc.page.evaluate(cid => document.querySelector(`.class-skills-grading-toggle[data-class-id="${cid}"]`).click(), ids.classId);
            await pc.page.waitForTimeout(300);
            assert(await pc.page.evaluate(cid => getClassMasteryMode(cid), ids.classId) === 'weighted-average', 'switch on did not write weighted-average');
            g = await grading();
            assert(!g.note && g.obs === 4 && g.pp, 'switch on: ' + JSON.stringify(g));
            // Survives a reload
            await pc.page.reload();
            await waitForStartup(pc.page);
            await pc.page.evaluate(() => router.navigate('settings'));
            await pc.page.evaluate(() => pages.settings.renderClasses());
            const checked = await pc.page.evaluate(cid => document.querySelector(`.class-skills-grading-toggle[data-class-id="${cid}"]`).checked, ids.classId);
            assert(checked, 'the switch was off after a reload');
            // Survives a sync, both ways, even over an older row on the other device
            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await seedFakeData(ipad.page);
            // An old row with no timestamps, written the way data from before 3-17 sits in the database (the hooks would stamp a new write)
            await ipad.page.evaluate(cid => db.transaction('rw', db.settings, async () => { if (typeof syncHooks !== 'undefined') syncHooks.markBulk(); await db.settings.put({ key: 'mastery-mode-' + cid, value: 'off' }); }), ids.classId);
            await pc.page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            await ipad.page.evaluate(() => driveSyncPull.checkOnLoad());
            assert(await ipad.page.evaluate(cid => getClassMasteryMode(cid), ids.classId) === 'weighted-average', 'the switch did not reach the iPad');
            await ipad.page.evaluate(cid => setClassMasteryMode(cid, 'off'), ids.classId);
            await ipad.page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            await pc.page.evaluate(() => driveSyncPull.checkOnLoad());
            assert(await pc.page.evaluate(cid => getClassMasteryMode(cid), ids.classId) === 'off', 'turning it off did not reach the PC');
            assert(real(pc.errors).length === 0 && real(ipad.errors).length === 0, 'page errors: ' + real(pc.errors).concat(real(ipad.errors)).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'checkpoint save: waits for saved progress; keeps completedAt; a note saves once; a double tap saves once; all or nothing (3-03, DL5)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId, activityId, teamId, cp, s0, s1 }) => {
                const P = pages.checkpoint;
                const out = {};
                const earlier = '2026-09-01T14:00:00.000Z';
                await db.checkpointCompletions.add({ checkpointId: cp, studentId: s0, completed: true, completedAt: earlier, pacing: null, createdAt: earlier, updatedAt: earlier });
                const rows = sid => db.checkpointCompletions.where('[checkpointId+studentId]').equals([cp, sid]).toArray();
                const notes = async () => (await db.notes.where('entityType').equals('checkpoint-observation').toArray()).length;
                // Tap through before the activity's saved progress has loaded (a slow load)
                const load = P._preloadActivityData;
                P._preloadActivityData = async function(a) { await new Promise(res => setTimeout(res, 300)); return load.call(this, a); };
                P.reset();
                P.selectedClass = await db.classes.get(classId);
                const picking = P.selectActivity(await db.activities.get(activityId));
                await P.selectTeam(await db.teams.get(teamId));
                await P.selectCheckpoint(await db.checkpoints.get(cp));
                await picking;
                P._preloadActivityData = load;
                out.shownDone = document.getElementById(`check-${s0}`).checked;
                // Save with a note: the finished student keeps the date they finished
                document.getElementById(`note-${s0}`).value = 'Fake quick note';
                await P.saveProgress();
                out.completedAt = (await rows(s0))[0].completedAt;
                out.notesAfter1 = await notes();
                out.noteBox = document.getElementById(`note-${s0}`).value;
                await new Promise(res => setTimeout(res, 5));
                await P.saveProgress();
                out.notesAfter2 = await notes();
                out.completedAt2 = (await rows(s0))[0].completedAt;
                // Double tap with a student who has no row yet: one row
                await db.checkpointCompletions.where('[checkpointId+studentId]').equals([cp, s1]).delete();
                document.getElementById(`check-${s1}`).checked = true;
                await Promise.all([P.saveProgress(), P.saveProgress()]);
                out.s1Rows = (await rows(s1)).length;
                // A failure part-way saves nothing
                document.getElementById(`check-${s0}`).checked = false;
                document.getElementById(`note-${s1}`).value = 'Fake second note';
                const add = db.notes.add;
                db.notes.add = () => Promise.reject(new Error('fake write failure'));
                await P.saveProgress();
                db.notes.add = add;
                out.afterFailure = (await rows(s0))[0].completed;
                out.noteKept = document.getElementById(`note-${s1}`).value;
                return out;
            }, { classId: ids.classId, activityId: ids.activityId, teamId: ids.teamId, cp: ids.checkpointIds[0], s0: ids.studentIds[0], s1: ids.studentIds[1] });
            assert(r.shownDone === true, 'a checkpoint tapped before loading showed a finished student as not done');
            assert(r.completedAt === '2026-09-01T14:00:00.000Z' && r.completedAt2 === r.completedAt, 'completedAt changed on save: ' + JSON.stringify(r));
            assert(r.notesAfter1 === 1 && r.notesAfter2 === 1 && r.noteBox === '', 'quick note saved again: ' + JSON.stringify(r));
            assert(r.s1Rows === 1, `double tap wrote ${r.s1Rows} completion rows`);
            assert(r.afterFailure === true && r.noteKept === 'Fake second note', 'a failed save changed some rows: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'webhook: a lost reply is retried once for safe actions, never for sends; a banner after the second failure (2-04)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const lost = { raw: '<!DOCTYPE html><html><body>Sorry, unable to open the file at this time.</body></html>' };
            const banner = () => page.evaluate(() => {
                const el = document.getElementById('webhook-banner');
                return el ? [...el.querySelectorAll('.webhook-banner__row')].map(r => r.dataset.kind).join() : '';
            });
            const call = action => page.evaluate(async action => {
                const r = await webhookFetch(localStorage.getItem('webhook_wildcat'), { method: 'POST', body: JSON.stringify({ action, token: 'test-token' }) });
                return r.json();
            }, action);

            // Pull: the first reply is lost, the retry gets through; no banner
            // Let the app's own start-up pull happen and finish first
            for (let i = 0; i < 100 && stub.callsFor('load_from_drive').length === 0; i++) await page.waitForTimeout(100);
            await page.waitForTimeout(300);
            stub.calls = [];
            stub.sequence('load_from_drive', [lost]);
            const pull1 = await page.evaluate(() => driveSyncPull.checkOnLoad());
            assert(stub.callsFor('load_from_drive').length === 2, `load_from_drive calls: ${stub.callsFor('load_from_drive').length} (expected 2)`);
            assert(pull1 !== 'failed' && await banner() === '', `pull after one lost reply: ${pull1}, banner "${await banner()}"`);

            // The stray GET's "please retry" answer counts as lost too
            stub.sequence('check_form_submissions', [{ status: 'error', message: 'GET not supported; please retry' }]);
            const form = await call('check_form_submissions');
            assert(stub.callsFor('check_form_submissions').length === 2 && form.status === 'success', 'please-retry not retried: ' + JSON.stringify(form));

            // Send feedback: never retried; the answer says it may have gone; the email banner shows
            stub.sequence('send_feedback', [lost]);
            const fb = await call('send_feedback');
            assert(stub.callsFor('send_feedback').length === 1, `send_feedback calls: ${stub.callsFor('send_feedback').length} (expected 1)`);
            assert(fb.status === 'error' && /may have gone through/.test(fb.message), 'send answer: ' + JSON.stringify(fb));
            assert(await banner() === 'email', `banner after a lost send: "${await banner()}"`);

            // Pull lost twice: the sync banner appears after the second failure...
            stub.calls = [];
            stub.sequence('load_from_drive', [lost, lost]);
            const pull2 = await page.evaluate(() => driveSyncPull.checkOnLoad());
            assert(stub.callsFor('load_from_drive').length === 2 && pull2 === 'failed', `second pull: ${pull2}, ${stub.callsFor('load_from_drive').length} calls`);
            assert(await banner() === 'email,sync', `banner after two lost pulls: "${await banner()}"`);
            // ...and clears on the next good sync; the email one stays until she closes it
            await page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            assert(await banner() === 'email', `banner after a good sync: "${await banner()}"`);
            const text = () => page.evaluate(() => document.getElementById('webhook-banner').textContent);
            assert(/Card E/.test(await text()), 'no card letter on the email banner');
            // A script error on a background sync goes on the sync banner, with the card letter
            stub.calls = [];
            stub.reply('save_to_drive', { status: 'error', message: 'Unauthorized' });
            await page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            assert(stub.callsFor('save_to_drive').length === 1, 'a script error was retried');
            assert(await banner() === 'email,sync' && /Unauthorized[\s\S]*Card D/.test(await text()), 'script error banner: ' + await text());
            delete stub.replies.save_to_drive;
            await page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            assert(await banner() === 'email', `banner after the next good sync: "${await banner()}"`);
            await page.evaluate(() => document.querySelector('#webhook-banner .webhook-banner__close').click());
            assert(await banner() === '', 'the banner did not close');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'form import: one import for both buttons; D2 attempts; own feedback field; question numbers match the form (3-02)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            await page.evaluate(async aid => { await db.activities.update(aid, { formSpreadsheetId: 'FAKE-SHEET-000000000000', scoringType: 'points', defaultPoints: 10 }); }, ids.activityId);
            const reply = ts => ({ status: 'success', headers: [], submissions: [{ timestamp: ts, email: 'ada@example.test', totalScore: 1, totalPossible: 2, answers: [
                { question: 'Fake Q1', answer: 'A', score: 1, maxPoints: 1 },
                { question: 'Fake Q2', answer: 'B', score: 0, maxPoints: 1, autoFeedback: 'Look again at the fake diagram.' }] }] });
            const t1 = '2026-09-20T13:00:00.000Z';
            stub.reply('check_form_submissions', reply(t1));
            const dash = () => page.evaluate(async () => { const b = document.createElement('button'); await pages.dashboard.checkAllFormSubmissions(b); });
            const onPage = () => page.evaluate(async aid => { state.selectedActivity = aid; await pages.activityDetail.checkFormSubmissions(); }, ids.activityId);
            const rec = () => page.evaluate(({ aid, sid }) => db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).first(), { aid: ids.activityId, sid: ids.studentIds[0] });
            await dash();
            let r = await rec();
            assert(r.status === 'submitted' && r.formResponses && /^Q2 — Fake Q2:/.test(r.formFeedback || '') && !r.feedback, 'first import: ' + JSON.stringify({ s: r.status, ff: r.formFeedback, f: r.feedback }));
            // She writes feedback and grades it
            await page.evaluate(async ({ aid, sid }) => { await pages.activityDetail.saveFeedback(aid, sid, 'Fake teacher comment'); await pages.activityDetail.saveSubmission(aid, sid, 'graded', 8); }, { aid: ids.activityId, sid: ids.studentIds[0] });
            const gradedAt = (await rec()).updatedAt;
            // Re-import the same response from both buttons: graded work doesn't change at all
            await dash(); await onPage();
            r = await rec();
            assert(r.status === 'graded' && r.score === 8 && r.feedback === 'Fake teacher comment' && r.updatedAt === gradedAt, 're-import changed graded work: ' + JSON.stringify({ s: r.status, sc: r.score, f: r.feedback }));
            // A later response (from the activity page this time) starts attempt 2, ungraded
            stub.reply('check_form_submissions', reply('2026-09-25T13:00:00.000Z'));
            await onPage();
            r = await rec();
            assert(r.status === 'submitted' && r.score === null && r.feedback === '' && r.attempts && r.attempts.length === 1, 'later response: ' + JSON.stringify({ s: r.status, sc: r.score, n: r.attempts && r.attempts.length }));
            assert(r.attempts[0].score === 8 && r.attempts[0].feedback === 'Fake teacher comment' && /^Q2 —/.test(r.attempts[0].formFeedback || ''), 'attempt 1 not kept: ' + JSON.stringify(r.attempts[0]));
            // The email carries the form's feedback, then hers; an old combined field isn't sent twice
            const txt = await page.evaluate(() => formImport.emailFeedback({ formFeedback: 'Q2 — X:\n  fix', feedback: 'Q2 — X:\n  fix\n\n---\n\nFake teacher comment' }));
            assert(txt === 'Q2 — X:\n  fix\n\n---\n\nFake teacher comment', 'email text: ' + JSON.stringify(txt));
            // With the P29c v3 script, numbers are each question's place in the form, not the order sent
            const qn = await page.evaluate(() => {
                const fr = formImport.buildFormResponses({ answers: [
                    { question: 'Fake graded', answer: 'A', score: 0, maxPoints: 1, autoFeedback: 'Fake hint 1', formIndex: 2 },
                    { question: 'Fake paragraph', answer: 'B', autoFeedback: 'Fake hint 2', formIndex: 0 }] }, 'now');
                return { text: formImport.formFeedbackText(fr), kept: fr.answers.map(a => a.formIndex).join() };
            });
            assert(qn.kept === '2,0' && qn.text === 'Q1 — Fake paragraph:\n  Fake hint 2\n\nQ3 — Fake graded:\n  Fake hint 1', 'form numbers: ' + JSON.stringify(qn));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "form import: auto-scored work is graded once its skills are rated and its form is in; portfolio work waits (3-02, i023, B12)",
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            const setup = await page.evaluate(async ({ aid, classId }) => {
                const now = new Date().toISOString();
                const skillId = await db.skills.add({ name: 'Fake Auto Skill', category: 'Design', createdAt: now });
                await db.activities.update(aid, { formSpreadsheetId: 'FAKE-SHEET-000000000000' });
                await db.activitySkills.add({ activityId: aid, skillId });
                const pid = await db.activities.add({ name: 'Fake Portfolio Activity', classId, startDate: getTodayString(), endDate: getTodayString(), status: 'active', scoringType: 'complete-incomplete', formSpreadsheetId: 'FAKE-SHEET-000000000000', portfolioPrompts: [{ title: 'Fake prompt', promptText: 'x' }], createdAt: now, updatedAt: now });
                await db.activitySkills.add({ activityId: pid, skillId });
                return { skillId, pid };
            }, { aid: ids.activityId, classId: ids.classId });
            stub.reply('check_form_submissions', { status: 'success', headers: [], submissions: [{ timestamp: '2026-09-20T13:00:00.000Z', email: 'ada@example.test', answers: [{ question: 'Fake conclusion', answer: 'A' }] }] });
            const run = () => page.evaluate(async () => { const b = document.createElement('button'); await pages.dashboard.checkAllFormSubmissions(b); });
            const st = aid => page.evaluate(({ aid, sid }) => db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).first(), { aid, sid: ids.studentIds[0] });
            await run();
            assert((await st(ids.activityId)).status === 'submitted', 'graded before the skill was rated');
            // The skill is rated at a checkpoint on both activities
            await page.evaluate(async ({ aid, pid, sid, skillId }) => {
                for (const a of [aid, pid]) await db.skillObservations.add({ studentId: sid, skillId, activityId: a, checkpointId: null, rating: 'Proficient', originalRating: 'Proficient', evidenceType: 'checkpoint_conversation', createdAt: new Date().toISOString() });
            }, { aid: ids.activityId, pid: setup.pid, sid: ids.studentIds[0], skillId: setup.skillId });
            await run();
            const a = await st(ids.activityId), p = await st(setup.pid);
            assert(a.status === 'graded' && a.gradedBy === 'auto', 'fully assessed work not auto-graded: ' + JSON.stringify({ s: a.status, by: a.gradedBy }));
            assert(p.status === 'submitted', 'portfolio work was auto-graded');
            // She sets it back to submitted: the grading tab doesn't re-grade it (DL12)
            await page.evaluate(async ({ aid, sid }) => {
                await pages.activityDetail.saveSubmission(aid, sid, 'submitted', null);
                state.selectedActivity = aid;
                await pages.activityDetail.renderSubmissions(await db.activities.get(aid), excludeDeleted(await db.students.toArray()));
            }, { aid: ids.activityId, sid: ids.studentIds[0] });
            assert((await st(ids.activityId)).status === 'submitted', 'the grading tab re-graded work she set back');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'grading: a cleared score clears; a status she sets stays; feedback "sent today" is per activity (3-02, DL12, BUG8)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ aid, sid, classId }) => {
                await db.activities.update(aid, { scoringType: 'points', defaultPoints: 10 });
                state.selectedActivity = aid;
                const get = () => db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).first();
                const students = async () => excludeDeleted(await db.students.toArray());
                await pages.activityDetail.saveSubmission(aid, sid, 'graded', 7);
                const graded = (await get()).status;
                await pages.activityDetail.saveSubmission(aid, sid, 'submitted', null);            // she sets it back
                await pages.activityDetail.renderSubmissions(await db.activities.get(aid), await students());
                const afterRender = (await get()).status;
                await pages.activityDetail.saveSubmission(aid, sid, 'graded', parseFloat(''));      // the score box cleared
                const cleared = await get();
                // Feedback sent today for another activity doesn't count for this one
                const other = await db.activities.add({ name: 'Fake Other Activity', classId, startDate: getTodayString(), endDate: getTodayString(), status: 'active', createdAt: new Date().toISOString() });
                await db.notes.add(formImport.feedbackLog({ id: other, name: 'Fake Other Activity' }, sid));
                const here = (await formImport.feedbackSentToday(await db.activities.get(aid))).has(sid);
                const there = (await formImport.feedbackSentToday(await db.activities.get(other))).has(sid);
                return { graded, afterRender, clearedStatus: cleared.status, clearedScore: cleared.score, here, there };
            }, { aid: ids.activityId, sid: ids.studentIds[0], classId: ids.classId });
            assert(r.graded === 'graded' && r.afterRender === 'submitted', `status she set: ${JSON.stringify(r)}`);
            assert(r.clearedScore === null && r.clearedStatus !== 'graded', `cleared score: ${JSON.stringify(r)}`);
            assert(!r.here && r.there, `sent today: ${JSON.stringify(r)}`);
            // Form fields: a non-Forms link is refused; a pasted Sheets link gives its id
            const f = await page.evaluate(() => ({
                bad: formImport.cleanFormFields('https://example.test/form', ''),
                ok: formImport.cleanFormFields('https://docs.google.com/forms/d/e/1FAIpQLSfake/viewform', 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_123/edit#gid=0')
            }));
            assert(f.bad.error && f.ok.formSpreadsheetId === '1AbCdEfGhIjKlMnOpQrStUvWxYz_123', 'form fields: ' + JSON.stringify(f));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'form import: a lost reply on Check Submissions is retried once, and the import still lands (2-04 + 3-02)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            await page.evaluate(async aid => { await db.activities.update(aid, { formSpreadsheetId: 'FAKE-SHEET-000000000000', scoringType: 'points', defaultPoints: 10 }); }, ids.activityId);
            stub.reply('check_form_submissions', { status: 'success', headers: [], submissions: [{ timestamp: '2026-09-20T13:00:00.000Z', email: 'ada@example.test', totalScore: 1, totalPossible: 1, answers: [{ question: 'Fake Q1', answer: 'A', score: 1, maxPoints: 1 }] }] });
            const lost = { raw: '<!DOCTYPE html><html><body>Sorry, unable to open the file at this time.</body></html>' };
            const rec = () => page.evaluate(({ aid, sid }) => db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).first(), { aid: ids.activityId, sid: ids.studentIds[0] });
            // The grading tab's button
            stub.calls = [];
            stub.sequence('check_form_submissions', [lost]);
            await page.evaluate(async aid => { state.selectedActivity = aid; await pages.activityDetail.checkFormSubmissions(); }, ids.activityId);
            assert(stub.callsFor('check_form_submissions').length === 2, `grading tab: ${stub.callsFor('check_form_submissions').length} call(s) (expected 2)`);
            assert(await rec(), 'grading tab: the retried reply was not imported');
            // The dashboard's button
            await page.evaluate(({ aid, sid }) => db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).delete(), { aid: ids.activityId, sid: ids.studentIds[0] });
            stub.calls = [];
            stub.sequence('check_form_submissions', [lost]);
            await page.evaluate(async () => { const b = document.createElement('button'); await pages.dashboard.checkAllFormSubmissions(b); });
            assert(stub.callsFor('check_form_submissions').length === 2, `dashboard: ${stub.callsFor('check_form_submissions').length} call(s) (expected 2)`);
            assert(await rec(), 'dashboard: the retried reply was not imported');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'form link: an old non-Forms link saves unchanged through Full Edit; a changed one is still refused (3-02 follow-up, B7)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, {});
            const ids = await seedFakeData(page);
            const OLD_URL = 'https://example.test/old-student-link', OLD_SHEET = 'old-sheet-1';
            await page.evaluate(({ aid, u, s }) => db.activities.update(aid, { formUrl: u, formSpreadsheetId: s }), { aid: ids.activityId, u: OLD_URL, s: OLD_SHEET });
            await page.evaluate(() => { window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, t, d) => { window.__toasts.push({ m, t }); return orig(m, t, d); }; });
            const open = async () => {
                await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
                await page.waitForFunction(v => document.getElementById('fe-form-url')?.value === v, OLD_URL, { timeout: 5000 });
                await page.waitForTimeout(300);
            };
            const stored = () => page.evaluate(id => db.activities.get(id).then(a => ({ u: a.formUrl, s: a.formSpreadsheetId, d: a.description })), ids.activityId);
            // Unchanged old values: an unrelated edit saves, and the link and sheet id stay exactly as they were
            await open();
            await page.evaluate(() => { document.getElementById('fe-description').value = 'Fake edited description'; });
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(800);
            let r = await stored();
            assert(r.d === 'Fake edited description' && r.u === OLD_URL && r.s === OLD_SHEET, 'unchanged old link did not save as it was: ' + JSON.stringify(r) + ' toasts: ' + JSON.stringify(await page.evaluate(() => window.__toasts)));
            // A changed link that isn't a Forms link is still refused, with the same message, and nothing is saved
            await open();
            await page.evaluate(() => { document.getElementById('fe-form-url').value = 'https://example.test/another-link'; document.getElementById('fe-description').value = 'Should not save'; });
            await page.evaluate(() => { window.__toasts = []; });
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(500);
            const t = await page.evaluate(() => window.__toasts);
            r = await stored();
            assert(t.some(x => x.t === 'error' && /^The Google Form URL must be a Google Forms link .*Nothing was saved\.$/.test(x.m)), 'no refusal for a changed non-Forms link: ' + JSON.stringify(t));
            assert(r.u === OLD_URL && r.d === 'Fake edited description', 'a refused save changed the record: ' + JSON.stringify(r));
            // A changed sheet id is checked too
            await open();
            await page.evaluate(() => { document.getElementById('fe-form-spreadsheet').value = 'short'; window.__toasts = []; });
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(500);
            assert((await page.evaluate(() => window.__toasts)).some(x => x.t === 'error' && /Spreadsheet ID should be the long id/.test(x.m)), 'a changed bad sheet id was not refused');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'form link: an old non-Forms link saves unchanged through the quick edit; a changed one is still refused (3-02 follow-up, B7)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, {});
            const ids = await seedFakeData(page);
            const OLD_URL = 'https://example.test/old-student-link', OLD_SHEET = 'old-sheet-1';
            await page.evaluate(({ aid, u, s }) => db.activities.update(aid, { formUrl: u, formSpreadsheetId: s }), { aid: ids.activityId, u: OLD_URL, s: OLD_SHEET });
            await page.evaluate(() => { window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, t, d) => { window.__toasts.push({ m, t }); return orig(m, t, d); }; });
            const stored = () => page.evaluate(id => db.activities.get(id).then(a => ({ u: a.formUrl, s: a.formSpreadsheetId, d: a.description })), ids.activityId);
            const open = async () => {
                await page.evaluate(id => modals.showEditActivity(id), ids.activityId);
                await page.waitForFunction(v => document.getElementById('activity-form-url')?.value === v, OLD_URL, { timeout: 5000 });
                await page.waitForTimeout(300);
            };
            await open();
            await page.evaluate(() => { document.getElementById('activity-description').value = 'Fake quick edit'; });
            await page.evaluate(() => modals.saveActivity());
            await page.waitForTimeout(800);
            let r = await stored();
            assert(r.d === 'Fake quick edit' && r.u === OLD_URL && r.s === OLD_SHEET, 'unchanged old link did not save as it was: ' + JSON.stringify(r) + ' toasts: ' + JSON.stringify(await page.evaluate(() => window.__toasts)));
            await open();
            await page.evaluate(() => { document.getElementById('activity-form-url').value = 'https://example.test/another-link'; document.getElementById('activity-description').value = 'Should not save'; window.__toasts = []; });
            await page.evaluate(() => modals.saveActivity());
            await page.waitForTimeout(500);
            const t = await page.evaluate(() => window.__toasts);
            r = await stored();
            assert(t.some(x => x.t === 'error' && /^The Google Form URL must be a Google Forms link .*Nothing was saved\.$/.test(x.m)), 'no refusal for a changed non-Forms link: ' + JSON.stringify(t));
            assert(r.u === OLD_URL && r.d === 'Fake quick edit', 'a refused save changed the record: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'auto-check: fires once when its time has passed, not only on the exact minute (3-02, BUG21)',
        fn: async ({ browser, base }) => {
            const ls = { 'automations-enabled': 'true', 'auto-check-time-1': '08:00', 'auto-check-time-2': '12:00' };
            const { page, errors, context } = await openApp(browser, base, { localStorageInit: ls, clockTime: '2026-10-01T16:30:00.000Z' });   // 12:30 in New York
            await page.evaluate(() => { window.__checks = 0; pages.dashboard.checkAllFormSubmissions = async () => { window.__checks++; }; pages.dashboard.startAutoCheckTimer(); });
            await page.clock.runFor(61000);
            const first = await page.evaluate(() => window.__checks);
            await page.clock.runFor(180000);
            const later = await page.evaluate(() => window.__checks);
            assert(first === 1 && later === 1, `checks run: ${first} then ${later} (expected 1 and 1)`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'end class: Hub sync boxes start unticked, and a disabled Hub step is hidden and skipped (0-07)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(page);
            const on = await page.evaluate(async () => {
                await modals.loadEndClassHubActivities('1');
                const boxes = [...document.querySelectorAll('.hub-sync-checkbox')];
                return { count: boxes.length, checked: boxes.filter(b => b.checked).length };
            });
            assert(on.count >= 1, 'no Hub activities listed');
            assert(on.checked === 0, `${on.checked} Hub box(es) ticked by default`);
            const off = await page.evaluate(async () => {
                await db.settings.put({ key: 'end-class-steps', value: { hubSync: false, absentNotifications: false } });
                await modals.loadEndClassHubActivities('1');
                // Tick a box by hand anyway, then complete: nothing may be sent
                document.getElementById('end-class-hub-activities').innerHTML = '<input type="checkbox" class="hub-sync-checkbox" value="1" checked>';
                document.getElementById('end-class-period').value = '1';
                await modals.completeEndClass();
                return document.getElementById('end-class-hub-sync-card').style.display;
            });
            assert(off === 'none', 'Hub card still shown when the step is turned off');
            assert(stub.callsFor('sync_to_hub_sheet').length === 0, 'Hub sync ran although the step is turned off');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "rubric buttons work when a criterion name has an apostrophe (0-07)",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const rec = await page.evaluate(async ({ aid, sid }) => {
                await db.activities.update(aid, { scoringType: 'rubric', rubric: { levels: ['Exceeds', 'Meets', 'Approaching'], criteria: [{ name: "Student's Design" }, { name: 'Build "quality"' }] } });
                await pages.activityDetail.saveRubricScoreAt(aid, sid, 0, 1);
                await pages.activityDetail.saveRubricScoreAt(aid, sid, 1, 0);
                return db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).first();
            }, { aid: ids.activityId, sid: ids.studentIds[0] });
            assert(rec && rec.rubricScores["Student's Design"] === 'Meets' && rec.rubricScores['Build "quality"'] === 'Exceeds', 'rubric scores not saved: ' + JSON.stringify(rec && rec.rubricScores));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'escapeHtml escapes quotes, and no Classroom payload (with the token) is logged (0-07)',
        fn: async ({ browser, base }) => {
            const { page, context } = await openApp(browser, base);
            const out = await page.evaluate(() => escapeHtml(`a"b'c<d>&`));
            assert(out === 'a&quot;b&#39;c&lt;d&gt;&amp;', 'escapeHtml returned ' + out);
            const src = await (await page.request.get(new URL('js/pages/activities.js', page.url()).href)).text();
            assert(!/console\.log\('Classroom payload/.test(src), 'Classroom payload is still logged');
            await context.close();
        }
    },
    {
        name: 'feedback email sends for a graded fake student (calculateFinalGrade restored) (0-08)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            stub.reply('send_feedback', { status: 'success', sent: 1, errors: [] });
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ aid, sid, cp }) => {
                await db.activities.update(aid, { scoringType: 'points', defaultPoints: 50, checkpointGradeWeight: 20 });
                await db.checkpointCompletions.add({ checkpointId: cp, studentId: sid, completed: true, completedAt: new Date().toISOString() });
                await db.submissions.add({ activityId: aid, studentId: sid, status: 'graded', score: 40, feedback: 'Nice bridge.', submittedAt: new Date().toISOString() });
                await pages.activityDetail.sendStudentFeedback(aid, sid);
            }, { aid: ids.activityId, sid: ids.studentIds[0], cp: ids.checkpointIds[0] });
            await page.waitForTimeout(300);
            const calls = stub.callsFor('send_feedback');
            assert(calls.length === 1, `expected 1 feedback call, got ${calls.length}`);
            const fb = calls[0].body.feedbacks[0];
            // 20% checkpoints (1 of 1 done) + 80% points (40/50) = 0.2 + 0.64 = 84%
            assert(Math.round(fb.gradePercent) === 84, 'grade percent was ' + fb.gradePercent);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'push to Classroom sends only graded work, and partial rubrics are skipped (0-08)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            stub.reply('push_to_classroom', { status: 'success', pushed: 1, total: 1, errors: [] });
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ aid, s }) => {
                await db.activities.update(aid, { scoringType: 'rubric', defaultPoints: 100, classroomLinks: { COURSE1: 'CW1' },
                    rubric: { levels: ['Exceeds', 'Meets', 'Approaching'], criteria: [{ name: 'Design' }, { name: 'Build' }] } });
                await db.submissions.add({ activityId: aid, studentId: s[0], status: 'graded', rubricScores: { Design: 'Exceeds', Build: 'Meets' } });
                await db.submissions.add({ activityId: aid, studentId: s[1], status: 'graded', rubricScores: { Design: 'Exceeds' } });
                await db.submissions.add({ activityId: aid, studentId: s[2], status: 'in-progress', rubricScores: {} });
                state.selectedActivity = aid;
                const btn = document.getElementById('push-classroom-btn') || Object.assign(document.createElement('button'), { id: 'push-classroom-btn' });
                if (!btn.isConnected) document.body.appendChild(btn);
                await pages.activityDetail.pushToClassroom();
            }, { aid: ids.activityId, s: ids.studentIds });
            const calls = stub.callsFor('push_to_classroom');
            assert(calls.length === 1, `expected 1 push, got ${calls.length}`);
            const grades = calls[0].body.grades;
            assert(grades.length === 1 && grades[0].score === 75, 'pushed grades: ' + JSON.stringify(grades));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'the Archived badge shows only on archived classes (0-08)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            await page.evaluate(async () => { await db.classes.add({ name: 'Old Fake Class', color: '#999', periods: [], status: 'archived', createdAt: new Date().toISOString() }); });
            await page.evaluate(() => router.navigate('settings'));
            await page.waitForTimeout(500);
            const badges = await page.$$eval('#settings-tab-classes .badge', els => els.filter(e => /Archived/.test(e.textContent)).length);
            assert(badges === 1, `${badges} Archived badge(s) shown, expected 1`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'an evening reload does not add more auto-backups (0-08)',
        fn: async ({ browser, base }) => {
            // 9:30 PM in New York is already the next day in UTC
            const { page, context } = await openApp(browser, base, { clockTime: '2026-10-06T21:30:00-04:00' });
            const first = await page.evaluate(() => backupDb.backups.count());
            await page.reload(); await waitForStartup(page);
            await page.reload(); await waitForStartup(page);
            const after = await page.evaluate(() => backupDb.backups.count());
            assert(first === 2, `expected 2 backups after the first evening open, found ${first}`);
            assert(after === 2, `evening reloads added backups: ${first} → ${after}`);
            await context.close();
        }
    },
    // ---- s730: one set of date helpers, and Classroom after the clock change (Plan key B14) ----
    {
        name: 's730: one set of date helpers (New York time, the Mar 14 clock change, start-end no-school ranges)',
        fn: async ({ browser, base }) => {
            // 8:30 PM in New York on Thu Dec 10 is already Dec 11 in UTC
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-12-10T20:30:00-05:00' });
            const r = await page.evaluate(() => {
                const ni = [
                    { name: 'Fake break', type: 'break', start: '2026-12-21', end: '2027-01-01' },
                    { name: 'Fake delay', type: 'delay-2hr', start: '2027-01-05' },
                    { name: 'Fake older row', type: 'no-school', date: '2027-01-08' }
                ];
                return {
                    today: getTodayString(),
                    keepsDate: formatDateString('2026-12-10'),
                    utcEvening: formatDateString('2026-12-11T01:30:00.000Z'),
                    parsed: parseDateString('2026-12-10').getDate(),
                    plusOne: addDaysToDateString('2027-03-13', 1) + ' ' + addDaysToDateString('2027-03-14', 1) + ' ' + addDaysToDateString('2026-12-31', 1),
                    sixBefore: localDateTimeToISO('2027-03-12', '06:00'),
                    sixAfter: localDateTimeToISO('2027-03-15', '06:00'),
                    picker: localDateTimeToISO('2027-03-15T07:30'),
                    dueEnds: dueMoment('2026-12-10') > new Date(),
                    inBreak: isNoSchoolDate('2026-12-23', ni),
                    delayIsSchool: isNoSchoolDate('2027-01-05', ni) === false && isSchoolDate('2027-01-05', ni),
                    olderRow: isNoSchoolDate('2027-01-08', ni) && !isSchoolDate('2027-01-08', ni),
                    anyType: (nonInstructionalDayOn('2027-01-05', ni) || {}).name,
                    saturday: isSchoolDate('2027-01-09', ni),
                    nth: nthSchoolDayDate('2027-01-07', 2, ni),
                    pos: getSchoolDayPosition('2027-01-11', '2027-01-07', '2027-01-12', ni)
                };
            });
            assert(r.today === '2026-12-10', `today after 8 PM: ${r.today}`);
            assert(r.keepsDate === '2026-12-10', `formatDateString('2026-12-10') gave ${r.keepsDate} (UTC midnight is the evening before)`);
            assert(r.utcEvening === '2026-12-10', `a UTC time at 8:30 PM New York reads as ${r.utcEvening}`);
            assert(r.parsed === 10, `parseDateString('2026-12-10') is day ${r.parsed}`);
            assert(r.plusOne === '2027-03-14 2027-03-15 2027-01-01', `addDaysToDateString across the clock change / the year: ${r.plusOne}`);
            assert(r.sixBefore === '2027-03-12T11:00:00.000Z', `6:00 AM on Fri Mar 12 (standard time): ${r.sixBefore}`);
            assert(r.sixAfter === '2027-03-15T10:00:00.000Z', `6:00 AM on Mon Mar 15 (daylight time): ${r.sixAfter}`);
            assert(r.picker === '2027-03-15T11:30:00.000Z', `a datetime-local 7:30 AM on Mar 15: ${r.picker}`);
            assert(r.dueEnds, 'a task due today (date only) is already overdue at 8:30 PM');
            assert(r.inBreak, 'a day inside a start-end break is not a no-school day');
            assert(r.delayIsSchool, 'a 2-hour delay must stay a school day');
            assert(r.olderRow, 'an older no-school row stored as date (no start) is not read');
            assert(r.anyType === 'Fake delay', `nonInstructionalDayOn finds any type: ${r.anyType}`);
            assert(r.saturday === false, 'a Saturday counts as a school day');
            assert(r.nth === '2027-01-11', `school day 2 from Thu Jan 7 skips the older no-school row and the weekend: ${r.nth}`);
            assert(r.pos && r.pos.currentDay === 2 && r.pos.totalDays === 3, `getSchoolDayPosition: ${JSON.stringify(r.pos)}`);
            assert(errors.length === 0, 'page errors: ' + errors.join(' | '));
            await context.close();
        }
    },
    {
        name: 's730: Classroom "On start date" and "Scheduled" are 6:00 AM / the picked time after the Mar 14 clock change',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2027-03-10T09:00:00-05:00' });
            const pick = async (mode, start, scheduled) => page.evaluate(async ([mode, start, scheduled]) => {
                const course = document.getElementById('fe-classroom-course');
                course.innerHTML = '<option value="FAKE-COURSE">Fake course</option>';
                course.value = 'FAKE-COURSE';
                document.getElementById('fe-start-date').value = start;
                document.getElementById('fe-scheduled-time').value = scheduled || '';
                document.querySelectorAll('input[name="fe-publish-mode"]').forEach(r => { r.checked = r.value === mode; });
                state._classroomPendingCreate = {};
                pages.activityEdit.createCoursework();
                const p = state._classroomPendingCreate['FAKE-COURSE'] || {};
                return { publishState: p.publishState, scheduledTime: p.scheduledTime };
            }, [mode, start, scheduled]);
            const onStart = await pick('ON_START_DATE', '2027-03-16');
            assert(onStart.publishState === 'SCHEDULED', `On start date: ${JSON.stringify(onStart)}`);
            assert(onStart.scheduledTime === '2027-03-16T10:00:00.000Z', `6:00 AM EDT on Tue Mar 16 is 10:00 UTC; got ${onStart.scheduledTime} (the hard-coded -05:00 gives 11:00 UTC, 7 AM)`);
            const before = await pick('ON_START_DATE', '2027-03-12');
            assert(before.scheduledTime === '2027-03-12T11:00:00.000Z', `6:00 AM EST on Fri Mar 12 is 11:00 UTC; got ${before.scheduledTime}`);
            const sched = await pick('SCHEDULED', '2027-03-16', '2027-03-16T07:30');
            assert(sched.scheduledTime === '2027-03-16T11:30:00.000Z', `Scheduled 7:30 AM on Mar 16 goes to Classroom as 11:30 UTC; got ${sched.scheduledTime}`);
            assert(errors.length === 0, 'page errors: ' + errors.join(' | '));
            await context.close();
        }
    },
    {
        name: 's730: after 8 PM, today is still today (Snooze Tomorrow, Classroom due date, tasks due today, checkouts due today)',
        fn: async ({ browser, base }) => {
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
            const { page, errors, stub, context } = await openApp(browser, base, { localStorageInit: ls, clockTime: '2026-12-10T20:30:00-05:00' });
            const { studentIds } = await seedFakeData(page);

            // Snooze: "Tomorrow" is Fri Dec 11, and "Mon" is Dec 14
            const snooze = await page.evaluate(() => {
                const host = document.createElement('div'); const row = document.createElement('div'); host.appendChild(row); document.body.appendChild(host);
                pages.tasks.showSnoozeUI(1, row);
                const ui = host.querySelector('.snooze-ui');
                const out = { value: ui.querySelector('input').value, html: ui.innerHTML };
                host.remove();
                return out;
            });
            assert(snooze.value === '2026-12-11', `Snooze's Tomorrow at 8:30 PM Thu Dec 10: ${snooze.value}`);
            assert(/'2026-12-14'/.test(snooze.html), 'Snooze\'s Mon is not Mon Dec 14');

            // Classroom update: an end date of tomorrow is still in the future, so the due date is sent
            await page.evaluate(async () => {
                const course = document.getElementById('fe-classroom-course');
                course.innerHTML = '<option value="FAKE-COURSE">Fake course</option>'; course.value = 'FAKE-COURSE';
                const cw = document.getElementById('fe-classroom-cw');
                cw.innerHTML = '<option value="FAKE-CW">Fake work</option>'; cw.value = 'FAKE-CW';
                document.getElementById('fe-name').value = 'Fake assignment';
                document.getElementById('fe-end-date').value = '2026-12-11';
                await pages.activityEdit.updateCoursework();
            });
            const upd = stub.callsFor('update_classroom_coursework');
            assert(upd.length === 1, `expected one Classroom update call, got ${upd.length}`);
            assert(upd[0].body.dueDate === '2026-12-11', `the Classroom due date was not sent for tomorrow's end date: ${upd[0].body.dueDate}`);

            // A task due today (date only): listed under Today, not under Overdue, and shown as Dec 10
            const tasks = await page.evaluate(async () => {
                await db.tasks.add({ description: 'Fake task due today', dueDate: '2026-12-10', status: 'pending', priority: 'medium', type: 'manual', completed: false, createdAt: new Date().toISOString() });
                const read = async f => { pages.tasks.currentFilter = f; await pages.tasks.loadTasks(); return document.querySelector('.tasks-list').textContent; };
                return { today: await read('today'), overdue: await read('overdue'), all: await read('all') };
            });
            assert(/Fake task due today/.test(tasks.today), 'a task due today is missing from Today after 8 PM');
            assert(!/Fake task due today/.test(tasks.overdue), 'a task due today shows as Overdue before the day ends');
            assert(/Dec 10/.test(tasks.all) && !/Dec 9/.test(tasks.all), 'the task\'s due date is not shown as Dec 10');

            // A checkout due today: shown as Dec 10, not overdue yet
            const co = await page.evaluate(async sid => {
                await db.checkouts.add({ itemId: 9901, studentId: sid, checkedOutAt: new Date().toISOString(), dueDate: '2026-12-10' });
                await modals.loadActiveCheckouts(9901);
                const c = document.getElementById('checkouts-container');
                const card = c.firstElementChild;
                return { text: c.textContent, border: card ? card.style.borderColor : '' };
            }, studentIds[0]);
            assert(/Due Dec 10/.test(co.text), `the checkout's due date is not Dec 10: ${co.text.replace(/\s+/g, ' ').trim().slice(0, 120)}`);
            assert(!/color-error/.test(co.border), 'a checkout due today shows as overdue at 8:30 PM');
            assert(errors.length === 0, 'page errors: ' + errors.join(' | '));
            await context.close();
        }
    },
    {
        name: 's730: an older non-instructional row stored as date (no start) sets the schedule and the calendar',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-12-10T08:00:00-05:00' });
            const r = await page.evaluate(async () => {
                await db.settings.put({ key: 'non-instructional-days', value: [{ id: 1, name: 'Fake delay', type: 'delay-2hr', date: '2026-12-10' }] });
                const schedule = await pages.dashboard.autoDetectSchedule();
                pages.calendar.currentYear = 2026; pages.calendar.currentMonth = 11;
                await pages.calendar.render();
                const cal = (document.getElementById('page-calendar') || document.body).textContent;
                return { schedule, calendar: /Fake delay/.test(cal) };
            });
            assert(r.schedule === '2-hour-delay', `the schedule auto-detect missed the delay row: ${r.schedule}`);
            assert(r.calendar, 'the calendar does not label the older delay row');
            assert(errors.length === 0, 'page errors: ' + errors.join(' | '));
            await context.close();
        }
    },
    {
        name: 'dashboard: Wildcat Emails lists pending tasks instead of "Error loading tasks" (punch-list i148)',
        fn: async ({ browser, base }) => {
            // Automations off, so the dashboard shows the manual Wildcat email list
            const { page, errors, logs, context } = await openApp(browser, base);
            const { studentIds } = await seedFakeData(page);
            await page.evaluate(async sid => {
                await db.wildcatSchedule.add({ studentId: sid, targetDate: getTodayString(), status: 'pending', createdAt: new Date().toISOString() });
                await pages.dashboard.loadWildcatTasks();
            }, studentIds[0]);
            const withTask = await page.textContent('#wildcat-tasks-list');
            assert(!/Error loading tasks/.test(withTask), 'the Wildcat Emails box shows "Error loading tasks"');
            assert(/Ada Tester/.test(withTask) && /Sign-up Notification/.test(withTask), 'the pending sign-up email for the fake student is not listed');

            // With nothing pending, the box says so
            await page.evaluate(async () => { await db.wildcatSchedule.clear(); await pages.dashboard.loadWildcatTasks(); });
            const empty = await page.textContent('#wildcat-tasks-list');
            assert(/No pending .* emails/.test(empty), `expected the "No pending … emails" message, got: ${empty.trim().slice(0, 80)}`);

            const logged = logs.filter(l => /Error loading wildcat tasks/.test(l));
            assert(logged.length === 0, 'console: ' + logged.join(' | '));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'dashboard: the Wildcat Emails box hides when automations are on and shows when they are off (i148)',
        fn: async ({ browser, base }) => {
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { localStorageInit: ls });
            await seedFakeData(page);
            const isHidden = () => page.evaluate(() => {
                const s = document.getElementById('wildcat-tasks-list').closest('section');
                return !!s && s.classList.contains('hidden');
            });
            // Automations on: the dashboard opens with the box hidden
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(500);
            assert(await isHidden(), 'automations on, but the Wildcat Emails box is showing');

            // Automations off: the box shows
            await page.evaluate(async () => { localStorage.setItem('automations-enabled', 'false'); await pages.dashboard.loadWildcatTasks(); });
            assert(!(await isHidden()), 'automations off, but the Wildcat Emails box is hidden');

            // And back on: hidden again
            await page.evaluate(async () => { localStorage.setItem('automations-enabled', 'true'); await pages.dashboard.loadWildcatTasks(); });
            assert(await isHidden(), 'automations switched back on, but the Wildcat Emails box is showing');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'wildcat roster: only this year\'s Wildcat enrollment makes a student permanent; an old-year or removed one leaves them a drop-in (i132)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const { studentIds: s } = await seedFakeData(page);
            const r = await page.evaluate(async s => {
                const now = new Date().toISOString();
                const year = await getActiveSchoolYear();
                const today = getTodayString();
                // Liam: removed Wildcat enrollment; Maya: last year's only; Noah: this year's (permanent)
                await db.enrollments.add({ studentId: s[1], period: 'wildcat', schoolYear: year, createdAt: now, deletedAt: now });
                await db.enrollments.add({ studentId: s[2], period: 'wildcat', schoolYear: 'old-year-2019', createdAt: now });
                await db.enrollments.add({ studentId: s[3], period: 'wildcat', schoolYear: year, createdAt: now });
                for (const id of [s[1], s[2], s[3]]) await db.attendance.add({ studentId: String(id), date: today, period: 'wildcat', status: 'absent', createdAt: now });
                router.navigate('dashboard');
                await new Promise(res => setTimeout(res, 400));
                await pages.dashboard.loadWildcatRoster();
                const roster = document.getElementById('wildcat-noshows-list').textContent;
                await pages.dashboard.loadWildcatTasks();
                const tasks = document.getElementById('wildcat-tasks-list').textContent;
                // Notify Teachers: read the confirm text, send nothing
                localStorage.setItem('automations-enabled', 'true');
                localStorage.setItem('webhook_wildcat', 'https://script.google.com/macros/s/TEST/exec');
                let asked = '';
                window.confirm = m => { asked = m; return false; };
                await pages.dashboard.sendRosterNotifications();
                return { roster, tasks, asked };
            }, s);
            for (const [where, text] of Object.entries(r)) {
                assert(/Liam/.test(text) && /Maya/.test(text), `${where}: a student with only a removed or old-year Wildcat enrollment is missing: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
                assert(!/Noah/.test(text), `${where}: this year's Wildcat student is listed as a drop-in: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
            }
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'wildcat roster: Notify Teachers reads the reply: counts teacher and student emails, refused addresses; a failure or a lost reply is not called success (1-19, i236)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const { studentIds: s } = await seedFakeData(page);
            await page.evaluate(async s => {
                const now = new Date().toISOString();
                const today = getTodayString();
                for (const [i, id] of [s[1], s[2]].entries()) {
                    await db.students.update(id, { email: 'fake' + i + '@school.test', wildcatTeacherEmail: 'fake.teacher@school.test', wildcatTeacher: 'Fake Teacher' });
                    await db.attendance.add({ studentId: String(id), date: today, period: 'wildcat', status: 'absent', createdAt: now });
                }
                router.navigate('dashboard');
                await new Promise(res => setTimeout(res, 400));
                await pages.dashboard.loadWildcatRoster();
                window.__toasts = [];
                const orig = ui.showToast.bind(ui);
                ui.showToast = (m, type, ...r) => { window.__toasts.push(type + ': ' + String(m)); return orig(m, type, ...r); };
            }, s);
            const send = async () => page.evaluate(async () => {
                window.__toasts = [];
                window.confirm = () => true;
                await db.settings.delete('wildcat-notified-' + getTodayString());   // i314: each press here is a first send
                const btn = document.getElementById('btn-send-roster-emails');
                if (btn) { btn.disabled = false; btn.textContent = '📧 Notify Teachers'; }
                await pages.dashboard.sendRosterNotifications();
                for (let i = 0; i < 50 && !window.__toasts.length; i++) await new Promise(r => setTimeout(r, 100));
                return window.__toasts.slice();
            });
            // P29g's reply
            stub.reply('send_roster_notifications', { status: 'success', sent: 1, teacherSent: 1, studentSent: 2, rejected: 0, noEmail: 0, failed: 0 });
            let t = await send();
            assert(t.includes('success: ✅ Wildcat emails: 1 teacher email, 2 student emails sent.'), 'P29g reply: ' + t.join(' | '));
            stub.reply('send_roster_notifications', { status: 'success', sent: 1, teacherSent: 1, studentSent: 1, rejected: 1, noEmail: 1, failed: 0 });
            t = await send();
            assert(t.includes('warning: ⚠️ Wildcat emails: 1 teacher email, 1 student email sent, 2 refused (no email or wrong domain).'), 'P29g reply with refusals: ' + t.join(' | '));
            // Today's webhook (v52): teacher emails and refused addresses only
            stub.reply('send_roster_notifications', { status: 'success', sent: 1, rejected: 2, message: '2 address(es) outside the school domain were not emailed.' });
            t = await send();
            assert(t.includes('warning: ⚠️ Wildcat emails: 1 teacher email sent, 2 refused (no email or wrong domain).'), 'v52 reply: ' + t.join(' | '));
            // A script error, and a lost reply: not success
            stub.reply('send_roster_notifications', { status: 'error', message: 'Not enough email quota left today (1 left, 3 needed). Nothing was sent.' });
            t = await send();
            assert(t.some(x => x === 'error: Failed to send roster emails: Not enough email quota left today (1 left, 3 needed). Nothing was sent.') && !t.some(x => /^success/.test(x)), 'script error: ' + t.join(' | '));
            stub.raw('send_roster_notifications', '<html>lost</html>');
            t = await send();
            assert(t.some(x => /^error: Failed to send roster emails: No reply from Google/.test(x)) && !t.some(x => /^success/.test(x)), 'lost reply: ' + t.join(' | '));
            assert(stub.callsFor('send_roster_notifications').length === 5, 'a send was retried: ' + stub.callsFor('send_roster_notifications').length);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'settings: Automations has no Scheduled Grade Push, and auto-check times still save (1-03, D17)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await page.evaluate(() => router.navigate('settings'));
            await page.waitForTimeout(300);
            await page.click('button.tab-btn:has-text("Automations")');
            await page.waitForTimeout(300);
            const text = await page.textContent('#page-settings');
            assert(!/Scheduled Grade Push/.test(text), 'Settings still shows "Scheduled Grade Push to Classroom"');
            const leftovers = await page.evaluate(() => ({
                inputs: document.querySelectorAll('#auto-push-time-1, #auto-push-time-2').length,
                save: typeof pages.settings.saveAutoPushTimes
            }));
            assert(leftovers.inputs === 0 && leftovers.save === 'undefined', `push-time leftovers: ${JSON.stringify(leftovers)}`);

            // The neighbouring auto-check times are untouched
            await page.evaluate(() => { document.getElementById('auto-check-time-1').value = '07:45'; pages.settings.saveAutoCheckTimes(); });
            const saved = await page.evaluate(() => localStorage.getItem('auto-check-time-1'));
            assert(saved === '07:45', `auto-check time not saved (got ${saved})`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'data check: Settings → Data shows each table\'s count exactly, and no names (1-04)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            // Load the fake roster the same way she would on staging
            await page.evaluate(() => router.navigate('settings'));
            await page.setInputFiles('#import-file-input', new URL('./fixtures/fake-roster.json', import.meta.url).pathname);
            await page.waitForSelector('#import-replace-btn', { state: 'visible' });
            await page.click('#import-replace-btn');
            await waitForCount(page, 'students', 20);
            // Soft-delete one fake student so the "deleted" column has something to show
            await page.evaluate(async () => { const s = await db.students.toCollection().first(); await db.students.update(s.id, { deletedAt: new Date().toISOString() }); });
            await page.evaluate(() => router.navigate('settings'));
            await page.click('button.tab-btn:has-text("Data")');
            await page.waitForSelector('#data-check-body table');

            const shown = await page.$$eval('#data-check-body tr[data-table]', trs => Object.fromEntries(trs.map(tr => [tr.dataset.table, Number(tr.querySelector('.data-check-total').textContent)])));
            const actual = await page.evaluate(async () => Object.fromEntries(await Promise.all(db.tables.map(async t => [t.name, await t.count()]))));
            for (const [t, n] of Object.entries(actual)) assert(shown[t] === n, `${t}: screen shows ${shown[t]}, database has ${n}`);
            // The fake roster's own counts
            const fixture = { students: 20, enrollments: 20, teams: 5, teamMembers: 20, attendance: 7, activities: 2, checkpoints: 4, checkpointCompletions: 8, submissions: 10, classes: 2 };
            for (const [t, n] of Object.entries(fixture)) assert(shown[t] === n, `${t}: expected the fake roster's ${n}, screen shows ${shown[t]}`);
            const deletedCell = await page.textContent('#data-check-body tr[data-table="students"] td:nth-child(3)');
            assert(deletedCell.trim() === '1', `students deleted column shows "${deletedCell.trim()}", expected 1`);

            // Counts only: no student name appears on the card or in the copy text
            const names = await page.evaluate(async () => (await db.students.toArray()).flatMap(s => [s.firstName, s.lastName]).filter(Boolean));
            const cardText = await page.textContent('#data-check-card');
            const copyText = await page.evaluate(() => pages.settings._dataCheckText);
            const leaked = names.filter(n => cardText.includes(n) || copyText.includes(n));
            assert(leaked.length === 0, `${leaked.length} name(s) appear on the Data check`);
            assert(/students: 20 \(1 deleted\)/.test(copyText), 'copy text is missing the students line');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'import safety: a {"settings":[]} file is refused for Replace All, and nothing changes (1-01)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const before = await page.evaluate(async () => ({ students: await db.students.count(), backups: await backupDb.backups.count() }));
            await page.evaluate(() => router.navigate('settings'));
            await page.setInputFiles('#import-file-input', tempJson('settings-only', { settings: [] }));
            await page.waitForSelector('#import-replace-btn', { state: 'visible' });
            const disabled = await page.$eval('#import-replace-btn', b => b.disabled);
            assert(disabled, 'Replace All is not switched off for a settings-only file');
            const warning = await page.textContent('#import-preview-body');
            assert(/Replace All is switched off/.test(warning), 'the preview does not say why Replace All is off');
            // Even if it were called anyway, it must refuse
            await page.evaluate(() => pages.settings.executeImport('replace'));
            await page.waitForTimeout(300);
            const after = await page.evaluate(async () => ({ students: await db.students.count(), backups: await backupDb.backups.count() }));
            assert(after.students === before.students, `students changed: ${before.students} → ${after.students}`);
            assert(after.backups === before.backups, `a refused import still saved a snapshot (${before.backups} → ${after.backups})`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'import safety: a valid Replace All saves exactly 1 snapshot of the old data first (1-01)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const before = await page.evaluate(async () => ({ students: await db.students.count(), backups: await backupDb.backups.count() }));
            await page.evaluate(() => router.navigate('settings'));
            await page.setInputFiles('#import-file-input', new URL('./fixtures/fake-roster.json', import.meta.url).pathname);
            await page.waitForSelector('#import-replace-btn', { state: 'visible' });
            assert(!(await page.$eval('#import-replace-btn', b => b.disabled)), 'Replace All is switched off for a valid backup');
            await page.click('#import-replace-btn');
            await waitForCount(page, 'students', 20);
            const snap = await page.evaluate(async () => {
                const all = await backupDb.backups.orderBy('createdAt').toArray();
                const last = all[all.length - 1];
                return { count: all.length, slot: last.slot, label: last.label, students: JSON.parse(last.data).students.length };
            });
            assert(snap.count === before.backups + 1, `expected 1 new snapshot, found ${snap.count - before.backups}`);
            assert(snap.slot === 'safety' && /Before import \(Replace All\)/.test(snap.label), `snapshot label: ${snap.label}`);
            assert(snap.students === before.students, `snapshot holds ${snap.students} students, expected the ${before.students} from before`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'import safety: Sync Setup Only never removes or overwrites this device\'s newer students (1-01)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const { studentIds } = await seedFakeData(page);
            // Give this device's students local changes the backup doesn't have, plus one student the backup lacks
            const mine = await page.evaluate(async ids => {
                const later = new Date(Date.now() + 60000).toISOString();
                for (const id of ids) await db.students.update(id, { firstName: `LocalEdit${id}`, updatedAt: later });
                const extra = await db.students.add({ firstName: 'OnlyHere', lastName: 'Fixture', name: 'OnlyHere Fixture', classId: 1, status: 'active', createdAt: later, updatedAt: later });
                ids.push(extra);
                return (await db.students.bulkGet(ids)).map(s => `${s.id}:${s.firstName}`);
            }, studentIds);
            studentIds.push(Number(mine[mine.length - 1].split(':')[0]));
            await page.evaluate(() => router.navigate('settings'));
            await page.setInputFiles('#import-file-input', new URL('./fixtures/fake-roster.json', import.meta.url).pathname);
            await page.waitForSelector('#import-setup-btn', { state: 'visible' });
            await page.click('#import-setup-btn');
            await page.waitForTimeout(800);
            const now = await page.evaluate(async ids => (await db.students.bulkGet(ids)).map(s => s ? `${s.id}:${s.firstName}` : 'missing'), studentIds);
            const lost = mine.filter((m, i) => m !== now[i]);
            assert(lost.length === 0, `${lost.length} of this device's ${mine.length} fake students were removed or overwritten`);
            const n = await page.evaluate(() => db.students.count());
            assert(n >= 20, `expected the backup's other students to be added (count ${n})`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'backup export: the password is typed twice; a mismatch or a short one exports nothing (1-02)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const tryExport = async answers => {
                await page.evaluate(a => { window.__promptCalls = 0; window.prompt = () => { window.__promptCalls++; return a.shift() ?? null; }; }, answers);
                const download = page.waitForEvent('download', { timeout: 2000 }).then(() => true).catch(() => false);
                await page.evaluate(() => pages.settings.exportData());
                return { downloaded: await download, prompts: await page.evaluate(() => window.__promptCalls) };
            };
            const mismatch = await tryExport(['fake-pass-1234', 'fake-pass-9999']);
            assert(!mismatch.downloaded && mismatch.prompts === 2, `mismatch: downloaded=${mismatch.downloaded}, prompts=${mismatch.prompts}`);
            const short = await tryExport(['short']);
            assert(!short.downloaded && short.prompts === 1, `short password: downloaded=${short.downloaded}, prompts=${short.prompts}`);
            const matched = await tryExport(['fake-pass-1234', 'fake-pass-1234']);
            assert(matched.downloaded && matched.prompts === 2, `matched: downloaded=${matched.downloaded}, prompts=${matched.prompts}`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'backup export: a matched-password export re-imports on a fresh copy (1-02)',
        fn: async ({ browser, base }) => {
            const a = await openApp(browser, base);
            await seedFakeData(a.page);
            const n = await a.page.evaluate(() => db.students.count());
            await a.page.evaluate(() => { const ans = ['fake-pass-1234', 'fake-pass-1234']; window.prompt = () => ans.shift() ?? null; });
            const [download] = await Promise.all([a.page.waitForEvent('download'), a.page.evaluate(() => pages.settings.exportData())]);
            const file = path.join(os.tmpdir(), `shopflow-test-${process.pid}-export.json`);
            await download.saveAs(file);
            await a.context.close();

            const b = await openApp(browser, base);
            await b.page.evaluate(() => { window.prompt = () => 'fake-pass-1234'; });
            await b.page.evaluate(() => router.navigate('settings'));
            await b.page.setInputFiles('#import-file-input', file);
            await b.page.waitForSelector('#import-replace-btn', { state: 'visible' });
            await b.page.click('#import-replace-btn');
            await waitForCount(b.page, 'students', n);
            assert(real(b.errors).length === 0, 'page errors: ' + real(b.errors).join(' | '));
            await b.context.close();
        }
    },
    {
        name: 'grading tab: level descriptors are found by skill id, so a renamed or re-capitalised skill keeps them (1-05)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const { classId, activityId } = await seedFakeData(page);
            await page.evaluate(async ({ classId, activityId }) => {
                const now = new Date().toISOString();
                const renamed = await db.skills.add({ name: 'Fake Safety Practices', category: 'Fake', createdAt: now });
                const oldRecord = await db.skills.add({ name: 'Fake Sketching', category: 'Fake', createdAt: now });
                await db.activitySkills.bulkAdd([{ activityId, skillId: renamed }, { activityId, skillId: oldRecord }]);
                await db.activities.update(activityId, { skillsAssessed: [
                    // The guide used different capitals and an older name; the id is what matters
                    { skillName: 'FAKE SAFETY (old name)', skillId: renamed, checkpoints: [], levels: { Proficient: 'Fake descriptor for safety' } },
                    // An older record with no skillId still matches by name, ignoring case
                    { skillName: 'fake sketching', checkpoints: [], levels: { Proficient: 'Fake descriptor for sketching' } }
                ] });
                // The observation panels only show in mastery mode (row 3-01 will add the switch)
                await db.settings.put({ key: 'mastery-mode-' + classId, value: 'current-best' });
                state.selectedActivity = activityId;
                state.activityDetailInitialTab = 'grading';
                router.navigate('activity-detail');
            }, { classId, activityId });
            await page.waitForSelector('#ad-tab-grading .mastery-obs-section', { state: 'attached', timeout: 5000 });
            const text = await page.textContent('#ad-tab-grading');
            assert(/Fake descriptor for safety/.test(text), 'the renamed skill lost its level descriptors');
            assert(/Fake descriptor for sketching/.test(text), 'an older record without a skill id lost its level descriptors');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'sync: an edit made during a slow upload is uploaded on the next cycle (1-14, push race)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const a = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(a.page);
            stub.delay('save_to_drive', 1500);
            await a.page.evaluate(() => { driveSync.DEBOUNCE_MS = 300; driveSync.markDirty(); });
            // Wait for the slow upload to start, then edit while it's in flight
            for (let i = 0; i < 50 && stub.callsFor('save_to_drive').length < 1; i++) await a.page.waitForTimeout(100);
            assert(stub.callsFor('save_to_drive').length === 1, 'the first upload never started');
            await a.page.evaluate(async () => {
                await db.students.add({ firstName: 'Late', lastName: 'Edit', name: 'Late Edit', classId: 1, status: 'active', createdAt: new Date().toISOString() });
                driveSync.markDirty();
            });
            for (let i = 0; i < 60 && stub.callsFor('save_to_drive').length < 2; i++) await a.page.waitForTimeout(100);
            await a.page.waitForTimeout(1700); // let the second (slow) upload finish
            const uploads = stub.callsFor('save_to_drive').length;
            assert(uploads === 2, `expected the edit to be uploaded in 1 more upload (2 in total), saw ${uploads}`);
            // The other device receives the edit
            const b = await openApp(browser, base, { stub, localStorageInit: ls });
            await b.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await b.page.evaluate(() => driveSyncPull.checkOnLoad());
            const n = await b.page.evaluate(() => db.students.count());
            assert(n === 5, `the other device has ${n} students, expected 5 (4 + the edit made during the upload)`);
            assert(real(a.errors).length === 0 && real(b.errors).length === 0, 'page errors: ' + real(a.errors.concat(b.errors)).join(' | '));
            await a.context.close(); await b.context.close();
        }
    },
    {
        name: 'sync: a pull still applies when the two devices\' clocks disagree (1-14, pull clock)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const a = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(a.page);
            await a.page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            const pcStamp = stub.driveFiles.PC && stub.driveFiles.PC.timestamp;
            assert(pcStamp, 'device A did not upload');
            // Device B's clock runs an hour fast; it last applied an older upload from A
            const hour = 3600000;
            const b = await openApp(browser, base, { stub, localStorageInit: { ...ls,
                'last-drive-sync-received': new Date(Date.now() + hour).toISOString(),
                'last-drive-sync-remote-ts': new Date(Date.now() - hour).toISOString() } });
            await b.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            const first = await b.page.evaluate(() => driveSyncPull.checkOnLoad());
            const n = await b.page.evaluate(() => db.students.count());
            assert(first === 'applied' && n === 4, `skewed clock: pull returned "${first}", device B has ${n} students (expected applied, 4)`);
            // The same upload is not applied twice
            const again = await b.page.evaluate(() => driveSyncPull.checkOnLoad());
            assert(again === 'none', `the same upload was pulled again ("${again}")`);
            const remembered = await b.page.evaluate(() => localStorage.getItem('last-drive-sync-remote-ts'));
            assert(remembered === pcStamp, 'device B did not remember the other device\'s timestamp');
            await a.context.close(); await b.context.close();
        }
    },
    {
        name: 'mastery engine: spec acceptance tests 1-4 and 8 (the weighted average), back-dated corrections, removed ratings skipped (3-06)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const cfg = masteryEngine.mergeConfig(null);
                const at = i => new Date(Date.UTC(2026, 9, 1, 12, i)).toISOString();
                const obs = ratings => ratings.map((rating, i) => ({ id: i + 1, rating, createdAt: at(i) }));
                const h = (ratings, c = cfg) => masteryEngine.scoreHistory(obs(ratings), c, 'weighted-average');
                const out = {};
                out.t1 = h(['Proficient']);
                out.t2 = h(['Developing', 'Proficient', 'Proficient', 'Advanced']).steps.map(s => s.score);
                out.t3 = h(['Proficient', 'Developing']).steps.map(s => s.score);
                const slide = h(['Advanced', ...Array(40).fill('Beginning')]).steps.map(s => s.score);
                out.t4 = { first: h(['Beginning']).score, last: slide[slide.length - 1], min: Math.min(...slide), falling: slide.every((x, i) => i === 0 || x <= slide[i - 1]) };
                out.t8 = h(['Beginning', 'Proficient']).raw;
                // A back-dated correction inserts where it belongs: D (1 Oct), A (3 Oct), then P observed 2 Oct
                out.backdated = masteryEngine.scoreHistory([
                    { id: 1, rating: 'Developing', createdAt: '2026-10-01T12:00:00.000Z' },
                    { id: 2, rating: 'Advanced', createdAt: '2026-10-03T12:00:00.000Z' },
                    { id: 3, rating: 'Proficient', createdAt: '2026-10-04T12:00:00.000Z', observedAt: '2026-10-02T12:00:00.000Z' }
                ], cfg, 'weighted-average').steps.map(s => s.rating[0]).join('');
                out.removed = masteryEngine.scoreHistory([{ id: 1, rating: 'Proficient', createdAt: at(0) }, { id: 2, rating: 'Beginning', createdAt: at(1), deletedAt: at(2) }], cfg, 'weighted-average').score;
                out.levels = [80.3, 83.3, 77.5, 60, 59, 92.5].map(x => masteryEngine.levelFor(x, cfg));
                out.best = masteryEngine.scoreHistory(obs(['Advanced', 'Beginning']), cfg, 'current-best').score;
                return out;
            });
            assert(r.t1.score === 85 && r.t1.raw === 85, 'test 1: ' + JSON.stringify(r.t1));
            assert(JSON.stringify(r.t2) === JSON.stringify([70, 79.8, 83.2, 94.1]), 'test 2: ' + JSON.stringify(r.t2));
            assert(JSON.stringify(r.t3) === JSON.stringify([85, 79]), 'test 3: ' + JSON.stringify(r.t3));
            assert(r.t4.first === 50 && r.t4.last === 50 && r.t4.min >= 50 && r.t4.falling, 'test 4: ' + JSON.stringify(r.t4));
            assert(Math.abs(r.t8 - 72.75) < 1e-9, 'test 8: ' + r.t8);
            assert(r.backdated === 'DPA', 'back-dated order: ' + r.backdated);
            assert(r.removed === 85, 'a removed rating counted: ' + r.removed);
            assert(JSON.stringify(r.levels) === JSON.stringify(['Proficient', 'Proficient', 'Proficient', 'Developing', 'Beginning', 'Advanced']), 'levels: ' + JSON.stringify(r.levels));
            assert(r.best === 100, 'current-best: ' + r.best);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'progressbook numbers: one list, one box each; digits only; no two students share one; the count of active students without a number reaches 0 (3-04)',
        fn: async ({ browser, base }) => {
            const ls = { 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const { page, errors, context } = await openApp(browser, base, { localStorageInit: ls });
            const ids = await seedFakeData(page);
            // One archived fake student: not in the list, not counted
            await page.evaluate(() => db.students.add({ firstName: 'Fake', lastName: 'Archived', name: 'Fake Archived', status: 'archived', createdAt: new Date().toISOString() }));
            await page.evaluate(() => { window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, t, d) => { window.__toasts.push({ m, t }); return orig(m, t, d); }; });
            await page.evaluate(() => router.navigate('students'));
            await page.evaluate(() => pages.students.openProgressbookNumbers());
            const boxes = () => page.$$eval('#progressbook-list .progressbook-input', els => els.map(e => ({ id: parseInt(e.dataset.studentId), v: e.value })));
            const summary = () => page.textContent('#progressbook-summary');
            let b = await boxes();
            assert(b.length === 4, `boxes: ${b.length} (expected the 4 active fake students)`);
            assert(/^0 of 4 active students have a number; 4 without one\.$/.test(await summary()), 'summary: ' + await summary());
            const fill = vals => page.evaluate(vals => { const inputs = document.querySelectorAll('#progressbook-list .progressbook-input'); vals.forEach((v, i) => { if (v !== null) inputs[i].value = v; }); }, vals);
            const saved = () => page.evaluate(() => db.students.toArray().then(all => all.filter(s => s.status !== 'archived').map(s => s.progressbookId || '')));
            // Letters are refused; nothing saved
            await fill(['1001', 'l002', null, null]);
            await page.evaluate(() => pages.students.saveProgressbookNumbers());
            assert((await page.evaluate(() => window.__toasts)).some(x => x.t === 'error' && /digits only.*Nothing was saved/.test(x.m)), 'letters not refused');
            assert((await saved()).every(v => v === ''), 'a refused save wrote numbers');
            // Two students with one number are refused; nothing saved
            await fill(['1001', '1001', null, null]);
            await page.evaluate(() => pages.students.saveProgressbookNumbers());
            assert((await page.evaluate(() => window.__toasts)).some(x => x.t === 'error' && /can't share a Progressbook number/.test(x.m)), 'duplicate not refused');
            assert((await saved()).every(v => v === ''), 'a refused duplicate wrote numbers');
            // Three good numbers save (a space is ignored); the list and count update; the change will sync
            await page.evaluate(() => { driveSync._dirty = false; });
            await fill(['1001', '1 002', '1003', null]);
            await page.evaluate(() => pages.students.saveProgressbookNumbers());
            assert(/^3 of 4 active students have a number; 1 without one\.$/.test(await summary()), 'summary after save: ' + await summary());
            const s1 = await saved();
            assert(s1.filter(v => v).sort().join(',') === '1001,1002,1003', 'saved: ' + JSON.stringify(s1));
            assert(await page.evaluate(() => driveSync._dirty === true), 'the save was not marked for sync');
            const stamped = await page.evaluate(() => db.students.toArray().then(all => all.filter(s => s.progressbookId).every(s => s.updatedAt)));
            assert(stamped, 'a saved number has no updatedAt, so it would not sync');
            // "Only students with no number" shows the one left; Enter in a box moves to the next
            await page.check('#progressbook-missing-only');
            b = await boxes();
            assert(b.length === 1 && b[0].v === '', 'missing-only filter: ' + JSON.stringify(b));
            await page.uncheck('#progressbook-missing-only');
            await page.focus('#progressbook-list .progressbook-input >> nth=0');
            await page.keyboard.press('Enter');
            const focusedIndex = await page.evaluate(() => [...document.querySelectorAll('#progressbook-list .progressbook-input')].indexOf(document.activeElement));
            assert(focusedIndex === 1, 'Enter did not move to the next box: ' + focusedIndex);
            // The last one through the student's own edit dialog; a taken number is refused there too
            const lastId = await page.evaluate(() => db.students.toArray().then(all => all.find(s => s.status !== 'archived' && !s.progressbookId).id));
            await page.evaluate(() => pages.students.closeProgressbookNumbers());
            await page.evaluate(id => modals.showEditStudent(id), lastId);
            await page.waitForTimeout(300);
            await page.evaluate(() => { document.getElementById('student-progressbook-id').value = '1001'; });
            await page.evaluate(() => modals.saveStudent());
            assert((await page.evaluate(() => window.__toasts)).some(x => /already belongs to another student/.test(x.m)), 'the edit dialog took a used number');
            await page.evaluate(() => { document.getElementById('student-progressbook-id').value = '1004'; });
            await page.evaluate(() => modals.saveStudent());
            await page.waitForTimeout(300);
            assert((await page.evaluate(id => db.students.get(id), lastId)).progressbookId === '1004', 'the edit dialog did not save the number');
            await page.evaluate(() => pages.students.openProgressbookNumbers());
            assert(/^4 of 4 active students have a number; 0 without one\.$/.test(await summary()), 'final summary: ' + await summary());
            // It never goes to the webhook: the files that build request bodies mention it only in the student dialog
            const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
            const others = ['js/pages/activities.js', 'js/pages/attendance.js', 'js/pages/activityDetail.js', 'js/pages/dashboard.js', 'js/features/formImport.js'].filter(f => /progressbookId/.test(read(f)));
            const modalLines = read('js/ui/modals.js').split('\n').filter(l => /progressbookId/.test(l));
            assert(others.length === 0 && modalLines.length === 6 && modalLines.every(l => /student-progressbook-id|const progressbookId|progressbookId === null|if \(progressbookId\)|s\.progressbookId|progressbookId: progressbookId/.test(l)), 'progressbookId outside the student dialog: ' + others.join(', ') + ' ' + modalLines.length);
            const helper = await page.evaluate(() => document.getElementById('student-progressbook-id').parentElement.querySelector('.form-helper').textContent);
            assert(helper === 'For the Progressbook grade exports. Kept in ShopFlow and its encrypted sync copy; never sent to the Student Hub or Classroom.', 'the number box helper: ' + helper);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'mastery engine: acceptance tests 7a-7c, 9, 12, 13 (opportunity set, two categories, the two flags) (3-06)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const today = '2026-10-15';
                const skills = [];
                for (let i = 1; i <= 15; i++) skills.push({ id: i, name: `Fake Tech ${i}`, category: 'Design' });
                for (let i = 16; i <= 20; i++) skills.push({ id: i, name: `Fake Prof ${i}`, category: 'Professional' });
                const all = skills.map(s => s.id);
                const activity = (id, endDate, ids, classId = 1) => ({ id, classId, name: `Fake Activity ${id}`, endDate, skillsAssessed: ids.map(skillId => ({ skillId })) });
                // Every skill starts at Beginning (one observation), then the raised ones get one Proficient
                const slacker = raised => {
                    const obs = [];
                    for (const id of all) obs.push({ id: obs.length + 1, studentId: '7', skillId: id, activityId: 1, rating: 'Beginning', createdAt: '2026-10-01T12:00:00.000Z' });
                    for (const id of raised) obs.push({ id: obs.length + 1, studentId: 7, skillId: String(id), activityId: 1, rating: 'Proficient', createdAt: '2026-10-10T12:00:00.000Z' });
                    const res = masteryEngine.compute({ skills, skillObservations: obs, activities: [activity(1, '2026-10-12', all)], activitySkills: [], checkpoints: [], studentIds: [7] }, 1, { today });
                    const st = res.students[0];
                    return { t: st.technical.grade, p: st.professional.grade, final: Math.round((0.7 * st.technical.mean + 0.3 * st.professional.mean) * 100) / 100 };
                };
                const out = { a: slacker([1, 2, 3, 4]), b: slacker([1, 2, 3, 16]), c: slacker([16, 17, 18, 19]) };
                // 9: ten opportunity skills and no evidence at all → 50, not "no grade"; a skill not yet taught doesn't count
                const r9 = masteryEngine.compute({ skills, skillObservations: [], activities: [activity(1, '2026-10-12', all.slice(0, 10)), activity(2, '2026-11-20', [11, 12])], activitySkills: [], checkpoints: [], studentIds: [7] }, 1, { today });
                out.t9 = { grade: r9.students[0].technical.grade, count: r9.students[0].technical.count, prof: r9.students[0].professional.grade };
                // A live activity link and a due checkpoint also open skills; retired skills and other classes don't count
                const hidden = skills.map(s => (s.id === 3 ? { ...s, retiredAt: '2026-11-05T00:00:00.000Z' } : s));
                const rOpen = masteryEngine.compute({ skills: hidden, skillObservations: [], activities: [activity(1, '2026-10-12', []), activity(2, '2026-11-20', []), activity(9, '2026-10-01', [5], 2)], activitySkills: [{ activityId: 1, skillId: 1 }, { activityId: 1, skillId: 3 }, { activityId: 1, skillId: 4, deletedAt: 'x' }], checkpoints: [{ activityId: 2, suggestedDate: '2026-10-05', skillsAssessable: [2] }], studentIds: [7] }, 1, { today });
                out.open = rOpen.opportunity.slice().sort().join(',');
                // Overrides: the class closes 1; student 7 gets 6 opened
                const rOv = masteryEngine.compute({ skills, skillObservations: [], activities: [activity(1, '2026-10-12', [1, 2])], activitySkills: [], checkpoints: [], studentIds: [7, 8] }, 1, { today, overrides: { closed: [1], students: { 7: { open: [6] } } } });
                out.ov = rOv.students.map(s => s.technical.skills.map(x => x.skillId).join('+')).join(' / ');
                // 12: three professional skills open → flagged; five → not
                out.t12 = [
                    masteryEngine.compute({ skills, skillObservations: [], activities: [activity(1, '2026-10-12', [16, 17, 18, 1])], activitySkills: [], checkpoints: [], studentIds: [7] }, 1, { today }).flags.professionalFloor,
                    masteryEngine.compute({ skills, skillObservations: [], activities: [activity(1, '2026-10-12', [16, 17, 18, 19, 20])], activitySkills: [], checkpoints: [], studentIds: [7] }, 1, { today }).flags.professionalFloor.flagged
                ];
                // 13: a due contract with two professional skills; student 8 has no rating for skill 17 on it
                const obs13 = [
                    { id: 1, studentId: 7, skillId: 16, activityId: 1, rating: 'Proficient', createdAt: '2026-10-10T12:00:00.000Z' },
                    { id: 2, studentId: 7, skillId: 17, activityId: 1, rating: 'Proficient', createdAt: '2026-10-10T12:00:00.000Z' },
                    { id: 3, studentId: 8, skillId: 16, activityId: 1, rating: 'Proficient', createdAt: '2026-10-10T12:00:00.000Z' },
                    { id: 4, studentId: 8, skillId: 17, activityId: 2, rating: 'Proficient', createdAt: '2026-10-10T12:00:00.000Z' },
                    { id: 5, studentId: 7, skillId: 16, activityId: 1, rating: 'Advanced', createdAt: '2026-10-11T12:00:00.000Z', deletedAt: '2026-10-11T13:00:00.000Z' }
                ];
                out.t13 = masteryEngine.compute({ skills, skillObservations: obs13, activities: [activity(1, '2026-10-12', [16, 17, 1]), activity(2, '2026-11-20', [17])], activitySkills: [], checkpoints: [], studentIds: [7, 8] }, 1, { today }).flags.missingProfessional;
                out.off = masteryEngine.compute({ skills, skillObservations: [], activities: [], activitySkills: [], checkpoints: [], studentIds: [7] }, 1, { today, mode: 'off' }).off;
                return out;
            });
            assert(r.a.t === 56.07 && r.a.p === 50 && r.a.final === 54.25, 'test 7a: ' + JSON.stringify(r.a));
            assert(r.b.t === 54.55 && r.b.p === 54.55 && r.b.final === 54.55, 'test 7b: ' + JSON.stringify(r.b));
            assert(r.c.t === 50 && r.c.p === 68.2 && r.c.final === 55.46, 'test 7c: ' + JSON.stringify(r.c));
            assert(r.t9.grade === 50 && r.t9.count === 10 && r.t9.prof === null, 'test 9: ' + JSON.stringify(r.t9));
            assert(r.open === '1,2', 'opportunity from links and checkpoints (retired 3, removed link 4, other class 5 left out): ' + r.open);
            assert(r.ov === '2+6 / 2', 'overrides: ' + r.ov);
            assert(r.t12[0].flagged === true && r.t12[0].count === 3 && r.t12[1] === false, 'test 12: ' + JSON.stringify(r.t12));
            assert(r.t13.length === 1 && r.t13[0].activityId === '1' && r.t13[0].skillId === '17' && r.t13[0].missing === 1 && r.t13[0].studentIds[0] === '8', 'test 13: ' + JSON.stringify(r.t13));
            assert(r.off === true, 'mode off still graded');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'mastery engine: from the database, a config change and a removed middle rating recompute; nothing is written (tests 5, 6; 3-06)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId, activityId, s0 }) => {
                const now = new Date().toISOString();
                const yesterday = formatDateString(new Date(Date.now() - 86400000));
                const skillId = await db.skills.add({ name: 'Fake Engine Skill', category: 'Design', createdAt: now });
                await db.activities.update(activityId, { endDate: yesterday, skillsAssessed: [{ skillId, skillName: 'Fake Engine Skill' }] });
                const obsIds = [];
                for (const [i, rating] of ['Developing', 'Proficient', 'Proficient', 'Advanced'].entries()) {
                    obsIds.push(await db.skillObservations.add({ studentId: s0, skillId, activityId, checkpointId: null, rating, evidenceType: 'checkpoint_conversation', createdAt: new Date(Date.UTC(2026, 9, 1 + i, 12)).toISOString(), updatedAt: now }));
                }
                const dump = async () => JSON.stringify(await Promise.all(['skillLevels', 'skillObservations', 'settings', 'students'].map(t => db.table(t).toArray())));
                const score = res => res.students.find(s => String(s.studentId) === String(s0)).technical.skills.find(x => x.skillId === String(skillId)).score;
                const out = {};
                out.off = (await masteryEngine.recomputeAll(classId)).off;          // no mastery-mode row: off
                await setClassMasteryMode(classId, 'weighted-average');
                const before = await dump();
                const r1 = await masteryEngine.recomputeAll(classId);
                await masteryEngine.recomputeSkillScore(s0, skillId, classId);
                out.unchanged = (await dump()) === before;
                out.s1 = score(r1);
                out.others = r1.students.filter(s => String(s.studentId) !== String(s0)).map(s => s.technical.grade);
                out.count = r1.students.length;
                await db.settings.put({ key: 'mastery-config-' + classId, value: { levelValues: { proficient: 80 } }, updatedAt: now });
                out.s2 = score(await masteryEngine.recomputeAll(classId));
                out.one = (await masteryEngine.recomputeSkillScore(s0, skillId, classId)).steps.map(s => s.score);
                await db.settings.delete('mastery-config-' + classId);
                await db.skillObservations.update(obsIds[1], { deletedAt: now, updatedAt: now });
                out.s3 = (await masteryEngine.recomputeSkillScore(String(s0), String(skillId), classId)).steps.map(s => s.score);
                return out;
            }, { classId: ids.classId, activityId: ids.activityId, s0: ids.studentIds[0] });
            assert(r.off === true, 'a class with no mastery-mode row was graded');
            assert(r.s1 === 94.1 && r.count === 4 && r.others.every(g => g === 50), 'default config: ' + JSON.stringify(r));
            assert(r.s2 === 92.6 && JSON.stringify(r.one) === JSON.stringify([70, 76.5, 78.8, 92.6]), 'test 5 (proficient 80): ' + JSON.stringify({ s2: r.s2, one: r.one }));
            assert(JSON.stringify(r.s3) === JSON.stringify([70, 79.8, 92.9]), 'test 6 (removed middle rating): ' + JSON.stringify(r.s3));
            assert(r.unchanged, 'the engine wrote to the database');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'students: editing an archived student keeps them archived (i166); a new student starts active',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async sid => {
                await db.students.update(sid, { status: 'archived', updatedAt: new Date().toISOString() });
                await modals.showEditStudent(sid);
                await new Promise(res => setTimeout(res, 300));
                document.getElementById('student-email').value = 'changed@example.test';
                await modals.saveStudent();
                const edited = await db.students.get(sid);
                await modals.showAddStudent();
                document.getElementById('student-first-name').value = 'Fake';
                document.getElementById('student-last-name').value = 'Newstudent';
                document.getElementById('student-class-id').value = String(edited.classId);
                document.querySelector('.student-period-checkbox[value="1"]').checked = true;
                await modals.saveStudent();
                const added = (await db.students.toArray()).find(s => s.lastName === 'Newstudent');
                return { status: edited.status, email: edited.email, added: added && added.status };
            }, ids.studentIds[0]);
            assert(r.email === 'changed@example.test', 'the edit did not save: ' + JSON.stringify(r));
            assert(r.status === 'archived', 'editing an archived student un-archived them: ' + r.status);
            assert(r.added === 'active', 'a new student did not start active: ' + r.added);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'students CSV: the Class column shows the class each enrollment period belongs to (i167)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                const files = [];
                window.downloadCSV = (content, filename) => files.push({ content, filename });
                await pages.students.exportToCSV(false);
                await pages.students.exportToCSV(true);
                return files.map(f => f.content.trim().split('\n'));
            });
            const [full, ferpa] = r;
            assert(full.length === 5 && full.slice(1).every(l => l.split(',')[3] === 'Test Engineering 1'), 'full export Class column:\n' + full.join('\n'));
            assert(ferpa.length === 5 && ferpa.slice(1).every(l => l.split(',')[1] === 'Test Engineering 1'), 'FERPA-safe export Class column:\n' + ferpa.join('\n'));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'students: Undo after the deletion has synced keeps the student, in both sync directions (i166 follow-up)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async sid => {
                const pause = ms => new Promise(res => setTimeout(res, ms));
                await db.students.update(sid, { status: 'archived' });
                await pages.students.deleteStudent(sid);
                const deletedCopy = await db.students.get(sid);      // what the other device holds after syncing the delete
                await pause(20);
                const undo = [...document.querySelectorAll('#toast-container button')].find(b => b.textContent === 'Undo');
                undo.click();
                await pause(300);
                const undone = await db.students.get(sid);
                // 1. This device pulls the other device's copy, which still has the deletion.
                await driveSync.applyPulledData({ students: [deletedCopy] });
                const afterPullHere = await db.students.get(sid);
                // 2. The other device (still deleted) pulls this device's undone copy.
                await db.students.put(deletedCopy);
                await driveSync.applyPulledData({ students: [undone] });
                const afterPullThere = await db.students.get(sid);
                return { undone, afterPullHere, afterPullThere, deletedAt: deletedCopy.deletedAt };
            }, ids.studentIds[0]);
            assert(r.undone.restoredAt && r.undone.restoredAt > r.deletedAt && r.undone.updatedAt === r.undone.restoredAt, 'Undo did not set restoredAt/updatedAt: ' + JSON.stringify(r.undone));
            assert(r.undone.status === 'archived' && !r.undone.deletedAt, 'Undo did not bring back the archived student: ' + JSON.stringify(r.undone));
            assert(!r.afterPullHere.deletedAt && r.afterPullHere.status === 'archived', 'the other device\'s older deletion won here: ' + JSON.stringify(r.afterPullHere));
            assert(!r.afterPullThere.deletedAt && r.afterPullThere.status === 'archived', 'the Undo did not reach the other device: ' + JSON.stringify(r.afterPullThere));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'deleted items: Restore brings a student back with the status they had; older deletions come back active',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ([archivedId, oldId]) => {
                await db.students.update(archivedId, { status: 'archived' });
                await pages.students.deleteStudent(archivedId);
                // Deleted before this fix: no statusBeforeDelete stored
                await db.students.update(oldId, { status: 'deleted', deletedAt: new Date().toISOString() });
                await pages.settings.restoreItem('students', archivedId);
                await pages.settings.restoreItem('students', oldId);
                return { archived: await db.students.get(archivedId), old: await db.students.get(oldId) };
            }, [ids.studentIds[0], ids.studentIds[1]]);
            assert(!r.archived.deletedAt && r.archived.status === 'archived', 'Restore did not keep the archived status: ' + JSON.stringify(r.archived));
            assert(r.archived.restoredAt && r.archived.updatedAt === r.archived.restoredAt, 'Restore did not set restoredAt/updatedAt: ' + JSON.stringify(r.archived));
            assert(!r.old.deletedAt && r.old.status === 'active', 'an older deletion did not come back active: ' + JSON.stringify(r.old));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'settings: the Auto-Sync switch reacts once per tap, however many times Settings was opened (i173)',
        fn: async ({ browser, base }) => {
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'false', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { localStorageInit: ls });
            for (let i = 0; i < 3; i++) {
                await page.evaluate(() => router.navigate('dashboard'));
                await page.waitForTimeout(200);
                await page.evaluate(() => router.navigate('settings'));
                await page.waitForTimeout(400);
            }
            const r = await page.evaluate(async () => {
                const toasts = [];
                const orig = ui.showToast.bind(ui);
                ui.showToast = (m, t, d) => { toasts.push(m); return orig(m, t, d); };
                let dirty = 0;
                const origDirty = driveSync.markDirty.bind(driveSync);
                driveSync.markDirty = () => { dirty++; return origDirty(); };
                const toggle = document.getElementById('drive-sync-toggle');
                toggle.click();
                const onToasts = toasts.slice();
                toasts.length = 0;
                toggle.click();
                ui.showToast = orig; driveSync.markDirty = origDirty;
                return { onToasts, offToasts: toasts, dirty, enabled: localStorage.getItem('drive-sync-enabled') };
            });
            assert(r.onToasts.length === 1 && /Drive sync enabled/.test(r.onToasts[0]), 'turning on: ' + JSON.stringify(r.onToasts));
            assert(r.dirty === 1, 'marked dirty ' + r.dirty + ' times');
            assert(r.offToasts.length === 1 && /Drive sync disabled/.test(r.offToasts[0]) && r.enabled === 'false', 'turning off: ' + JSON.stringify(r.offToasts));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'progressbook show workings: each row expands to its open skills, category and score or "not rated (counts as 50)"; CSVs and tables unchanged (i192)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ classId, activityId, s }) => {
                const now = new Date().toISOString();
                const yesterday = formatDateString(new Date(Date.now() - 86400000));
                const add = (name, category) => db.skills.add({ name, category, createdAt: now });
                const T1 = await add('Fake Tech 1', 'Design'), T2 = await add('Fake Tech 2', 'Measurement');
                const P = [];
                for (let i = 1; i <= 3; i++) P.push(await add('Fake Prof ' + i, 'Professional'));
                P.push(await add('Fake Prof 4 <i>x</i>', 'Professional'));
                await db.activities.update(activityId, { endDate: yesterday, skillsAssessed: [T1, T2, ...P].map(skillId => ({ skillId })) });
                let t = 0;
                const rate = (studentId, skillId, rating) => db.skillObservations.add({ studentId, skillId, activityId, checkpointId: null, rating, evidenceType: 'checkpoint_conversation', createdAt: new Date(Date.UTC(2026, 9, 1, 12, t++)).toISOString(), updatedAt: now });
                // Ada: T1 Proficient then Developing -> 85, then 0.40*70 + 0.60*85 = 79; P1 Advanced -> 100
                await rate(s[0], T1, 'Proficient'); await rate(s[0], T1, 'Developing'); await rate(s[0], P[0], 'Advanced');
                // Liam: T1 D -> 70, T2 A -> 100; P1 P -> 85
                await rate(s[1], T1, 'Developing'); await rate(s[1], T2, 'Advanced'); await rate(s[1], P[0], 'Proficient');
                await db.students.update(s[0], { progressbookId: '1001' });
                await db.students.update(s[1], { progressbookId: '1002' });
                await setClassMasteryMode(classId, 'weighted-average');
                router.navigate('settings');
                await pages.settings.renderClasses();
            }, { classId: ids.classId, activityId: ids.activityId, s: ids.studentIds });
            const dump = () => page.evaluate(async () => {
                const out = {};
                for (const t of db.tables) out[t.name] = await t.toArray();
                return JSON.stringify(out);
            });
            const files = () => page.evaluate(() => {
                const got = [];
                window.downloadCSV = (content, filename) => got.push({ content, filename });
                progressbookExport.download('technical');
                progressbookExport.download('professional');
                return got;
            });
            await page.evaluate(classId => progressbookExport.open(classId), ids.classId);
            const csvBefore = await files();   // (each download adds one activityLog line, as on #31)
            const before = await dump();
            // Every workings row starts hidden; one ▸ per student row
            const shape = await page.evaluate(() => ({
                rows: document.querySelectorAll('#modal-progressbook-export .progressbook-export-row').length,
                toggles: document.querySelectorAll('#modal-progressbook-export .progressbook-workings-toggle').length,
                hidden: [...document.querySelectorAll('#modal-progressbook-export .progressbook-export-workings')].every(r => r.hidden && r.offsetParent === null)
            }));
            assert(shape.rows === 4 && shape.toggles === 4 && shape.hidden, 'workings rows: ' + JSON.stringify(shape));
            const indexOf = first => page.evaluate(first => [...document.querySelectorAll('#modal-progressbook-export .progressbook-export-row')].findIndex(tr => tr.cells[0].textContent.includes(first)), first);
            const expand = async first => {
                const i = await indexOf(first);
                await page.click(`#progressbook-workings-toggle-${i}`);
                return page.evaluate(i => {
                    const row = document.getElementById('progressbook-workings-' + i);
                    return {
                        visible: !row.hidden && row.offsetParent !== null,
                        expanded: document.getElementById('progressbook-workings-toggle-' + i).getAttribute('aria-expanded'),
                        italic: row.querySelectorAll('i').length,
                        lines: [...row.querySelectorAll('.progressbook-workings-line')].map(tr => [...tr.cells].map(c => c.textContent.trim()).join(' | '))
                    };
                }, i);
            };
            const ada = await expand('Ada');
            const liam = await expand('Liam');
            const nr = 'not rated (counts as 50)';
            const wantAda = ['Fake Tech 1 | Engineering | 79', `Fake Tech 2 | Engineering | ${nr}`, 'Fake Prof 1 | Professional | 100', `Fake Prof 2 | Professional | ${nr}`, `Fake Prof 3 | Professional | ${nr}`, `Fake Prof 4 <i>x</i> | Professional | ${nr}`];
            const wantLiam = ['Fake Tech 1 | Engineering | 70', 'Fake Tech 2 | Engineering | 100', 'Fake Prof 1 | Professional | 85', `Fake Prof 2 | Professional | ${nr}`, `Fake Prof 3 | Professional | ${nr}`, `Fake Prof 4 <i>x</i> | Professional | ${nr}`];
            assert(ada.visible && ada.expanded === 'true' && JSON.stringify(ada.lines) === JSON.stringify(wantAda), 'Ada workings: ' + JSON.stringify(ada));
            assert(liam.visible && JSON.stringify(liam.lines) === JSON.stringify(wantLiam), 'Liam workings: ' + JSON.stringify(liam));
            assert(ada.italic === 0, 'a skill name was not escaped');
            // A second tap hides it again
            const i = await indexOf('Ada');
            await page.click(`#progressbook-workings-toggle-${i}`);
            const closed = await page.evaluate(i => document.getElementById('progressbook-workings-' + i).hidden && document.getElementById('progressbook-workings-toggle-' + i).getAttribute('aria-expanded') === 'false', i);
            assert(closed, 'the second tap did not hide the workings');
            // A changed Beginning value shows in the line (the config's value, not a literal 50)
            const cfg60 = await page.evaluate(async ({ classId }) => {
                await db.settings.put({ key: 'mastery-config-' + classId, value: { levelValues: { beginning: 60 } } });
                await progressbookExport.open(classId);
                const text = document.getElementById('progressbook-export-body').textContent;
                await db.settings.delete('mastery-config-' + classId);
                return text.includes('not rated (counts as 60)') && !text.includes('not rated (counts as 50)');
            }, { classId: ids.classId });
            assert(cfg60, 'the "not rated" line does not use the class config\'s Beginning value');
            await page.evaluate(classId => progressbookExport.open(classId), ids.classId);
            await page.click(`#progressbook-workings-toggle-${await indexOf('Liam')}`);
            // Read-only: nothing in the database changed; the CSVs are byte-identical with workings open
            const after = await dump();
            assert(after === before, 'the preview or the workings changed the database');
            const csvAfter = await files();
            assert(csvBefore.length === 2 && JSON.stringify(csvAfter) === JSON.stringify(csvBefore), 'CSVs changed: ' + JSON.stringify({ csvBefore, csvAfter }));
            const want = {
                technical: 'Student Number,First Name,Last Name,Mark\n1002,Liam,O\'Brien,85\n1001,Ada,Tester,64.5\n',
                professional: 'Student Number,First Name,Last Name,Mark\n1002,Liam,O\'Brien,58.75\n1001,Ada,Tester,62.5\n'
            };
            const norm = c => c.replace(/\r\n/g, '\n');
            assert(norm(csvBefore[0].content) === want.technical && norm(csvBefore[1].content) === want.professional, 'CSV text: ' + JSON.stringify(csvBefore.map(f => f.content)));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'restore: a restored snapshot survives the next sync on both devices; a restored deleted item survives too; old snapshots are upgraded (3-18)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(pc.page);
            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await seedFakeData(ipad.page);
            for (let i = 0; i < 100 && !stub.callsFor('load_from_drive').some(c => c.body.requestingDevice === 'iPad'); i++) await ipad.page.waitForTimeout(100);
            await ipad.page.waitForTimeout(300);
            const push = p => p.evaluate(async () => { driveSync._dirty = true; return driveSync.push(); });
            const pull = p => p.evaluate(() => driveSyncPull.checkOnLoad());
            const both = async () => { await push(pc.page); await pull(ipad.page); await push(ipad.page); await pull(pc.page); };
            const state = p => p.evaluate(async s0 => {
                const all = await db.students.toArray();
                return { live: all.filter(s => !s.deletedAt).length, first: (await db.students.get(s0)).firstName };
            }, ids.studentIds[0]);
            await both();
            // The snapshot: 4 fake students
            const backupId = await pc.page.evaluate(() => autoBackup.saveSafety('Fake snapshot'));
            // After it: a fifth student, and a rename; both devices have them
            await pc.page.evaluate(async s0 => {
                await db.students.add({ firstName: 'Fake', lastName: 'Later', name: 'Fake Later', status: 'active', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
                await db.students.update(s0, { firstName: 'Renamed', updatedAt: new Date().toISOString() });
            }, ids.studentIds[0]);
            await both();
            const before = { pc: await state(pc.page), ipad: await state(ipad.page) };
            // Restore the snapshot on the PC (the same steps as the Restore button, without the reload)
            const uploadsBefore = stub.callsFor('save_to_drive').length;
            const downloadsBefore = stub.callsFor('load_from_drive').length;
            const summary = await pc.page.evaluate(async id => autoBackup.restoreData(await backupDb.backups.get(id)), backupId);
            const afterRestore = await state(pc.page);
            const uploadsDuring = stub.callsFor('save_to_drive').length - uploadsBefore;
            const downloadsDuring = stub.callsFor('load_from_drive').length - downloadsBefore;
            await pull(ipad.page); await push(ipad.page); await pull(pc.page); await both();
            const after = { pc: await state(pc.page), ipad: await state(ipad.page) };
            // Deleted Items → Restore survives the other device's older deletion
            await pc.page.evaluate(async sid => { await db.students.update(sid, { deletedAt: new Date().toISOString(), status: 'deleted' }); }, ids.studentIds[1]);
            await both();
            await new Promise(r => setTimeout(r, 20));
            await pc.page.evaluate(sid => pages.settings.restoreItem('students', sid), ids.studentIds[1]);
            await both();
            const undeleted = {
                pc: await pc.page.evaluate(sid => db.students.get(sid).then(s => !s.deletedAt), ids.studentIds[1]),
                ipad: await ipad.page.evaluate(sid => db.students.get(sid).then(s => !s.deletedAt), ids.studentIds[1])
            };
            // An old snapshot (Novice levels, name-only students) is upgraded on the way in
            const migrated = await pc.page.evaluate(() => {
                const m = autoBackup.migrateSnapshot({ skillLevels: [{ id: 1, level: 'Novice' }], students: [{ id: 9, name: 'Fake Oldname Student' }] });
                return { level: m.skillLevels[0].level, first: m.students[0].firstName, last: m.students[0].lastName };
            });
            const noDataIndex = await pc.page.evaluate(() => !backupDb.backups.schema.idxByName.data);
            // A failed Auto-Backup says so
            const failed = await pc.page.evaluate(async () => {
                const toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, t) => { toasts.push({ m, t }); };
                const add = backupDb.backups.add; backupDb.backups.add = () => Promise.reject(new Error('Fake quota exceeded'));
                const ok = await autoBackup.save('noon');
                backupDb.backups.add = add; ui.showToast = orig;
                return { ok, toast: toasts.find(x => /Auto-Backup failed/.test(x.m)), stored: localStorage.getItem('auto-backup-last-failure') };
            });
            assert(before.pc.live === 5 && before.ipad.live === 5 && before.ipad.first === 'Renamed', 'setup: ' + JSON.stringify(before));
            assert(afterRestore.live === 4 && afterRestore.first === 'Ada' && summary.keptAsDeleted === 1, 'restore on the PC: ' + JSON.stringify({ afterRestore, summary }));
            assert(summary.uploaded === true && uploadsDuring === 1 && downloadsDuring === 0, 'restore uploads once and downloads nothing: ' + JSON.stringify({ summary, uploadsDuring, downloadsDuring }));
            assert(after.pc.live === 4 && after.ipad.live === 4 && after.pc.first === 'Ada' && after.ipad.first === 'Ada', 'the restore did not survive syncing: ' + JSON.stringify(after));
            assert(undeleted.pc && undeleted.ipad, 'a restored deleted student was deleted again by the sync: ' + JSON.stringify(undeleted));
            assert(migrated.level === 'Beginning' && migrated.first === 'Fake' && migrated.last === 'Oldname Student', 'old snapshot: ' + JSON.stringify(migrated));
            assert(noDataIndex, 'the backup database still indexes the whole snapshot');
            assert(failed.ok === false && failed.toast && failed.toast.t === 'warning' && /Fake quota exceeded/.test(failed.stored || ''), 'Auto-Backup failure: ' + JSON.stringify(failed));
            assert(real(pc.errors).length === 0 && real(ipad.errors).length === 0, 'page errors: ' + real(pc.errors).concat(real(ipad.errors)).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'sync: Sync Now downloads before it uploads, and its result stays on the sync card (1-14)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(page);
            const start = stub.calls.length;
            await page.evaluate(() => router.navigate('settings'));
            await page.evaluate(() => driveSyncNow());
            const order = stub.calls.slice(start).map(c => c.action).filter(a => a === 'load_from_drive' || a === 'save_to_drive');
            assert(order[0] === 'load_from_drive' && order.includes('save_to_drive'), `Sync Now order: ${order.join(' → ')}`);
            const line = await page.textContent('#drive-sync-now-result');
            assert(/Last Sync Now/.test(line) && /Uploaded/.test(line) && /Nothing new to download/.test(line), `result line: "${line}"`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'full edit: opening fake A then fake B shows B\'s Classroom link (or none), and Save doesn\'t copy A\'s (1-11)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const { classId, activityId: aId } = await seedFakeData(page);
            const bId = await page.evaluate(async classId => {
                const today = getTodayString(), now = new Date().toISOString();
                return db.activities.add({ name: 'Test Activity B', classId, startDate: today, endDate: today, status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now });
            }, classId);
            await page.evaluate(id => db.activities.update(id, { classroomLinks: { 'FAKE-COURSE-1': 'FAKE-CW-A' } }), aId);
            const openEdit = async (id, name) => {
                await page.evaluate(id => modals.openFullEdit(id), id);
                await page.waitForFunction(n => document.getElementById('fe-name')?.value === n, name, { timeout: 5000 });
                await page.waitForTimeout(300);
            };
            // Open A and pick its (fake) course and coursework, as "Load Courses" would
            await openEdit(aId, 'Test Activity 1');
            await page.evaluate(() => {
                document.getElementById('fe-classroom-course').innerHTML = '<option value="">Not linked</option><option value="FAKE-COURSE-1">Fake Course</option>';
                document.getElementById('fe-classroom-course').value = 'FAKE-COURSE-1';
                document.getElementById('fe-classroom-cw').innerHTML = '<option value="">Select assignment...</option><option value="FAKE-CW-A">Fake coursework A</option>';
                document.getElementById('fe-classroom-cw').value = 'FAKE-CW-A';
            });
            // Now open B, which has no Classroom link
            await openEdit(bId, 'Test Activity B');
            const shown = await page.evaluate(() => ({ course: document.getElementById('fe-classroom-course').value, cw: document.getElementById('fe-classroom-cw').value }));
            assert(!shown.course && !shown.cw, `B's form still shows A's Classroom selection: ${JSON.stringify(shown)}`);
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(800);
            const links = await page.evaluate(id => db.activities.get(id).then(a => a.classroomLinks || null), bId);
            assert(!links, `saving B linked it to: ${JSON.stringify(links)}`);
            const aLinks = await page.evaluate(id => db.activities.get(id).then(a => a.classroomLinks), aId);
            assert(aLinks && aLinks['FAKE-COURSE-1'] === 'FAKE-CW-A', 'A lost its own Classroom link');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: an update keeps the status and every left-out field; a field given empty clears it (i174)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                const now = new Date().toISOString();
                const skillId = await db.skills.add({ name: 'Fake Welding', category: 'Fabrication', createdAt: now });
                await db.standards.add({ code: 'FAKE.1', description: 'Fake standard', createdAt: now });
                const imp = async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); };
                router.navigate('settings');
                await imp({
                    contractCode: 'E9-FAKE-174', unit: 'Fake Unit', phase: 'Build', slidesUrl: 'https://example.test/slides',
                    contractBrief: { clientName: 'Fake Client', problemStatement: 'Fake problem' },
                    learningGoals: ['Old goal'], requiredTools: ['Fake saw'],
                    skillsAssessed: [{ skillName: 'Fake Welding', checkpoints: [1], levelDescriptors: { proficient: 'Welds' } }],
                    webxamCoverage: ['FAKE.1'],
                    checkpoints: [{ number: 1, title: 'Fake CP 1' }]
                });
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-174');
                await db.activities.update(act.id, { status: 'archived' });
                // Re-import: phase, slidesUrl, contractBrief, skillsAssessed and webxamCoverage left out;
                // requiredTools and unit given empty; learningGoals changed
                await imp({ contractCode: 'e9-fake-174', unit: '', requiredTools: [], learningGoals: ['New goal'], checkpoints: [{ number: 1, title: 'Fake CP 1' }] });
                const a = await db.activities.get(act.id);
                const links = await db.activitySkills.where('activityId').equals(act.id).toArray();
                const stds = await db.activityStandards.where('activityId').equals(act.id).toArray();
                return { a, links: links.map(l => l.skillId), stds: stds.length, skillId, count: (await db.activities.toArray()).filter(x => /^e9-fake-174$/i.test(x.contractCode || '')).length };
            });
            assert(r.count === 1, 'the re-import made a second assignment');
            assert(r.a.status === 'archived', 'the update changed the status to ' + r.a.status);
            assert(r.a.phase === 'Build' && r.a.slidesUrl === 'https://example.test/slides' && r.a.description === 'Fake problem' && r.a.contractBrief && r.a.contractBrief.clientName === 'Fake Client', 'a left-out field was cleared: ' + JSON.stringify({ phase: r.a.phase, slides: r.a.slidesUrl, description: r.a.description }));
            assert(r.a.skillsAssessed.length === 1 && r.links.length === 1 && r.links[0] === r.skillId && r.stds === 1, 'left-out skills or standards were cleared: ' + JSON.stringify({ sa: r.a.skillsAssessed, links: r.links, stds: r.stds }));
            assert(Array.isArray(r.a.requiredTools) && r.a.requiredTools.length === 0 && r.a.unit === null, 'a field given empty was kept: ' + JSON.stringify({ tools: r.a.requiredTools, unit: r.a.unit }));
            assert(r.a.learningGoals.length === 1 && r.a.learningGoals[0] === 'New goal', 'a changed field was not written');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: a bad shape is refused before anything is saved, naming the checkpoint and field (i175)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                const now = new Date().toISOString();
                await db.skills.add({ name: 'Fake Welding', category: 'Fabrication', createdAt: now });
                const imp = async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); };
                router.navigate('settings');
                const good = { contractCode: 'E9-FAKE-175', contractBrief: { problemStatement: 'First version' }, checkpoints: [{ number: 1, title: 'Plan' }, { number: 2, title: 'Build' }] };
                await imp(good);
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-175');
                const before = { a: act, cps: await db.checkpoints.where('activityId').equals(act.id).toArray(), log: await db.activityLog.count(), acts: await db.activities.count() };
                // Checkpoint 2 lists a number as a skill: the old importer saved the assignment and checkpoint 1, then crashed
                await imp({ contractCode: 'E9-FAKE-175', contractBrief: { problemStatement: 'Second version' }, checkpoints: [{ number: 1, title: 'Plan v2' }, { number: 2, title: 'Build', skillsAssessable: ['Fake Welding', 42] }] });
                const shown = [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent);
                // A new guide whose skills entry has no name: nothing created
                await imp({ contractCode: 'E9-FAKE-175B', skillsAssessed: [{ levelDescriptors: {} }] });
                const shown2 = [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent);
                const after = { a: await db.activities.get(act.id), cps: await db.checkpoints.where('activityId').equals(act.id).toArray(), log: await db.activityLog.count(), acts: await db.activities.count() };
                return { before, after, shown, shown2 };
            });
            assert(r.shown.some(t => t === 'Checkpoint 2 ("Build"): "skillsAssessable" item 2 must be text (it\'s a number).'), 'refusal not shown as expected: ' + JSON.stringify(r.shown));
            assert(r.shown2.some(t => /^skillsAssessed item 1: "skillName" must be text/.test(t)), 'second refusal: ' + JSON.stringify(r.shown2));
            assert(r.after.a.description === 'First version' && r.after.a.updatedAt === r.before.a.updatedAt, 'the assignment was changed: ' + r.after.a.description);
            assert(JSON.stringify(r.after.cps.map(c => c.title)) === JSON.stringify(r.before.cps.map(c => c.title)), 'checkpoints changed: ' + r.after.cps.map(c => c.title).join(', '));
            assert(r.after.acts === r.before.acts && r.after.log === r.before.log, `something was saved: activities ${r.before.acts}→${r.after.acts}, log ${r.before.log}→${r.after.log}`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: an empty checkpoints list is refused on a re-import, and nothing is deleted; a new guide may have none',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async sid => {
                const imp = async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); };
                router.navigate('settings');
                await imp({ contractCode: 'E9-FAKE-CPE', contractBrief: { problemStatement: 'First' }, checkpoints: [{ number: 1, title: 'Plan' }, { number: 2, title: 'Build' }] });
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-CPE');
                const cps = await db.checkpoints.where('activityId').equals(act.id).toArray();
                await db.checkpointCompletions.add({ checkpointId: cps[0].id, studentId: sid, completed: true, completedAt: new Date().toISOString() });
                const before = { comps: await db.checkpointCompletions.count(), log: await db.activityLog.count() };
                await imp({ contractCode: 'E9-FAKE-CPE', contractBrief: { problemStatement: 'Second' }, checkpoints: [] });
                const shown = [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent);
                const after = { a: await db.activities.get(act.id), cps: await db.checkpoints.where('activityId').equals(act.id).count(), comps: await db.checkpointCompletions.count(), log: await db.activityLog.count() };
                await imp({ contractCode: 'E9-FAKE-CPE-NEW', checkpoints: [] });
                const created = (await db.activities.toArray()).some(x => x.contractCode === 'E9-FAKE-CPE-NEW');
                return { before, after, shown, created };
            }, ids.studentIds[0]);
            assert(r.shown.length === 1 && r.shown[0] === '"checkpoints" is an empty list. Re-importing E9-FAKE-CPE with it would delete all 2 of its checkpoints and their completion records. Leave "checkpoints" out to keep them.', 'refusal: ' + JSON.stringify(r.shown));
            assert(r.after.cps === 2 && r.after.comps === r.before.comps && r.after.a.description === 'First' && r.after.log === r.before.log, 'something changed: ' + JSON.stringify({ cps: r.after.cps, comps: [r.before.comps, r.after.comps], d: r.after.a.description }));
            assert(r.created, 'a new guide with no checkpoints was refused');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: level descriptions in any capitals are kept; other keys are warned about (i176)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                await db.skills.add({ name: 'Fake Welding', category: 'Fabrication', createdAt: new Date().toISOString() });
                router.navigate('settings');
                document.getElementById('import-contract-json').value = JSON.stringify({
                    contractCode: 'E9-FAKE-176',
                    skillsAssessed: [{ skillName: 'fake welding', levelDescriptors: { Beginning: 'b', developing: 'd', PROFICIENT: 'p', ' Advanced ': 'a', Expert: 'x' } }]
                });
                await pages.settings.importContractGuide('paste');
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-176');
                return { levels: act.skillsAssessed[0] && act.skillsAssessed[0].levels, shown: [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent) };
            });
            assert(JSON.stringify(r.levels) === JSON.stringify({ Beginning: 'b', Developing: 'd', Proficient: 'p', Advanced: 'a' }), 'levels stored: ' + JSON.stringify(r.levels));
            assert(r.shown.length === 1 && r.shown[0] === 'Skill "fake welding": the level description "Expert" isn\'t Beginning, Developing, Proficient or Advanced, so it wasn\'t imported.', 'warnings: ' + JSON.stringify(r.shown));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: curly quotes match straight ones; skill names not linked are in the summary and the log; required tools are checked against the equipment list (s700)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                const now = new Date().toISOString();
                const skill = await db.skills.add({ name: "Fake Builder's Skill", category: 'Fabrication', createdAt: now });
                const vise = await db.inventory.add({ name: "Fake Builder's Vise", category: 'tools', quantity: 1, threshold: 0, createdAt: now });
                await db.inventory.add({ name: 'Fake Band Saw', category: 'tools', quantity: 1, threshold: 0, createdAt: now });
                await db.inventory.add({ name: 'Fake  Drill Press', category: 'tools', quantity: 1, threshold: 0, createdAt: now });
                const toasts = [];
                const show = ui.showToast.bind(ui);
                ui.showToast = (m, ...rest) => { toasts.push(String(m)); return show(m, ...rest); };
                router.navigate('settings');
                document.getElementById('import-contract-json').value = JSON.stringify({
                    contractCode: 'E9-FAKE-700',
                    skillsAssessed: [{ skillName: 'Fake Builder\u2019s Skill', levelDescriptors: { proficient: 'p' } }, { skillName: 'Fake Missing Skill' }],
                    certificationsRequired: ['Fake Builder\u2019s Vise'],
                    requiredTools: [{ name: 'fake band saw ', quantity: '1' }, { name: 'Fake Laser Cutter', quantity: '1' }, { name: 'Fake Drill Press', quantity: '1' }, 'Fake Plain Tool'],
                    checkpoints: [{ number: 1, title: 'Plan', skillsAssessable: ['fake builder\u2019s skill', 'Fake Other Missing'] }]
                });
                await pages.settings.importContractGuide('paste');
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-700');
                const cp = (await db.checkpoints.where('activityId').equals(act.id).toArray())[0];
                const links = (await db.activitySkills.where('activityId').equals(act.id).toArray()).map(l => l.skillId);
                return {
                    skill, vise, sa: act.skillsAssessed.map(x => x.skillId), links, cp: cp.skillsAssessable, cert: act.certificationsRequired,
                    summary: toasts.find(t => t.startsWith('Imported Contract')) || '',
                    shown: [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent),
                    log: (await db.activityLog.toArray()).map(l => l.description).filter(d => /E9-FAKE-700/.test(d || ''))
                };
            });
            assert(JSON.stringify(r.sa) === JSON.stringify([r.skill]) && JSON.stringify(r.links) === JSON.stringify([r.skill]) && JSON.stringify(r.cp) === JSON.stringify([r.skill]), 'a curly-quoted skill name was not linked: ' + JSON.stringify(r));
            assert(r.cert.length === 1 && r.cert[0].toolId === r.vise, 'a curly-quoted equipment name was not matched: ' + JSON.stringify(r.cert));
            assert(r.summary.includes('2 skill names not linked ("Fake Missing Skill", "Fake Other Missing")'), 'summary: ' + r.summary);
            assert(r.log.some(d => d.includes('2 skill names not linked ("Fake Missing Skill", "Fake Other Missing")')), 'activity log: ' + JSON.stringify(r.log));
            assert(r.shown.includes('Tool not in the equipment list: "Fake Laser Cutter". Students will see its location as "Unknown". Use the name as it is in Inventory, or add the item there.'), 'tool warning: ' + JSON.stringify(r.shown));
            assert(r.shown.includes('Tool not in the equipment list: "Fake Drill Press". Students will see its location as "Unknown". Inventory has "Fake  Drill Press": use that spelling.'), 'near-miss tool warning: ' + JSON.stringify(r.shown));
            assert(r.shown.includes('Required tool 4 ("Fake Plain Tool") is plain text, so students would see a blank tool. Each tool needs "name" (and "quantity").'), 'plain-text tool warning: ' + JSON.stringify(r.shown));
            assert(!r.shown.some(w => /fake band saw/i.test(w)), 'a tool Inventory has was warned about: ' + JSON.stringify(r.shown));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: pasted JSON with curly quotes says so, and nothing is saved (s700)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                const toasts = [];
                const show = ui.showToast.bind(ui);
                ui.showToast = (m, ...rest) => { toasts.push(String(m)); return show(m, ...rest); };
                router.navigate('settings');
                const acts = await db.activities.count();
                document.getElementById('import-contract-json').value = '{\u201ccontractCode\u201d: \u201cE9-FAKE-700Q\u201d}';
                await pages.settings.importContractGuide('paste');
                return { toasts, same: acts === await db.activities.count() };
            });
            assert(r.same, 'something was saved');
            assert(r.toasts.some(t => t.startsWith('Invalid JSON: it has curly quotes')), 'toast: ' + JSON.stringify(r.toasts));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'skills library import: her categories are kept and the file\'s new ones added; a nameless row is skipped and counted; names match with curly quotes, spaces and capitals aside (s700)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                const now = new Date().toISOString();
                await db.settings.put({ key: 'skill-categories', value: ['Fake Old Cat', 'Safety'] });
                await db.skills.add({ name: 'Fake Lib Existing', category: 'Safety', createdAt: now });
                await db.skills.add({ name: "Fake Lib 'Quoted'", category: 'Safety', createdAt: now });
                const toasts = [];
                const show = ui.showToast.bind(ui);
                ui.showToast = (m, ...rest) => { toasts.push(String(m)); return show(m, ...rest); };
                pages.settings._readJsonFile = async () => [
                    { name: 'Fake Lib New', category: 'Fake New Cat' },
                    { name: 'fake lib existing ', category: 'Safety' },
                    { category: 'Fake Nameless Cat' },
                    { name: 'Fake  Lib New', category: 'fake new cat' },
                    { name: 'Fake Lib \u2018Quoted\u2019', category: 'Fake New Cat' }
                ];
                const before = await db.skills.count();
                await pages.settings.importSkillsLibrary({ target: { files: [{}], value: 'x' } });
                return { added: (await db.skills.toArray()).slice(before).map(s => s.name), cats: (await db.settings.get('skill-categories')).value, toasts };
            });
            assert(JSON.stringify(r.added) === JSON.stringify(['Fake Lib New']), 'skills added: ' + JSON.stringify(r.added));
            assert(JSON.stringify(r.cats) === JSON.stringify(['Fake Old Cat', 'Safety', 'Fake New Cat']), 'categories: ' + JSON.stringify(r.cats));
            assert(r.toasts.includes('Imported 1 skills (3 skipped as duplicates, 1 skipped with no name)'), 'toast: ' + JSON.stringify(r.toasts));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'P20 uid mode: the same library import on both devices leaves one skill, one inventory item and one standard; references follow the one kept; a deleted row is never matched (s700)',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const A = await openApp(browser, base);
            const ids = await seedFakeData(A.page);
            await T.cutover(A.page);
            const B = await openApp(browser, base);
            await T.asIPad(B.page);
            await T.reseed(B.page, await T.exportFile(A.page));
            // The same library rows made on each device; A also links its skill to an assignment
            const linkUid = await A.page.evaluate(async activityId => {
                const now = new Date().toISOString();
                const sk = await db.skills.add({ name: 'Fake Lib Twin', category: 'Fake', createdAt: now });
                await db.inventory.add({ name: "Fake Twin's Saw", category: 'tools', quantity: 1, threshold: 0, createdAt: now });
                await db.standards.add({ code: 'FAKE.TWIN', name: 'Fake twin standard', createdAt: now });
                await db.skills.add({ name: 'Fake Lib Gone', category: 'Fake', createdAt: now });
                const link = await db.activitySkills.add({ activityId, skillId: sk, createdAt: now });
                return (await db.activitySkills.get(link)).uid;
            }, ids.activityId);
            const onB0 = await B.page.evaluate(async () => {
                const now = new Date().toISOString();
                const sk = await db.skills.add({ name: 'fake lib twin ', category: 'Fake', createdAt: now });
                const inv = await db.inventory.add({ name: 'Fake Twin\u2019s Saw', category: 'tools', quantity: 1, threshold: 0, createdAt: now });
                const std = await db.standards.add({ code: 'FAKE.TWIN', name: 'Fake twin standard', createdAt: now });
                await db.skills.add({ name: 'Fake Lib Gone', category: 'Fake', createdAt: now, deletedAt: now });
                return { sk, inv, std };
            });
            const f = await T.syncFile(A.page);
            await B.page.evaluate(f => identity.merge(f, { mode: 'pull' }), f);
            const onB = await B.page.evaluate(async linkUid => {
                const live = rows => rows.filter(r => !r.deletedAt);
                const skills = live(await db.skills.toArray()).filter(s => /^fake lib twin/i.test(s.name.trim()));
                const inv = live(await db.inventory.toArray()).filter(i => /^Fake Twin/.test(i.name));
                const std = live(await db.standards.toArray()).filter(x => x.code === 'FAKE.TWIN');
                const gone = (await db.skills.toArray()).filter(s => s.name === 'Fake Lib Gone');
                const links = (await db.activitySkills.toArray()).filter(l => l.uid === linkUid);
                return { skills: skills.map(s => s.id), inv: inv.map(i => i.id), std: std.map(x => x.id), gone: gone.map(s => !!s.deletedAt).sort(), links: links.map(l => l.skillId) };
            }, linkUid);
            assert(JSON.stringify(onB.skills) === JSON.stringify([onB0.sk]), 'skills on B: ' + JSON.stringify(onB));
            assert(JSON.stringify(onB.inv) === JSON.stringify([onB0.inv]), 'inventory on B: ' + JSON.stringify(onB));
            assert(JSON.stringify(onB.std) === JSON.stringify([onB0.std]), 'standards on B: ' + JSON.stringify(onB));
            assert(JSON.stringify(onB.links) === JSON.stringify([onB0.sk]), 'A\'s skill link does not point at the skill B kept: ' + JSON.stringify(onB));
            assert(JSON.stringify(onB.gone) === JSON.stringify([false, true]), 'a deleted row was matched: ' + JSON.stringify(onB.gone));
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: 'contract import: a fake v6-shaped guide shows 3 warnings, and Full Edit opens it cleanly (1-12)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            await page.evaluate(() => db.inventory.add({ name: 'Fake Band Saw', category: 'Tool', quantity: 1, threshold: 0, createdAt: new Date().toISOString() }));
            const guide = {
                contractCode: 'E9-2627-C9',
                contractBrief: { clientName: 'Fake Client', problemStatement: 'Fake problem', constraints: 'Must be fake', deliverables: ['Fake prototype'] },
                assessmentQuestions: [
                    'A plain-text question',
                    { question: 'Fake question with an options list', options: ['A', 'B', 'C', 'D'] },
                    { question: 'A well-formed fake question', optionA: 'a', optionB: 'b', optionC: 'c', optionD: 'd', correctAnswer: 'A' }
                ],
                certificationsRequired: ['Fake Band Saw'],
                checkpoints: []
            };
            await page.evaluate(() => router.navigate('settings'));
            await page.evaluate(async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); }, guide);
            const shown = await page.$$eval('#import-contract-warnings li', lis => lis.map(li => li.textContent));
            assert(shown.length === 3, `expected 3 warnings on screen, got ${shown.length}: ${shown.join(' | ')}`);
            assert(shown.some(w => /plain text/.test(w)) && shown.some(w => /"options"/.test(w)) && shown.some(w => /constraints/.test(w)), `warnings: ${shown.join(' | ')}`);

            // Full Edit opens the imported guide without a crash, and shows names, not [object Object]
            const actId = await page.evaluate(() => db.activities.where('name').startsWith('E9-2627-C9').first().then(a => a.id));
            await page.evaluate(id => modals.openFullEdit(id), actId);
            await page.waitForFunction(() => (document.getElementById('fe-name')?.value || '').startsWith('E9-2627-C9'), null, { timeout: 5000 });
            await page.waitForTimeout(300);
            const view = await page.evaluate(() => ({
                constraints: [...document.querySelectorAll('#fe-contract-constraints-list input')].map(i => i.value),
                certs: [...document.querySelectorAll('#fe-certs-required-list input')].map(i => i.value)
            }));
            assert(view.constraints.length === 1 && view.constraints[0] === 'Must be fake', `constraints shown: ${JSON.stringify(view.constraints)}`);
            assert(view.certs.length === 1 && view.certs[0] === 'Fake Band Saw', `certifications shown: ${JSON.stringify(view.certs)}`);
            // Saving keeps the certification's tool link
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(800);
            const cert = await page.evaluate(id => db.activities.get(id).then(a => a.certificationsRequired[0]), actId);
            assert(cert && typeof cert === 'object' && cert.name === 'Fake Band Saw' && cert.toolId, `certification after save: ${JSON.stringify(cert)}`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'classroom create: the Site Page URL is attached once, even if it\'s also in the materials list (1-12)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            stub.reply('create_classroom_coursework', { status: 'success', courseworkId: 'FAKE-CW-NEW', title: 'Fake' });
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(page);
            const url = 'https://sites.google.com/fake-school.test/fake-guide';
            // Edit mode: the saved assignment has the Site Page URL, and it's also in the materials list
            await page.evaluate(async url => {
                state._classroomPendingCreate = { 'FAKE-COURSE-1': { maxPoints: 100 } };
                pages.activityEdit._data = { activity: { name: 'Fake Assignment', sitePageUrl: url } };
                pages.activityEdit._materials = [{ type: 'link', url, title: 'Guide again' }, { type: 'link', url: 'https://example.test/other', title: 'Other' }];
                await pages.activityEdit._processPendingClassroomCreates({ sitePageUrl: url, classroomLinks: {} }, 'Fake Assignment', '', '');
            }, url);
            const call = stub.callsFor('create_classroom_coursework')[0];
            assert(call, 'no create_classroom_coursework call');
            const urls = (call.body.materials || []).map(m => m.url);
            assert(urls.filter(u => u === url).length === 1, `edit mode: Site Page URL attached ${urls.filter(u => u === url).length} times`);
            assert(urls.includes('https://example.test/other'), 'the other material was dropped');
            // Create mode: nothing saved yet, so the URL must come from the form (X15)
            await page.evaluate(async url => {
                state._classroomPendingCreate = { 'FAKE-COURSE-1': { maxPoints: 100 } };
                pages.activityEdit._data = {};
                pages.activityEdit._materials = [];
                await pages.activityEdit._processPendingClassroomCreates({ sitePageUrl: url, classroomLinks: {} }, 'Fake New Assignment', '', '');
            }, url);
            const created = (stub.callsFor('create_classroom_coursework')[1].body.materials || []).map(m => m.url);
            assert(created.filter(u => u === url).length === 1, `create mode: Site Page URL attached ${created.filter(u => u === url).length} times`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'auto-backups: snapshots are not indexed by their data; a v2 database upgrades with its snapshots kept, and Restore still works (v115)',
        fn: async ({ browser, base }) => {
            // 9 AM: no auto-backup runs on open, so the test controls every snapshot
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-10-08T09:00:00-04:00' });
            const indexNames = () => page.evaluate(() => new Promise((res, rej) => {
                const q = indexedDB.open('EngineeringSecondBrain_Backups');
                q.onsuccess = () => { const d = q.result; const s = d.transaction('backups').objectStore('backups'); const out = { version: d.version, indexes: [...s.indexNames].sort() }; d.close(); res(out); };
                q.onerror = () => rej(q.error);
            }));
            await page.evaluate(() => backupDb.backups.count());
            const fresh = await indexNames();
            assert(!fresh.indexes.includes('data'), 'a fresh backups database still indexes data: ' + JSON.stringify(fresh));
            assert(fresh.indexes.join(',') === 'createdAt,label,slot', 'fresh indexes: ' + JSON.stringify(fresh));

            // Rebuild the backups database as the old version 2 (with the data index), holding 3 snapshots
            const { studentIds } = await seedFakeData(page);
            await page.evaluate(async () => {
                backupDb.close();
                await Dexie.delete('EngineeringSecondBrain_Backups');
                const old = new Dexie('EngineeringSecondBrain_Backups');
                old.version(1).stores({ backups: '++id, createdAt, label' });
                old.version(2).stores({ backups: '++id, createdAt, label, slot, data' });
                await old.open();
                const data = {};
                for (const table of db.tables) data[table.name] = await table.toArray();
                data.exportDate = new Date().toISOString();
                for (let i = 0; i < 3; i++) {
                    await old.backups.add({ createdAt: new Date(Date.now() - (3 - i) * 3600e3).toISOString(), localDate: getTodayString(), label: 'Fake snapshot ' + i, slot: i ? 'noon' : '4pm', data: JSON.stringify(data) });
                }
                old.close();
            });
            const old = await indexNames();
            assert(old.version === 20 && old.indexes.includes('data'), 'the old v2 database was not set up: ' + JSON.stringify(old));
            // A change after the snapshots, which Restore must undo
            await page.evaluate(() => db.students.add({ firstName: 'Fake', lastName: 'Latecomer', name: 'Fake Latecomer', status: 'active', createdAt: new Date().toISOString() }));

            // Reopen the app: Dexie upgrades the backups database to v3
            await page.reload(); await waitForStartup(page);
            const upgraded = await page.evaluate(async () => ({ count: await backupDb.backups.count(), labels: (await backupDb.backups.orderBy('createdAt').toArray()).map(b => b.label) }));
            const after = await indexNames();
            assert(after.version === 30 && !after.indexes.includes('data'), 'not upgraded: ' + JSON.stringify(after));
            assert(upgraded.count === 3 && upgraded.labels.join('|') === 'Fake snapshot 0|Fake snapshot 1|Fake snapshot 2', 'snapshots after the upgrade: ' + JSON.stringify(upgraded));

            // Restore the newest snapshot: the seeded students stay, and the latecomer leaves the live list.
            // Since 3-18 (#34) a record made after the snapshot is kept as deleted (Deleted Items can bring it back),
            // so count the live students and check the latecomer is there, deleted.
            const newestId = await page.evaluate(async () => (await backupDb.backups.orderBy('createdAt').last()).id);
            await Promise.all([page.waitForNavigation({ timeout: 15000 }), page.evaluate(id => autoBackup.restore(id), newestId)]);
            await waitForStartup(page);
            const students = await page.evaluate(async () => (await db.students.toArray()).filter(s => !s.deletedAt).length);
            assert(students === studentIds.length, `after Restore: ${students} live students, expected ${studentIds.length}`);
            const latecomer = await page.evaluate(async () => (await db.students.toArray()).filter(s => s.lastName === 'Latecomer').map(s => !!s.deletedAt));
            assert(latecomer.length === 1 && latecomer[0] === true, 'the latecomer is not kept as deleted: ' + JSON.stringify(latecomer));
            const safety = await page.evaluate(async () => (await backupDb.backups.orderBy('createdAt').last()).slot);
            assert(safety === 'safety', 'Restore did not keep a safety snapshot first: ' + safety);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'progressbook exports: two four-column CSVs match the hand-calculated fixture; no number = left out; leading zeros dropped; = exports as text (3-08)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId, activityId, s }) => {
                const now = new Date().toISOString();
                const yesterday = formatDateString(new Date(Date.now() - 86400000));
                const add = (name, category) => db.skills.add({ name, category, createdAt: now });
                const T1 = await add('Fake Tech 1', 'Design'), T2 = await add('Fake Tech 2', 'Measurement');
                const P = [];
                for (let i = 1; i <= 4; i++) P.push(await add('Fake Prof ' + i, 'Professional'));
                await db.activities.update(activityId, { endDate: yesterday, skillsAssessed: [T1, T2, ...P].map(skillId => ({ skillId })) });
                let t = 0;
                const rate = (studentId, skillId, rating) => db.skillObservations.add({ studentId, skillId, activityId, checkpointId: null, rating, evidenceType: 'checkpoint_conversation', createdAt: new Date(Date.UTC(2026, 9, 1, 12, t++)).toISOString(), updatedAt: now });
                // Ada: T1 P -> tech (85+50)/2 = 67.5; P1 A -> prof (100+50+50+50)/4 = 62.5
                await rate(s[0], T1, 'Proficient'); await rate(s[0], P[0], 'Advanced');
                // Liam: T1 D -> 70, T2 A -> 100 -> tech 85; P1 P -> prof (85+150)/4 = 58.75
                await rate(s[1], T1, 'Developing'); await rate(s[1], T2, 'Advanced'); await rate(s[1], P[0], 'Proficient');
                // Maya has no Progressbook number; Noah's has leading zeros and his last name starts with =
                await db.students.update(s[0], { progressbookId: '1001' });
                await db.students.update(s[1], { progressbookId: '1002' });
                await db.students.update(s[3], { progressbookId: '00456', lastName: '=HYPERLINK(1)' });
                await setClassMasteryMode(classId, 'weighted-average');
                const files = [];
                window.downloadCSV = (content, filename) => files.push({ content, filename });
                router.navigate('settings');
                await pages.settings.renderClasses();
                const button = !!document.querySelector(`button[onclick="progressbookExport.open(${classId})"]`);
                await progressbookExport.open(classId);
                const out = {
                    button,
                    rows: document.querySelectorAll('#modal-progressbook-export .progressbook-export-row').length,
                    missing: document.getElementById('progressbook-export-missing')?.textContent || '',
                    flags: [...document.querySelectorAll('#progressbook-export-flags li')].map(li => li.textContent),
                    open: !document.getElementById('modal-progressbook-export').classList.contains('hidden')
                };
                progressbookExport.download('technical');
                progressbookExport.download('professional');
                out.files = files.slice();
                // Skills grading off: no export
                await setClassMasteryMode(classId, 'off');
                progressbookExport.close();
                await progressbookExport.open(classId);
                out.offStaysClosed = document.getElementById('modal-progressbook-export').classList.contains('hidden');
                // SEC16: the student CSV escapes too
                await db.students.update(s[2], { firstName: '@SUM(1,2)', lastName: 'Sample, "Jr"' });
                files.length = 0;
                await pages.students.exportToCSV(false);
                out.studentCsv = files[0] ? files[0].content : '';
                return out;
            }, { classId: ids.classId, activityId: ids.activityId, s: ids.studentIds });
            assert(r.button && r.open && r.rows === 4, 'preview: ' + JSON.stringify({ button: r.button, open: r.open, rows: r.rows }));
            assert(/^1 student\(s\) have no Progressbook number/.test(r.missing), 'missing-number line: ' + r.missing);
            assert(r.flags.length === 4 && r.flags.every(f => /student\(s\) have no rating for Fake Prof/.test(f)), 'Amendment 5c flags in the preview: ' + JSON.stringify(r.flags));
            const lines = c => c.trim().split('\n');
            const want = {
                technical: ['Student Number,First Name,Last Name,Mark', "456,Noah,'=HYPERLINK(1),50", "1002,Liam,O'Brien,85", '1001,Ada,Tester,67.5'],
                professional: ['Student Number,First Name,Last Name,Mark', "456,Noah,'=HYPERLINK(1),50", "1002,Liam,O'Brien,58.75", '1001,Ada,Tester,62.5']
            };
            assert(r.files.length === 2, 'files downloaded: ' + r.files.length);
            for (const [i, cat] of ['technical', 'professional'].entries()) {
                const got = lines(r.files[i].content);
                assert(got[0] === want[cat][0] && JSON.stringify(got.slice(1).sort()) === JSON.stringify(want[cat].slice(1).sort()), `${cat} CSV:\n${r.files[i].content}`);
                const expectName = 'Progressbook_Test_Engineering_1_' + (cat === 'technical' ? 'Engineering_Skills' : 'Professional_Practice');
                assert(r.files[i].filename === expectName, 'filename: ' + r.files[i].filename);
            }
            assert(r.offStaysClosed, 'the export opened for a class with skills grading off');
            const wantFirst = '"\'@SUM(1,2)"', wantLast = '"Sample, ""Jr"""';
            assert(r.studentCsv.includes(wantFirst) && r.studentCsv.includes(wantLast), 'student CSV escaping: ' + r.studentCsv);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'update bar (i255): a tap reloads at once when no sync is running, but waits for a running download and merge, saying "Finishing a sync first…"',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(pc.page);
            await pc.page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            const pcStamp = stub.driveFiles.PC && stub.driveFiles.PC.timestamp;
            assert(pcStamp, 'the PC did not upload');

            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            const { page, errors } = ipad;
            const setIpad = () => page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await setIpad();
            const reloaded = async () => { try { return await page.evaluate(() => window.__beforeReload !== true); } catch (e) { return true; } };
            const waitReload = async (ms) => {
                const t0 = Date.now();
                while (Date.now() - t0 < ms) { if (await reloaded()) return Date.now() - t0; await page.waitForTimeout(100); }
                return -1;
            };
            // A stand-in for the waiting service worker: it records the SKIP_WAITING message across the reload
            const tapBar = () => page.evaluate(() => {
                window.__beforeReload = true;
                const worker = { postMessage: m => sessionStorage.setItem('i255-posted', m.type + ' after ' + localStorage.getItem('last-drive-sync-remote-ts')) };
                showUpdateToast(worker);
                document.getElementById('sw-update-toast').click();
            });

            // 1. Nothing running: the tap reloads straight away, as before
            assert(await page.evaluate(() => db.students.count()) === 0, 'the iPad started with students');
            await tapBar();
            const quick = await waitReload(3000);
            assert(quick >= 0, 'with no sync running, the tap did not reload');
            await page.waitForLoadState('load');
            await waitForStartup(page);
            await setIpad();
            assert(await page.evaluate(() => sessionStorage.getItem('i255-posted')) === 'SKIP_WAITING after null', 'the worker was not told to take over');
            await page.evaluate(() => sessionStorage.removeItem('i255-posted'));

            // 2. A slow download is running: the tap waits, says so, and reloads once the merge is written
            stub.delay('load_from_drive', 3000);
            await page.evaluate(() => { window.__pull = driveSyncPull.checkOnLoad(); });
            await page.waitForTimeout(200);
            await tapBar();
            await page.waitForTimeout(1000);
            const during = await page.evaluate(() => ({
                stillHere: window.__beforeReload === true,
                text: (document.getElementById('sw-update-toast') || {}).textContent,
                busy: typeof syncWork !== 'undefined' && syncWork.busy()
            }));
            assert(during.stillHere, 'the app reloaded while the download was still running');
            assert(during.text === '⏳ Finishing a sync first…', 'the bar did not say it was waiting: ' + during.text);
            assert(during.busy, 'syncWork did not count the running download');
            // Tapping again while it waits changes nothing
            await page.evaluate(() => document.getElementById('sw-update-toast').click());
            const waited = await waitReload(15000);
            assert(waited >= 0, 'the app never reloaded after the download finished');
            await page.waitForLoadState('load');
            // Read straight after the reload: the start-up download it begins takes 3 s, so these
            // values can only come from the download that was running when she tapped
            const after = await page.evaluate(async () => {
                await new Promise(r => { const t = () => (typeof db !== 'undefined' && db.isOpen && db.isOpen()) ? r() : setTimeout(t, 50); t(); });
                return { students: await db.students.count(), remoteTs: localStorage.getItem('last-drive-sync-remote-ts'), posted: sessionStorage.getItem('i255-posted') };
            });
            assert(after.remoteTs === pcStamp, 'the merge had not finished before the reload (remote time ' + after.remoteTs + ')');
            assert(after.students === 4, `the iPad has ${after.students} students after the reload, expected 4`);
            assert(after.posted === 'SKIP_WAITING after ' + pcStamp, 'the worker was told to take over before the merge finished: ' + after.posted);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'update bar (i255): a queued update being merged also holds the reload; once the bar reloads, nothing new starts; unsaved attendance marks are saved first; Sync Now says the app is updating',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(pc.page);
            await pc.page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            const addOnPc = async (email) => {
                await pc.page.evaluate(async e => { const t = new Date().toISOString(); await db.students.add({ firstName: 'Fake', lastName: 'Extra', name: 'Fake Extra', email: e, status: 'active', createdAt: t, updatedAt: t }); driveSync._dirty = true; await driveSync.push(); }, email);
                return stub.driveFiles.PC.timestamp;
            };

            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            const { page, errors } = ipad;
            const setIpad = () => page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            const gone = async () => { try { return await page.evaluate(() => window.__beforeReload !== true); } catch (e) { return true; } };
            const waitGone = async (ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await gone()) return Date.now() - t0; await page.waitForTimeout(100); } return -1; };
            // A download that arrives while a form is open is queued, as when she's editing
            const queue = () => page.evaluate(async () => {
                const idle = driveSync.isIdle; driveSync.isIdle = () => false;
                try { return await driveSyncPull.checkOnLoad(); } finally { driveSync.isIdle = idle; }
            });
            await setIpad();

            // 1. The queued update is being merged (applyPendingIfIdle, on its own, held 3 s): the tap waits for it
            const stamp1 = stub.driveFiles.PC.timestamp;
            assert(await queue() === 'queued', 'the download was not queued');
            await page.evaluate(() => {
                window.__beforeReload = true;
                const orig = localSyncEpoch;
                window.localSyncEpoch = async () => { await new Promise(r => setTimeout(r, 3000)); return orig(); };
                driveSync.applyPendingIfIdle();   // not awaited, as when she closes a form
            });
            await page.waitForTimeout(200);
            await page.evaluate(() => { showUpdateToast({ postMessage: () => {} }); document.getElementById('sw-update-toast').click(); });
            await page.waitForTimeout(1000);
            const during = await page.evaluate(() => ({ here: window.__beforeReload === true, text: (document.getElementById('sw-update-toast') || {}).textContent }));
            assert(during.here, 'the app reloaded while a queued update was being merged');
            assert(during.text === '⏳ Finishing a sync first…', 'the bar did not say it was waiting: ' + during.text);
            assert(await waitGone(15000) >= 0, 'the app never reloaded after the merge finished');
            await page.waitForLoadState('load');
            const after1 = await page.evaluate(async () => {
                await new Promise(r => { const t = () => (typeof db !== 'undefined' && db.isOpen && db.isOpen()) ? r() : setTimeout(t, 50); t(); });
                return { students: await db.students.count(), remoteTs: localStorage.getItem('last-drive-sync-remote-ts') };
            });
            assert(after1.students === 4 && after1.remoteTs === stamp1, 'the queued merge had not finished before the reload: ' + JSON.stringify(after1));
            await waitForStartup(page);
            await setIpad();

            // 2. Once the bar reloads, nothing new starts in the closing page: a queued merge and a download both decline
            await addOnPc('fake.extra1@example.test');
            assert(await queue() === 'queued', 'the second download was not queued');
            stub.delay('load_from_drive', 3000);   // the new page's own start-up download can't land before the check
            await page.evaluate(() => {
                window.__beforeReload = true;
                showUpdateToast({ postMessage: () => {} });
                document.getElementById('sw-update-toast').click();   // nothing running: the reload starts now
                const merge = driveSync.applyPulledData(driveSync._pendingMerge, driveSync._pendingMergeTs);
                const pull = driveSyncPull.checkOnLoad();
                Promise.all([merge, pull]).then(r => sessionStorage.setItem('i255-closing', JSON.stringify(r)));
            });
            assert(await waitGone(10000) >= 0, 'the app did not reload');
            await page.waitForLoadState('load');
            const after2 = await page.evaluate(async () => {
                await new Promise(r => { const t = () => (typeof db !== 'undefined' && db.isOpen && db.isOpen()) ? r() : setTimeout(t, 50); t(); });
                return { closing: sessionStorage.getItem('i255-closing'), extra: await db.students.filter(s => s.email === 'fake.extra1@example.test').count() };
            });
            assert(after2.closing === '["deferred","deferred"]', 'work started in the closing page: ' + after2.closing);
            assert(after2.extra === 0, 'the queued update was merged in the closing page');
            await waitForStartup(page);
            await setIpad();
            stub.delay('load_from_drive', 0);

            // 3. Unsaved attendance marks: the bar asks for them to be saved first, keeps the app open, and sync carries on
            await page.evaluate(() => { pages.attendance.hasUnsavedChanges = () => true; window.__beforeReload = true; showUpdateToast({ postMessage: () => {} }); });
            const dialogs = [];
            const onDialog = d => { dialogs.push(d.type()); d.dismiss().catch(() => {}); };
            page.on('dialog', onDialog);
            await page.click('#sw-update-toast');   // a real tap
            await page.waitForTimeout(800);
            const held = await page.evaluate(() => ({
                here: window.__beforeReload === true,
                bar: document.getElementById('sw-update-toast').textContent,
                tappable: !document.getElementById('sw-update-toast').dataset.reloading,
                closing: syncWork.closing
            })).catch(() => ({ here: false }));
            assert(held.here && dialogs.length === 0, 'the app tried to reload with unsaved marks: ' + JSON.stringify({ held, dialogs }));
            assert(held.bar === '💾 Save the attendance marks first, then tap to reload' && held.tappable && !held.closing, 'the bar did not ask for the marks first: ' + JSON.stringify(held));
            await addOnPc('fake.extra2@example.test');
            const r = await page.evaluate(() => driveSyncPull.checkOnLoad());
            assert(r === 'applied', 'sync stopped while the bar asked for the marks: ' + r);
            // Marks saved: the next tap reloads
            await page.evaluate(() => { pages.attendance.hasUnsavedChanges = () => false; });
            await page.click('#sw-update-toast');
            page.off('dialog', onDialog);
            assert(await waitGone(10000) >= 0 && dialogs.length === 0, 'after saving the marks, the tap did not reload');
            await page.waitForLoadState('load');
            await waitForStartup(page);
            await setIpad();

            // 4. Sync Now in a page that is reloading: says so and doesn't upload or report "nothing new"
            await addOnPc('fake.extra3@example.test');
            const ups = stub.callsFor('save_to_drive').length;
            const sn = await page.evaluate(async () => {
                const shown = [];
                const orig = ui.showToast; ui.showToast = (m, t, d) => { shown.push(m); return orig.call(ui, m, t, d); };
                syncWork.startClosing();
                try { await driveSyncNow(); } finally { syncWork.stopClosing(); ui.showToast = orig; }
                return { shown, line: localStorage.getItem('last-sync-now-result') || '' };
            });
            assert(sn.shown.includes('⏳ ShopFlow is updating. Sync again after it reloads.'), 'Sync Now did not say the app is updating: ' + JSON.stringify(sn.shown));
            assert(stub.callsFor('save_to_drive').length === ups && !/Nothing new/.test(sn.line), 'Sync Now uploaded or claimed nothing new while reloading: ' + JSON.stringify(sn));
            assert(await page.evaluate(() => driveSyncPull.checkOnLoad()) === 'applied', 'sync did not run again afterwards');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'full edit: the Slides and Instruction Steps helper texts say steps win over Slides (i185)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const { activityId } = await seedFakeData(page);
            await page.evaluate(id => modals.openFullEdit(id), activityId);
            await page.waitForFunction(() => document.getElementById('fe-name')?.value === 'Test Activity 1', null, { timeout: 5000 });
            const helpers = await page.evaluate(() => {
                const list = document.getElementById('fe-instruction-steps-list');
                const group = list.closest('.form-group');
                const slides = [...document.querySelectorAll('.form-helper')].find(p => /Google Slides workbook/.test(p.textContent));
                return { steps: group.querySelector('.form-helper').textContent, slides: slides ? slides.textContent : '' };
            });
            assert(helpers.steps === 'Shown as a step-by-step carousel whenever there is at least one step (a Slides URL then becomes an "Example Notebook →" link). Leave a role blank to hide it on that step.', 'steps helper: ' + helpers.steps);
            assert(helpers.slides === 'Link to the Google Slides workbook. The widget embeds it only when there are no instruction steps; with steps, it shows as an "Example Notebook →" link.', 'slides helper: ' + helpers.slides);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'sync paused: a left-over "Sync paused" line has a Clear button on the sync card; Cancel keeps it; nothing else changes (i177)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const openData = async () => { await page.evaluate(() => router.navigate('settings')); await page.waitForTimeout(300); await page.click('button.tab-btn:has-text("Data")'); await page.waitForTimeout(400); };
            await openData();
            const state = () => page.evaluate(() => ({
                stored: localStorage.getItem('drive-sync-paused'),
                line: document.getElementById('drive-sync-paused').offsetParent !== null ? document.getElementById('drive-sync-paused').textContent : '',
                button: !!document.getElementById('drive-sync-paused-clear') && document.getElementById('drive-sync-paused-clear').offsetParent !== null
            }));
            let s = await state();
            assert(!s.stored && !s.line && !s.button, 'with nothing paused, no line and no button: ' + JSON.stringify(s));
            const before = await page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().filter(k => k !== 'drive-sync-paused').map(k => [k, localStorage.getItem(k)])));
            await page.evaluate(() => driveSync.setSyncPaused('Sync paused: the fake device\'s Drive copy is from before the skills migration. Nothing was changed.'));
            await openData();
            s = await state();
            assert(/^⛔ Sync paused/.test(s.line) && s.button, 'paused: the line and the Clear button show: ' + JSON.stringify(s));
            // Cancel keeps it
            await page.evaluate(() => { window.__asked = []; window.confirm = m => { window.__asked.push(m); return false; }; });
            await page.click('#drive-sync-paused-clear');
            s = await state();
            assert(s.stored && s.button, 'Cancel cleared the message');
            // OK clears the line and the button, and nothing else in this device's settings
            await page.evaluate(() => { window.confirm = m => { window.__asked.push(m); return true; }; });
            await page.click('#drive-sync-paused-clear');
            s = await state();
            const asked = await page.evaluate(() => window.__asked);
            assert(!s.stored && !s.line && !s.button, 'OK did not clear: ' + JSON.stringify(s));
            assert(asked.length === 2 && /^Clear the "Sync paused" message\? Nothing else changes\./.test(asked[0]), 'the question: ' + JSON.stringify(asked));
            const after = await page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().filter(k => k !== 'drive-sync-paused').map(k => [k, localStorage.getItem(k)])));
            assert(after === before, 'other settings changed');
            const check = await page.evaluate(async () => { await pages.settings.renderDataCheck(); return pages.settings._dataCheckText; });
            assert(!/Sync paused/.test(check), 'the Data check still shows Sync paused');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'skill library: a duplicate name is refused; an unlisted category is kept on save; the analytics header keeps commas (i111)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const ids = await page.evaluate(async () => {
                const now = new Date().toISOString();
                const a = await db.skills.add({ name: 'Fake Skill One', category: 'Design', createdAt: now });
                const p = await db.skills.add({ name: 'Fake Teamwork', category: 'Professional', createdAt: now });
                const r = await db.skills.add({ name: 'Fake Retired Skill', category: 'Design', createdAt: now, retiredAt: now });
                const c = await db.skills.add({ name: 'Fake Prototyping, Testing & Iteration', category: 'Design', createdAt: now });
                await db.settings.delete('skill-categories');   // the default list, which has no "Professional"
                router.navigate('skills');
                return { a, p, r, c };
            });
            await page.waitForTimeout(300);
            const toasts = [];
            await page.exposeFunction('__toast', m => toasts.push(m));
            await page.evaluate(() => { const o = ui.showToast.bind(ui); ui.showToast = (m, t, d) => { window.__toast(m); return o(m, t, d); }; });
            const count = () => page.evaluate(() => db.skills.count());
            const n0 = await count();
            // (a) a new skill with an existing name, other capitals and spaces: refused
            await page.evaluate(async () => { await pages.skills.showAddSkillModal(); document.getElementById('skill-name').value = '  fake SKILL one '; await pages.skills.saveSkill(); });
            assert(await count() === n0 && toasts.includes('There is already a skill called "Fake Skill One". Use a different name. Nothing was saved.'), 'duplicate add: ' + JSON.stringify(toasts));
            // …a retired skill's name too
            await page.evaluate(async () => { await pages.skills.showAddSkillModal(); document.getElementById('skill-name').value = 'Fake retired skill'; await pages.skills.saveSkill(); });
            assert(await count() === n0 && toasts.some(t => /"Fake Retired Skill" \(in the Retired or Merged list\)/.test(t)), 'retired name: ' + JSON.stringify(toasts));
            // …renaming one skill to another's name
            await page.evaluate(async id => { await pages.skills.showEditSkillModal(id); document.getElementById('skill-name').value = 'Fake Teamwork'; await pages.skills.saveSkill(); }, ids.a);
            assert((await page.evaluate(id => db.skills.get(id), ids.a)).name === 'Fake Skill One', 'a rename to an existing name was saved');
            // …but an edit that keeps its own name (new capitals) saves
            await page.evaluate(async id => { await pages.skills.showEditSkillModal(id); document.getElementById('skill-name').value = 'Fake skill one'; await pages.skills.saveSkill(); }, ids.a);
            assert((await page.evaluate(id => db.skills.get(id), ids.a)).name === 'Fake skill one', 'an edit keeping its own name was refused');
            // (b) a Professional skill, with "Professional" not in the category list, keeps its category
            const opt = await page.evaluate(async id => { await pages.skills.showEditSkillModal(id); const s = document.getElementById('skill-category'); return s.selectedOptions[0].textContent; }, ids.p);
            assert(opt === 'Professional (not in the category list)', 'the unlisted category option: ' + opt);
            await page.evaluate(async () => { document.getElementById('skill-description').value = 'Fake description'; await pages.skills.saveSkill(); });
            const p = await page.evaluate(id => db.skills.get(id), ids.p);
            assert(p.category === 'Professional' && p.description === 'Fake description', 'the category changed on save: ' + p.category);
            // (c) the analytics header keeps the comma (quoted)
            const header = await page.evaluate(async () => { let out = ''; const orig = window.downloadCSV; window.downloadCSV = c => { out = c; }; await pages.settings.exportStudentAnalytics(); window.downloadCSV = orig; return out.split('\n')[0]; });
            assert(header.includes('"Skill: Fake Prototyping, Testing & Iteration"'), 'analytics header: ' + header.slice(0, 400));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i111: renaming a skill with a Classroom assignment offers a one-tap title update; a failure or no webhook says to rename it by hand',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(page);
            const ids = await page.evaluate(async () => {
                const now = new Date().toISOString();
                const linked = await db.skills.add({ name: 'Fake Old Skill', category: 'Design', classroomLinks: { 'FAKE-COURSE-1': 'FAKE-SKILL-CW' }, createdAt: now });
                const plain = await db.skills.add({ name: 'Fake Plain Skill', category: 'Design', createdAt: now });
                router.navigate('skills');
                return { linked, plain };
            });
            await page.waitForTimeout(300);
            const rename = (id, name) => page.evaluate(async ({ id, name }) => { await pages.skills.showEditSkillModal(id); document.getElementById('skill-name').value = name; await pages.skills.saveSkill(); }, { id, name });
            const toastTexts = () => page.evaluate(() => [...document.querySelectorAll('#toast-container .toast')].map(t => t.textContent));
            const tap = async () => { await page.click('#toast-container .toast-action-btn'); await page.waitForTimeout(800); };
            const webhookCalls = () => stub.calls.filter(c => /classroom/.test(c.action)).length;
            // A skill with no Classroom assignment: no offer
            await rename(ids.plain, 'Fake Plain Skill 2');
            assert(await page.locator('#toast-container .toast-action-btn').count() === 0, 'offered for a skill with no Classroom link');
            // Rename: the save itself calls nothing; the toast offers the update
            await rename(ids.linked, 'Fake New Skill');
            assert(webhookCalls() === 0, 'the save called Classroom: ' + JSON.stringify(stub.calls.map(c => c.action)));
            const offer = await toastTexts();
            assert(offer.some(t => t === 'Classroom still shows the old title "Fake Old Skill".Update title in Classroom'), 'offer: ' + JSON.stringify(offer));
            // Tap: reads the assignment, sends the new title with the points Classroom has
            stub.reply('list_classroom_coursework', { status: 'success', coursework: [{ id: 'FAKE-SKILL-CW', title: 'Fake Old Skill', maxPoints: 4 }] });
            stub.reply('update_classroom_coursework', { status: 'success', title: 'Fake New Skill', maxPoints: 4 });
            await tap();
            const upd = stub.callsFor('update_classroom_coursework');
            assert(upd.length === 1 && upd[0].body.courseId === 'FAKE-COURSE-1' && upd[0].body.courseWorkId === 'FAKE-SKILL-CW' && upd[0].body.title === 'Fake New Skill' && upd[0].body.maxPoints === 4 && upd[0].body.token === 'test-token', 'update call: ' + JSON.stringify(upd.map(c => c.body)));
            assert((await toastTexts()).includes('✅ Classroom title updated: "Fake New Skill"'), 'success toast: ' + JSON.stringify(await toastTexts()));
            // A failed update: a plain message to do it by hand
            await rename(ids.linked, 'Fake Newer Skill');
            stub.reply('list_classroom_coursework', { status: 'success', coursework: [{ id: 'FAKE-SKILL-CW', title: 'Fake New Skill', maxPoints: 4 }] });
            stub.reply('update_classroom_coursework', { status: 'error', message: 'Fake permission denied' });
            await tap();
            assert(stub.callsFor('update_classroom_coursework').length === 2, 'no second update call');
            const fail = await toastTexts();
            assert(fail.includes('Classroom still shows the old title "Fake New Skill". The update didn\'t work (Fake permission denied). Rename it to "Fake Newer Skill" in Classroom by hand.'), 'failure toast: ' + JSON.stringify(fail));
            // No webhook: just the by-hand notice
            await page.evaluate(() => localStorage.removeItem('webhook_wildcat'));
            await rename(ids.linked, 'Fake Newest Skill');
            const noHook = await toastTexts();
            assert(noHook.includes('Classroom still shows the old title "Fake Newer Skill". Rename it in Classroom by hand.') && await page.locator('#toast-container .toast-action-btn').count() === 0, 'no-webhook notice: ' + JSON.stringify(noHook));
            assert(stub.callsFor('update_classroom_coursework').length === 2, 'called Classroom with no webhook');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'full edit: a save keeps what it can\'t show (object role tasks, an unlisted phase, a number, extra brief keys, status); an edited field still saves (i123, 1-18)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const { activityId } = await seedFakeData(page);
            const original = {
                getReadyRoleTasks: { leader: 'Fake: hand out the kit', recorder: 'Fake: open the notebook' },
                phase: 'Fake Phase 9', classPeriods: 3, status: 'archived', scoringType: 'points',
                contractCode: 'X9',
                contractBrief: { clientName: 'Fake Client', problemStatement: 'Fake problem', constraints: 'One fake constraint as text', deliverables: ['Fake deliverable'], context: 'Fake extra key' },
                pacingMilestones: { ahead: 'Fake ahead', onTime: '', behind: '', note: 'Fake extra pacing key' },
                getReadyTasks: [{ role: 'leader', task: 'Fake object task' }],
                unit: 'Fake Unit'
            };
            await page.evaluate(({ id, o }) => db.activities.update(id, o), { id: activityId, o: original });
            const open = async () => {
                await page.evaluate(id => modals.openFullEdit(id), activityId);
                await page.waitForFunction(() => document.getElementById('fe-name')?.value === 'Test Activity 1', null, { timeout: 5000 });
                await page.waitForTimeout(300);
            };
            await open();
            const shown = await page.evaluate(() => {
                const r = document.getElementById('fe-get-ready-role-tasks');
                const ph = document.getElementById('fe-phase');
                return { roleText: r.value, roleReadOnly: r.readOnly, phase: ph.value, phaseLabel: (ph.selectedOptions[0] || {}).textContent || '' };
            });
            assert(!/\[object Object\]/.test(shown.roleText) && /leader: Fake: hand out the kit/.test(shown.roleText) && shown.roleReadOnly, 'role tasks box: ' + JSON.stringify(shown));
            assert(shown.phase === 'Fake Phase 9' && shown.phaseLabel === 'Fake Phase 9 (not in the list)', 'phase dropdown: ' + JSON.stringify(shown));
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(800);
            const pick = a => Object.fromEntries(Object.keys(original).map(k => [k, a[k]]));
            const after1 = await page.evaluate(id => db.activities.get(id), activityId);
            assert(JSON.stringify(pick(after1)) === JSON.stringify(original), 'an unchanged save changed stored fields:\n' + JSON.stringify(pick(after1)) + '\nwas\n' + JSON.stringify(original));
            // An edited field still saves, and the rest stays
            await open();
            await page.evaluate(() => { document.getElementById('fe-unit').value = 'Fake Unit Edited'; document.getElementById('fe-pacing-behind').value = 'Fake behind'; });
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(800);
            const after2 = await page.evaluate(id => db.activities.get(id), activityId);
            assert(after2.unit === 'Fake Unit Edited' && after2.pacingMilestones.behind === 'Fake behind' && after2.pacingMilestones.note === 'Fake extra pacing key', 'edited fields: ' + JSON.stringify({ unit: after2.unit, pacing: after2.pacingMilestones }));
            assert(JSON.stringify(after2.getReadyRoleTasks) === JSON.stringify(original.getReadyRoleTasks) && after2.contractBrief.context === 'Fake extra key' && after2.contractBrief.constraints === original.contractBrief.constraints && after2.status === 'archived' && after2.scoringType === 'points', 'kept fields after an edit: ' + JSON.stringify(after2));
            // A new assignment's form starts clean (no read-only box, no leftover option)
            await page.evaluate(() => modals.openFullEdit(null));
            await page.waitForTimeout(800);
            const fresh = await page.evaluate(() => ({ ro: document.getElementById('fe-get-ready-role-tasks').readOnly, extra: document.querySelectorAll('#fe-phase option[data-unlisted]').length }));
            assert(!fresh.ro && fresh.extra === 0, 'the create form kept the last open\'s marks: ' + JSON.stringify(fresh));
            // The quick "+ Assignment" form's edit keeps status and grading type too; a new one starts active and mastery
            const quick = await page.evaluate(async id => {
                await modals.showEditActivity(id);
                await new Promise(r => setTimeout(r, 600));
                document.getElementById('activity-end-date').value = '2026-12-18';
                await modals.saveActivity();
                const edited = await db.activities.get(id);
                return { status: edited.status, scoringType: edited.scoringType, end: edited.endDate };
            }, activityId);
            assert(quick.status === 'archived' && quick.scoringType === 'points' && quick.end === '2026-12-18', 'quick form edit: ' + JSON.stringify(quick));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'hub sync: one payload builder; Full Edit, the card button and End Class send exactly what they sent before; the card shows the last sync; links merged (her request, 5-02)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            // The builder exactly as Full Edit had it before this PR (main, 1 Oct), for a byte comparison
            await page.addScriptTag({ content: 'window.__oldHubBuild = ' + OLD_HUB_BUILD });
            await page.evaluate(async ({ aid, s }) => {
                const t = '2026-09-28T13:00:00.000Z';
                const cp1 = await db.checkpoints.add({ activityId: aid, number: 1, title: 'Fake Sketch', description: 'Fake d', suggestedDate: '2026-10-02', milestone: 'Fake m', afterStep: 0, questions: [{ question: 'Fake q?' }], createdAt: t });
                const cp2 = await db.checkpoints.add({ activityId: aid, number: 2, title: 'Fake Build', createdAt: t });
                await db.checkpointCompletions.add({ checkpointId: cp1, studentId: s[0], completed: true, completedAt: '2026-09-29T14:00:00.000Z', createdAt: t });
                await db.checkpointCompletions.add({ checkpointId: cp2, studentId: s[1], completed: false, createdAt: t });
                await db.submissions.add({ activityId: aid, studentId: s[0], status: 'graded', createdAt: t });
                await db.submissions.add({ activityId: aid, studentId: s[1], status: 'submitted', createdAt: t });
                // every fake student has one, so the dashboard's automatic fill (i171) can't change the payload mid-test
                for (const sid of s.slice(2)) await db.submissions.add({ activityId: aid, studentId: sid, status: 'not-started', createdAt: t });
                await db.inventory.add({ name: 'Fake Saw', category: 'tools', location: 'Shelf 2', quantity: 1, createdAt: t });
                await db.activities.update(aid, {
                    classroomLinks: { 'FAKE-COURSE': 'FAKE-CW' }, unit: 'Fake Unit', formUrl: 'https://docs.google.com/forms/d/e/FAKE/viewform',
                    requiredTools: [{ name: 'Fake Saw', quantity: '1' }], requiredMaterials: [{ name: 'Fake Glue', quantity: '2' }],
                    resourceLinks: [{ url: 'https://example.test/rubric', title: 'Fake rubric' }, { url: 'https://youtu.be/abcdefghijk', title: 'Fake video' }],
                    instructionSteps: [{ title: 'Fake step', body: 'Fake body', roles: { leader: 'Fake lead' } }], contractCode: 'X9', contractBrief: { clientName: 'Fake client' },
                    sitePageUrl: 'https://sites.example.test/fake-page'
                });
            }, { aid: ids.activityId, s: ids.studentIds });
            const build = details => page.evaluate(async ({ aid, details }) => JSON.stringify(await hubSync.buildPayload(await db.activities.get(aid), 'test-token', { classroomDetails: details })), { aid: ids.activityId, details });
            // i294 adds one field, each student's email, at the end of each student row; everything else
            // must still be byte-identical to the old builder (the fake names are unique, so they match rows)
            const old = details => page.evaluate(async ({ aid, details }) => {
                const p = await window.__oldHubBuild(aid, 'test-token', details);
                const byName = {};
                for (const s of await db.students.toArray()) byName[(s.firstName || '').trim() + ' ' + (s.lastName || '').trim().charAt(0) + '.'] = (s.email || '').trim();
                for (const row of p.activities[0].students) row.email = byName[row.displayName];
                return JSON.stringify(p);
            }, { aid: ids.activityId, details });
            // 1. With no Classroom materials, byte-identical to before, for both kinds of link
            const [n1, o1, n2, o2] = [await build(true), await old(true), await build(false), await old(false)];
            assert(n1 === o1, 'Full Edit payload changed:\n' + n1.slice(0, 400) + '\n' + o1.slice(0, 400));
            assert(n2 === o2, 'End Class payload changed');
            assert(n1.includes('/a/FAKE-CW/details"') && n2.includes('/a/FAKE-CW"'), 'the two Classroom link forms');
            const sentLast = () => JSON.stringify(stub.callsFor('sync_to_hub_sheet').slice(-1)[0].body);
            // 2. The card: a 📤 Sync to Hub button and a line; tapping it sends Full Edit's payload
            await page.evaluate(() => router.navigate('activities'));
            await page.waitForTimeout(400);
            const line0 = await page.textContent(`#hub-sync-line-${ids.activityId}`);
            assert(line0.trim() === 'Hub: not synced yet', 'card line before: ' + line0);
            await page.click(`#hub-sync-btn-${ids.activityId}`);
            await page.waitForTimeout(600);
            assert(stub.callsFor('sync_to_hub_sheet').length === 1 && sentLast() === n1 && sentLast() === await old(true), 'the card sent something else');
            const after = await page.evaluate(async aid => ({ line: document.getElementById('hub-sync-line-' + aid).textContent, at: (await db.activities.get(aid)).lastHubSync, btn: document.getElementById('hub-sync-btn-' + aid).textContent }), ids.activityId);
            assert(/^Hub: synced /.test(after.line) && after.at && after.btn === '📤 Sync to Hub', 'after the card sync: ' + JSON.stringify(after));
            // 3. Full Edit's button sends the same
            await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
            await page.waitForFunction(() => document.getElementById('fe-name')?.value === 'Test Activity 1', null, { timeout: 5000 });
            // Full Edit's sync needs the form to have finished loading (EP24's _formFor)
            await page.waitForFunction(() => pages.activityEdit._formFor && pages.activityEdit._formFor.mode === 'edit', null, { timeout: 10000 });
            await page.evaluate(() => pages.activityEdit.syncToHub());
            await page.waitForTimeout(400);
            assert(stub.callsFor('sync_to_hub_sheet').length === 2 && sentLast() === await old(true), 'Full Edit sent something else');
            // 4. End Class sends its own form (no /details)
            await page.evaluate(async aid => {
                document.getElementById('end-class-hub-activities').innerHTML = '<input type="checkbox" class="hub-sync-checkbox" value="' + aid + '" checked>';
                document.getElementById('end-class-period').value = '1';
                await modals.completeEndClass();
            }, ids.activityId);
            await page.waitForTimeout(400);
            assert(stub.callsFor('sync_to_hub_sheet').length === 3 && sentLast() === await old(false), 'End Class sent something else');
            // 5. With Classroom materials: their links join resourceLinks (YouTube by id, once); nothing else changes
            await page.evaluate(aid => db.activities.update(aid, { materials: [
                { type: 'link', url: 'https://example.test/extra', title: 'Fake extra' },
                { type: 'youtubeVideo', youtubeId: 'abcdefghijk', title: 'Fake video again' },
                { type: 'driveFile', driveFileId: 'FAKEDRIVEID', title: 'Fake doc' },
                { type: 'link', url: 'https://example.test/rubric', title: 'Fake rubric again' }] }), ids.activityId);
            const n3 = JSON.parse(await build(true)), o3 = JSON.parse(await old(true));
            const links = n3.activities[0].resourceLinks.map(l => l.url + '|' + l.title);
            assert(JSON.stringify(links) === JSON.stringify(['https://example.test/rubric|Fake rubric', 'https://youtu.be/abcdefghijk|Fake video', 'https://example.test/extra|Fake extra', 'https://drive.google.com/file/d/FAKEDRIVEID/view|Fake doc']), 'merged links: ' + JSON.stringify(links));
            delete n3.activities[0].resourceLinks; delete o3.activities[0].resourceLinks;
            assert(JSON.stringify(n3) === JSON.stringify(o3), 'with materials, something besides resourceLinks changed');
            // 6. Classroom create (quick form): the links go with it; and its Save no longer wipes the materials list
            stub.reply('create_classroom_coursework', { status: 'success', courseworkId: 'NEW-CW', title: 'Fake', maxPoints: 100 });
            const q = await page.evaluate(async aid => {
                await modals.showEditActivity(aid);
                await new Promise(r => setTimeout(r, 600));
                state._classroomPendingCreate = { 'FAKE-COURSE-2': { maxPoints: 100 } };
                await modals.saveActivity();
                await new Promise(r => setTimeout(r, 600));
                return (await db.activities.get(aid)).materials;
            }, ids.activityId);
            assert(Array.isArray(q) && q.length === 4, 'the quick form wiped the materials list: ' + JSON.stringify(q));
            const sentMats = (stub.callsFor('create_classroom_coursework').slice(-1)[0] || { body: {} }).body.materials || [];
            const urls = sentMats.map(m => m.type + ':' + (m.url || m.youtubeId || m.driveFileId));
            assert(JSON.stringify(urls) === JSON.stringify(['link:https://sites.example.test/fake-page', 'link:https://example.test/extra', 'youtubeVideo:abcdefghijk', 'driveFile:FAKEDRIVEID', 'link:https://example.test/rubric']), 'quick-form create materials: ' + JSON.stringify(urls));
            // 7. Full Edit's ↑ Update sends the same list (P29f lists the new ones in the description), and an empty list when there are none
            stub.reply('update_classroom_coursework', { status: 'success', courseworkId: 'FAKE-CW', title: 'Test Activity 1', maxPoints: 100, linksInDescription: 2 });
            const updToasts = await page.evaluate(async aid => {
                window.__toasts = [];
                const orig = ui.showToast.bind(ui);
                ui.showToast = (m, ...r) => { window.__toasts.push(String(m)); return orig(m, ...r); };
                await modals.openFullEdit(aid);
                for (let i = 0; i < 100 && !(pages.activityEdit._formFor && pages.activityEdit._formFor.mode === 'edit'); i++) await new Promise(r => setTimeout(r, 100));
                const fe = pages.activityEdit;
                document.getElementById('fe-classroom-course').innerHTML = '<option value="FAKE-COURSE" selected>Fake course</option>';
                document.getElementById('fe-classroom-cw').innerHTML = '<option value="FAKE-CW" selected>Fake cw</option>';
                await fe.updateCoursework();
                const afterFirst = window.__toasts.slice();
                fe._materials = []; fe._resourceLinks = []; fe._data.activity.sitePageUrl = '';
                await fe.updateCoursework();
                return { afterFirst, all: window.__toasts.slice() };
            }, ids.activityId);
            const updCalls = stub.callsFor('update_classroom_coursework');
            const updUrls = (updCalls[0] && updCalls[0].body.materials || []).map(m => m.type + ':' + (m.url || m.youtubeId || m.driveFileId));
            assert(updCalls.length === 2 && JSON.stringify(updUrls) === JSON.stringify(urls), 'Update materials: ' + JSON.stringify(updUrls));
            assert(Array.isArray(updCalls[1].body.materials) && updCalls[1].body.materials.length === 0, 'Update with no links must send an empty list: ' + JSON.stringify(updCalls[1].body));
            assert(updToasts.afterFirst.some(t => t === '✅ Updated in Classroom: Test Activity 1 (100 pts) · 2 links listed in the description'), 'Update toast: ' + JSON.stringify(updToasts.afterFirst));
            // a webhook that couldn't add the links says so; an older webhook (no count) shows the old toast
            stub.reply('update_classroom_coursework', { status: 'success', courseworkId: 'FAKE-CW', title: 'Test Activity 1', maxPoints: 100, linksError: "Couldn't read the assignment, so no links were added: Fake" });
            const t2 = await page.evaluate(async () => { window.__toasts = []; await pages.activityEdit.updateCoursework(); return window.__toasts.slice(); });
            assert(t2.length === 2 && t2[0] === '✅ Updated in Classroom: Test Activity 1 (100 pts)' && t2[1] === "Links not added to the description: Couldn't read the assignment, so no links were added: Fake", 'link error toasts: ' + JSON.stringify(t2));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'classroom create: at most 20 attachments (Classroom refuses more); Site page and materials first; the toast says how many were left out (#44)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            stub.reply('create_classroom_coursework', { status: 'success', courseworkId: 'FAKE-CW-20', title: 'Fake', maxPoints: 100 });
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            await page.evaluate(() => {
                window.__toasts = [];
                const orig = ui.showToast.bind(ui);
                ui.showToast = (m, ...r) => { window.__toasts.push(String(m)); return orig(m, ...r); };
            });
            const site = 'https://sites.example.test/fake-guide';
            const links = Array.from({ length: 25 }, (_, i) => ({ url: 'https://example.test/link-' + i, title: 'Fake link ' + i }));
            // Full Edit's create on save: Site page + 2 materials + 25 resource links = 28
            await page.evaluate(async ({ site, links }) => {
                state._classroomPendingCreate = { 'FAKE-COURSE-1': { maxPoints: 100 } };
                pages.activityEdit._data = { activity: { name: 'Fake Many Links', sitePageUrl: site } };
                pages.activityEdit._materials = [{ type: 'link', url: 'https://example.test/m1', title: 'M1' }, { type: 'youtubeVideo', youtubeId: 'abcdefghijk', title: 'Fake video' }];
                pages.activityEdit._resourceLinks = links;
                await pages.activityEdit._processPendingClassroomCreates({ sitePageUrl: site, classroomLinks: {} }, 'Fake Many Links', '', '');
            }, { site, links });
            const fe = stub.callsFor('create_classroom_coursework')[0];
            assert(fe, 'no create call from Full Edit');
            const feMats = fe.body.materials || [];
            assert(feMats.length === 20, `Full Edit sent ${feMats.length} attachments`);
            assert(feMats[0].url === site && feMats[1].url === 'https://example.test/m1' && feMats[2].youtubeId === 'abcdefghijk' && feMats[19].url === 'https://example.test/link-16', 'Full Edit order: ' + JSON.stringify(feMats.map(m => m.url || m.youtubeId)));
            let toasts = await page.evaluate(() => window.__toasts.splice(0));
            assert(toasts.some(t => t.startsWith('✅ Created') && t.includes('· 8 links not attached (Classroom allows 20; students see them in 🔗 Links)')), 'Full Edit toasts: ' + toasts.join(' | '));
            // The quick + Assignment form's create (edit mode): the stored record's links, capped the same way
            await page.evaluate(async ({ aid, site, links }) => {
                await db.activities.update(aid, { sitePageUrl: site, materials: [{ type: 'link', url: 'https://example.test/m1', title: 'M1' }], resourceLinks: links });
                await modals.showEditActivity(aid);
                await new Promise(r => setTimeout(r, 600));
                state._classroomPendingCreate = { 'FAKE-COURSE-2': { maxPoints: 100 } };
                await modals.saveActivity();
                await new Promise(r => setTimeout(r, 600));
            }, { aid: ids.activityId, site, links });
            const qf = stub.callsFor('create_classroom_coursework')[1];
            assert(qf, 'no create call from the quick form');
            assert((qf.body.materials || []).length === 20 && qf.body.materials[0].url === site, `quick form sent ${(qf.body.materials || []).length} attachments`);
            toasts = await page.evaluate(() => window.__toasts.splice(0));
            assert(toasts.some(t => t.startsWith('✅ Created') && t.includes('· 7 links not attached')), 'quick-form toasts: ' + toasts.join(' | '));
            // 20 or fewer: nothing is left out and the toast is as before
            await page.evaluate(async () => {
                state._classroomPendingCreate = { 'FAKE-COURSE-3': { maxPoints: 100 } };
                pages.activityEdit._data = { activity: { name: 'Fake Few Links' } };
                pages.activityEdit._materials = [];
                pages.activityEdit._resourceLinks = [{ url: 'https://example.test/only', title: 'Only' }];
                await pages.activityEdit._processPendingClassroomCreates({ classroomLinks: {} }, 'Fake Few Links', '', '');
            });
            const few = stub.callsFor('create_classroom_coursework')[2];
            assert(few && few.body.materials.length === 1, 'a short list was changed');
            toasts = await page.evaluate(() => window.__toasts.splice(0));
            assert(toasts.some(t => t === '✅ Created "Fake" in Classroom'), 'short-list toast: ' + toasts.join(' | '));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'teams: a member removed on one device stays removed on both after syncing, and both devices keep both history rows (i230)',
        fn: async ({ browser, base }) => {
            // Two devices: A (this page) and B (a second page with its own database, loaded from A's starting file)
            const A = await openApp(browser, base);
            const ids = await seedFakeData(A.page);
            const B = await openApp(browser, base);
            const sids = ids.studentIds;
            const file = page => page.evaluate(async () => JSON.parse(JSON.stringify(await driveSync.buildSyncFile())));
            const load = (page, f) => page.evaluate(async f => {   // B starts as an exact copy of A (as after a re-seed)
                await db.transaction('rw', db.tables, async () => {
                    for (const t of db.tables) { await t.clear(); if (Array.isArray(f[t.name]) && f[t.name].length) await t.bulkAdd(f[t.name]); }
                });
            }, f);
            const pull = (page, f) => page.evaluate(f => driveSync.applyPulledData(f, new Date().toISOString()), f);
            const members = (page, teamId) => page.evaluate(async t => (await db.teamMembers.where('teamId').equals(t).toArray()).map(m => m.studentId).sort((a, b) => a - b), teamId);
            const save = (page, teamId, keep) => page.evaluate(async ({ teamId, keep }) => {
                await modals.showEditTeam(teamId);
                await new Promise(r => setTimeout(r, 400));
                document.querySelectorAll('.team-member-checkbox').forEach(cb => { cb.checked = keep.includes(parseInt(cb.value)); });
                await modals.saveTeam();
            }, { teamId, keep });
            // The team starts with students 0, 1, 2 on both devices
            await A.page.evaluate(async ({ t, s }) => { await db.teamMembers.add({ teamId: t, studentId: s, createdAt: '2026-09-01T12:00:00.000Z' }); }, { t: ids.teamId, s: sids[2] });
            const start = await file(A.page);
            await load(B.page, start);
            assert(JSON.stringify(await members(B.page, ids.teamId)) === JSON.stringify([sids[0], sids[1], sids[2]].sort((a, b) => a - b)), 'B did not start with the same team');
            // A swaps student 2 for student 3
            await save(A.page, ids.teamId, [sids[0], sids[1], sids[3]]);
            const want = [sids[0], sids[1], sids[3]].sort((a, b) => a - b);
            assert(JSON.stringify(await members(A.page, ids.teamId)) === JSON.stringify(want), 'A did not save the team: ' + JSON.stringify(await members(A.page, ids.teamId)));
            // B, meanwhile, changes another team, so its history row can share an id with A's
            const otherTeam = await B.page.evaluate(async ({ classId, s }) => {
                const t = await db.teams.add({ name: 'Fake Team B', classId, period: '1', createdAt: '2026-09-01T12:00:00.000Z' });
                await db.teamMembers.add({ teamId: t, studentId: s, createdAt: '2026-09-01T12:00:00.000Z' });
                return t;
            }, { classId: ids.classId, s: sids[3] });
            await save(B.page, otherTeam, [sids[1]]);
            // A pulls B's copy (which still has student 2 on the team): student 2 must stay off
            await pull(A.page, await file(B.page));
            assert(JSON.stringify(await members(A.page, ids.teamId)) === JSON.stringify(want), 'after A pulled B, A has ' + JSON.stringify(await members(A.page, ids.teamId)));
            // B pulls A's copy: student 2 leaves, student 3 joins, on B too
            await pull(B.page, await file(A.page));
            assert(JSON.stringify(await members(B.page, ids.teamId)) === JSON.stringify(want), 'after B pulled A, B has ' + JSON.stringify(await members(B.page, ids.teamId)));
            // Another round each way changes nothing
            await pull(A.page, await file(B.page));
            await pull(B.page, await file(A.page));
            assert(JSON.stringify(await members(A.page, ids.teamId)) === JSON.stringify(want) && JSON.stringify(await members(B.page, ids.teamId)) === JSON.stringify(want), 'a second round changed the team');
            // Both devices keep every history row (A's 'left' + 'joined', and B's 'left' + 'joined')
            const hist = page => page.evaluate(async () => (await db.teamHistory.toArray()).map(h => `${h.teamId}:${h.studentId}:${h.action}`).sort());
            const hA = await hist(A.page), hB = await hist(B.page);
            assert(JSON.stringify(hA) === JSON.stringify(hB) && hA.length === 4, 'history differs or lost rows: ' + JSON.stringify({ hA, hB }));
            // Putting student 2 back later (on B) also syncs
            await new Promise(r => setTimeout(r, 20));
            await save(B.page, ids.teamId, [sids[0], sids[1], sids[2], sids[3]]);
            await pull(A.page, await file(B.page));
            const back = [sids[0], sids[1], sids[2], sids[3]].sort((a, b) => a - b);
            assert(JSON.stringify(await members(A.page, ids.teamId)) === JSON.stringify(back), 're-adding did not sync: ' + JSON.stringify(await members(A.page, ids.teamId)));
            // A team already doubled by the old behaviour: one Save on one device fixes both
            await save(A.page, ids.teamId, [sids[0], sids[1]]);
            await pull(B.page, await file(A.page));
            await pull(A.page, await file(B.page));
            const two = [sids[0], sids[1]].sort((a, b) => a - b);
            assert(JSON.stringify(await members(A.page, ids.teamId)) === JSON.stringify(two) && JSON.stringify(await members(B.page, ids.teamId)) === JSON.stringify(two), 'one Save did not fix both devices');
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: 'busy buttons: a double tap on Save Student, Save Team or the quick assignment Save writes one record; different records still save together (3-15, DL7)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            // Save Student: a real double tap on the button
            await page.evaluate(async classId => {
                await modals.showAddStudent();
                await new Promise(r => setTimeout(r, 300));
                document.getElementById('student-first-name').value = 'Fake';
                document.getElementById('student-last-name').value = 'Doubletap';
                document.getElementById('student-class-id').value = String(classId);
                document.querySelector('.student-period-checkbox[value="1"]').checked = true;
            }, ids.classId);
            await page.dblclick('#modal-student button.btn--primary');
            await page.waitForTimeout(800);
            // Save Team: a real double tap too
            await page.evaluate(async classId => {
                await modals.showAddTeam();
                await new Promise(r => setTimeout(r, 300));
                document.getElementById('team-name').value = 'Fake Doubletap Team';
                document.getElementById('team-class-id').value = String(classId);
                modals.loadTeamMembersList && await modals.loadTeamMembersList();
                await new Promise(r => setTimeout(r, 300));
                const box = document.querySelector('.team-member-checkbox');
                if (box) box.checked = true;
            }, ids.classId);
            await page.dblclick('#modal-team button.btn--primary');
            await page.waitForTimeout(800);
            const r = await page.evaluate(async classId => {
                const out = {};
                out.students = (await db.students.toArray()).filter(s => s.lastName === 'Doubletap').length;
                out.teams = (await db.teams.toArray()).filter(t => t.name === 'Fake Doubletap Team').length;
                // The quick "+ Assignment" form: two saves at once write one assignment
                await modals.showAddActivity();
                await new Promise(r => setTimeout(r, 400));
                document.getElementById('activity-name').value = 'Fake Doubletap Assignment';
                const cls = document.getElementById('activity-class-id'); if (cls) cls.value = String(classId);
                const sd = document.getElementById('activity-start-date'); if (sd) sd.value = '2026-10-05';
                const ed = document.getElementById('activity-end-date'); if (ed) ed.value = '2026-10-09';
                await Promise.all([modals.saveActivity(), modals.saveActivity()]);
                out.activities = (await db.activities.toArray()).filter(a => a.name === 'Fake Doubletap Assignment').length;
                // The helper: same key refused while running, different keys run together, and it frees up afterwards
                const fake = { calls: [], slow: async function(id) { this.calls.push(id); await new Promise(r => setTimeout(r, 100)); return id; } };
                guards.wrapBusy(fake, 'fake', ['slow']);
                const res = await Promise.all([fake.slow(1), fake.slow(1), fake.slow(2)]);
                await fake.slow(1);
                out.helper = { calls: fake.calls, res };
                // A thrown error frees it too
                const boom = { n: 0, go: async function() { this.n++; throw new Error('fake failure'); } };
                guards.wrapBusy(boom, 'boom', ['go']);
                for (let i = 0; i < 2; i++) { try { await boom.go(); } catch (e) { /* expected */ } }
                out.afterError = boom.n;
                // Every listed action is wrapped (a misspelt or moved name would silently not be)
                out.unwrapped = [];
                for (const [get, label, names] of guards.BUSY) for (const n of names) { const o = get(); if (!o || !o[n] || !o[n].__busyGuarded) out.unwrapped.push(label + '.' + n); }
                out.busyLeft = document.querySelectorAll('[aria-busy="true"]').length;
                return out;
            }, ids.classId);
            // A real tap on an action that manages its own button (Progressbook "Save numbers") still saves
            await page.evaluate(() => pages.students.openProgressbookNumbers());
            await page.waitForTimeout(500);
            await page.fill('#progressbook-list .progressbook-input', '5551');
            await page.click('#progressbook-save-btn');
            await page.waitForTimeout(600);
            const pb = await page.evaluate(async () => ({ saved: (await db.students.toArray()).filter(s => s.progressbookId === '5551').length, enabled: !document.getElementById('progressbook-save-btn').disabled, clean: !guards.isDirty('modal-progressbook') }));
            assert(pb.saved === 1 && pb.enabled && pb.clean, 'Progressbook Save by tap: ' + JSON.stringify(pb));
            assert(r.students === 1, 'double tap on Save Student wrote ' + r.students + ' students');
            assert(r.teams === 1, 'double tap on Save Team wrote ' + r.teams + ' teams');
            assert(r.activities === 1, 'two quick-form saves at once wrote ' + r.activities + ' assignments');
            assert(JSON.stringify(r.helper) === JSON.stringify({ calls: [1, 2, 1], res: [1, undefined, 2] }), 'busy helper: ' + JSON.stringify(r.helper));
            assert(r.afterError === 2, 'an error left the action stuck: ' + r.afterError);
            assert(r.unwrapped.length === 0, 'listed but not wrapped: ' + r.unwrapped.join(', '));
            assert(r.busyLeft === 0, 'aria-busy left on ' + r.busyLeft + ' button(s)');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'modals: Enter in a field submits nothing and doesn\'t reload; × and Escape ask first only after a change; Cancel and Save never ask (3-15, DL15, DL16)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            // The harness answers every confirm() with OK; here each question is recorded and answered as set
            const dialogs = [];
            await page.exposeFunction('__recordConfirm', m => { dialogs.push(m); });
            await page.evaluate(() => { window.__answer = false; window.confirm = m => { window.__recordConfirm(String(m)); return window.__answer; }; });
            const setAnswer = v => page.evaluate(a => { window.__answer = a; }, v);
            await page.evaluate(() => { window.__stillHere = true; });
            // Enter in Team Name: no submit, no reload, no team
            await page.evaluate(() => modals.showAddTeam());
            await page.waitForTimeout(300);
            await page.click('#team-name');
            await page.keyboard.type('Fake Enter Team');
            await page.keyboard.press('Enter');
            await page.waitForTimeout(500);
            const afterEnter = await page.evaluate(async () => ({ here: window.__stillHere === true, teams: (await db.teams.toArray()).filter(t => t.name === 'Fake Enter Team').length, open: !document.getElementById('modal-team').classList.contains('hidden') }));
            assert(afterEnter.here && afterEnter.teams === 0 && afterEnter.open, 'Enter in Team Name: ' + JSON.stringify(afterEnter));
            // Something was typed: Escape asks; "Cancel" in the question keeps the modal open
            await page.keyboard.press('Escape');
            await page.waitForTimeout(200);
            const kept = await page.evaluate(() => !document.getElementById('modal-team').classList.contains('hidden'));
            assert(dialogs.length === 1 && /Close without saving/.test(dialogs[0]) && kept, 'Escape after typing: ' + JSON.stringify({ dialogs, kept }));
            // × asks too: "Cancel" keeps it open (its own onclick mustn't close it first)
            await page.click('#modal-team .modal__close');
            await page.waitForTimeout(200);
            const keptX = await page.evaluate(() => !document.getElementById('modal-team').classList.contains('hidden'));
            assert(dialogs.length === 2 && keptX, '× after typing, answered Cancel: ' + JSON.stringify({ dialogs, keptX }));
            // "OK" closes it
            await setAnswer(true);
            await page.click('#modal-team .modal__close');
            await page.waitForTimeout(200);
            const closed = await page.evaluate(() => document.getElementById('modal-team').classList.contains('hidden'));
            assert(dialogs.length === 3 && closed, '× after typing: ' + JSON.stringify({ dialogs, closed }));
            dialogs.length = 2;
            // Opened again: it starts clean; changes made by code (a dispatched change event) don't count
            await page.evaluate(() => modals.showAddTeam());
            await page.waitForTimeout(300);
            await page.evaluate(() => { const n = document.getElementById('team-name'); n.value = 'By code'; n.dispatchEvent(new Event('change', { bubbles: true })); document.getElementById('team-form').reset(); });
            await page.keyboard.press('Escape');
            await page.waitForTimeout(200);
            const closed2 = await page.evaluate(() => document.getElementById('modal-team').classList.contains('hidden'));
            assert(dialogs.length === 2 && closed2, 'Escape with no change asked or stayed open: ' + JSON.stringify({ dialogs, closed2 }));
            // Cancel after typing closes without asking
            await page.evaluate(() => modals.showAddTeam());
            await page.waitForTimeout(300);
            await page.click('#team-name');
            await page.keyboard.type('Fake Cancel Team');
            await page.click('#modal-team button.btn--secondary');
            await page.waitForTimeout(200);
            const closed3 = await page.evaluate(() => document.getElementById('modal-team').classList.contains('hidden'));
            assert(dialogs.length === 2 && closed3, 'Cancel asked or stayed open: ' + JSON.stringify({ dialogs, closed3 }));
            // Save after typing closes without asking, and the next open is clean
            await page.evaluate(async sid => {
                await modals.showEditStudent(sid);
                await new Promise(r => setTimeout(r, 300));
            }, ids.studentIds[0]);
            await page.click('#student-email');
            await page.keyboard.press('End');
            await page.keyboard.type('x');
            await page.click('#modal-student button.btn--primary');
            await page.waitForTimeout(600);
            const saved = await page.evaluate(async sid => ({ closed: document.getElementById('modal-student').classList.contains('hidden'), email: (await db.students.get(sid)).email }), ids.studentIds[0]);
            assert(dialogs.length === 2 && saved.closed && /x$/.test(saved.email), 'Save asked, or did not save: ' + JSON.stringify({ dialogs, saved }));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'unsaved changes: Full Edit and the checkpoint page ask before leaving; Save doesn\'t; Delete assignment and Delete team ask first (3-15, DL16, X16)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            // The harness answers every confirm() with OK; here each question is recorded and answered as set
            const dialogs = [];
            await page.exposeFunction('__recordConfirm', m => { dialogs.push(m); });
            await page.evaluate(() => { window.__answer = false; window.confirm = m => { window.__recordConfirm(String(m)); return window.__answer; }; });
            const setAnswer = v => page.evaluate(a => { window.__answer = a; }, v);
            const visible = () => page.evaluate(() => document.querySelector('.page:not(.hidden)')?.id);
            // Full Edit, opened and left with no change: no question
            await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
            await page.waitForFunction(() => pages.activityEdit._formFor && pages.activityEdit._formFor.mode === 'edit', null, { timeout: 10000 });
            await page.waitForTimeout(300);
            await page.evaluate(() => router.navigate('activities'));
            assert(dialogs.length === 0 && await visible() === 'page-activities', 'Full Edit with no change asked: ' + JSON.stringify(dialogs));
            // Typed in: leaving asks; "Cancel" stays (two Classroom links must survive staying and saving)
            await page.evaluate(aid => db.activities.update(aid, { classroomLinks: { 'FAKE-COURSE-1': 'FAKE-CW-1', 'FAKE-COURSE-2': 'FAKE-CW-2' } }), ids.activityId);
            await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
            await page.waitForFunction(() => pages.activityEdit._formFor && pages.activityEdit._formFor.mode === 'edit', null, { timeout: 10000 });
            await page.waitForTimeout(300);
            await page.click('#fe-name');
            await page.keyboard.press('End');
            await page.keyboard.type(' edited');
            await page.evaluate(() => router.navigate('activities'));
            assert(dialogs.length === 1 && /Leave Full Edit without saving/.test(dialogs[0]) && await visible() === 'page-activity-edit', 'Full Edit typed, leave: ' + JSON.stringify(dialogs));
            // Its own Cancel button asks too
            await page.click('#page-activity-edit button.btn--secondary:has-text("Cancel")');
            await page.waitForTimeout(200);
            assert(dialogs.length === 2 && await visible() === 'page-activity-edit', 'Full Edit Cancel after typing: ' + JSON.stringify(dialogs));
            // Save: no question, and it leaves
            await page.click('#page-activity-edit button.btn--primary:has-text("Save")');
            await page.waitForTimeout(800);
            const afterSave = await page.evaluate(async aid => { const a = await db.activities.get(aid); return { name: a.name, links: a.classroomLinks }; }, ids.activityId);
            assert(dialogs.length === 2 && await visible() === 'page-activity-detail' && afterSave.name === 'Test Activity 1 edited', 'Full Edit Save: ' + JSON.stringify({ dialogs, afterSave, page: await visible() }));
            assert(JSON.stringify(afterSave.links) === JSON.stringify({ 'FAKE-COURSE-1': 'FAKE-CW-1', 'FAKE-COURSE-2': 'FAKE-CW-2' }), 'Classroom links after Cancel → stay → Save: ' + JSON.stringify(afterSave.links));
            // A list row added by a tap counts as a change
            await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
            await page.waitForFunction(() => pages.activityEdit._formFor && pages.activityEdit._formFor.mode === 'edit', null, { timeout: 10000 });
            await page.waitForTimeout(300);
            // (its section starts folded: unfold it, then tap "+ Add Goal")
            await page.evaluate(() => {
                for (let el = document.querySelector('#page-activity-edit button[onclick*="addLearningGoal"]'); el; el = el.parentElement) {
                    if (el.style && el.style.display === 'none') el.style.display = '';
                    el.classList && el.classList.remove('hidden', 'collapsed');
                }
            });
            await page.locator('#page-activity-edit button[onclick*="addLearningGoal"]').first().click();
            await setAnswer(true);
            await page.evaluate(() => router.navigate('activities'));
            assert(dialogs.length === 3 && await visible() === 'page-activities', 'Full Edit row added, leave (OK): ' + JSON.stringify(dialogs));
            // The checkpoint page: a tap on a student's box, then leaving, asks
            await setAnswer(false);
            await page.evaluate(() => router.navigate('checkpoint'));
            await page.waitForTimeout(300);
            await page.evaluate(async ({ classId, activityId, teamId, cp }) => {
                await db.checkpoints.update(cp, { questions: [{ question: 'Fake question?', expectedResponse: 'Fake answer' }] });
                const P = pages.checkpoint;
                P.reset();
                P.selectedClass = await db.classes.get(classId);
                await P.selectActivity(await db.activities.get(activityId));
                await P.selectTeam(await db.teams.get(teamId));
                await P.selectCheckpoint(await db.checkpoints.get(cp));
            }, { classId: ids.classId, activityId: ids.activityId, teamId: ids.teamId, cp: ids.checkpointIds[0] });
            await page.waitForTimeout(300);
            // A "visual reference only" box doesn't count as a change (leaving and coming back doesn't ask)
            await page.click('#page-checkpoint input[title="Visual reference only"]');
            const vrDirty = await page.evaluate(() => guards.isDirty('page-checkpoint'));
            assert(!vrDirty && dialogs.length === 3, 'the visual-reference box counted as a change');
            await page.click(`#check-${ids.studentIds[0]}`);
            await page.evaluate(() => router.navigate('dashboard'));
            assert(dialogs.length === 4 && /Leave the checkpoint page without saving/.test(dialogs[3]) && await visible() === 'page-checkpoint', 'checkpoint tap, leave: ' + JSON.stringify(dialogs));
            // Saved: leaving doesn't ask
            await page.evaluate(() => pages.checkpoint.saveProgress());
            await page.waitForTimeout(300);
            await page.evaluate(() => router.navigate('dashboard'));
            assert(dialogs.length === 4 && await visible() === 'page-dashboard', 'checkpoint saved, leave: ' + JSON.stringify(dialogs));
            // Delete assignment and Delete team ask first: "Cancel" keeps them, "OK" deletes
            const del = await page.evaluate(async ({ aid, tid }) => {
                await pages.activities.deleteActivity(aid);
                await pages.teams.deleteTeam(tid);
                return { a: !!(await db.activities.get(aid)).deletedAt, t: !!(await db.teams.get(tid)).deletedAt };
            }, { aid: ids.activityId, tid: ids.teamId });
            assert(!del.a && !del.t && dialogs.length === 6 && /Delete the assignment "Test Activity 1 edited"/.test(dialogs[4]) && /Delete the team "Test Team A"/.test(dialogs[5]), 'Delete, answered Cancel: ' + JSON.stringify({ del, dialogs }));
            await setAnswer(true);
            const del2 = await page.evaluate(async ({ aid, tid }) => {
                await pages.activities.deleteActivity(aid);
                await pages.teams.deleteTeam(tid);
                return { a: !!(await db.activities.get(aid)).deletedAt, t: !!(await db.teams.get(tid)).deletedAt };
            }, { aid: ids.activityId, tid: ids.teamId });
            assert(del2.a && del2.t, 'Delete, answered OK: ' + JSON.stringify(del2));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'update bar (i255 with #45): an open form with unsaved changes holds the reload with "Save or close what you\'re editing first"; once it is closed, the tap reloads',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const gone = async () => { try { return await page.evaluate(() => window.__beforeReload !== true); } catch (e) { return true; } };
            const dialogs = [];
            page.on('dialog', d => { dialogs.push(d.type()); d.dismiss().catch(() => {}); });
            // A changed, unsaved student form (guards.js counts it as unsaved)
            await page.evaluate(() => { router.navigate('students'); });
            await page.waitForTimeout(300);
            await page.evaluate(() => { ui.showModal('modal-student'); guards.markDirty('modal-student'); });
            const unsaved = await page.evaluate(() => guards.anyUnsaved());
            assert(unsaved, 'the open, changed student form did not count as unsaved');
            await page.evaluate(() => { window.__beforeReload = true; showUpdateToast({ postMessage: () => {} }); });
            await page.click('#sw-update-toast', { force: true });
            await page.waitForTimeout(800);
            const held = await page.evaluate(() => ({
                here: window.__beforeReload === true,
                bar: document.getElementById('sw-update-toast').textContent,
                tappable: !document.getElementById('sw-update-toast').dataset.reloading,
                closing: syncWork.closing
            })).catch(() => ({ here: false }));
            assert(held.here && dialogs.length === 0, 'the app tried to reload with an unsaved form: ' + JSON.stringify({ held, dialogs }));
            assert(held.bar === "💾 Save or close what you're editing first, then tap to reload" && held.tappable && !held.closing, 'the bar did not ask to save or close first: ' + JSON.stringify(held));
            // Closed: the next tap reloads, with no leave question
            await page.evaluate(() => ui.hideModal('modal-student'));
            await page.click('#sw-update-toast', { force: true });
            const t0 = Date.now(); let reloaded = false;
            while (Date.now() - t0 < 10000) { if (await gone()) { reloaded = true; break; } await page.waitForTimeout(100); }
            assert(reloaded && dialogs.length === 0, 'after closing the form, the tap did not reload: ' + JSON.stringify(dialogs));
            await page.waitForLoadState('load');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'sync reliability: settings, class and note edits written without updatedAt reach the other device; differing settings = 0; pulls keep timestamps (3-17)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(pc.page);
            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await seedFakeData(ipad.page);
            for (let i = 0; i < 100 && !stub.callsFor('load_from_drive').some(c => c.body.requestingDevice === 'iPad'); i++) await ipad.page.waitForTimeout(100);
            await ipad.page.waitForTimeout(300);
            const push = p => p.evaluate(async () => { driveSync._dirty = true; return driveSync.push(); });
            const pull = p => p.evaluate(() => driveSyncPull.checkOnLoad());
            // Line both devices up, and give the PC a note the iPad also has
            const noteId = await pc.page.evaluate(sid => db.notes.add({ entityType: 'student', entityId: sid, content: 'Fake note', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }), ids.studentIds[0]);
            await push(pc.page); await pull(ipad.page); await push(ipad.page); await pull(pc.page);
            // The PC changes things the way the app's screens do: no updatedAt, no markDirty
            const dirty = await pc.page.evaluate(async ({ classId, noteId }) => {
                driveSync._dirty = false;
                await db.settings.put({ key: 'period-year-map', value: { 1: classId, 2: classId } });
                await db.settings.put({ key: 'skill-categories', value: ['Fake A', 'Fake B'] });
                await db.settings.put({ key: 'active-school-year', value: '2026-2027' });
                await db.settings.put({ key: 'last-manual-export', value: 'PC-ONLY' });
                await db.classes.update(classId, { name: 'Fake Renamed Class' });
                await db.notes.update(noteId, { content: 'Fake note, edited on the PC' });
                return driveSync._dirty;
            }, { classId: ids.classId, noteId });
            await ipad.page.evaluate(() => db.transaction('rw', db.settings, async () => { if (typeof syncHooks !== 'undefined') syncHooks.markBulk(); await db.settings.put({ key: 'last-manual-export', value: 'IPAD-ONLY' }); }));
            await push(pc.page);
            await pull(ipad.page);
            const settingsOf = p => p.evaluate(() => db.settings.toArray().then(rows => Object.fromEntries(rows.filter(r => !['last-manual-export', 'anon-id-counter'].includes(r.key)).map(r => [r.key, JSON.stringify(r.value)]))));
            const [a, b] = [await settingsOf(pc.page), await settingsOf(ipad.page)];
            const differing = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]);
            const onIpad = await ipad.page.evaluate(async ({ classId, noteId }) => ({
                className: (await db.classes.get(classId)).name,
                note: (await db.notes.get(noteId)).content,
                exportAt: (await db.settings.get('last-manual-export')).value,
                mapStamp: (await db.settings.get('period-year-map')).updatedAt
            }), { classId: ids.classId, noteId });
            const pcMapStamp = await pc.page.evaluate(() => db.settings.get('period-year-map').then(r => r.updatedAt));
            // And back: the iPad renames the flex period
            await ipad.page.evaluate(() => db.settings.put({ key: 'flex-period-name', value: 'Fake Flex' }));
            await push(ipad.page); await pull(pc.page);
            const back = await pc.page.evaluate(() => db.settings.get('flex-period-name').then(r => r && r.value));
            assert(dirty === true, 'a change made without markDirty was not queued for upload');
            assert(differing.length === 0, 'settings that differ after the sync: ' + differing.join(', '));
            assert(onIpad.className === 'Fake Renamed Class' && onIpad.note === 'Fake note, edited on the PC', 'class/note edits: ' + JSON.stringify(onIpad));
            assert(onIpad.exportAt === 'IPAD-ONLY', "the PC's last-export time replaced the iPad's own");
            assert(pcMapStamp && onIpad.mapStamp === pcMapStamp, 'the pull re-stamped a pulled record: ' + JSON.stringify({ pc: pcMapStamp, ipad: onIpad.mapStamp }));
            assert(back === 'Fake Flex', 'the iPad\'s setting did not reach the PC: ' + back);
            assert(real(pc.errors).length === 0 && real(ipad.errors).length === 0, 'page errors: ' + real(pc.errors).concat(real(ipad.errors)).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'alerts (i261): a dashboard visit rebuilds the alerts without marking the data dirty, so no upload starts',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const { context, page, errors } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            // An assignment that ended in January, nobody done: one overdue alert per fake student
            await page.evaluate(id => db.activities.update(id, { endDate: '2026-01-02' }), ids.activityId);
            // A first visit writes real data once (in-progress submissions); measure the visits after it
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(1200);
            const before = await page.evaluate(() => { clearTimeout(driveSync._timer); driveSync._dirty = false; return driveSync._changeSeq; });
            const uploadsBefore = stub.callsFor('save_to_drive').length;
            for (let i = 0; i < 3; i++) {
                await page.evaluate(() => router.navigate('dashboard'));
                await page.waitForTimeout(800);
                await page.evaluate(() => alertsEngine.refresh());
            }
            const after = await page.evaluate(async () => ({ dirty: driveSync._dirty, seq: driveSync._changeSeq, alerts: await db.alerts.count(), stamped: (await db.alerts.toArray()).filter(a => a.updatedAt).length }));
            assert(after.alerts === 4, 'expected 4 fake overdue alerts, found ' + after.alerts);
            assert(after.dirty === false && after.seq === before, 'rebuilding the alerts marked the data dirty: ' + JSON.stringify({ before, after }));
            assert(after.stamped === 0, after.stamped + ' alerts were stamped with updatedAt');
            assert(stub.callsFor('save_to_drive').length === uploadsBefore, 'a dashboard visit started an upload');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "alerts (i261): a pull doesn't add the other device's alerts on top of this device's own",
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(pc.page);
            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await seedFakeData(ipad.page);
            for (let i = 0; i < 100 && !stub.callsFor('load_from_drive').some(c => c.body.requestingDevice === 'iPad'); i++) await ipad.page.waitForTimeout(100);
            await ipad.page.waitForTimeout(300);
            for (const p of [pc.page, ipad.page]) await p.evaluate(id => db.activities.update(id, { endDate: '2026-01-02' }), ids.activityId);
            // The PC has visited its dashboard more often, so its alert ids are higher (as on her devices)
            for (let i = 0; i < 3; i++) await pc.page.evaluate(() => alertsEngine.refresh());
            await ipad.page.evaluate(() => alertsEngine.refresh());
            const pcAlerts = await pc.page.evaluate(() => db.alerts.toArray().then(r => r.map(a => a.id)));
            const ipadOwn = await ipad.page.evaluate(() => db.alerts.toArray().then(r => r.map(a => a.id)));
            await pc.page.evaluate(async () => { driveSync._dirty = true; return driveSync.push(); });
            const pulled = await ipad.page.evaluate(() => driveSyncPull.checkOnLoad());
            const ipadAfter = await ipad.page.evaluate(() => db.alerts.toArray().then(r => r.map(a => a.id)));
            const actName = await ipad.page.evaluate(id => db.activities.get(id).then(a => a.endDate), ids.activityId);
            assert(pcAlerts.length === 4 && ipadOwn.length === 4 && Math.min(...pcAlerts) > Math.max(...ipadOwn), 'set-up: ' + JSON.stringify({ pcAlerts, ipadOwn }));
            assert(actName === '2026-01-02', 'the pull did not run: ' + JSON.stringify(pulled));
            assert(ipadAfter.length === 4 && JSON.stringify(ipadAfter) === JSON.stringify(ipadOwn), "the iPad's alerts after the pull: " + JSON.stringify({ own: ipadOwn, after: ipadAfter }));
            assert(real(pc.errors).length === 0 && real(ipad.errors).length === 0, 'page errors: ' + real(pc.errors).concat(real(ipad.errors)).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: "hub sync (i294): each student row carries the student's email; a student with none sends an empty one, and only active students are sent",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            await page.evaluate(async s => {
                await db.students.update(s[1], { email: '  liam.fake@example.test  ' });
                await db.students.update(s[2], { email: '' });
                await db.students.update(s[3], { status: 'inactive' });
            }, ids.studentIds);
            const rows = await page.evaluate(async aid => (await hubSync.buildPayload(await db.activities.get(aid), 'test-token', { classroomDetails: true })).activities[0].students.map(r => [r.displayName, r.email]).sort((a, b) => a[0].localeCompare(b[0])), ids.activityId);
            const want = [['Ada T.', 'ada@example.test'], ['Liam O.', 'liam.fake@example.test'], ['Maya S.', '']];
            assert(JSON.stringify(rows) === JSON.stringify(want), 'student rows: ' + JSON.stringify(rows));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "certifications (i295): the Certify form's 'Passed on' date is kept (an earlier day stays that day), the save still stamps and uploads; a future day is refused",
        fn: async ({ browser, base }) => {
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const { page, errors, context } = await openApp(browser, base, { localStorageInit: ls });
            const ids = await seedFakeData(page);
            const toolId = await page.evaluate(() => db.inventory.add({ name: 'Fake Drill Press', category: 'tools', location: 'Fake bench', quantity: 1 }));
            await page.evaluate(() => { window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, ...rest) => { window.__toasts.push(String(m)); return orig(m, ...rest); }; router.navigate('skills'); });
            await page.waitForTimeout(400);
            const certify = (date, sid) => page.evaluate(async ({ date, sid, classId }) => {
                await pages.skills.showCertifyModal();
                const d = document.getElementById('certify-date');
                const shown = d ? { value: d.value, max: d.max } : null;
                if (d) d.value = date;
                await pages.skills.loadCertifyStudents(classId);
                document.querySelector(`.certify-student-cb[value="${sid}"]`).checked = true;
                clearTimeout(driveSync._timer); driveSync._dirty = false;
                await pages.skills.saveCertifications();
                return { shown, dirty: driveSync._dirty, toast: window.__toasts.slice(-1)[0] };
            }, { date, sid, classId: ids.classId });
            const today = await page.evaluate(() => getTodayString());
            // An earlier day
            const r1 = await certify('2026-10-05', ids.studentIds[0]);
            const c1 = await page.evaluate(sid => db.certifications.where('studentId').equals(sid).first(), ids.studentIds[0]);
            assert(r1.shown && r1.shown.value === today && r1.shown.max === today, "the 'Passed on' field (default today, no later day): " + JSON.stringify(r1.shown));
            assert(c1 && c1.toolId === toolId && formatDateLocal(c1.certifiedAt) === '2026-10-05', 'the saved certification: ' + JSON.stringify(c1));
            assert(c1.createdAt && c1.updatedAt && r1.dirty === true, 'stamps and upload (7b): ' + JSON.stringify({ c1, dirty: r1.dirty }));
            // A future day is refused, nothing saved
            const r2 = await certify('2099-01-01', ids.studentIds[1]);
            const n2 = await page.evaluate(sid => db.certifications.where('studentId').equals(sid).count(), ids.studentIds[1]);
            assert(n2 === 0 && /can't be in the future/.test(r2.toast || ''), 'a future date: ' + JSON.stringify({ n2, toast: r2.toast }));
            // Today keeps the moment of saving
            const r3 = await certify(today, ids.studentIds[1]);
            const c3 = await page.evaluate(sid => db.certifications.where('studentId').equals(sid).first(), ids.studentIds[1]);
            assert(c3 && formatDateLocal(c3.certifiedAt) === today && Math.abs(Date.now() - new Date(c3.certifiedAt)) < 120000, 'today: ' + JSON.stringify(c3));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'certifications (i295): with no tool chosen, Certify refuses with a message and saves nothing',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            await page.evaluate(() => { window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, ...rest) => { window.__toasts.push(String(m)); return orig(m, ...rest); }; router.navigate('skills'); });
            await page.waitForTimeout(400);
            // No tools in the inventory, so the tool list is empty
            const r = await page.evaluate(async ({ sid, classId }) => {
                await pages.skills.showCertifyModal();
                await pages.skills.loadCertifyStudents(classId);
                document.querySelector(`.certify-student-cb[value="${sid}"]`).checked = true;
                await pages.skills.saveCertifications();
                return { rows: await db.certifications.count(), toast: window.__toasts.slice(-1)[0], open: !document.getElementById('modal-certify').classList.contains('hidden') };
            }, { sid: ids.studentIds[0], classId: ids.classId });
            assert(r.rows === 0, r.rows + ' certification(s) saved with no tool');
            assert(/Choose a tool/.test(r.toast || '') && r.open, 'the refusal: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint ratings: only changes are written; no question about lower levels (i202 option 3); deselecting removes the rating (3-03, DL6)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId, activityId, teamId, cp, s0, s1 }) => {
                const P = pages.checkpoint;
                const now = new Date().toISOString();
                const skillId = await db.skills.add({ name: 'Fake Checkpoint Skill', category: 'Design', createdAt: now });
                await db.checkpoints.update(cp, { skillsAssessable: [skillId] });
                await db.skillLevels.add({ studentId: s0, skillId, level: 'Advanced', createdAt: now, updatedAt: now });
                await db.skillLevels.add({ studentId: s1, skillId, level: 'Proficient', createdAt: now, updatedAt: now });
                let asked = 0;
                window.confirm = () => { asked++; return false; };
                const open = async () => {
                    P.reset();
                    P.selectedClass = await db.classes.get(classId);
                    await P.selectActivity(await db.activities.get(activityId));
                    await P.selectTeam(await db.teams.get(teamId));
                    await P.selectCheckpoint(await db.checkpoints.get(cp));
                };
                const obs = () => db.skillObservations.where('activityId').equals(activityId).toArray();
                const out = {};
                await open();
                P.setSkillRating(s0, skillId, 'Proficient');
                P.setSkillRating(s1, skillId, 'Beginning');
                await P.saveProgress();
                out.askedFirst = asked;
                out.levelKept = (await db.skillLevels.where('studentId').equals(s0).first()).level;
                out.s1Level = (await db.skillLevels.where('studentId').equals(s1).first()).level;
                const before = (await obs()).map(o => o.updatedAt).join();
                // Reopen and save without changes: nothing rewritten, nothing asked
                await open();
                await new Promise(res => setTimeout(res, 5));
                asked = 0;
                await P.saveProgress();
                out.askedResave = asked;
                out.rewritten = (await obs()).map(o => o.updatedAt).join() !== before;
                // Deselect student 2's rating (tap it again) and save: it's removed
                P.setSkillRating(s1, skillId, 'Beginning');
                await P.saveProgress();
                const all = await obs();
                out.s1Live = all.filter(o => o.studentId === s1 && !o.deletedAt).length;
                out.s1Deleted = all.filter(o => o.studentId === s1 && o.deletedAt).length;
                await open();
                out.shownAfterRemove = !!document.querySelector(`#skill-btn-${s1}-${skillId}-B.active`);
                // Rating again adds a new row (a removed one isn't brought back)
                P.setSkillRating(s1, skillId, 'Developing');
                await P.saveProgress();
                const again = (await obs()).filter(o => o.studentId === s1);
                out.s1Rows = again.length;
                out.s1LiveRating = again.filter(o => !o.deletedAt).map(o => o.rating).join();
                // A removed rating that set the current level: the level stays, and she's told
                const toasts = () => document.getElementById('toast-container').textContent;
                // i202 option 3: student 2's lower rating set the level, so removing it above already said so
                out.noticeBefore = /The level stays at Beginning; change it on the Skills page/.test(toasts());
                P.setSkillRating(s0, skillId, 'Advanced');
                await P.saveProgress();                       // sets student 1's level from this assignment
                P.setSkillRating(s0, skillId, 'Advanced');    // tap again: removed
                await P.saveProgress();
                out.notice = /The level stays at Advanced; change it on the Skills page/.test(toasts());
                out.levelAfter = (await db.skillLevels.where('studentId').equals(s0).first()).level;
                return out;
            }, { classId: ids.classId, activityId: ids.activityId, teamId: ids.teamId, cp: ids.checkpointIds[0], s0: ids.studentIds[0], s1: ids.studentIds[1] });
            // i202 option 3: no question; each lowered level is the engine's level for the replayed ratings
            // (one rating each here: Proficient and Beginning)
            assert(r.askedFirst === 0 && r.levelKept === 'Proficient' && r.s1Level === 'Beginning', 'lower ratings: ' + JSON.stringify(r));
            assert(r.askedResave === 0 && !r.rewritten, 'an unchanged save rewrote ratings: ' + JSON.stringify(r));
            assert(r.s1Live === 0 && r.s1Deleted === 1 && !r.shownAfterRemove, 'deselect: ' + JSON.stringify(r));
            assert(r.s1Rows === 2 && r.s1LiveRating === 'Developing', 'rating again: ' + JSON.stringify(r));
            assert(r.noticeBefore && r.notice && r.levelAfter === 'Advanced', 'level-stays notice: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "skill levels (i296, i202 option 3): on the checkpoint page a lower rating sets the engine's level for the replayed ratings, with no question",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId, activityId, teamId, cp, s0 }) => {
                const P = pages.checkpoint;
                const t = '2026-09-01T13:00:00.000Z';
                const skillId = await db.skills.add({ name: 'Fake Lowering Skill', category: 'Design', createdAt: t });
                await db.checkpoints.update(cp, { skillsAssessable: [skillId] });
                // Two earlier Advanced ratings, and the level they set
                for (const day of ['2026-09-01', '2026-09-08']) await db.skillObservations.add({ studentId: s0, skillId, activityId, checkpointId: null, rating: 'Advanced', originalRating: 'Advanced', evidenceType: 'observation', createdAt: day + 'T13:00:00.000Z', updatedAt: day + 'T13:00:00.000Z' });
                await db.skillLevels.add({ studentId: s0, skillId, level: 'Advanced', createdAt: t, updatedAt: t });
                let asked = 0;
                window.confirm = () => { asked++; return true; };
                P.reset();
                P.selectedClass = await db.classes.get(classId);
                await P.selectActivity(await db.activities.get(activityId));
                await P.selectTeam(await db.teams.get(teamId));
                await P.selectCheckpoint(await db.checkpoints.get(cp));
                P.setSkillRating(s0, skillId, 'Developing');
                await P.saveProgress();
                const engine = await masteryEngine.recomputeSkillScore(s0, skillId, classId);
                return { asked, level: (await db.skillLevels.where('studentId').equals(s0).first()).level, engine: engine.level, score: engine.score };
            }, { classId: ids.classId, activityId: ids.activityId, teamId: ids.teamId, cp: ids.checkpointIds[0], s0: ids.studentIds[0] });
            // 100, 100, then Developing (70) weighted down: 0.40 × 70 + 0.60 × 100 = 88 → Proficient
            assert(r.asked === 0, 'asked ' + r.asked + ' question(s)');
            assert(r.engine === 'Proficient' && r.score === 88 && r.level === 'Proficient', 'level after a lower rating: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "skill levels (i296, i202 option 3): in the assignment view a lower rating sets the engine's level for the replayed ratings, with no question",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId, activityId, s0 }) => {
                const t = '2026-09-01T13:00:00.000Z';
                const skillId = await db.skills.add({ name: 'Fake Lowering Skill', category: 'Design', createdAt: t });
                for (const day of ['2026-09-01', '2026-09-08']) await db.skillObservations.add({ studentId: s0, skillId, activityId, checkpointId: null, rating: 'Advanced', originalRating: 'Advanced', evidenceType: 'observation', createdAt: day + 'T13:00:00.000Z', updatedAt: day + 'T13:00:00.000Z' });
                await db.skillLevels.add({ studentId: s0, skillId, level: 'Advanced', createdAt: t, updatedAt: t });
                state.selectedActivity = activityId;
                router.navigate('activity-detail');
                await new Promise(res => setTimeout(res, 800));
                // The view's rating controls for this student and skill, as the page draws them
                const box = document.createElement('div');
                box.innerHTML = `<button class="mastery-rating-btn selected" data-obs-group="${s0}-${skillId}" data-selected-level="Developing"></button>` +
                    `<select id="obs-evidence-${s0}-${skillId}"><option value="observation" selected>Observation</option></select><input id="obs-note-${s0}-${skillId}" value="">`;
                document.body.appendChild(box);
                let asked = 0;
                window.confirm = () => { asked++; return true; };
                await pages.activityDetail.saveSkillObservation(activityId, s0, skillId);
                box.remove();
                const engine = await masteryEngine.recomputeSkillScore(s0, skillId, classId);
                return { asked, level: (await db.skillLevels.where('studentId').equals(s0).first()).level, engine: engine.level, obs: await db.skillObservations.where('studentId').equals(s0).count() };
            }, { classId: ids.classId, activityId: ids.activityId, s0: ids.studentIds[0] });
            assert(r.obs === 3, 'the rating was not saved: ' + JSON.stringify(r));
            assert(r.asked === 0, 'asked ' + r.asked + ' question(s)');
            assert(r.engine === 'Proficient' && r.level === 'Proficient', 'level after a lower rating: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'skill levels (i296): a higher rating still raises the level to that rating (today\'s rule, not the engine\'s)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId, activityId, teamId, cp, s0 }) => {
                const P = pages.checkpoint;
                const t = '2026-09-01T13:00:00.000Z';
                const skillId = await db.skills.add({ name: 'Fake Raising Skill', category: 'Design', createdAt: t });
                await db.checkpoints.update(cp, { skillsAssessable: [skillId] });
                await db.skillObservations.add({ studentId: s0, skillId, activityId, checkpointId: null, rating: 'Developing', originalRating: 'Developing', evidenceType: 'observation', createdAt: t, updatedAt: t });
                await db.skillLevels.add({ studentId: s0, skillId, level: 'Developing', createdAt: t, updatedAt: t });
                P.reset();
                P.selectedClass = await db.classes.get(classId);
                await P.selectActivity(await db.activities.get(activityId));
                await P.selectTeam(await db.teams.get(teamId));
                await P.selectCheckpoint(await db.checkpoints.get(cp));
                P.setSkillRating(s0, skillId, 'Advanced');
                await P.saveProgress();
                const engine = await masteryEngine.recomputeSkillScore(s0, skillId, classId);
                return { level: (await db.skillLevels.where('studentId').equals(s0).first()).level, engine: engine.level };
            }, { classId: ids.classId, activityId: ids.activityId, teamId: ids.teamId, cp: ids.checkpointIds[0], s0: ids.studentIds[0] });
            // The engine would say Proficient (0.65 × 100 + 0.35 × 70 = 89.5); the stored level follows the rating
            assert(r.engine === 'Proficient' && r.level === 'Advanced', 'a higher rating: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'auto-backups (i297): over the size cap the oldest snapshots go first, and the newest is always kept',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                await backupDb.backups.clear();
                const ids = [];
                const save = async slot => { await autoBackup.save(slot); ids.push((await backupDb.backups.orderBy('createdAt').last()).id); };
                await save('noon');
                const one = (await backupDb.backups.get(ids[0])).data.length;
                // Room for two and a half fake snapshots: after five saves, the newest two are left
                autoBackup.MAX_TOTAL_CHARS = Math.floor(one * 2.5);
                for (const slot of ['four', 'noon', 'four', 'noon']) { await new Promise(res => setTimeout(res, 5)); await save(slot); }
                const left = (await backupDb.backups.orderBy('createdAt').toArray()).map(b => ({ id: b.id, size: b.size }));
                // A cap smaller than one snapshot still keeps the newest
                autoBackup.MAX_TOTAL_CHARS = 10;
                await new Promise(res => setTimeout(res, 5));
                await save('four');
                const tiny = (await backupDb.backups.toArray()).map(b => b.id);
                // A safety snapshot (before a restore) is never the one removed
                await new Promise(res => setTimeout(res, 5));
                const safetyId = await autoBackup.saveSafety('Fake safety');
                const afterSafety = (await backupDb.backups.toArray()).map(b => b.id);
                return { one, ids, left, tiny, safetyId, afterSafety };
            });
            assert(JSON.stringify(r.left.map(b => b.id)) === JSON.stringify(r.ids.slice(3, 5)), 'left after five saves: ' + JSON.stringify(r));
            assert(r.left.every(b => b.size === r.one), 'each snapshot records its size: ' + JSON.stringify(r.left));
            assert(JSON.stringify(r.tiny) === JSON.stringify([r.ids[5]]), 'with a tiny cap: ' + JSON.stringify(r));
            assert(r.safetyId && JSON.stringify(r.afterSafety) === JSON.stringify([r.safetyId]), 'the safety snapshot: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'auto-backups (i297): the count cap still holds (14), and the size cap is 200 MB of snapshot text',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(async () => {
                await backupDb.backups.clear();
                for (let i = 0; i < 16; i++) { await autoBackup.save(i % 2 ? 'noon' : 'four'); await new Promise(res => setTimeout(res, 3)); }
                return { count: await backupDb.backups.count(), max: autoBackup.MAX_BACKUPS, cap: autoBackup.MAX_TOTAL_CHARS };
            });
            assert(r.count === 14 && r.max === 14, 'count cap: ' + JSON.stringify(r));
            assert(r.cap === 200 * 1024 * 1024, 'size cap: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'import (i298): the preview warns that Merge is only safe between devices that were in sync; pressing Merge asks first, and Cancel changes nothing',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const before = await page.evaluate(async () => ({ students: await db.students.count(), backups: await backupDb.backups.count() }));
            await page.evaluate(() => { window.__asked = []; window.confirm = m => { window.__asked.push(String(m)); return false; }; router.navigate('settings'); });
            await page.setInputFiles('#import-file-input', new URL('./fixtures/fake-roster.json', import.meta.url).pathname);
            await page.waitForSelector('#import-merge-btn', { state: 'visible' });
            const shown = await page.evaluate(() => { const w = document.getElementById('import-merge-warning'); return w ? w.textContent : null; });
            assert(shown && /in sync/.test(shown) && /Replace All is the safe choice/.test(shown), 'the preview\'s Merge warning: ' + shown);
            assert(!(await page.$eval('#import-merge-btn', b => b.disabled)), 'Merge is switched off for this file');
            // Cancel: the preview stays open and nothing is imported or snapshotted
            await page.click('#import-merge-btn');
            await page.waitForTimeout(400);
            const r = await page.evaluate(async () => ({ asked: window.__asked, open: !document.getElementById('modal-import-preview').classList.contains('hidden'), students: await db.students.count(), backups: await backupDb.backups.count() }));
            assert(r.asked.length === 1 && /Replace All is the safe choice/.test(r.asked[0]), 'the question: ' + JSON.stringify(r.asked));
            assert(r.open && r.students === before.students && r.backups === before.backups, 'Cancel changed something: ' + JSON.stringify({ before, r }));
            // OK: the merge goes ahead
            await page.evaluate(() => { window.confirm = () => true; });
            await page.click('#import-merge-btn');
            for (let i = 0; i < 50 && (await page.evaluate(() => backupDb.backups.count())) < before.backups + 1; i++) await page.waitForTimeout(200);
            const label = await page.evaluate(() => backupDb.backups.orderBy('createdAt').last().then(b => b.label));
            assert(/Before import \(Merge\)/.test(label), 'after OK, the merge did not run: ' + label);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'export ratings (i299): the CSV button gives the offline page\'s rows (renamed and merged skills, removed ratings and students left out), saved to this device only',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ s }) => {
                const t = '2026-08-01T12:00:00.000Z';
                const renamed = await db.skills.add({ name: 'Fake Measuring', previousName: 'Fake Measure', category: 'Design', createdAt: t });
                const mergedAway = await db.skills.add({ name: 'Fake Old Saw', category: 'Design', retired: true, createdAt: t });
                const target = await db.skills.add({ name: 'Fake Cutting', category: 'Design', createdAt: t });
                await db.students.update(s[1], { deletedAt: '2026-10-02T12:00:00.000Z', status: 'deleted' });
                const o = (sid, skillId, rating, createdAt, extra = {}) => db.skillObservations.add({ studentId: sid, skillId, rating, evidenceType: 'observation', createdAt, updatedAt: createdAt, ...extra });
                await o(s[0], renamed, 'Proficient', '2026-09-10T14:00:00.000Z');
                await o(s[0], target, 'Developing', '2026-10-01T14:00:00.000Z', { premigrationSkillId: mergedAway, premigrationCreatedAt: '2026-08-28T14:00:00.000Z' });
                await o(s[0], renamed, 'Advanced', '2026-09-11T14:00:00.000Z', { deletedAt: '2026-09-12T14:00:00.000Z' });   // removed rating
                await o(s[1], renamed, 'Beginning', '2026-09-10T14:00:00.000Z');                                                // removed student
                await o(s[0], target, 'Developing', '2026-10-01T14:00:00.000Z', { evidenceType: 'migrated' });                  // placeholder
                await o(99999, renamed, 'Beginning', '2026-09-10T14:00:00.000Z');                                               // student not found
            }, { s: ids.studentIds });
            const callsBefore = stub.calls.length;
            await page.evaluate(() => { router.navigate('settings'); clearTimeout(driveSync._timer); driveSync._dirty = false; window.__seq = driveSync._changeSeq; });
            await page.waitForTimeout(300);
            await page.click('button.tab-btn:has-text("Data")');   // Settings → Data
            await page.click('#ratings-export-btn');
            await page.waitForSelector('#modal-ratings-export:not(.hidden)');
            const make = async (o) => {
                await page.selectOption('#ratings-export-name', o.name);
                await page.selectOption('#ratings-export-skill', o.skill);
                await page.fill('#ratings-export-from', o.from || '');
                await page.selectOption('#ratings-export-rating', o.rating);
                await page.evaluate(() => { document.getElementById('ratings-export-status').textContent = ''; });
                await page.click('#ratings-export-make');
                await page.waitForFunction(() => /^(Done\.|No ratings matched\.|Could not)/.test(document.getElementById('ratings-export-status').textContent));
                return page.evaluate(() => ({ rows: ratingsExport._rows, out: document.getElementById('ratings-export-out').textContent }));
            };
            // The names on her sheet now: old skill names and the ratings' original dates
            const a = await make({ name: 'first-last', skill: 'old', rating: 'letter' });
            assert(JSON.stringify(a.rows) === JSON.stringify([['Ada Tester', 'Fake Old Saw', '2026-08-28', 'D'], ['Ada Tester', 'Fake Measure', '2026-09-10', 'P']]), 'old names: ' + JSON.stringify(a.rows));
            assert(/Rows made: 2 \(all ratings\)/.test(a.out) && /removed ratings: 1/.test(a.out) && /ratings of removed students: 1/.test(a.out) && /migration placeholders .*: 1/.test(a.out) && /student or skill not found: 1/.test(a.out), 'summary: ' + a.out);
            // ShopFlow's names now, whole words, Last, First
            const b = await make({ name: 'last-first', skill: 'current', rating: 'word' });
            assert(JSON.stringify(b.rows) === JSON.stringify([['Tester, Ada', 'Fake Measuring', '2026-09-10', 'Proficient'], ['Tester, Ada', 'Fake Cutting', '2026-10-01', 'Developing']]), 'current names: ' + JSON.stringify(b.rows));
            // From a date
            const c = await make({ name: 'first-last', skill: 'old', rating: 'letter', from: '2026-09-01' });
            assert(c.rows.length === 1 && c.rows[0][1] === 'Fake Measure' && /before 2026-09-01: 1/.test(c.out), 'from-date: ' + JSON.stringify(c));
            // The file: header, the page's cells, saved to this device
            const [download] = await Promise.all([page.waitForEvent('download'), page.click('#ratings-export-actions button:first-child')]);
            const text = fs.readFileSync(await download.path(), 'utf8');
            assert(download.suggestedFilename() === `shopflow-skill-ratings-${await page.evaluate(() => getTodayString())}.csv`, 'file name: ' + download.suggestedFilename());
            assert(text === '﻿Student,Skill,Date,Rating\r\nAda Tester,Fake Measure,2026-09-10,P', 'file: ' + JSON.stringify(text));
            // Nothing synced, uploaded or sent
            const after = await page.evaluate(() => ({ dirty: driveSync._dirty, seqSame: driveSync._changeSeq === window.__seq }));
            assert(!after.dirty && after.seqSame && stub.calls.length === callsBefore, 'the export wrote or sent something: ' + JSON.stringify({ after, calls: stub.calls.slice(callsBefore).map(c => c.action) }));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "inventory (i300): 'Update existing equipment' previews counts first, then updates in one go; names and categories never change; items not in the file are left alone",
        fn: async ({ browser, base }) => {
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const { page, errors, context } = await openApp(browser, base, { localStorageInit: ls });
            const ids = await page.evaluate(async () => {
                const t = '2026-09-01T12:00:00.000Z';
                const add = o => db.inventory.add({ threshold: 0, location: '', notes: '', createdAt: t, updatedAt: t, ...o });
                return {
                    hammer: await add({ name: 'Fake Hammer', category: 'tools', quantity: 3, location: 'Bin A' }),
                    tape: await add({ name: 'Fake Tape', category: 'materials', quantity: 10, threshold: 2 }),
                    glue: await add({ name: 'Fake Glue', category: 'materials', quantity: 1 }),
                    saw1: await add({ name: 'Fake Saw', category: 'tools', quantity: 1 }),
                    saw2: await add({ name: 'fake saw ', category: 'tools', quantity: 1 }),
                    clamp: await add({ name: 'Fake Clamp', category: 'tools', quantity: 6 })
                };
            });
            const csv = [
                'item,category,shopflow_category,consumable,quantity,unit,location,source,reorder_at,notes',
                ' FAKE HAMMER ,Hand tools,tools,no,5,each,"Shelf 2, left",count,,',
                'Fake Tape,Supplies,safety,yes,10,rolls,,count,4,"Blue ""painter"" tape"',
                'Fake Glue,,materials,,,,,,,',
                'Fake Saw,,tools,no,2,,,,,',
                'Fake Wire,,electronics,yes,30,ft,Bin 4,count,10,',
                'Fake Nut,,materials,yes,100,each,,,,',
                'fake nut,,materials,yes,90,each,,,,',
                'Fake Bad,,tools,,lots,,,,,'
            ].join('\r\n') + '\r\n';
            const file = path.join(os.tmpdir(), `shopflow-test-${process.pid}-room-count.csv`);
            fs.writeFileSync(file, '﻿' + csv);
            const before = await page.evaluate(() => db.inventory.toArray());
            await page.evaluate(() => { router.navigate('settings'); clearTimeout(driveSync._timer); driveSync._dirty = false; });
            await page.setInputFiles('#update-equipment-file', file);
            await page.waitForSelector('#modal-equipment-update:not(.hidden)');
            const preview = await page.evaluate(() => ({
                counts: document.getElementById('equipment-update-counts').textContent.replace(/\s+/g, ' ').trim(),
                updates: [...document.querySelectorAll('#equipment-update-list li')].map(li => li.textContent),
                adds: [...document.querySelectorAll('#equipment-add-list li')].map(li => li.textContent),
                dups: [...document.querySelectorAll('#equipment-dup-list li')].map(li => li.textContent),
                cats: [...document.querySelectorAll('#equipment-category-list li')].map(li => li.textContent),
                problems: [...document.querySelectorAll('#equipment-problem-list li')].map(li => li.textContent)
            }));
            assert(preview.counts === '2 will update · 1 will add · 1 unchanged · 2 duplicate names (not changed) · 1 in ShopFlow but not in the file (left alone)', 'counts: ' + preview.counts);
            assert(preview.updates.length === 2 && /Fake Hammer: quantity 3 → 5; unit \(blank\) → each; consumable \(blank\) → no; location Bin A → Shelf 2, left/.test(preview.updates[0]), 'updates: ' + JSON.stringify(preview.updates));
            assert(/Fake Tape: low-stock threshold 2 → 4; unit \(blank\) → rolls; consumable \(blank\) → yes; notes \(blank\) → Blue "painter" tape$/.test(preview.updates[1]), 'tape: ' + preview.updates[1]);
            assert(JSON.stringify(preview.adds) === JSON.stringify(['Fake Wire (electronics, 30 ft)']), 'adds: ' + JSON.stringify(preview.adds));
            assert(preview.dups.length === 2 && /Fake Saw \(1 in the file, 2 in ShopFlow\)/.test(preview.dups[0]) && /Fake Nut \(2 in the file, 0 in ShopFlow\)/.test(preview.dups[1]), 'duplicates: ' + JSON.stringify(preview.dups));
            assert(preview.cats.length === 1 && /Fake Tape: ShopFlow "materials", file "safety" \(category differs, not changed\)/.test(preview.cats[0]), 'category: ' + JSON.stringify(preview.cats));
            assert(preview.problems.length === 1 && /Row 9 \(Fake Bad\): quantity is not a number/.test(preview.problems[0]), 'problems: ' + JSON.stringify(preview.problems));
            // Nothing written by the preview
            assert(JSON.stringify(await page.evaluate(() => db.inventory.toArray())) === JSON.stringify(before), 'the preview changed the inventory');
            // Apply
            await page.click('#equipment-update-apply');
            await page.waitForSelector('#modal-equipment-update', { state: 'hidden' });
            const after = await page.evaluate(async () => ({ items: await db.inventory.toArray(), dirty: driveSync._dirty, snap: (await backupDb.backups.orderBy('createdAt').last()).label }));
            const by = id => after.items.find(i => i.id === id);
            const hammer = by(ids.hammer), tape = by(ids.tape), wire = after.items.find(i => i.name === 'Fake Wire');
            assert(hammer.name === 'Fake Hammer' && hammer.category === 'tools' && hammer.quantity === 5 && hammer.unit === 'each' && hammer.consumable === false && hammer.location === 'Shelf 2, left', 'hammer: ' + JSON.stringify(hammer));
            assert(tape.category === 'materials' && tape.threshold === 4 && tape.quantity === 10 && tape.consumable === true && tape.notes === 'Blue "painter" tape', 'tape: ' + JSON.stringify(tape));
            assert(wire && wire.category === 'electronics' && wire.quantity === 30 && wire.threshold === 10 && wire.unit === 'ft' && wire.location === 'Bin 4' && wire.consumable === true, 'wire: ' + JSON.stringify(wire));
            for (const k of ['glue', 'saw1', 'saw2', 'clamp']) assert(JSON.stringify(by(ids[k])) === JSON.stringify(before.find(i => i.id === ids[k])), k + ' changed: ' + JSON.stringify(by(ids[k])));
            assert(after.items.length === before.length + 1, 'item count: ' + after.items.length);
            assert(after.dirty === true && /Before equipment update/.test(after.snap), 'sync and snapshot: ' + JSON.stringify({ dirty: after.dirty, snap: after.snap }));
            // The inventory page shows the unit and the consumable mark
            await page.evaluate(() => router.navigate('inventory'));
            await page.waitForTimeout(500);
            const card = await page.evaluate(() => [...document.querySelectorAll('.card')].map(c => c.textContent.replace(/\s+/g, ' ')).find(t => t.includes('Fake Tape')) || '');
            assert(/Total Quantity: 10 rolls Consumable/.test(card), 'inventory card: ' + card);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "inventory (i300): a JSON file works too; Cancel changes nothing; a failure part-way through changes nothing (one transaction)",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await page.evaluate(() => db.inventory.add({ name: 'Fake Drill', category: 'tools', quantity: 2, threshold: 0, location: 'Bin C', createdAt: '2026-09-01T12:00:00.000Z' }));
            const file = tempJson('room-count', [{ item: 'Fake Drill', quantity: 4, reorder_at: 1 }, { item: 'Fake Bit Set', shopflow_category: 'tools', quantity: 3 }]);
            const before = await page.evaluate(() => db.inventory.toArray());
            await page.evaluate(() => router.navigate('settings'));
            // Cancel
            await page.setInputFiles('#update-equipment-file', file);
            await page.waitForSelector('#modal-equipment-update:not(.hidden)');
            const counts = await page.textContent('#equipment-update-counts');
            assert(/1 will update · 1 will add · 0 unchanged/.test(counts.replace(/\s+/g, ' ')), 'JSON counts: ' + counts);
            await page.click('#modal-equipment-update .modal__footer .btn--secondary');
            await page.waitForTimeout(300);
            assert(JSON.stringify(await page.evaluate(() => db.inventory.toArray())) === JSON.stringify(before), 'Cancel changed the inventory');
            // A failure on the add, after the update was written: everything is rolled back
            await page.setInputFiles('#update-equipment-file', file);
            await page.waitForSelector('#modal-equipment-update:not(.hidden)');
            await page.evaluate(() => { window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, ...rest) => { window.__toasts.push(String(m)); return orig(m, ...rest); }; db.inventory.add = () => Promise.reject(new Error('fake write failure')); });
            await page.evaluate(() => pages.settings.applyEquipmentUpdate());
            const r = await page.evaluate(async () => ({ items: await db.inventory.toArray(), toast: window.__toasts.slice(-1)[0] }));
            assert(JSON.stringify(r.items) === JSON.stringify(before), 'a failed update left changes behind: ' + JSON.stringify(r.items));
            assert(/failed, so nothing was changed/.test(r.toast || ''), 'the failure message: ' + r.toast);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "students (i428): the CSV import strips Excel's start character, shows a preview before writing, matches by school email first, never matches a deleted student, and sets the Wildcat teacher email",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);   // Ada, Liam, Maya, Noah Tester-family: period 1, Wildcat teacher teacher@example.test
            const extra = await page.evaluate(async () => {
                const now = new Date().toISOString();
                const goneId = await db.students.add({ firstName: 'Fake', lastName: 'Gone', name: 'Fake Gone', email: 'gone@example.test', status: 'active', deletedAt: now, anonId: 'STU-TEST-GONE', createdAt: now });
                await db.teachers.add({ lastName: 'Fakewild', email: 'fakewild@example.test' });
                return { goneId };
            });
            // Saved by Excel as "CSV UTF-8": a byte-order mark before the first header
            const csv = '﻿' + [
                'First Name,Last Name,Anonymous ID,Class,Period,Email,Wildcat Teacher,Wildcat Teacher Email',
                'Adaline,Tester,,Test Engineering 1,1, ADA@Example.TEST ,,',             // email match (any case, spaces): a new first name
                'Fake,Gone,,Test Engineering 1,1,gone@example.test,,',                   // only a deleted student has this email: a new student
                'Maya,Sample,,test engineering 1,1,maya@example.test,,',                 // nothing new
                'Fake,Newone,,Test Engineering 1,2,newone@example.test,Fakewild,',       // new; teacher from the teacher list by name
                'Fake,Newone,,Test Engineering 1,3,NEWONE@example.test,,',               // the same new student, a second period
                'Fake,Wildmail,,Test Engineering 1,1,wildmail@example.test,,fakewild@example.test',
                'Noah,Fixture,,Test Engineering 1,1,noah@example.test,,FakeWild@example.test',
                'Fake,Noclass,,No Such Class,1,noclass@example.test,,'
            ].join('\r\n') + '\r\n';
            const file = path.join(os.tmpdir(), `shopflow-test-${process.pid}-i428-roster.csv`);
            fs.writeFileSync(file, csv);
            const snap = () => page.evaluate(async () => JSON.stringify({ s: await db.students.toArray(), e: await db.enrollments.toArray() }));
            const before = await snap();
            await page.evaluate(() => router.navigate('students'));
            await page.setInputFiles('#csv-file-input', file);
            await page.waitForSelector('#modal-roster-import:not(.hidden)', { timeout: 8000 });
            const preview = await page.evaluate(() => ({
                counts: document.getElementById('roster-import-counts').textContent.replace(/\s+/g, ' ').trim(),
                adds: [...document.querySelectorAll('#roster-add-list li')].map(li => li.textContent),
                updates: [...document.querySelectorAll('#roster-update-list li')].map(li => li.textContent),
                skipped: [...document.querySelectorAll('#roster-skip-list li')].map(li => li.textContent),
                notes: [...document.querySelectorAll('#roster-note-list li')].map(li => li.textContent)
            }));
            assert(preview.counts === '3 will add · 2 will update · 1 unchanged · 1 skipped', 'counts: ' + preview.counts);
            assert(preview.adds.length === 3 && /^Fake Gone/.test(preview.adds[0]) && /^Fake Newone \(newone@example\.test\); new enrollment: period 2, period 3$/.test(preview.adds[1]) && /^Fake Wildmail/.test(preview.adds[2]), 'adds: ' + JSON.stringify(preview.adds));
            assert(/^Ada Tester: first name Ada → Adaline$/.test(preview.updates[0]), 'Ada: ' + preview.updates[0]);
            assert(/^Noah Fixture: Wildcat teacher Teacher → Fakewild; Wildcat teacher email teacher@example\.test → fakewild@example\.test$/.test(preview.updates[1]), 'Noah: ' + preview.updates[1]);
            assert(preview.skipped.length === 1 && /^Row 9 \(Fake Noclass\): no class named "No Such Class"$/.test(preview.skipped[0]), 'skipped: ' + JSON.stringify(preview.skipped));
            assert(preview.notes.some(n => /^Row 3 \(Fake Gone\): a deleted student has this school email/.test(n)), 'notes: ' + JSON.stringify(preview.notes));
            assert(await snap() === before, 'the preview wrote something');
            // Import
            await page.click('#roster-import-apply');
            await page.waitForSelector('#modal-roster-import', { state: 'hidden' });
            const r = await page.evaluate(async ({ ids, goneId }) => {
                const year = await getActiveSchoolYear();
                const students = await db.students.toArray(), enr = await db.enrollments.toArray();
                const by = (f, l) => students.filter(s => s.firstName === f && s.lastName === l && !s.deletedAt);
                const enrOf = id => enr.filter(e => e.studentId === id).map(e => `${e.period}|${e.schoolYear}|${e.classId || ''}`).sort();
                const newGone = by('Fake', 'Gone')[0], newone = by('Fake', 'Newone'), wild = by('Fake', 'Wildmail')[0];
                return {
                    year, count: students.length,
                    ada: students.find(s => s.id === ids.studentIds[0]),
                    noah: students.find(s => s.id === ids.studentIds[3]),
                    oldGone: students.find(s => s.id === goneId),
                    newGone, newoneCount: newone.length, newone: newone[0], wild,
                    enrGone: newGone ? enrOf(newGone.id) : null, enrNewone: newone[0] ? enrOf(newone[0].id) : null,
                    enrAda: enrOf(ids.studentIds[0]),
                    snapshot: ((await backupDb.backups.orderBy('createdAt').last()) || {}).label,
                    log: (await db.activityLog.toArray()).map(l => l.description).filter(d => /CSV roster import/.test(d))
                };
            }, { ids, goneId: extra.goneId });
            assert(r.count === 8, 'student count (4 + 1 deleted + 3 new): ' + r.count);
            assert(r.ada.firstName === 'Adaline' && r.ada.name === 'Adaline Tester' && r.ada.email === 'ada@example.test', 'Ada (matched by email; her stored email kept): ' + JSON.stringify(r.ada));
            assert(JSON.stringify(r.enrAda) === JSON.stringify([`1|${r.year}|`]), 'Ada got a second period-1 enrollment: ' + JSON.stringify(r.enrAda));
            assert(r.noah.wildcatTeacher === 'Fakewild' && r.noah.wildcatTeacherEmail === 'fakewild@example.test', 'Noah: ' + JSON.stringify(r.noah));
            assert(r.oldGone.deletedAt && r.oldGone.firstName === 'Fake' && r.oldGone.anonId === 'STU-TEST-GONE', 'the deleted student changed: ' + JSON.stringify(r.oldGone));
            assert(r.newGone && r.newGone.id !== extra.goneId && r.newGone.uid && r.newGone.anonId && r.newGone.anonId !== 'STU-TEST-GONE' && r.newGone.status === 'active', 'new student: ' + JSON.stringify(r.newGone));
            assert(JSON.stringify(r.enrGone) === JSON.stringify([`1|${r.year}|${ids.classId}`]), 'new student enrollment: ' + JSON.stringify(r.enrGone));
            assert(r.newoneCount === 1 && r.newone.wildcatTeacher === 'Fakewild' && r.newone.wildcatTeacherEmail === 'fakewild@example.test', 'Newone: ' + JSON.stringify(r.newone));
            assert(JSON.stringify(r.enrNewone) === JSON.stringify([`2|${r.year}|${ids.classId}`, `3|${r.year}|${ids.classId}`]), 'Newone enrollments: ' + JSON.stringify(r.enrNewone));
            assert(r.wild && r.wild.wildcatTeacherEmail === 'fakewild@example.test' && r.wild.wildcatTeacher === 'Fakewild', 'Wildmail: ' + JSON.stringify(r.wild));
            assert(/Before roster import/.test(r.snapshot || '') && r.log.length === 1 && /3 added, 2 updated, 1 unchanged, 1 skipped/.test(r.log[0]), 'snapshot and log: ' + JSON.stringify({ s: r.snapshot, l: r.log }));
            // The Students page shows the new students
            await page.waitForFunction(() => /Newone/.test(document.getElementById('students-grid').textContent) && /Adaline/.test(document.getElementById('students-grid').textContent), null, { timeout: 5000 })
                .catch(async () => { throw new Error('students grid: ' + (await page.textContent('#students-grid')).slice(0, 300)); });
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "students (i428): the CSV import's Cancel writes nothing; a failure part-way writes nothing (one transaction); a preview gone stale writes nothing; the legacy format still works",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const legacy = [
                'Name,Class,Period,Email,Wildcat Teacher',
                '"Placer, Fake",Test Engineering 1,1,placer@example.test,',             // legacy "Last, First"
                'Fake Trialson,Test Engineering 1,1,trialson@example.test,',
                'Liam O\'Brien,Test Engineering 1,2,LIAM@example.test,'                 // email match; a new period
            ].join('\n') + '\n';
            const file = path.join(os.tmpdir(), `shopflow-test-${process.pid}-i428-legacy.csv`);
            fs.writeFileSync(file, legacy);
            const snap = () => page.evaluate(async () => JSON.stringify({ s: await db.students.toArray(), e: await db.enrollments.toArray() }));
            const before = await snap();
            await page.evaluate(() => { router.navigate('students'); window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, ...rest) => { window.__toasts.push(String(m)); return orig(m, ...rest); }; });
            const open = async () => {
                await page.setInputFiles('#csv-file-input', file);
                await page.waitForSelector('#modal-roster-import:not(.hidden)', { timeout: 8000 });
                return (await page.textContent('#roster-import-counts')).replace(/\s+/g, ' ').trim();
            };
            // Cancel
            const counts = await open();
            assert(counts === '2 will add · 1 will update · 0 unchanged · 0 skipped', 'legacy counts: ' + counts);
            const upd = await page.textContent('#roster-update-list');
            assert(/Liam O'Brien: new enrollment: period 2/.test(upd), 'Liam: ' + upd);
            await page.click('#modal-roster-import .modal__footer .btn--secondary');
            await page.waitForSelector('#modal-roster-import', { state: 'hidden' });
            assert(await snap() === before, 'Cancel wrote something');
            // A failure on an enrollment, after a student was added: everything is rolled back
            await open();
            await page.evaluate(() => { window.__origEnrAdd = db.enrollments.add; db.enrollments.add = () => Promise.reject(new Error('fake write failure')); });
            await page.evaluate(() => pages.students.applyRosterImport());
            const t1 = await page.evaluate(() => window.__toasts.slice(-1)[0]);
            assert(await snap() === before, 'a failed import left changes behind');
            assert(/failed, so nothing was changed/.test(t1 || ''), 'failure message: ' + t1);
            await page.evaluate(() => { db.enrollments.add = window.__origEnrAdd; });
            // The data changes between the preview and Import (as a sync would): nothing is written
            await open();
            await page.evaluate(async sid => { await db.students.update(sid, { email: 'liam.changed@example.test' }); }, ids.studentIds[1]);
            const mid = await snap();
            await page.evaluate(() => pages.students.applyRosterImport());
            const t2 = await page.evaluate(() => window.__toasts.slice(-1)[0]);
            assert(await snap() === mid, 'a stale preview wrote something');
            assert(/changed since the preview/.test(t2 || ''), 'stale message: ' + t2);
            // Legacy names split as before when it does go through
            await page.evaluate(async sid => { await db.students.update(sid, { email: 'liam@example.test' }); }, ids.studentIds[1]);
            await open();
            await page.click('#roster-import-apply');
            await page.waitForSelector('#modal-roster-import', { state: 'hidden' });
            const r = await page.evaluate(async () => (await db.students.toArray()).filter(s => /^(Placer|Trialson)$/.test(s.lastName)).map(s => `${s.firstName}|${s.lastName}`).sort());
            assert(JSON.stringify(r) === JSON.stringify(['Fake|Placer', 'Fake|Trialson']), 'legacy names: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "enrollments (i430): End enrollment on the student page takes the student off attendance, End Class (teams and Wildcat), the period chips and the team's period from the end date on; the day before still lists them; the page shows \"ended <date>\"; Undo end brings them back",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);   // Ada, Liam, Maya, Noah: period 1; Test Team A = Ada + Liam
            const maya = ids.studentIds[2];
            const setup = await page.evaluate(async ({ classId, maya }) => {
                const now = new Date().toISOString(); const year = await getActiveSchoolYear();
                await db.settings.put({ key: 'period-year-map', value: { 1: classId, 2: classId } });
                const e1 = (await db.enrollments.where('studentId').equals(maya).toArray())[0].id;
                const e2 = await db.enrollments.add({ studentId: maya, period: '2', schoolYear: year, createdAt: now });
                const solo = await db.teams.add({ name: 'Fake Team Solo', classId, createdAt: now });
                await db.teamMembers.add({ teamId: solo, studentId: maya });
                const d = n => { const x = new Date(); x.setDate(x.getDate() + n); return formatDateString(x); };
                return { e1, e2, solo, today: getTodayString(), yesterday: d(-1), tomorrow: d(1) };
            }, { classId: ids.classId, maya });
            const sel = (id, v) => page.evaluate(({ id, v }) => { const s = document.getElementById(id); if (![...s.options].some(o => o.value === v)) { const o = document.createElement('option'); o.value = v; o.textContent = v; s.appendChild(o); } s.value = v; }, { id, v });
            // Who each list shows for period 1 on a day
            const lists = async (date) => {
                await page.evaluate(() => router.navigate('attendance'));
                await page.waitForTimeout(200);
                await sel('attendance-period', '1');
                const att = await page.evaluate(async date => {
                    document.getElementById('attendance-date').value = date;
                    pages.attendance.pendingChanges = {};
                    await pages.attendance.render();
                    // The rows under "Enrolled in Period 1" (before the "Other Students" header) are the enrolled ones
                    let enrolled = false; const out = [];
                    for (const el of document.getElementById('attendance-student-list').children) {
                        if (!el.classList.contains('attendance__student-item')) { if (/Enrolled in Period/.test(el.textContent)) enrolled = true; else if (/Other Students/.test(el.textContent)) enrolled = false; continue; }
                        out.push({ id: Number(el.dataset.studentId), enrolled });
                    }
                    return out;
                }, date);
                await sel('end-class-period', '1');
                const ec = await page.evaluate(async () => {
                    await modals.loadEndClassTeams();
                    return { teams: [...document.querySelectorAll('#end-class-teams-list span')].map(s => s.textContent.trim()),
                        wildcat: [...document.querySelectorAll('#end-class-wildcat-list .wildcat-student-checkbox')].map(c => Number(c.value)) };
                });
                return { att, ec };
            };
            const attEnrolled = l => l.att.filter(x => x.enrolled).map(x => x.id);

            // Before: Maya is on every period-1 list
            const before = await lists(setup.today);
            assert(attEnrolled(before).includes(maya) && before.ec.wildcat.includes(maya) && before.ec.teams.includes('Fake Team Solo'), 'before: ' + JSON.stringify(before));

            // End her period-1 enrollment on the student page: date picker (default today), confirm, save
            await page.evaluate(id => router.navigate('student-detail', id), maya);
            await page.waitForSelector(`#end-enrollment-btn-${setup.e1}`, { timeout: 8000 });
            const label = await page.textContent(`#end-enrollment-btn-${setup.e1}`);
            assert(/End enrollment/.test(label), 'button label: ' + label);
            await page.click(`#end-enrollment-btn-${setup.e1}`);
            await page.waitForSelector(`#end-enrollment-date-${setup.e1}`);
            const dflt = await page.inputValue(`#end-enrollment-date-${setup.e1}`);
            assert(dflt === setup.today, 'the date picker should default to today: ' + dflt);
            const unchanged = await page.evaluate(id => db.enrollments.get(id), setup.e1);
            assert(!unchanged.endedOn, 'opening the picker wrote something: ' + JSON.stringify(unchanged));
            await page.click(`#end-enrollment-confirm-${setup.e1}`);
            await page.waitForSelector(`#undo-end-enrollment-${setup.e1}`, { timeout: 8000 });
            const row = await page.evaluate(id => db.enrollments.get(id), setup.e1);
            assert(row.endedOn === setup.today && row.updatedAt && row.updatedAt >= unchanged.createdAt && row.period === '1' && !row.deletedAt, 'stored: ' + JSON.stringify(row));
            const other = await page.evaluate(id => db.enrollments.get(id), setup.e2);
            assert(!other.endedOn, 'the period-2 enrollment changed: ' + JSON.stringify(other));
            // History: the page still shows it, as ended
            const page1 = await page.textContent('#student-detail-content');
            assert(/Period 1[^]*ended/i.test(page1) && /Period 2/.test(page1), 'student page: ' + page1.replace(/\s+/g, ' ').slice(0, 400));
            assert(await page.isVisible(`#end-enrollment-btn-${setup.e2}`) && !(await page.$(`#end-enrollment-btn-${setup.e1}`)), 'buttons after the end');

            // From the end date on: off attendance, End Class teams and Wildcat
            const after = await lists(setup.today);
            assert(!attEnrolled(after).includes(maya), 'attendance still lists her as enrolled today: ' + JSON.stringify(after.att));
            assert(!after.ec.wildcat.includes(maya), 'End Class Wildcat list still has her: ' + JSON.stringify(after.ec));
            assert(!after.ec.teams.includes('Fake Team Solo') && after.ec.teams.includes('Test Team A'), 'End Class teams: ' + JSON.stringify(after.ec));
            // The day before the end date: still listed (past attendance keeps her)
            const dayBefore = await lists(setup.yesterday);
            assert(attEnrolled(dayBefore).includes(maya), 'attendance the day before the end should list her: ' + JSON.stringify(dayBefore.att));
            // Saving today's attendance writes nothing for her
            await page.evaluate(async today => {
                document.getElementById('attendance-date').value = today; pages.attendance.pendingChanges = {};
                await pages.attendance.render(); await pages.attendance.saveAttendance();
            }, setup.today);
            const recs = await page.evaluate(async ({ maya, today }) => (await db.attendance.toArray()).filter(r => r.studentId == maya && r.date === today && String(r.period) === '1').length, { maya, today: setup.today });
            assert(recs === 0, 'a saved attendance wrote a row for an ended enrollment: ' + recs);
            // The team's period comes from her current enrollment (period 2), not the ended one
            const tp = await page.evaluate(async t => { await modals.autoAssignTeamPeriod(t); return (await db.teams.get(t)).period; }, setup.solo);
            assert(String(tp) === '2', 'team period: ' + tp);
            // The Students page chips show period 2 only
            const chips = async () => { await page.evaluate(() => router.navigate('students')); await page.waitForTimeout(300);
                return page.evaluate(async () => {
                    pages.students.currentFilter = 'active';
                    const sel = document.getElementById('period-select');
                    if (![...sel.options].some(o => o.value === '')) { const o = document.createElement('option'); o.value = ''; o.textContent = 'All'; sel.appendChild(o); }
                    sel.value = '';
                    await pages.students.render();
                    const c = [...document.querySelectorAll('#students-grid .student-card')].find(c => /Maya/.test(c.querySelector('h4').textContent));
                    return c ? c.querySelector('.student-card__info p').innerText.trim() : null; }); };
            const ch = await chips();
            assert(ch === 'Period 2', 'chips: ' + ch);
            // An end date still ahead counts as current until then
            await page.evaluate(async ({ e, d }) => { await db.enrollments.update(e, { endedOn: d }); }, { e: setup.e1, d: setup.tomorrow });
            const ahead = await lists(setup.today);
            assert(attEnrolled(ahead).includes(maya) && ahead.ec.wildcat.includes(maya), 'an end date of tomorrow should still list her today: ' + JSON.stringify(ahead));
            await page.evaluate(async ({ e, d }) => { await db.enrollments.update(e, { endedOn: d }); }, { e: setup.e1, d: setup.today });
            // Edit Student's save (which rewrites this year's enrollments) keeps the ended one ended
            const edited = await page.evaluate(async ({ maya, e1 }) => {
                await modals.showEditStudent(maya);
                await new Promise(res => setTimeout(res, 300));
                const box = document.querySelector('.student-period-checkbox[value="1"]');
                const ticked = box ? box.checked : null;
                document.getElementById('student-email').value = 'maya.edited@example.test';
                await modals.saveStudent();
                const year = await getActiveSchoolYear();
                const p1 = (await db.enrollments.where('studentId').equals(maya).toArray()).filter(e => String(e.period) === '1' && (!e.schoolYear || e.schoolYear === year));
                return { ticked, email: (await db.students.get(maya)).email, p1, e1: await db.enrollments.get(e1) };
            }, { maya, e1: setup.e1 });
            assert(edited.email === 'maya.edited@example.test', 'the edit did not save: ' + JSON.stringify(edited));
            assert(edited.ticked !== true, 'Edit Student ticked the ended period: ' + JSON.stringify(edited));
            assert(edited.e1 && edited.e1.endedOn === setup.today && edited.p1.length === 1, 'Edit Student un-ended or replaced the enrollment: ' + JSON.stringify(edited));

            // Undo end
            await page.evaluate(id => router.navigate('student-detail', id), maya);
            await page.waitForSelector(`#undo-end-enrollment-${setup.e1}`, { timeout: 8000 });
            await page.click(`#undo-end-enrollment-${setup.e1}`);
            await page.waitForSelector(`#end-enrollment-btn-${setup.e1}`, { timeout: 8000 });
            const back = await page.evaluate(id => db.enrollments.get(id), setup.e1);
            assert(!('endedOn' in back) || back.endedOn == null, 'Undo end left endedOn: ' + JSON.stringify(back));
            const restored = await lists(setup.today);
            assert(attEnrolled(restored).includes(maya) && restored.ec.wildcat.includes(maya) && restored.ec.teams.includes('Fake Team Solo'), 'after Undo end: ' + JSON.stringify(restored));
            const log = await page.evaluate(async () => (await db.activityLog.toArray()).map(l => l.description).filter(d => /enrollment/i.test(d)));
            assert(log.some(d => /Ended enrollment/.test(d)) && log.some(d => /Undid the end/.test(d)), 'log: ' + JSON.stringify(log));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "students (i430): the CSV import's preview lists who is in the class but not in the file, unticked; only ticked students are ended, on the chosen date, in the same import; an unticked one is unchanged",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);   // Ada, Liam, Maya, Noah: Test Engineering 1, period 1
            const [ada, liam, maya, noah] = ids.studentIds;
            const extra = await page.evaluate(async ({ classId, liam }) => {
                const now = new Date().toISOString(); const year = await getActiveSchoolYear();
                const prior = year === '2025-2026' ? '2024-2025' : '2025-2026';
                const other = await db.classes.add({ name: 'Fake Other Class', color: '#999999', createdAt: now });
                await db.settings.put({ key: 'period-year-map', value: { 1: classId, 4: other } });
                // Liam is also in another class: that class isn't in the file, so it isn't listed
                await db.enrollments.add({ studentId: liam, period: '4', schoolYear: year, classId: other, createdAt: now });
                // A prior-year enrollment in this class isn't listed either
                const old = await db.students.add({ firstName: 'Fake', lastName: 'Lastyear', name: 'Fake Lastyear', email: 'lastyear@example.test', classId, status: 'active', createdAt: now });
                await db.enrollments.add({ studentId: old, period: '1', schoolYear: prior, classId, createdAt: now });
                return { other, old };
            }, { classId: ids.classId, liam });
            // Ada and Liam are in the file exactly as stored: nothing to add or update
            const csv = [
                'First Name,Last Name,Anonymous ID,Class,Period,Email,Wildcat Teacher',
                'Ada,Tester,,Test Engineering 1,1,ada@example.test,Teacher',
                "Liam,O'Brien,,Test Engineering 1,1,liam@example.test,Teacher"
            ].join('\n') + '\n';
            const file = path.join(os.tmpdir(), `shopflow-test-${process.pid}-i430-roster.csv`);
            fs.writeFileSync(file, csv);
            const snap = () => page.evaluate(async () => JSON.stringify({ s: await db.students.toArray(), e: await db.enrollments.toArray() }));
            const before = await snap();
            await page.evaluate(() => router.navigate('students'));
            await page.setInputFiles('#csv-file-input', file);
            await page.waitForSelector('#modal-roster-import:not(.hidden)', { timeout: 8000 });
            const preview = await page.evaluate(() => ({
                counts: document.getElementById('roster-import-counts').textContent.replace(/\s+/g, ' ').trim(),
                section: (document.getElementById('roster-end-section') || {}).textContent || '',
                rows: [...document.querySelectorAll('#roster-end-section .roster-end-check')].map(c => ({ eid: Number(c.value), sid: Number(c.dataset.studentId), checked: c.checked, label: c.closest('label').textContent.replace(/\s+/g, ' ').trim() })),
                date: (document.getElementById('roster-end-date') || {}).value,
                applyDisabled: document.getElementById('roster-import-apply').disabled
            }));
            fs.unlinkSync(file);
            assert(preview.counts === '0 will add · 0 will update · 2 unchanged · 0 skipped', 'counts: ' + preview.counts);
            assert(/Not in this file: end their enrollment in Test Engineering 1 on /.test(preview.section), 'section: ' + preview.section.replace(/\s+/g, ' ').slice(0, 300));
            assert(JSON.stringify(preview.rows.map(r => r.sid).sort()) === JSON.stringify([maya, noah].sort()), 'listed students: ' + JSON.stringify(preview.rows));
            assert(preview.rows.every(r => !r.checked), 'a tick box was checked by default: ' + JSON.stringify(preview.rows));
            assert(preview.rows.some(r => /Maya Sample/.test(r.label) && /period 1/i.test(r.label)), 'labels: ' + JSON.stringify(preview.rows));
            const today = await page.evaluate(() => getTodayString());
            assert(preview.date === today, 'the end date should default to the import date: ' + preview.date);
            assert(preview.applyDisabled, 'nothing to import and nothing ticked: Import should be off');
            assert(await snap() === before, 'the preview wrote something');
            // Tick Maya only, choose Jan 4
            const mayaRow = preview.rows.find(r => r.sid === maya), noahRow = preview.rows.find(r => r.sid === noah);
            await page.check(`#roster-end-check-${mayaRow.eid}`);
            await page.fill('#roster-end-date', '2027-01-04');
            await page.dispatchEvent('#roster-end-date', 'change');
            assert(!(await page.isDisabled('#roster-import-apply')), 'a tick should turn Import on');
            const heading = await page.textContent('#roster-end-section');
            assert(/Jan 4, 2027/.test(heading) && /1 will end/.test(heading), 'heading after the date and tick: ' + heading.replace(/\s+/g, ' ').slice(0, 300));
            const noahBefore = await page.evaluate(id => db.enrollments.get(id), noahRow.eid);
            await page.click('#roster-import-apply');
            await page.waitForSelector('#modal-roster-import', { state: 'hidden' });
            const r = await page.evaluate(async ({ m, n }) => ({ m: await db.enrollments.get(m), n: await db.enrollments.get(n),
                log: (await db.activityLog.toArray()).map(l => l.description).filter(d => /CSV roster import/.test(d)),
                snapshot: ((await backupDb.backups.orderBy('createdAt').last()) || {}).label }), { m: mayaRow.eid, n: noahRow.eid });
            assert(r.m.endedOn === '2027-01-04' && r.m.updatedAt && !r.m.deletedAt, 'Maya: ' + JSON.stringify(r.m));
            assert(JSON.stringify(r.n) === JSON.stringify(noahBefore), 'Noah (unticked) changed: ' + JSON.stringify({ before: noahBefore, after: r.n }));
            assert(r.log.length === 1 && /1 enrollment ended/.test(r.log[0]), 'log: ' + JSON.stringify(r.log));
            assert(/Before roster import/.test(r.snapshot || ''), 'snapshot: ' + r.snapshot);
            // Nothing else changed: students identical, only Maya's period-1 enrollment differs
            const after = JSON.parse(await snap()), was = JSON.parse(before);
            assert(JSON.stringify(after.s) === JSON.stringify(was.s), 'students changed');
            const changed = after.e.filter(e => JSON.stringify(e) !== JSON.stringify(was.e.find(x => x.id === e.id)));
            assert(changed.length === 1 && changed[0].id === mayaRow.eid && after.e.length === was.e.length, 'enrollments changed: ' + JSON.stringify(changed));

            // A second import of the same file: Maya's enrollment is already ended, so she isn't listed again
            fs.writeFileSync(file, csv);
            await page.setInputFiles('#csv-file-input', file);
            await page.waitForSelector('#modal-roster-import:not(.hidden)', { timeout: 8000 });
            const again = await page.evaluate(() => [...document.querySelectorAll('#roster-end-section .roster-end-check')].map(c => Number(c.dataset.studentId)));
            fs.unlinkSync(file);
            assert(JSON.stringify(again) === JSON.stringify([noah]), 'second preview: ' + JSON.stringify(again));
            // A stale preview (an enrollment ended elsewhere meanwhile) writes nothing
            await page.check(`#roster-end-check-${noahRow.eid}`);
            await page.evaluate(async e => { await db.enrollments.update(e, { endedOn: '2027-01-05' }); }, noahRow.eid);
            const mid = await snap();
            await page.evaluate(() => pages.students.applyRosterImport());
            assert(await snap() === mid, 'a stale preview wrote something');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'sync (i430): an enrollment ended on one device is ended on the other, and Undo end reaches it too (uid mode; endedOn is a plain field)',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const A = await openApp(browser, base);
            const ids = await seedFakeData(A.page);
            await T.cutover(A.page);
            const B = await openApp(browser, base);
            await T.asIPad(B.page);
            await T.reseed(B.page, await T.exportFile(A.page));
            const maya = ids.studentIds[2];
            const eid = await A.page.evaluate(async sid => (await db.enrollments.where('studentId').equals(sid).toArray())[0].id, maya);
            const onB = () => B.page.evaluate(async () => {
                const s = (await db.students.toArray()).find(x => x.lastName === 'Sample');
                const e = (await db.enrollments.toArray()).filter(x => x.studentId === s.id);
                return { n: e.length, endedOn: e[0] && e[0].endedOn, has: e[0] ? ('endedOn' in e[0]) && e[0].endedOn != null : null };
            });
            // End on A (the student page's save), then B pulls A's file
            await A.page.evaluate(async eid => { await pages.studentDetail.setEnrollmentEnd(eid, '2027-01-04'); }, eid);
            const stamped = await A.page.evaluate(id => db.enrollments.get(id), eid);
            assert(stamped.endedOn === '2027-01-04' && stamped.uid, 'on A: ' + JSON.stringify(stamped));
            await T.pull(B.page, await T.syncFile(A.page));
            const b1 = await onB();
            assert(b1.n === 1 && b1.endedOn === '2027-01-04', 'B after the pull: ' + JSON.stringify(b1));
            // Undo end on A reaches B
            await A.page.waitForTimeout(20);
            await A.page.evaluate(async eid => { await pages.studentDetail.setEnrollmentEnd(eid, null); }, eid);
            await T.pull(B.page, await T.syncFile(A.page));
            const b2 = await onB();
            assert(b2.n === 1 && !b2.has, 'B after Undo end: ' + JSON.stringify(b2));
            // And the other way: B ends it, A pulls
            await B.page.waitForTimeout(20);
            const beid = await B.page.evaluate(async () => { const s = (await db.students.toArray()).find(x => x.lastName === 'Sample'); return (await db.enrollments.where('studentId').equals(s.id).toArray())[0].id; });
            await B.page.evaluate(async e => { await pages.studentDetail.setEnrollmentEnd(e, '2027-01-06'); }, beid);
            await T.pull(A.page, await T.syncFile(B.page));
            const a3 = await A.page.evaluate(id => db.enrollments.get(id), eid);
            assert(a3.endedOn === '2027-01-06', 'A after B ended it: ' + JSON.stringify(a3));
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: "i079: 'Import Equipment' skips a row with no name (and counts it) instead of stopping part-way, and adds a name listed twice in one file only once",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await page.evaluate(() => db.inventory.add({ name: 'Fake Vise', category: 'tools', quantity: 1, threshold: 0, location: '', notes: '', createdAt: '2026-09-01T12:00:00.000Z' }));
            const data = [
                { name: 'Fake Mallet', category: 'tools', quantity: 2 },
                { category: 'tools', quantity: 9 },
                { name: '   ', quantity: 4 },
                { name: 'Fake Ruler', category: 'tools', quantity: 5 },
                { name: '  fake   MALLET ', category: 'tools', quantity: 7 },
                { name: 'fake vise', quantity: 3 },
                { name: 'Fake File', category: 'tools', quantity: 1 }
            ];
            const file = path.join(os.tmpdir(), `shopflow-test-${process.pid}-i079-equipment.json`);
            fs.writeFileSync(file, JSON.stringify(data));
            await page.evaluate(() => { router.navigate('settings'); window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, t, d) => { window.__toasts.push({ m, t }); return orig(m, t, d); }; });
            await page.setInputFiles('#import-equipment-file', file);
            await page.waitForFunction(() => window.__toasts.length > 0, null, { timeout: 5000 });
            fs.unlinkSync(file);
            const out = await page.evaluate(async () => ({ toasts: window.__toasts, names: (await db.inventory.toArray()).map(i => i.name).sort() }));
            assert(JSON.stringify(out.names) === JSON.stringify(['Fake File', 'Fake Mallet', 'Fake Ruler', 'Fake Vise']), 'inventory after import: ' + JSON.stringify(out.names));
            const mallet = await page.evaluate(() => db.inventory.where('name').equals('Fake Mallet').first());
            assert(mallet && mallet.quantity === 2, 'the first Fake Mallet row should be the one kept: ' + JSON.stringify(mallet));
            assert(out.toasts.length === 1 && out.toasts[0].t === 'success' && out.toasts[0].m === 'Imported 3 equipment items (2 skipped as duplicates, 2 skipped with no name). A "Before equipment import" snapshot is under Auto-Backups.', 'toast: ' + JSON.stringify(out.toasts));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'notify teachers: the first press emails everyone; a second press emails only the new student, with a short follow-up to their teacher; nothing new sends nothing (i314)',
        fn: async ({ browser, base }) => {
            const ls = { 'automations-enabled': 'true', webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
            const { page, errors, context, stub } = await openApp(browser, base, { localStorageInit: ls });
            const { studentIds: s } = await seedFakeData(page);
            // Ada, Liam: teacher@example.test; Maya: teacher2@example.test; Noah (teacher@example.test) drops in later
            const addDropIns = ids => page.evaluate(async ids => {
                for (const id of ids) await db.attendance.add({ studentId: String(id), date: getTodayString(), period: 'wildcat', status: 'unmarked', createdAt: new Date().toISOString() });
            }, ids);
            await page.evaluate(async s => { await db.students.update(s[2], { wildcatTeacher: 'Teacher Two', wildcatTeacherEmail: 'teacher2@example.test' }); }, s);
            const press = () => page.evaluate(async () => {
                let asked = null; const toasts = [];
                window.confirm = m => { asked = m; return true; };
                const show = ui.showToast; ui.showToast = (m, t) => { toasts.push(m); return show.call(ui, m, t); };
                await pages.dashboard.sendRosterNotifications();
                for (let i = 0; i < 50 && /Sending/.test(document.getElementById('btn-send-roster-emails').textContent); i++) await new Promise(r => setTimeout(r, 100));
                await new Promise(r => setTimeout(r, 200));
                ui.showToast = show;
                return { asked, toasts };
            });
            const sends = () => stub.callsFor('send_roster_notifications');
            const shape = call => call.body.groups.map(g => `${g.teacherEmail}:${g.students.map(x => x.name).join('+')}${g.followUp ? ':follow-up' : ''}`).sort();
            await addDropIns([s[0], s[1], s[2]]);
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(400);

            // First press: everyone
            const first = await press();
            assert(sends().length === 1, `first press: expected 1 send, got ${sends().length}`);
            assert(JSON.stringify(shape(sends()[0])) === JSON.stringify(['teacher2@example.test:Maya Sample', "teacher@example.test:Ada Tester+Liam O'Brien"].sort()), 'first press groups: ' + JSON.stringify(shape(sends()[0])));

            // Noah drops in; second press: only Noah, and his teacher gets a short follow-up naming only him
            await addDropIns([s[3]]);
            const second = await press();
            assert(sends().length === 2, `second press: expected 2 sends in all, got ${sends().length}`);
            assert(JSON.stringify(shape(sends()[1])) === JSON.stringify(['teacher@example.test:Noah Fixture:follow-up']), 'second press groups: ' + JSON.stringify(shape(sends()[1])));
            const studentEmails = sends()[1].body.groups.flatMap(g => g.students.map(x => x.email));
            assert(JSON.stringify(studentEmails) === JSON.stringify(['noah@example.test']), 'second press student emails: ' + JSON.stringify(studentEmails));
            assert(/1 new student\(s\)\. 1 teacher\(s\) will get an email \(1 of them a short follow-up\)/.test(second.asked || '') && /3 student\(s\) on today's list were already emailed/.test(second.asked || ''), 'second confirm: ' + second.asked);
            assert(!/Ada|Liam|Maya/.test(second.asked || ''), 'second confirm lists already-emailed students: ' + second.asked);
            assert(/3 new student\(s\)\. 2 teacher\(s\) will get an email\./.test(first.asked || ''), 'first confirm: ' + first.asked);

            // Third press, nothing new: no send, no confirm
            const third = await press();
            assert(sends().length === 2, `third press sent again: ${sends().length} sends`);
            assert(third.asked === null && third.toasts.some(t => /already emailed today/.test(t)), 'third press: ' + JSON.stringify(third));

            // The day's record: one settings row, ids only
            const rec = await page.evaluate(() => db.settings.get('wildcat-notified-' + getTodayString()));
            assert(rec && JSON.stringify(rec.value.studentIds) === JSON.stringify(s.map(String).sort()) && rec.updatedAt, 'record: ' + JSON.stringify(rec));
            assert(!/example\.test|Ada|Liam|Maya|Noah/.test(JSON.stringify(rec)), 'the record holds names or emails: ' + JSON.stringify(rec));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'notify teachers: a send recorded on one device is honored on the other, and both devices\' records join on sync (i314)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { 'automations-enabled': 'true', webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
            const A = await openApp(browser, base, { stub, localStorageInit: ls });
            const { studentIds: s } = await seedFakeData(A.page);
            const B = await openApp(browser, base, { stub, localStorageInit: ls });
            const file = page => page.evaluate(async () => JSON.parse(JSON.stringify(await driveSync.buildSyncFile())));
            const load = (page, f) => page.evaluate(async f => {   // B starts as an exact copy of A
                await db.transaction('rw', db.tables, async () => {
                    for (const t of db.tables) { await t.clear(); if (Array.isArray(f[t.name]) && f[t.name].length) await t.bulkAdd(f[t.name]); }
                });
            }, f);
            const pull = (page, f) => page.evaluate(f => driveSync.applyPulledData(f, new Date().toISOString()), f);
            const addDropIns = (page, ids) => page.evaluate(async ids => {
                for (const id of ids) await db.attendance.add({ studentId: String(id), date: getTodayString(), period: 'wildcat', status: 'unmarked', createdAt: new Date().toISOString() });
            }, ids);
            const press = page => page.evaluate(async () => {
                window.confirm = () => true;
                await pages.dashboard.sendRosterNotifications();
                for (let i = 0; i < 50 && /Sending/.test(document.getElementById('btn-send-roster-emails').textContent); i++) await new Promise(r => setTimeout(r, 100));
                await new Promise(r => setTimeout(r, 200));
            });
            const names = call => call.body.groups.flatMap(g => g.students.map(x => x.name)).sort();
            const sends = () => stub.callsFor('send_roster_notifications');
            const record = page => page.evaluate(() => db.settings.get('wildcat-notified-' + getTodayString()).then(r => r ? r.value.studentIds : []));
            await load(B.page, await file(A.page));
            for (const p of [A.page, B.page]) { await p.evaluate(() => router.navigate('dashboard')); await p.waitForTimeout(300); }

            // A (the PC) emails Ada and Liam; B (the iPad) syncs, then Noah drops in on B
            await addDropIns(A.page, [s[0], s[1]]);
            await press(A.page);
            assert(sends().length === 1 && JSON.stringify(names(sends()[0])) === JSON.stringify(['Ada Tester', "Liam O'Brien"]), 'A first send: ' + JSON.stringify(sends().map(names)));
            await pull(B.page, await file(A.page));
            await addDropIns(B.page, [s[0], s[1], s[3]]);
            await press(B.page);
            assert(sends().length === 2, `B: expected one more send, got ${sends().length - 1}`);
            assert(JSON.stringify(names(sends()[1])) === JSON.stringify(['Noah Fixture']) && sends()[1].body.groups[0].followUp === true, 'B sent: ' + JSON.stringify(sends()[1].body.groups.map(g => ({ n: g.students.map(x => x.name), f: g.followUp }))));

            // Meanwhile A, before pulling B, emails Maya. Each pull joins the lists; neither loses an id
            await addDropIns(A.page, [s[2]]);
            await press(A.page);
            assert(sends().length === 3 && JSON.stringify(names(sends()[2])) === JSON.stringify(['Maya Sample']), 'A second send: ' + JSON.stringify(names(sends()[2])));
            await pull(A.page, await file(B.page));
            await pull(B.page, await file(A.page));
            const all = s.map(String).sort();
            const [rA, rB] = [await record(A.page), await record(B.page)];
            assert(JSON.stringify(rA) === JSON.stringify(all) && JSON.stringify(rB) === JSON.stringify(all), 'records after sync: ' + JSON.stringify({ rA, rB }));
            const rows = await A.page.evaluate(() => db.settings.toArray().then(r => r.filter(x => x.key.startsWith('wildcat-notified-')).length));
            assert(rows === 1, `one record per day expected, A has ${rows}`);

            // Everyone is on both devices now: a press on either sends nothing
            await addDropIns(A.page, [s[3]]); await addDropIns(B.page, [s[2]]);
            await press(A.page); await press(B.page);
            assert(sends().length === 3, `a press after the sync sent again: ${sends().length - 3} extra send(s)`);
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: 'notify teachers: a failed or unanswered send is not recorded as sent, so the next press sends it (i314)',
        fn: async ({ browser, base }) => {
            const ls = { 'automations-enabled': 'true', webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
            const { page, errors, context, stub } = await openApp(browser, base, { localStorageInit: ls });
            const { studentIds: s } = await seedFakeData(page);
            await page.evaluate(async s => {
                for (const id of [s[0], s[1]]) await db.attendance.add({ studentId: String(id), date: getTodayString(), period: 'wildcat', status: 'unmarked', createdAt: new Date().toISOString() });
                router.navigate('dashboard');
            }, s);
            await page.waitForTimeout(400);
            const press = () => page.evaluate(async () => {
                window.confirm = () => true;
                await pages.dashboard.sendRosterNotifications();
                for (let i = 0; i < 80 && /Sending/.test(document.getElementById('btn-send-roster-emails').textContent); i++) await new Promise(r => setTimeout(r, 100));
                await new Promise(r => setTimeout(r, 200));
            });
            const record = () => page.evaluate(() => db.settings.get('wildcat-notified-' + getTodayString()).then(r => r ? r.value.studentIds : []));
            const sends = () => stub.callsFor('send_roster_notifications');
            const count = call => call.body.groups.reduce((n, g) => n + g.students.length, 0);
            // The script answers with an error, then the reply is lost: nothing recorded either time
            stub.sequence('send_roster_notifications', [{ status: 'error', message: 'Fake failure' }, { raw: '<html>lost</html>' }]);
            await press();
            assert(sends().length === 1 && JSON.stringify(await record()) === '[]', 'a failed send was recorded: ' + JSON.stringify(await record()));
            await press();
            assert(sends().length === 2 && count(sends()[1]) === 2 && JSON.stringify(await record()) === '[]', 'a lost reply was recorded, or the retry did not send both: ' + JSON.stringify(await record()));
            // Now it goes through: both students sent and recorded; one more press sends nothing
            await press();
            assert(sends().length === 3 && count(sends()[2]) === 2, 'the press after a failure did not send both students');
            assert(JSON.stringify(await record()) === JSON.stringify([s[0], s[1]].map(String).sort()), 'a good send was not recorded: ' + JSON.stringify(await record()));
            await press();
            assert(sends().length === 3, 'a press after a good send sent again');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'notify teachers: if noting who was emailed fails after the script answered success, the toast says the emails went out, not "Failed to send" (i314)',
        fn: async ({ browser, base }) => {
            const ls = { 'automations-enabled': 'true', webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
            const { page, errors, context, stub } = await openApp(browser, base, { localStorageInit: ls });
            const { studentIds: s } = await seedFakeData(page);
            await page.evaluate(async s => {
                for (const id of [s[0], s[1]]) await db.attendance.add({ studentId: String(id), date: getTodayString(), period: 'wildcat', status: 'unmarked', createdAt: new Date().toISOString() });
                router.navigate('dashboard');
            }, s);
            await page.waitForTimeout(400);
            const toasts = await page.evaluate(async () => {
                window.__toasts = [];
                const orig = ui.showToast.bind(ui);
                ui.showToast = (m, type, ...r) => { window.__toasts.push(type + ': ' + String(m)); return orig(m, type, ...r); };
                rosterNotified.add = async () => { throw new Error('Fake storage failure'); };
                window.confirm = () => true;
                await pages.dashboard.sendRosterNotifications();
                for (let i = 0; i < 80 && /Sending/.test(document.getElementById('btn-send-roster-emails').textContent); i++) await new Promise(r => setTimeout(r, 100));
                await new Promise(r => setTimeout(r, 200));
                return window.__toasts.slice();
            });
            assert(stub.callsFor('send_roster_notifications').length === 1, 'no send, or more than one');
            assert(!toasts.some(t => /Failed to send/.test(t)), 'said "Failed to send" though the script answered success: ' + toasts.join(' | '));
            assert(toasts.some(t => /^warning: ✅ Wildcat emails: .* But this device could not note who was emailed\./.test(t)), 'no "sent, but not noted" warning: ' + toasts.join(' | '));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: a shorter checkpoints list is refused when a checkpoint it would delete has completions; nothing is written (i313)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await i313Reimport(page, ids.studentIds, { Finish: 2 }, [i313Cp(1, 'Plan'), i313Cp(2, 'Cut'), i313Cp(3, 'Sand')]);
            assert(r.shown.length === 1 && r.shown[0] === 'Checkpoint 4 ("Finish") has 2 completion records, but the new "checkpoints" list has only 3. Re-importing E9-FAKE-313 would delete checkpoint 4 and its completion records. Keep it in the list, in the same place.', 'refusal: ' + JSON.stringify(r.shown));
            assert(JSON.stringify(r.after) === JSON.stringify(r.before) && r.log[1] === r.log[0], 'something changed: ' + JSON.stringify({ before: r.before, after: r.after }));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: a shorter checkpoints list that only drops checkpoints with no completions still imports (i313)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await i313Reimport(page, ids.studentIds, { Plan: 2, Sand: 1 }, [i313Cp(1, 'Plan'), i313Cp(2, 'Cut'), i313Cp(3, 'Sand')]);
            assert(r.shown.length === 0, 'refused: ' + JSON.stringify(r.shown));
            assert(JSON.stringify(r.after.cps.map(c => [c.title, c.description])) === JSON.stringify([['Plan', 'Fake v2 Plan'], ['Cut', 'Fake v2 Cut'], ['Sand', 'Fake v2 Sand']]), 'checkpoints: ' + JSON.stringify(r.after.cps));
            assert(JSON.stringify(r.after.comps) === JSON.stringify(r.before.comps), 'completions moved or lost: ' + JSON.stringify({ before: r.before.comps, after: r.after.comps }));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: removing a checkpoint from the middle is refused when a later one has completions (i313)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await i313Reimport(page, ids.studentIds, { Plan: 1, Sand: 1 }, [i313Cp(1, 'Plan'), i313Cp(2, 'Sand'), i313Cp(3, 'Finish')]);
            assert(r.shown.length === 1 && r.shown[0] === 'Checkpoint 3 ("Sand") has 1 completion record, but the guide\'s checkpoint 3 is "Finish". Checkpoints are matched by position, so those completion records would move to "Finish". A checkpoint was likely removed, inserted or moved in the list: keep each checkpoint that has completion records in its old place, and add new ones at the end. Rewriting a checkpoint\'s wording under the same title is still allowed. (No checkpoint id is stored for it, so only the titles were compared.)', 'refusal: ' + JSON.stringify(r.shown));
            assert(JSON.stringify(r.after) === JSON.stringify(r.before) && r.log[1] === r.log[0], 'something changed: ' + JSON.stringify({ before: r.before, after: r.after }));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: reordering checkpoints that have completions is refused (i313)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await i313Reimport(page, ids.studentIds, { Plan: 2, Cut: 1 }, [i313Cp(1, 'Cut'), i313Cp(2, 'Plan'), i313Cp(3, 'Sand'), i313Cp(4, 'Finish')]);
            assert(JSON.stringify(r.shown) === JSON.stringify(['Checkpoint 1 ("Plan") has 2 completion records, but the guide\'s checkpoint 1 is "Cut". Checkpoints are matched by position, so those completion records would move to "Cut". A checkpoint was likely removed, inserted or moved in the list: keep each checkpoint that has completion records in its old place, and add new ones at the end. Rewriting a checkpoint\'s wording under the same title is still allowed. (No checkpoint id is stored for it, so only the titles were compared.)', 'Checkpoint 2 ("Cut") has 1 completion record, but the guide\'s checkpoint 2 is "Plan". Checkpoints are matched by position, so those completion records would move to "Plan". A checkpoint was likely removed, inserted or moved in the list: keep each checkpoint that has completion records in its old place, and add new ones at the end. Rewriting a checkpoint\'s wording under the same title is still allowed. (No checkpoint id is stored for it, so only the titles were compared.)']), 'refusal: ' + JSON.stringify(r.shown));
            assert(JSON.stringify(r.after) === JSON.stringify(r.before) && r.log[1] === r.log[0], 'something changed: ' + JSON.stringify({ before: r.before, after: r.after }));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: rewriting checkpoints in place under the same title (capitals and spaces aside) imports, and completions stay put (i313)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await i313Reimport(page, ids.studentIds, { Plan: 2, Cut: 1, Sand: 1, Finish: 2 }, [i313Cp(1, 'Plan'), i313Cp(2, '  CUT '), i313Cp(3, 'Sand'), i313Cp(4, 'Finish')]);
            const newTitle = t => t === 'Cut' ? '  CUT ' : t;
            assert(r.shown.length === 0, 'refused: ' + JSON.stringify(r.shown));
            assert(JSON.stringify(r.after.cps.map(c => [c.id, c.title, c.description])) === JSON.stringify(r.before.cps.map(c => [c.id, newTitle(c.title), 'Fake v2 ' + newTitle(c.title)])), 'checkpoints: ' + JSON.stringify(r.after.cps));
            assert(JSON.stringify(r.after.comps) === JSON.stringify(r.before.comps.map(([id, t]) => [id, newTitle(t)])), 'completions moved or lost: ' + JSON.stringify(r.after.comps));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: adding a checkpoint at the end imports, and completions stay put (i313)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await i313Reimport(page, ids.studentIds, { Plan: 2, Cut: 1, Sand: 1, Finish: 2 }, [i313Cp(1, 'Plan'), i313Cp(2, 'Cut'), i313Cp(3, 'Sand'), i313Cp(4, 'Finish'), i313Cp(5, 'Present')]);
            assert(r.shown.length === 0, 'refused: ' + JSON.stringify(r.shown));
            assert(JSON.stringify(r.after.cps.map(c => c.title)) === JSON.stringify(['Plan', 'Cut', 'Sand', 'Finish', 'Present']), 'checkpoints: ' + JSON.stringify(r.after.cps));
            assert(JSON.stringify(r.after.cps.slice(0, 4).map(c => c.id)) === JSON.stringify(r.before.cps.map(c => c.id)), 'checkpoint records were replaced');
            assert(JSON.stringify(r.after.comps) === JSON.stringify(r.before.comps), 'completions moved or lost: ' + JSON.stringify(r.after.comps));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: a checkpoint renamed under the id stored by the last import imports; a different id in its place is refused (i313)',
        fn: async ({ browser, base }) => {
            const withId = (n, t, id) => ({ ...i313Cp(n, t), id });
            const first = [withId(1, 'Plan', 'C313-CP1'), withId(2, 'Cut', 'C313-CP2'), withId(3, 'Sand', 'C313-CP3'), withId(4, 'Finish', 'C313-CP4')];
            const a = await openApp(browser, base);
            const swapped = await i313Reimport(a.page, (await seedFakeData(a.page)).studentIds, { Cut: 1 }, [first[0], withId(2, 'Glue', 'C313-CP9'), first[2], first[3]], first);
            // s710: checkpoints match by their stored id, so "Cut" (C313-CP2) is one the guide would delete
            assert(JSON.stringify(swapped.shown) === JSON.stringify(['Checkpoint 2 ("Cut") has 1 completion record, but no checkpoint in the guide matches it by its id "C313-CP2". Re-importing E9-FAKE-313 would delete checkpoint 2 and its completion records. Keep it in the list with the id "C313-CP2".']), 'refusal: ' + JSON.stringify(swapped.shown));
            assert(JSON.stringify(swapped.after) === JSON.stringify(swapped.before), 'something changed: ' + JSON.stringify(swapped.after));
            const b = await openApp(browser, base);
            const renamed = await i313Reimport(b.page, (await seedFakeData(b.page)).studentIds, { Cut: 1 }, [first[0], withId(2, 'Cut the parts', 'C313-CP2'), first[2], first[3]], first);
            assert(renamed.shown.length === 0, 'refused: ' + JSON.stringify(renamed.shown));
            const cp2 = renamed.after.cps[1];
            assert(cp2.id === renamed.before.cps[1].id && cp2.title === 'Cut the parts' && cp2.guideCheckpointId === 'C313-CP2', 'checkpoint 2: ' + JSON.stringify(cp2));
            assert(JSON.stringify(renamed.after.comps) === JSON.stringify([[renamed.before.comps[0][0], 'Cut the parts']]), 'completions: ' + JSON.stringify(renamed.after.comps));
            assert(real(a.errors).length === 0 && real(b.errors).length === 0, 'page errors: ' + real(a.errors).concat(real(b.errors)).join(' | '));
            await a.context.close(); await b.context.close();
        }
    },
    {
        name: 'contract import: checkpoints that move in the list are matched by their stored id, so completions and dates go with them; the re-import asks first, and No imports nothing (s710)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const withId = (n, t, id) => ({ ...i313Cp(n, t), id });
            const first = [withId(1, 'Plan', 'C710-CP1'), withId(2, 'Cut', 'C710-CP2'), withId(3, 'Sand', 'C710-CP3'), withId(4, 'Finish', 'C710-CP4')];
            const moved = [withId(1, 'Cut', 'C710-CP2'), withId(2, 'Plan', 'C710-CP1'), withId(3, 'Sand', 'C710-CP3'), withId(4, 'Finish', 'C710-CP4')];
            await page.evaluate(() => { window.__asked = []; window.confirm = m => { window.__asked.push(String(m)); return false; }; });
            // No: nothing is imported
            const no = await i313Reimport(page, ids.studentIds, { Plan: 2, Cut: 1 }, moved, first);
            const askedNo = await page.evaluate(() => window.__asked.slice());
            const boxNo = await page.evaluate(() => (document.querySelector('#import-contract-warnings .import-contract-cancelled') || {}).textContent || '');
            assert(no.shown.length === 0, 'refused: ' + JSON.stringify(no.shown));
            assert(askedNo.length === 1 && askedNo[0] === 'Re-importing E9-FAKE-313 changes its checkpoints: the checkpoints change order. Completion records stay with their checkpoints. Import anyway?', 'question: ' + JSON.stringify(askedNo));
            assert(/Nothing was imported\./.test(boxNo), 'cancel box: ' + boxNo);
            assert(JSON.stringify(no.after) === JSON.stringify(no.before) && no.log[1] === no.log[0], 'something changed after No: ' + JSON.stringify(no.after));
            // Yes: each checkpoint keeps its record, its completions and the date set in the app
            const yes = await page.evaluate(async moved => {
                window.__asked = []; window.confirm = m => { window.__asked.push(String(m)); return true; };
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-313');
                const cps = async () => (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((x, y) => x.number - y.number);
                const before = await cps();
                await db.checkpoints.update(before.find(c => c.title === 'Cut').id, { suggestedDate: '2027-01-12' });
                await db.checkpoints.update(before.find(c => c.title === 'Plan').id, { suggestedDate: '2027-01-08' });
                document.getElementById('import-contract-json').value = JSON.stringify({ contractCode: 'E9-FAKE-313', checkpoints: moved });
                await pages.settings.importContractGuide('paste');
                const after = await cps();
                const comps = await db.checkpointCompletions.toArray();
                return {
                    asked: window.__asked.slice(),
                    shown: [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent),
                    before: before.map(c => [c.id, c.title]),
                    after: after.map(c => [c.id, c.number, c.title, c.guideCheckpointId, c.suggestedDate]),
                    comps: comps.map(c => (after.find(x => x.id === c.checkpointId) || { title: null }).title).sort()
                };
            }, moved);
            const idOf = t => yes.before.find(c => c[1] === t)[0];
            assert(yes.shown.length === 0 && yes.asked.length === 1, 'refused or asked again: ' + JSON.stringify(yes));
            assert(JSON.stringify(yes.after) === JSON.stringify([[idOf('Cut'), 1, 'Cut', 'C710-CP2', '2027-01-12'], [idOf('Plan'), 2, 'Plan', 'C710-CP1', '2027-01-08'], [idOf('Sand'), 3, 'Sand', 'C710-CP3', null], [idOf('Finish'), 4, 'Finish', 'C710-CP4', null]]), 'checkpoints: ' + JSON.stringify(yes.after));
            assert(JSON.stringify(yes.comps) === JSON.stringify(['Cut', 'Plan', 'Plan']), 'completions moved: ' + JSON.stringify(yes.comps));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: a stored id the guide no longer has is a removed checkpoint, and a new id is a new one, not a retitle in place; both are asked first (s710)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const withId = (n, t, id) => ({ ...i313Cp(n, t), id });
            const first = [withId(1, 'Plan', 'C710-CP1'), withId(2, 'Cut', 'C710-CP2'), withId(3, 'Sand', 'C710-CP3'), withId(4, 'Finish', 'C710-CP4')];
            await page.evaluate(() => { window.__asked = []; window.confirm = m => { window.__asked.push(String(m)); return true; }; });
            const r = await i313Reimport(page, ids.studentIds, { Plan: 2 }, [first[0], withId(2, 'Glue', 'C710-CP9'), first[2], first[3], withId(5, 'Present', 'C710-CP5')], first);
            const asked = await page.evaluate(() => window.__asked.slice());
            assert(r.shown.length === 0, 'refused: ' + JSON.stringify(r.shown));
            assert(asked.length === 1 && asked[0] === 'Re-importing E9-FAKE-313 changes its checkpoints: 2 new checkpoints (2, 5); 1 checkpoint removed (2), with no completion records. Completion records stay with their checkpoints. Import anyway?', 'question: ' + JSON.stringify(asked));
            const oldId = t => r.before.cps.find(c => c.title === t).id;
            const now = r.after.cps.map(c => [c.title, c.guideCheckpointId]);
            assert(JSON.stringify(now) === JSON.stringify([['Plan', 'C710-CP1'], ['Glue', 'C710-CP9'], ['Sand', 'C710-CP3'], ['Finish', 'C710-CP4'], ['Present', 'C710-CP5']]), 'checkpoints: ' + JSON.stringify(now));
            const glue = r.after.cps.find(c => c.title === 'Glue');
            assert(!r.before.cps.some(c => c.id === glue.id), '"Glue" took over "Cut"\'s record (matched by position): ' + JSON.stringify({ before: r.before.cps, after: r.after.cps }));
            assert(r.after.cps.find(c => c.title === 'Plan').id === oldId('Plan') && r.after.cps.find(c => c.title === 'Sand').id === oldId('Sand') && r.after.cps.find(c => c.title === 'Finish').id === oldId('Finish'), 'a kept checkpoint got a new record');
            assert(JSON.stringify(r.after.comps) === JSON.stringify(r.before.comps), 'completions moved or lost: ' + JSON.stringify(r.after.comps));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'contract import: a completion that arrives after the question, on a checkpoint the import removes, fails the import and nothing is written or deleted (s710 fix)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const withId = (n, t, id) => ({ ...i313Cp(n, t), id });
            const first = [withId(1, 'Plan', 'C710-CP1'), withId(2, 'Cut', 'C710-CP2'), withId(3, 'Sand', 'C710-CP3')];
            // No completions yet, so the plan removes "Sand" without a refusal; a Drive pull adds one to it
            // after the question and before the write (here: inside the awaited school-calendar read)
            await page.evaluate(sid => {
                window.__asked = [];
                window.confirm = m => { window.__asked.push(String(m)); return true; };
                window.__toasts = [];
                const show = ui.showToast.bind(ui);
                ui.showToast = (m, ...rest) => { window.__toasts.push(String(m)); return show(m, ...rest); };
                window.__lateSid = sid;
            }, ids.studentIds[0]);
            const r = await i313Reimport(page, ids.studentIds, {}, [first[0], first[1]], first).catch(e => ({ error: String(e) }));
            assert(!r.error, 'setup: ' + r.error);
            // i313Reimport already re-imported once (with no late completion); now arm the late completion and import again
            const late = await page.evaluate(async next => {
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-313');
                const cpsNow = async () => (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((x, y) => x.number - y.number).map(c => [c.id, c.title]);
                return { act: act.id, cps: await cpsNow() };
            }, null);
            assert(JSON.stringify(late.cps.map(c => c[1])) === JSON.stringify(['Plan', 'Cut']), 'the first re-import did not remove "Sand": ' + JSON.stringify(late.cps));
            const out = await page.evaluate(async ({ first, actId }) => {
                const imp = async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); };
                await imp({ contractCode: 'E9-FAKE-313', checkpoints: first });   // "Sand" back, as a new checkpoint
                const cps = async () => (await db.checkpoints.where('activityId').equals(actId).toArray()).sort((x, y) => x.number - y.number);
                const sand = (await cps()).find(c => c.title === 'Sand');
                const snap = async () => JSON.stringify({ a: await db.activities.get(actId), c: await cps(), k: (await db.checkpointCompletions.toArray()).map(c => c.id).sort(), l: await db.activityLog.count() });
                const orig = window.getActiveNonInstructionalDays;
                window.getActiveNonInstructionalDays = async () => {
                    window.__lateId = await db.checkpointCompletions.add({ checkpointId: sand.id, studentId: window.__lateSid, completed: true, completedAt: new Date().toISOString() });
                    return orig();
                };
                window.__asked = []; window.__toasts = [];
                const beforeCps = JSON.stringify(await cps());
                const log0 = await db.activityLog.count();
                await imp({ contractCode: 'E9-FAKE-313', checkpoints: [first[0], first[1]] });
                window.getActiveNonInstructionalDays = orig;
                const late = await db.checkpointCompletions.get(window.__lateId);
                return { asked: window.__asked.slice(), toasts: window.__toasts.slice(), sameCps: beforeCps === JSON.stringify(await cps()), late: !!late && late.checkpointId === sand.id, log: [log0, await db.activityLog.count()], snap: await snap() };
            }, { first, actId: late.act });
            assert(out.asked.length === 1, 'the removal was not asked first: ' + JSON.stringify(out.asked));
            assert(out.late, 'the completion that arrived during the import was deleted');
            assert(out.sameCps, 'checkpoints changed although the import failed');
            assert(out.log[1] === out.log[0], 'something was logged: ' + JSON.stringify(out.log));
            assert(out.toasts.some(t => t.startsWith('Import failed:') && /completion record/.test(t)), 'toast: ' + JSON.stringify(out.toasts));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'classroom: Full Edit with a course chosen has no Skill & PP Assignments box; Full Edit and quick-form saves keep ppClassroomLinks, skill links and category keys (i301)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token',
                'classroom-skills-category-FAKE-COURSE-1': 'FAKE-CAT-S', 'classroom-pp-category-FAKE-COURSE-1': 'FAKE-CAT-P' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const { activityId } = await seedFakeData(page);
            const skillId = await page.evaluate(async activityId => {
                const now = new Date().toISOString();
                const id = await db.skills.add({ name: 'Fake Skill Alpha', category: 'Design', classroomLinks: { 'FAKE-COURSE-1': 'FAKE-SKILL-CW' }, createdAt: now });
                await db.activitySkills.add({ activityId, skillId: id, createdAt: now });
                await db.activities.update(activityId, { classroomLinks: { 'FAKE-COURSE-1': 'OWN-CW' }, ppClassroomLinks: { 'FAKE-COURSE-1': 'FAKE-PP-CW' } });
                return id;
            }, activityId);
            stub.reply('list_classroom_courses', { status: 'success', courses: [{ id: 'FAKE-COURSE-1', name: 'Fake Course', gradeCategories: [{ id: 'FAKE-CAT-S', name: 'Fake Skills', weight: 500000 }] }] });
            stub.reply('list_classroom_coursework', { status: 'success', coursework: [{ id: 'OWN-CW', title: 'Test Activity 1', maxPoints: 100 }] });
            stub.reply('list_classroom_topics', { status: 'success', topics: [] });
            await page.evaluate(id => modals.openFullEdit(id), activityId);
            await page.waitForFunction(() => pages.activityEdit._formFor && pages.activityEdit._formFor.mode === 'edit', null, { timeout: 10000 });
            await page.waitForTimeout(300);
            // Load Courses picks the saved course back and shows its sub-fields
            await page.evaluate(() => pages.activityEdit.loadCourses());
            await page.waitForFunction(() => document.getElementById('fe-classroom-course').value === 'FAKE-COURSE-1' && document.getElementById('fe-cw-group').style.display !== 'none', null, { timeout: 5000 });
            await page.waitForTimeout(300);
            const shown = await page.evaluate(() => ({
                box: !!document.getElementById('fe-skill-link-status'),
                text: document.getElementById('page-activity-edit').innerText.includes('Skill & PP Assignments'),
                buttons: [...document.querySelectorAll('#page-activity-edit button')].map(b => b.textContent.trim()).filter(t => /Create (Skill|PP) Assignment/.test(t)),
                fns: ['updateSkillLinkStatus', 'saveGradeCategorySelection', 'createSkillAssignments', 'createPPAssignment'].filter(f => f in pages.activityEdit)
            }));
            assert(!shown.box && !shown.text && shown.buttons.length === 0 && shown.fns.length === 0, 'the Skill & PP box is still there: ' + JSON.stringify(shown));
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(800);
            const read = () => page.evaluate(async ({ activityId, skillId }) => {
                const a = await db.activities.get(activityId);
                return { own: a.classroomLinks, pp: a.ppClassroomLinks, skill: (await db.skills.get(skillId)).classroomLinks,
                    cats: [localStorage.getItem('classroom-skills-category-FAKE-COURSE-1'), localStorage.getItem('classroom-pp-category-FAKE-COURSE-1')] };
            }, { activityId, skillId });
            const want = JSON.stringify({ own: { 'FAKE-COURSE-1': 'OWN-CW' }, pp: { 'FAKE-COURSE-1': 'FAKE-PP-CW' }, skill: { 'FAKE-COURSE-1': 'FAKE-SKILL-CW' }, cats: ['FAKE-CAT-S', 'FAKE-CAT-P'] });
            const afterFull = await read();
            assert(JSON.stringify(afterFull) === want, 'after the Full Edit save: ' + JSON.stringify(afterFull));
            // The quick form's save keeps them too
            await page.evaluate(async aid => {
                await modals.showEditActivity(aid);
                await new Promise(r => setTimeout(r, 600));
                await modals.saveActivity();
                await new Promise(r => setTimeout(r, 600));
            }, activityId);
            const afterQuick = await read();
            assert(JSON.stringify(afterQuick) === want, 'after the quick-form save: ' + JSON.stringify(afterQuick));
            assert(stub.callsFor('create_classroom_coursework').length === 0, 'a Classroom assignment was created');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    // ── i302: Full Edit's "+ Create in Classroom" / "↑ Update" buttons, the helper line, and unlinking ──
    // Shared setup: a fake webhook with two courses, and two fake assignments (A, B) with no links
    // (each test adds the links it needs).
    ...(() => {
        const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
        const setup = async (browser, base, { createDelay = 0 } = {}) => {
            const stub = new WebhookStub();
            stub.reply('list_classroom_courses', { status: 'success', courses: [{ id: 'FAKE-COURSE-1', name: 'Fake Course 1' }, { id: 'FAKE-COURSE-2', name: 'Fake Course 2' }] });
            stub.reply('list_classroom_coursework', { status: 'success', coursework: [{ id: 'FAKE-CW-A', title: 'Fake coursework A', maxPoints: 100 }, { id: 'FAKE-CW-OTHER', title: 'Fake coursework other', maxPoints: 50 }] });
            stub.reply('list_classroom_topics', { status: 'success', topics: [] });
            stub.sequence('create_classroom_coursework', [
                { status: 'success', courseworkId: 'FAKE-CW-NEW-1', title: 'Fake new 1', maxPoints: 100 },
                { status: 'success', courseworkId: 'FAKE-CW-NEW-2', title: 'Fake new 2', maxPoints: 100 }
            ]);
            if (createDelay) stub.delay('create_classroom_coursework', createDelay);
            const app = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(app.page);
            const bId = await app.page.evaluate(classId => {
                const today = getTodayString(), now = new Date().toISOString();
                return db.activities.add({ name: 'Test Activity B', classId, startDate: today, endDate: today, status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now });
            }, ids.classId);
            const page = app.page;
            const h = {
                ...app, stub, aId: ids.activityId, bId,
                // Full Edit for one assignment, fully loaded
                open: async id => {
                    await page.evaluate(id => modals.openFullEdit(id), id);
                    await page.waitForFunction(id => pages.activityEdit._formFor && pages.activityEdit._formFor.id === id, id, { timeout: 5000 });
                    await page.waitForTimeout(200);
                },
                // "Load Courses", then (optionally) a course picked from the dropdown, as she would
                loadCourses: async () => { await page.evaluate(() => pages.activityEdit.loadCourses()); await page.waitForTimeout(500); },
                pickCourse: async courseId => {
                    await page.evaluate(c => { const s = document.getElementById('fe-classroom-course'); s.value = c; return pages.activityEdit.loadCoursework(); }, courseId);
                    await page.waitForTimeout(300);
                },
                view: () => page.evaluate(() => ({
                    create: document.getElementById('fe-create-cw-btn').style.display !== 'none',
                    update: document.getElementById('fe-update-cw-btn').style.display !== 'none',
                    helper: document.getElementById('fe-cw-helper').textContent,
                    course: document.getElementById('fe-classroom-course').value,
                    cw: document.getElementById('fe-classroom-cw').value
                })),
                links: id => page.evaluate(id => db.activities.get(id).then(a => a.classroomLinks || null), id),
                save: async () => { await page.evaluate(() => pages.activityEdit.save()); await page.waitForTimeout(600); }
            };
            return h;
        };
        return [
            {
                name: 'Full Edit Classroom (i302): after "+ Create in Classroom" and Save on one assignment, the next assignment still shows "+ Create in Classroom"',
                fn: async ({ browser, base }) => {
                    const h = await setup(browser, base);
                    await h.open(h.aId);
                    await h.loadCourses();
                    await h.pickCourse('FAKE-COURSE-1');
                    await h.page.evaluate(() => pages.activityEdit.createCoursework());
                    const onA = await h.view();
                    assert(!onA.create && !onA.update && onA.cw === 'PENDING_CREATE', 'A after Create: ' + JSON.stringify(onA));
                    await h.save();
                    const aLinks = await h.links(h.aId);
                    assert(aLinks && aLinks['FAKE-COURSE-1'] === 'FAKE-CW-NEW-1', 'A was not linked to its new coursework: ' + JSON.stringify(aLinks));
                    // B, never created in Classroom: Create is there as soon as it opens, and after its course is picked
                    await h.open(h.bId);
                    const opened = await h.view();
                    assert(opened.create && !opened.update && opened.helper === '', 'B as opened: ' + JSON.stringify(opened));
                    await h.loadCourses();
                    await h.pickCourse('FAKE-COURSE-1');
                    const picked = await h.view();
                    assert(picked.create && !picked.update && picked.helper === '' && picked.cw === '', 'B with Fake Course 1 picked: ' + JSON.stringify(picked));
                    assert(!(await h.links(h.bId)), 'B got a link');
                    assert(real(h.errors).length === 0, 'page errors: ' + real(h.errors).join(' | '));
                    await h.context.close();
                }
            },
            {
                name: 'Full Edit Classroom (i302): a linked assignment shows "↑ Update"; the next, unlinked one shows "+ Create", no Update, and no "Linked" line',
                fn: async ({ browser, base }) => {
                    const h = await setup(browser, base);
                    await h.page.evaluate(id => db.activities.update(id, { classroomLinks: { 'FAKE-COURSE-1': 'FAKE-CW-A' } }), h.aId);
                    await h.open(h.aId);
                    await h.loadCourses();
                    const onA = await h.view();
                    assert(onA.course === 'FAKE-COURSE-1' && onA.cw === 'FAKE-CW-A' && onA.update && !onA.create && onA.helper === 'Linked to this assignment', 'A: ' + JSON.stringify(onA));
                    // Another course on A: not linked there, so Create, no Update
                    await h.pickCourse('FAKE-COURSE-2');
                    const otherCourse = await h.view();
                    assert(otherCourse.create && !otherCourse.update && otherCourse.helper === '', 'A on another course: ' + JSON.stringify(otherCourse));
                    await h.open(h.bId);
                    const opened = await h.view();
                    assert(opened.create && !opened.update && opened.helper === '', 'B as opened: ' + JSON.stringify(opened));
                    await h.loadCourses();
                    await h.pickCourse('FAKE-COURSE-1');
                    const picked = await h.view();
                    assert(picked.create && !picked.update && picked.helper === '' && picked.cw === '', 'B with the same course picked: ' + JSON.stringify(picked));
                    assert(real(h.errors).length === 0, 'page errors: ' + real(h.errors).join(' | '));
                    await h.context.close();
                }
            },
            {
                name: 'Full Edit Classroom (i302): a saved link that is not in the course\'s Classroom list shows "+ Create" and says it wasn\'t found, not "Linked" and "↑ Update"',
                fn: async ({ browser, base }) => {
                    const h = await setup(browser, base);
                    await h.page.evaluate(id => db.activities.update(id, { classroomLinks: { 'FAKE-COURSE-1': 'FAKE-CW-GONE' } }), h.bId);
                    await h.open(h.bId);
                    await h.loadCourses();
                    const v = await h.view();
                    assert(v.course === 'FAKE-COURSE-1' && v.cw === '', 'course/coursework shown: ' + JSON.stringify(v));
                    assert(v.create && !v.update, 'buttons: ' + JSON.stringify(v));
                    assert(/not found in this course in Classroom/.test(v.helper) && !/Linked to this assignment/.test(v.helper), 'helper: ' + v.helper);
                    // Saving without choosing anything keeps the link (it may only be missing from the list)
                    await h.save();
                    const kept = await h.links(h.bId);
                    assert(kept && kept['FAKE-COURSE-1'] === 'FAKE-CW-GONE', 'a plain Save changed the stale link: ' + JSON.stringify(kept));
                    assert(real(h.errors).length === 0, 'page errors: ' + real(h.errors).join(' | '));
                    await h.context.close();
                }
            },
            {
                name: 'Full Edit Classroom (i302): "Not linked" + Save removes that course\'s link (a stale one too), keeps the others, and stamps updatedAt; a Save without Load Courses keeps links',
                fn: async ({ browser, base }) => {
                    const h = await setup(browser, base);
                    const before = '2026-01-01T00:00:00.000Z';
                    await h.page.evaluate(({ aId, bId, before }) => Promise.all([
                        db.activities.update(aId, { classroomLinks: { 'FAKE-COURSE-1': 'FAKE-CW-A', 'FAKE-COURSE-2': 'FAKE-CW-OTHER' }, updatedAt: before }),
                        db.activities.update(bId, { classroomLinks: { 'FAKE-COURSE-1': 'FAKE-CW-GONE' }, updatedAt: before })
                    ]), { aId: h.aId, bId: h.bId, before });
                    // Open and Save without touching the Classroom section: nothing is removed
                    await h.open(h.aId);
                    await h.save();
                    const untouched = await h.links(h.aId);
                    assert(untouched && untouched['FAKE-COURSE-1'] === 'FAKE-CW-A' && untouched['FAKE-COURSE-2'] === 'FAKE-CW-OTHER', 'Save without Load Courses: ' + JSON.stringify(untouched));
                    // Load Courses shows Fake Course 1; "Not linked" + Save removes only that course's link
                    await h.page.evaluate(({ aId, before }) => db.activities.update(aId, { updatedAt: before }), { aId: h.aId, before });
                    await h.open(h.aId);
                    await h.loadCourses();
                    await h.pickCourse('');
                    const v = await h.view();
                    await h.save();
                    const a = await h.page.evaluate(id => db.activities.get(id), h.aId);
                    assert(a.classroomLinks && !('FAKE-COURSE-1' in a.classroomLinks) && a.classroomLinks['FAKE-COURSE-2'] === 'FAKE-CW-OTHER', 'A after unlinking course 1: ' + JSON.stringify(a.classroomLinks));
                    assert(a.updatedAt > before, 'updatedAt not stamped, so the other device would not get it: ' + a.updatedAt);
                    assert(!v.course && v.create && !v.update && v.helper === '', 'after Not linked: ' + JSON.stringify(v));
                    // The stale link on B: "Not linked" + Save leaves B with no link at all
                    await h.open(h.bId);
                    await h.loadCourses();
                    await h.pickCourse('');
                    await h.save();
                    const b = await h.page.evaluate(id => db.activities.get(id), h.bId);
                    assert(!b.classroomLinks, 'B kept its stale link: ' + JSON.stringify(b.classroomLinks));
                    assert(b.updatedAt > before, 'B updatedAt not stamped: ' + b.updatedAt);
                    // Choosing "Not linked" and then the course again keeps the link
                    await h.open(h.aId);
                    await h.loadCourses();
                    await h.pickCourse('');
                    await h.pickCourse('FAKE-COURSE-2');
                    await h.save();
                    const back = await h.links(h.aId);
                    assert(back && back['FAKE-COURSE-2'] === 'FAKE-CW-OTHER', 'picked again, but unlinked: ' + JSON.stringify(back));
                    assert(real(h.errors).length === 0, 'page errors: ' + real(h.errors).join(' | '));
                    await h.context.close();
                }
            },
            {
                name: 'Full Edit Classroom (i302): a link is stored only on the assignment it was made for (a save still waiting on Classroom leaves the next form alone; a selection this form didn\'t load is never saved)',
                fn: async ({ browser, base }) => {
                    const h = await setup(browser, base, { createDelay: 1500 });
                    // A: Create in Fake Course 1, then Save; Classroom takes a while to answer
                    await h.open(h.aId);
                    await h.loadCourses();
                    await h.pickCourse('FAKE-COURSE-1');
                    await h.page.evaluate(() => pages.activityEdit.createCoursework());
                    await h.page.evaluate(() => { window.__aSave = pages.activityEdit.save(); });
                    await h.page.waitForTimeout(300);
                    // Meanwhile she opens B, and chooses Create in Fake Course 2 there
                    await h.open(h.bId);
                    await h.loadCourses();
                    await h.pickCourse('FAKE-COURSE-2');
                    await h.page.evaluate(() => pages.activityEdit.createCoursework());
                    await h.page.evaluate(() => window.__aSave);
                    await h.page.waitForTimeout(300);
                    const aLinks = await h.links(h.aId);
                    assert(aLinks && aLinks['FAKE-COURSE-1'] === 'FAKE-CW-NEW-1' && Object.keys(aLinks).length === 1, 'A: ' + JSON.stringify(aLinks));
                    assert(!(await h.links(h.bId)), 'B got a link from A\'s save');
                    const still = await h.page.evaluate(() => ({ formId: pages.activityEdit._formFor && pages.activityEdit._formFor.id, pending: Object.keys(state._classroomPendingCreate || {}) }));
                    assert(still.formId === h.bId && still.pending.join() === 'FAKE-COURSE-2', 'A\'s save cleared B\'s form: ' + JSON.stringify(still));
                    await h.save();
                    await h.page.waitForTimeout(1500);
                    const bLinks = await h.links(h.bId);
                    assert(bLinks && bLinks['FAKE-COURSE-2'] === 'FAKE-CW-NEW-2' && Object.keys(bLinks).length === 1, 'B: ' + JSON.stringify(bLinks));
                    const titles = h.stub.callsFor('create_classroom_coursework').map(c => c.body.courseId + ':' + c.body.title);
                    assert(JSON.stringify(titles) === JSON.stringify(['FAKE-COURSE-1:Test Activity 1', 'FAKE-COURSE-2:Test Activity B']), 'creates: ' + JSON.stringify(titles));
                    // A course and coursework on screen that this open of the form didn't load (as before FF11,
                    // or a slow reply from the last assignment) are never saved as a link
                    await h.page.evaluate(id => db.activities.update(id, { classroomLinks: null }), h.bId);
                    await h.open(h.bId);
                    await h.page.evaluate(() => {
                        document.getElementById('fe-classroom-course').innerHTML = '<option value="">Not linked</option><option value="FAKE-COURSE-1" selected>Fake Course 1</option>';
                        document.getElementById('fe-classroom-cw').innerHTML = '<option value="">Select assignment...</option><option value="FAKE-CW-A" selected>Fake coursework A</option>';
                    });
                    await h.save();
                    assert(!(await h.links(h.bId)), 'a selection this form never loaded was saved: ' + JSON.stringify(await h.links(h.bId)));
                    assert(real(h.errors).length === 0, 'page errors: ' + real(h.errors).join(' | '));
                    await h.context.close();
                }
            }
        ];
    })(),
    {
        name: 'feedback-log notes (i226): a note about a student never shows as the notes or "sent" of the assignment that shares the student\'s id; an ordinary assignment note still shows',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const seeded = await page.evaluate(async ({ classId, sid, aid }) => {
                const now = new Date().toISOString();
                const otherId = await db.activities.add({ name: 'Fake Bridge Lab', classId, startDate: getTodayString(), endDate: getTodayString(),
                    status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now });
                const other = await db.activities.get(otherId);
                // Feedback for the other assignment, sent to the student whose id equals this assignment's id
                await db.notes.add(formImport.feedbackLog(other, sid));
                await db.notes.add({ entityType: 'activity', entityId: aid, content: 'Fake shop note for this assignment', createdAt: now });
                return { otherId };
            }, { classId: ids.classId, sid: ids.studentIds[0], aid: ids.activityId });
            assert(ids.studentIds[0] === ids.activityId && seeded.otherId !== ids.activityId, 'the fake data no longer lines a student id up with the assignment id: ' + JSON.stringify(ids));
            await page.evaluate(aid => { state.selectedActivity = aid; router.navigate('activity-detail'); }, ids.activityId);
            await page.waitForTimeout(600);
            const shown = await page.evaluate(() => ({
                pipeline: document.getElementById('activity-pipeline-status').textContent.replace(/\s+/g, ' '),
                notes: document.getElementById('notes-list-activity').textContent
            }));
            assert(/Feedback: None/.test(shown.pipeline) && !/sent/.test(shown.pipeline), 'the student\'s feedback-log counted as this assignment\'s feedback: ' + shown.pipeline);
            assert(shown.notes.includes('Fake shop note for this assignment'), 'the ordinary assignment note is missing: ' + shown.notes);
            assert(!/Feedback sent for/.test(shown.notes), 'a feedback-log note shows in the assignment notes: ' + shown.notes);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'feedback-log notes (i226): still count on their own assignment (new and older records), on the student\'s Assignments tab, and in "already sent today"',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const otherId = await page.evaluate(async ({ classId, sids }) => {
                const now = new Date().toISOString();
                const id = await db.activities.add({ name: 'Fake Bridge Lab', classId, startDate: getTodayString(), endDate: getTodayString(),
                    status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now });
                const other = await db.activities.get(id);
                await db.notes.add(formImport.feedbackLog(other, sids[0]));
                // An older record, written before activityId was stored: the assignment is only in its text
                await db.notes.add({ entityType: 'feedback-log', entityId: sids[2], content: `Feedback sent for "Fake Bridge Lab" on ${getTodayString()}`, createdAt: now });
                return id;
            }, { classId: ids.classId, sids: ids.studentIds });
            await page.evaluate(aid => { state.selectedActivity = aid; router.navigate('activity-detail'); }, otherId);
            await page.waitForTimeout(600);
            const pipeline = await page.evaluate(() => document.getElementById('activity-pipeline-status').textContent.replace(/\s+/g, ' '));
            assert(/Feedback: 2 sent/.test(pipeline), 'its own assignment did not count both feedback-logs: ' + pipeline);
            const sentToday = await page.evaluate(async aid => [...await formImport.feedbackSentToday(await db.activities.get(aid))].sort(), otherId);
            assert(JSON.stringify(sentToday) === JSON.stringify([ids.studentIds[0], ids.studentIds[2]].sort()), 'already sent today: ' + JSON.stringify(sentToday));
            const none = await page.evaluate(async aid => [...await formImport.feedbackSentToday(await db.activities.get(aid))], ids.activityId);
            assert(none.length === 0, 'the other assignment counts as sent today: ' + JSON.stringify(none));
            await page.evaluate(id => viewStudent(id), ids.studentIds[0]);
            await page.waitForTimeout(400);
            const rows = await page.evaluate(async () => {
                await pages.studentDetail.renderAssignmentsTab();
                return [...document.querySelectorAll('#student-assignments-content tbody tr')].map(tr => [...tr.cells].map(td => td.textContent.trim()));
            });
            const row = name => rows.find(r => r[0] === name);
            assert(row('Fake Bridge Lab') && row('Fake Bridge Lab')[4] === 'Sent', 'the student\'s page does not show the feedback as sent: ' + JSON.stringify(rows));
            assert(row('Test Activity 1') && row('Test Activity 1')[4] !== 'Sent', 'the student\'s page shows feedback sent for the wrong assignment: ' + JSON.stringify(rows));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "student detail (i429 H2): Past Enrollments lists this student's prior-year enrollments, newest year first, and leaves deleted rows out",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId, sid, other }) => {
                const now = new Date().toISOString(); const year = await getActiveSchoolYear();
                const y0 = Number(year.slice(0, 4));
                const prior = `${y0 - 1}-${y0}`, older = `${y0 - 2}-${y0 - 1}`;
                const pastClass = await db.classes.add({ name: 'Fake Past Class', color: '#999999', createdAt: now });
                await db.enrollments.add({ studentId: sid, period: '2', schoolYear: prior, classId: pastClass, createdAt: now });
                await db.enrollments.add({ studentId: sid, period: '3', schoolYear: older, createdAt: now });
                await db.enrollments.add({ studentId: sid, period: '4', schoolYear: prior, classId: pastClass, createdAt: now, deletedAt: now });
                await db.enrollments.add({ studentId: other, period: '6', schoolYear: prior, classId: pastClass, createdAt: now });
                await pages.studentDetail.render(sid);
                const box = document.getElementById('student-detail-content');
                const det = [...box.querySelectorAll('details')].find(d => /Past Enrollments/.test(d.querySelector('summary')?.textContent || ''));
                return {
                    summary: det ? det.querySelector('summary').textContent.trim() : null,
                    rows: det ? [...det.querySelectorAll('.card')].map(c => c.textContent.trim().replace(/\s+/g, ' ')) : [],
                    current: box.textContent.replace(/\s+/g, ' '),
                    prior, older
                };
            }, { classId: ids.classId, sid: ids.studentIds[0], other: ids.studentIds[1] });
            assert(r.summary !== null, 'the Past Enrollments section does not show: ' + r.current.slice(0, 300));
            assert(/Past Enrollments \(2\)/.test(r.summary), 'expected 2 past enrollments: ' + r.summary + ' | ' + r.rows.join(' / '));
            assert(r.rows.length === 2 && r.rows[0].includes('Fake Past Class') && r.rows[0].includes('Period 2') && r.rows[0].includes(r.prior), 'first row should be last year\'s Period 2 in its class: ' + r.rows.join(' / '));
            assert(r.rows[1].includes('Period 3') && r.rows[1].includes(r.older), 'second row should be the older Period 3: ' + r.rows.join(' / '));
            assert(!r.rows.some(t => /Period 4|Period 6/.test(t)), 'a deleted row or another student\'s row is listed: ' + r.rows.join(' / '));
            assert(/Current Enrollments/.test(r.current) && /Period 1/.test(r.current), 'this year\'s enrollment should still show under Current Enrollments: ' + r.current.slice(0, 300));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i331: feedback Sent badge and CSV column match the exact assignment (Lab 1 is not Sent when only Lab 10 was sent; older name-only logs still count on their own)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ classId, sids }) => {
                const now = new Date().toISOString();
                const mk = name => db.activities.add({ name, classId, startDate: getTodayString(), endDate: getTodayString(),
                    status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now });
                await mk('Fake Lab 1');
                const lab10 = await db.activities.get(await mk('Fake Lab 10'));
                await db.notes.add(formImport.feedbackLog(lab10, sids[0]));
                // An older record, written before activityId was stored: only the quoted name says which assignment
                await db.notes.add({ entityType: 'feedback-log', entityId: sids[2], content: `Feedback sent for "Fake Lab 10" on ${getTodayString()}`, createdAt: now });
            }, { classId: ids.classId, sids: ids.studentIds });
            for (const sid of [ids.studentIds[0], ids.studentIds[2]]) {
                await page.evaluate(id => viewStudent(id), sid);
                await page.waitForTimeout(400);
                const rows = await page.evaluate(async () => {
                    await pages.studentDetail.renderAssignmentsTab();
                    return [...document.querySelectorAll('#student-assignments-content tbody tr')].map(tr => [...tr.cells].map(td => td.textContent.trim()));
                });
                const row = name => rows.find(r => r[0] === name);
                assert(row('Fake Lab 10') && row('Fake Lab 10')[4] === 'Sent', 'Lab 10 is not shown as sent: ' + JSON.stringify(rows));
                assert(row('Fake Lab 1') && row('Fake Lab 1')[4] !== 'Sent', 'Lab 1 shows as sent from Lab 10\'s feedback: ' + JSON.stringify(rows));
            }
            const cols = await page.evaluate(async () => {
                let out = ''; const orig = window.downloadCSV; window.downloadCSV = c => { out = c; };
                await pages.settings.exportStudentAnalytics(); window.downloadCSV = orig;
                const parse = line => { const r = []; let cur = '', q = false;
                    for (let i = 0; i < line.length; i++) { const ch = line[i];
                        if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
                        else if (ch === '"') q = true; else if (ch === ',') { r.push(cur); cur = ''; } else cur += ch; }
                    r.push(cur); return r; };
                const lines = out.split('\n').filter(Boolean).map(parse);
                const col = h => { const i = lines[0].indexOf(h); return i < 0 ? null : lines.slice(1).map(r => r[i]); };
                return { lab1: col('Fake Lab 1: Feedback Sent'), lab10: col('Fake Lab 10: Feedback Sent') };
            });
            assert(cols.lab10 && cols.lab10.filter(v => v === 'Yes').length === 2, 'CSV Lab 10 Feedback Sent: ' + JSON.stringify(cols));
            assert(cols.lab1 && !cols.lab1.includes('Yes'), 'CSV Lab 1 Feedback Sent says Yes from Lab 10\'s feedback: ' + JSON.stringify(cols));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'release check (i304): the update bar records the Data check counts, the version and the time just before the reload, after the unsaved-work check; the app records them again when it starts; nothing goes to IndexedDB',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            // The app this page was loaded with is esb-v127; the update brings esb-v128 (fake cache names)
            await page.evaluate(() => caches.open('esb-v127'));
            await page.reload({ waitUntil: 'load' });
            await waitForStartup(page);
            const counts = () => page.evaluate(async () => { const c = {}; for (const t of db.tables) c[t.name] = (await t.toArray()).length; return c; });
            const dump = () => page.evaluate(async () => { const d = {}; for (const t of db.tables) if (!releaseCheck.EXPECTED_TO_CHANGE.includes(t.name)) d[t.name] = await t.toArray(); return JSON.stringify(d); });
            const gone = async () => { try { return await page.evaluate(() => window.__beforeReload !== true); } catch (e) { return true; } };
            const waitGone = async (ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await gone()) return true; await page.waitForTimeout(100); } return false; };
            assert(await page.evaluate(() => localStorage.getItem('release-check')) === null, 'a check was recorded before any update');

            // 1. Unsaved attendance marks: the bar holds, and nothing is recorded
            await page.evaluate(() => { const h = pages.attendance.hasUnsavedChanges; window.__restoreAtt = () => { pages.attendance.hasUnsavedChanges = h; }; pages.attendance.hasUnsavedChanges = () => true; window.__beforeReload = true; showUpdateToast({ postMessage: () => {} }); document.getElementById('sw-update-toast').click(); });
            await page.waitForTimeout(500);
            const held = await page.evaluate(() => ({ here: window.__beforeReload === true, rc: localStorage.getItem('release-check') }));
            assert(held.here && held.rc === null, 'the check was recorded while unsaved work held the reload: ' + JSON.stringify(held));
            await page.evaluate(() => { window.__restoreAtt(); document.getElementById('sw-update-toast').remove(); });

            // 2. The tap reloads: the worker's SKIP_WAITING message already sees the recorded counts
            const atTap = await counts();
            const idbAtTap = await dump();
            await page.evaluate(() => caches.open('esb-v128'));
            await page.evaluate(() => {
                window.__beforeReload = true;
                const worker = { postMessage: m => sessionStorage.setItem('i304-posted', m.type + ' ' + (localStorage.getItem('release-check') || 'nothing recorded')) };
                showUpdateToast(worker);
                document.getElementById('sw-update-toast').click();
            });
            assert(await waitGone(10000), 'the tap did not reload');
            await page.waitForLoadState('load');
            await waitForStartup(page);
            const posted = await page.evaluate(() => sessionStorage.getItem('i304-posted'));
            assert(posted && posted.startsWith('SKIP_WAITING {'), 'the counts were not recorded before the worker was told to take over: ' + posted);
            const atPost = JSON.parse(posted.slice('SKIP_WAITING '.length));
            assert(Object.keys(atTap).every(k => atPost.before.counts[k] === atTap[k]), 'recorded counts differ from the Data check: ' + JSON.stringify({ rec: atPost.before.counts, dc: atTap }));
            assert(Object.keys(atPost.before.counts).length === Object.keys(atTap).length, 'not every table was recorded');
            assert(atPost.before.counts.students === 4 && atPost.before.reason === 'update' && atPost.pendingAfter === true && atPost.after === null, 'recording before the reload: ' + JSON.stringify(atPost));
            assert(atPost.before.version === 'esb-v127' && atPost.before.newVersion === 'esb-v128', 'versions: ' + JSON.stringify(atPost.before));
            assert(Math.abs(Date.now() - Date.parse(atPost.before.at)) < 60000, 'the time was not recorded: ' + atPost.before.at);

            // 3. After the reload: the after counts are recorded once, and the card says Same
            const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('release-check')));
            assert(stored.pendingAfter === false && stored.after && stored.after.version === 'esb-v128', 'after the reload: ' + JSON.stringify(stored));
            assert(Object.keys(atTap).every(k => ['activityLog', 'alerts'].includes(k) || stored.before.counts[k] === stored.after.counts[k]), 'counts moved across the reload: ' + JSON.stringify(stored));
            const text = JSON.stringify(stored);
            assert(!/Ada|Tester|O'Brien|Sample|Fixture|example\.test|Test Engineering/.test(text), 'the record holds names: ' + text);
            assert(await dump() === idbAtTap, 'IndexedDB changed across the recording');

            await page.evaluate(() => router.navigate('settings'));
            await page.click('button.tab-btn:has-text("Data")');
            await page.waitForSelector('#release-check-body table');
            const card = await page.evaluate(() => ({
                summary: document.getElementById('release-check-summary').textContent,
                before: document.getElementById('release-check-before-meta').textContent,
                after: document.getElementById('release-check-after-meta').textContent,
                head: [...document.querySelectorAll('#release-check-body th')].map(th => th.textContent),
                rows: Object.fromEntries([...document.querySelectorAll('#release-check-body tr[data-table]')].map(tr => [tr.dataset.table, [tr.querySelector('.release-check-before').textContent, tr.querySelector('.release-check-after').textContent, tr.querySelector('.release-check-result').textContent]]))
            }));
            assert(card.summary === 'Every line Same.', 'summary: ' + card.summary);
            assert(card.before.includes('esb-v127, updating to esb-v128 · recorded when the update bar reloaded the app'), 'before line: ' + card.before);
            assert(card.after.includes('esb-v128 · recorded when the app started again'), 'after line: ' + card.after);
            assert(JSON.stringify(card.head) === '["Table","Before","After","Result"]', 'headings: ' + card.head);
            assert(JSON.stringify(card.rows.students) === '["4","4","Same"]', 'students row: ' + card.rows.students);
            assert(card.rows.activityLog[2] === 'Expected to change' && card.rows.alerts[2] === 'Expected to change', 'expected rows: ' + JSON.stringify([card.rows.activityLog, card.rows.alerts]));
            assert(Object.keys(card.rows).length === Object.keys(atTap).length, 'not every table is listed');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'release check (i304): each line says Same (green), Changed (red) or Expected to change; a missing table counts as Changed',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const record = {
                before: { at: '2026-10-20T19:00:00.000Z', version: 'esb-v127', newVersion: 'esb-v128', reason: 'update', counts: { students: 4, classes: 1, activityLog: 10, alerts: 2, notes: 3, oldTable: 1 } },
                after: { at: '2026-10-20T19:00:05.000Z', version: 'esb-v128', counts: { students: 5, classes: 1, activityLog: 12, alerts: 2, notes: 3, newTable: 0 } },
                pendingAfter: false
            };
            await page.evaluate(r => localStorage.setItem('release-check', JSON.stringify(r)), record);
            await page.evaluate(() => router.navigate('settings'));
            await page.click('button.tab-btn:has-text("Data")');
            await page.waitForSelector('#release-check-body table');
            const got = await page.evaluate(() => ({
                summary: document.getElementById('release-check-summary').textContent,
                summaryColour: getComputedStyle(document.getElementById('release-check-summary')).color,
                rows: [...document.querySelectorAll('#release-check-body tr[data-table]')].map(tr => {
                    const res = tr.querySelector('.release-check-result');
                    return [tr.dataset.table, tr.querySelector('.release-check-before').textContent, tr.querySelector('.release-check-after').textContent, res.textContent, getComputedStyle(res).color];
                })
            }));
            // R1: the Workshop Blueprint palette (--color-success = --bp-good, --color-error = --bp-red,
            // --color-text-tertiary = --bp-disabled); before R1 these were #16a34a, #C8102E and #a3a3a3.
            const green = 'rgb(47, 107, 47)', red = 'rgb(184, 20, 43)', grey = 'rgb(94, 90, 82)';
            const want = [
                ['activityLog', '10', '12', 'Expected to change', grey],
                ['alerts', '2', '2', 'Expected to change', grey],
                ['classes', '1', '1', 'Same', green],
                ['newTable', 'none', '0', 'Changed', red],
                ['notes', '3', '3', 'Same', green],
                ['oldTable', '1', 'none', 'Changed', red],
                ['students', '4', '5', 'Changed', red]
            ];
            assert(JSON.stringify(got.rows) === JSON.stringify(want), 'rows: ' + JSON.stringify(got.rows));
            assert(got.summary === 'Changed: 3 tables (newTable, oldTable, students). Check them before carrying on.' && got.summaryColour === red, 'summary: ' + JSON.stringify(got));
            // One changed table reads in the singular
            await page.evaluate(() => { const r = JSON.parse(localStorage.getItem('release-check')); r.after.counts = { ...r.before.counts, students: 5 }; localStorage.setItem('release-check', JSON.stringify(r)); return releaseCheck.render(); });
            assert(await page.textContent('#release-check-summary') === 'Changed: 1 table (students). Check them before carrying on.', 'singular summary');
            // A broken record shows the empty state, not an error
            await page.evaluate(() => { localStorage.setItem('release-check', '{not json'); return releaseCheck.render(); });
            assert(await page.textContent('#release-check-body') === 'Nothing recorded yet. The next update records the counts by itself, or tap Record now.', 'broken record');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'release check (i304): Record now records a manual check and compares it with the counts now; the next start records the after counts',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            await page.evaluate(() => router.navigate('settings'));
            await page.click('button.tab-btn:has-text("Data")');
            await page.waitForSelector('#release-check-body p');
            assert(await page.textContent('#release-check-body') === 'Nothing recorded yet. The next update records the counts by itself, or tap Record now.', 'empty state');
            assert(await page.textContent('#release-check-record-btn') === 'Record now', 'button words');
            await page.click('#release-check-record-btn');
            await page.waitForSelector('#release-check-body table');
            const rec = await page.evaluate(() => JSON.parse(localStorage.getItem('release-check')));
            assert(rec.before.reason === 'manual' && rec.before.counts.students === 4 && rec.after === null && rec.pendingAfter === true, 'manual record: ' + JSON.stringify(rec));
            const first = await page.evaluate(() => ({
                summary: document.getElementById('release-check-summary').textContent,
                before: document.getElementById('release-check-before-meta').textContent,
                after: document.querySelector('#release-check-body').textContent,
                head: [...document.querySelectorAll('#release-check-body th')].map(th => th.textContent),
                toast: document.body.textContent.includes('Counts recorded (no names)')
            }));
            assert(first.summary === 'Every line Same.' && first.before.endsWith('recorded with Record now'), 'card after Record now: ' + JSON.stringify(first));
            assert(first.after.includes('Now: the counts at this moment (the app has not restarted since the recording)') && first.head[2] === 'Now' && first.toast, 'Now column: ' + JSON.stringify(first));
            // A student added since: that line says Changed
            await page.evaluate(async () => { const t = new Date().toISOString(); await db.students.add({ firstName: 'Fake', lastName: 'Extra', status: 'active', createdAt: t, updatedAt: t }); await releaseCheck.render(); });
            assert(await page.textContent('#release-check-body tr[data-table="students"] .release-check-result') === 'Changed', 'the added student did not show as Changed');
            assert(await page.textContent('#release-check-summary') === 'Changed: 1 table (students). Check them before carrying on.', 'summary after the change');
            // The next start records the after counts; Record now again starts over
            await page.reload({ waitUntil: 'load' });
            await waitForStartup(page);
            const after = await page.evaluate(() => JSON.parse(localStorage.getItem('release-check')));
            assert(after.pendingAfter === false && after.after.counts.students === 5, 'after counts on the next start: ' + JSON.stringify(after.after));
            await page.evaluate(() => router.navigate('settings'));
            await page.click('button.tab-btn:has-text("Data")');
            await page.waitForSelector('#release-check-body table');
            assert(await page.textContent('#release-check-body th:nth-child(3)') === 'After', 'After column after the restart');
            await page.click('#release-check-record-btn');
            await page.waitForFunction(() => JSON.parse(localStorage.getItem('release-check')).after === null && (document.querySelector('#release-check-body th:nth-child(3)') || {}).textContent === 'Now');
            assert(await page.textContent('#release-check-summary') === 'Every line Same.', 'Record now did not start over');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'release check (i304): recording writes nothing to IndexedDB, adds no database or table, leaves the Dexie version alone, and is not in the sync file or Export JSON',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const { page, errors, context } = await openApp(browser, base, { stub });
            await seedFakeData(page);
            const state = () => page.evaluate(async () => {
                const dbs = (await indexedDB.databases()).map(d => d.name + '@' + d.version).sort();
                const tables = {};
                for (const t of db.tables) tables[t.name] = await t.toArray();
                const sync = await driveSync.buildSyncFile();
                delete sync.exportDate;
                return { dbs, verno: db.verno, tableNames: db.tables.map(t => t.name).sort(), tables: JSON.stringify(tables), syncKeys: Object.keys(sync).sort(), sync: JSON.stringify(sync) };
            });
            // Opening Settings opens the auto-backups database (autoBackup.renderList) when start-up
            // hasn't yet (it depends on the time of day), so the reading is taken once Data is open
            await page.evaluate(() => router.navigate('settings'));
            await page.click('button.tab-btn:has-text("Data")');
            await page.waitForFunction(() => { const b = document.getElementById('release-check-body'); return b && !/Loading/.test(b.textContent); });
            const before = await state();
            await page.click('#release-check-record-btn');
            await page.waitForSelector('#release-check-body table');
            assert(await page.evaluate(() => releaseCheck.recordBeforeReload()) === true, 'recordBeforeReload did not record');
            await page.evaluate(() => releaseCheck.recordAfterIfPending());
            const after = await state();
            assert(JSON.stringify(after.dbs) === JSON.stringify(before.dbs), 'IndexedDB databases changed: ' + JSON.stringify([before.dbs, after.dbs]));
            // P20 (s330) raises the schema to 16 (its uid index); recording must still leave it alone
            assert(after.verno === 16 && before.verno === 16, 'Dexie version: ' + after.verno);
            assert(JSON.stringify(after.tableNames) === JSON.stringify(before.tableNames), 'tables changed');
            assert(after.tables === before.tables, 'a record was written to IndexedDB');
            assert(JSON.stringify(after.syncKeys) === JSON.stringify(before.syncKeys) && after.sync === before.sync, 'the sync file changed');
            assert(!/release-check|releaseCheck/.test(after.sync), 'the sync file holds the release check');
            // Export JSON (the Settings button): the text it encrypts holds the same tables only
            const exported = await page.evaluate(async () => {
                const enc = secureStorage.encrypt; let raw = null;
                secureStorage.encrypt = async (json, pw) => { raw = json; return enc.call(secureStorage, json, pw); };
                try { await pages.settings.exportData(); } finally { secureStorage.encrypt = enc; }
                return raw;
            });
            assert(exported && JSON.stringify(Object.keys(JSON.parse(exported)).filter(k => !['exportDate', 'exportDevice'].includes(k)).sort()) === JSON.stringify(before.syncKeys.filter(k => !['exportDevice'].includes(k)).sort()), 'Export JSON has other keys: ' + (exported && Object.keys(JSON.parse(exported))));
            assert(!/release-check|releaseCheck|esb-v/.test(exported), 'Export JSON holds the release check');
            const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('release-check')));
            assert(kept && kept.before && kept.before.reason === 'update', 'the check is not kept in localStorage');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'release check (i304): a failed count never holds the reload: the count throws, the count hangs past 3 s, localStorage is full; recordBeforeReload() returns false each time and the update bar still reloads',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const gone = async () => { try { return await page.evaluate(() => window.__beforeReload !== true); } catch (e) { return true; } };
            const waitGone = async (ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await gone()) return Date.now() - t0; await page.waitForTimeout(100); } return -1; };
            // Fills this origin's localStorage until a write is refused (real quota, no stub)
            const FILL = `() => { const chunk = 'x'.repeat(256 * 1024); let i = 0; try { for (; i < 4000; i++) localStorage.setItem('i304-fill-' + i, chunk); } catch (e) { } let n = 0; try { for (; n < 100000; n++) localStorage.setItem('i304-fill-s' + n, 'xxxxxxxxxxxxxxxx'); } catch (e) { } return i; }`;
            const cases = {
                throws: `() => { releaseCheck.countTables = async () => { throw new Error('Fake count failure'); }; }`,
                hangs: `() => { releaseCheck.countTables = () => new Promise(() => {}); }`,
                full: FILL
            };
            for (const [label, setup] of Object.entries(cases)) {
                await page.evaluate(() => localStorage.removeItem('release-check'));
                await page.evaluate(`(${setup})()`);
                // 1. Called directly: false, no throw, and not much past the 3 s limit
                const direct = await page.evaluate(async () => {
                    const t0 = performance.now();
                    try { const r = await releaseCheck.recordBeforeReload(); return { r, ms: Math.round(performance.now() - t0) }; } catch (e) { return { threw: String(e), ms: Math.round(performance.now() - t0) }; }
                });
                assert(direct.r === false && !direct.threw, `${label}: recordBeforeReload() did not return false: ` + JSON.stringify(direct));
                assert(direct.ms < 4000 && (label !== 'hangs' || direct.ms >= 2900), `${label}: took ${direct.ms} ms`);
                // 2. Through the update bar: the worker is still told to take over and the page reloads
                await page.evaluate(() => {
                    sessionStorage.removeItem('i304-posted');
                    window.__beforeReload = true;
                    showUpdateToast({ postMessage: m => sessionStorage.setItem('i304-posted', m.type) });
                    document.getElementById('sw-update-toast').click();
                });
                const ms = await waitGone(8000);
                assert(ms >= 0, `${label}: the update bar did not reload`);
                await page.waitForLoadState('load');
                const after = await page.evaluate(() => ({ posted: sessionStorage.getItem('i304-posted'), rc: localStorage.getItem('release-check') }));
                assert(after.posted === 'SKIP_WAITING', `${label}: the worker was not told to take over: ` + after.posted);
                assert(after.rc === null, `${label}: a check was recorded: ` + after.rc);
                await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('i304-fill-')) localStorage.removeItem(k); });
                if (label === 'full') { await page.reload({ waitUntil: 'load' }); }
                await waitForStartup(page);
            }
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'transactions: a save or delete that fails part-way changes nothing (student, team, Full Edit, Wildcat attendance with no email sent, Permanently Delete, task delete, skills import) (3-16, DL8)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            await page.evaluate(() => {
                window.__snap = async () => { const o = {}; for (const t of db.tables) if (t.name !== 'activityLog') o[t.name] = await t.toArray(); return JSON.stringify(o); };
                // Makes the nth write of one kind on one table fail (a Dexie hook that throws)
                window.__failHits = {};
                window.__failOn = (table, hook, nth) => {
                    let n = 0;
                    const key = table + '.' + hook;
                    const fn = function () { if (++n >= (nth || 1)) { window.__failHits[key] = (window.__failHits[key] || 0) + 1; throw new Error('Fake failure (3-16 test)'); } };
                    db.table(table).hook(hook, fn);
                    return () => db.table(table).hook(hook).unsubscribe(fn);
                };
            });
            const results = {};
            // 1. A new student whose enrollment fails: no student, no anonId counter step
            results.student = await page.evaluate(async classId => {
                const before = await __snap();
                await modals.showAddStudent();
                await new Promise(r => setTimeout(r, 300));
                document.getElementById('student-first-name').value = 'Fake';
                document.getElementById('student-last-name').value = 'Atomic';
                document.getElementById('student-class-id').value = String(classId);
                document.querySelector('.student-period-checkbox[value="1"]').checked = true;
                const off = __failOn('enrollments', 'creating');
                await modals.saveStudent();
                off();
                ui.hideModal('modal-student');
                return before === await __snap();
            }, ids.classId);
            // 2. A team edit whose history row fails: members unchanged
            results.team = await page.evaluate(async ({ teamId, sids }) => {
                const before = await __snap();
                await modals.showEditTeam(teamId);
                await new Promise(r => setTimeout(r, 400));
                document.querySelectorAll('.team-member-checkbox').forEach(cb => { cb.checked = [sids[2], sids[3]].includes(parseInt(cb.value)); });
                const off = __failOn('teamHistory', 'creating', 2);
                await modals.saveTeam();
                off();
                ui.hideModal('modal-team');
                return before === await __snap();
            }, { teamId: ids.teamId, sids: ids.studentIds });
            // 3. Full Edit: the assignment is updated, then its checkpoint write fails: the assignment keeps its old name
            await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
            await page.waitForFunction(() => document.getElementById('fe-name')?.value === 'Test Activity 1', null, { timeout: 5000 });
            // i354: the name shows before the form records which assignment it is for; Save is blocked until it does
            await page.waitForFunction(id => pages.activityEdit._formFor?.mode === 'edit' && pages.activityEdit._formFor.id === id, ids.activityId, { timeout: 5000 });
            results.fullEdit = await page.evaluate(async () => {
                const before = await __snap();
                const toasts = [];
                const orig = ui.showToast;
                ui.showToast = function (m, ...rest) { toasts.push(String(m)); return orig.call(this, m, ...rest); };
                document.getElementById('fe-name').value = 'Fake Renamed';
                window.__failHits = {};
                const off = __failOn('checkpoints', 'updating');
                const off2 = __failOn('checkpoints', 'creating');
                await pages.activityEdit.save();
                off(); off2();
                ui.showToast = orig;
                // i354: the save must reach a checkpoint write and fail there, not be blocked before it
                const hits = (__failHits['checkpoints.updating'] || 0) + (__failHits['checkpoints.creating'] || 0);
                const blocked = toasts.find(t => /Save blocked/.test(t)) || '';
                return { same: before === await __snap(), name: (await db.activities.toArray())[0].name, hits, blocked };
            });
            // 4. Wildcat: a drop-in marked absent, and the row write fails: no row, and no no-show email goes out
            await page.evaluate(() => { if (typeof guards !== 'undefined' && guards.markClean) guards.markClean('page-activity-edit'); router.navigate('attendance'); });
            await page.waitForTimeout(300);
            results.attendance = await page.evaluate(async sids => {
                const before = await __snap();
                document.getElementById('attendance-period').value = 'wildcat';
                document.getElementById('attendance-date').value = getTodayString();
                pages.attendance.pendingChanges = { [String(sids[0])]: 'absent', [String(sids[1])]: 'absent' };
                const off = __failOn('attendance', 'creating', 2);
                await pages.attendance.saveAttendance();
                off();
                pages.attendance.pendingChanges = {};
                return before === await __snap();
            }, ids.studentIds);
            await page.waitForTimeout(500);
            const emails = stub.calls.filter(c => ['queue_absence', 'send_immediate', 'cancel_absence'].includes(c.action)).length;
            // 5. Permanently Delete a student whose notes can't be removed: the student isn't tombstoned, nothing else goes
            results.permanent = await page.evaluate(async sid => {
                await db.notes.add({ entityType: 'student', entityId: sid, content: 'Fake note' });
                await db.students.update(sid, { deletedAt: new Date().toISOString(), status: 'deleted' });
                const before = await __snap();
                const off = __failOn('notes', 'deleting');
                await pages.settings.permanentlyDelete('students', sid);
                off();
                return before === await __snap();
            }, ids.studentIds[3]);
            // 6. Deleting an auto-task whose delete fails: its key isn't added to the dismissed list
            results.task = await page.evaluate(async () => {
                const id = await db.tasks.add({ description: 'Fake auto task', type: 'auto', autoKey: 'grading-needed-999', status: 'pending' });
                const before = await __snap();
                const off = __failOn('tasks', 'deleting');
                await pages.tasks.deleteTask(id);
                off();
                return before === await __snap();
            });
            // 7. A skills library import whose second skill fails: no skills and no category change
            results.skills = await page.evaluate(async () => {
                const before = await __snap();
                pages.settings._readJsonFile = async () => [{ name: 'Fake Lib A', category: 'Fake Cat' }, { name: 'Fake Lib B', category: 'Fake Cat' }];
                const off = __failOn('skills', 'creating', 2);
                await pages.settings.importSkillsLibrary({ target: { files: [{}], value: 'x' } });
                off();
                return before === await __snap();
            });
            // 8. Full Edit with a Classroom create, then a failed write: nothing else is saved, but the new
            //    Classroom assignment stays linked (it exists in Classroom whatever happens to the save)
            stub.reply('create_classroom_coursework', { status: 'success', courseworkId: 'FAKE-CW-NEW', title: 'Test Activity 1', maxPoints: 100 });
            await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
            await page.waitForFunction(() => document.getElementById('fe-name')?.value === 'Test Activity 1', null, { timeout: 5000 });
            // i354: the name shows before the form records which assignment it is for; Save is blocked until it does
            await page.waitForFunction(id => pages.activityEdit._formFor?.mode === 'edit' && pages.activityEdit._formFor.id === id, ids.activityId, { timeout: 5000 });
            results.classroom = await page.evaluate(async () => {
                window.__toasts = [];
                const orig = ui.showToast.bind(ui);
                ui.showToast = (m, ...rest) => { window.__toasts.push(String(m)); return orig(m, ...rest); };
                // since #70 (i302) a create on Save belongs to one open of the form, as the form records it
                state._classroomPendingCreate = { 'FAKE-COURSE-9': { maxPoints: 100, renderToken: pages.activityEdit._renderToken } };
                document.getElementById('fe-name').value = 'Fake Renamed Again';
                const off = __failOn('checkpoints', 'updating');
                const off2 = __failOn('checkpoints', 'creating');
                await pages.activityEdit.save();
                off(); off2();
                const a = (await db.activities.toArray())[0];
                return { name: a.name, link: (a.classroomLinks || {})['FAKE-COURSE-9'], toast: window.__toasts.find(t => /still linked here/.test(t)) || '' };
            });
            assert(results.classroom.name === 'Test Activity 1' && results.classroom.link === 'FAKE-CW-NEW' && results.classroom.toast, 'Classroom link after a failed save: ' + JSON.stringify(results.classroom));
            assert(results.student && results.team && results.fullEdit.same && results.attendance && results.permanent && results.task && results.skills,
                'a failed save left part of its writes: ' + JSON.stringify(results));
            assert(results.fullEdit.name === 'Test Activity 1', 'Full Edit name: ' + results.fullEdit.name);
            assert(results.fullEdit.hits > 0 && !results.fullEdit.blocked, 'Full Edit (step 3) never reached its checkpoint write: ' + JSON.stringify(results.fullEdit));
            assert(emails === 0, `a no-show email went out for a save that failed (${emails})`);
            // And without failures the same saves work
            const ok = await page.evaluate(async classId => {
                await modals.showAddStudent();
                await new Promise(r => setTimeout(r, 300));
                document.getElementById('student-first-name').value = 'Fake';
                document.getElementById('student-last-name').value = 'Atomic';
                document.getElementById('student-class-id').value = String(classId);
                document.querySelector('.student-period-checkbox[value="1"]').checked = true;
                await modals.saveStudent();
                const s = (await db.students.toArray()).find(x => x.lastName === 'Atomic');
                return { s: !!s, enr: s ? (await db.enrollments.where('studentId').equals(s.id).count()) : 0 };
            }, ids.classId);
            assert(ok.s && ok.enr === 1, 'a normal save: ' + JSON.stringify(ok));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    // ───────────── P20: record identity (plan row 3-24), inert until the cutover ─────────────
    {
        name: 'P20 inert before the cutover (id mode): new rows get a uid; bulk writes keep what they bring; the sync file, the pull, Merge, Sync Setup Only and anonIds are as before (3-24)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const { page, errors, context } = await openApp(browser, base, { stub });
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ids => {
                const out = {};
                out.verno = db.verno;
                out.uidIndex = db.tables.filter(t => identity.carriesUid(t.name)).every(t => !!t.schema.idxByName.uid);
                out.noUidIndex = !db.settings.schema.idxByName.uid && !db.activityLog.schema.idxByName.uid;
                out.studentUid = (await db.students.get(ids.studentIds[0])).uid;
                out.enrollUid = (await db.enrollments.where('studentId').equals(ids.studentIds[0]).first()).uid;
                out.settingUid = (await db.settings.get('period-year-map')).uid;
                await db.transaction('rw', db.notes, async () => { syncHooks.markBulk(); await db.notes.add({ entityType: 'student', entityId: ids.studentIds[0], content: 'Fake bulk note', createdAt: '2026-10-01T12:00:00.000Z' }); });
                out.bulkNoteUid = (await db.notes.filter(n => n.content === 'Fake bulk note').first()).uid;
                out.uidMode = await identity.uidMode();
                const f = await driveSync.buildSyncFile();
                out.fileFormat = f.syncFormat; out.fileDevice = f.syncDevice;
                out.fileHasLog = Array.isArray(f.activityLog); out.fileHasAlerts = Array.isArray(f.alerts);
                out.anon = [await getNextAnonId(), await getNextAnonId()];
                const all = []; for (const t of db.tables) if (identity.carriesUid(t.name)) all.push(...(await t.toArray()).map(x => x.uid).filter(Boolean));
                out.uidsUnique = new Set(all).size === all.length && all.every(u => /^[A-Za-z0-9_-]{22}$/.test(u));
                return out;
            }, ids);
            assert(r.verno === 16 && r.uidIndex && r.noUidIndex, 'schema: ' + JSON.stringify(r));
            assert(/^[A-Za-z0-9_-]{22}$/.test(r.studentUid || '') && /^[A-Za-z0-9_-]{22}$/.test(r.enrollUid || '') && r.uidsUnique, 'new rows have no proper uid: ' + JSON.stringify(r));
            assert(r.settingUid === undefined && r.bulkNoteUid === undefined, 'a setting or a bulk write got a uid: ' + JSON.stringify(r));
            assert(r.uidMode === false && r.fileFormat === undefined && r.fileDevice === undefined && r.fileHasLog && r.fileHasAlerts, 'the id-mode sync file changed: ' + JSON.stringify(r));
            assert(r.anon[0] === 'STU-0001' && r.anon[1] === 'STU-0002', 'anonIds: ' + r.anon.join(','));
            // The pull runs the old code (identity.merge is never called) and behaves as today: by id
            const p = await page.evaluate(async ids => {
                window.__mergeCalls = 0;
                const orig = identity.merge.bind(identity);
                identity.merge = async (...a) => { window.__mergeCalls++; return orig(...a); };
                const f = JSON.parse(JSON.stringify(await driveSync.buildSyncFile()));
                const s0 = f.students.find(s => s.id === ids.studentIds[0]);
                s0.firstName = 'Fake Changed'; s0.updatedAt = '2099-01-01T00:00:00.000Z';
                f.students.push({ id: 999, firstName: 'Fake', lastName: 'NoUid', classId: ids.classId, status: 'active', createdAt: '2026-10-01T12:00:00.000Z', updatedAt: '2026-10-01T12:00:00.000Z' });
                f.students.push({ id: 998, uid: 'FAKEuidFAKEuidFAKEuid1', firstName: 'Fake', lastName: 'WithUid', classId: ids.classId, status: 'active', createdAt: '2026-10-01T12:00:00.000Z', updatedAt: '2026-10-01T12:00:00.000Z' });
                const res = await driveSync.applyPulledData(f, new Date().toISOString());
                const s999 = await db.students.get(999), s998 = await db.students.get(998);
                pages.settings._importStaged = JSON.parse(JSON.stringify(f));
                const setupProblem = await pages.settings._validateImport(f, 'setup');
                await pages.settings.executeImport('merge');
                return { res, renamed: (await db.students.get(ids.studentIds[0])).firstName, s999uid: s999 && s999.uid, s999: !!s999, s998uid: s998 && s998.uid, mergeCalls: window.__mergeCalls, setupProblem };
            }, ids);
            assert(p.res === 'applied' && p.renamed === 'Fake Changed' && p.s999 && p.s999uid === undefined && p.s998uid === 'FAKEuidFAKEuidFAKEuid1', 'id-mode pull: ' + JSON.stringify(p));
            assert(p.mergeCalls === 0 && p.setupProblem === null, 'identity.merge ran in id mode, or Sync Setup Only was switched off: ' + JSON.stringify(p));
            // An upload sends no syncFormat before the cutover
            await page.evaluate(async () => {
                localStorage.setItem('automations-enabled', 'true'); localStorage.setItem('drive-sync-enabled', 'true'); localStorage.setItem('drive-sync-password', 'test-sync-pass');
                localStorage.setItem('webhook_wildcat', 'https://script.google.com/macros/s/TEST/exec'); localStorage.setItem('webhook_token', 'test-token');
                driveSync._dirty = true; await driveSync.push();
            });
            const save = stub.callsFor('save_to_drive').slice(-1)[0];
            assert(save && save.body.syncFormat === undefined && save.body.formatReset === undefined, 'id-mode upload body: ' + JSON.stringify(save && Object.keys(save.body)));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'P20 the cutover tool: Preview and Verify change nothing; Run refuses with sync on or no recent export; Run fills only missing uids and sets a new identity epoch, writing nothing else (3-24)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const before = await page.evaluate(async ids => {
                // Rows from before P20 have no uid (written in bulk here so the hook leaves them alone)
                await db.transaction('rw', db.tables, async () => {
                    syncHooks.markBulk();
                    await db.checkpointCompletions.add({ checkpointId: ids.checkpointIds[0], studentId: ids.studentIds[0], completed: true, createdAt: '2026-09-01T12:00:00.000Z' });
                    await db.checkpointCompletions.add({ checkpointId: 812, studentId: ids.studentIds[1], completed: true, createdAt: '2026-09-01T12:00:00.000Z' });   // an orphan (5-19)
                    for (const s of await db.students.toArray()) await db.students.update(s.id, { uid: undefined });
                    await db.settings.put({ key: 'sync-epoch', value: { id: 'skills-draft3-2026-11', at: '2026-10-07T20:00:00.000Z' }, createdAt: '2026-10-07T20:00:00.000Z', updatedAt: '2026-10-07T20:00:00.000Z' });
                });
                const snap = {}; for (const t of db.tables) snap[t.name] = await t.toArray();
                return snap;
            }, ids);
            const r = await page.evaluate(async () => {
                const out = {};
                const pv = await identityMigration.preview({ skipReconcile: true });
                out.previewText = identityMigration._lastReport;
                out.missing = pv.missing;
                localStorage.setItem('drive-sync-enabled', 'true');
                out.refusedSyncOn = await identityMigration.run();
                localStorage.setItem('drive-sync-enabled', 'false');
                out.refusedNoExport = await identityMigration.run();
                await db.settings.put({ key: 'last-manual-export', value: new Date().toISOString() });
                out.ran = await identityMigration.run();
                out.report = identityMigration._lastReport;
                out.again = await identityMigration.run();
                return out;
            });
            assert(/Rows without a uid: 6/.test(r.previewText) && r.missing.students === 4 && r.missing.checkpointCompletions === 2, 'preview: ' + r.previewText.slice(0, 500));
            assert(/checkpointCompletions\.checkpointId: 2 \(1 to records this device doesn't have\)/.test(r.previewText), 'preview reference counts: ' + r.previewText);
            assert(/Students sharing an anonId: 0/.test(r.previewText), 'preview standing counts');
            assert(!r.refusedSyncOn.ok && r.refusedSyncOn.refusals.some(x => /sync off/.test(x)), 'sync on not refused');
            assert(!r.refusedNoExport.ok && r.refusedNoExport.refusals.some(x => /Export JSON first/.test(x)), 'no export not refused');
            assert(r.ran.ok && r.ran.filled === 6 && /^identity-uid-\d{4}-\d{2}-\d{2}-[0-9a-z]{6}$/.test(r.ran.epochId) && r.ran.verify.ok, 'run: ' + JSON.stringify(r.ran));
            assert(!r.again.ok && r.again.refusals.some(x => /already been through the identity cutover/.test(x)), 'a second Run was not refused');
            assert(!/Fake|Tester|O'Brien|Sample|Fixture/.test(r.previewText + r.report), 'a report shows a name');
            // Nothing but uid (and the epoch row, and the activity log) changed
            const after = await page.evaluate(async () => { const snap = {}; for (const t of db.tables) snap[t.name] = await t.toArray(); return snap; });
            for (const t of Object.keys(before)) {
                if (t === 'activityLog') continue;
                const strip = rows => JSON.stringify(rows.map(x => { const c = { ...x }; delete c.uid; return c; }).filter(x => !['sync-epoch', 'last-manual-export', 'identity-space'].includes(x.key)));
                assert(strip(before[t]) === strip(after[t]), `Run changed ${t} beyond the uid`);
                // A uid a row already had is kept
                const had = new Map(before[t].filter(x => x.uid).map(x => [x.id, x.uid]));
                assert(after[t].every(x => !had.has(x.id) || had.get(x.id) === x.uid), `Run changed an existing uid in ${t}`);
                if (identity_carries(t)) assert(after[t].every(x => /^[A-Za-z0-9_-]{22}$/.test(x.uid || '')), `a ${t} row has no uid after Run`);
            }
            assert(/^[0-9a-z]{8}$/.test((after.settings.find(s => s.key === 'identity-space') || {}).value || ''), 'Run made no id-space token');
            const ep = after.settings.find(s => s.key === 'sync-epoch');
            assert(ep.value.id === r.ran.epochId && ep.value.previous === 'skills-draft3-2026-11' && ep.value.tool === 'identityMigration v1', 'epoch row: ' + JSON.stringify(ep));
            // Two Runs make different epoch ids (§9 finding 5); a new row still gets a uid; random anonIds now
            const r2 = await page.evaluate(async () => ({ e1: identityMigration.newEpochId(), e2: identityMigration.newEpochId(), anon: await getNextAnonId(), uidMode: await identity.uidMode() }));
            assert(r2.e1 !== r2.e2 && r2.uidMode && /^STU-[0-9A-HJKMNP-TV-Z]{6}$/.test(r2.anon), 'after Run: ' + JSON.stringify(r2));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'P20 uid mode: the two devices add a student, team, activity, checkpoint, note, inventory item, checkout and task with the same local ids; after syncing both ways each device holds both, every reference on the right record (3-24)',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const A = await openApp(browser, base);
            const ids = await seedFakeData(A.page);
            await T.cutover(A.page);
            const B = await openApp(browser, base);
            await T.asIPad(B.page);
            await T.reseed(B.page, await T.exportFile(A.page));
            // The same thing on each device, between syncs: the local ids collide
            const add = (page, who) => page.evaluate(async ({ who, classId }) => {
                const year = await getActiveSchoolYear();
                const sid = await db.students.add({ firstName: 'Fake', lastName: 'Cutover' + who, classId, status: 'active', anonId: await getNextAnonId() });
                await db.enrollments.add({ studentId: sid, period: '1', schoolYear: year });
                const tid = await db.teams.add({ name: 'Fake Team ' + who, classId, period: '1' });
                await db.teamMembers.add({ teamId: tid, studentId: sid });
                const aid = await db.activities.add({ name: 'Fake Activity ' + who, classId, status: 'active' });
                const cid = await db.checkpoints.add({ activityId: aid, number: 1, title: 'Fake CP ' + who });
                await db.checkpointCompletions.add({ checkpointId: cid, studentId: sid, completed: true });
                await db.notes.add({ entityType: 'student', entityId: sid, content: 'Fake note ' + who });
                await db.notes.add({ entityType: 'checkpoint-observation', entityId: sid, activityId: aid, checkpointId: cid, content: 'Fake obs ' + who });
                const iid = await db.inventory.add({ name: 'Fake Tool ' + who, quantity: 1 });
                const coid = await db.checkouts.add({ itemId: iid, studentId: sid, checkedOutAt: '2026-11-25T12:00:00.000Z' });
                await db.tasks.add({ description: 'Fake task ' + who, type: 'auto', autoKey: 'overdue-co-' + coid, linkedEntityType: 'student', linkedEntityId: sid });
                await db.attendance.add({ studentId: String(sid), date: '2026-11-25', period: '1', status: 'present' });
                await db.settings.put({ key: 'mastery-mode-' + classId, value: 'weighted-average' });
                return { sid, tid, aid, cid, iid, coid };
            }, { who, classId: ids.classId });
            const a = await add(A.page, 'PC');
            const b = await add(B.page, 'iPad');
            assert(a.sid === b.sid && a.aid === b.aid && a.cid === b.cid && a.iid === b.iid, 'the local ids did not collide, so the test proves nothing: ' + JSON.stringify({ a, b }));
            await T.pull(A.page, await T.syncFile(B.page));
            await T.pull(B.page, await T.syncFile(A.page));
            for (const [dev, page] of [['A', A.page], ['B', B.page]]) {
                const v = await T.describe(page);
                for (const who of ['PC', 'iPad']) {
                    const s = v.students['Cutover' + who];
                    assert(s, `${dev} lacks student Cutover${who}: ` + JSON.stringify(Object.keys(v.students)));
                    assert(s.enrollments === 1 && s.teams.join() === 'Fake Team ' + who && s.completions.join() === 'Fake CP ' + who + '@Fake Activity ' + who, `${dev}: Cutover${who}'s links: ` + JSON.stringify(s));
                    assert(s.notes.sort().join('|') === ['Fake note ' + who, 'Fake obs ' + who + '@Fake CP ' + who].sort().join('|'), `${dev}: Cutover${who}'s notes: ` + JSON.stringify(s.notes));
                    assert(s.checkouts.join() === 'Fake Tool ' + who && s.tasks.join() === 'Fake task ' + who + '→Fake Tool ' + who && s.attendance === 1, `${dev}: Cutover${who}'s checkouts/tasks/attendance: ` + JSON.stringify(s));
                }
                assert(v.unresolved === 0 && v.anonDupes === 0 && v.masteryKeys.length === 1, `${dev}: unresolved ${v.unresolved}, anon dupes ${v.anonDupes}, mastery keys ${v.masteryKeys}`);
            }
            const ca = await T.counts(A.page), cb = await T.counts(B.page);
            assert(JSON.stringify(ca) === JSON.stringify(cb), 'counts differ: ' + JSON.stringify({ ca, cb }));
            // Another round each way changes nothing
            await T.pull(A.page, await T.syncFile(B.page));
            await T.pull(B.page, await T.syncFile(A.page));
            assert(JSON.stringify(await T.counts(A.page)) === JSON.stringify(ca) && JSON.stringify(await T.counts(B.page)) === JSON.stringify(ca), 'a second round changed the counts');
            // An edit on one device reaches the right record on the other
            await B.page.evaluate(async () => { const s = (await db.students.toArray()).find(x => x.lastName === 'CutoverPC'); await db.students.update(s.id, { email: 'pc@example.test' }); });
            await T.pull(A.page, await T.syncFile(B.page));
            const em = await A.page.evaluate(async () => (await db.students.toArray()).filter(x => /^Cutover/.test(x.lastName)).map(x => x.lastName + ':' + (x.email || '')).sort());
            assert(JSON.stringify(em) === JSON.stringify(['CutoverPC:pc@example.test', 'CutoveriPad:']), 'the edit landed on: ' + JSON.stringify(em));
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: 'P20 uid mode: attendance and a completion marked on both devices for one student → one survivor, the same on both, whichever device syncs first (3-24)',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            for (const order of ['A first', 'B first']) {
                const A = await openApp(browser, base);
                const ids = await seedFakeData(A.page);
                await T.cutover(A.page);
                const B = await openApp(browser, base);
                await T.asIPad(B.page);
                await T.reseed(B.page, await T.exportFile(A.page));
                const mark = (page, status, at) => page.evaluate(async ({ ids, status, at }) => {
                    await db.attendance.add({ studentId: String(ids.studentIds[2]), date: '2026-11-25', period: '1', status, createdAt: at, updatedAt: at });
                    await db.checkpointCompletions.add({ checkpointId: ids.checkpointIds[0], studentId: ids.studentIds[2], completed: status === 'present', createdAt: at, updatedAt: at });
                }, { ids, status, at });
                await mark(A.page, 'absent', '2026-11-25T13:00:00.000Z');
                await mark(B.page, 'present', '2026-11-25T13:05:00.000Z');   // B's is newer: it survives
                const [X, Y] = order === 'A first' ? [A, B] : [B, A];
                await T.pull(X.page, await T.syncFile(Y.page));
                await T.pull(Y.page, await T.syncFile(X.page));
                await T.pull(X.page, await T.syncFile(Y.page));
                const look = page => page.evaluate(async ids => {
                    const att = (await db.attendance.toArray()).filter(r => String(r.studentId) === String(ids.studentIds[2]) && r.date === '2026-11-25');
                    const cc = (await db.checkpointCompletions.toArray()).filter(r => r.studentId === ids.studentIds[2] && r.checkpointId === ids.checkpointIds[0]);
                    return { att: att.map(r => r.status + ':' + r.uid), cc: cc.map(r => r.completed + ':' + r.uid), type: typeof att[0].studentId };
                }, ids);
                const la = await look(A.page), lb = await look(B.page);
                assert(la.att.length === 1 && la.cc.length === 1 && /^present:/.test(la.att[0]) && /^true:/.test(la.cc[0]), `${order}: A has ` + JSON.stringify(la));
                assert(JSON.stringify(la) === JSON.stringify(lb) && la.type === 'string', `${order}: the devices differ: ` + JSON.stringify({ la, lb }));
                await A.context.close(); await B.context.close();
            }
        }
    },
    {
        name: 'P20 uid mode: a reference the file can\'t resolve is null here, kept raw in _unresolved, counted on Sync Now and the Data check, and restored on its own device; orphans never collapse (5-19 pattern); unknown tombstones are stored (3-24)',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const A = await openApp(browser, base);
            const ids = await seedFakeData(A.page);
            // Three orphaned completions for one student (checkpoints that no longer exist), before the cutover
            await A.page.evaluate(async ids => {
                await db.transaction('rw', db.checkpointCompletions, async () => {
                    syncHooks.markBulk();
                    for (const cp of [812, 813, 814]) await db.checkpointCompletions.add({ checkpointId: cp, studentId: ids.studentIds[0], completed: true, createdAt: '2026-09-01T12:00:00.000Z', updatedAt: '2026-09-01T12:00:00.000Z' });
                });
            }, ids);
            await T.cutover(A.page);
            const B = await openApp(browser, base);
            await T.asIPad(B.page);
            await T.reseed(B.page, await T.exportFile(A.page));
            // On A: a team member whose team is then hard-deleted on A, and an edit to an orphan; a deleted student B never had
            const made = await A.page.evaluate(async ids => {
                const tid = await db.teams.add({ name: 'Fake Doomed Team', classId: ids.classId, period: '1' });
                const mid = await db.teamMembers.add({ teamId: tid, studentId: ids.studentIds[3] });
                await db.teams.delete(tid);   // hard delete: the member now points at nothing on A
                const gone = await db.students.add({ firstName: 'Fake', lastName: 'Gone', classId: ids.classId, status: 'deleted', deletedAt: '2026-11-25T14:00:00.000Z' });
                // Three completions for one student on checkpoints A then hard-deletes: on B all three become
                // checkpointId null, which an id-terms key would collapse into one (§9 finding 3)
                for (let i = 0; i < 3; i++) {
                    const cp = await db.checkpoints.add({ activityId: ids.activityId, number: 50 + i, title: 'Fake Doomed CP ' + i });
                    await db.checkpointCompletions.add({ checkpointId: cp, studentId: ids.studentIds[1], completed: true });
                    await db.checkpoints.delete(cp);
                }
                return { tid, mid, gone };
            }, ids);
            await B.page.evaluate(() => { driveSync._lastUnresolved = 0; });
            const res = await T.pull(B.page, await T.syncFile(A.page));
            const onB = await B.page.evaluate(async ({ ids }) => {
                const m = (await db.teamMembers.toArray()).find(x => x.studentId === ids.studentIds[3] && x.teamId === null);
                const orphans = (await db.checkpointCompletions.toArray()).filter(c => [812, 813, 814].includes(c.checkpointId));
                const gone = (await db.students.toArray()).find(s => s.lastName === 'Gone');
                return { m, orphans: orphans.length, unresolved: driveSync._lastUnresolved, gone: gone && gone.deletedAt, count: await identity.unresolvedCount() };
            }, { ids });
            assert(res === 'applied' && onB.m && onB.m.teamId === null && onB.m._unresolved && onB.m._unresolved.teamId.device === 'PC' && onB.m._unresolved.teamId.id === made.tid, 'B: ' + JSON.stringify(onB));
            assert(onB.unresolved >= 1 && onB.count >= 1, 'not counted: ' + JSON.stringify(onB));
            assert(onB.orphans === 3, 'orphans collapsed on B: ' + onB.orphans);
            const nulls = () => B.page.evaluate(async sid => (await db.checkpointCompletions.toArray()).filter(c => c.studentId === sid && c.checkpointId === null && c._unresolved).length, ids.studentIds[1]);
            assert(await nulls() === 3, 'unresolved completions collapsed on B: ' + await nulls());
            // Replace All after the cutover (B from its own export) keeps them too: its de-duplication skips unresolved rows
            await T.reseed(B.page, await T.exportFile(B.page));
            assert(await nulls() === 3, 'Replace All collapsed unresolved completions: ' + await nulls());
            assert(onB.gone === '2026-11-25T14:00:00.000Z', 'the unknown tombstone was not stored');
            // Sync Now's line and the Data check say so
            await B.page.evaluate(async () => { await pages.settings.renderDataCheck(); });
            const dc = await B.page.evaluate(() => pages.settings._dataCheckText);
            assert(/Identity cutover: done/.test(dc) && /Unresolved references: [1-9]/.test(dc) && /Students sharing an anonId: 0/.test(dc) && /alerts: \d+ \[this device only\]/.test(dc), 'data check: ' + dc.slice(0, 600));
            // B edits that member row; A gets it back with its own raw team id, not null
            await B.page.evaluate(async ids => { const m = (await db.teamMembers.toArray()).find(x => x.studentId === ids.studentIds[3] && x.teamId === null); await db.teamMembers.update(m.id, { role: 'Fake role' }); }, ids);
            await T.pull(A.page, await T.syncFile(B.page));
            const onA = await A.page.evaluate(async mid => await db.teamMembers.get(mid), made.mid);
            assert(onA && onA.teamId === made.tid && !onA._unresolved && onA.role === 'Fake role', 'A did not get its own id back: ' + JSON.stringify(onA));
            // The orphans are still three on both, and de-duplication never touched them
            const n = await A.page.evaluate(async () => (await db.checkpointCompletions.toArray()).filter(c => [812, 813, 814].includes(c.checkpointId)).length);
            assert(n === 3, 'orphans collapsed on A: ' + n);
            // Sync Now shows the count on its line
            await B.page.evaluate(async () => {
                localStorage.setItem('drive-sync-enabled', 'true'); localStorage.setItem('drive-sync-password', 'test-sync-pass');
                localStorage.setItem('webhook_wildcat', 'https://script.google.com/macros/s/TEST/exec'); localStorage.setItem('webhook_token', 'test-token');
                localStorage.removeItem('last-drive-sync-remote-ts');
            });
            // A new row on A pointing at a record A has hard-deleted: B can't resolve it
            await A.page.evaluate(async ids => {
                const t2 = await db.teams.add({ name: 'Fake Doomed Team 2', classId: ids.classId, period: '1' });
                await db.teamMembers.add({ teamId: t2, studentId: ids.studentIds[2] });
                await db.teams.delete(t2);
            }, ids);
            const fileFromA = await T.syncFile(A.page);
            const enc = await B.page.evaluate(async f => secureStorage.encrypt(JSON.stringify(f), 'test-sync-pass'), fileFromA);
            B.stub.driveFiles.PC = { encryptedData: enc, deviceId: 'PC', timestamp: new Date().toISOString(), schemaVersion: 16 };
            await B.page.evaluate(async () => { await driveSyncNow(); });
            const line = await B.page.evaluate(() => localStorage.getItem('last-sync-now-result'));
            assert(/✅ Downloaded updates · \d+ references? to records this device doesn't have/.test(line), 'Sync Now line: ' + line);
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: 'P20 uid mode: settings, autoKeys and typed references move to the receiver\'s ids; a deletion is one-way unless restored later; rows without a uid are skipped and counted (3-24)',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const A = await openApp(browser, base);
            const ids = await seedFakeData(A.page);
            await T.cutover(A.page);
            const B = await openApp(browser, base);
            await T.asIPad(B.page);
            await T.reseed(B.page, await T.exportFile(A.page));
            // B makes extra classes first, so the next ids differ between the devices
            await B.page.evaluate(async classId => {
                for (let i = 0; i < 3; i++) await db.classes.add({ name: 'Fake Spare ' + i });
                for (let i = 0; i < 2; i++) await db.skills.add({ name: 'Fake Spare Skill ' + i, category: 'Fake' });
                for (let i = 0; i < 2; i++) await db.students.add({ firstName: 'Fake', lastName: 'Spare' + i, classId, status: 'active' });
                for (let i = 0; i < 2; i++) await db.activities.add({ name: 'Fake Spare Activity ' + i, classId });
            }, ids.classId);
            const a = await A.page.evaluate(async ids => {
                const cls = await db.classes.add({ name: 'Fake Class PC', color: '#123456' });
                const skill = await db.skills.add({ name: 'Fake Skill PC', category: 'Fake' });
                const s = await db.students.add({ firstName: 'Fake', lastName: 'Settings', classId: cls, status: 'active' });
                await db.settings.put({ key: 'mastery-mode-' + cls, value: 'current-best' });
                await db.settings.put({ key: 'mastery-config-' + cls, value: { alwaysOpenSkillIds: [skill] } });
                await db.settings.put({ key: 'mastery-opportunity-' + cls, value: { open: [skill], students: { [s]: { closed: [skill] } } } });
                const pym = (await db.settings.get('period-year-map')).value;
                await db.settings.put({ key: 'period-year-map', value: { ...pym, 7: String(cls) } });
                const act = await db.activities.add({ name: 'Fake Graded', classId: cls, skillsAssessed: [{ skillId: skill, levels: {} }] });
                await db.tasks.add({ description: 'Fake grading', type: 'auto', autoKey: 'grading-needed-' + act, linkedEntityType: 'activity', linkedEntityId: act });
                await db.settings.put({ key: 'dismissed-auto-tasks', value: ['grading-needed-' + act, 'low-inv-4242'] });
                await db.skillObservations.add({ studentId: s, skillId: skill, activityId: act, rating: 'Developing' });
                return { cls, skill, s, act };
            }, ids);
            // A row with no uid in the file (an old tab's) is skipped and counted
            const f = await T.syncFile(A.page);
            f.notes.push({ id: 5000, entityType: 'student', entityId: a.s, content: 'Fake old-tab note', createdAt: '2026-11-25T12:00:00.000Z' });
            const s = await B.page.evaluate(f => identity.merge(f, { mode: 'pull' }), f);
            assert(s.skippedNoUid === 1, 'no-uid row: ' + JSON.stringify(s));
            const onB = await B.page.evaluate(async () => {
                const cls = (await db.classes.toArray()).find(c => c.name === 'Fake Class PC');
                const skill = (await db.skills.toArray()).find(x => x.name === 'Fake Skill PC');
                const st = (await db.students.toArray()).find(x => x.lastName === 'Settings');
                const act = (await db.activities.toArray()).find(x => x.name === 'Fake Graded');
                const get = async k => (await db.settings.get(k) || {}).value;
                const task = (await db.tasks.toArray()).find(t => t.description === 'Fake grading');
                const obs = (await db.skillObservations.toArray()).find(o => o.rating === 'Developing');
                return { cls: cls.id, skill: skill.id, st: st.id, stClass: st.classId, act: act.id, actClass: act.classId, sa: act.skillsAssessed[0].skillId,
                    mode: await get('mastery-mode-' + cls.id), cfg: await get('mastery-config-' + cls.id), opp: await get('mastery-opportunity-' + cls.id),
                    pym7: (await get('period-year-map'))[7], dismissed: await get('dismissed-auto-tasks'), task: task && [task.autoKey, task.linkedEntityId],
                    obs: obs && [obs.studentId, obs.skillId, obs.activityId], oldTab: (await db.notes.toArray()).some(n => n.content === 'Fake old-tab note') };
            });
            assert(onB.cls !== a.cls && onB.skill !== a.skill && onB.st !== a.s && onB.act !== a.act, 'the ids did not differ, so the test proves nothing: ' + JSON.stringify({ a, onB }));
            assert(onB.stClass === onB.cls && onB.actClass === onB.cls && onB.sa === onB.skill, 'plain/nested refs: ' + JSON.stringify(onB));
            assert(onB.mode === 'current-best' && JSON.stringify(onB.cfg.alwaysOpenSkillIds) === JSON.stringify([onB.skill]), 'mastery settings: ' + JSON.stringify(onB));
            assert(JSON.stringify(onB.opp) === JSON.stringify({ open: [onB.skill], students: { [onB.st]: { closed: [onB.skill] } } }), 'opportunity setting: ' + JSON.stringify(onB.opp));
            assert(onB.pym7 === String(onB.cls), 'period-year-map: ' + onB.pym7);
            assert(JSON.stringify(onB.dismissed) === JSON.stringify(['grading-needed-' + onB.act]), 'dismissed-auto-tasks: ' + JSON.stringify(onB.dismissed));
            assert(onB.task[0] === 'grading-needed-' + onB.act && onB.task[1] === onB.act, 'task: ' + JSON.stringify(onB.task));
            assert(JSON.stringify(onB.obs) === JSON.stringify([onB.st, onB.skill, onB.act]) && !onB.oldTab, 'observation / old-tab note: ' + JSON.stringify(onB));
            // Deletion is one-way; a later restore wins
            await A.page.evaluate(async () => { const st = (await db.students.toArray()).find(x => x.lastName === 'Settings'); await db.students.update(st.id, { deletedAt: '2026-10-01T10:00:00.000Z', status: 'deleted' }); });
            await B.page.evaluate(async () => { const st = (await db.students.toArray()).find(x => x.lastName === 'Settings'); await db.students.update(st.id, { email: 'later-edit@example.test' }); });
            await T.pull(B.page, await T.syncFile(A.page));
            const del = await B.page.evaluate(async () => (await db.students.toArray()).find(x => x.lastName === 'Settings').deletedAt);
            assert(del === '2026-10-01T10:00:00.000Z', 'a deletion did not win over a later edit: ' + del);
            await B.page.evaluate(async () => { const st = (await db.students.toArray()).find(x => x.lastName === 'Settings'); await db.students.update(st.id, { deletedAt: null, status: 'active', restoredAt: new Date().toISOString() }); });
            await T.pull(A.page, await T.syncFile(B.page));
            const back = await A.page.evaluate(async () => (await db.students.toArray()).find(x => x.lastName === 'Settings'));
            assert(!back.deletedAt && back.restoredAt, 'a later restore did not win: ' + JSON.stringify({ d: back.deletedAt, r: back.restoredAt }));
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: 'P20 guards after the cutover: format 2 uploads (no activityLog or alerts, the /f2 epoch marker an old tab refuses); Sync Setup Only off; Merge by uid; restore across epochs refused before any snapshot; Replace All stores the plain epoch; a refused upload shows and offers the undo (3-24)',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const stub = new WebhookStub();
            const A = await openApp(browser, base, { stub });
            const ids = await seedFakeData(A.page);
            // A snapshot and an export from before the cutover (the rollback's W5 file)
            await A.page.evaluate(async () => { await autoBackup.saveSafety('Fake before cutover'); });
            await A.page.evaluate(async () => { await db.settings.put({ key: 'sync-epoch', value: { id: 'skills-draft3-2026-11', at: '2026-10-07T20:00:00.000Z' } }); });
            const preExport = await T.exportFile(A.page);
            await T.cutover(A.page);
            const epoch = await A.page.evaluate(() => localSyncEpoch());
            const f = await T.syncFile(A.page);
            const ep = f.settings.find(s => s.key === 'sync-epoch').value.id;
            assert(f.syncFormat === 2 && f.syncDevice === 'PC' && f.activityLog === undefined && f.alerts === undefined && ep === epoch + '/f2', 'format 2 file: ' + JSON.stringify({ fmt: f.syncFormat, dev: f.syncDevice, ep, log: !!f.activityLog }));
            // Code from before P20 (its syncEpochOf, verbatim) compares the whole string, so it refuses this file
            const oldTab = await A.page.evaluate(f => {
                function syncEpochOfBeforeP20(data) {
                    const rows = data && Array.isArray(data.settings) ? data.settings : [];
                    const row = rows.find(r => r && r.key === 'sync-epoch');
                    return (row && row.value && row.value.id) ? row.value.id : null;
                }
                return syncEpochOfBeforeP20(f);
            }, f);
            assert(oldTab !== epoch, 'an old tab would accept the file');
            const g = await A.page.evaluate(async f => {
                const out = {};
                out.epochOf = syncEpochOf(f);
                out.setup = await pages.settings._validateImport(f, 'setup');
                out.merge = await pages.settings._validateImport(f, 'merge');
                // Restore across epochs: refused, and no safety snapshot is taken
                const before = await backupDb.backups.count();
                const old = (await backupDb.backups.toArray()).find(b => /Fake before cutover/.test(b.label));
                window.__toasts = []; const t0 = ui.showToast; ui.showToast = (m, ...rest) => { window.__toasts.push(m); return t0.call(ui, m, ...rest); };
                await autoBackup.restore(old.id);
                out.restoreToast = window.__toasts.slice(-1)[0];
                out.backupsAfter = (await backupDb.backups.count()) - before;
                out.stillEpoch = await localSyncEpoch();
                return out;
            }, f);
            assert(g.epochOf === epoch && /switched off after the identity cutover/.test(g.setup || '') && g.merge === null, 'import rules: ' + JSON.stringify(g));
            assert(/from before the skills migration and this device is from after the identity cutover\. It can't be restored/.test(g.restoreToast || '') && g.backupsAfter === 0 && g.stillEpoch === epoch, 'restore: ' + JSON.stringify(g));
            // An upload sends syncFormat 2; a refusal (code sync-format-older) shows on the card; the undo only before the cutover
            await A.page.evaluate(async () => {
                localStorage.setItem('automations-enabled', 'true'); localStorage.setItem('drive-sync-enabled', 'true'); localStorage.setItem('drive-sync-password', 'test-sync-pass');
                localStorage.setItem('webhook_wildcat', 'https://script.google.com/macros/s/TEST/exec'); localStorage.setItem('webhook_token', 'test-token');
                driveSync._dirty = true; await driveSync.push();
            });
            const up = stub.callsFor('save_to_drive').slice(-1)[0];
            assert(up && up.body.syncFormat === 2 && up.body.formatReset === undefined, 'upload body: ' + JSON.stringify(up && { f: up.body.syncFormat }));
            // Replace All of the cutover export on a fresh device (the re-seed) stores the plain epoch
            const B = await openApp(browser, base, { stub });
            await T.asIPad(B.page);
            const exp = await T.exportFile(A.page);
            await T.reseed(B.page, exp);
            const rs = await B.page.evaluate(async () => ({ epoch: (await db.settings.get('sync-epoch')).value.id, students: await db.students.count(), uidMode: await identity.uidMode() }));
            assert(rs.epoch === epoch && rs.uidMode && rs.students === 4, 'Replace All: ' + JSON.stringify(rs));
            // The id-space token never leaves a device; the re-seeded device has its own
            const tokA = await A.page.evaluate(async () => (await db.settings.get('identity-space')).value);
            const tokB = await B.page.evaluate(async () => (await db.settings.get('identity-space') || {}).value);
            assert(!exp.settings.some(s => s.key === 'identity-space') && !f.settings.some(s => s.key === 'identity-space') && /^[0-9a-z]{8}$/.test(tokB || '') && tokA !== tokB, 'tokens: ' + JSON.stringify({ tokA, tokB }));
            // A refused upload (the webhook guard) shows on B's sync card; the undo is offered only before the cutover
            stub.reply('save_to_drive', { status: 'error', code: 'sync-format-older', message: "This device's ShopFlow is older than the Drive copy. Close and reopen ShopFlow to update, then sync again." });
            const ui1 = await B.page.evaluate(async () => {
                localStorage.setItem('drive-sync-enabled', 'false'); localStorage.setItem('drive-sync-password', 'test-sync-pass');
                localStorage.setItem('webhook_wildcat', 'https://script.google.com/macros/s/TEST/exec'); localStorage.setItem('webhook_token', 'test-token');
                await router.navigate('settings');
                const r1 = await driveSyncUploadOnly();
                const shown = document.getElementById('drive-sync-format-refused').textContent;
                const undoInUidMode = await driveSyncUploadOnly({ formatReset: true });
                return { r1, shown, undoInUidMode };
            });
            assert(ui1.r1 === 'failed' && /Upload refused .*older than the Drive copy/.test(ui1.shown) && ui1.undoInUidMode === 'refused', 'refusal: ' + JSON.stringify(ui1));
            // The undo button stays hidden in uid mode, even with a refusal on record
            const hiddenInUid = await B.page.evaluate(async () => { driveSync.updateSyncStatusUI(); await new Promise(r => setTimeout(r, 200)); return document.getElementById('drive-upload-undo-btn').style.display; });
            assert(hiddenInUid === 'none', 'the undo button shows in uid mode');
            // Back before the cutover (the rollback: Replace All from the W5 export): the undo appears and sends formatReset after UNDO
            await T.reseed(B.page, preExport);
            const ui2 = await B.page.evaluate(async () => {
                driveSync.updateSyncStatusUI();
                await new Promise(r => setTimeout(r, 200));
                const btn = document.getElementById('drive-upload-undo-btn').style.display;
                window.prompt = () => 'nope';
                const wrong = await driveSyncUploadOnly({ formatReset: true });
                window.prompt = () => 'UNDO';
                return { btn, wrong, epoch: await localSyncEpoch() };
            });
            assert(ui2.btn === '' && ui2.wrong === 'refused' && ui2.epoch === 'skills-draft3-2026-11', 'undo offer: ' + JSON.stringify(ui2));
            stub.reply('save_to_drive', { status: 'success', updated: true });
            const undone = await B.page.evaluate(async () => { const r = await driveSyncUploadOnly({ formatReset: true }); return { r, line: localStorage.getItem('last-upload-only-result'), flag: localStorage.getItem('drive-sync-format-refused') }; });
            const last = stub.callsFor('save_to_drive').slice(-1)[0];
            assert(undone.r === 'uploaded' && /cutover undone/.test(undone.line) && !undone.flag && last.body.formatReset === true && last.body.syncFormat === undefined, 'undo: ' + JSON.stringify({ undone, body: last && { r: last.body.formatReset, f: last.body.syncFormat } }));
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: 'P20 uid mode: an unresolved marker from before a Replace All is never restored (the ids then mean other records); every registry field round-trips to the right record and back (3-24)',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const A = await openApp(browser, base);
            const ids = await seedFakeData(A.page);
            await T.cutover(A.page);
            const B = await openApp(browser, base);
            await T.asIPad(B.page);
            await T.reseed(B.page, await T.exportFile(A.page));
            // ── Review finding 1: B's team is hard-deleted after A sees a member of it; A then reuses that id;
            //    B is re-seeded from A; the old marker must not attach the member to A's other team ──
            const bt = await B.page.evaluate(async ids => {
                const t = await db.teams.add({ name: 'Fake iPad Team', classId: ids.classId, period: '1' });
                await db.teamMembers.add({ teamId: t, studentId: ids.studentIds[3], createdAt: '2026-11-25T12:00:00.000Z' });
                await db.teams.delete(t);
                return t;
            }, ids);
            await T.pull(A.page, await T.syncFile(B.page));
            const reused = await A.page.evaluate(async bt => {
                let id;
                do { id = await db.teams.add({ name: 'Fake Other Team', classId: 1, period: '1' }); } while (id < bt);
                return id === bt;
            }, bt);
            assert(reused, 'A could not reuse the id, so the test proves nothing');
            await T.reseed(B.page, await T.exportFile(A.page));
            await A.page.evaluate(async sid => { const m = (await db.teamMembers.toArray()).find(x => x.studentId === sid && x.teamId === null); await db.teamMembers.update(m.id, { role: 'Fake edited' }); }, ids.studentIds[3]);
            await T.pull(B.page, await T.syncFile(A.page));
            const mB = await B.page.evaluate(async sid => (await db.teamMembers.toArray()).find(x => x.studentId === sid && x.role === 'Fake edited'), ids.studentIds[3]);
            assert(mB && mB.teamId === null && mB._unresolved && mB._unresolved.teamId, 'the stale marker attached the member to a team: ' + JSON.stringify(mB));

            // ── Every registry field, on A, pointing at A's records; B's ids are offset so none coincide ──
            await B.page.evaluate(async () => {
                for (const t of ['classes', 'students', 'teams', 'activities', 'checkpoints', 'skills', 'inventory', 'standards', 'skillLevels', 'checkouts', 'assignmentTypes'])
                    for (let i = 0; i < 4; i++) await db.table(t).add({ name: 'Fake Spare ' + t + i, title: 'Fake Spare', lastName: 'Spare' });
            });
            const made = await A.page.evaluate(async () => {
                const add = (t, r) => db.table(t).add({ ...r, fakeRT: 1 });
                const cls = await add('classes', { name: 'Fake RT Class' });
                const at = await add('assignmentTypes', { classId: cls, name: 'Fake RT Type' });
                const st = await add('students', { firstName: 'Fake', lastName: 'RT', classId: cls, status: 'active' });
                const tm = await add('teams', { name: 'Fake RT Team', classId: cls });
                const sk = await add('skills', { name: 'Fake RT Skill', category: 'Fake' });
                const sk2 = await add('skills', { name: 'Fake RT Skill 2', category: 'Fake', mergedInto: sk, migration: { mergedFrom: [sk] } });
                const inv = await add('inventory', { name: 'Fake RT Tool' });
                const std = await add('standards', { name: 'Fake RT Standard' });
                const act = await add('activities', { name: 'Fake RT Activity', classId: cls, assignmentTypeId: at,
                    skillsAssessed: [{ skillId: sk, levels: {}, mergedFrom: [{ skillId: sk2, skillName: 'x' }] }],
                    certificationsRequired: [{ name: 'Fake', toolId: inv }], certificationsAvailable: [{ name: 'Fake', toolId: inv }] });
                const cp = await add('checkpoints', { activityId: act, number: 1, title: 'Fake RT CP', skillsAssessable: [sk, sk2], certificationDemos: [inv],
                    skillLevels: [{ skillId: sk, skillName: 'Fake RT Skill', levels: { Beginning: 'Fake RT line' } }, { skillId: sk2, skillName: 'x', levels: { Advanced: 'Fake RT line 2' } }] });
                const lv0 = await add('skillLevels', { studentId: st, skillId: sk2, level: 'Beginning' });
                const lv = await add('skillLevels', { studentId: st, skillId: sk, level: 'Developing', demonstratedIn: act, mergedInto: sk2,
                    migration: { fromSkillIds: [sk, sk2], carriedFromSkillId: sk2, carriedFromLevelId: lv0 } });
                const co = await add('checkouts', { itemId: inv, studentId: st });
                await add('enrollments', { studentId: st, classId: cls, period: '9', schoolYear: '2026-2027' });
                await add('teamMembers', { teamId: tm, studentId: st });
                await add('teamHistory', { teamId: tm, studentId: st, action: 'joined', timestamp: '2026-11-25T12:00:00.000Z' });
                await add('attendance', { studentId: String(st), date: '2026-11-25', period: '9', status: 'present' });
                await add('checkpointCompletions', { checkpointId: cp, studentId: st, completed: true });
                await add('stationCheckouts', { teamId: tm, date: '2026-11-25', period: '9' });
                await add('submissions', { activityId: act, studentId: st, status: 'submitted', skillScores: { [sk]: 3 } });
                await add('skillObservations', { studentId: st, skillId: sk, activityId: act, checkpointId: cp, premigrationSkillId: sk2, migration: { fromSkillId: sk2, fromLevelId: lv } });
                await add('certifications', { studentId: st, toolId: inv, activityId: act, checkpointId: cp });
                await add('wildcatSchedule', { studentId: st, targetDate: '2026-11-26', status: 'pending' });
                await add('activityStandards', { activityId: act, standardId: std });
                await add('activitySkills', { activityId: act, skillId: sk, mergedInto: sk2, premigrationSkillId: sk2 });
                for (const [type, id] of [['student', st], ['activity', act], ['team', tm], ['email-log', st], ['checkpoint-observation', st], ['classroom-push-log', act], ['feedback-log', st]])
                    await add('notes', { entityType: type, entityId: id, content: 'Fake RT ' + type, ...(type === 'checkpoint-observation' ? { activityId: act, checkpointId: cp } : {}), ...(type === 'feedback-log' ? { activityId: act } : {}) });
                for (const [type, id] of [['student', st], ['team', tm], ['inventory', inv], ['activity', act]])
                    await add('tasks', { description: 'Fake RT ' + type, linkedEntityType: type, linkedEntityId: id });
                for (const k of ['absence-followup-' + st, 'low-inv-' + inv, 'overdue-co-' + co, 'grading-needed-' + act])
                    await add('tasks', { description: 'Fake RT key', type: 'auto', autoKey: k });
                return { cls };
            });
            // The fields each row's references resolve to, as uids, by row uid (the same on both devices if translation is right)
            const resolved = page => page.evaluate(async () => {
                const rows = {}; for (const t of db.tables) if (identity.carriesUid(t.name)) rows[t.name] = await t.toArray();
                const maps = identity.mapsFromRows(rows);
                const out = {}; const covered = new Set();
                for (const [t, list] of Object.entries(rows)) {
                    if (identity.LOCAL_IN_UID_MODE.includes(t)) continue;
                    for (const r of list) {
                        if (!r.fakeRT) continue;
                        const o = {};
                        for (const s of identity.slots(t, r)) {
                            const v = s.get();
                            o[s.key ? s.path.replace(/\.[^.]*$/, '.{}') : s.path] = v === null || v === undefined ? null : ((maps.idToUid[s.target] || new Map()).get(String(v)) || ('unresolved:' + v));
                            covered.add(t + '.' + s.path.replace(/\.\d+(?=\.|$)/g, '.[]').replace(/^skillScores\..*$/, 'skillScores.{}'));
                        }
                        const ks = identity.KEYS[t];
                        if (ks && r[ks.field]) {
                            for (const [re, targets] of ks.patterns) { const m = re.exec(r[ks.field]); if (m) { o[ks.field] = m.slice(1).map((id, i) => maps.idToUid[targets[i]].get(String(id)) || 'unresolved'); covered.add(t + '.' + ks.field + ':' + re.source); } }
                        }
                        out[t + ':' + r.uid] = o;
                    }
                }
                return { out, covered: [...covered].sort() };
            });
            const onA = await resolved(A.page);
            await T.pull(B.page, await T.syncFile(A.page));
            const onB = await resolved(B.page);
            for (const k of Object.keys(onA.out)) assert(JSON.stringify(onA.out[k]) === JSON.stringify(onB.out[k]), `${k}: A ${JSON.stringify(onA.out[k])} B ${JSON.stringify(onB.out[k])}`);
            assert(!JSON.stringify(onB.out).includes('unresolved'), 'an RT reference did not resolve on B');
            // i422: the RT checkpoint's own level lines name the same skills (by uid) on both devices
            const cpLineSkills = page => page.evaluate(async () => {
                const uidOf = new Map((await db.skills.toArray()).map(k => [k.id, k.uid]));
                const cp = (await db.checkpoints.toArray()).find(c => c.fakeRT);
                return cp ? (cp.skillLevels || []).map(e => (uidOf.get(e.skillId) || 'none:' + e.skillId) + '=' + Object.values(e.levels).join('')) : null;
            });
            const linesA = await cpLineSkills(A.page), linesB = await cpLineSkills(B.page);
            assert(linesA && linesA.length === 2 && JSON.stringify(linesA) === JSON.stringify(linesB), 'checkpoint level lines by skill uid: A ' + JSON.stringify(linesA) + ' B ' + JSON.stringify(linesB));
            // Every registry entry is exercised
            const expected = await A.page.evaluate(() => {
                const e = [];
                for (const [t, fields] of Object.entries(identity.REFS)) for (const f of Object.keys(fields)) e.push(t + '.' + f);
                for (const [t, ty] of Object.entries(identity.TYPED)) if (!identity.LOCAL_IN_UID_MODE.includes(t)) e.push(t + '.' + ty.idField);
                for (const [t, specs] of Object.entries(identity.NESTED)) for (const [spec] of specs) e.push(t + '.' + spec);
                for (const p of identity.KEYS.tasks.patterns) e.push('tasks.autoKey:' + p[0].source);
                return e;
            });
            const missing = expected.filter(x => !onA.covered.includes(x));
            assert(missing.length === 0, 'registry entries not exercised: ' + missing.join(', '));
            // Every note and task type is exercised
            const typesSeen = await B.page.evaluate(async () => ({ notes: [...new Set((await db.notes.toArray()).filter(n => /^Fake RT/.test(n.content || '')).map(n => n.entityType))].length, tasks: [...new Set((await db.tasks.toArray()).filter(t => /^Fake RT/.test(t.description) && t.linkedEntityType).map(t => t.linkedEntityType))].length }));
            assert(typesSeen.notes === 7 && typesSeen.tasks === 4, 'types: ' + JSON.stringify(typesSeen));
            // And back: B touches every RT row; A's rows come back with A's own original values
            const rawA = page => page.evaluate(async () => { const o = {}; for (const t of db.tables) if (identity.carriesUid(t.name)) for (const r of await t.toArray()) { const c = { ...r }; delete c.updatedAt; delete c.fakeTouch; o[t.name + ':' + r.uid] = c; } return o; });
            const before = await rawA(A.page);
            await new Promise(r => setTimeout(r, 20));
            await B.page.evaluate(async keys => {
                for (const k of keys) { const [t, uid] = k.split(':'); const r = await db.table(t).where('uid').equals(uid).first(); if (r) await db.table(t).update(r.id, { fakeTouch: 1 }); }
            }, Object.keys(onA.out));
            await T.pull(A.page, await T.syncFile(B.page));
            const after = await rawA(A.page);
            for (const k of Object.keys(onA.out)) assert(JSON.stringify(before[k]) === JSON.stringify(after[k]), `${k} changed on its way back: ${JSON.stringify(before[k])} → ${JSON.stringify(after[k])}`);
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: 'P20 uid mode: a reference to a level that lost to the other device\'s (survivorOf) points at the survivor on both; Merge import and its preview work by uid (3-24)',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const A = await openApp(browser, base);
            const ids = await seedFakeData(A.page);
            const sk = await A.page.evaluate(async () => db.skills.add({ name: 'Fake Survivor Skill', category: 'Fake' }));
            await T.cutover(A.page);
            const B = await openApp(browser, base);
            await T.asIPad(B.page);
            await T.reseed(B.page, await T.exportFile(A.page));
            // The same student's level on the same skill, made on each device; each device has an observation pointing at its own
            const mk = (page, level, at, rating) => page.evaluate(async ({ sid, sk, level, at, rating }) => {
                const lv = await db.skillLevels.add({ studentId: sid, skillId: sk, level, createdAt: at, updatedAt: at });
                await db.skillObservations.add({ studentId: sid, skillId: sk, rating, createdAt: at, migration: { fromSkillId: sk, fromLevelId: lv } });
            }, { sid: ids.studentIds[0], sk, level, at, rating });
            await mk(A.page, 'Beginning', '2026-11-25T12:00:00.000Z', 'Fake A');
            await mk(B.page, 'Proficient', '2026-11-25T12:30:00.000Z', 'Fake B');   // newer: B's level survives
            await T.pull(A.page, await T.syncFile(B.page));
            await T.pull(B.page, await T.syncFile(A.page));
            const look = page => page.evaluate(async ({ sid, sk }) => {
                const lv = (await db.skillLevels.toArray()).filter(l => l.studentId === sid && l.skillId === sk);
                const obs = (await db.skillObservations.toArray()).filter(o => /^Fake [AB]$/.test(o.rating));
                return { levels: lv.map(l => l.level), uid: lv[0] && lv[0].uid, obs: obs.map(o => o.rating + '→' + ((lv.find(l => l.id === o.migration.fromLevelId) || {}).level || 'none:' + o.migration.fromLevelId)).sort() };
            }, { sid: ids.studentIds[0], sk });
            const la = await look(A.page), lb = await look(B.page);
            assert(JSON.stringify(la.levels) === '["Proficient"]' && la.uid === lb.uid && JSON.stringify(lb.levels) === '["Proficient"]', 'levels: ' + JSON.stringify({ la, lb }));
            assert(JSON.stringify(la.obs) === JSON.stringify(['Fake A→Proficient', 'Fake B→Proficient']) && JSON.stringify(lb.obs) === JSON.stringify(la.obs), 'observations: ' + JSON.stringify({ la, lb }));
            // Merge import (Import JSON → Merge) in uid mode: the other device's export, by uid
            await B.page.evaluate(async classId => { await db.students.add({ firstName: 'Fake', lastName: 'MergeMe', classId, status: 'active' }); }, ids.classId);
            const exp = await T.exportFile(B.page);
            await A.page.evaluate(async classId => { await db.students.add({ firstName: 'Fake', lastName: 'StaysHere', classId, status: 'active' }); }, ids.classId);
            // The preview counts by uid: 1 new student from the file, 1 only here
            await A.page.evaluate(() => router.navigate('settings'));
            await A.page.setInputFiles('#import-file-input', tempJson('p20-merge', exp));
            await A.page.waitForSelector('#import-merge-btn', { state: 'visible' });
            const prev = await A.page.evaluate(() => document.getElementById('import-preview-body').innerText);
            assert(/students\s+1\s+—\s+1/.test(prev.replace(/\t/g, ' ')), 'preview: ' + prev.slice(0, 600));
            assert(/File:\s*after the identity cutover · This device:\s*after the identity cutover/.test(prev), 'preview epoch line: ' + prev.slice(-600));
            await A.page.evaluate(async () => {
                const st = window.setTimeout;
                window.setTimeout = (fn, ms, ...a) => (ms === 1200 && /reload/.test(String(fn))) ? 0 : st(fn, ms, ...a);
                await pages.settings.executeImport('merge');
                window.setTimeout = st;
            });
            const names = await A.page.evaluate(async () => (await db.students.toArray()).map(s => s.lastName).filter(n => /MergeMe|StaysHere/.test(n)).sort());
            assert(JSON.stringify(names) === '["MergeMe","StaysHere"]', 'merge import: ' + JSON.stringify(names));
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: 'contract import: a re-import keeps checkpoint target dates the guide leaves out; dates in the guide, even empty, are written (Release 9, i315)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                const imp = async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); };
                const warn = () => [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent);
                const dates = async id => (await db.checkpoints.where('activityId').equals(id).toArray()).sort((x, y) => x.number - y.number).map(c => c.suggestedDate);
                const ids = async id => (await db.checkpoints.where('activityId').equals(id).toArray()).sort((x, y) => x.number - y.number).map(c => c.id);
                router.navigate('settings');
                const cps = (extra = [{}, {}]) => [{ number: 1, title: 'Plan', ...extra[0] }, { number: 2, title: 'Build', ...extra[1] }];
                await imp({ contractCode: 'E9-FAKE-R9D', checkpoints: cps() });
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-R9D');
                const first = await dates(act.id);
                const idsBefore = await ids(act.id);
                // Dates set the way Full Edit sets them
                const list = await db.checkpoints.where('activityId').equals(act.id).toArray();
                for (const c of list) await db.checkpoints.update(c.id, { suggestedDate: c.number === 1 ? '2026-11-03' : '2026-11-10' });
                await imp({ contractCode: 'E9-FAKE-R9D', checkpoints: cps([{ description: 'Plan v2' }, { description: 'Build v2' }]) });
                const kept = await dates(act.id); const w1 = warn();
                const descs = (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((x, y) => x.number - y.number).map(c => c.description);
                await imp({ contractCode: 'E9-FAKE-R9D', checkpoints: cps([{ suggestedDate: '2026-12-01' }, { suggestedDate: '2026-12-08' }]) });
                const guideWins = await dates(act.id);
                await imp({ contractCode: 'E9-FAKE-R9D', checkpoints: cps([{ suggestedDate: '' }, {}]) });
                const emptyWritten = await dates(act.id);
                return { first, kept, w1, descs, guideWins, emptyWritten, idsSame: JSON.stringify(idsBefore) === JSON.stringify(await ids(act.id)) };
            });
            assert(JSON.stringify(r.first) === JSON.stringify([null, null]), 'a new guide with no dates did not start empty: ' + JSON.stringify(r.first));
            assert(JSON.stringify(r.kept) === JSON.stringify(['2026-11-03', '2026-11-10']), 'a re-import without suggestedDate blanked the dates set in the app: ' + JSON.stringify(r.kept));
            assert(JSON.stringify(r.descs) === JSON.stringify(['Plan v2', 'Build v2']), 'the rest of the checkpoint was not updated: ' + JSON.stringify(r.descs));
            assert(JSON.stringify(r.guideWins) === JSON.stringify(['2026-12-01', '2026-12-08']), 'the guide\'s dates did not win: ' + JSON.stringify(r.guideWins));
            assert(JSON.stringify(r.emptyWritten) === JSON.stringify([null, '2026-12-08']), 'an empty suggestedDate was not written as empty, or an absent one was not kept: ' + JSON.stringify(r.emptyWritten));
            assert(r.idsSame, 'checkpoint ids changed');
            assert(r.w1.length === 0, 'unexpected warnings: ' + JSON.stringify(r.w1));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i375: a re-import fills blank target dates from the guide\'s END OF DAY plan, in school days from the start date, skipping a weekend and a no-school day',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-11-04T09:00:00-05:00' });   // Wed 4 Nov: the plan's dates are still ahead
            await seedFakeData(page);
            const r = await i375Run(page, i375Guide(), async () => {
                const { act, imp, dates, fresh } = window.__i375;
                // Thu 5 Nov start; Fri 6 Nov is a delay (still a school day); Mon 9 Nov has no school
                await db.settings.put({ key: 'non-instructional-days', value: [
                    { start: '2026-11-06', type: 'delay-2hr', label: 'Fake delay' },
                    { start: '2026-11-09', type: 'no-school', label: 'Fake day off' }] });
                await db.activities.update(act.id, { startDate: '2026-11-05', endDate: '2026-11-20' });
                await imp(fresh());
                return { filled: await dates() };
            });
            assert(JSON.stringify(r.first) === JSON.stringify([null, null, null, null]), 'a first import (no start date set yet) filled dates: ' + JSON.stringify(r.first));
            assert(r.toasts[0].includes('set the start date'), 'the first import did not say how to get the dates filled: ' + r.toasts[0]);
            // Day 1 = the start date (Thu 5), day 2 = Fri 6, day 3 = Tue 10 (weekend and Mon 9 skipped), day 4 = Wed 11
            assert(JSON.stringify(r.filled) === JSON.stringify(['2026-11-05', '2026-11-10', '2026-11-11', null]), 'target dates from the day plan: ' + JSON.stringify(r.filled));
            assert(/3 target dates filled from the day plan/.test(r.toasts[1]) && /1 checkpoint with no day in the plan \(left blank\)/.test(r.toasts[1]), 'import summary: ' + r.toasts[1]);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i375: a target date set by hand, or by the guide, is kept on import and re-import; only blanks are filled',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-11-04T09:00:00-05:00' });   // Wed 4 Nov: the plan's dates are still ahead
            await seedFakeData(page);
            const r = await i375Run(page, i375Guide(), async () => {
                const { act, imp, dates, fresh } = window.__i375;
                await db.activities.update(act.id, { startDate: '2026-11-05', endDate: '2026-11-20' });
                const list = await db.checkpoints.where('activityId').equals(act.id).toArray();
                await db.checkpoints.update(list.find(c => c.number === 2).id, { suggestedDate: '2026-11-18' });   // set in Full Edit
                const g = fresh();
                g.checkpoints[2].suggestedDate = '2026-11-19';   // the guide's own date
                await imp(g);
                const once = await dates();
                await imp(fresh());   // again, the guide leaving the dates out
                const twice = await dates();
                const g2 = fresh();
                g2.checkpoints[1].suggestedDate = '';   // the guide clears checkpoint 2 (#35): stays cleared
                await imp(g2);
                return { once, twice, cleared: await dates() };
            });
            // No calendar entries: day 1 Thu 5, day 2 Fri 6, day 3 Mon 9, day 4 Tue 10
            assert(JSON.stringify(r.once) === JSON.stringify(['2026-11-05', '2026-11-18', '2026-11-19', null]), 'first re-import: ' + JSON.stringify(r.once));
            assert(JSON.stringify(r.twice) === JSON.stringify(['2026-11-05', '2026-11-18', '2026-11-19', null]), 'second re-import changed dates: ' + JSON.stringify(r.twice));
            assert(JSON.stringify(r.cleared) === JSON.stringify(['2026-11-05', null, '2026-11-19', null]), 'a date the guide clears was refilled, or another date changed: ' + JSON.stringify(r.cleared));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i375: an assignment with no start date gets no target dates from the day plan',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-11-04T09:00:00-05:00' });   // Wed 4 Nov: the plan's dates are still ahead
            await seedFakeData(page);
            const r = await i375Run(page, i375Guide(), async () => {
                const { act, imp, dates, fresh } = window.__i375;
                await db.activities.update(act.id, { startDate: null });
                await imp(fresh());
                return { after: await dates() };
            });
            assert(JSON.stringify(r.after) === JSON.stringify([null, null, null, null]), 'dates filled with no start date: ' + JSON.stringify(r.after));
            assert(r.toasts[1].includes('set the start date') && !/filled from the day plan/.test(r.toasts[1]), 'import summary: ' + r.toasts[1]);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i375: a checkpoint step after the last END OF DAY is on one more day; a checkpoint with no checkpoint step is left blank, counted and named in the import summary',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-11-04T09:00:00-05:00' });   // Wed 4 Nov: the plan's dates are still ahead
            await seedFakeData(page);
            const g = i375Guide();
            g.instructionSteps.push({ title: 'Fake present', body: 'Fake body' }, { title: 'Fake present check', kind: 'checkpoint', body: 'Fake body' });
            g.checkpoints.push({ number: 5, title: 'Fake Extra' });
            const r = await i375Run(page, g, async () => {
                const { act, imp, dates, fresh } = window.__i375;
                await db.activities.update(act.id, { startDate: '2026-11-05' });
                await imp(fresh());
                return { after: await dates(), warn: [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent) };
            });
            // Day 1 Thu 5, day 3 Mon 9, day 4 Tue 10, day 5 (after the last END OF DAY) Wed 11
            assert(JSON.stringify(r.after) === JSON.stringify(['2026-11-05', '2026-11-09', '2026-11-10', '2026-11-11', null]), 'dates: ' + JSON.stringify(r.after));
            assert(/4 target dates filled from the day plan/.test(r.toasts[1]) && /1 checkpoint with no day in the plan \(left blank\)/.test(r.toasts[1]), 'import summary: ' + r.toasts[1]);
            assert(r.warn.some(w => w.startsWith('Checkpoint 5:')), 'warnings: ' + JSON.stringify(r.warn));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i375: a re-import that leaves instructionSteps out uses the stored day plan; steps with no endOfDay fill nothing and say nothing',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-11-04T09:00:00-05:00' });   // Wed 4 Nov: the plan's dates are still ahead
            await seedFakeData(page);
            const r = await i375Run(page, i375Guide(), async () => {
                const { act, imp, dates, fresh } = window.__i375;
                await db.activities.update(act.id, { startDate: '2026-11-05' });
                const g = fresh();
                delete g.instructionSteps;
                await imp(g);
                const stored = await dates();
                const flat = fresh();
                flat.contractCode = 'E9-FAKE-375B';
                flat.instructionSteps = flat.instructionSteps.map(st => ({ ...st, kind: st.kind === 'checkpoint' ? 'checkpoint' : undefined }));
                await imp(flat);
                const act2 = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-375B');
                await db.activities.update(act2.id, { startDate: '2026-11-05' });
                await imp(flat);
                const flatDates = (await db.checkpoints.where('activityId').equals(act2.id).toArray()).map(c => c.suggestedDate || null);
                return { stored, flatDates };
            });
            assert(JSON.stringify(r.stored) === JSON.stringify(['2026-11-05', '2026-11-09', '2026-11-10', null]), 'stored plan: ' + JSON.stringify(r.stored));
            assert(r.flatDates.every(d => d === null), 'a plan with no endOfDay filled dates: ' + JSON.stringify(r.flatDates));
            assert(!/day plan|start date/.test(r.toasts[2] + r.toasts[3]), 'a guide with no day plan mentioned one: ' + r.toasts.slice(2).join(' | '));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i375: a re-import of a contract already under way leaves blank a checkpoint whose date has passed or that has a completion, and says so',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-11-04T09:00:00-05:00' });   // Wed 4 Nov
            await seedFakeData(page);
            const r = await i375Run(page, i375Guide(), async () => {
                const { act, imp, dates, fresh } = window.__i375;
                // Started Mon 2 Nov: CP 1 (day 1) = Mon 2 (passed), CP 2 (day 3) = Wed 4 (today, but already ticked), CP 3 (day 4) = Thu 5
                await db.activities.update(act.id, { startDate: '2026-11-02', endDate: '2026-11-20' });
                const cps = (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((x, y) => x.number - y.number);
                const sid = (await db.students.toArray())[0].id;
                const now = new Date().toISOString();
                await db.checkpointCompletions.add({ checkpointId: cps[1].id, studentId: sid, completed: true, completedAt: now, createdAt: now, updatedAt: now });
                await imp(fresh());
                const completions = await db.checkpointCompletions.where('checkpointId').equals(cps[1].id).count();
                return { after: await dates(), completions };
            });
            assert(JSON.stringify(r.after) === JSON.stringify([null, null, '2026-11-05', null]), 'a passed or ticked checkpoint got a date: ' + JSON.stringify(r.after));
            assert(/1 target date filled from the day plan \(CP 3 → Nov 5\)/.test(r.toasts[1]), 'import summary (filled): ' + r.toasts[1]);
            assert(/2 checkpoints left blank: contract already under way/.test(r.toasts[1]), 'import summary (under way): ' + r.toasts[1]);
            assert(r.completions === 1, 'the completion was changed: ' + r.completions);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i375: the import summary lists each filled date, and warns when one falls after the assignment\'s end date',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-11-04T09:00:00-05:00' });   // Wed 4 Nov
            await seedFakeData(page);
            const r = await i375Run(page, i375Guide(), async () => {
                const { act, imp, dates, fresh } = window.__i375;
                // Thu 5 to Mon 9 Nov; the plan's day 4 is Tue 10, after the end date
                await db.activities.update(act.id, { startDate: '2026-11-05', endDate: '2026-11-09' });
                await imp(fresh());
                return { after: await dates(), warn: [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent) };
            });
            assert(JSON.stringify(r.after) === JSON.stringify(['2026-11-05', '2026-11-09', '2026-11-10', null]), 'dates: ' + JSON.stringify(r.after));
            assert(r.toasts[1].includes('3 target dates filled from the day plan (CP 1 → Nov 5, CP 2 → Nov 9, CP 3 → Nov 10)'), 'import summary: ' + r.toasts[1]);
            const late = r.warn.filter(w => /after the assignment's end date/.test(w));
            assert(late.length === 1 && late[0].startsWith('CP 3 → Nov 10 is after the assignment\'s end date (Nov 9).'), 'end-date warning: ' + JSON.stringify(r.warn));
            assert(!/under way/.test(r.toasts[1]), 'nothing was under way: ' + r.toasts[1]);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'dashboard: an overridden day is not auto-cancelled: her manual schedule wins over a calendar delay for Wildcat sign-ups (s380)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const { studentIds } = await seedFakeData(page);
            // Today is a 2-hour delay on the calendar; one fake student is signed up for Wildcat today.
            // runCase sets (or clears) her manual override, runs the dashboard's Wildcat pass, and
            // returns the sign-up's status and whether its Wildcat attendance row exists.
            const runCase = override => page.evaluate(async ({ sid, override }) => {
                const today = getTodayString();
                const y = new Date(); y.setDate(y.getDate() - 1);
                await db.settings.put({ key: 'non-instructional-days', value: [{ start: today, type: 'delay-2hr', label: 'Fake delay' }] });
                await db.wildcatSchedule.clear();
                await db.attendance.clear();
                const id = await db.wildcatSchedule.add({ studentId: sid, targetDate: today, status: 'pending', createdAt: new Date().toISOString() });
                if (override === null) localStorage.removeItem('schedule-override');
                else localStorage.setItem('schedule-override', JSON.stringify({ date: override.yesterday ? formatDateString(y) : today, schedule: override.schedule }));
                await pages.dashboard.processWildcatSchedule();
                const row = await db.wildcatSchedule.get(id);
                const att = await db.attendance.where('[studentId+date+period]').equals([String(sid), today, 'wildcat']).first();
                return { detected: await pages.dashboard.autoDetectSchedule(), status: row.status, att: att ? att.status : null };
            }, { sid: studentIds[0], override });

            // Control: no override, so the calendar's delay cancels the sign-up (proves the setup)
            const none = await runCase(null);
            assert(none.detected === '2-hour-delay', 'the fake calendar delay was not detected: ' + none.detected);
            assert(none.status === 'cancelled', 'with no override the delay day did not cancel the sign-up: ' + none.status);

            // She set today's schedule to Normal by hand: the sign-up is kept and its attendance row made
            const normal = await runCase({ schedule: 'normal' });
            assert(normal.status !== 'cancelled', 'her manual Normal schedule was undone: the Wildcat sign-up was auto-cancelled (' + normal.status + ')');
            assert(normal.status === 'attendance-created' && normal.att === 'unmarked', 'the overridden day did not run as a normal Wildcat day: ' + JSON.stringify(normal));

            // An override she left from yesterday does not count; neither does one to another no-Wildcat schedule
            const old = await runCase({ schedule: 'normal', yesterday: true });
            assert(old.status === 'cancelled', 'an override from yesterday stopped today\'s cancel: ' + old.status);
            const early = await runCase({ schedule: 'early-dismissal' });
            assert(early.status === 'cancelled', 'a manual early dismissal on a delay day kept the sign-up: ' + early.status);

            assert(errors.length === 0, 'page errors: ' + errors.join(' | '));
            await context.close();
        }
    },
    {
        name: 'dashboard: timers stop stacking: 10 dashboard renders leave 1 period timer (s380)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            // Count live intervals from the first script on: wrap setInterval/clearInterval before the app loads
            await context.addInitScript(() => {
                const live = new Map();
                const set = window.setInterval.bind(window), clear = window.clearInterval.bind(window);
                window.setInterval = (fn, ms, ...a) => { const id = set(fn, ms, ...a); live.set(id, String(fn)); return id; };
                window.clearInterval = id => { live.delete(id); return clear(id); };
                window.__s380Live = () => [...live.values()];
            });
            await page.reload(); await waitForStartup(page);
            await seedFakeData(page);
            const count = () => page.evaluate(() => {
                const all = window.__s380Live();
                return { total: all.length, period: all.filter(src => /updateCurrentPeriod/.test(src)).length };
            });
            await page.evaluate(async () => { router.navigate('dashboard'); await pages.dashboard.render(); });
            await page.waitForTimeout(300);
            const once = await count();
            await page.evaluate(async () => { for (let i = 0; i < 10; i++) await pages.dashboard.render(); });
            await page.waitForTimeout(500);
            const ten = await count();
            assert(once.period === 1, 'expected 1 period timer after one render, found ' + once.period);
            assert(ten.period === 1, '10 dashboard renders left ' + ten.period + ' period timers running (expected 1)');
            assert(ten.total === once.total, 'live timers grew with renders: ' + once.total + ' after one render, ' + ten.total + ' after 10 more');
            assert(errors.length === 0, 'page errors: ' + errors.join(' | '));
            await context.close();
        }
    },
    {
        name: 'progressbook grade-gap finder: per-class counts, then one line per gap, using the export\'s own rows and the engine\'s "not rated" skills (q10)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await q10Seed(page);
            const r = await page.evaluate(async ({ classId }) => {
                await progressbookExport.open(classId);
                const box = document.getElementById('progressbook-gaps');
                const lines = kind => [...document.querySelectorAll(`#progressbook-gaps .progressbook-gap-line[data-kind="${kind}"]`)]
                    .map(li => li.firstChild.textContent.trim() + ' | ' + li.querySelector('button').textContent.trim());
                const L = progressbookExport._last;
                return {
                    open: !document.getElementById('modal-progressbook-export').classList.contains('hidden'),
                    summary: document.getElementById('progressbook-gaps-summary')?.textContent || '',
                    number: lines('number'), unrated: lines('unrated'), checkpoint: lines('checkpoint'), ungraded: lines('ungraded'),
                    bold: box ? box.querySelectorAll('b').length : -1,
                    // the export's own numbers, for the "never disagrees" checks
                    notRated: L.rows.reduce((n, row) => n + progressbookExport.workingsFor(row.studentId).filter(x => !x.assessed).length, 0),
                    noNumberRows: L.rows.filter(row => !row.number).length,
                    csvNoNumber: L.rows.filter(row => !row.number).every(row => !progressbookExport.buildCsv(L.rows, 'technical').includes(row.last)),
                    maya: displayName(await db.students.get(L.rows.find(row => !row.number).studentId * 1))
                };
            }, ids);
            assert(r.open, 'the preview did not open');
            assert(/^Test Engineering 1:/.test(r.summary), 'the summary does not start with the class: ' + r.summary);
            const want = '1 with no Progressbook number · 23 open skill rating(s) missing · 2 completed checkpoint(s) not rated · 1 submitted, not graded';
            assert(r.summary.endsWith(want), 'summary counts: ' + JSON.stringify(r.summary));
            assert(r.notRated === 23 && r.noNumberRows === 1 && r.csvNoNumber, 'the finder disagrees with the export: ' + JSON.stringify(r));
            assert(JSON.stringify(r.number) === JSON.stringify([`${r.maya}: no Progressbook number, so left out of both files. | Open student`]), 'number lines: ' + JSON.stringify(r.number));
            const nr = n => `${n} student(s) not rated, each counts as 50.`;
            const wantUnrated = [
                `Fake Override Skill (Engineering): ${nr(4)} | Open Skills page`,
                `Fake Tech 1 (Engineering): ${nr(2)} | Open assignment`,
                `Fake Tech 2 <b>x</b> (Engineering): ${nr(3)} | Open assignment`,
                `Fake Prof 1 (Professional): ${nr(2)} | Open assignment`,
                `Fake Prof 2 (Professional): ${nr(4)} | Open assignment`,
                `Fake Prof 3 (Professional): ${nr(4)} | Open assignment`,
                `Fake Prof 4 (Professional): ${nr(4)} | Open assignment`
            ];
            assert(JSON.stringify(r.unrated) === JSON.stringify(wantUnrated), 'unrated lines: ' + JSON.stringify(r.unrated));
            const wantCp = [
                'Test Activity 1, checkpoint 1 (Test CP 1), Test Team A: 1 student(s) marked complete with no skill rating. | Open checkpoint',
                'Test Activity 1, checkpoint 1 (Test CP 1), no group: 1 student(s) marked complete with no skill rating. | Open checkpoint'
            ];
            assert(JSON.stringify(r.checkpoint) === JSON.stringify(wantCp), 'checkpoint lines: ' + JSON.stringify(r.checkpoint));
            assert(JSON.stringify(r.ungraded) === JSON.stringify(['Test Activity 1: 1 submitted, not graded yet. | Open assignment']), 'ungraded lines: ' + JSON.stringify(r.ungraded));
            assert(r.bold === 0, 'a skill name was not escaped');
            // Nothing missing: one plain line
            const clean = await page.evaluate(async ({ classId }) => {
                const g = progressbookExport.gapsFor(classId, { students: [], today: '2026-01-01', config: masteryEngine.mergeConfig(null) }, [],
                    { activities: [], checkpoints: [], completions: [], observations: [], submissions: [], teams: [], teamMembers: [], skills: [], activitySkills: [] });
                return progressbookExport.gapsHtml({ className: 'Fake Class', gaps: g });
            }, ids);
            assert(/0 with no Progressbook number · 0 open skill rating\(s\) missing · 0 completed checkpoint\(s\) not rated · 0 submitted, not graded/.test(clean) && /Nothing missing/.test(clean), 'no-gaps text: ' + clean);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'progressbook grade-gap finder: each line opens the screen where it is fixed (student, assignment, checkpoint grid at that group, Skills page) (q10)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await q10Seed(page);
            // Opens the preview, taps the first line of `kind` whose text includes `has`
            const tap = (kind, has) => page.evaluate(async ({ classId, kind, has }) => {
                await progressbookExport.open(classId);
                const li = [...document.querySelectorAll(`.progressbook-gap-line[data-kind="${kind}"]`)].find(x => x.textContent.includes(has));
                if (!li) return false;
                li.querySelector('button').click();
                return true;
            }, { classId: ids.classId, kind, has });
            const shown = id => page.evaluate(id => { const el = document.getElementById(id); return !!el && !el.classList.contains('hidden'); }, id);

            assert(await tap('number', 'no Progressbook number'), 'no number line');
            await page.waitForFunction(() => !document.getElementById('modal-student').classList.contains('hidden'), null, { timeout: 5000 });
            const st = await page.evaluate(() => ({ editing: state.editingStudentId, box: !!document.getElementById('student-progressbook-id'), title: document.getElementById('student-modal-title').textContent }));
            assert(st.editing === ids.maya && st.box && st.title === 'Edit Student', 'the student line opened: ' + JSON.stringify(st));
            assert(!(await shown('modal-progressbook-export')), 'the preview stayed open');
            await page.evaluate(() => ui.hideModal('modal-student'));

            assert(await tap('unrated', 'Fake Tech 2'), 'unrated line');
            await page.waitForFunction(id => !document.getElementById('page-activity-detail').classList.contains('hidden') && state.selectedActivity === id, ids.activityId, { timeout: 5000 });

            assert(await tap('unrated', 'Fake Override Skill'), 'override-only line');
            await page.waitForFunction(() => !document.getElementById('page-skills').classList.contains('hidden'), null, { timeout: 5000 });

            assert(await tap('ungraded', 'submitted'), 'ungraded line');
            await page.waitForFunction(id => !document.getElementById('page-activity-detail').classList.contains('hidden') && state.selectedActivity === id, ids.activityId, { timeout: 5000 });

            assert(await tap('checkpoint', 'Test Team A'), 'checkpoint line');
            await page.waitForFunction(() => { const c = pages.checkpoint; return c.selectedCheckpoint && c._renderedCheckpointId !== undefined && !document.getElementById('checkpoint-step-students').classList.contains('hidden'); }, null, { timeout: 8000 });
            await page.waitForTimeout(300);   // an auto-pick of the current period would land after this
            const cp = await page.evaluate(() => {
                const c = pages.checkpoint;
                return { page: !document.getElementById('page-checkpoint').classList.contains('hidden'), cls: c.selectedClass && c.selectedClass.id, act: c.selectedActivity && c.selectedActivity.id,
                    team: c.selectedTeam && c.selectedTeam.id, cp: c.selectedCheckpoint && c.selectedCheckpoint.id, rows: document.querySelectorAll('#checkpoint-students-list .checkpoint__student-wrapper').length };
            });
            assert(cp.page && cp.cls === ids.classId && cp.act === ids.activityId && cp.team === ids.teamId && cp.cp === ids.cp1 && cp.rows === 2, 'the checkpoint line opened: ' + JSON.stringify(cp));

            assert(await tap('checkpoint', 'no group'), 'no-group checkpoint line');
            await page.waitForFunction(id => { const c = pages.checkpoint; return c.selectedActivity && c.selectedActivity.id === id && !document.getElementById('checkpoint-step-team').classList.contains('hidden'); }, ids.activityId, { timeout: 8000 });
            const ng = await page.evaluate(() => ({ team: pages.checkpoint.selectedTeam, students: !document.getElementById('checkpoint-step-students').classList.contains('hidden') }));
            assert(ng.team === null && !ng.students, 'the no-group line should stop at the group step: ' + JSON.stringify(ng));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'progressbook grade-gap finder writes nothing (every table\'s rows and SHA-256 unchanged) and the two CSVs are byte-identical to release10/base (q10)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await q10Seed(page);
            const tables = () => page.evaluate(async () => {
                const hex = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
                const out = {};
                for (const t of db.tables) { const rows = await t.toArray(); out[t.name] = rows.length + ':' + await hex(JSON.stringify(rows)); }
                return out;
            });
            const before = await tables();
            const r = await page.evaluate(async ({ classId }) => {
                const hex = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
                await progressbookExport.open(classId);
                const L = progressbookExport._last;
                const built = { technical: progressbookExport.buildCsv(L.rows, 'technical'), professional: progressbookExport.buildCsv(L.rows, 'professional') };
                return { built, sha: { technical: await hex(built.technical), professional: await hex(built.professional) }, gaps: !!document.getElementById('progressbook-gaps-summary') };
            }, ids);
            const after = await tables();
            const changed = Object.keys(before).filter(k => before[k] !== after[k]);
            assert(Object.keys(before).length > 20 && changed.length === 0, 'opening the preview with gaps changed: ' + JSON.stringify(changed));
            // Recorded by running this same fixture and code on release10/base (63cd64d)
            const BASE = {
                technical: 'Student Number,First Name,Last Name,Mark\n456,Noah,Fixture,50\n1002,Liam,O\'Brien,76.58\n1001,Ada,Tester,61.67\n',
                professional: 'Student Number,First Name,Last Name,Mark\n456,Noah,Fixture,50\n1002,Liam,O\'Brien,58.75\n1001,Ada,Tester,62.5\n'
            };
            const BASE_SHA = { technical: 'f14804e32c1446783f891f5fd50adbfd7282157ef6c6c01a69ba984e0582c0d8', professional: '89227897ee113e015cae77dabac3f8eee00ffb9d9e5ca791371846a0756ce584' };
            assert(r.built.technical === BASE.technical && r.built.professional === BASE.professional, 'CSV text differs from base: ' + JSON.stringify(r.built));
            assert(r.sha.technical === BASE_SHA.technical && r.sha.professional === BASE_SHA.professional, 'CSV SHA-256 differs from base: ' + JSON.stringify(r.sha));
            // The downloaded files are the same bytes (the download adds one activityLog line each, as before)
            const files = await page.evaluate(() => {
                const got = [];
                window.downloadCSV = (content, filename) => got.push({ content, filename });
                progressbookExport.download('technical');
                progressbookExport.download('professional');
                return got;
            });
            assert(files.length === 2 && files[0].content === BASE.technical && files[1].content === BASE.professional, 'downloaded CSVs differ from base: ' + JSON.stringify(files));
            // The finder was shown with this fixture (the part that is new in q10)
            assert(r.gaps, 'no grade-gap finder in the preview');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    // ── s360 (i115, plan row 5-15): the other editors save to the record they were opened for ──
    // Each: open A's editor, then the shared value is pointed at B (as another open or render would do it),
    // a field is changed and saved: A changes, B doesn't. Then a new-record form, with the shared value
    // pointing at A, still creates exactly one new record and leaves A alone.
    {
        name: 'students editor: Save writes to the student it was opened for, not the shared editing id; a new student still creates (s360)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ a, b, classId }) => {
                const toasts = []; const orig = ui.showToast.bind(ui);
                ui.showToast = (m, ...rest) => { toasts.push(String(m)); return orig(m, ...rest); };
                const bBefore = JSON.stringify(await db.students.get(b));
                await modals.showEditStudent(a);
                await new Promise(res => setTimeout(res, 300));
                state.editingStudentId = b;   // another open or render changes the shared value
                document.getElementById('student-email').value = 'changed.a@example.test';
                document.querySelector('.student-period-checkbox[value="1"]').checked = true;
                await modals.saveStudent();
                const out = { aEmail: (await db.students.get(a)).email, bSame: JSON.stringify(await db.students.get(b)) === bBefore };
                // A new student, with the shared value left pointing at A
                const aBefore = JSON.stringify(await db.students.get(a));
                const countBefore = await db.students.count();
                await modals.showAddStudent();
                state.editingStudentId = a;
                document.getElementById('student-first-name').value = 'Fake';
                document.getElementById('student-last-name').value = 'Newsixty';
                document.getElementById('student-class-id').value = String(classId);
                document.querySelector('.student-period-checkbox[value="1"]').checked = true;
                await modals.saveStudent();
                out.added = (await db.students.count()) - countBefore;
                out.newOne = (await db.students.toArray()).filter(s => s.lastName === 'Newsixty').length;
                out.aSame = JSON.stringify(await db.students.get(a)) === aBefore;
                // A student removed while its editor is open is not re-created, and nothing is written
                await modals.showEditStudent(b);
                await new Promise(res => setTimeout(res, 300));
                await db.students.delete(b);
                const countGone = await db.students.count();
                document.getElementById('student-email').value = 'ghost@example.test';
                document.querySelector('.student-period-checkbox[value="1"]').checked = true;
                await modals.saveStudent();
                out.goneAdded = (await db.students.count()) - countGone;
                out.ghost = (await db.students.toArray()).filter(s => s.email === 'ghost@example.test').length;
                out.blockedToast = toasts.some(t => /Save blocked/.test(t));
                ui.hideModal('modal-student');
                return out;
            }, { a: ids.studentIds[0], b: ids.studentIds[1], classId: ids.classId });
            assert(r.aEmail === 'changed.a@example.test', 'the student the editor was opened for did not change: ' + JSON.stringify(r));
            assert(r.bSame, 'the other student (the shared editing id) was overwritten: ' + JSON.stringify(r));
            assert(r.added === 1 && r.newOne === 1, 'a new student did not create exactly one record: ' + JSON.stringify(r));
            assert(r.aSame, 'saving a new student changed the student the shared id pointed at: ' + JSON.stringify(r));
            assert(r.goneAdded === 0 && r.ghost === 0 && r.blockedToast, 'a removed student was re-created or written: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'teams editor: Save writes to the team it was opened for, not the shared editing id; a new team still creates (s360)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ a, classId, sids }) => {
                const now = new Date().toISOString();
                const b = await db.teams.add({ name: 'Fake Team S360 B', classId, period: '1', createdAt: now });
                await db.teamMembers.add({ teamId: b, studentId: sids[2] });
                const snapB = async () => JSON.stringify({ t: await db.teams.get(b), m: (await db.teamMembers.where('teamId').equals(b).toArray()).map(x => x.studentId).sort() });
                const bBefore = await snapB();
                await modals.showEditTeam(a);
                await new Promise(res => setTimeout(res, 400));
                state.editingTeamId = b;   // another open or render changes the shared value
                document.getElementById('team-name').value = 'Fake Team S360 A renamed';
                await modals.saveTeam();
                const out = { aName: (await db.teams.get(a)).name, bSame: (await snapB()) === bBefore };
                const aBefore = JSON.stringify(await db.teams.get(a));
                const countBefore = await db.teams.count();
                await modals.showAddTeam();
                await new Promise(res => setTimeout(res, 300));
                state.editingTeamId = a;
                document.getElementById('team-name').value = 'Fake Team S360 New';
                document.getElementById('team-class-id').value = String(classId);
                document.querySelector(`.team-member-checkbox[value="${sids[3]}"]`).checked = true;
                await modals.saveTeam();
                out.added = (await db.teams.count()) - countBefore;
                out.newOne = (await db.teams.toArray()).filter(t => t.name === 'Fake Team S360 New').length;
                out.aSame = JSON.stringify(await db.teams.get(a)) === aBefore;
                return out;
            }, { a: ids.teamId, classId: ids.classId, sids: ids.studentIds });
            assert(r.aName === 'Fake Team S360 A renamed', 'the team the editor was opened for did not change: ' + JSON.stringify(r));
            assert(r.bSame, 'the other team (the shared editing id) was overwritten: ' + JSON.stringify(r));
            assert(r.added === 1 && r.newOne === 1, 'a new team did not create exactly one record: ' + JSON.stringify(r));
            assert(r.aSame, 'saving a new team changed the team the shared id pointed at: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "teams (i429 H1): saving a team sets its period from this year's live enrollments only, not last year's or deleted rows",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId }) => {
                const now = new Date().toISOString(); const year = await getActiveSchoolYear();
                const prior = year === '2025-2026' ? '2024-2025' : '2025-2026';
                const stu = (n, extra = {}) => db.students.add({ firstName: 'Fake', lastName: n, name: 'Fake ' + n, email: n.toLowerCase() + '@example.test', classId, status: 'active', createdAt: now, ...extra });
                const enr = (studentId, period, extra = {}) => db.enrollments.add({ studentId, period, createdAt: now, ...extra });
                // Three members in period 1 this year, each with a period 3 row from last year;
                // one also has a deleted period 3 row this year. Every year counted: 3 wins (4 to 3).
                const m = [];
                for (const n of ['Hone', 'Htwo', 'Hthree']) {
                    const id = await stu(n); m.push(id);
                    await enr(id, '1', { schoolYear: year });
                    await enr(id, '3', { schoolYear: prior });
                }
                await enr(m[2], '3', { schoolYear: year, deletedAt: now });
                // Part 1: a new team saved through the real form
                await modals.showAddTeam();
                await new Promise(res => setTimeout(res, 300));
                document.getElementById('team-name').value = 'Fake Team H1';
                document.getElementById('team-class-id').value = String(classId);
                for (const id of m) document.querySelector(`.team-member-checkbox[value="${id}"]`).checked = true;
                await modals.saveTeam();
                const saved = (await db.teams.toArray()).find(t => t.name === 'Fake Team H1');
                // Part 2: a member with no school year on the row counts as this year; deleted
                // students (deletedAt, or status 'deleted') don't count at all
                const ny = await stu('Hnoyear'); await enr(ny, '2');
                const g1 = await stu('Hgone', { deletedAt: now }); await enr(g1, '4', { schoolYear: year });
                const g2 = await stu('Hgonetoo', { status: 'deleted' }); await enr(g2, '4', { schoolYear: year }); await enr(g2, '4');
                const t2 = await db.teams.add({ name: 'Fake Team H1b', classId, createdAt: now });
                for (const sid of [ny, g1, g2]) await db.teamMembers.add({ teamId: t2, studentId: sid });
                await modals.autoAssignTeamPeriod(t2);
                return { savedPeriod: saved ? saved.period : 'no team saved', t2Period: (await db.teams.get(t2)).period };
            }, { classId: ids.classId });
            assert(String(r.savedPeriod) === '1', "last year's or deleted enrollments set the team's period: " + JSON.stringify(r));
            assert(String(r.t2Period) === '2', 'a row with no school year should count, and deleted students should not: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'inventory editor: Save writes to the item it was opened for, not the shared editing id; a new item still creates (s360)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                const now = new Date().toISOString();
                const a = await db.inventory.add({ name: 'Fake Drill S360', category: 'tools', quantity: 4, threshold: 1, location: 'Shelf A', createdAt: now });
                const b = await db.inventory.add({ name: 'Fake Saw S360', category: 'tools', quantity: 2, threshold: 1, location: 'Shelf B', createdAt: now });
                const bBefore = JSON.stringify(await db.inventory.get(b));
                await modals.showEditInventoryItem(a);
                await new Promise(res => setTimeout(res, 200));
                state.editingInventoryId = b;   // another open or render changes the shared value
                document.getElementById('inventory-quantity').value = '9';
                await modals.saveInventoryItem();
                const out = { aQty: (await db.inventory.get(a)).quantity, bSame: JSON.stringify(await db.inventory.get(b)) === bBefore };
                const aBefore = JSON.stringify(await db.inventory.get(a));
                const countBefore = await db.inventory.count();
                modals.showAddInventoryItem();
                state.editingInventoryId = a;
                document.getElementById('inventory-name').value = 'Fake Clamp S360';
                document.getElementById('inventory-category').value = 'tools';
                document.getElementById('inventory-quantity').value = '6';
                document.getElementById('inventory-threshold').value = '2';
                await modals.saveInventoryItem();
                out.added = (await db.inventory.count()) - countBefore;
                out.newOne = (await db.inventory.toArray()).filter(i => i.name === 'Fake Clamp S360').length;
                out.aSame = JSON.stringify(await db.inventory.get(a)) === aBefore;
                return out;
            });
            assert(r.aQty === 9, 'the item the editor was opened for did not change: ' + JSON.stringify(r));
            assert(r.bSame, 'the other item (the shared editing id) was overwritten: ' + JSON.stringify(r));
            assert(r.added === 1 && r.newOne === 1, 'a new item did not create exactly one record: ' + JSON.stringify(r));
            assert(r.aSame, 'saving a new item changed the item the shared id pointed at: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'calendar event editor: Save writes to the event it was opened for, not the shared editing id; a new event still creates (s360)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const r = await page.evaluate(async () => {
                const now = new Date().toISOString();
                const a = await db.events.add({ title: 'Fake Event S360 A', date: '2026-11-05', category: 'general', description: '', createdAt: now });
                const b = await db.events.add({ title: 'Fake Event S360 B', date: '2026-11-06', category: 'general', description: '', createdAt: now });
                const bBefore = JSON.stringify(await db.events.get(b));
                await modals.showEditEvent(a);
                await new Promise(res => setTimeout(res, 200));
                state.editingEventId = b;   // another open or render changes the shared value
                document.getElementById('event-title').value = 'Fake Event S360 A edited';
                await modals.saveEvent();
                const out = { aTitle: (await db.events.get(a)).title, bSame: JSON.stringify(await db.events.get(b)) === bBefore };
                const aBefore = JSON.stringify(await db.events.get(a));
                const countBefore = await db.events.count();
                modals.showAddEvent('2026-11-12');
                state.editingEventId = a;
                document.getElementById('event-title').value = 'Fake Event S360 New';
                await modals.saveEvent();
                out.added = (await db.events.count()) - countBefore;
                out.newOne = (await db.events.toArray()).filter(e => e.title === 'Fake Event S360 New').length;
                out.aSame = JSON.stringify(await db.events.get(a)) === aBefore;
                return out;
            });
            assert(r.aTitle === 'Fake Event S360 A edited', 'the event the editor was opened for did not change: ' + JSON.stringify(r));
            assert(r.bSame, 'the other event (the shared editing id) was overwritten: ' + JSON.stringify(r));
            assert(r.added === 1 && r.newOne === 1, 'a new event did not create exactly one record: ' + JSON.stringify(r));
            assert(r.aSame, 'saving a new event changed the event the shared id pointed at: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'class editor: Save writes to the class it was opened for, not the shared editing id; a new class still creates (s360)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async a => {
                const b = await db.classes.add({ name: 'Fake Class S360 B', color: '#aa3344', periods: ['2'], status: 'active', createdAt: new Date().toISOString() });
                const bBefore = JSON.stringify(await db.classes.get(b));
                await pages.settings.showEditClassModal(a);
                state.editingClassId = b;   // another open or render changes the shared value
                document.getElementById('class-name').value = 'Fake Class S360 A renamed';
                await pages.settings.saveClass();
                const out = { aName: (await db.classes.get(a)).name, bSame: JSON.stringify(await db.classes.get(b)) === bBefore };
                const aBefore = JSON.stringify(await db.classes.get(a));
                const countBefore = await db.classes.count();
                await pages.settings.showAddClassModal();
                state.editingClassId = a;
                document.getElementById('class-name').value = 'Fake Class S360 New';
                await pages.settings.saveClass();
                out.added = (await db.classes.count()) - countBefore;
                const made = (await db.classes.toArray()).filter(c => c.name === 'Fake Class S360 New');
                out.newOne = made.length;
                out.newStatus = made[0] && made[0].status;
                out.aSame = JSON.stringify(await db.classes.get(a)) === aBefore;
                return out;
            }, ids.classId);
            assert(r.aName === 'Fake Class S360 A renamed', 'the class the editor was opened for did not change: ' + JSON.stringify(r));
            assert(r.bSame, 'the other class (the shared editing id) was overwritten: ' + JSON.stringify(r));
            assert(r.added === 1 && r.newOne === 1 && r.newStatus === 'active', 'a new class did not create exactly one active record: ' + JSON.stringify(r));
            assert(r.aSame, 'saving a new class changed the class the shared id pointed at: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "student detail (i429 H3): the attendance rate leaves out days inside a no-school range (stored as start and end); a delay day still counts",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ sid }) => {
                const year = await getActiveSchoolYear();
                const y0 = Number(year.slice(0, 4));
                const d = n => `${y0}-11-${String(n).padStart(2, '0')}`;
                // Stored the way Settings saves them: start, and end (null for one day)
                await db.settings.put({ key: 'non-instructional-days', value: [
                    { name: 'Fake Break', type: 'break', start: d(3), end: d(5), schoolYear: year },
                    { name: 'Fake Day Off', type: 'no-school', start: d(10), end: null, schoolYear: year },
                    { name: 'Fake Delay', type: 'delay-2hr', start: d(9), end: null, schoolYear: year },
                    { name: 'Fake Old Row', type: 'holiday', date: d(11), schoolYear: year }
                ] });
                const att = (day, status) => db.attendance.add({ studentId: sid, date: d(day), period: '1', status });
                await att(2, 'present');
                await att(4, 'absent');     // inside the break (not its first day)
                await att(6, 'present');
                await att(9, 'present');    // 2-hour delay: a school day
                await att(10, 'absent');    // single no-school day (start only)
                await att(11, 'absent');    // an older row stored with date
                await pages.studentDetail.render(sid);
                const stats = pages.studentDetail._data.attendanceStats;
                const text = document.getElementById('student-detail-content').textContent.replace(/\s+/g, ' ');
                return { stats, text };
            }, { sid: ids.studentIds[0] });
            assert(r.stats.total === 3 && r.stats.absent === 0 && r.stats.pct === 100, 'no-school days were counted in the rate (or a delay day was dropped): ' + JSON.stringify(r.stats));
            assert(/100%/.test(r.text), 'the Rate tile should show 100%: ' + r.text.slice(0, 200));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "attendance export (i429 H3): the summary CSV leaves out days inside a no-school range (stored as start and end); a delay day still counts",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ sid }) => {
                const year = await getActiveSchoolYear();
                const y0 = Number(year.slice(0, 4));
                const d = n => `${y0}-11-${String(n).padStart(2, '0')}`;
                await db.settings.put({ key: 'non-instructional-days', value: [
                    { name: 'Fake Break', type: 'break', start: d(3), end: d(5), schoolYear: year },
                    { name: 'Fake Day Off', type: 'no-school', start: d(10), end: null, schoolYear: year },
                    { name: 'Fake Delay', type: 'delay-2hr', start: d(9), end: null, schoolYear: year }
                ] });
                const att = (day, status) => db.attendance.add({ studentId: sid, date: d(day), period: '1', status });
                await att(2, 'present'); await att(4, 'absent'); await att(6, 'present'); await att(9, 'present'); await att(10, 'absent');
                const sel = document.getElementById('attendance-period');
                if (![...sel.options].some(o => o.value === '')) { const o = document.createElement('option'); o.value = ''; o.textContent = 'All'; sel.appendChild(o); }
                sel.value = '';
                document.getElementById('attendance-date').value = d(9);
                const got = []; const orig = window.downloadCSV; window.downloadCSV = (c, f) => got.push({ c, f });
                await pages.attendance.exportAttendanceCSV('summary', true);   // the anonymous (FERPA) export: ids only
                await pages.attendance.exportAttendanceCSV('daily', true);
                window.downloadCSV = orig;
                const lines = f => (got.find(g => g.f.includes(f)) || { c: '' }).c.split('\n').filter(Boolean).map(l => l.split(','));
                return { summary: lines('Summary'), daily: lines('Daily'), files: got.map(g => g.f) };
            }, { sid: ids.studentIds[0] });
            const row = r.summary.find(x => x[0] === 'STU-TEST-1');
            assert(row, 'no summary row for the fake student: ' + JSON.stringify(r));
            const col = h => row[r.summary[0].indexOf(h)];
            assert(col('Total Days') === '3' && col('Days Absent') === '0' && col('% Present') === '100%', 'no-school days were counted in the summary export (or a delay day was dropped): ' + row.join(','));
            const daily = r.daily.find(x => x[0] === 'STU-TEST-1');
            assert(daily && daily[3] === 'present', 'a delay day\'s attendance should still export in the daily CSV: ' + JSON.stringify(r.daily));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "analytics export (i429 H3): the Attend columns leave out days inside a no-school range (stored as start and end); a delay day still counts",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ sid }) => {
                const year = await getActiveSchoolYear();
                const y0 = Number(year.slice(0, 4));
                const d = n => `${y0}-11-${String(n).padStart(2, '0')}`;
                await db.settings.put({ key: 'non-instructional-days', value: [
                    { name: 'Fake Break', type: 'break', start: d(3), end: d(5), schoolYear: year },
                    { name: 'Fake Day Off', type: 'no-school', start: d(10), end: null, schoolYear: year },
                    { name: 'Fake Delay', type: 'delay-2hr', start: d(9), end: null, schoolYear: year }
                ] });
                const att = (day, status) => db.attendance.add({ studentId: sid, date: d(day), period: '1', status });
                await att(2, 'present'); await att(4, 'absent'); await att(6, 'present'); await att(9, 'present'); await att(10, 'absent');
                let out = ''; const orig = window.downloadCSV; window.downloadCSV = c => { out = c; };
                await pages.settings.exportStudentAnalytics(); window.downloadCSV = orig;
                const parse = line => { const res = []; let cur = '', q = false;
                    for (let i = 0; i < line.length; i++) { const ch = line[i];
                        if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
                        else if (ch === '"') q = true; else if (ch === ',') { res.push(cur); cur = ''; } else cur += ch; }
                    res.push(cur); return res; };
                const lines = out.split('\n').filter(Boolean).map(parse);
                const head = lines[0] || [];
                const row = lines.find(l => l[head.indexOf('Student ID')] === 'STU-TEST-1');
                const pick = h => row ? row[head.indexOf(h)] : null;
                return { tracked: pick('Attend: Days Tracked'), absent: pick('Attend: Absent'), pct: pick('Attend: % Present'), head: head.slice(0, 6) };
            }, { sid: ids.studentIds[0] });
            assert(r.tracked === '3' && r.absent === '0' && r.pct === '100%', 'no-school days were counted in the analytics export (or a delay day was dropped): ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'non-instructional days: Edit, Save and Delete find the day the list showed by its contents, not its list position, when a sync changes the list; a day changed underneath is not overwritten (s370)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(async () => {
                const toasts = [];
                const show = ui.showToast.bind(ui);
                ui.showToast = (m, t, d) => { toasts.push(String(m)); return show(m, t, d); };
                const year = await getActiveSchoolYear();
                const mk = (name, start) => ({ name, type: 'holiday', start, end: null, schoolYear: year });
                // A Drive pull writes the whole list with the other device's stamp (bulk, as applyPulledData does)
                const pull = value => db.transaction('rw', db.settings, async () => {
                    syncHooks.markBulk();
                    await db.settings.put({ key: 'non-instructional-days', value, updatedAt: new Date().toISOString() });
                });
                const names = async () => (await db.settings.get('non-instructional-days')).value.map(d => d.name);
                const wait = ms => new Promise(res => setTimeout(res, ms));
                const editBtn = name => [...document.querySelectorAll('#non-instructional-days-list > div')]
                    .find(d => d.firstElementChild.firstElementChild.textContent === name).querySelector('button');
                const nameBox = () => document.getElementById('non-instructional-name');
                await db.settings.put({ key: 'non-instructional-days', value: [mk('Fake Day A', '2026-11-02'), mk('Fake Day B', '2026-11-09'), mk('Fake Day C', '2026-11-16')] });
                await pages.settings.renderNonInstructionalDays();
                // 1. The list is on screen; a sync adds a day ahead of the others; Edit on B
                const bBtn = editBtn('Fake Day B');
                await pull([mk('Fake Day X', '2026-10-26'), ...(await db.settings.get('non-instructional-days')).value]);
                bBtn.click();
                await wait(300);
                const opened = nameBox().value;
                // 2. While B is open, another sync adds one more ahead; Save
                await pull([mk('Fake Day Y', '2026-10-19'), ...(await db.settings.get('non-instructional-days')).value]);
                nameBox().value = 'Fake Day B Edited';
                await pages.settings.saveNonInstructionalDay();
                const afterSave = await names();
                // 3. Delete: open B, a sync adds a day ahead, Delete
                await pages.settings.renderNonInstructionalDays();
                const b2 = editBtn('Fake Day B Edited');
                b2.click();
                await wait(300);
                await pull([mk('Fake Day Z', '2026-10-12'), ...(await db.settings.get('non-instructional-days')).value]);
                await pages.settings.deleteNonInstructionalDay();
                const afterDelete = await names();
                // 4. C is open; the other device changes C; Save writes nothing
                await pages.settings.renderNonInstructionalDays();
                editBtn('Fake Day C').click();
                await wait(300);
                const cur = (await db.settings.get('non-instructional-days')).value;
                await pull(cur.map(d => d.name === 'Fake Day C' ? { ...d, name: 'Fake Day C Changed On PC' } : d));
                nameBox().value = 'Fake Day C Mine';
                toasts.length = 0;
                await pages.settings.saveNonInstructionalDay();
                const afterBlocked = await names();
                const modalOpen = !document.getElementById('modal-non-instructional-day').classList.contains('hidden');
                pages.settings.hideNonInstructionalDayModal();
                return { opened, afterSave, afterDelete, afterBlocked, blockedToasts: toasts.slice(), modalOpen };
            });
            assert(r.opened === 'Fake Day B', `Edit on Fake Day B opened "${r.opened}" (the day now at B's old list position)`);
            assert(JSON.stringify(r.afterSave) === JSON.stringify(['Fake Day Y', 'Fake Day X', 'Fake Day A', 'Fake Day B Edited', 'Fake Day C']), 'Save wrote the wrong day: ' + JSON.stringify(r.afterSave));
            assert(JSON.stringify(r.afterDelete) === JSON.stringify(['Fake Day Z', 'Fake Day Y', 'Fake Day X', 'Fake Day A', 'Fake Day C']), 'Delete removed the wrong day: ' + JSON.stringify(r.afterDelete));
            assert(JSON.stringify(r.afterBlocked) === JSON.stringify(['Fake Day Z', 'Fake Day Y', 'Fake Day X', 'Fake Day A', 'Fake Day C Changed On PC']), 'a day changed underneath was overwritten: ' + JSON.stringify(r.afterBlocked));
            assert(r.blockedToasts.some(t => /Save blocked — nothing was saved/.test(t)) && r.modalOpen, 'no "Save blocked" message, or the form closed: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'full edit: a Drive pull that applies while it is open is not overwritten without asking; No saves nothing and keeps the form, Yes saves; an unchanged record and her own Sync to Hub ask nothing (s370)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const { activityId } = await seedFakeData(page);
            const open = async () => {
                await page.evaluate(id => modals.openFullEdit(id), activityId);
                await page.waitForFunction(id => pages.activityEdit._formFor && pages.activityEdit._formFor.id === id, activityId, { timeout: 8000 });
            };
            // Save answers confirm() as told and records every question
            const save = (answer, setDesc) => page.evaluate(async ({ id, answer, setDesc }) => {
                const asked = [];
                window.confirm = q => { asked.push(q); return answer; };
                if (setDesc) document.getElementById('fe-description').value = setDesc;
                await pages.activityEdit.save();
                window.confirm = () => true;
                const rec = await db.activities.get(id);
                return { asked, desc: rec.description, unit: rec.unit, formFor: pages.activityEdit._formFor, onScreen: document.getElementById('fe-description').value };
            }, { id: activityId, answer, setDesc });
            // 1. Nothing changed underneath: no question
            await open();
            const r1 = await save(false, 'Fake description 1');
            assert(r1.asked.length === 0 && r1.desc === 'Fake description 1', 'an unchanged record asked or did not save: ' + JSON.stringify(r1));
            // 2. A pull applies while the form is open (bulk write, the other device's later stamp); No
            await open();
            await page.evaluate(async id => {
                const cur = await db.activities.get(id);
                const later = new Date(Date.parse(cur.updatedAt) + 1000).toISOString();
                await db.transaction('rw', db.activities, async () => { syncHooks.markBulk(); await db.activities.update(id, { unit: 'Fake Unit From PC', updatedAt: later }); });
            }, activityId);
            const r2 = await save(false, 'Fake description 2');
            assert(r2.asked.length === 1, `a pull applied while Full Edit was open and Save asked ${r2.asked.length} question(s) (expected 1); description now "${r2.desc}"`);
            assert(/changed after you opened it/.test(r2.asked[0]), 'the question: ' + r2.asked[0]);
            assert(r2.desc === 'Fake description 1' && r2.unit === 'Fake Unit From PC', 'No still wrote: ' + JSON.stringify(r2));
            assert(r2.formFor && r2.formFor.id === activityId && r2.onScreen === 'Fake description 2', 'No closed the form or lost her changes: ' + JSON.stringify(r2));
            // 3. Save again; Yes: her change is saved, the pulled field she didn't touch stays
            const r3 = await save(true, null);
            assert(r3.asked.length === 1 && r3.desc === 'Fake description 2' && r3.unit === 'Fake Unit From PC', 'Yes: ' + JSON.stringify(r3));
            // 4. Her own Sync to Hub while the form is open doesn't count as a change from elsewhere
            await open();
            await page.evaluate(() => pages.activityEdit.syncToHub());
            await page.waitForTimeout(300);
            const synced = await page.evaluate(id => db.activities.get(id).then(a => a.lastHubSync), activityId);
            const r4 = await save(false, 'Fake description 4');
            assert(synced && stub.callsFor('sync_to_hub_sheet').length === 1, 'the Hub sync did not run: ' + JSON.stringify({ synced, calls: stub.calls.map(c => c.action) }));
            assert(r4.asked.length === 0 && r4.desc === 'Fake description 4', 'after her own Sync to Hub, Save asked or did not save: ' + JSON.stringify(r4));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'full edit: unticking and ticking skills writes skillsAssessed (descriptors kept, the unticked skill gone, the new one added); an unchanged save leaves it as stored (s370)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const { activityId } = await seedFakeData(page);
            const ids = await page.evaluate(async aid => {
                const now = new Date().toISOString();
                const s1 = await db.skills.add({ name: 'Fake Skill One', category: 'Fabrication', createdAt: now });
                const s2 = await db.skills.add({ name: 'Fake Skill Two', category: 'Design', createdAt: now });
                const s3 = await db.skills.add({ name: 'Fake Skill Three', category: 'Design', createdAt: now });
                await db.activitySkills.add({ activityId: aid, skillId: s1 });
                await db.activitySkills.add({ activityId: aid, skillId: s2 });
                const sa = [
                    { skillName: 'Fake Skill One', skillId: s1, checkpoints: [1], levels: { Beginning: 'Fake B text', Proficient: 'Fake P text' } },
                    { skillName: 'Fake Skill Two', skillId: s2, checkpoints: [], levels: { Developing: 'Fake D text' } }
                ];
                await db.activities.update(aid, { skillsAssessed: sa });
                return { s1, s2, s3, sa };
            }, activityId);
            const open = async () => {
                await page.evaluate(id => modals.openFullEdit(id), activityId);
                await page.waitForFunction(id => pages.activityEdit._formFor && pages.activityEdit._formFor.id === id, activityId, { timeout: 8000 });
            };
            const stored = () => page.evaluate(async id => {
                const a = await db.activities.get(id);
                const engine = [...masteryEngine.activitySkillIds({ activitySkills: await db.activitySkills.toArray() }, a)].sort();
                return { sa: a.skillsAssessed, engine };
            }, activityId);
            // An unchanged save (only the description) leaves skillsAssessed exactly as stored
            await open();
            await page.evaluate(async () => { document.getElementById('fe-description').value = 'Fake description'; await pages.activityEdit.save(); });
            const r1 = await stored();
            assert(JSON.stringify(r1.sa) === JSON.stringify(ids.sa), 'an unchanged save changed skillsAssessed: ' + JSON.stringify(r1.sa));
            // Untick Two, tick Three
            await open();
            await page.evaluate(async ({ s2, s3 }) => {
                document.querySelector(`.fe-skill-cb[value="${s2}"]`).checked = false;
                document.querySelector(`.fe-skill-cb[value="${s3}"]`).checked = true;
                await pages.activityEdit.save();
            }, ids);
            const r2 = await stored();
            const want = [ids.sa[0], { skillName: 'Fake Skill Three', skillId: ids.s3, checkpoints: [], levels: {} }];
            assert(!(r2.sa || []).some(e => e.skillId === ids.s2), 'the unticked Fake Skill Two is still in skillsAssessed: ' + JSON.stringify(r2.sa));
            assert(JSON.stringify(r2.sa) === JSON.stringify(want), 'skillsAssessed after the save: ' + JSON.stringify(r2.sa) + '\nexpected ' + JSON.stringify(want));
            assert(JSON.stringify(r2.engine) === JSON.stringify([String(ids.s1), String(ids.s3)].sort()), 'the mastery engine still counts the unticked skill: ' + JSON.stringify(r2.engine));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'end class: a failed or skipped Hub sync (reply lost, an error part-way, a missing assignment) leaves the shared assignment id (state.editingActivityId) as it was (s370)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            stub.raw('sync_to_hub_sheet', '<html>Fake network page</html>');
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const { activityId } = await seedFakeData(page);
            const r = await page.evaluate(async aid => {
                const toasts = [];
                const show = ui.showToast.bind(ui);
                ui.showToast = (m, t, d) => { toasts.push(String(m)); return show(m, t, d); };
                const out = {};
                const build = hubSync.buildPayload;
                for (const [label, boxId] of [['lost', aid], ['threw', aid], ['missing', 987654]]) {
                    state.editingActivityId = 4242;
                    // 'threw': the sync fails part-way with an error (here, building the payload)
                    hubSync.buildPayload = label === 'threw' ? async () => { throw new Error('Fake payload failure'); } : build;
                    await modals.loadEndClassHubActivities('1');
                    document.getElementById('end-class-hub-activities').innerHTML = `<input type="checkbox" class="hub-sync-checkbox" value="${boxId}" checked>`;
                    document.getElementById('end-class-period').value = '1';
                    await modals.completeEndClass();
                    out[label] = state.editingActivityId;
                }
                hubSync.buildPayload = build;
                return { out, toasts };
            }, activityId);
            assert(stub.callsFor('sync_to_hub_sheet').length >= 1, 'the Hub sync was never sent');   // webhookFetch retries a lost reply once
            assert(r.toasts.filter(t => /1 activity failed to sync/.test(t)).length === 2, 'expected 2 failure messages: ' + JSON.stringify(r.toasts));
            assert(r.out.lost === 4242, `after a Hub sync whose reply was lost the shared assignment id is ${r.out.lost} (was 4242)`);
            assert(r.out.threw === 4242, `after a Hub sync that failed with an error the shared assignment id is ${r.out.threw} (was 4242)`);
            assert(r.out.missing === 4242, `after a Hub sync of a missing assignment the shared assignment id is ${r.out.missing} (was 4242)`);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    }
    ,
    {
        name: 'lock: nothing from the database shows before the PIN screen; the PIN screen still shows, and the app after unlock (s390)',
        fn: async ({ browser, base }) => {
            const { context, page, errors } = await openApp(browser, base);
            await seedFakeData(page);
            // A fake flex-period name: start-up paints it into the app shell before the PIN lock starts
            const FLEX = 'Zephyrhour Fake';
            await page.evaluate(async flex => { await db.settings.put({ key: 'flex-period-name', value: flex }); }, FLEX);
            const markers = [FLEX, 'Ada Tester', 'Maya Sample', 'Test Activity 1', 'Test Team A', 'ada@example.test'];
            // Until #pin-lock-screen is displayed, records any visible #app box and any seeded text on screen
            await context.addInitScript(markers => {
                const rec = window.__prePin = { checks: 0, pinShown: false, pinText: '', violations: [] };
                const note = v => { if (!rec.violations.includes(v)) rec.violations.push(v); };
                const check = () => {
                    if (rec.pinShown) return;
                    const screen = document.getElementById('pin-lock-screen');
                    if (screen && screen.style.display && screen.style.display !== 'none') {
                        rec.pinShown = true;
                        rec.pinText = screen.innerText || '';
                        return;
                    }
                    if (!document.body) return;
                    rec.checks++;
                    const app = document.getElementById('app');
                    if (app && app.getClientRects().length > 0) note('the app shell is visible');
                    const text = document.body.innerText || '';
                    for (const m of markers) if (text.includes(m)) note('seeded text on screen: ' + m);
                };
                new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
                document.addEventListener('DOMContentLoaded', check);
            }, markers);
            await page.reload({ waitUntil: 'load' });
            await waitForStartup(page);
            const r = await page.evaluate(() => ({ ...window.__prePin,
                appAfter: document.getElementById('app').getClientRects().length > 0,
                flexAfter: document.body.innerText.includes('Zephyrhour Fake') }));
            assert(r.checks > 0, 'the observer never ran before the PIN screen');
            assert(r.violations.length === 0, 'before the PIN screen showed: ' + r.violations.join('; '));
            assert(r.pinShown && /PIN/.test(r.pinText), 'the PIN screen did not show its text: ' + JSON.stringify(r.pinText.slice(0, 80)));
            assert(r.appAfter, 'the app did not show after unlock');
            assert(r.flexAfter, 'the flex-period name did not show after unlock (the setup did not seed it)');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'consent: the automations consent screen names every destination the code sends data to (s390)',
        fn: async ({ browser, base }) => {
            // Every webhook action in the code, read from the sources (not guessed)
            const jsRoot = new URL('../js/', import.meta.url);
            const files = [];
            const walk = dir => {
                for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                    const p = path.join(dir, e.name);
                    if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p);
                }
            };
            walk(jsRoot.pathname);
            const found = new Map();   // action -> files
            const add = (name, file) => { if (!found.has(name)) found.set(name, new Set()); found.get(name).add(path.relative(jsRoot.pathname, file)); };
            const callers = [];
            for (const f of files) {
                const src = fs.readFileSync(f, 'utf8');
                let n = 0;
                for (const m of src.matchAll(/\baction\s*:\s*'([A-Za-z0-9_]+)'/g)) { add(m[1], f); n++; }        // { action: 'x' }
                for (const m of src.matchAll(/\b\w*[aA]ction\s*===?\s*'([A-Za-z0-9_]+)'/g)) { add(m[1], f); n++; } // emailAction === 'x'
                if (/\b(webhookFetch|syncFetch)\(/.test(src) && !f.endsWith(path.join('core', 'webhook.js'))) callers.push({ f: path.relative(jsRoot.pathname, f), n });
            }
            // The action lists webhook.js keeps (retry-safe, sync, email)
            const wh = fs.readFileSync(new URL('../js/core/webhook.js', import.meta.url), 'utf8');
            for (const blk of wh.matchAll(/const WEBHOOK_(RETRY_SAFE|SYNC_ACTIONS|EMAIL_ACTIONS)\s*=([\s\S]*?);/g)) {
                for (const m of blk[2].matchAll(/'([a-z][a-z0-9_]*)'/g)) add(m[1], 'core/webhook.js');
                if (blk[1] === 'EMAIL_ACTIONS') for (const m of blk[2].matchAll(/^\s*([a-z][a-z0-9_]*)\s*:/gm)) add(m[1], 'core/webhook.js');
            }
            // Where each action's data goes. A new action fails here until it is mapped and on the consent screen.
            const DEST = {
                check_form_submissions: 'webhook',
                save_to_drive: 'drive', load_from_drive: 'drive',
                list_classroom_courses: 'classroom', list_classroom_coursework: 'classroom', list_classroom_topics: 'classroom',
                list_classroom_students: 'classroom', create_classroom_topic: 'classroom', create_classroom_coursework: 'classroom',
                update_classroom_coursework: 'classroom', create_classroom_rubric: 'classroom', push_to_classroom: 'classroom',
                sync_to_hub_sheet: 'hub',
                send_immediate: 'email', queue_absence: 'email', cancel_absence: 'email', update_absence_missed: 'email',
                send_queued_now: 'email', send_absence_summary: 'email', send_roster_notifications: 'email', send_feedback: 'email'
            };
            const NOT_WEBHOOK = { joined: 'teamHistory rows', left: 'teamHistory rows' };
            const unmapped = [...found.keys()].filter(a => !(a in DEST) && !(a in NOT_WEBHOOK));
            assert(unmapped.length === 0, 'webhook action(s) not in the destination table: ' + unmapped.map(a => `${a} (${[...found.get(a)].join(', ')})`).join('; '));
            const stale = Object.keys(DEST).filter(a => !found.has(a));
            assert(stale.length === 0, 'the destination table names actions the code no longer has: ' + stale.join(', '));
            const silent = callers.filter(c => c.n === 0).map(c => c.f);
            assert(callers.length >= 8 && silent.length === 0, 'a webhook caller whose action the test cannot read: ' + JSON.stringify({ callers: callers.length, silent }));

            const { context, page, errors } = await openApp(browser, base);
            await page.evaluate(() => { router.navigate('settings'); pages.settings.handleAutomationsToggle(true); });
            await page.waitForFunction(() => !document.getElementById('modal-ferpa-agreement').classList.contains('hidden'));
            const shown = await page.evaluate(() => [...document.querySelectorAll('#modal-ferpa-agreement [data-destination]')]
                .filter(li => li.getClientRects().length > 0).map(li => ({ key: li.dataset.destination, text: li.innerText })));
            const NAMES = { webhook: /webhook/i, drive: /Drive sync file/, classroom: /Classroom/, hub: /Student Hub sheet/, email: /email/i };
            const needed = new Set(['webhook', ...Object.values(DEST)]);
            for (const d of needed) {
                const li = shown.find(s => s.key === d);
                assert(li, `the consent screen does not list "${d}" (shown: ${JSON.stringify(shown.map(s => s.key))})`);
                assert(NAMES[d].test(li.text), `the consent line for "${d}" does not name it: ${li.text}`);
            }
            // Cancel leaves automations off, as before
            await page.evaluate(() => pages.settings.declineFerpa());
            assert(await page.evaluate(() => localStorage.getItem('automations-enabled') !== 'true'), 'Cancel turned automations on');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'automations off: no automatic sync call reaches the webhook; Sync Now and Check for Updates still work (s390)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass' };
            const { context, page, errors } = await openApp(browser, base, { stub, localStorageInit: ls });
            const count = () => ({ pull: stub.callsFor('load_from_drive').length, push: stub.callsFor('save_to_drive').length });
            const waitFor = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end && !fn()) await page.waitForTimeout(100); return fn(); };
            // Control: with automations on, the on-load pull reaches the webhook
            assert(await waitFor(() => count().pull >= 1), 'setup: the on-load pull did not reach the webhook with automations on');
            // She turns automations off (the toggle's own handler); the openApp init script must not turn them back on at reload
            await page.evaluate(() => { router.navigate('settings'); pages.settings.handleAutomationsToggle(false); });
            await context.addInitScript(() => localStorage.setItem('automations-enabled', 'false'));
            const before = count();
            // An edit (upload delay shortened), the back-online upload, and a reload
            await page.evaluate(async () => {
                driveSync.DEBOUNCE_MS = 200;
                await db.students.add({ firstName: 'Ola', lastName: 'Fakeperson', name: 'Ola Fakeperson', email: 'ola@example.test', status: 'active', createdAt: new Date().toISOString() });
            });
            await page.waitForTimeout(1500);
            await page.evaluate(() => window.dispatchEvent(new Event('online')));
            await page.waitForTimeout(800);
            const afterEdit = count();
            assert(afterEdit.push === before.push, `an automatic upload reached the webhook with automations off: ${afterEdit.push - before.push}`);
            const status = await page.evaluate(() => { driveSync.updateSyncStatusUI(); const el = document.getElementById('drive-sync-auto-off'); return el ? { text: el.textContent, display: el.style.display } : null; });
            assert(status && status.display !== 'none' && /Sync Now still works/.test(status.text), 'the sync card does not say automatic sync is off: ' + JSON.stringify(status));
            await page.reload({ waitUntil: 'load' });
            await waitForStartup(page);
            await page.waitForTimeout(1500);
            await page.evaluate(() => pages.dashboard.doPullRefresh());
            const afterReload = count();
            assert(afterReload.pull === before.pull && afterReload.push === before.push,
                `an automatic sync call reached the webhook after a reload with automations off: ${JSON.stringify({ before, afterReload })}`);
            // What she presses still works: Check for Updates downloads, Sync Now downloads then uploads
            await page.evaluate(() => driveSyncPull.checkOnLoad({ manual: true }));
            assert(count().pull === before.pull + 1, 'Check for Updates did not download with automations off');
            await page.evaluate(() => driveSyncNow());
            const afterNow = count();
            assert(afterNow.pull === before.pull + 2 && afterNow.push === before.push + 1, 'Sync Now did not download and upload: ' + JSON.stringify({ before, afterNow }));
            // Automations back on: automatic upload resumes (proves the shortened edit path really uploads)
            await page.evaluate(async () => {
                pages.settings.acceptFerpa();
                driveSync.DEBOUNCE_MS = 200;
                await db.students.add({ firstName: 'Pim', lastName: 'Fakeperson', name: 'Pim Fakeperson', email: 'pim@example.test', status: 'active', createdAt: new Date().toISOString() });
            });
            assert(await waitFor(() => count().push === afterNow.push + 1), 'with automations back on, the edit was not uploaded');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i337: Google Drive Sync is the first section in Settings > Data',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            await page.evaluate(() => router.navigate('settings'));
            await page.click('button.tab-btn:has-text("Data")');
            await page.waitForSelector('#settings-tab-data:not(.hidden)');
            const order = await page.evaluate(() => [...document.querySelectorAll('#settings-tab-data > .card')]
                .map(c => (c.querySelector('.card__header h3') || {}).textContent || '').map(t => t.trim()));
            assert(order[0] === '🔄 Google Drive Sync', 'first card is not Google Drive Sync: ' + JSON.stringify(order));
            assert(order.filter(t => t === '🔄 Google Drive Sync').length === 1, 'Google Drive Sync card appears more than once: ' + JSON.stringify(order));
            // Same section, moved whole: its controls live inside the first card and are visible
            const inside = await page.evaluate(() => {
                const first = document.querySelector('#settings-tab-data > .card');
                return ['drive-sync-toggle', 'drive-sync-password-input', 'drive-upload-only-btn', 'drive-sync-last-push', 'drive-sync-last-pull'].every(id => first.contains(document.getElementById(id)));
            });
            assert(inside, 'the Drive sync controls are not inside the first Data card');
            const top = await page.evaluate(() => {
                const r = id => document.getElementById(id).getBoundingClientRect().top;
                return { drive: r('drive-sync-toggle'), check: r('data-check-card') };
            });
            assert(top.drive < top.check, 'Drive sync is not above Data check on screen: ' + JSON.stringify(top));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i335: behind list: missing graded work past due shows; ungraded, turned-in, absent, excused and archived students do not',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const today = '2026-11-04';   // a Wednesday
                const st = (id, firstName, extra = {}) => ({ id, firstName, lastName: 'Fakeperson', status: 'active', ...extra });
                const d = {
                    periodYearMap: { 3: 7, wildcat: 7 },
                    classes: [{ id: 7, name: 'Fake Engineering' }],
                    students: [st(1, 'Ada'), st(2, 'Ben'), st(3, 'Cal'), st(4, 'Dee'), st(5, 'Eve', { status: 'archived' }), st(6, 'Fay'), st(9, 'Gus', { deletedAt: '2026-10-01' })],
                    enrollments: [1, 2, 3, 4, 5, 6, 9].map(studentId => ({ studentId, period: '3', schoolYear: '2026-2027' }))
                        .concat([{ studentId: 1, period: '3', schoolYear: '2025-2026' }]),
                    activities: [
                        { id: 10, classId: 7, name: 'Fake Bridge Lab', scoringType: 'points', endDate: '2026-11-02', status: 'active' },
                        { id: 11, classId: 7, name: 'Fake Warm-up', scoringType: 'complete-incomplete', endDate: '2026-11-02', status: 'active' },   // ungraded
                        { id: 12, classId: 7, name: 'Fake Form Lab', scoringType: 'complete-incomplete', formUrl: 'https://docs.google.com/forms/d/e/fake/viewform', endDate: '2026-11-03', status: 'active' },
                        { id: 13, classId: 7, name: 'Fake Future Lab', scoringType: 'points', endDate: '2026-11-06', status: 'active' },   // not due yet
                        { id: 14, classId: 7, name: 'Fake Due Today', scoringType: 'points', endDate: '2026-11-04', status: 'active' },     // due today: not late
                        { id: 15, classId: 7, name: 'Fake Archived', scoringType: 'points', endDate: '2026-10-20', status: 'archived' },
                        { id: 16, classId: 8, name: 'Fake Other Class', scoringType: 'points', endDate: '2026-10-20', status: 'active' }
                    ],
                    checkpoints: [], completions: [], teams: [], teamMembers: [],
                    submissions: [
                        { activityId: 10, studentId: 2, status: 'graded' },
                        { activityId: 10, studentId: 3, status: 'in-progress' },
                        { activityId: 10, studentId: 6, status: 'submitted', deletedAt: '2026-11-03' },   // removed: still missing
                        { activityId: 12, studentId: 1, status: 'submitted', formResponses: { answers: [] } },
                        { activityId: 12, studentId: 2, status: 'submitted' },   // turned in, but no form response
                        { activityId: 12, studentId: 3, status: 'graded' }       // graded by hand: done
                    ],
                    attendanceToday: [
                        { studentId: 4, date: today, period: '3', status: 'absent' },
                        { studentId: 6, date: today, period: '3', status: 'excused' },
                        { studentId: 1, date: today, period: 'wildcat', status: 'absent' }   // the flex period doesn't count
                    ],
                    activeYear: '2026-2027'
                };
                const out = behindList.compute(d, today, []);
                return {
                    periods: out.map(p => p.period),
                    lines: out[0].missing.map(m => `${m.name}|${m.activityName}|${m.reason}|${m.daysLate}`),
                    counts: out[0].counts,
                    text: behindList.countsText(out[0]),
                    graded: [behindList.isGradedActivity({ scoringType: 'complete-incomplete' }), behindList.isGradedActivity({ scoringType: 'complete-incomplete', defaultPoints: 10 }),
                        behindList.isGradedActivity({ scoringType: 'rubric' }), behindList.isGradedActivity({ classroomLinks: { c1: 'w1' } }), behindList.isGradedActivity({ scoringType: 'points', status: 'archived' })]
                };
            });
            assert(JSON.stringify(r.periods) === '["3"]', 'periods (no flex period): ' + JSON.stringify(r.periods));
            const want = [
                'Ada Fakeperson|Fake Bridge Lab|no turn-in recorded|2',
                'Ben Fakeperson|Fake Form Lab|no form response|1',
                'Cal Fakeperson|Fake Bridge Lab|no turn-in recorded|2'
            ];
            assert(JSON.stringify(r.lines) === JSON.stringify(want), 'missing lines: ' + JSON.stringify(r.lines));
            assert(r.counts.missing === 3 && r.counts.students === 3 && r.counts.teams === 0 && r.text === '3 missing', 'counts: ' + JSON.stringify(r) );
            assert(JSON.stringify(r.graded) === '[false,true,true,true,false]', 'isGradedActivity: ' + JSON.stringify(r.graded));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i335: behind list: the reason says "no turn-in recorded", plus "(Classroom not checked)" on a Classroom assignment with no Form',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const today = '2026-11-04';   // a Wednesday
                const d = {
                    periodYearMap: { 2: 7 },
                    classes: [{ id: 7, name: 'Fake Engineering' }],
                    students: [{ id: 1, firstName: 'Ada', lastName: 'Fakeperson', status: 'active' }],
                    enrollments: [{ studentId: 1, period: '2', schoolYear: '2026-2027' }],
                    activities: [
                        { id: 20, classId: 7, name: 'Fake A Points Lab', scoringType: 'points', endDate: '2026-11-02', status: 'active' },
                        { id: 21, classId: 7, name: 'Fake B Classroom Lab', scoringType: 'complete-incomplete', classroomLinks: { 'fake-course': 'fake-work' }, endDate: '2026-11-02', status: 'active' },
                        { id: 22, classId: 7, name: 'Fake C Classroom Form Lab', scoringType: 'complete-incomplete', classroomLinks: { 'fake-course': 'fake-work-2' }, formUrl: 'https://docs.google.com/forms/d/e/fake/viewform', endDate: '2026-11-02', status: 'active' },
                        { id: 23, classId: 7, name: 'Fake D Points Classroom Lab', scoringType: 'points', classroomLinks: { 'fake-course': 'fake-work-3' }, endDate: '2026-11-02', status: 'active' },
                        { id: 24, classId: 7, name: 'Fake E Empty Links Lab', scoringType: 'points', classroomLinks: {}, endDate: '2026-11-02', status: 'active' }
                    ],
                    checkpoints: [], completions: [], teams: [], teamMembers: [], submissions: [], attendanceToday: [],
                    activeYear: '2026-2027'
                };
                const out = behindList.compute(d, today, []);
                return { reasons: out[0].missing.map(m => `${m.activityName}|${m.reason}`), line: behindList.missingLine(out[0].missing[1], today) };
            });
            const want = [
                'Fake A Points Lab|no turn-in recorded',
                'Fake B Classroom Lab|no turn-in recorded (Classroom not checked)',
                'Fake C Classroom Form Lab|no turn-in recorded',
                'Fake D Points Classroom Lab|no turn-in recorded (Classroom not checked)',
                'Fake E Empty Links Lab|no turn-in recorded'
            ];
            assert(JSON.stringify(r.reasons) === JSON.stringify(want), 'reasons: ' + JSON.stringify(r.reasons));
            assert(!r.reasons.some(x => /not turned in/.test(x)), 'the untrue words are still used: ' + JSON.stringify(r.reasons));
            assert(r.line === 'Ada Fakeperson: Fake B Classroom Lab (no turn-in recorded (Classroom not checked); due Mon, 2 school days late)', 'line: ' + r.line);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i335: behind list: a team late on a checkpoint counts school days only (weekends and no-school days skipped)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const ni = [{ start: '2026-11-09', type: 'no-school' }, { start: '2026-11-10', type: 'delay-2hr' }, { start: '2026-11-23', end: '2026-11-27', type: 'break' }];
                const L = (due, today) => behindList.schoolDaysLate(due, today, ni);
                const days = {
                    tueWed: L('2026-11-03', '2026-11-04'),     // 1
                    friMon: L('2026-10-30', '2026-11-02'),     // 1 (weekend skipped)
                    friSat: L('2026-11-06', '2026-11-07'),     // 0 (no school day yet)
                    friTue: L('2026-11-06', '2026-11-10'),     // 1 (Mon no school; a delay is a school day)
                    breakOver: L('2026-11-20', '2026-11-30'),  // 1 (Thanksgiving break skipped)
                    sameDay: L('2026-11-04', '2026-11-04'),    // 0
                    future: L('2026-11-05', '2026-11-04')      // 0
                };
                const today = '2026-11-04';
                const st = (id, firstName) => ({ id, firstName, lastName: 'Fakeperson', status: 'active' });
                const d = {
                    periodYearMap: { 2: 7 },
                    classes: [{ id: 7, name: 'Fake Engineering' }],
                    students: [1, 2, 3, 4, 5, 6].map(i => st(i, 'Kid' + i)),
                    enrollments: [1, 2, 3, 4, 5, 6].map(studentId => ({ studentId, period: '2' })),
                    activities: [
                        { id: 20, classId: 7, name: 'Fake Robot Contract', scoringType: 'points', startDate: '2026-10-26', endDate: '2026-11-13', status: 'active' },
                        { id: 21, classId: 7, name: 'Fake Ended Contract', scoringType: 'complete-incomplete', startDate: '2026-10-01', endDate: '2026-10-20', status: 'active' }
                    ],
                    checkpoints: [
                        { id: 1, activityId: 20, number: 1, title: 'Sketch', suggestedDate: '2026-10-28' },
                        { id: 2, activityId: 20, number: 2, title: 'Prototype', suggestedDate: '2026-11-03' },
                        { id: 3, activityId: 20, number: 3, title: 'Test', suggestedDate: '2026-11-04' },   // due today: not late
                        { id: 4, activityId: 21, number: 1, title: 'Old', suggestedDate: '2026-10-10' }      // assignment over
                    ],
                    teams: [
                        { id: 31, name: 'Fake Team Alpha', classId: 7, period: '2' },
                        { id: 32, name: 'Fake Team Beta', classId: 7, period: '2' },
                        { id: 33, name: 'Fake Team Gamma', classId: 7, period: '2' },
                        { id: 34, name: 'Fake Team Delta', classId: 7, period: '5' }   // another period
                    ],
                    teamMembers: [
                        { teamId: 31, studentId: 1 }, { teamId: 31, studentId: 2 },
                        { teamId: 32, studentId: 3 }, { teamId: 32, studentId: 4 },
                        { teamId: 33, studentId: 5 }, { teamId: 34, studentId: 6 }
                    ],
                    completions: [
                        { checkpointId: 1, studentId: 1, completed: true },   // Alpha ticked CP 1 (one member is enough)
                        { checkpointId: 2, studentId: 2, completed: false },  // ...but not CP 2
                        { checkpointId: 1, studentId: 3, completed: true },
                        { checkpointId: 2, studentId: 4, completed: true }    // Beta is on time
                    ],
                    submissions: [],
                    attendanceToday: [{ studentId: 5, date: today, period: '2', status: 'absent' }],   // Gamma's only member is away
                    activeYear: '2026-2027'
                };
                const out = behindList.compute(d, today, ni);
                const p = out[0];
                return { days, teams: p.teams.map(t => behindList.teamLine(t, today)), counts: p.counts, text: behindList.countsText(p), missing: p.missing.length };
            });
            assert(JSON.stringify(r.days) === JSON.stringify({ tueWed: 1, friMon: 1, friSat: 0, friTue: 1, breakOver: 1, sameDay: 0, future: 0 }), 'school days late: ' + JSON.stringify(r.days));
            assert(JSON.stringify(r.teams) === JSON.stringify(['Fake Team Alpha: Fake Robot Contract, CP 2 Prototype was due Tue: 1 school day late']), 'team lines: ' + JSON.stringify(r.teams));
            assert(r.counts.teams === 1 && r.text === '1 team late' && r.missing === 0, 'counts: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i335: dashboard behind card and period pop-up show counts only until Show names; the pop-up shows once per period start (device-only)',
        fn: async ({ browser, base }) => {
            // Wednesday 4 Nov 2026, 7:50 in New York, before period 1 (8:00-8:50)
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-11-04T07:50:00-05:00' });
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ classId, teamId, s }) => {
                const now = new Date().toISOString();
                await db.settings.put({ key: 'bell-schedules', value: { normal: { 1: { start: '08:00', end: '08:50' }, 2: { start: '08:54', end: '09:44' } } } });
                const lab = await db.activities.add({ name: 'Fake Bridge Lab', classId, startDate: '2026-10-26', endDate: '2026-11-02', status: 'active', scoringType: 'points', defaultPoints: 20, createdAt: now, updatedAt: now });
                await db.submissions.add({ activityId: lab, studentId: s[0], status: 'graded', submittedAt: now, createdAt: now });   // Ada: done
                await db.attendance.add({ studentId: s[2], date: '2026-11-04', period: '1', status: 'absent', createdAt: now });     // Maya: away
                const contract = await db.activities.add({ name: 'Fake Robot Contract', classId, startDate: '2026-10-26', endDate: '2026-11-13', status: 'active', scoringType: 'points', createdAt: now, updatedAt: now });
                await db.checkpoints.add({ activityId: contract, number: 2, title: 'Fake Prototype', suggestedDate: '2026-11-03', createdAt: now });
                return teamId;
            }, { classId: ids.classId, teamId: ids.teamId, s: ids.studentIds });
            await page.evaluate(() => { router.navigate('dashboard'); return pages.dashboard.render(); });
            await page.waitForTimeout(500);
            assert(await page.evaluate(() => document.getElementById('modal-behind-period').classList.contains('hidden') && !localStorage.getItem('behind-popup-shown')), 'a pop-up before the period started');
            // Period 1 starts: the dashboard's minute tick sees it and shows the pop-up
            await page.clock.runFor(12 * 60 * 1000);   // 8:02
            await page.waitForFunction(() => !document.getElementById('modal-behind-period').classList.contains('hidden'), null, { timeout: 5000 });
            const snap = () => page.evaluate(() => ({
                card: document.getElementById('dashboard-behind-list').textContent.replace(/\s+/g, ' ').trim(),
                pop: document.getElementById('behind-popup-body').textContent.replace(/\s+/g, ' ').trim(),
                title: document.getElementById('behind-popup-title').textContent,
                open: !document.getElementById('modal-behind-period').classList.contains('hidden'),
                stored: localStorage.getItem('behind-popup-shown')
            }));
            const names = /Liam|Noah|Maya|Ada|Test Team A/;
            let v = await snap();
            assert(v.open && v.title === 'Period 1: who is behind', 'pop-up title: ' + JSON.stringify(v));
            assert(/Period 1/.test(v.pop) && /2 missing, 1 team late/.test(v.pop) && !names.test(v.pop), 'pop-up should show counts only: ' + v.pop);
            assert(/Period 1/.test(v.card) && /2 missing, 1 team late/.test(v.card) && !names.test(v.card), 'card should show counts only: ' + v.card);
            assert(JSON.stringify(JSON.parse(v.stored)) === JSON.stringify({ date: '2026-11-04', periods: ['1'] }), 'device-only memory: ' + v.stored);
            await page.click('#behind-popup-names-btn');
            v = await snap();
            assert(/Liam O'Brien: Fake Bridge Lab \(no turn-in recorded; due Mon, 2 school days late\)/.test(v.pop) && /Noah Fixture: Fake Bridge Lab/.test(v.pop), 'pop-up names: ' + v.pop);
            assert(/Test Team A: Fake Robot Contract, CP 2 Fake Prototype was due Tue: 1 school day late/.test(v.pop), 'pop-up team line: ' + v.pop);
            assert(!/Maya|Ada/.test(v.pop), 'absent or done students listed: ' + v.pop);
            assert(!names.test(v.card), 'Show names in the pop-up revealed the card too: ' + v.card);
            await page.click('#modal-behind-period .modal__footer .btn--primary');
            v = await snap();
            assert(!v.open && v.pop === '', 'Dismiss did not close and clear the pop-up');
            // The card: counts until its own Show names
            await page.click('#behind-names-btn');
            v = await snap();
            assert(/Liam O'Brien: Fake Bridge Lab/.test(v.card) && /Test Team A/.test(v.card), 'card names: ' + v.card);
            // Same period again (the minute tick, a re-render): no second pop-up
            await page.evaluate(async () => { await pages.dashboard.updateCurrentPeriod(); await pages.dashboard.render(); await pages.dashboard.updateCurrentPeriod(); });
            await page.waitForTimeout(500);
            v = await snap();
            assert(!v.open, 'the pop-up showed twice for one period start');
            assert(!names.test(v.card), 'a re-render should hide the names again: ' + v.card);
            // Period 2 starts: shown for it (same class in this fake set up), once
            await page.evaluate(async () => { const m = (await db.settings.get('period-year-map')).value; await db.settings.put({ key: 'period-year-map', value: { ...m, 2: m[1] } }); });
            await page.evaluate(async () => { const y = await getActiveSchoolYear(); for (const e of await db.enrollments.toArray()) await db.enrollments.add({ studentId: e.studentId, period: '2', schoolYear: y, createdAt: new Date().toISOString() }); });
            await page.clock.runFor(53 * 60 * 1000);   // 8:55
            const lockedAt855 = await page.evaluate(() => { const l = document.getElementById('pin-lock-screen'); return !!(l.style.display && l.style.display !== 'none'); });
            // The 15-minute idle PIN lock is on by now: no pop-up behind it, and it waits for the unlock
            assert(lockedAt855, 'expected the idle PIN lock at 8:55');
            await page.evaluate(() => pages.dashboard.updateCurrentPeriod());
            await page.waitForTimeout(300);
            assert((await snap()).open === false && JSON.parse((await snap()).stored).periods.join() === '1', 'a pop-up behind the PIN screen');
            await page.evaluate(() => pinLock.unlock());
            await page.clock.runFor(61000);   // the next minute tick
            await page.waitForFunction(() => !document.getElementById('modal-behind-period').classList.contains('hidden'), null, { timeout: 5000 });
            v = await snap();
            assert(v.title === 'Period 2: who is behind' && JSON.parse(v.stored).periods.join() === '1,2', 'period 2 pop-up: ' + JSON.stringify(v));
            assert(!names.test(v.pop), 'the period 2 pop-up should open with counts only: ' + v.pop);
            await page.evaluate(() => pages.dashboard.hideBehindPopup());
            await page.evaluate(() => pages.dashboard.updateCurrentPeriod());
            await page.waitForTimeout(300);
            assert(!(await snap()).open, 'period 2 pop-up shown twice');
            // Nothing synced was written: no alerts added by the behind list, nothing in settings
            const after = await page.evaluate(async () => ({ alerts: await db.alerts.toArray(), settings: (await db.settings.toArray()).map(x => x.key) }));
            assert(!after.alerts.some(a => /behind-list|missing/.test(a.alertKey || '')) && !after.settings.some(k => /behind/.test(k)), 'behind list wrote to the database: ' + JSON.stringify(after));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i334: progress report: each rated skill with its level and dated trend oldest first; marks equal the Progressbook export; three lowest (ties by name); next steps never read contract teacher-only descriptors (i410 amendment); comment shown, not stored; nothing written',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await i334Seed(page);
            const dump = () => page.evaluate(async () => {
                const out = {};
                for (const t of db.tables) out[t.name] = await t.toArray();
                return JSON.stringify(out);
            });
            // The Progressbook export's marks for Ada (its preview reads only)
            const pb = await page.evaluate(async ({ classId, ada }) => {
                await progressbookExport.open(classId);
                const row = progressbookExport._last.rows.find(r => String(r.studentId) === String(ada));
                const engine = (await masteryEngine.recomputeAll(classId)).students.find(s => String(s.studentId) === String(ada));
                progressbookExport.close();
                return { technical: progressbookExport.mark(row.technical), professional: progressbookExport.mark(row.professional), eT: engine.technical.grade, eP: engine.professional.grade };
            }, { classId: ids.classId, ada: ids.studentIds[0] });
            const before = await dump();
            const counts = () => page.evaluate(async () => Object.fromEntries(await Promise.all(db.tables.map(async t => [t.name, await t.count()]))));
            const countsBefore = await counts();
            const lsBefore = await page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort()));

            // From the student page
            await page.evaluate(id => viewStudent(id), ids.studentIds[0]);
            await page.waitForSelector('#student-print-progress');
            await page.click('#student-print-progress');
            await page.waitForSelector('#progress-report-sheet .progress-report__head');
            const r = await page.evaluate(() => ({
                name: document.querySelector('.progress-report__name').textContent,
                rows: [...document.querySelectorAll('#progress-report-sheet .progress-report__skill')].map(tr => [...tr.cells].map(c => c.textContent.trim()).join(' | ')),
                tech: document.querySelector('#progress-report-mark-technical strong').textContent,
                prof: document.querySelector('#progress-report-mark-professional strong').textContent,
                labels: [...document.querySelectorAll('.progress-report__mark span')].map(s => s.textContent),
                next: [...document.querySelectorAll('.progress-report__next-item')].map(li => li.textContent.trim()),
                commentHidden: document.getElementById('progress-report-comment-block').classList.contains('hidden'),
                italic: document.querySelectorAll('#progress-report-sheet i').length
            }));
            assert(r.name === 'Ada Tester', 'name: ' + r.name);
            const want = [
                'Fake Alpha <i>x</i> | Beginning | Beginning (Oct 5)',
                'Fake Beta | Beginning | Beginning (Oct 6)',
                'Fake Strong | Advanced | Proficient (Oct 3) → Advanced (Oct 9)',
                'Fake Wiring | Proficient | Developing (Oct 2) → Proficient (Oct 20)',
                'Fake Prof High | Proficient | Proficient (Oct 4)',
                'Fake Prof Low | Developing | Developing (Oct 7)'
            ];
            assert(JSON.stringify(r.rows) === JSON.stringify(want), 'skill rows:\n' + r.rows.join('\n'));
            assert(r.italic === 0, 'a skill name was not escaped');
            assert(JSON.stringify(r.labels) === JSON.stringify(['Engineering Skills', 'Professional Practice']), 'labels ' + r.labels);
            assert(r.tech === pb.technical && r.prof === pb.professional, `marks ${r.tech}/${r.prof} vs export ${pb.technical}/${pb.professional}`);
            assert(Number(r.tech) === Math.round(pb.eT * 100) / 100 && Number(r.prof) === Math.round(pb.eP * 100) / 100, 'marks differ from the engine');
            // Technical: 50, 50, 100 (85 then up 0.65 -> 94.75), 79.75 -> mean 68.625 -> 68.63; Professional: 85, 70 -> 77.5
            assert(r.tech === '68.63' && r.prof === '77.5', 'expected 68.63 / 77.5, got ' + r.tech + ' / ' + r.prof);
            assert(r.next.length === 3, 'next steps: ' + r.next.length);
            // i410 amendment (META, Dec 8): the seed's contract levelDescriptors are teacher-only and never print;
            // these fake names aren't Draft 3 skills, so each next step is the fixed sentence
            const FALLBACK = await page.evaluate(() => progressReport.FALLBACK);
            assert(r.next[0] === 'Fake Alpha <i>x</i> (now Beginning), to reach Developing: ' + FALLBACK, 'lowest 1: ' + r.next[0]);
            assert(r.next[1] === 'Fake Beta (now Beginning), to reach Developing: ' + FALLBACK, 'lowest 2 (tie, by name, fallback): ' + r.next[1]);
            assert(r.next[2] === 'Fake Prof Low (now Developing), to reach Proficient: ' + FALLBACK, 'lowest 3: ' + r.next[2]);
            assert(!/Fake: (measures twice|this class says|the other class says|not the next level)/.test(await page.evaluate(() => document.getElementById('progress-report-sheet').textContent)), 'a contract descriptor printed');
            assert(r.commentHidden, 'an empty comment should not print');

            // The comment: shown on the sheet, one line
            await page.fill('#progress-report-comment', 'Fake comment:  great   week…');
            const c = await page.evaluate(() => ({ text: document.getElementById('progress-report-comment-text').textContent, hidden: document.getElementById('progress-report-comment-block').classList.contains('hidden') }));
            assert(c.text === 'Fake comment: great week…' && !c.hidden, 'comment: ' + JSON.stringify(c));

            // Print: the app chrome is hidden, only the sheet shows
            await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
            await page.click('#progress-report-print');
            assert(await page.evaluate(() => window.__printed) === 1, 'Print did not call window.print');
            await page.emulateMedia({ media: 'print' });
            const vis = await page.evaluate(() => {
                const shown = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
                return {
                    header: shown(document.querySelector('header.header')), sidebar: shown(document.getElementById('sidebar')),
                    page: shown(document.getElementById('page-student-detail')), toolbar: shown(document.querySelector('.progress-report__toolbar')),
                    toasts: shown(document.getElementById('toast-container')), toggle: shown(document.getElementById('sidebar-toggle')),
                    sheet: shown(document.getElementById('progress-report-sheet')), comment: shown(document.getElementById('progress-report-comment-block'))
                };
            });
            assert(!vis.header && !vis.sidebar && !vis.page && !vis.toolbar && !vis.toasts && !vis.toggle && vis.sheet && vis.comment, 'print view: ' + JSON.stringify(vis));
            await page.emulateMedia({ media: 'screen' });

            await page.click('#progress-report-close');
            assert(await page.evaluate(() => !document.getElementById('progress-report-screen') && !document.body.classList.contains('progress-report-open')), 'Close left the report open');
            // Nothing written: every table the same, no new localStorage key (the comment is not stored)
            assert(JSON.stringify(await counts()) === JSON.stringify(countsBefore), 'table counts changed');
            assert(await dump() === before, 'the database changed');
            assert(await page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort())) === lsBefore, 'localStorage changed');
            assert(!(await page.evaluate(() => JSON.stringify(localStorage))).includes('Fake comment'), 'the comment was stored');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i334: progress report build(): trend follows observedAt, removed and retired ratings left out, Advanced is the top, class not graded by skills shows no marks',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const student = { id: 7, firstName: 'Fake', lastName: 'Pupil' };
                const skills = [{ id: 1, name: 'Fake A', category: 'Design' }, { id: 2, name: 'Fake B', category: 'Professional' }, { id: 3, name: 'Fake Gone', category: 'Design', retiredAt: '2026-10-01' }];
                const obs = [
                    { id: 1, studentId: 7, skillId: 1, rating: 'Advanced', createdAt: '2026-10-20T16:00:00Z' },
                    { id: 2, studentId: 7, skillId: 1, rating: 'Beginning', createdAt: '2026-10-21T16:00:00Z', observedAt: '2026-10-01' },
                    { id: 3, studentId: 7, skillId: 1, rating: 'Proficient', createdAt: '2026-10-22T16:00:00Z', deletedAt: '2026-10-23' },
                    { id: 4, studentId: 7, skillId: 2, rating: 'Advanced', createdAt: '2026-10-05T16:00:00Z' },
                    { id: 5, studentId: 7, skillId: 3, rating: 'Advanced', createdAt: '2026-10-05T16:00:00Z' },
                    { id: 6, studentId: 8, skillId: 2, rating: 'Beginning', createdAt: '2026-10-05T16:00:00Z' }
                ];
                const out = progressReport.build({ student, classId: 1, className: 'Fake Class', skills, observations: obs, activities: [], result: null, mode: 'off', today: '2026-11-05', comment: ' line one\nline two ' });
                return { out, html: progressReport.html(out) };
            });
            assert(r.out.technical.length === 1 && r.out.technical[0].trendText === 'Beginning (Oct 1) → Advanced (Oct 20)', 'trend: ' + JSON.stringify(r.out.technical));
            assert(r.out.professional.length === 1 && r.out.professional[0].level === 'Advanced', 'professional: ' + JSON.stringify(r.out.professional));
            assert(!r.out.marks.graded && r.out.marks.technical.mark === '' && /not graded by skills/.test(r.html), 'ungraded class marks: ' + JSON.stringify(r.out.marks));
            const top = r.out.lowest.find(x => x.skillId === '2');
            assert(top && top.next === null && /top level/.test(top.text), 'Advanced: ' + JSON.stringify(r.out.lowest));
            assert(r.out.comment === 'line one line two', 'comment: ' + r.out.comment);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "end class (i392): a team is in a period's list only through this year's enrollments; a row with no year counts",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId }) => {
                const now = new Date().toISOString(); const year = await getActiveSchoolYear();
                const prior = year === '2025-2026' ? '2024-2025' : '2025-2026';
                await db.settings.put({ key: 'period-year-map', value: { 1: classId, 2: classId } });
                const stu = (n) => db.students.add({ firstName: 'Fake', lastName: n, name: 'Fake ' + n, email: n.toLowerCase() + '@example.test', classId, status: 'active', createdAt: now });
                const team = async (name, members) => { const t = await db.teams.add({ name, classId, createdAt: now }); for (const m of members) await db.teamMembers.add({ teamId: t, studentId: m }); return t; };
                const moved = await stu('Moved');
                await db.enrollments.add({ studentId: moved, period: '1', schoolYear: year, createdAt: now });
                await db.enrollments.add({ studentId: moved, period: '2', schoolYear: prior, createdAt: now });
                await team('Fake Team Lastyear', [moved]);
                const noyear = await stu('Noyear');
                await db.enrollments.add({ studentId: noyear, period: '2', createdAt: now });
                await team('Fake Team Noyear', [noyear]);
                const sel = document.getElementById('end-class-period');
                for (const v of ['1', '2']) if (![...sel.options].some(o => o.value === v)) { const o = document.createElement('option'); o.value = v; o.textContent = v; sel.appendChild(o); }
                const list = async p => { sel.value = p; await modals.loadEndClassTeams(); return [...document.querySelectorAll('#end-class-teams-list span')].map(s => s.textContent.trim()); };
                return { p1: await list('1'), p2: await list('2') };
            }, { classId: ids.classId });
            assert(!r.p2.includes('Fake Team Lastyear'), 'a prior-year row pulled the team into period 2: ' + r.p2.join(', '));
            assert(r.p1.includes('Fake Team Lastyear'), 'this-year member should keep the team in period 1: ' + r.p1.join(', '));
            assert(r.p2.includes('Fake Team Noyear'), 'a row with no school year should count as this year: ' + r.p2.join(', '));
            assert(r.p1.includes('Test Team A') && !r.p2.includes('Test Team A'), 'seed team: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "end class (i392): deleted students, enrollments with no student and deleted teams don't pull a team into a period's list",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId }) => {
                const now = new Date().toISOString(); const year = await getActiveSchoolYear();
                await db.settings.put({ key: 'period-year-map', value: { 1: classId, 2: classId } });
                const stu = (n, extra = {}) => db.students.add({ firstName: 'Fake', lastName: n, name: 'Fake ' + n, email: n.toLowerCase() + '@example.test', classId, status: 'active', createdAt: now, ...extra });
                const team = async (name, members, extra = {}) => { const t = await db.teams.add({ name, classId, createdAt: now, ...extra }); for (const m of members) await db.teamMembers.add({ teamId: t, studentId: m }); return t; };
                const enroll = sid => db.enrollments.add({ studentId: sid, period: '2', schoolYear: year, createdAt: now });
                const gone = await stu('Gone', { deletedAt: now }); await enroll(gone); await team('Fake Team Deletedat', [gone]);
                const gone2 = await stu('Gonetoo', { status: 'deleted' }); await enroll(gone2); await team('Fake Team Statusdeleted', [gone2]);
                await enroll(987654); await team('Fake Team Nostudent', [987654]);
                const live = await stu('Live'); await enroll(live);
                await team('Fake Team Live', [live]);
                await team('Fake Team Removed', [live], { deletedAt: now });
                const sel = document.getElementById('end-class-period');
                if (![...sel.options].some(o => o.value === '2')) { const o = document.createElement('option'); o.value = '2'; o.textContent = '2'; sel.appendChild(o); }
                sel.value = '2'; await modals.loadEndClassTeams();
                return [...document.querySelectorAll('#end-class-teams-list span')].map(s => s.textContent.trim());
            }, { classId: ids.classId });
            assert(r.includes('Fake Team Live'), 'live team missing: ' + r.join(', '));
            for (const n of ['Fake Team Deletedat', 'Fake Team Statusdeleted', 'Fake Team Nostudent', 'Fake Team Removed']) assert(!r.includes(n), n + ' should not be listed: ' + r.join(', '));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "end class (i402): the Wildcat student list reads only this year's live enrollments of live students",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId }) => {
                const now = new Date().toISOString(); const year = await getActiveSchoolYear();
                const prior = year === '2025-2026' ? '2024-2025' : '2025-2026';
                await db.settings.put({ key: 'period-year-map', value: { 1: classId, 2: classId } });
                const stu = (n, extra = {}) => db.students.add({ firstName: 'Fake', lastName: n, name: 'Fake ' + n, email: n.toLowerCase() + '@example.test', classId, status: 'active', createdAt: now, ...extra });
                const moved = await stu('Moved');
                await db.enrollments.add({ studentId: moved, period: '1', schoolYear: year, createdAt: now });
                await db.enrollments.add({ studentId: moved, period: '2', schoolYear: prior, createdAt: now });
                const noyear = await stu('Noyear');
                await db.enrollments.add({ studentId: noyear, period: '2', createdAt: now });
                const gone = await stu('Gone', { deletedAt: now });
                await db.enrollments.add({ studentId: gone, period: '2', schoolYear: year, createdAt: now });
                const gone2 = await stu('Gonetoo', { status: 'deleted' });
                await db.enrollments.add({ studentId: gone2, period: '2', schoolYear: year, createdAt: now });
                const dropped = await stu('Dropped');
                await db.enrollments.add({ studentId: dropped, period: '2', schoolYear: year, createdAt: now, deletedAt: now });
                const sel = document.getElementById('end-class-period');
                for (const v of ['1', '2']) if (![...sel.options].some(o => o.value === v)) { const o = document.createElement('option'); o.value = v; o.textContent = v; sel.appendChild(o); }
                const list = async p => { sel.value = p; await modals.loadEndClassTeams(); return [...document.querySelectorAll('#end-class-wildcat-list label')].map(l => l.textContent.trim()); };
                return { p1: await list('1'), p2: await list('2') };
            }, { classId: ids.classId });
            const has = (arr, n) => arr.some(t => t.includes(n));
            assert(!has(r.p2, 'Moved'), 'a prior-year row put the student in period 2\'s Wildcat list: ' + r.p2.join(', '));
            assert(has(r.p1, 'Moved'), 'this-year enrollment should keep the student in period 1: ' + r.p1.join(', '));
            assert(has(r.p2, 'Noyear'), 'a row with no school year should count as this year: ' + r.p2.join(', '));
            for (const n of ['Gone', 'Gonetoo', 'Dropped']) assert(!r.p2.some(t => t.endsWith(n)), n + ' should not be in the Wildcat list: ' + r.p2.join(', '));
            assert(has(r.p1, 'Tester') && !has(r.p2, 'Tester'), 'seed students: ' + JSON.stringify(r));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "students page (i402): period chips and the period filter read only this year's live enrollments (each period once)",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId }) => {
                const now = new Date().toISOString(); const year = await getActiveSchoolYear();
                const prior = year === '2025-2026' ? '2024-2025' : '2025-2026';
                await db.settings.put({ key: 'period-year-map', value: { 1: classId, 2: classId, 3: classId } });
                const stu = n => db.students.add({ firstName: 'Fake', lastName: n, name: 'Fake ' + n, email: n.toLowerCase() + '@example.test', classId, status: 'active', createdAt: now });
                const moved = await stu('Moved');
                await db.enrollments.add({ studentId: moved, period: '1', schoolYear: year, createdAt: now });
                await db.enrollments.add({ studentId: moved, period: '2', schoolYear: prior, classId, createdAt: now });
                const twice = await stu('Twice');
                await db.enrollments.add({ studentId: twice, period: '1', schoolYear: year, createdAt: now });
                await db.enrollments.add({ studentId: twice, period: '1', schoolYear: year, createdAt: now });
                const dropped = await stu('Dropped');
                await db.enrollments.add({ studentId: dropped, period: '1', schoolYear: year, createdAt: now });
                await db.enrollments.add({ studentId: dropped, period: '2', schoolYear: year, createdAt: now, deletedAt: now });
                const noyear = await stu('Noyear');
                await db.enrollments.add({ studentId: noyear, period: '3', createdAt: now });
                const cards = async () => {
                    await pages.students.render();
                    const out = {};
                    document.querySelectorAll('#students-grid .student-card').forEach(c => {
                        const name = c.querySelector('h4').textContent.trim();
                        out[name] = [...c.querySelectorAll('.student-card__info p')].map(p => p.innerText.trim()).join(' | ');
                    });
                    return out;
                };
                pages.students.currentFilter = 'active';
                const sel = document.getElementById('period-select');
                for (const v of ['', '2']) if (![...sel.options].some(o => o.value === v)) { const o = document.createElement('option'); o.value = v; o.textContent = v || 'All'; sel.appendChild(o); }
                sel.value = '';
                const all = await cards();
                sel.value = '2';
                const p2 = await cards();
                sel.value = '';
                return { all, p2: Object.keys(p2) };
            }, { classId: ids.classId });
            const card = n => { const k = Object.keys(r.all).find(x => x.includes(n)); return k ? r.all[k] : null; };
            assert(card('Moved') !== null && /Period 1/.test(card('Moved')) && !/Period 2/.test(card('Moved')), 'Moved card should show only this year\'s Period 1: ' + card('Moved'));
            assert(card('Twice') !== null && (card('Twice').match(/Period 1/g) || []).length === 1, 'Twice card should show Period 1 once: ' + card('Twice'));
            assert(card('Dropped') !== null && !/Period 2/.test(card('Dropped')), 'a deleted enrollment should not show: ' + card('Dropped'));
            assert(card('Noyear') !== null && /Period 3/.test(card('Noyear')), 'a row with no school year counts as this year: ' + card('Noyear'));
            assert(!r.p2.some(n => n.includes('Moved') || n.includes('Dropped')), 'period 2 filter lists last year\'s or deleted rows: ' + r.p2.join(', '));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i396 case A: behind list: missing work shows through school day 10 after the due date and not on day 11 (a no-school day inside the window is skipped)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const ni = [{ start: '2026-11-11', type: 'no-school' }];   // Wednesday inside the window
                const d = {
                    periodYearMap: { 4: 7 },
                    classes: [{ id: 7, name: 'Fake Engineering' }],
                    students: [{ id: 1, firstName: 'Ada', lastName: 'Fakeperson', status: 'active' }],
                    enrollments: [{ studentId: 1, period: '4', schoolYear: '2026-2027' }],
                    activities: [{ id: 30, classId: 7, name: 'Fake Window Lab', scoringType: 'points', endDate: '2026-11-02', status: 'active' }],
                    checkpoints: [], completions: [], teams: [], teamMembers: [], submissions: [], attendanceToday: [],
                    activeYear: '2026-2027'
                };
                const at = today => behindList.compute(d, today, ni)[0];
                const day10 = at('2026-11-17'), day11 = at('2026-11-18');
                // The same Nov 17 without the no-school day is school day 11: off (proves the day is skipped)
                const noCal = behindList.compute(d, '2026-11-17', [])[0];
                return {
                    noCal: noCal.missing.length,
                    constant: behindList.WINDOW_SCHOOL_DAYS,
                    day10: day10.missing.map(m => m.daysLate), day11: day11.missing.length,
                    countsOnly: behindList.periodHtml(day10, '2026-11-17', false)
                };
            });
            assert(JSON.stringify(r.day10) === '[10]', 'school day 10 should still show: ' + JSON.stringify(r.day10));
            assert(r.day11 === 0, 'school day 11 should be off the list, got ' + r.day11);
            assert(r.noCal === 0, 'without the no-school day, Nov 17 is school day 11 and should be off, got ' + r.noCal);
            assert(r.constant === 10, 'window constant: ' + r.constant);
            assert(!/Ada|Fakeperson|Fake Window Lab/.test(r.countsOnly) && /1 missing/.test(r.countsOnly), 'counts-only view changed: ' + r.countsOnly);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i396 case B: behind list: a completed or an archived assignment never shows (missing work and late teams), even set to "Keep until turned in"',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const today = '2026-11-05';   // 3 school days after Nov 2: inside the window
                const pts = (id, name, extra) => ({ id, classId: 7, name, scoringType: 'points', startDate: '2026-10-20', endDate: '2026-11-02', status: 'active', ...extra });
                const d = {
                    periodYearMap: { 4: 7 },
                    classes: [{ id: 7, name: 'Fake Engineering' }],
                    students: [1, 2].map(id => ({ id, firstName: 'Kid' + id, lastName: 'Fakeperson', status: 'active' })),
                    enrollments: [1, 2].map(studentId => ({ studentId, period: '4', schoolYear: '2026-2027' })),
                    activities: [
                        pts(43, 'Fake Completed', { status: 'completed' }),
                        pts(44, 'Fake Archived', { status: 'archived' }),
                        pts(47, 'Fake Completed Always', { status: 'completed', behindListMode: 'always' }),
                        pts(48, 'Fake Archived Always', { status: 'archived', behindListMode: 'always' }),
                        pts(46, 'Fake Recent Active'),                                     // control: shows
                        pts(50, 'Fake Open Active', { endDate: '2026-12-11' }),            // control: team late shows
                        pts(52, 'Fake Open Completed', { endDate: '2026-12-11', status: 'completed' }),
                        pts(53, 'Fake Open Archived', { endDate: '2026-12-11', status: 'archived' })
                    ],
                    checkpoints: [50, 52, 53].map(a => ({ id: a * 10, activityId: a, number: 1, title: 'Plan', suggestedDate: '2026-11-03' })),
                    completions: [],
                    teams: [{ id: 61, name: 'Fake Team Alpha', classId: 7, period: '4' }],
                    teamMembers: [{ teamId: 61, studentId: 1 }, { teamId: 61, studentId: 2 }],
                    submissions: [], attendanceToday: [], activeYear: '2026-2027'
                };
                const p = behindList.compute(d, today, [])[0];
                return {
                    missing: [...new Set(p.missing.map(m => m.activityName))],
                    teams: p.teams.map(t => t.activityName),
                    active: typeof behindList.isActiveActivity !== 'function' ? null : [behindList.isActiveActivity({}), behindList.isActiveActivity({ status: 'active' }), behindList.isActiveActivity({ status: 'completed' }), behindList.isActiveActivity({ status: 'archived' }), behindList.isActiveActivity({ status: 'active', deletedAt: 'x' })]
                };
            });
            assert(JSON.stringify(r.missing) === JSON.stringify(['Fake Recent Active']), 'missing work from: ' + JSON.stringify(r.missing));
            assert(JSON.stringify(r.teams) === JSON.stringify(['Fake Open Active']), 'teams late on: ' + JSON.stringify(r.teams));
            assert(JSON.stringify(r.active) === JSON.stringify([true, true, false, false, false]), 'isActiveActivity: ' + JSON.stringify(r.active));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i396 case C: behind list: "Keep until turned in" still shows past school day 10; Automatic (and an unknown value) does not',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const pts = (id, name, extra) => ({ id, classId: 7, name, scoringType: 'points', startDate: '2026-10-20', endDate: '2026-11-02', status: 'active', ...extra });
                const d = {
                    periodYearMap: { 4: 7 },
                    classes: [{ id: 7, name: 'Fake Engineering' }],
                    students: [{ id: 1, firstName: 'Kid1', lastName: 'Fakeperson', status: 'active' }],
                    enrollments: [{ studentId: 1, period: '4', schoolYear: '2026-2027' }],
                    activities: [
                        pts(40, 'Fake Auto Old'),
                        pts(41, 'Fake Always Old', { behindListMode: 'always' }),
                        pts(45, 'Fake Bad Mode', { behindListMode: 'sometimes' })
                    ],
                    checkpoints: [], completions: [], teams: [], teamMembers: [],
                    submissions: [], attendanceToday: [], activeYear: '2026-2027'
                };
                const at = today => behindList.compute(d, today, [])[0].missing.map(m => m.activityName + ':' + m.daysLate);
                return {
                    day11: at('2026-11-17'), day17: at('2026-11-25'),
                    modes: typeof behindList.modeOf !== 'function' ? null : [behindList.modeOf({}), behindList.modeOf({ behindListMode: 'always' }), behindList.modeOf({ behindListMode: 'x' })]
                };
            });
            assert(JSON.stringify(r.day11) === JSON.stringify(['Fake Always Old:11']), 'day 11: ' + JSON.stringify(r.day11));
            assert(JSON.stringify(r.day17) === JSON.stringify(['Fake Always Old:17']), 'day 17: ' + JSON.stringify(r.day17));
            assert(JSON.stringify(r.modes) === JSON.stringify(['auto', 'always', 'auto']), 'modeOf: ' + JSON.stringify(r.modes));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i396 case D: behind list: "Leave off" never shows, for missing work or late teams, inside the window',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const pts = (id, name, extra) => ({ id, classId: 7, name, scoringType: 'points', startDate: '2026-10-20', endDate: '2026-11-02', status: 'active', ...extra });
                const d = {
                    periodYearMap: { 4: 7 },
                    classes: [{ id: 7, name: 'Fake Engineering' }],
                    students: [1, 2].map(id => ({ id, firstName: 'Kid' + id, lastName: 'Fakeperson', status: 'active' })),
                    enrollments: [1, 2].map(studentId => ({ studentId, period: '4', schoolYear: '2026-2027' })),
                    activities: [
                        pts(42, 'Fake Off Recent', { behindListMode: 'off' }),
                        pts(46, 'Fake Auto Recent'),
                        pts(50, 'Fake Open Auto', { endDate: '2026-12-11' }),
                        pts(51, 'Fake Open Off', { endDate: '2026-12-11', behindListMode: 'off' })
                    ],
                    checkpoints: [50, 51].map(a => ({ id: a * 10, activityId: a, number: 1, title: 'Plan', suggestedDate: '2026-11-03' })),
                    completions: [],
                    teams: [{ id: 61, name: 'Fake Team Alpha', classId: 7, period: '4' }],
                    teamMembers: [{ teamId: 61, studentId: 1 }, { teamId: 61, studentId: 2 }],
                    submissions: [], attendanceToday: [], activeYear: '2026-2027'
                };
                const p = behindList.compute(d, '2026-11-05', [])[0];
                return { missing: [...new Set(p.missing.map(m => m.activityName))], teams: p.teams.map(t => t.activityName) };
            });
            assert(JSON.stringify(r.missing) === JSON.stringify(['Fake Auto Recent']), 'missing work from: ' + JSON.stringify(r.missing));
            assert(JSON.stringify(r.teams) === JSON.stringify(['Fake Open Auto']), 'teams late on: ' + JSON.stringify(r.teams));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i396 case E: the Behind list switch: set on the Assignments card, shown there only when not Automatic, kept by Full Edit save and by a re-import that leaves it out',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const mode = id => page.evaluate(async id => (await db.activities.get(id)).behindListMode, id);
            // A Full Edit save of an assignment never switched writes no field
            await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
            await page.waitForFunction(() => document.getElementById('fe-behind-list-mode') && document.getElementById('fe-name').value, null, { timeout: 5000 });
            await page.waitForTimeout(300);
            const feShown = await page.evaluate(() => document.getElementById('fe-behind-list-mode').value);
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(800);
            const afterPlainSave = await mode(ids.activityId);
            // The card: no line while Automatic; the button shows the choice; choosing saves it
            const card = await page.evaluate(async id => {
                pages.activities.currentFilter = 'all';
                router.navigate('activities');
                await new Promise(r => setTimeout(r, 600));
                const lineBefore = document.querySelectorAll('.behind-mode-line').length;
                pages.activities.toggleBehindMode(id);
                const row = document.getElementById('behind-mode-row-' + id);
                const opts = [...document.querySelectorAll('#behind-mode-' + id + ' option')].map(o => o.textContent);
                await pages.activities.setBehindListMode(id, 'always');
                await new Promise(r => setTimeout(r, 300));
                const line = [...document.querySelectorAll('.behind-mode-line')].map(p => p.textContent.trim());
                return { lineBefore, rowShown: row && row.style.display, opts, line };
            }, ids.activityId);
            const afterCard = await mode(ids.activityId);
            // Full Edit shows it and keeps it; changing it there saves the new choice
            await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
            await page.waitForFunction(() => document.getElementById('fe-name').value, null, { timeout: 5000 });
            await page.waitForTimeout(300);
            const feLoaded = await page.evaluate(() => document.getElementById('fe-behind-list-mode').value);
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(800);
            const afterKeepSave = await mode(ids.activityId);
            await page.evaluate(id => modals.openFullEdit(id), ids.activityId);
            await page.waitForFunction(() => document.getElementById('fe-name').value, null, { timeout: 5000 });
            await page.waitForTimeout(300);
            await page.evaluate(() => { document.getElementById('fe-behind-list-mode').value = 'off'; });
            await page.evaluate(() => pages.activityEdit.save());
            await page.waitForTimeout(800);
            const afterChange = await mode(ids.activityId);
            // A contract re-import that doesn't mention it keeps it
            const ri = await page.evaluate(async () => {
                const imp = async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); };
                router.navigate('settings');
                const cps = [{ number: 1, title: 'Plan' }, { number: 2, title: 'Build' }];
                await imp({ contractCode: 'E9-FAKE-I396', checkpoints: cps });
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-I396');
                await pages.activities.setBehindListMode(act.id, 'off');
                await imp({ contractCode: 'E9-FAKE-I396', checkpoints: cps.map(c => ({ ...c, description: c.title + ' v2' })) });
                const again = await db.activities.get(act.id);
                return { mode: again.behindListMode, count: (await db.activities.toArray()).filter(x => x.contractCode === 'E9-FAKE-I396').length };
            });
            assert(feShown === 'auto' && afterPlainSave === undefined, `a never-switched assignment: Full Edit showed ${feShown}, save wrote ${afterPlainSave}`);
            assert(card.lineBefore === 0, 'the card shows the choice while Automatic');
            assert(card.rowShown === 'flex' && JSON.stringify(card.opts) === JSON.stringify(['Automatic (2 school weeks)', 'Keep until turned in', 'Leave off']), 'card control: ' + JSON.stringify(card));
            assert(afterCard === 'always' && JSON.stringify(card.line) === JSON.stringify(['Behind list: Keep until turned in']), 'card save: ' + afterCard + ' ' + JSON.stringify(card.line));
            assert(feLoaded === 'always' && afterKeepSave === 'always', `Full Edit: loaded ${feLoaded}, after save ${afterKeepSave}`);
            assert(afterChange === 'off', 'Full Edit change: ' + afterChange);
            assert(ri.count === 1 && ri.mode === 'off', 're-import: ' + JSON.stringify(ri));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'identity cutover Preview (i394): a student only the iPad has is a STOP; a tasks-only difference reads "may differ"; a row deleted on the iPad and absent here is not listed',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'false', 'drive-sync-password': 'test-sync-pass' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            // The iPad starts as an exact copy of the PC: same ids, same epoch
            await seedFakeData(pc.page);
            const copy = await pc.page.evaluate(async () => {
                await db.settings.put({ key: 'sync-epoch', value: { id: 'skills-draft3-2026-11', at: '2026-10-12T20:14:00.000Z' }, createdAt: '2026-10-12T20:14:00.000Z', updatedAt: '2026-10-12T20:14:00.000Z' });
                const f = {}; for (const t of db.tables) f[t.name] = await t.toArray(); return f;
            });
            await ipad.page.evaluate(async f => {
                await db.transaction('rw', db.tables, async () => {
                    syncHooks.markBulk();
                    for (const t of db.tables) { await t.clear(); if (f[t.name] && f[t.name].length) await t.bulkAdd(f[t.name]); }
                });
            }, copy);
            const preview = () => pc.page.evaluate(async () => { const r = await identityMigration.preview(); const t = identityMigration._lastReport; return { stop: r.stop, rec: t.slice(t.indexOf('Reconciliation')) }; });
            const upload = page => page.evaluate(async () => { localStorage.setItem('drive-sync-enabled', 'true'); driveSync._dirty = true; await driveSync.push({ manual: true }); localStorage.setItem('drive-sync-enabled', 'false'); });
            // 1. Only a task (and a note deleted on the iPad) differ: "may differ", no STOP, the deleted note not listed
            const t1 = await ipad.page.evaluate(async () => {
                const t = new Date().toISOString();
                const task = await db.tasks.add({ title: 'Fake task', status: 'pending', createdAt: t, updatedAt: t });
                const note = await db.notes.add({ entityType: 'class', entityId: 1, content: 'Fake deleted note', createdAt: t, updatedAt: t, deletedAt: t });
                return { task, note };
            });
            await upload(ipad.page);
            const p1 = await preview();
            const taskLine = (p1.rec.split('\n').find(l => /tasks:/.test(l)) || '').trim();
            assert(new RegExp('^≠ tasks: \\d+ \\(iPad ids [0-9, ]*\\b' + t1.task + '\\b[0-9, ]*\\) \\(may differ\\)$').test(taskLine), 'tasks line: ' + JSON.stringify(taskLine) + ' in ' + p1.rec);
            assert(!/⚠️ tasks/.test(p1.rec), 'tasks shown as a warning: ' + p1.rec);
            assert(!/notes:/.test(p1.rec), 'a note deleted on the iPad and absent here is listed: ' + p1.rec);
            assert(!p1.stop && !/⛔/.test(p1.rec), 'tasks-only should not stop: ' + p1.rec);
            // 2. A student only the iPad has: STOP, with a STOP line
            const sIpad = await ipad.page.evaluate(async () => db.students.add({ firstName: 'Fake', lastName: 'OnlyIPad', name: 'Fake OnlyIPad', status: 'active', anonId: 'STU-TEST-OI' }));
            assert(await pc.page.evaluate(async id => !(await db.students.get(id)), sIpad), 'setup: the PC should not have that student id');
            await upload(ipad.page);
            const p2 = await preview();
            assert(p2.stop, 'an iPad-only student should STOP the Preview: ' + p2.rec);
            assert(p2.rec.includes(`⛔ STOP students: 1 (iPad ids ${sIpad}) only on the iPad (the re-seed would delete them; P19's roster repair first)`) && !/⚠️ students/.test(p2.rec), 'student line: ' + p2.rec);
            assert(!/Fake|OnlyIPad/.test(p1.rec + p2.rec), 'a report shows a name');
            assert(real(pc.errors).length === 0 && real(ipad.errors).length === 0, 'page errors: ' + real(pc.errors).concat(real(ipad.errors)).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'identity cutover Preview (i393): rows the pull stored under another id are not collisions; content only the iPad has is listed; a student id collision still STOPs; Preview changes nothing',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls });
            const ipad = await openApp(browser, base, { stub, localStorageInit: ls });
            await ipad.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            // The iPad starts as an exact copy of the PC (as after the Oct 12 re-seed): same ids, same epoch
            const ids = await seedFakeData(pc.page);
            const copy = await pc.page.evaluate(async () => {
                await db.transaction('rw', db.tables, async () => {
                    syncHooks.markBulk();
                    const cls = (await db.classes.toArray())[0].id;
                    for (let i = 5; i <= 8; i++) await db.students.add({ firstName: 'Fake', lastName: 'Student' + i, name: 'Fake Student' + i, classId: cls, status: 'active', anonId: 'STU-TEST-' + i, createdAt: '2026-09-01T12:00:00.000Z', updatedAt: '2026-09-01T12:00:00.000Z' });
                    await db.skills.add({ name: 'Fake Skill', category: 'Design', createdAt: '2026-09-01T12:00:00.000Z' });
                    await db.settings.put({ key: 'sync-epoch', value: { id: 'skills-draft3-2026-11', at: '2026-10-12T20:14:00.000Z' }, createdAt: '2026-10-12T20:14:00.000Z', updatedAt: '2026-10-12T20:14:00.000Z' });
                });
                const f = {}; for (const t of db.tables) f[t.name] = await t.toArray(); return f;
            });
            await ipad.page.evaluate(async f => {
                await db.transaction('rw', db.tables, async () => {
                    syncHooks.markBulk();
                    for (const t of db.tables) { await t.clear(); if (f[t.name] && f[t.name].length) await t.bulkAdd(f[t.name]); }
                });
            }, copy);
            const sids = copy.students.map(s => s.id);
            const skillId = copy.skills[0].id;
            // Class work on both devices before either pulls the other's, written as the pages write it
            const work = (page, w) => page.evaluate(async w => {
                const wait = () => new Promise(r => setTimeout(r, 3));
                for (const sid of w.att) { const t = new Date().toISOString(); await db.attendance.add({ studentId: String(sid), date: '2026-11-16', period: w.period, createdAt: t, status: 'present', lateTime: null, updatedAt: t }); await wait(); }
                for (const sid of w.cps) { const t = new Date().toISOString(); await db.checkpointCompletions.add({ checkpointId: w.cp, studentId: sid, completed: true, completedAt: t, pacing: 'on-time', createdAt: t, updatedAt: t }); await wait(); }
                const t = new Date().toISOString();
                await db.skillObservations.add({ studentId: w.rate, skillId: w.skillId, activityId: w.aid, checkpointId: w.cp, rating: 'Proficient', evidenceType: 'checkpoint_conversation', originalRating: 'Proficient', createdAt: t, updatedAt: t });
                await db.skillLevels.add({ studentId: w.rate, skillId: w.skillId, level: 'Proficient', demonstratedIn: w.aid, demonstratedAt: t, createdAt: t, updatedAt: t });
                await db.wildcatSchedule.add({ studentId: w.rate, targetDate: '2026-11-18', status: 'pending', createdAt: t, updatedAt: t });
                await db.teamMembers.add({ teamId: w.teamId, studentId: w.member, createdAt: t });
            }, { ...w, skillId, aid: ids.activityId, cp: ids.checkpointIds[0], teamId: ids.teamId });
            await work(pc.page, { period: '1', att: sids.slice(0, 4), cps: sids.slice(0, 2), rate: sids[0], member: sids[2] });
            await work(ipad.page, { period: '3', att: sids.slice(4, 8), cps: sids.slice(4, 6), rate: sids[4], member: sids[3] });
            const syncNow = page => page.evaluate(() => driveSyncNow());
            await syncNow(pc.page); await syncNow(ipad.page); await syncNow(pc.page);
            const counts = page => page.evaluate(async () => { const o = {}; for (const t of db.tables) if (!['activityLog', 'alerts'].includes(t.name)) o[t.name] = await t.count(); return o; });
            assert(JSON.stringify(await counts(pc.page)) === JSON.stringify(await counts(ipad.page)), 'setup: counts differ after the sync round');
            const sameIdOtherRecord = await pc.page.evaluate(async () => (await db.attendance.get(1)).period);
            assert(sameIdOtherRecord === '1' && await ipad.page.evaluate(async () => (await db.attendance.get(1)).period) === '3', 'setup: attendance id 1 should be a different record on each device');
            const snap = page => page.evaluate(async () => { const o = {}; for (const t of db.tables) o[t.name] = await t.toArray(); for (let i = 0; i < localStorage.length; i++) o['ls:' + localStorage.key(i)] = localStorage.getItem(localStorage.key(i)); return JSON.stringify(o); });
            for (const p of [pc.page, ipad.page]) await p.evaluate(() => localStorage.setItem('drive-sync-enabled', 'false'));
            const preview = () => pc.page.evaluate(async () => { const r = await identityMigration.preview(); const t = identityMigration._lastReport; return { stop: r.stop, rec: t.slice(t.indexOf('Reconciliation')) }; });
            const before = await snap(pc.page); const driveBefore = JSON.stringify(stub.driveFiles);
            const p1 = await preview();
            assert(await snap(pc.page) === before && JSON.stringify(stub.driveFiles) === driveBefore, 'Preview changed something');
            assert(p1.rec.startsWith("Reconciliation with the iPad's Drive copy: no rows made separately on both devices with the same id.") && !/⚠️|⛔/.test(p1.rec) && !p1.stop,
                'after a clean sync round, rows stored under other ids were flagged: ' + p1.rec);
            // The iPad marks a new row, changes a status and writes a note, then uploads; the PC ticks a completion and doesn't upload
            const ipadIds = await ipad.page.evaluate(async sid => {
                const t = new Date().toISOString();
                const a = await db.attendance.add({ studentId: String(sid), date: '2026-11-19', period: '3', createdAt: t, status: 'present', lateTime: null, updatedAt: t });
                const old = await db.attendance.where('date').equals('2026-11-16').filter(x => x.period === '3').first();
                await new Promise(r => setTimeout(r, 5));
                await db.attendance.update(old.id, { status: 'absent' });
                const n = await db.notes.add({ entityType: 'student', entityId: sid, content: 'Fake note', createdAt: t });
                localStorage.setItem('drive-sync-enabled', 'true'); driveSync._dirty = true; await driveSync.push({ manual: true }); localStorage.setItem('drive-sync-enabled', 'false');
                return { a, changed: old.id, n };
            }, sids[6]);
            await pc.page.evaluate(async ({ sid, cp }) => { const t = new Date().toISOString(); await db.checkpointCompletions.add({ checkpointId: cp, studentId: sid, completed: true, completedAt: t, createdAt: t, updatedAt: t }); }, { sid: sids[7], cp: ids.checkpointIds[0] });
            const p2 = await preview();
            const attIds = [ipadIds.changed, ipadIds.a].sort((x, y) => x - y).join(', ');
            assert(p2.rec.includes("Reconciliation with the iPad's Drive copy: rows whose content isn't on this PC:") &&
                p2.rec.includes(`⚠️ attendance: 2 (iPad ids ${attIds}) (the re-seed would delete them)`) &&
                p2.rec.includes(`⚠️ notes: 1 (iPad ids ${ipadIds.n}) (the re-seed would delete them)`) &&
                !/checkpointCompletions|same id made separately|⛔/.test(p2.rec) && !p2.stop, 'iPad-only content: ' + p2.rec);
            // A student made separately on both devices with the same id still stops the Preview
            const sPc = await pc.page.evaluate(async () => db.students.add({ firstName: 'Fake', lastName: 'OnPC', name: 'Fake OnPC', status: 'active', anonId: 'STU-TEST-P' }));
            const sIpad = await ipad.page.evaluate(async () => { const id = await db.students.add({ firstName: 'Fake', lastName: 'OnIPad', name: 'Fake OnIPad', status: 'active', anonId: 'STU-TEST-I' }); localStorage.setItem('drive-sync-enabled', 'true'); driveSync._dirty = true; await driveSync.push({ manual: true }); localStorage.setItem('drive-sync-enabled', 'false'); return id; });
            assert(sPc === sIpad, 'setup: the two students should share an id');
            const p3 = await preview();
            assert(p3.stop && p3.rec.includes(`⛔ STOP students: ids ${sPc} (P19's roster repair first)`) && !/⚠️ students/.test(p3.rec), 'student collision: ' + p3.rec);
            assert(!/Fake|Tester|O'Brien|Sample|Fixture/.test(p1.rec + p2.rec + p3.rec), 'a report shows a name');
            assert(real(pc.errors).length === 0 && real(ipad.errors).length === 0, 'page errors: ' + real(pc.errors).concat(real(ipad.errors)).join(' | '));
            await pc.context.close(); await ipad.context.close();
        }
    },
    {
        name: 'auto-backups (i412): a page opened at 9 AM and left open saves the noon and 4 PM snapshots, and checks each slot once a day',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-12-01T09:00:00-05:00' });
            await seedFakeData(page);
            await page.evaluate(() => { window.__runs = 0; const orig = autoBackup.runIfDue.bind(autoBackup); autoBackup.runIfDue = async () => { window.__runs++; return orig(); }; });
            const slots = () => page.evaluate(async () => (await backupDb.backups.toArray()).map(b => b.localDate + ' ' + b.slot).sort().join(', '));
            assert(await slots() === '', '9:00 open made a backup: ' + await slots());
            await page.clock.runFor(3 * 3600 * 1000 + 2 * 60 * 1000);   // 12:02
            await page.waitForTimeout(1500);
            assert(await slots() === '2026-12-01 noon', 'at 12:02, page open since 9:00: ' + (await slots() || 'no backups'));
            await page.clock.runFor(60 * 60 * 1000);   // 13:02: no new snapshot, and no new check
            await page.waitForTimeout(500);
            const runsNoon = await page.evaluate(() => window.__runs);
            assert(runsNoon === 1, `runIfDue ran ${runsNoon} times between 12:00 and 13:02 (expected 1)`);
            await page.clock.runFor(3 * 3600 * 1000);   // 16:02
            await page.waitForTimeout(1500);
            assert(await slots() === '2026-12-01 4pm, 2026-12-01 noon', 'at 16:02: ' + await slots());
            assert(await page.evaluate(() => window.__runs) === 2, 'runIfDue runs by 16:02: ' + await page.evaluate(() => window.__runs));
            assert(!(await page.evaluate(() => localStorage.getItem('auto-backup-last-failure'))), 'a failure was recorded');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'auto-backups (i412): at her data size (about 20.9 million characters) a page left open since morning saves the noon snapshot',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-12-01T11:58:00-05:00' });
            const size = await page.evaluate(async () => {
                const pad = 'x'.repeat(10000); const rows = [];
                for (let i = 0; i < 2050; i++) rows.push({ entityType: 'fake', entityId: i, content: 'Fake note ' + i + ' ' + pad, createdAt: new Date().toISOString() });
                await db.notes.bulkAdd(rows);
                const d = {}; for (const t of db.tables) d[t.name] = await t.toArray(); return JSON.stringify(d).length;
            });
            assert(size > 20000000, 'fake data too small: ' + size);
            assert(await page.evaluate(() => backupDb.backups.count()) === 0, '11:58 open made a backup');
            await page.clock.runFor(4 * 60 * 1000);   // 12:02
            for (let i = 0; i < 60 && !(await page.evaluate(() => backupDb.backups.count())); i++) await page.waitForTimeout(500);   // real time: the save takes 1-2 s at this size
            const rows = await page.evaluate(async () => (await backupDb.backups.toArray()).map(b => ({ d: b.localDate, s: b.slot, n: b.size })));
            assert(rows.length === 1 && rows[0].d === '2026-12-01' && rows[0].s === 'noon' && rows[0].n > 20000000, 'at 12:02: ' + JSON.stringify(rows));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i410: progress report: a fake student at Beginning, Developing, Proficient and Advanced shows each skill\'s Now and Next lines from the Draft 3 descriptions (no Next at Advanced); next steps use them; printable; nothing written',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await i410Seed(page);
            const dump = () => page.evaluate(async () => {
                const out = {};
                for (const t of db.tables) out[t.name] = await t.toArray();
                return JSON.stringify(out);
            });
            const counts = () => page.evaluate(async () => Object.fromEntries(await Promise.all(db.tables.map(async t => [t.name, await t.count()]))));
            const before = await dump(), countsBefore = await counts();
            const lsBefore = await page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort()));

            await page.evaluate(id => viewStudent(id), ids.studentIds[0]);
            await page.waitForSelector('#student-print-progress');
            await page.click('#student-print-progress');
            await page.waitForSelector('#progress-report-sheet .progress-report__head');
            const blocks = await page.evaluate(() => [...document.querySelectorAll('#progress-report-sheet tbody.progress-report__block')].map(b => {
                const row = b.querySelector('.progress-report__skill');
                const now = b.querySelectorAll('.progress-report__now'), next = b.querySelectorAll('.progress-report__next-level');
                return { name: row.cells[0].textContent.trim(), level: row.cells[1].textContent.trim(), rows: b.rows.length,
                    now: [...now].map(x => x.textContent.trim()), next: [...next].map(x => x.textContent.trim()) };
            }));
            const want = {
        "Precision Measurement": {
            "level": "Beginning",
            "now": "Uses measuring tools incorrectly.",
            "next": "Developing",
            "nextText": "Reads tools with frequent errors; forgets to zero or convert."
        },
        "Shop & Electrical Safety": {
            "level": "Developing",
            "now": "Follows safety rules when reminded.",
            "next": "Proficient",
            "nextText": "Selects and uses PPE, safety equipment, and lockout/tagout, and operates tools safely without reminders."
        },
        "Teamwork & Collaboration": {
            "level": "Proficient",
            "now": "Contributes consistently, gives and receives feedback, respects differences, and resolves minor conflicts.",
            "next": "Advanced",
            "nextText": "Raises the whole team's performance and draws in quieter teammates."
        },
        "3D Solid Modeling (CAD)": {
            "level": "Advanced",
            "now": "Chooses efficient modeling strategies for unfamiliar parts and builds models that update cleanly when changed.",
            "next": null,
            "nextText": null
        }
    };
            for (const [name, w] of Object.entries(want)) {
                const b = blocks.find(x => x.name === name);
                assert(b, 'no block for ' + name + ': ' + JSON.stringify(blocks.map(x => x.name)));
                assert(b.level === w.level, `${name}: level cell ${b.level}, want ${w.level}`);
                assert(b.rows === 2 && b.now.length === 1 && b.now[0] === `Now (${w.level}): ${w.now}`, `${name}: Now line ${JSON.stringify(b.now)}`);
                if (w.next) assert(b.next.length === 1 && b.next[0] === `Next (${w.next}): ${w.nextText}`, `${name}: Next line ${JSON.stringify(b.next)}`);
                else assert(b.next.length === 0, `${name}: Advanced should have no Next line: ${JSON.stringify(b.next)}`);
            }
            assert(blocks.length === 4, 'blocks: ' + blocks.length);
            // Now uses the engine's level (the level the report already shows): the same as build()'s level
            const engine = await page.evaluate(async ({ s, c }) => (await progressReport.gather(s, c, '')), { s: ids.studentIds[0], c: ids.classId });
            for (const x of engine.technical.concat(engine.professional)) assert(want[x.name] && want[x.name].level === x.level, 'engine level ' + x.name + ' ' + x.level);
            // Next steps: the three lowest, each with the next level's Draft 3 description
            const nextSteps = await page.evaluate(() => [...document.querySelectorAll('.progress-report__next-item')].map(li => li.textContent.trim()));
            const lowest = ['Precision Measurement', 'Shop & Electrical Safety', 'Teamwork & Collaboration'];
            assert(JSON.stringify(nextSteps) === JSON.stringify(lowest.map(n => `${n} (now ${want[n].level}), to reach ${want[n].next}: ${want[n].nextText}`)), 'next steps:\n' + nextSteps.join('\n'));

            // Printable: description smaller than the skill name; a skill's block never splits across pages
            await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
            await page.click('#progress-report-print');
            assert(await page.evaluate(() => window.__printed) === 1, 'Print did not call window.print');
            await page.emulateMedia({ media: 'print' });
            const pr = await page.evaluate(() => {
                const b = document.querySelector('#progress-report-sheet tbody.progress-report__block');
                const px = el => parseFloat(getComputedStyle(el).fontSize);
                return { brk: getComputedStyle(b).breakInside, name: px(b.querySelector('.progress-report__skill td')), now: px(b.querySelector('.progress-report__now')),
                    shown: b.querySelector('.progress-report__now').getClientRects().length > 0 };
            });
            assert(pr.brk === 'avoid' && pr.now < pr.name && pr.shown, 'print layout: ' + JSON.stringify(pr));
            await page.emulateMedia({ media: 'screen' });
            await page.click('#progress-report-close');

            // Writes nothing (i334's check): same tables, rows and localStorage after opening and printing
            assert(JSON.stringify(await counts()) === JSON.stringify(countsBefore), 'table counts changed');
            assert(await dump() === before, 'the database changed');
            assert(await page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort())) === lsBefore, 'localStorage changed');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i410: progress report: a skill name differing only in capitals still gets its Now / Next lines; an unknown, old or spaced-differently name shows level and trend with no description lines',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const student = { id: 7, firstName: 'Fake', lastName: 'Pupil' };
                const skills = [
                    { id: 1, name: 'project MANAGEMENT', category: 'Professional' },
                    { id: 2, name: 'Fake Unknown Skill', category: 'Design' },
                    { id: 3, name: 'Design Iteration', category: 'Design' },
                    { id: 4, name: 'Precision  Measurement', category: 'Measurement' },
                    { id: 5, name: ' Precision Measurement', category: 'Measurement' }
                ];
                const obs = [1, 2, 3, 4, 5].map(k => ({ id: k, studentId: 7, skillId: k, rating: 'Developing', createdAt: '2026-10-20T16:00:00Z' }));
                const out = progressReport.build({ student, classId: 1, className: 'Fake Class', skills, observations: obs, activities: [], result: null, mode: 'off', today: '2026-12-08', comment: '' });
                const div = document.createElement('div');
                div.innerHTML = progressReport.html(out);
                const blocks = [...div.querySelectorAll('tbody.progress-report__block')].map(b => ({ id: b.querySelector('.progress-report__skill').dataset.skillId,
                    level: b.querySelector('.progress-report__level').textContent, trend: b.querySelector('.progress-report__trend').textContent, rows: b.rows.length, text: b.textContent }));
                return { blocks, pm: skillLevelAnchors.find('Project Management') };
            });
            const by = id => r.blocks.find(b => b.id === id);
            assert(r.blocks.length === 5, 'blocks: ' + JSON.stringify(r.blocks));
            const pm = by('1');
            assert(pm.rows === 2 && pm.text.includes(`Now (Developing): ${r.pm.developing}`) && pm.text.includes(`Next (Proficient): ${r.pm.proficient}`), 'capitals: ' + pm.text);
            for (const id of ['2', '3', '4', '5']) {
                const b = by(id);
                assert(b.rows === 1 && !/Now|Next \(/.test(b.text), 'unknown name ' + id + ' should show no description lines: ' + b.text);
                assert(b.level === 'Developing' && b.trend === 'Developing (Oct 20)', 'unknown name ' + id + ' level/trend: ' + JSON.stringify(b));
            }
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i410: skillLevelAnchors: all 46 Draft 3 skills load, each with exactly four non-empty levels, text identical to ShopFlow_Skill_Level_Anchors_Draft3_v1.json; every key is a stored name in a fake library migrated by the app',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const m = await page.evaluate(async () => {
                const keys = Object.keys(skillLevelAnchors.SKILLS);
                const bad = keys.filter(k => { const v = skillLevelAnchors.SKILLS[k]; const ks = Object.keys(v);
                    return ks.join() !== 'beginning,developing,proficient,advanced' || ks.some(x => typeof v[x] !== 'string' || !v[x].trim()); });
                const bytes = new TextEncoder().encode(JSON.stringify(skillLevelAnchors.SKILLS));
                const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
                return { n: keys.length, bad, sha, unique: new Set(keys.map(k => k.toLowerCase())).size };
            });
            assert(m.n === 46 && m.unique === 46 && m.bad.length === 0, 'module: ' + JSON.stringify(m));
            // SHA-256 of the JSON file's "skills" object, serialized compactly (no description reworded)
            assert(m.sha === 'bd8609474142b9319920d581a393fcba847d22c3ed38a96a8ef22e5c803cdf93', 'the descriptions differ from the Drive file: ' + m.sha);
            // A fake library built the way the app stores it: the Part-B-shaped fixture, migrated by the app's own tool
            await seedMigrationFixture(page, smFixture.full());
            const lib = await page.evaluate(async () => { const x = await skillsMigration.run(); const names = (await getVisibleSkills()).map(s => s.name);
                return { ok: x.ok, names, keysNotStored: Object.keys(skillLevelAnchors.SKILLS).filter(k => !names.includes(k)), storedNoMatch: names.filter(n => !skillLevelAnchors.find(n)) }; });
            assert(lib.ok && lib.names.length === 46, 'migration: ' + JSON.stringify({ ok: lib.ok, n: lib.names.length }));
            assert(lib.keysNotStored.length === 0 && lib.storedNoMatch.length === 0, 'names: ' + JSON.stringify(lib));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "i410 amendment: a contract's teacher-only level descriptors for a skill not in the Draft 3 list never print; Next steps shows the fixed sentence",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ classId, activityId, s }) => {
                const now = new Date().toISOString();
                const sk = await db.skills.add({ name: 'Fake Contract-Only Skill', category: 'Design', createdAt: now });
                // Teacher-only descriptors at every level, keys in odd capitals, as a contract import stores them
                await db.activities.update(activityId, { endDate: formatDateString(new Date(Date.now() - 86400000)), skillsAssessed: [
                    { skillId: sk, skillName: 'Fake Contract-Only Skill', levels: { beginning: 'FAKE-TEACHER-ONLY-B', DEVELOPING: 'FAKE-TEACHER-ONLY-D', Proficient: 'FAKE-TEACHER-ONLY-P', Advanced: 'FAKE-TEACHER-ONLY-A' } }
                ] });
                await db.skillObservations.add({ studentId: s[0], skillId: sk, activityId, checkpointId: null, rating: 'Developing', evidenceType: 'checkpoint_conversation', createdAt: new Date(Date.UTC(2026, 10, 3, 16)).toISOString(), updatedAt: now });
                await setClassMasteryMode(classId, 'weighted-average');
            }, { classId: ids.classId, activityId: ids.activityId, s: ids.studentIds });
            await page.evaluate(id => viewStudent(id), ids.studentIds[0]);
            await page.waitForSelector('#student-print-progress');
            await page.click('#student-print-progress');
            await page.waitForSelector('#progress-report-sheet .progress-report__head');
            await page.emulateMedia({ media: 'print' });
            const r = await page.evaluate(() => ({ text: document.getElementById('progress-report-sheet').textContent,
                next: [...document.querySelectorAll('.progress-report__next-item')].map(li => li.textContent.trim()), fallback: progressReport.FALLBACK,
                descRows: document.querySelectorAll('#progress-report-sheet .progress-report__desc-row').length }));
            await page.emulateMedia({ media: 'screen' });
            assert(!/FAKE-TEACHER-ONLY/.test(r.text), 'a teacher-only descriptor printed: ' + r.next.join(' | '));
            assert(r.next.length === 1 && r.next[0] === 'Fake Contract-Only Skill (now Developing), to reach Proficient: ' + r.fallback, 'next steps: ' + JSON.stringify(r.next));
            assert(r.descRows === 0, 'an unknown name got Now / Next lines');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 1): an import stores each checkpoint\'s lines on that checkpoint, by skill id, under the four capitalised level names',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await i422Setup(page);
            const r = await page.evaluate(async g => {
                await i422imp(g);
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
                const cps = (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((a, b) => a.number - b.number);
                return { lines: cps.map(c => c.skillLevels), shown: [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent) };
            }, i422Guide());
            const want = [
                [{ skillId: ids.weld, skillName: 'fake welding', levels: { Beginning: 'CP1 weld B', Advanced: 'CP1 weld A' } }],
                [{ skillId: ids.weld, skillName: 'Fake Welding', levels: { Developing: 'CP2 weld D' } }]
            ];
            assert(JSON.stringify(r.lines) === JSON.stringify(want), 'stored: ' + JSON.stringify(r.lines) + '\nexpected ' + JSON.stringify(want));
            assert(r.shown.length === 0, 'unexpected warnings: ' + JSON.stringify(r.shown));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 2): Mark Checkpoints at checkpoint 1 shows only checkpoint 1\'s lines (not the contract\'s, not checkpoint 2\'s)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await i422Setup(page);
            await page.evaluate(g => i422imp(g), i422Guide());
            const r = await i422Rubric(page, ids, 0, 'weld');
            assert(r.chevron, 'no rubric chevron for Fake Welding at checkpoint 1');
            assert(r.text.includes('CP1 weld B') && r.text.includes('CP1 weld A'), 'checkpoint 1\'s lines are missing: ' + r.text);
            assert(!r.text.includes('GEN weld') && !r.text.includes('CP2 weld'), 'other lines are shown (contract or checkpoint 2): ' + r.text);
            assert(JSON.stringify(r.levels) === JSON.stringify(['Beginning:', 'Advanced:']), 'levels shown (missing ones must not be filled from the contract): ' + JSON.stringify(r.levels));
            const r2 = await i422Rubric(page, ids, 1, 'weld');
            assert(r2.text.includes('CP2 weld D') && !r2.text.includes('CP1 weld') && !r2.text.includes('GEN weld'), 'checkpoint 2 shows: ' + r2.text);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 3): a skill with no lines at that checkpoint shows the contract\'s general lines, as before; neither, no chevron',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await i422Setup(page);
            await page.evaluate(g => i422imp(g), i422Guide());
            const r = await i422Rubric(page, ids, 0, 'sketch');
            assert(r.chevron && r.text.includes('GEN sketch B') && !r.text.includes('CP'), 'Fake Sketching at checkpoint 1 shows: ' + JSON.stringify(r));
            const r2 = await i422Rubric(page, ids, 0, 'paint');
            assert(!r2.chevron && r2.text === null, 'Fake Painting (no lines anywhere) has a rubric: ' + JSON.stringify(r2));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 4): an unmatched or retired name, an unknown level key and a skill given twice are warned about; the entry is left out, or the last kept; a bad shape is refused',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await i422Setup(page);
            const g = i422Guide();
            g.checkpoints[0].skillLevelDescriptors = [
                { skillName: 'Fake Welding', levelDescriptors: { beginning: 'first B', advanced: 'first A' } },
                { skillName: 'Fake Nowhere', levelDescriptors: { beginning: 'lost' } },
                { skillName: 'Fake Retired', levelDescriptors: { beginning: 'lost too' } },
                { skillName: 'Fake Sketching', levelDescriptors: { beginning: 'sketch B', Expert: 'x' } },
                { skillName: 'FAKE WELDING', levelDescriptors: { developing: 'second D' } }
            ];
            const r = await page.evaluate(async g => {
                await i422imp(g);
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
                const cps = (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((a, b) => a.number - b.number);
                const shown = [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent);
                // A bad shape is refused with the other checkpoint checks, and nothing is written
                const bad = JSON.parse(JSON.stringify(g));
                bad.checkpoints[1].skillLevelDescriptors = [{ skillName: 'Fake Welding', levelDescriptors: 'text' }, 'not an object'];
                bad.checkpoints[0].skillLevelDescriptors = { skillName: 'Fake Welding' };
                const before = JSON.stringify(await db.checkpoints.toArray());
                await i422imp(bad);
                const refused = [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent);
                return { lines: cps[0].skillLevels, shown, refused, same: before === JSON.stringify(await db.checkpoints.toArray()) };
            }, g);
            const want = [
                { skillId: ids.weld, skillName: 'FAKE WELDING', levels: { Developing: 'second D' } },
                { skillId: ids.sketch, skillName: 'Fake Sketching', levels: { Beginning: 'sketch B' } }
            ];
            assert(JSON.stringify(r.lines) === JSON.stringify(want), 'stored: ' + JSON.stringify(r.lines) + '\nexpected ' + JSON.stringify(want));
            const has = t => r.shown.includes(t);
            assert(has('Checkpoint "Plan": skill not found: "Fake Nowhere" (its level lines were not imported)'), 'unmatched: ' + JSON.stringify(r.shown));
            assert(r.shown.some(t => /^Checkpoint "Plan": 'Fake Retired' was retired on .+ — update the guide \(its level lines were not imported\)$/.test(t)), 'retired: ' + JSON.stringify(r.shown));
            assert(has('Checkpoint "Plan", skill "Fake Sketching": the level description "Expert" isn\'t Beginning, Developing, Proficient or Advanced, so it wasn\'t imported.'), 'level key: ' + JSON.stringify(r.shown));
            assert(has('Checkpoint "Plan": level lines for "FAKE WELDING" are given twice; the last ones are kept.'), 'twice: ' + JSON.stringify(r.shown));
            assert(r.shown.length === 4, 'warnings: ' + JSON.stringify(r.shown));
            assert(r.refused.includes('Checkpoint 1 ("Plan"): "skillLevelDescriptors" must be a list (it\'s an object).')
                && r.refused.includes('Checkpoint 2 ("Build"): "skillLevelDescriptors" item 1 ("Fake Welding"): "levelDescriptors" must be an object (it\'s text).')
                && r.refused.includes('Checkpoint 2 ("Build"): "skillLevelDescriptors" item 2: must be an object (it\'s text).') && r.same, 'shape refusal: ' + JSON.stringify(r.refused));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 5): lines for a skill the checkpoint doesn\'t rate are kept, with her warning',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await i422Setup(page);
            const g = i422Guide();
            g.checkpoints[1].skillLevelDescriptors.push({ skillName: 'Fake Sketching', levelDescriptors: { proficient: 'CP2 sketch P' } });
            const r = await page.evaluate(async g => {
                await i422imp(g);
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
                const cps = (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((a, b) => a.number - b.number);
                return { lines: cps[1].skillLevels, shown: [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent) };
            }, g);
            assert(JSON.stringify((r.lines || [])[1]) === JSON.stringify({ skillId: ids.sketch, skillName: 'Fake Sketching', levels: { Proficient: 'CP2 sketch P' } }), 'the lines were not kept: ' + JSON.stringify(r.lines));
            const want = 'Checkpoint "Build": level lines for "Fake Sketching" are saved, but this checkpoint doesn\'t rate that skill, so they won\'t show until "Fake Sketching" is added to its skillsAssessable.';
            assert(r.shown.length === 1 && r.shown[0] === want, 'warning: ' + JSON.stringify(r.shown));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 6): a re-import that would remove lines asks first with the count and numbers; Cancel writes nothing; OK clears the lines and keeps completions; keeping or changing lines asks nothing',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await i422Setup(page);
            const r = await page.evaluate(async ({ g, sid }) => {
                const asked = [];
                let answer = false;
                window.confirm = m => { asked.push(m); return answer; };
                const toasts = [];
                const show = ui.showToast.bind(ui);
                ui.showToast = (m, ...rest) => { toasts.push(m); return show(m, ...rest); };
                await i422imp(g);
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
                const cps = (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((a, b) => a.number - b.number);
                await db.checkpointCompletions.add({ checkpointId: cps[0].id, studentId: sid, completed: true, completedAt: new Date().toISOString() });
                const snap = async () => JSON.stringify({ a: await db.activities.toArray(), c: await db.checkpoints.toArray(), k: await db.checkpointCompletions.toArray(), s: await db.activitySkills.toArray() });
                const asked0 = asked.length;
                const without = JSON.parse(JSON.stringify(g));
                without.checkpoints.forEach(cp => { delete cp.skillLevelDescriptors; });
                without.checkpoints[0].description = 'changed';
                const before = await snap();
                toasts.length = 0;
                await i422imp(without);
                const cancel = { asked: asked.slice(asked0), same: before === await snap(), box: document.getElementById('import-contract-warnings').textContent.replace(/\s+/g, ' ').trim(), toast: toasts[0] };
                answer = true; toasts.length = 0;
                const comps = JSON.stringify(await db.checkpointCompletions.toArray());
                await i422imp(without);
                const after = (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((a, b) => a.number - b.number);
                const ok = { asked: asked.length - asked0, lines: after.map(c => c.skillLevels), comps: comps === JSON.stringify(await db.checkpointCompletions.toArray()), desc: after[0].description, toast: toasts.find(t => t.startsWith('Imported Contract')) };
                // Lines back, then the same lines and changed text: neither asks
                const n0 = asked.length;
                await i422imp(g);
                await i422imp(g);
                const changed = JSON.parse(JSON.stringify(g));
                changed.checkpoints[0].skillLevelDescriptors[0].levelDescriptors.beginning = 'CP1 weld B, reworded';
                await i422imp(changed);
                const quiet = asked.length - n0;
                // A new assignment never asks; twelve checkpoints losing lines list ten numbers, then "and 2 more"
                const twelve = { contractCode: 'E9-FAKE-422-12', checkpoints: Array.from({ length: 12 }, (_, i) => ({ number: i + 1, title: 'Step ' + (i + 1), skillsAssessable: ['Fake Welding'], skillLevelDescriptors: [{ skillName: 'Fake Welding', levelDescriptors: { beginning: 'B' + (i + 1) } }] })) };
                const n1 = asked.length;
                await i422imp(twelve);
                const newAsked = asked.length - n1;
                answer = false;
                twelve.checkpoints.forEach(cp => { delete cp.skillLevelDescriptors; });
                await i422imp(twelve);
                return { cancel, ok, quiet, newAsked, twelve: asked[asked.length - 1] };
            }, { g: i422Guide(), sid: ids.studentId });
            assert(r.cancel.asked.length === 1 && r.cancel.asked[0] === 'Re-importing E9-FAKE-422 will remove checkpoint level lines from 2 checkpoints (1, 2), because the guide doesn\'t include them. Import anyway?', 'the question: ' + JSON.stringify(r.cancel.asked));
            assert(r.cancel.same, 'Cancel changed the assignment, checkpoints, completions or skill links');
            assert(r.cancel.box === 'Nothing was imported. E9-FAKE-422 keeps its checkpoint level lines on 2 checkpoints (1, 2).', 'the import box after Cancel: ' + r.cancel.box);
            assert(r.cancel.toast === 'Nothing was imported. E9-FAKE-422 keeps its checkpoint level lines.', 'toast after Cancel: ' + r.cancel.toast);
            assert(r.ok.asked === 2 && JSON.stringify(r.ok.lines) === '[[],[]]' && r.ok.comps && r.ok.desc === 'changed', 'OK: ' + JSON.stringify(r.ok));
            assert(r.ok.toast && r.ok.toast.includes('checkpoint level lines removed from 2 checkpoints (1, 2), because the guide doesn\'t include them'), 'the summary: ' + r.ok.toast);
            assert(r.quiet === 0, `a re-import that keeps or rewords the lines asked ${r.quiet} time(s)`);
            assert(r.newAsked === 0, 'a new assignment asked');
            assert(r.twelve === 'Re-importing E9-FAKE-422-12 will remove checkpoint level lines from 12 checkpoints (1, 2, 3, 4, 5, 6, 7, 8, 9, 10 and 2 more), because the guide doesn\'t include them. Import anyway?', 'twelve: ' + r.twelve);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 7): Full Edit shows the stored lines (closed by default, contract line as placeholder, unrated skill marked); one edited box changes only that line; four empty boxes remove the entry; an unchanged save leaves skillLevels identical; a row it can\'t read is carried forward',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await i422Setup(page);
            const g = i422Guide();
            g.checkpoints[1].skillLevelDescriptors.push({ skillName: 'Fake Sketching', levelDescriptors: { proficient: 'CP2 sketch P' } });
            const aid = await page.evaluate(async ({ g, classId }) => {
                await i422imp(g);
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
                await db.activities.update(act.id, { classId });
                return act.id;
            }, { g, classId: ids.classId });
            const open = async () => {
                await page.evaluate(id => modals.openFullEdit(id), aid);
                await page.waitForFunction(id => pages.activityEdit._formFor && pages.activityEdit._formFor.id === id, aid, { timeout: 8000 });
            };
            const stored = () => page.evaluate(async id => (await db.checkpoints.where('activityId').equals(id).toArray()).sort((a, b) => a.number - b.number).map(c => c.skillLevels), aid);
            const box = (row, skill, level) => `.fe-checkpoint-row:nth-child(${row}) .fe-cp-skill-levels:nth-of-type(${skill}) .fe-cp-level[data-level="${level}"]`;
            // The sections are closed, so a box is filled the way typing leaves it (value, then an input event)
            const type = (sel, text) => page.evaluate(({ sel, text }) => { const el = document.querySelector(sel); el.value = text; el.dispatchEvent(new Event('input', { bubbles: true })); }, { sel, text });
            const start = await stored();
            await open();
            const seen = await page.evaluate(() => {
                const rows = [...document.querySelectorAll('.fe-checkpoint-row')];
                return rows.map(row => {
                    const d = row.querySelector('details.fe-cp-levels');
                    return { open: d ? d.open : null, summary: d ? d.querySelector('summary').textContent.trim() : null,
                        skills: [...row.querySelectorAll('.fe-cp-skill-levels')].map(s => ({ name: s.querySelector('.fe-cp-skill-name').textContent.trim(),
                            boxes: [...s.querySelectorAll('.fe-cp-level')].map(t => [t.dataset.level, t.value, t.placeholder]) })) };
                });
            });
            const cp1 = seen[0], cp2 = seen[1];
            assert(cp1.open === false && cp1.summary.startsWith('Level lines by skill (teacher only)'), 'section: ' + JSON.stringify(cp1));
            assert(JSON.stringify(cp1.skills.map(s => s.name)) === JSON.stringify(['Fake Welding', 'Fake Sketching', 'Fake Painting']), 'checkpoint 1 skills: ' + JSON.stringify(cp1.skills.map(s => s.name)));
            assert(JSON.stringify(cp1.skills[0].boxes) === JSON.stringify([['Beginning', 'CP1 weld B', 'Uses the contract line: GEN weld B'], ['Developing', '', 'No line'], ['Proficient', '', 'Uses the contract line: GEN weld P'], ['Advanced', 'CP1 weld A', 'No line']]), 'checkpoint 1, Fake Welding: ' + JSON.stringify(cp1.skills[0].boxes));
            assert(JSON.stringify(cp2.skills.map(s => s.name)) === JSON.stringify(['Fake Welding', 'Fake Sketching (not rated at this checkpoint)']), 'checkpoint 2 skills: ' + JSON.stringify(cp2.skills.map(s => s.name)));
            assert(cp2.skills[1].boxes[2][1] === 'CP2 sketch P', 'checkpoint 2, unrated Fake Sketching: ' + JSON.stringify(cp2.skills[1].boxes));
            // A save with no changes
            await page.evaluate(async () => { await pages.activityEdit.save(); });
            const r1 = await stored();
            assert(JSON.stringify(r1) === JSON.stringify(start), 'an unchanged save changed skillLevels: ' + JSON.stringify(r1));
            // One box edited
            await open();
            await type(box(1, 1, 'Beginning'), 'CP1 weld B, edited');
            // A row whose lines Full Edit couldn't read (should not happen) keeps them as stored, edits ignored
            await type(box(2, 1, 'Developing'), 'ignored');
            await page.evaluate(() => { delete document.querySelectorAll('.fe-checkpoint-row')[1]._feLevelLines; });
            await page.evaluate(async () => { await pages.activityEdit.save(); });
            const r2 = await stored();
            const want2 = JSON.parse(JSON.stringify(start));
            want2[0][0].levels.Beginning = 'CP1 weld B, edited';
            assert(JSON.stringify(r2) === JSON.stringify(want2), 'after one edit: ' + JSON.stringify(r2) + '\nexpected ' + JSON.stringify(want2));
            // Four boxes emptied, and a first line typed for a skill with none
            await open();
            for (const level of ['Beginning', 'Developing', 'Proficient', 'Advanced']) await type(box(1, 1, level), '');
            await type(box(1, 2, 'Developing'), '  CP1 sketch D  ');
            await page.evaluate(async () => { await pages.activityEdit.save(); });
            const r3 = await stored();
            const want3 = [[{ skillId: ids.sketch, skillName: 'Fake Sketching', levels: { Developing: 'CP1 sketch D' } }], want2[1]];
            assert(JSON.stringify(r3) === JSON.stringify(want3), 'after emptying: ' + JSON.stringify(r3) + '\nexpected ' + JSON.stringify(want3));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 8): the lines are on the checkpoint, but never in the Hub payload or the Mode B draft steps',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await i422Setup(page);
            const r = await page.evaluate(async g => {
                await i422imp(g);
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
                const cps = await db.checkpoints.where('activityId').equals(act.id).toArray();
                const payload = JSON.stringify(await hubSync.buildPayload(act, 'test-token', { classroomDetails: true }));
                const draft = JSON.stringify(pages.settings.generateInstructionSteps(g)) + JSON.stringify(act.instructionSteps);
                return { stored: JSON.stringify(cps.map(c => c.skillLevels)), payload, draft };
            }, i422Guide());
            assert(r.stored.includes('CP1 weld B') && r.stored.includes('CP2 weld D'), 'setup: the lines are not on the checkpoints: ' + r.stored);
            for (const [where, text] of [['Hub payload', r.payload], ['Mode B draft', r.draft]]) {
                assert(!/CP1 weld|CP2 weld|skillLevels|skillLevelDescriptors/.test(text), `the ${where} carries checkpoint level lines`);
            }
            assert(r.payload.includes('"checkpoints"') && r.payload.includes('Plan'), 'setup: the payload has no checkpoints');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 9): the Grading tab keeps the contract\'s lines; a skill with none shows the checkpoints\' lines, grouped by checkpoint in order',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const { classId, activityId, checkpointIds } = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId, activityId, cp1 }) => {
                const now = new Date().toISOString();
                const weld = await db.skills.add({ name: 'Fake Welding', category: 'Fake', createdAt: now });
                const sketch = await db.skills.add({ name: 'Fake Sketching', category: 'Fake', createdAt: now });
                await db.activitySkills.bulkAdd([{ activityId, skillId: weld }, { activityId, skillId: sketch }]);
                await db.activities.update(activityId, { skillsAssessed: [
                    { skillName: 'Fake Welding', skillId: weld, checkpoints: [], levels: { Proficient: 'GEN weld P' } },
                    { skillName: 'Fake Sketching', skillId: sketch, checkpoints: [], levels: {} }
                ] });
                const cp2 = await db.checkpoints.add({ activityId, number: 2, title: 'Fake Build', createdAt: now, skillsAssessable: [weld, sketch],
                    skillLevels: [{ skillId: sketch, skillName: 'Fake Sketching', levels: { Developing: 'CP2 sketch D' } }] });
                await db.checkpoints.update(cp1, { title: 'Fake Plan', skillsAssessable: [weld, sketch], skillLevels: [
                    { skillId: weld, skillName: 'Fake Welding', levels: { Beginning: 'CP1 weld B' } },
                    { skillId: sketch, skillName: 'Fake Sketching', levels: { Beginning: 'CP1 sketch B', Advanced: 'CP1 sketch A' } }] });
                await db.settings.put({ key: 'mastery-mode-' + classId, value: 'current-best' });
                state.selectedActivity = activityId;
                state.activityDetailInitialTab = 'grading';
                router.navigate('activity-detail');
                for (let i = 0; i < 50 && !document.querySelector('#ad-tab-grading .mastery-obs-section'); i++) await new Promise(res => setTimeout(res, 100));
                const card = name => [...document.querySelectorAll('#ad-tab-grading .mastery-obs-skill')].find(c => c.textContent.includes(name));
                const w = card('Fake Welding'), s = card('Fake Sketching');
                return { weld: w ? w.querySelector('details').textContent.replace(/\s+/g, ' ').trim() : null,
                    sketch: s && s.querySelector('details') ? s.querySelector('details').textContent.replace(/\s+/g, ' ').trim() : null,
                    sketchOpen: s && s.querySelector('details') ? s.querySelector('details').open : null };
            }, { classId, activityId, cp1: checkpointIds[0] });
            assert(r.weld && r.weld.includes('GEN weld P') && !r.weld.includes('CP1'), 'Fake Welding (has contract lines): ' + r.weld);
            const order = ['Checkpoint 1: Fake Plan', 'Beginning: CP1 sketch B', 'Advanced: CP1 sketch A', 'Checkpoint 2: Fake Build', 'Developing: CP2 sketch D'].map(t => r.sketch ? r.sketch.indexOf(t) : -1);
            assert(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])) && !/GEN|weld/.test(r.sketch), 'Fake Sketching (no contract lines), grouped in order: ' + r.sketch);
            assert(r.sketchOpen === false, 'the details are not collapsed');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 10): skillLevels survive the Drive sync to the other device and an Export JSON → Replace All round trip',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const a = await openApp(browser, base, { stub, localStorageInit: ls });
            await i422Setup(a.page);
            const lines = await a.page.evaluate(async g => {
                await i422imp(g);
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
                return JSON.stringify((await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((x, y) => x.number - y.number).map(c => ({ n: c.number, l: c.skillLevels })));
            }, i422Guide());
            assert(lines.includes('CP1 weld B'), 'setup: no lines on device A: ' + lines);
            const read = p => p.evaluate(async () => {
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
                if (!act) return null;
                return JSON.stringify((await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((x, y) => x.number - y.number).map(c => ({ n: c.number, l: c.skillLevels })));
            });
            // The Drive sync: device A uploads, device B (the iPad) pulls
            await a.page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            const b = await openApp(browser, base, { stub, localStorageInit: ls });
            await b.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await b.page.evaluate(async () => { await driveSyncPull.checkOnLoad(); if (driveSyncPull.applyPending) await driveSyncPull.applyPending(); });
            let pulled = null;
            for (let i = 0; i < 30 && !pulled; i++) { pulled = await read(b.page); if (!pulled) await b.page.waitForTimeout(200); }
            assert(pulled === lines, 'after the sync: ' + pulled + '\nexpected ' + lines);
            // Export JSON, then Replace All on a fresh copy
            await a.page.evaluate(() => { const ans = ['fake-pass-1234', 'fake-pass-1234']; window.prompt = () => ans.shift() ?? null; });
            const [download] = await Promise.all([a.page.waitForEvent('download'), a.page.evaluate(() => pages.settings.exportData())]);
            const file = path.join(os.tmpdir(), `shopflow-test-${process.pid}-i422-export.json`);
            await download.saveAs(file);
            const c = await openApp(browser, base);
            await c.page.evaluate(() => { window.prompt = () => 'fake-pass-1234'; });
            await c.page.evaluate(() => router.navigate('settings'));
            await c.page.setInputFiles('#import-file-input', file);
            await c.page.waitForSelector('#import-replace-btn', { state: 'visible' });
            await c.page.click('#import-replace-btn');
            let restored = null;
            for (let i = 0; i < 50 && !restored; i++) { restored = await read(c.page); if (!restored) await c.page.waitForTimeout(200); }
            fs.unlinkSync(file);
            assert(restored === lines, 'after Export JSON and Replace All: ' + restored + '\nexpected ' + lines);
            for (const x of [a, b, c]) assert(real(x.errors).length === 0, 'page errors: ' + real(x.errors).join(' | '));
            await a.context.close(); await b.context.close(); await c.context.close();
        }
    },
    {
        name: 'checkpoint level lines (i422, test 11): uid mode, the other device\'s skill ids offset: after a Drive pull and after a Merge import, Mark Checkpoints shows the right checkpoint\'s lines for the right skill',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const A = await openApp(browser, base);
            const ids = await seedFakeData(A.page);
            await T.cutover(A.page);
            const early = await T.exportFile(A.page);
            // B (Drive pull) and C (Merge import) start as copies of A, then make skills of their own first,
            // so A's new skill ids mean other skills (or none) on B and C
            const B = await openApp(browser, base);
            const C = await openApp(browser, base);
            for (const X of [B, C]) {
                await T.asIPad(X.page);
                await T.reseed(X.page, early);
                await X.page.evaluate(async () => {
                    const now = new Date().toISOString();
                    for (const n of ['Fake Spare 1', 'Fake Spare 2', 'Fake Spare 3']) await db.skills.add({ name: n, category: 'Fake', createdAt: now });
                });
            }
            // A: the skills, and a guide with checkpoint lines (and general lines for both skills)
            const aIds = await A.page.evaluate(async ({ g, classId }) => {
                const now = new Date().toISOString();
                const weld = await db.skills.add({ name: 'Fake Welding', category: 'Fabrication', createdAt: now });
                const sketch = await db.skills.add({ name: 'Fake Sketching', category: 'Design', createdAt: now });
                await db.skills.add({ name: 'Fake Painting', category: 'Design', createdAt: now });
                router.navigate('settings');
                document.getElementById('import-contract-json').value = JSON.stringify(g);
                await pages.settings.importContractGuide('paste');
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
                await db.activities.update(act.id, { classId });
                return { weld, sketch };
            }, { g: i422Guide(), classId: ids.classId });
            const check = async (X, how) => {
                const own = await X.page.evaluate(async () => {
                    const byName = n => db.skills.toArray().then(list => list.find(s => s.name === n).id);
                    const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
                    const cps = act ? (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((a, b) => a.number - b.number) : [];
                    return { weld: await byName('Fake Welding'), sketch: await byName('Fake Sketching'), paint: await byName('Fake Painting'),
                        stored: cps.map(c => (c.skillLevels || []).map(e => e.skillId)) };
                });
                assert(own.weld !== aIds.weld, `setup (${how}): the skill ids should differ between the devices`);
                assert(JSON.stringify(own.stored) === JSON.stringify([[own.weld], [own.weld]]), `${how}: the stored lines point at ${JSON.stringify(own.stored)}, not this device's Fake Welding (${own.weld})`);
                const want = { classId: ids.classId, teamId: ids.teamId, studentId: ids.studentIds[0], weld: own.weld, sketch: own.sketch, paint: own.paint };
                const r1 = await i422Rubric(X.page, want, 0, 'weld');
                assert(r1.text && r1.text.includes('CP1 weld B') && r1.text.includes('CP1 weld A') && !/GEN|CP2/.test(r1.text), `${how}: checkpoint 1, Fake Welding shows ${r1.text}`);
                const r2 = await i422Rubric(X.page, want, 1, 'weld');
                assert(r2.text && r2.text.includes('CP2 weld D') && !/GEN|CP1/.test(r2.text), `${how}: checkpoint 2, Fake Welding shows ${r2.text}`);
                const r3 = await i422Rubric(X.page, want, 0, 'sketch');
                assert(r3.text && r3.text.includes('GEN sketch B') && !/CP\d/.test(r3.text), `${how}: checkpoint 1, Fake Sketching shows ${r3.text}`);
            };
            // The Drive pull
            await T.pull(B.page, await T.syncFile(A.page));
            await check(B, 'after the Drive pull');
            // Merge import (Import JSON → Merge) of A's export
            const exp = await T.exportFile(A.page);
            await C.page.evaluate(async f => {
                const st = window.setTimeout;
                window.setTimeout = (fn, ms, ...a) => (ms === 1200 && /reload/.test(String(fn))) ? 0 : st(fn, ms, ...a);
                pages.settings._importStaged = f;
                await pages.settings.executeImport('merge');
                window.setTimeout = st;
            }, exp);
            await check(C, 'after the Merge import');
            for (const X of [A, B, C]) assert(real(X.errors).length === 0, 'page errors: ' + real(X.errors).join(' | '));
            await A.context.close(); await B.context.close(); await C.context.close();
        }
    },
    // ── R1: the new look's style foundation (Workshop Blueprint §3.2–3.5) ──
    {
        name: 'R1 fonts: every @font-face file is in fonts/ and in sw.js LOCAL_FILES, and Barlow 400–700 and Barlow Condensed 600/700 are declared (R1)',
        fn: async () => {
            const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
            const cssFiles = fs.readdirSync(path.join(root, 'css')).filter(f => f.endsWith('.css'));
            const faces = [];
            for (const f of cssFiles) {
                const src = fs.readFileSync(path.join(root, 'css', f), 'utf8');
                for (const m of src.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
                    const body = m[1];
                    const family = (/font-family:\s*["']?([^"';]+)["']?\s*;/.exec(body) || [])[1];
                    const weight = (/font-weight:\s*(\d+)/.exec(body) || [])[1];
                    const display = (/font-display:\s*(\w+)/.exec(body) || [])[1];
                    const urls = [...body.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(u => u[1]);
                    faces.push({ file: f, family, weight, display, urls });
                }
            }
            const want = ['Barlow 400', 'Barlow 500', 'Barlow 600', 'Barlow 700', 'Barlow Condensed 600', 'Barlow Condensed 700'];
            const have = faces.map(x => `${x.family} ${x.weight}`);
            const missing = want.filter(w => !have.includes(w));
            assert(!missing.length, `${faces.length} @font-face rule(s) in css/; missing: ${missing.join(', ')}`);
            const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
            const listed = new Set([...sw.slice(sw.indexOf('LOCAL_FILES')).split('];')[0].matchAll(/'\.\/([^']+)'/g)].map(m => m[1]));
            const problems = [];
            for (const x of faces) {
                if (x.display !== 'swap') problems.push(`${x.family} ${x.weight} has font-display: ${x.display}, not swap`);
                for (const u of x.urls) {
                    if (/^(https?:)?\/\//.test(u)) { problems.push(`${x.family} ${x.weight} loads from outside the app: ${u}`); continue; }
                    const rel = path.posix.normalize(path.posix.join('css', u));
                    if (!fs.existsSync(path.join(root, rel))) problems.push(`${u} (from css/${x.file}) is not a file in the repo`);
                    if (!listed.has(rel)) problems.push(`${rel} is not in sw.js LOCAL_FILES (offline launch would fall back)`);
                }
            }
            const fontDir = path.join(root, 'fonts');
            const onDisk = fs.existsSync(fontDir) ? fs.readdirSync(fontDir).filter(f => /\.woff2?$/.test(f)) : [];
            for (const f of onDisk) if (!listed.has('fonts/' + f)) problems.push(`fonts/${f} is not in sw.js LOCAL_FILES`);
            assert(fs.existsSync(fontDir) && fs.readdirSync(fontDir).some(f => /OFL/i.test(f)), 'fonts/ has no SIL OFL licence text');
            assert(!problems.length, problems.join(' | '));
        }
    },
    {
        name: 'R1 CSS variables: every var(--x) used in css/, js/ and index.html is defined in css/ or has a fallback (R1)',
        fn: async () => {
            const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
            const files = [];
            (function walk(dir) {
                for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
                    const rel = path.join(dir, e.name);
                    if (e.isDirectory()) walk(rel); else if (/\.(css|js)$/.test(e.name)) files.push(rel);
                }
            })('css');
            (function walk(dir) {
                for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
                    const rel = path.join(dir, e.name);
                    if (e.isDirectory()) walk(rel); else if (e.name.endsWith('.js')) files.push(rel);
                }
            })('js');
            files.push('index.html');
            const defined = new Set();
            for (const f of files.filter(f => f.endsWith('.css'))) {
                const src = fs.readFileSync(path.join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
                for (const m of src.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
            }
            const undefinedUses = [], withFallback = new Set();
            for (const f of files) {
                const src = fs.readFileSync(path.join(root, f), 'utf8');
                for (const m of src.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) {
                    if (defined.has(m[1])) continue;
                    if (m[2]) { withFallback.add(m[1]); continue; }
                    undefinedUses.push(`${m[1]} (${f}:${src.slice(0, m.index).split('\n').length})`);
                }
            }
            console.log(`      variables used only with a fallback value: ${withFallback.size ? [...withFallback].sort().join(', ') : 'none'}`);
            assert(!undefinedUses.length, `${undefinedUses.length} use(s) of undefined CSS variables: ${undefinedUses.join(', ')}`);
        }
    },
    {
        name: 'R1 buttons: .btn, --primary, --secondary, --ghost, --dark, --danger and --sm are defined; .btn, .btn--sm and .btn--ghost are at least 44 px tall (R1)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const out = await page.evaluate(() => {
                const selectors = new Set();
                for (const sheet of document.styleSheets) {
                    let rules; try { rules = sheet.cssRules; } catch (e) { continue; }
                    const walk = list => { for (const r of list) { if (r.selectorText) r.selectorText.split(',').forEach(s => selectors.add(s.trim())); if (r.cssRules) walk(r.cssRules); } };
                    walk(rules);
                }
                const family = ['.btn', '.btn--primary', '.btn--secondary', '.btn--ghost', '.btn--dark', '.btn--danger', '.btn--sm'];
                const missing = family.filter(s => !selectors.has(s));
                const host = document.createElement('div');
                document.body.appendChild(host);
                const heights = {};
                for (const cls of ['btn', 'btn btn--sm', 'btn btn--ghost', 'btn btn--ghost btn--sm', 'btn btn--primary', 'btn btn--dark', 'btn btn--danger btn--sm']) {
                    const b = document.createElement('button');
                    b.className = cls; b.textContent = 'Fake button';
                    host.appendChild(b);
                    heights[cls] = { minHeight: getComputedStyle(b).minHeight, height: b.getBoundingClientRect().height };
                }
                host.remove();
                return { missing, heights };
            });
            assert(!out.missing.length, 'button classes not defined in CSS: ' + out.missing.join(', '));
            const short = Object.entries(out.heights).filter(([, h]) => !(parseFloat(h.minHeight) >= 44 && h.height >= 44));
            assert(!short.length, 'buttons under 44 px: ' + JSON.stringify(Object.fromEntries(short)));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'R1 fixes (i357): skills matrix dropdowns use the condensed display font, so "Developing" fits its 85 px box; hint text (--color-text-tertiary) is the darker muted grey (R1)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await seedFakeData(page);
            const out = await page.evaluate(async () => {
                const now = new Date().toISOString();
                await db.skills.add({ name: 'Fake Matrix Skill', category: 'Technical', createdAt: now, updatedAt: now });
                router.navigate('skills');
                await pages.skills.renderMatrix();
                await document.fonts.ready;
                const sel = document.querySelector('#skills-matrix select');
                if (!sel) return { missing: true };
                const cs = getComputedStyle(sel);
                const ctx = document.createElement('canvas').getContext('2d');
                ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
                const words = ['Beginning', 'Developing', 'Proficient', 'Advanced'].map(w => ({ w, px: ctx.measureText(w).width }));
                const box = parseFloat(cs.width) - (cs.boxSizing === 'border-box' ? parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) : 0);
                const room = box - 20;   // the tab may be hidden, so the set width; 20 px for the arrow
                const probe = document.createElement('span');
                probe.style.color = 'var(--color-text-tertiary)';
                document.body.appendChild(probe);
                const tertiary = getComputedStyle(probe).color;
                probe.remove();
                return { family: cs.fontFamily, words, room, tertiary };
            });
            assert(!out.missing, 'the skills matrix drew no dropdown');
            assert(/^"?Barlow Condensed/.test(out.family), 'matrix dropdown font: ' + out.family);
            const cut = out.words.filter(x => x.px > out.room);
            assert(!cut.length, `words wider than the ${out.room.toFixed(1)} px room: ` + cut.map(x => `${x.w} ${x.px.toFixed(1)} px`).join(', '));
            assert(out.tertiary === 'rgb(94, 90, 82)', 'hint text colour: ' + out.tertiary);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'R1 fonts load: after load Barlow 600 and Barlow Condensed 700 are ready, and no font request leaves the app (R1)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const fontRequests = [];
            page.on('request', r => { if (r.resourceType() === 'font' || /fonts\.(googleapis|gstatic)\.com|\.woff2?(\?|$)|\.ttf(\?|$)|\.otf(\?|$)/.test(r.url())) fontRequests.push(r.url()); });
            await page.reload({ waitUntil: 'load' });
            await waitForStartup(page);
            const out = await page.evaluate(async () => {
                await Promise.all([document.fonts.load('400 16px "Barlow"'), document.fonts.load('600 16px "Barlow"'), document.fonts.load('700 16px "Barlow Condensed"')]);
                await document.fonts.ready;
                const loaded = [...document.fonts].filter(f => f.status === 'loaded').map(f => `${f.family.replace(/["']/g, '')} ${f.weight}`);
                return {
                    loaded,
                    check600: document.fonts.check('600 16px "Barlow"'),
                    checkCond700: document.fonts.check('700 16px "Barlow Condensed"'),
                    body: getComputedStyle(document.body).fontFamily
                };
            });
            assert(out.loaded.includes('Barlow 600') && out.loaded.includes('Barlow Condensed 700'),
                'Barlow 600 / Barlow Condensed 700 did not load: loaded = ' + JSON.stringify(out.loaded));
            assert(out.check600 && out.checkCond700, 'document.fonts.check is false: ' + JSON.stringify(out));
            assert(/^"?Barlow"?\s*,/.test(out.body), 'body font is not Barlow first: ' + out.body);
            const origin = new URL(base).origin;
            const outside = fontRequests.filter(u => new URL(u).origin !== origin);
            assert(!outside.length, 'font requests outside the app: ' + outside.join(', '));
            assert(fontRequests.some(u => /\/fonts\/barlow/.test(u)), 'no font file was requested from the app: ' + JSON.stringify(fontRequests));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'R1 offline: with the service worker installed and the server gone, a reload still renders Barlow from the cache (R1)',
        fn: async ({ browser }) => {
            // Its own server, so it can be closed: anything that renders after that came from the service worker's cache.
            const { server, base } = await startServer();
            const context = await browser.newContext({ serviceWorkers: 'allow', timezoneId: 'America/New_York' });
            const dexieLocal = process.env.DEXIE_LOCAL;
            await context.route('https://unpkg.com/dexie@*/**', route => dexieLocal
                ? route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(dexieLocal, 'utf8') })
                : route.continue());
            await context.route('https://unpkg.com/@phosphor-icons/**', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: '/* icons stubbed */' }));
            await context.route('https://fonts.googleapis.com/**', route => route.abort());
            await context.route('https://fonts.gstatic.com/**', route => route.abort());
            await context.route('https://script.google.com/**', route => route.abort());
            const page = await context.newPage();
            // index.html, not the folder: sw.js answers only paths ending in a LOCAL_FILES name, so the bare
            // folder address (the manifest's start_url ".") is not served offline. That is the later
            // offline-launch work (spec Part 5 check 2), not R1's; this test checks the fonts.
            const appUrl = base + 'index.html';
            try {
                await page.goto(appUrl, { waitUntil: 'load' });
                const cached = await page.evaluate(async () => {
                    await navigator.serviceWorker.ready;
                    const files = ['fonts/barlow-latin-400-normal.woff2', 'fonts/barlow-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-700-normal.woff2', 'css/base.css', 'index.html'];
                    for (let i = 0; i < 100; i++) {
                        const hits = await Promise.all(files.map(f => caches.match(new URL(f, location.href).href)));
                        if (hits.every(Boolean) && navigator.serviceWorker.controller) return true;
                        await new Promise(r => setTimeout(r, 100));
                    }
                    return false;
                });
                assert(cached, 'the service worker did not cache the font files, base.css and index.html (or does not control the page)');
                server.closeAllConnections && server.closeAllConnections();
                await new Promise(r => server.close(r));
                await context.setOffline(true);
                await page.reload({ waitUntil: 'load' });
                const out = await page.evaluate(async () => {
                    let network = 'reachable';
                    try { await fetch('./README.md?offline-probe=' + Date.now(), { cache: 'no-store' }); } catch (e) { network = 'unreachable'; }
                    await Promise.all([document.fonts.load('400 16px "Barlow"'), document.fonts.load('600 16px "Barlow"'), document.fonts.load('700 16px "Barlow Condensed"')]);
                    await document.fonts.ready;
                    return {
                        network,
                        loaded: [...document.fonts].filter(f => f.status === 'loaded').map(f => `${f.family.replace(/["']/g, '')} ${f.weight}`),
                        failed: [...document.fonts].filter(f => f.status === 'error').map(f => `${f.family.replace(/["']/g, '')} ${f.weight}`),
                        body: getComputedStyle(document.body).fontFamily
                    };
                });
                assert(out.network === 'unreachable', 'the network was still reachable; the test proves nothing');
                for (const f of ['Barlow 400', 'Barlow 600', 'Barlow Condensed 700']) assert(out.loaded.includes(f), `${f} did not load offline: ${JSON.stringify(out)}`);
                assert(/^"?Barlow"?\s*,/.test(out.body), 'body font is not Barlow first offline: ' + out.body);
            } finally {
                await context.close();
                if (server.listening) server.close();
            }
        }
    },
    {
        name: 's910: the alert list is in her order (D16): behind and absences, then missing work, then stock and checkouts, newest first; group headers; top 5 then "Show n more"; a count on the Dashboard link',
        fn: async ({ browser, base }) => {
            const { context, page, errors } = await openApp(browser, base, { clockTime: '2026-12-10T14:00:00-05:00' });   // q40: a school day (Thu), so quiet days never fold this test's alerts
            const ids = await seedFakeData(page);
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(1500);
            // Fake rows only: alerts (device-only) and auto tasks, written straight in, then the list is drawn
            await page.evaluate(async ({ s, teamId }) => {
                await db.alerts.clear();
                await db.tasks.clear();
                await db.alerts.bulkAdd([
                    { alertKey: 'overdue-1-1', type: 'overdue', since: '2026-11-20', title: 'MW old', detail: '', linkedEntityType: 'student', linkedEntityId: s[0] },
                    { alertKey: 'cp-behind-2-1', type: 'checkpoint', since: '2026-12-01T10:00:00.000Z', title: 'BEHIND old', detail: '', linkedEntityType: 'student', linkedEntityId: s[1] },
                    { alertKey: 'overdue-2-1', type: 'overdue', since: '2026-12-04', title: 'MW new', detail: '', linkedEntityType: 'student', linkedEntityId: s[1] },
                    { alertKey: 'team-behind-1-1', type: 'team', since: '2026-12-08', title: 'TEAM new', detail: '', linkedEntityType: 'team', linkedEntityId: teamId },
                    { alertKey: 'early-1-1', type: 'early', since: '2026-12-15', title: 'EARLY later', detail: '', linkedEntityType: 'team', linkedEntityId: teamId },
                    { alertKey: 'early-1-2', type: 'early', since: '2026-12-14', title: 'EARLY sooner', detail: '', linkedEntityType: 'team', linkedEntityId: teamId }
                ]);
                const t = (o) => db.tasks.add({ status: 'pending', completed: false, type: 'auto', createdAt: '2026-12-01T09:00:00.000Z', ...o });
                await t({ description: 'ABSENCE mid', subtype: 'absence-followup', autoKey: 'absence-followup-' + s[2], absenceDates: ['2026-12-02', '2026-12-03'], linkedEntityType: 'student', linkedEntityId: s[2] });
                await t({ description: 'STOCK', autoKey: 'low-inv-7', linkedEntityType: 'inventory', linkedEntityId: 7, createdAt: '2026-12-02T09:00:00.000Z' });
                await t({ description: 'CHECKOUT newer', autoKey: 'overdue-co-3', linkedEntityType: 'inventory', linkedEntityId: 7, createdAt: '2026-12-09T09:00:00.000Z' });
                await t({ description: 'GRADING (not in D16)', subtype: 'grading-needed', autoKey: 'grading-needed-1', linkedEntityType: 'activity', linkedEntityId: 1 });
                await t({ description: 'DONE absence', subtype: 'absence-followup', autoKey: 'absence-followup-' + s[3], absenceDates: ['2026-12-09'], completed: true, status: 'completed' });
                await db.tasks.add({ description: 'MANUAL (not in D16)', type: 'manual', completed: false, status: 'pending', createdAt: '2026-12-09T09:00:00.000Z' });
                await pages.dashboard.loadAlerts();
            }, { s: ids.studentIds, teamId: ids.teamId });
            const read = () => page.evaluate(() => {
                const box = document.getElementById('dashboard-alerts-accordion');
                const vis = el => !el.hidden && el.offsetParent !== null;
                return {
                    rows: [...box.querySelectorAll('.alert-board-row')].map(r => ({ t: r.querySelector('.alert-row__title').textContent, g: r.dataset.group, v: vis(r) })),
                    heads: [...box.querySelectorAll('.alert-group-header')].map(h => ({ t: h.textContent.trim(), v: vis(h) })),
                    more: [...box.querySelectorAll('button')].filter(b => /^Show \d+ more$/.test(b.textContent.trim())).map(b => ({ t: b.textContent.trim(), h: b.getBoundingClientRect().height })),
                    badge: (() => { const b = document.querySelector('.sidebar__nav a[data-page="dashboard"] .nav-badge'); return b ? { t: b.textContent, hidden: b.hidden } : null; })()
                };
            });
            let v = await read();
            const order = v.rows.map(r => r.t);
            const want = ['TEAM new', 'ABSENCE mid', 'BEHIND old', 'MW new', 'MW old', 'CHECKOUT newer', 'STOCK', 'EARLY sooner', 'EARLY later'];
            assert(JSON.stringify(order) === JSON.stringify(want), 'D16 order: ' + JSON.stringify(order));
            assert(JSON.stringify(v.rows.map(r => r.g)) === JSON.stringify(['critical', 'critical', 'critical', 'today', 'today', 'today', 'today', 'upcoming', 'upcoming']), 'groups: ' + JSON.stringify(v.rows));
            assert(v.rows.filter(r => r.v).length === 5 && v.rows.slice(0, 5).every(r => r.v), 'the top 5 should show, the rest wait: ' + JSON.stringify(v.rows));
            assert(JSON.stringify(v.heads) === JSON.stringify([{ t: 'Critical (3)', v: true }, { t: 'Today (4)', v: true }, { t: 'Upcoming (2)', v: false }]), 'headers: ' + JSON.stringify(v.heads));
            assert(v.more.length === 1 && v.more[0].t === 'Show 4 more' && v.more[0].h >= 44, '"Show n more": ' + JSON.stringify(v.more));
            assert(v.badge && v.badge.t === '9' && !v.badge.hidden, 'Dashboard link count: ' + JSON.stringify(v.badge));
            // Same order from the shared comparator, for any other list (R2's "Needs you today", K2)
            const shared = await page.evaluate(async () => alertOrder.sort(alertOrder.collect(await db.alerts.toArray(), await db.tasks.toArray())).map(i => i.title));
            assert(JSON.stringify(shared) === JSON.stringify(want), 'alertOrder.sort: ' + JSON.stringify(shared));
            await page.click('#dashboard-alerts-accordion button.alert-board__more');
            v = await read();
            assert(v.rows.every(r => r.v) && v.heads.every(h => h.v) && v.more.length === 0, 'Show more should open every row: ' + JSON.stringify(v));
            // Nothing left: no list and no count
            await page.evaluate(async () => { await db.alerts.clear(); await db.tasks.clear(); await pages.dashboard.loadAlerts(); });
            v = await read();
            assert(v.rows.length === 0 && v.badge && v.badge.hidden, 'empty list: ' + JSON.stringify(v));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 's910: early warning two class days before a team misses its next checkpoint date (no-school days skipped); alerts stay local (not stamped, not dirty)',
        fn: async ({ browser, base }) => {
            const { context, page, errors } = await openApp(browser, base, { clockTime: '2026-12-10T14:00:00-05:00' });   // q40: a school day (Thu), so quiet days never fold this test's alerts
            const ids = await seedFakeData(page);
            await page.waitForTimeout(1200);
            const plan = await page.evaluate(async ({ ids }) => {
                const today = getTodayString();
                const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                const p = today.split('-');
                const add = n => fmt(new Date(p[0], p[1] - 1, Number(p[2]) + n));
                // The next weekday after today is a no-school day
                let k = 1; while ([0, 6].includes(new Date(add(k) + 'T12:00:00').getDay())) k++;
                const noSchool = add(k);
                // The school day n after today, counted by hand (weekends and the no-school day skipped)
                const schoolDay = n => { let c = 0, i = 0; while (c < n) { i++; const s = add(i); if (![0, 6].includes(new Date(s + 'T12:00:00').getDay()) && s !== noSchool) c++; } return add(i); };
                const ni = (await db.settings.get('non-instructional-days'))?.value || [];
                await db.settings.put({ key: 'non-instructional-days', value: [...ni, { start: noSchool, type: 'no-school', name: 'Fake day off' }] });
                const now = new Date().toISOString();
                const s = ids.studentIds;
                const teamB = await db.teams.add({ name: 'Test Team B', classId: ids.classId, period: '1', createdAt: now });
                for (const sid of s.slice(2, 4)) await db.teamMembers.add({ teamId: teamB, studentId: sid });
                const X = ids.activityId;
                await db.activities.update(X, { name: 'Fake Bridge X', startDate: add(-14), endDate: add(20) });
                const cp1 = ids.checkpointIds[0];
                await db.checkpoints.update(cp1, { suggestedDate: add(-3) });
                const cp2 = await db.checkpoints.add({ activityId: X, number: 2, title: 'Fake CP 2', suggestedDate: schoolDay(2), createdAt: now });
                for (const sid of s.slice(0, 2)) await db.checkpointCompletions.add({ checkpointId: cp1, studentId: sid, completed: true, completedAt: now });
                const Y = await db.activities.add({ name: 'Fake Robot Y', classId: ids.classId, startDate: add(-2), endDate: add(20), status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now });
                await db.checkpoints.add({ activityId: Y, number: 1, title: 'Fake Y CP 1', suggestedDate: schoolDay(3), createdAt: now });
                clearTimeout(driveSync._timer); driveSync._dirty = false;
                return { teamA: ids.teamId, teamB, X, Y, cp2Date: schoolDay(2), seq: driveSync._changeSeq };
            }, { ids });
            await page.evaluate(() => alertsEngine.refresh());
            const out = await page.evaluate(async () => ({ alerts: await db.alerts.toArray(), dirty: driveSync._dirty, seq: driveSync._changeSeq }));
            const early = out.alerts.filter(a => a.type === 'early');
            assert(early.length === 1 && early[0].alertKey === `early-${plan.teamA}-${plan.X}`, 'expected one early warning, for Team A on X: ' + JSON.stringify(early));
            assert(early[0].title === 'Test Team A: Checkpoint 2 due in 2 class days', 'title: ' + early[0].title);
            assert(/1 of 2 checkpoints done in Fake Bridge X/.test(early[0].detail) && early[0].detail.includes(plan.cp2Date) && /^Class day \d+ of \d+/.test(early[0].detail), 'detail: ' + early[0].detail);
            assert(early[0].linkedEntityType === 'team' && early[0].linkedEntityId === plan.teamA, 'link: ' + JSON.stringify(early[0]));
            assert(out.dirty === false && out.seq === plan.seq, 'the refresh marked the data dirty: ' + JSON.stringify({ dirty: out.dirty, seq: out.seq, before: plan.seq }));
            assert(out.alerts.every(a => !a.updatedAt), 'alerts were stamped');
            // Shown under Upcoming
            await page.evaluate(() => pages.dashboard.loadAlerts());
            const shown = await page.evaluate(() => [...document.querySelectorAll('#dashboard-alerts-accordion .alert-board-row[data-kind="early-warning"]')].map(r => r.dataset.group + ': ' + r.querySelector('.alert-row__title').textContent));
            assert(JSON.stringify(shown) === JSON.stringify(['upcoming: Test Team A: Checkpoint 2 due in 2 class days']), 'shown: ' + JSON.stringify(shown));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 's920: privacy mode: off by default; on, the dashboard shows counts only (no student names or emails anywhere on it, alerts included), with a banner; remembered on this device; off brings the names back',
        fn: async ({ browser, base }) => {
            const { context, page, errors } = await openApp(browser, base, { clockTime: '2026-12-10T14:00:00-05:00' });   // q40: a school day (Thu), so quiet days never fold this test's alerts
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ ids }) => {
                const now = new Date().toISOString();
                const today = getTodayString();
                const s = ids.studentIds;
                // Absent today (absent list, absence follow-up task)
                await db.attendance.add({ studentId: String(s[0]), date: today, period: '1', status: 'absent', createdAt: now });
                // A Wildcat drop-in and a pending Wildcat sign-up (roster and emails)
                await db.attendance.add({ studentId: String(s[3]), date: today, period: 'wildcat', status: 'present', createdAt: now });
                await db.wildcatSchedule.add({ studentId: s[2], targetDate: today, status: 'pending', createdAt: now });
                // An assignment that ended in January, nobody done: overdue alerts name every fake student
                const old = await db.activities.add({ name: 'Fake Old Lab', classId: ids.classId, startDate: '2026-01-01', endDate: '2026-01-02', status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now });
                await db.checkpoints.add({ activityId: old, number: 1, title: 'Fake Old CP', createdAt: now });
                await db.tasks.add({ description: 'Call home for Ada Tester', type: 'manual', completed: false, status: 'pending', createdAt: now });
                await db.events.add({ date: today, title: 'Fake assembly', description: 'Liam O\'Brien reads the notice', category: 'assembly', createdAt: now });
            }, { ids });
            const names = /\b(Ada|Liam|Maya|Noah|Tester|Sample|Fixture)\b|O'Brien|example\.test/;
            const snap = () => page.evaluate(() => {
                const pageEl = document.getElementById('page-dashboard');
                const banner = document.getElementById('privacy-banner');
                const btn = document.getElementById('privacy-toggle');
                // Attribute values too (title, alt, placeholder, value, aria-*, data-*), under the dashboard, the header and the sidebar
                const attrs = [];
                for (const root of [pageEl, document.querySelector('header.header'), document.getElementById('sidebar')]) {
                    if (!root) continue;
                    for (const el of [root, ...root.querySelectorAll('*')]) {
                        for (const a of el.attributes) {
                            if (['title', 'alt', 'placeholder', 'value'].includes(a.name) || a.name.startsWith('aria-') || a.name.startsWith('data-')) attrs.push(a.value);
                        }
                        if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.value) attrs.push(el.value);
                    }
                }
                return {
                    attrs: attrs.join(' | '),
                    text: pageEl.textContent + ' ' + document.getElementById('modal-behind-period').textContent,
                    banner: banner ? { shown: !banner.hidden && banner.offsetParent !== null, text: banner.textContent.trim() } : null,
                    pressed: btn ? btn.getAttribute('aria-pressed') : null,
                    btnText: btn ? btn.textContent.trim() : null,
                    btnH: btn ? btn.getBoundingClientRect().height : 0,
                    cls: pageEl.classList.contains('dashboard--private'),
                    showNames: (() => { const b = document.getElementById('behind-names-btn'); return !!b && b.style.display !== 'none'; })(),
                    stored: localStorage.getItem('dashboard-privacy-mode')
                };
            });
            const draw = async () => { await page.evaluate(() => router.navigate('dashboard')); await page.waitForTimeout(2500); };
            await draw();
            let v = await snap();
            // Off by default, and the fake set does put names on the dashboard
            assert(v.pressed === 'false' && v.banner && !v.banner.shown && !v.cls && v.stored === null, 'off by default: ' + JSON.stringify({ ...v, text: undefined }));
            assert(/\bAda\b/.test(v.text) && /\bNoah\b/.test(v.text) && /\bMaya\b/.test(v.text), 'the fake set should show names with privacy mode off');
            assert(v.btnH >= 44, 'toggle height ' + v.btnH);
            // On
            await page.click('#privacy-toggle');
            await page.waitForTimeout(2500);
            v = await snap();
            assert(v.pressed === 'true' && v.btnText === 'Privacy mode: ON' && v.banner.shown && /PRIVACY MODE ON/.test(v.banner.text) && v.cls && v.stored === 'on', 'on: ' + JSON.stringify({ ...v, text: undefined }));
            const leak = v.text.match(names);
            assert(!leak, 'a name or email on the dashboard in privacy mode: "' + (leak && leak[0]) + '" in ' + v.text.replace(/\s+/g, ' ').slice(0, 1500));
            const attrLeak = v.attrs.match(names);
            assert(!attrLeak, 'a name or email in an attribute in privacy mode: "' + (attrLeak && attrLeak[0]) + '" in ' + v.attrs.slice(0, 1500));
            assert(/1 student absent/.test(v.text) && /\b[12] drop-ins? today/.test(v.text) && /Needs you: \d+/.test(v.text) && /Missing work: \d+/.test(v.text) && /Absence follow-ups: 1/.test(v.text), 'counts: ' + v.text.replace(/\s+/g, ' ').slice(0, 1500));
            assert(!v.showNames, 'the Behind card offers Show names in privacy mode');
            await page.evaluate(() => pages.dashboard.toggleBehindNames());
            assert(!names.test((await snap()).text), 'Show names worked in privacy mode');
            // Remembered on this device (a reload keeps it on)
            await page.reload({ waitUntil: 'load' });
            await waitForStartup(page);
            await draw();
            v = await snap();
            assert(v.pressed === 'true' && v.banner.shown && !names.test(v.text), 'after a reload: ' + JSON.stringify({ ...v, text: v.text.slice(0, 300) }));
            // Off again: names back
            await page.click('#privacy-toggle');
            await page.waitForTimeout(2500);
            v = await snap();
            assert(v.pressed === 'false' && !v.banner.shown && !v.cls && v.stored === null && /\bAda\b/.test(v.text), 'off again: ' + JSON.stringify({ ...v, text: v.text.slice(0, 300) }));
            // Nothing synced was written by the toggle
            const keys = await page.evaluate(async () => (await db.settings.toArray()).map(x => x.key));
            assert(!keys.some(k => /privacy/i.test(k)), 'privacy mode went into synced settings: ' + keys.join());
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 's920: in privacy mode, Notify teachers asks with counts only (no student or teacher name, no email address); off, it still lists them',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true', 'dashboard-privacy-mode': 'on' };
            const { context, page, errors } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ ids }) => {
                const now = new Date().toISOString();
                const today = getTodayString();
                const s = ids.studentIds;
                await db.students.update(s[1], { wildcatTeacher: 'Mx Faketeacher', wildcatTeacherEmail: 'faketeacher@example.test' });
                for (const id of [s[1], s[2]]) await db.attendance.add({ studentId: String(id), date: today, period: 'wildcat', status: 'present', createdAt: now });
            }, { ids });
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(2000);
            const ask = () => page.evaluate(async () => {
                const asked = [];
                const keep = window.confirm;
                window.confirm = t => { asked.push(String(t)); return false; };
                try { await pages.dashboard.sendRosterNotifications(); } finally { window.confirm = keep; }
                return asked;
            });
            const names = /\b(Ada|Liam|Maya|Noah|Tester|Sample|Fixture|Faketeacher)\b|O'Brien|@/;
            let asked = await ask();
            assert(asked.length === 1, 'expected one confirm: ' + JSON.stringify(asked));
            assert(!names.test(asked[0]), 'the confirm shows a name or an email in privacy mode: ' + asked[0]);
            assert(/Send Wildcat emails for 2 student\(s\) to 2 teacher\(s\)\?/.test(asked[0]), 'counts-only confirm: ' + asked[0]);
            // Privacy mode off: the full review list is back (names and addresses)
            await page.evaluate(() => localStorage.removeItem('dashboard-privacy-mode'));
            asked = await ask();
            assert(asked.length === 1 && /Liam/.test(asked[0]) && /faketeacher@example\.test/.test(asked[0]), 'privacy off should list names: ' + asked[0]);
            assert(stub.callsFor('send_roster_notifications').length === 0, 'nothing should be sent after Cancel');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'R2 K3: regression flag from the engine scores: crossing 85 ("below Proficient"), crossing 70 ("below Developing"), two drops in a row; not for one drop, rising or never above; a removed rating recomputes; labels follow REGRESSION_TIER_LABELS',
        fn: async ({ browser, base }) => {
            const { context, page, errors } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const cfg = masteryEngine.mergeConfig(null);
                const L = { B: 'Beginning', D: 'Developing', P: 'Proficient', A: 'Advanced' };
                const obs = seq => seq.split(',').map((x, i) => ({ id: i + 1, rating: L[x], createdAt: `2026-11-${String(i + 10).padStart(2, '0')}T12:00:00.000Z` }));
                const f = seq => dashKeepers.regressionFlag(obs(seq), cfg, 'weighted-average');
                const out = { lines: REGRESSION_TIER_LINES.slice(), a: f('P,P,A,B'), b: f('A,P,P'), c: f('A,A,P'), d: f('D,P,P'), e: f('D,P,D'), g: f('D,B') };
                // K3f: remove the last rating of P,P,A,B (deletedAt): the history is P,P,A again, no flag
                const pf = obs('P,P,A,B'); pf[3].deletedAt = '2026-11-20T00:00:00.000Z';
                out.f = dashKeepers.regressionFlag(pf, cfg, 'weighted-average');
                const keep = REGRESSION_TIER_LABELS[70];
                REGRESSION_TIER_LABELS[70] = 'FAKE LABEL 70';
                out.h = f('D,B');
                REGRESSION_TIER_LABELS[70] = keep;
                return out;
            });
            assert(JSON.stringify(r.lines) === '[70,85]', 'tier lines: ' + JSON.stringify(r.lines));
            assert(r.a && r.a.label === 'below Proficient' && r.a.before === 94.8 && r.a.after === 76.9, 'K3a: ' + JSON.stringify(r.a));
            assert(r.b && r.b.label === 'two drops in a row' && r.b.before === 94 && r.b.after === 90.4, 'K3b: ' + JSON.stringify(r.b));
            assert(r.c === null && r.d === null && r.e === null, 'K3c/d/e should not flag: ' + JSON.stringify([r.c, r.d, r.e]));
            assert(r.g && r.g.label === 'below Developing' && r.g.before === 70 && r.g.after === 62, 'K3g: ' + JSON.stringify(r.g));
            assert(r.f === null, 'K3f: a removed rating should recompute: ' + JSON.stringify(r.f));
            assert(r.h && r.h.label === 'FAKE LABEL 70', 'K3h: ' + JSON.stringify(r.h));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'R2 K1: 2+ absences in the last 10 school days (no-school days skipped, today once attendance is taken, late and Wildcat not counted, deleted and archived students never listed)',
        fn: async ({ browser, base }) => {
            const { context, page, errors } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const today = '2026-12-10';   // a Thursday
                const ni = [{ start: '2026-12-07', type: 'no-school' }];   // Monday off
                const S = (id, extra) => ({ id, firstName: 'Fake' + id, lastName: 'Student', status: 'active', ...extra });
                const students = [S(1), S(2), S(3), S(4), S(5, { status: 'archived' })];
                const A = (studentId, date, status = 'absent', period = '1') => ({ studentId: String(studentId), date, status, period });
                // The 10 school days before today: Dec 9, 8, 4, 3, 2, 1, Nov 30, 27, 26, 25 (Dec 7 off)
                const att = [
                    A(1, '2026-12-09'), A(1, '2026-11-25'),                 // 2 in the window
                    A(2, '2026-12-08'),                                      // once
                    A(3, '2026-11-24'), A(3, '2026-11-23'),                  // 11 and 12 school days ago
                    A(4, '2026-12-09', 'late'), A(4, '2026-12-08', 'late'), A(4, '2026-12-04', 'absent', 'wildcat'), A(4, '2026-12-03', 'absent', 'wildcat'),
                    A(5, '2026-12-09'), A(5, '2026-12-08')
                ];
                const run = (a) => dashKeepers.absenceFlags({ today, niDays: ni, students: students.filter(s => s.status === 'active'), attendance: a })
                    .map(x => `${x.student.id}:${x.count} of ${x.of}`);
                const before = run(att);
                // Attendance taken today: today joins the window and Nov 25 drops out
                const after = run(att.concat([A(2, today), A(9, today, 'present')]));
                return { before, after, window: dashKeepers.lastSchoolDays('2026-12-09', 10, ni) };
            });
            assert(r.window.length === 10 && r.window[9] === '2026-11-25' && !r.window.includes('2026-12-07'), 'window: ' + JSON.stringify(r.window));
            assert(JSON.stringify(r.before) === JSON.stringify(['1:2 of 10']), 'K1a-d: ' + JSON.stringify(r.before));
            assert(JSON.stringify(r.after) === JSON.stringify(['2:2 of 10']), 'with today taken: ' + JSON.stringify(r.after));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'R2 K0, K2, K4: "For you" renders four cards; top 3 per period in the s910 order; Checked in snoozes the check-in day plus 3 school days in a dashSnooze:<uid> settings row, Undo writes a cleared value (never a delete); mirror lists and mirrorDays; privacy mode removes the whole section',
        fn: async ({ browser, base }) => {
            const { context, page, errors } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const seeded = await page.evaluate(async ({ ids }) => {
                const now = new Date().toISOString();
                const today = getTodayString();
                const s = ids.studentIds;
                // Two more fake students in period 1 (6 in all)
                const year = await getActiveSchoolYear();
                for (const [f, l] of [['Zed', 'Extra'], ['Una', 'Spare']]) {
                    const id = await db.students.add({ firstName: f, lastName: l, name: f + ' ' + l, email: f.toLowerCase() + '@example.test', classId: ids.classId, status: 'active', createdAt: now });
                    await db.enrollments.add({ studentId: id, period: '1', schoolYear: year, createdAt: now });
                    s.push(id);
                }
                // K4b: an archived and a soft-deleted fake student, both enrolled, never rated or noted
                for (const [f, extra] of [['Archfake', { status: 'archived' }], ['Delfake', { status: 'active', deletedAt: now }]]) {
                    const id = await db.students.add({ firstName: f, lastName: 'Student', classId: ids.classId, createdAt: now, ...extra });
                    await db.enrollments.add({ studentId: id, period: '1', schoolYear: year, createdAt: now });
                }
                await db.settings.put({ key: 'mastery-mode-' + ids.classId, value: 'weighted-average' });
                const weld = await db.skills.add({ name: 'Fake Welding', category: 'Fabrication', createdAt: now });
                const paint = await db.skills.add({ name: 'Fake Painting', category: 'Fabrication', createdAt: now });
                const sketch = await db.skills.add({ name: 'Fake Sketching', category: 'Design', createdAt: now });
                await db.skills.add({ name: 'Fake Unused', category: 'Design', createdAt: now });
                await db.activities.update(ids.activityId, { skillsAssessed: [{ skillId: weld }, { skillId: paint }, { skillId: sketch }] });
                // K3 data: Ada P,P,A,B on welding (recent)
                const L = ['Proficient', 'Proficient', 'Advanced', 'Beginning'];
                for (let i = 0; i < L.length; i++) await db.skillObservations.add({ studentId: s[0], skillId: weld, activityId: ids.activityId, rating: L[i], createdAt: new Date(Date.now() - (4 - i) * 3600e3).toISOString() });
                // Sketching rated only before the school year (K4c): never this semester
                await db.skillObservations.add({ studentId: s[1], skillId: sketch, activityId: ids.activityId, rating: 'Proficient', observedAt: '2020-01-06T12:00:00.000Z', createdAt: '2020-01-06T12:00:00.000Z' });
                // A note 0 days ago for Liam (not listed in the mirror)
                await db.notes.add({ entityType: 'student', entityId: s[1], content: 'fake note', createdAt: now });
                // Alerts of different D16 ranks, all period 1
                await db.alerts.clear(); await db.tasks.clear();
                const al = (k, type, since, sid) => ({ alertKey: k, type, since, title: 'T ' + k, detail: '', linkedEntityType: 'student', linkedEntityId: sid });
                await db.alerts.bulkAdd([al('overdue-a', 'overdue', '2026-12-01', s[0]), al('cp-behind-b', 'checkpoint', '2026-12-02', s[1]), al('overdue-c', 'overdue', '2026-12-05', s[2]),
                    al('cp-behind-d', 'checkpoint', '2026-12-04', s[3]), al('overdue-e', 'overdue', '2026-12-03', s[4])]);
                return { s, today, uids: Object.fromEntries((await db.students.toArray()).map(x => [x.id, x.uid])) };
            }, { ids });
            assert(Object.values(seeded.uids).every(Boolean), 'every fake student should have a uid: ' + JSON.stringify(seeded.uids));
            // Draw only the keepers (the dashboard's own refresh would rebuild the fake alerts)
            const draw = () => page.evaluate(async () => { await pages.dashboard.loadForYou(); });
            const read = () => page.evaluate(() => {
                const root = document.getElementById('dashboard-for-you');
                if (!root) return null;
                const k = id => root.querySelector(`[data-keeper="${id}"]`);
                return {
                    cards: [...root.querySelectorAll('[data-keeper]')].map(c => c.dataset.keeper),
                    top: [...k('k2').querySelectorAll('[data-period="1"] .for-you__row')].map(r => r.dataset.student),
                    snoozedBtn: (k('k2').querySelector('#for-you-snoozed-btn') || {}).textContent || '',
                    k3: k('k3').textContent.replace(/\s+/g, ' '),
                    k4students: k('k4').querySelector('[data-mirror="students"]').textContent.replace(/\s+/g, ' '),
                    k4skills: k('k4').querySelector('[data-mirror="skills"]').textContent.replace(/\s+/g, ' '),
                    btnH: Math.min(...[...root.querySelectorAll('button, select')].map(b => b.getBoundingClientRect().height))
                };
            });
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(1500);
            await page.evaluate(async () => { await db.alerts.clear(); });
            await page.evaluate(async ({ s }) => {
                const al = (k, type, since, sid) => ({ alertKey: k, type, since, title: 'T ' + k, detail: '', linkedEntityType: 'student', linkedEntityId: sid });
                await db.alerts.bulkAdd([al('overdue-a', 'overdue', '2026-12-01', s[0]), al('cp-behind-b', 'checkpoint', '2026-12-02', s[1]), al('overdue-c', 'overdue', '2026-12-05', s[2]),
                    al('cp-behind-d', 'checkpoint', '2026-12-04', s[3]), al('overdue-e', 'overdue', '2026-12-03', s[4])]);
            }, { s: seeded.s });
            // 3.3: no request leaves the app's origin and no console error through render, Checked in, Snoozed, Undo and the X change
            const origin = new URL(base).origin;
            const offOrigin = [];
            const consoleErrors = [];
            const onReq = r => { const u = r.url(); if (!/^(data|blob):/.test(u) && new URL(u).origin !== origin) offOrigin.push(u); };
            const onCon = m => { if (m.type() === 'error') consoleErrors.push(m.text()); };
            page.on('request', onReq);
            page.on('console', onCon);
            await draw();
            let v = await read();
            assert(v && JSON.stringify(v.cards) === '["k1","k2","k3","k4"]', 'four cards: ' + JSON.stringify(v));
            const S = seeded.s.map(String);
            // K2a: D16: behind (d 12-04, b 12-02) then missing work (c 12-05, e 12-03, a 12-01): top 3 = d, b, c
            assert(JSON.stringify(v.top) === JSON.stringify([S[3], S[1], S[2]]), 'K2a top 3: ' + JSON.stringify(v.top));
            const shared = await page.evaluate(async () => alertOrder.sort(alertOrder.collect(await db.alerts.toArray(), [])).map(i => String(i.linkedEntityId)));
            assert(JSON.stringify(shared.slice(0, 3)) === JSON.stringify(v.top), 'K2 matches s910 order: ' + JSON.stringify(shared));
            assert(v.btnH >= 44, 'controls under 44 px: ' + v.btnH);
            // K3 shows Ada's welding drop
            assert(/Fake Welding: below Proficient \(94\.8 to 76\.9\)/.test(v.k3), 'K3 card: ' + v.k3);
            // K4: Liam has a note today, Ada was rated today; the 4 others never: listed. Sketching/Painting never rated this semester; Unused not assessable
            assert(/^ ?4 students/.test(v.k4students) && !/Liam|Ada/.test(v.k4students) && /Maya/.test(v.k4students), 'K4a: ' + v.k4students);
            assert(!/Archfake|Delfake/.test(v.k4students), 'K4b: an archived or soft-deleted student in the Mirror list: ' + v.k4students);
            assert(/2 skills/.test(v.k4skills) && /Design: Fake Sketching/.test(v.k4skills) && /Fabrication: Fake Painting/.test(v.k4skills) && !/Welding|Unused/.test(v.k4skills), 'K4c: ' + v.k4skills);
            // K2b: Checked in on #1: #4 moves up; the row is dashSnooze:<uid>, until = the 3rd school day after today
            await page.click(`#dashboard-for-you [data-student="${S[3]}"] button.for-you__btn`);
            await page.waitForTimeout(300);
            v = await read();
            assert(JSON.stringify(v.top) === JSON.stringify([S[1], S[2], S[4]]) && /Snoozed \(1\)/.test(v.snoozedBtn), 'after Checked in: ' + JSON.stringify(v));
            const row = await page.evaluate(async uid => db.settings.get('dashSnooze:' + uid), seeded.uids[seeded.s[3]]);
            const expectUntil = await page.evaluate(async today => { const ni = await getActiveNonInstructionalDays(); return nthSchoolDayDate(dashKeepers.addDays(today, 1), 3, ni); }, seeded.today);
            assert(row && row.value.until === expectUntil && row.value.setAt && row.updatedAt, 'snooze row: ' + JSON.stringify(row));
            // The days: snoozed through until, back the school day after; the constant drives it
            const days = await page.evaluate(() => {
                const ni = [{ start: '2026-12-15', type: 'no-school' }];
                const until = dashKeepers.snoozeUntil('2026-12-10', ni);          // Thu; Fri, Mon, (Tue off), Wed
                const until2 = dashKeepers.snoozeUntil('2026-12-10', ni, 2);
                const v = { until };
                return { until, until2, on: ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-16'].map(d => dashKeepers.isSnoozed(v, d)), back: dashKeepers.isSnoozed(v, '2026-12-17') };
            });
            assert(days.until === '2026-12-16' && days.until2 === '2026-12-14' && days.on.every(Boolean) && days.back === false, 'K2b days: ' + JSON.stringify(days));
            // K2g: Undo writes a cleared value; the row stays; no settings delete
            await page.evaluate(() => { window.__settingsDeletes = 0; db.settings.hook('deleting', () => { window.__settingsDeletes++; }); });
            await page.click('#for-you-snoozed-btn');
            await page.click(`#dashboard-for-you [data-snoozed="${S[3]}"] button`);
            await page.waitForTimeout(300);
            v = await read();
            const cleared = await page.evaluate(async uid => db.settings.get('dashSnooze:' + uid), seeded.uids[seeded.s[3]]);
            assert(JSON.stringify(v.top) === JSON.stringify([S[3], S[1], S[2]]) && !v.snoozedBtn, 'after Undo: ' + JSON.stringify(v));
            assert(cleared && cleared.value.until === null && cleared.value.clearedAt, 'cleared row: ' + JSON.stringify(cleared));
            assert(await page.evaluate(() => window.__settingsDeletes) === 0, 'a settings row was deleted');
            // K4d: X = 5 is stored in settings, survives a reload
            await page.selectOption('#for-you-mirror-days', '5');
            await page.waitForTimeout(300);
            assert((await page.evaluate(() => db.settings.get('mirrorDays'))).value === 5, 'mirrorDays not stored');
            page.off('request', onReq);
            page.off('console', onCon);
            assert(offOrigin.length === 0, 'requests left the origin: ' + JSON.stringify(offOrigin));
            assert(real(consoleErrors).length === 0, 'console errors: ' + JSON.stringify(consoleErrors));
            await page.reload({ waitUntil: 'load' });
            await waitForStartup(page);
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(1500);
            assert(await page.evaluate(() => document.getElementById('for-you-mirror-days').value) === '5', 'mirrorDays after reload');
            // K0: privacy mode removes the section from the DOM; no fake name on the dashboard
            await page.click('#privacy-toggle');
            await page.waitForTimeout(2500);
            const k0 = await page.evaluate(() => ({ root: !!document.getElementById('dashboard-for-you'), text: document.getElementById('page-dashboard').textContent }));
            assert(!k0.root, 'K0: the For you section is still in the DOM');
            assert(!/\b(Ada|Liam|Maya|Noah|Zed|Una)\b/.test(k0.text), 'K0: a fake name on the dashboard in privacy mode');
            await page.click('#privacy-toggle');
            await page.waitForTimeout(2500);
            v = await read();
            assert(v && v.cards.length === 4, 'K0: off again, four cards: ' + JSON.stringify(v));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'R2 K2c/K2f/K2g sync: the PC snoozes one fake student and the iPad another before either syncs; after PC, iPad, PC syncs both devices show both snoozed in two dashSnooze:<uid> rows; an Undo on the iPad reaches the PC as a cleared row (no row deleted)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const a = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(a.page);
            const push = page => page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            const pull = page => page.evaluate(async () => { await driveSyncPull.checkOnLoad(); if (driveSyncPull.applyPending) await driveSyncPull.applyPending(); });
            await push(a.page);
            const b = await openApp(browser, base, { stub, localStorageInit: ls });
            await b.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await pull(b.page);
            await b.page.waitForTimeout(500);
            const uidOf = (page, i) => page.evaluate(async ({ id }) => (await db.students.get(id) || {}).uid, { id: ids.studentIds[i] });
            const ux = await uidOf(a.page, 0), uy = await uidOf(a.page, 1);
            assert(ux && uy && ux === await uidOf(b.page, 0) && uy === await uidOf(b.page, 1), 'set-up: the same uids on both devices: ' + JSON.stringify([ux, uy, await uidOf(b.page, 0), await uidOf(b.page, 1)]));
            const checkIn = (page, uid) => page.evaluate(async uid => {
                const s = await db.students.where('uid').equals(uid).first();
                await dashKeepers.checkIn(s, getTodayString(), await getActiveNonInstructionalDays());
            }, uid);
            await checkIn(a.page, ux);    // X on the PC
            await checkIn(b.page, uy);    // Y on the iPad, before either syncs
            await push(a.page); await pull(b.page);
            await push(b.page); await pull(a.page);
            const state = page => page.evaluate(async () => {
                const today = getTodayString();
                const rows = (await db.settings.toArray()).filter(r => String(r.key).startsWith('dashSnooze:'));
                return { n: rows.length, snoozed: rows.filter(r => dashKeepers.isSnoozed(r.value, today)).map(r => r.key.slice(11)).sort() };
            });
            const both = [ux, uy].sort();
            let sa = await state(a.page), sb = await state(b.page);
            assert(sa.n === 2 && JSON.stringify(sa.snoozed) === JSON.stringify(both), 'PC after sync: ' + JSON.stringify(sa));
            assert(sb.n === 2 && JSON.stringify(sb.snoozed) === JSON.stringify(both), 'iPad after sync: ' + JSON.stringify(sb));
            // Undo X on the iPad: a cleared value reaches the PC; both rows stay on both devices
            await b.page.evaluate(async uid => { await dashKeepers.undoCheckIn(await db.students.where('uid').equals(uid).first()); }, ux);
            await push(b.page); await pull(a.page);
            await push(a.page); await pull(b.page);
            sa = await state(a.page); sb = await state(b.page);
            assert(sa.n === 2 && JSON.stringify(sa.snoozed) === JSON.stringify([uy]), 'PC after the Undo: ' + JSON.stringify(sa));
            assert(sb.n === 2 && JSON.stringify(sb.snoozed) === JSON.stringify([uy]), 'iPad after the Undo: ' + JSON.stringify(sb));
            assert(real(a.errors).length === 0 && real(b.errors).length === 0, 'page errors: ' + real(a.errors).concat(real(b.errors)).join(' | '));
            await a.context.close(); await b.context.close();
        }
    },
    {
        name: 'R2 K2d: a snooze survives a reload, and a Replace All from a backup made after the snooze',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const { context, page, errors } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            const sid = ids.studentIds[2];
            const snoozed = () => page.evaluate(async sid => {
                const s = await db.students.get(sid);
                const row = await db.settings.get('dashSnooze:' + s.uid);
                const d = await dashKeepers.load();
                return { row: row ? row.value : null, listed: d.snoozedStudents.map(x => x.id) };
            }, sid);
            await page.evaluate(async sid => { await dashKeepers.checkIn(await db.students.get(sid), getTodayString(), await getActiveNonInstructionalDays()); }, sid);
            let v = await snoozed();
            assert(v.row && v.row.until && JSON.stringify(v.listed) === JSON.stringify([sid]), 'after Checked in: ' + JSON.stringify(v));
            await page.reload({ waitUntil: 'load' });
            await waitForStartup(page);
            v = await snoozed();
            assert(v.row && v.row.until && JSON.stringify(v.listed) === JSON.stringify([sid]), 'after a reload: ' + JSON.stringify(v));
            // A backup made after the snooze, then Replace All from it
            const backup = await T.exportFile(page);
            assert((backup.settings || []).some(r => String(r.key).startsWith('dashSnooze:')), 'the backup has no dashSnooze row');
            await T.reseed(page, backup);
            await page.waitForTimeout(500);
            v = await snoozed();
            assert(v.row && v.row.until && JSON.stringify(v.listed) === JSON.stringify([sid]), 'after Replace All: ' + JSON.stringify(v));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'R2 K2c (uid mode) and K4d (sync): after the cutover, a snooze reaches the same fake student on the other device under a different local id (not the student holding that id there); mirrorDays is 10 with no row and X = 15 set on one device shows on the other',
        fn: async ({ browser, base }) => {
            const T = p20Helpers;
            const A = await openApp(browser, base);
            const ids = await seedFakeData(A.page);
            await T.cutover(A.page);
            const B = await openApp(browser, base);
            await T.asIPad(B.page);
            await T.reseed(B.page, await T.exportFile(A.page));
            // One new fake student on each device between syncs: the local ids collide
            const add = (page, who) => page.evaluate(async ({ who, classId }) => {
                const year = await getActiveSchoolYear();
                const sid = await db.students.add({ firstName: 'Fake', lastName: 'Snooze' + who, classId, status: 'active', anonId: await getNextAnonId() });
                await db.enrollments.add({ studentId: sid, period: '1', schoolYear: year });
                return sid;
            }, { who, classId: ids.classId });
            const aId = await add(A.page, 'PC');
            const bId = await add(B.page, 'iPad');
            assert(aId === bId, 'the local ids did not collide, so the test proves nothing: ' + JSON.stringify({ aId, bId }));
            await T.pull(A.page, await T.syncFile(B.page));
            await T.pull(B.page, await T.syncFile(A.page));
            const local = (page, last) => page.evaluate(async last => { const s = (await db.students.toArray()).find(x => x.lastName === last); return s ? { id: s.id, uid: s.uid } : null; }, last);
            const pcOnA = await local(A.page, 'SnoozePC'), pcOnB = await local(B.page, 'SnoozePC'), ipadOnB = await local(B.page, 'SnoozeiPad');
            assert(pcOnA && pcOnB && ipadOnB && pcOnA.uid === pcOnB.uid && pcOnA.id !== pcOnB.id && ipadOnB.id === pcOnA.id, 'set-up: ' + JSON.stringify({ pcOnA, pcOnB, ipadOnB }));
            // K4d: 10 with no mirrorDays row
            const md = page => page.evaluate(async () => ({ days: await dashKeepers.mirrorDays(), row: (await db.settings.get('mirrorDays')) || null }));
            const a0 = await md(A.page);
            assert(a0.days === 10 && a0.row === null, 'default X: ' + JSON.stringify(a0));
            // Snooze SnoozePC and set X = 15 on A; sync A, then B
            await A.page.evaluate(async () => {
                const s = (await db.students.toArray()).find(x => x.lastName === 'SnoozePC');
                await dashKeepers.checkIn(s, getTodayString(), await getActiveNonInstructionalDays());
                await dashKeepers.setMirrorDays(15);
            });
            await T.pull(B.page, await T.syncFile(A.page));
            await T.pull(A.page, await T.syncFile(B.page));
            const onB = await B.page.evaluate(async () => {
                const d = await dashKeepers.load();
                return { snoozed: d.snoozedStudents.map(s => s.lastName + ':' + s.id), keys: (await db.settings.toArray()).filter(r => String(r.key).startsWith('dashSnooze:')).map(r => r.key) };
            });
            assert(JSON.stringify(onB.snoozed) === JSON.stringify(['SnoozePC:' + pcOnB.id]) && JSON.stringify(onB.keys) === JSON.stringify(['dashSnooze:' + pcOnA.uid]), 'B resolves the snooze by uid: ' + JSON.stringify({ onB, pcOnB, ipadOnB }));
            const b1 = await md(B.page);
            assert(b1.days === 15 && b1.row && b1.row.value === 15, "B's mirrorDays after sync: " + JSON.stringify(b1));
            await B.page.evaluate(() => router.navigate('dashboard'));
            await B.page.waitForTimeout(2000);
            await B.page.evaluate(() => pages.dashboard.loadForYou());
            const sel = await B.page.evaluate(() => (document.getElementById('for-you-mirror-days') || {}).value);
            assert(sel === '15', "B's select shows " + sel);
            assert(real(A.errors).length === 0 && real(B.errors).length === 0, 'page errors: ' + real(A.errors).concat(real(B.errors)).join(' | '));
            await A.context.close(); await B.context.close();
        }
    },
    {
        name: 'R2 shell: sidebar wordmark; header with the day, the date as h1 and the sync line; the Now card with the period ruler; three columns; one red button; no emoji on the dashboard, sidebar or header; new controls 44 px',
        fn: async ({ browser, base }) => {
            const ls = { 'drive-sync-enabled': 'true', 'last-drive-sync-push': '2026-12-10T13:00:00.000Z', 'last-drive-sync-received': '2026-12-10T14:41:00.000Z' };
            const { context, page, errors } = await openApp(browser, base, { localStorageInit: ls });
            await page.setViewportSize({ width: 1180, height: 820 });
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ ids }) => {
                await db.activities.update(ids.activityId, { contractCode: 'E9-FAKE-1' });
                await db.settings.put({ key: 'bell-schedules', value: { normal: { 1: { start: '00:00', end: '23:58' }, 2: { start: '23:58', end: '23:59' }, wildcat: { start: '00:00', end: '00:00' } } } });
                await pages.dashboard.updateCurrentPeriod();
                pages.dashboard.hideBehindPopup();
            }, { ids });
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(2000);
            await page.evaluate(() => pages.dashboard.loadNowCard());
            await page.waitForTimeout(300);
            const v = await page.evaluate(() => {
                const q = s => document.querySelector(s);
                const vis = el => !!el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden';
                const card = q('#dashboard-now-card');
                const reds = [...document.querySelectorAll('#page-dashboard .btn--primary')].filter(vis);
                const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{23F0}-\u{23FF}]/u;
                const scan = ['#page-dashboard', '#sidebar', 'header.header'].map(s => { const el = q(s); const m = el ? el.textContent.match(emoji) : null; return m ? s + ': ' + m[0] : null; }).filter(Boolean);
                const cols = getComputedStyle(q('.dashboard__row-split')).gridTemplateColumns.split(' ').length;
                const controls = [...card.querySelectorAll('button')].concat([q('#global-search')]).filter(vis).map(b => Math.round(b.getBoundingClientRect().height));
                return {
                    brand: (q('.sidebar__wordmark') || {}).textContent + ' | ' + (q('.sidebar__subline') || {}).textContent,
                    sidebarBg: getComputedStyle(q('#sidebar')).backgroundColor,
                    sidebarW: Math.round(q('#sidebar').getBoundingClientRect().width),
                    day: q('#dashboard-day').textContent, h1: q('#dashboard-date').tagName + ':' + q('#dashboard-date').textContent,
                    sync: q('#dashboard-sync-line').textContent.trim(), syncCls: q('#dashboard-sync-line').className,
                    label: card.querySelector('.now-card__label').textContent, hero: card.querySelector('.now-card__hero').textContent,
                    line: (card.querySelector('.now-card__line') || {}).textContent || '',
                    buttons: [...card.querySelectorAll('.now-card__actions button')].map(b => b.className.replace('btn ', '') + ':' + b.textContent),
                    ruler: [...card.querySelectorAll('.ruler__seg')].map(x => x.dataset.period + ':' + x.dataset.state),
                    reds: reds.map(b => b.textContent.trim()), scan, cols, controls,
                    needs: q('.dashboard__action-panel .dashboard__section-title').textContent,
                    notify: q('#btn-send-roster-emails').className
                };
            });
            assert(v.brand === 'ShopFlow | Room 118 · 2026–27' && v.sidebarBg === 'rgb(26, 26, 24)' && v.sidebarW === 200, 'sidebar: ' + JSON.stringify([v.brand, v.sidebarBg, v.sidebarW]));
            const today = await page.evaluate(() => new Date());
            assert(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/.test(v.day) && /^H1:[A-Z][a-z]+ \d{1,2}, \d{4}$/.test(v.h1), 'header: ' + JSON.stringify([v.day, v.h1, today]));
            assert(/^Synced \d{1,2}:\d{2} [AP]M from iPad$/.test(v.sync) && /sync-line--ok/.test(v.syncCls), 'sync line: ' + JSON.stringify([v.sync, v.syncCls]));
            assert(v.label === 'Now · Period 1' && v.hero === 'Test Engineering 1' && /^E9-FAKE-1 · Test Activity 1( · Day 1 of 1)?$/.test(v.line), 'Now card: ' + JSON.stringify([v.label, v.hero, v.line]));
            assert(JSON.stringify(v.buttons) === JSON.stringify(['btn--primary:Take attendance', 'btn--secondary:Checkpoints', 'btn--secondary:End class']), 'Now buttons: ' + JSON.stringify(v.buttons));
            assert(JSON.stringify(v.ruler) === JSON.stringify(['1:now', '2:ahead', 'wildcat:done']), 'ruler: ' + JSON.stringify(v.ruler));
            assert(JSON.stringify(v.reds) === JSON.stringify(['Take attendance']), 'one red button: ' + JSON.stringify(v.reds));
            assert(v.scan.length === 0, 'emoji: ' + JSON.stringify(v.scan));
            assert(v.cols === 3 && v.needs === 'Needs you today', 'three columns: ' + JSON.stringify([v.cols, v.needs]));
            assert(v.controls.length >= 4 && v.controls.every(h => h >= 44), 'controls under 44 px: ' + JSON.stringify(v.controls));
            assert(/btn--dark/.test(v.notify), 'Notify teachers should be .btn--dark: ' + v.notify);
            // A failed sync: the line turns to caution and offers a retry
            const failed = await page.evaluate(() => { localStorage.setItem('drive-sync-paused', 'fake pause'); pages.dashboard.renderSyncLine(); const el = document.getElementById('dashboard-sync-line'); const t = [el.textContent.trim(), el.className, el.disabled]; localStorage.removeItem('drive-sync-paused'); return t; });
            assert(/^Last synced \d{1,2}:\d{2} [AP]M · tap to retry$/.test(failed[0]) && /sync-line--failed/.test(failed[1]) && failed[2] === false, 'failed sync line: ' + JSON.stringify(failed));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'R2 shell (R7 fix 1): the absence follow-up keeps its house prefix on the Tasks page (full card); only the dashboard row (compact) drops it',
        fn: async ({ browser, base }) => {
            const { context, page, errors } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const task = { id: 999, description: 'Fake follow-up', type: 'auto', subtype: 'absence-followup', completed: false, status: 'pending', absenceDates: ['2026-12-09'], createdAt: '2026-12-09T12:00:00.000Z' };
                return { full: renderTaskCard(task, { compact: false }).textContent, compact: renderTaskCard(task, { compact: true }).textContent };
            });
            assert(r.full.includes('\u{1F3E0} Fake follow-up'), 'Tasks page card lost its prefix: ' + r.full.replace(/\s+/g, ' '));
            assert(!/\u{1F3E0}/u.test(r.compact), 'the dashboard row still has the emoji: ' + r.compact.replace(/\s+/g, ' '));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'R2 shell (3.3): every new text colour pair (sidebar, header, sync line ok and failed, Now card, ruler) is a row of the Blueprint 3.2 contrast table; no request leaves the origin and no console error through render, a sync-line retry and the privacy toggle',
        fn: async ({ browser, base }) => {
            const ls = { 'drive-sync-enabled': 'true', 'last-drive-sync-push': '2026-12-10T13:00:00.000Z', 'last-drive-sync-received': '2026-12-10T14:41:00.000Z' };
            const { context, page, errors } = await openApp(browser, base, { localStorageInit: ls });
            await page.setViewportSize({ width: 1180, height: 820 });
            const origin = new URL(base).origin;
            const offOrigin = [];
            const consoleErrors = [];
            page.on('request', r => { const u = r.url(); if (!/^(data|blob):/.test(u) && new URL(u).origin !== origin) offOrigin.push(u); });
            page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
            const ids = await seedFakeData(page);
            await page.evaluate(async () => {
                await db.settings.put({ key: 'bell-schedules', value: { normal: { 1: { start: '00:00', end: '23:58' }, 2: { start: '23:58', end: '23:59' }, wildcat: { start: '00:00', end: '00:00' } } } });
                await pages.dashboard.updateCurrentPeriod();
                pages.dashboard.hideBehindPopup();
                router.navigate('dashboard');
            });
            await page.waitForTimeout(2000);
            await page.evaluate(() => pages.dashboard.loadNowCard());
            await page.waitForTimeout(300);
            // 3.2's table (text on background), plus tertiary = muted (R1's fix)
            const allowed = new Set([
                '1a1a18/f4f1ea', '1a1a18/ffffff', '5e5a52/f4f1ea', '5e5a52/ffffff',
                'ffffff/b8142b', 'b8142b/ffffff', 'b8142b/f4f1ea', 'ffffff/1f4e79', '1f4e79/e3ecf5',
                '2f6b2f/ffffff', '2f6b2f/e6efe3', '8a5a00/ffffff', '8a5a00/fbefd9', '5c3c00/fbefd9', 'b8142b/f9e2e5',
                'e8e3d8/1a1a18', 'b9b3a6/1a1a18', 'e8a3ae/1a1a18'
            ]);
            const pairs = () => page.evaluate(() => {
                const hex = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return c; if (m.length > 3 && Number(m[3]) === 0) return 'transparent'; return m.slice(0, 3).map(x => Number(x).toString(16).padStart(2, '0')).join(''); };
                const bgOf = el => { for (let e = el; e; e = e.parentElement) { const b = hex(getComputedStyle(e).backgroundColor); if (b !== 'transparent') return b; } return 'ffffff'; };
                const out = {};
                const add = (label, sel) => { const el = document.querySelector(sel); if (el && el.offsetParent !== null) out[label] = hex(getComputedStyle(el).color) + '/' + bgOf(el); else out[label] = 'missing'; };
                add('sidebar link', '.sidebar__nav-item:not(.sidebar__nav-item--active) a');
                add('sidebar active link', '.sidebar__nav-item--active a');
                add('wordmark', '.sidebar__wordmark');
                add('subline', '.sidebar__subline');
                add('header day', '#dashboard-day');
                add('header date', '#dashboard-date');
                add('sync line', '#dashboard-sync-line');
                add('now label', '.now-card__label');
                add('now hero', '.now-card__hero');
                add('now line', '.now-card__line');
                add('now primary', '.now-card__actions .btn--primary');
                add('now secondary', '.now-card__actions .btn--secondary');
                add('ruler label', '.ruler__seg--ahead .ruler__label');
                add('ruler now label', '.ruler__seg--now .ruler__label');
                return out;
            });
            const ok = await pairs();
            await page.evaluate(() => { localStorage.setItem('drive-sync-paused', 'fake pause'); pages.dashboard.renderSyncLine(); });
            const failed = (await pairs())['sync line'];
            const bad = Object.entries({ ...ok, 'sync line failed': failed }).filter(([, p]) => !allowed.has(p));
            assert(bad.length === 0, 'colour pairs not in the 3.2 table: ' + JSON.stringify(bad) + ' all: ' + JSON.stringify(ok));
            // A sync-line retry (driveSyncNow stubbed: nothing is sent) and the privacy toggle, on and off
            const retried = await page.evaluate(async () => {
                let n = 0;
                const keep = window.driveSyncNow;
                window.driveSyncNow = async () => { n++; };
                document.getElementById('dashboard-sync-line').click();
                await new Promise(r => setTimeout(r, 200));
                window.driveSyncNow = keep;
                localStorage.removeItem('drive-sync-paused');
                pages.dashboard.renderSyncLine();
                return n;
            });
            assert(retried === 1, 'the failed sync line did not retry: ' + retried);
            await page.click('#privacy-toggle');
            await page.waitForTimeout(2000);
            await page.click('#privacy-toggle');
            await page.waitForTimeout(2000);
            assert(offOrigin.length === 0, 'requests left the origin: ' + JSON.stringify(offOrigin));
            assert(real(consoleErrors).length === 0, 'console errors: ' + JSON.stringify(consoleErrors));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            assert(ids.classId, 'seed');
            await context.close();
        }
    },
    {
        name: 'auto-backups (i419, b101): a start-up step that fails no longer skips the backup check or the one-minute backup timer',
        fn: async ({ browser, base }) => {
            // A real start-up step (requestStoragePersistence) fails before the backup check
            const initScript = () => { if (navigator.storage) navigator.storage.persisted = () => Promise.reject(new Error('Fake start-up failure')); };
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-12-01T12:30:00-05:00', initScript });
            await page.waitForTimeout(1500);
            const slots = () => page.evaluate(async () => (await backupDb.backups.toArray()).map(b => b.localDate + ' ' + b.slot).sort().join(', '));
            assert(await slots() === '2026-12-01 noon', 'opened at 12:30 with a failed start-up step: ' + (await slots() || 'no backups'));
            await page.clock.runFor(3 * 3600 * 1000 + 32 * 60 * 1000);   // 16:02: the one-minute timer still runs
            await page.waitForTimeout(1500);
            assert(await slots() === '2026-12-01 4pm, 2026-12-01 noon', 'at 16:02 after a failed start-up step: ' + await slots());
            assert(!(await page.evaluate(() => localStorage.getItem('auto-backup-last-failure'))), 'a backup failure was recorded');
            const others = real(errors).filter(e => !/Fake start-up failure/.test(e));
            assert(others.length === 0, 'page errors: ' + others.join(' | '));
            await context.close();
        }
    },
    {
        name: 'auto-backups (i419, b102): a stored backup failure shows on the dashboard behind the PIN screen, and the next good backup clears it',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-12-01T09:00:00-05:00', localStorageInit: { 'auto-backup-last-failure': '2026-11-30T21:05:00.000Z Fake quota exceeded' } });
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(500);
            const line = () => page.evaluate(() => {
                const el = document.getElementById('dashboard-backup-failure');
                return { exists: !!el, shown: !!el && el.offsetParent !== null, text: el ? el.textContent.replace(/\s/g, ' ') : '', stored: localStorage.getItem('auto-backup-last-failure') };
            });
            const l1 = await line();
            assert(l1.shown && l1.text.startsWith('Last automatic backup failed: Mon, Nov 30, 4:05 PM (Fake quota exceeded).'), 'a failure stored before start-up: ' + JSON.stringify(l1));
            // A failure while the dashboard is open shows at once, without a re-render
            await page.evaluate(async () => {
                const orig = ui.showToast; ui.showToast = () => {};
                const add = backupDb.backups.add; backupDb.backups.add = () => Promise.reject(new Error('Fake disk full'));
                await autoBackup.save('noon');
                backupDb.backups.add = add; ui.showToast = orig;
            });
            const l2 = await line();
            assert(l2.shown && /^Last automatic backup failed: .*\(Fake disk full\)\./.test(l2.text), 'a failure while open: ' + JSON.stringify(l2));
            // A good backup clears the line and the stored failure
            await page.evaluate(() => autoBackup.save('noon'));
            const l3 = await line();
            assert(!l3.shown && !l3.stored, 'after a good backup: ' + JSON.stringify(l3));
            // A check that fails before save() (reading the stored snapshots) is stored and shown too, and never throws
            const threw = await page.evaluate(async () => {
                const orig = autoBackup.runIfDue; autoBackup.runIfDue = () => Promise.reject(new Error('Fake read failure'));
                try { await autoBackup.checkSafely(); return false; } catch (e) { return true; } finally { autoBackup.runIfDue = orig; }
            });
            const l4 = await line();
            assert(!threw && l4.shown && /Fake read failure/.test(l4.stored || '') && /\(Fake read failure\)/.test(l4.text), 'a failed check: ' + JSON.stringify({ threw, l4 }));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i415 (b099): saving an assignment warns when its start, due or checkpoint date falls on a non-instructional day (stored as start/end), and stays quiet otherwise',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-12-01T09:00:00-05:00' });
            const ids = await seedFakeData(page);
            await page.evaluate(async () => {
                await db.settings.put({ key: 'non-instructional-days', value: [
                    { name: 'Fake Day Off', type: 'no-school', start: '2026-12-14', end: null },
                    { name: 'Fake Break', type: 'break', start: '2026-12-21', end: '2027-01-01' }] });
                window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, t, d) => { window.__toasts.push({ m, t }); return orig(m, t, d); };
            });
            const save = (start, end) => page.evaluate(async ({ id, start, end }) => {
                await modals.showEditActivity(id);
                await new Promise(r => setTimeout(r, 600));
                document.getElementById('activity-start-date').value = start;
                document.getElementById('activity-end-date').value = end;
                window.__toasts = [];
                await modals.saveActivity();
                await new Promise(r => setTimeout(r, 300));
                const a = await db.activities.get(id);
                return { warn: window.__toasts.filter(x => /non-instructional day/.test(x.m)).map(x => x.m), saved: a.startDate + ' ' + a.endDate };
            }, { id: ids.activityId, start, end });
            const single = await save('2026-12-14', '2026-12-18');   // start on a single day off
            assert(JSON.stringify(single.warn) === JSON.stringify(['⚠️ Start date falls on a non-instructional day']) && single.saved === '2026-12-14 2026-12-18', 'start on a day off: ' + JSON.stringify(single));
            const range = await save('2026-12-15', '2026-12-23');   // due date inside a break (start/end range)
            assert(JSON.stringify(range.warn) === JSON.stringify(['⚠️ Due date falls on a non-instructional day']) && range.saved === '2026-12-15 2026-12-23', 'due date in a break: ' + JSON.stringify(range));
            const both = await save('2026-12-21', '2027-01-01');   // both ends of the break, inclusive
            assert(JSON.stringify(both.warn) === JSON.stringify(['⚠️ Start date, Due date fall on a non-instructional day']), 'both dates in the break: ' + JSON.stringify(both));
            const clear = await save('2026-12-15', '2027-01-04');   // around them, not on them
            assert(clear.warn.length === 0 && clear.saved === '2026-12-15 2027-01-04', 'no warning expected: ' + JSON.stringify(clear));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: "i415 (b100): 'Import Equipment' (JSON) adds a deleted item's name again, takes a safety snapshot first, and adds nothing if it fails part-way",
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            await page.evaluate(async () => {
                const t = '2026-09-01T12:00:00.000Z';
                await db.inventory.add({ name: 'Fake Vise', category: 'tools', quantity: 1, threshold: 0, location: '', notes: '', createdAt: t });
                await db.inventory.add({ name: 'Fake Old Clamp', category: 'tools', quantity: 2, threshold: 0, location: '', notes: '', createdAt: t, deletedAt: t });
                router.navigate('settings');
                window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, t2, d) => { window.__toasts.push({ m, t: t2 }); return orig(m, t2, d); };
            });
            const importFile = async (name, data) => {
                const file = path.join(os.tmpdir(), `shopflow-test-${process.pid}-i415-${name}.json`);
                fs.writeFileSync(file, JSON.stringify(data));
                await page.evaluate(() => { window.__toasts = []; });
                await page.setInputFiles('#import-equipment-file', file);
                await page.waitForFunction(() => window.__toasts.length > 0, null, { timeout: 5000 });
                await page.waitForTimeout(300);
                fs.unlinkSync(file);
                return page.evaluate(async () => ({
                    toasts: window.__toasts.map(x => x.t + ': ' + x.m),
                    live: (await db.inventory.toArray()).filter(i => !i.deletedAt).map(i => i.name).sort(),
                    deleted: (await db.inventory.toArray()).filter(i => i.deletedAt).map(i => i.name).sort(),
                    safety: (await backupDb.backups.toArray()).filter(b => b.slot === 'safety').map(b => b.label.split(' — ')[0])
                }));
            };
            // A deleted item's name is imported again as a new item; the deleted one stays in Deleted Items
            const r1 = await importFile('readd', [{ name: 'fake old clamp', category: 'tools', quantity: 4 }, { name: 'Fake Vise', quantity: 3 }]);
            assert(JSON.stringify(r1.live) === JSON.stringify(['Fake Vise', 'fake old clamp']) && JSON.stringify(r1.deleted) === JSON.stringify(['Fake Old Clamp']), 'a deleted name was not imported again: ' + JSON.stringify(r1));
            assert(JSON.stringify(r1.safety) === JSON.stringify(['Before equipment import']), 'no safety snapshot before the import: ' + JSON.stringify(r1));
            assert(r1.toasts.length === 1 && r1.toasts[0] === 'success: Imported 1 equipment items (1 skipped as duplicates). A "Before equipment import" snapshot is under Auto-Backups.', 'toast: ' + JSON.stringify(r1.toasts));
            // Nothing new: no snapshot, nothing written
            const r2 = await importFile('none', [{ name: 'Fake Vise' }]);
            assert(r2.safety.length === 1 && r2.toasts[0] === 'success: Imported 0 equipment items (1 skipped as duplicates). Nothing was changed.', 'nothing to add: ' + JSON.stringify(r2));
            // A failure part-way adds nothing (one transaction)
            await page.evaluate(() => {
                const add = db.inventory.add.bind(db.inventory); let n = 0;
                window.__restoreAdd = () => { db.inventory.add = add; };
                db.inventory.add = (...a) => (++n === 2 ? Promise.reject(new Error('Fake write failure')) : add(...a));
            });
            const r3 = await importFile('fail', [{ name: 'Fake Saw A' }, { name: 'Fake Saw B' }, { name: 'Fake Saw C' }]);
            await page.evaluate(() => window.__restoreAdd());
            assert(!r3.live.some(n => /Fake Saw/.test(n)) && /^error: Failed to import equipment, so nothing was imported: .*Fake write failure/.test(r3.toasts[0] || ''), 'a failed import left items behind: ' + JSON.stringify(r3));
            // No snapshot, nothing imported
            await page.evaluate(() => { window.__saveSafety = autoBackup.saveSafety; autoBackup.saveSafety = async () => null; });
            const r4 = await importFile('nosnap', [{ name: 'Fake Drill' }]);
            await page.evaluate(() => { autoBackup.saveSafety = window.__saveSafety; });
            assert(!r4.live.includes('Fake Drill') && r4.toasts[0] === 'error: Could not save a safety snapshot first, so nothing was imported.', 'no snapshot: ' + JSON.stringify(r4));
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'guide version tag (i388): an import stores guideVersion and importedAt; the card and Full Edit show "v7 · imported <date> · not synced yet"; a Hub sync clears it and a re-import brings it back; no version shows the date only; Full Edit saves keep both; never in the Hub payload',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
            const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
            const ids = await seedFakeData(page);
            const guide = { contractCode: 'E9-FAKE-388', guideVersion: ' v7 ', contractBrief: { clientName: 'Fake Client', problemStatement: 'Fake problem' }, checkpoints: [{ number: 1, title: 'Fake CP 388' }] };
            const imp = g => page.evaluate(async g => {
                router.navigate('settings');
                await new Promise(r => setTimeout(r, 300));
                document.getElementById('import-contract-json').value = JSON.stringify(g);
                await pages.settings.importContractGuide('paste');
                const warn = (document.getElementById('import-contract-warnings') || {}).textContent || '';
                const act = (await db.activities.toArray()).find(a => a.contractCode === 'E9-FAKE-388');
                return act ? { ...act, _warn: warn } : null;
            }, g);
            // The date as the tag writes it (the test's clock is this year, so no year)
            const day = iso => page.evaluate(iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), iso);
            // The card's tag text after the Assignments page is drawn (waits up to 5 s for `want`; null = no tag)
            const cardTag = async (aid, want) => {
                await page.evaluate(() => { pages.activities.currentFilter = 'all'; router.navigate('activities'); });
                await page.waitForSelector('#activities-grid .card', { timeout: 8000 });
                let got = null;
                for (let i = 0; i < 25; i++) {
                    await page.waitForTimeout(200);
                    got = await page.evaluate(aid => { const el = document.getElementById('guide-version-tag-' + aid); return el ? el.textContent.replace(/\s+/g, ' ').trim() : null; }, aid);
                    if (got === want) break;
                }
                return got;
            };
            const openFE = async id => {
                await page.evaluate(id => modals.openFullEdit(id), id);
                await page.waitForFunction(id => pages.activityEdit._formFor && pages.activityEdit._formFor.id === id, id, { timeout: 8000 });
                return page.evaluate(() => { const el = document.getElementById('fe-guide-version-tag'); return { shown: !!el && el.style.display !== 'none', text: el ? el.textContent.replace(/\s+/g, ' ').trim() : null }; });
            };

            // 1. First import: both fields stored (the version trimmed); no Hub sync yet
            const a1 = await imp(guide);
            assert(a1 && a1.guideVersion === 'v7' && typeof a1.importedAt === 'string' && !isNaN(Date.parse(a1.importedAt)) && !a1.lastHubSync, 'after the import: ' + JSON.stringify(a1 && { v: a1.guideVersion, at: a1.importedAt, hub: a1.lastHubSync }));
            await page.evaluate(({ id, classId }) => db.activities.update(id, { classId }), { id: a1.id, classId: ids.classId });
            const d1 = await day(a1.importedAt);
            const t1 = await cardTag(a1.id, `v7 · imported ${d1} · not synced yet`);
            assert(t1 === `v7 · imported ${d1} · not synced yet`, 'card tag after the import: ' + t1);
            // An assignment never imported has no tag
            assert(await page.evaluate(aid => !document.getElementById('guide-version-tag-' + aid), ids.activityId), 'an assignment never imported shows a tag');

            // 2. The card's 📤 Sync to Hub: "not synced yet" goes at once; the payload carries neither field
            await page.click(`#hub-sync-btn-${a1.id}`);
            await page.waitForFunction(aid => !/not synced yet/.test(document.getElementById('guide-version-tag-' + aid).textContent), a1.id, { timeout: 8000 });
            const t2 = await page.evaluate(aid => document.getElementById('guide-version-tag-' + aid).textContent.replace(/\s+/g, ' ').trim(), a1.id);
            assert(t2 === `v7 · imported ${d1}`, 'card tag after the sync: ' + t2);
            const sent = JSON.stringify(stub.callsFor('sync_to_hub_sheet').slice(-1)[0].body);
            assert(sent.includes('E9-FAKE-388') && !/guideVersion|importedAt/.test(sent), 'the Hub payload carries guideVersion or importedAt');
            const t2b = await cardTag(a1.id, `v7 · imported ${d1}`);
            assert(t2b === `v7 · imported ${d1}`, 'card tag after the page is drawn again: ' + t2b);

            // 3. Full Edit's header shows it; a Full Edit save keeps both fields exactly
            const fe1 = await openFE(a1.id);
            assert(fe1.shown && fe1.text === `v7 · imported ${d1}`, 'Full Edit header: ' + JSON.stringify(fe1));
            const kept = await page.evaluate(async id => {
                document.getElementById('fe-description').value = 'Fake description 388';
                await pages.activityEdit.save();
                const a = await db.activities.get(id);
                return { v: a.guideVersion, at: a.importedAt, hub: a.lastHubSync, desc: a.description };
            }, a1.id);
            const stored = await page.evaluate(id => db.activities.get(id), a1.id);
            assert(kept.desc === 'Fake description 388' && kept.v === 'v7' && kept.at === a1.importedAt && kept.hub === stored.lastHubSync && !!kept.hub, 'Full Edit save changed the fields: ' + JSON.stringify(kept));

            // 4. A re-import: the new version, a later importedAt, "not synced yet" again (card and Full Edit);
            //    Full Edit's 📤 Sync clears its header tag
            await page.waitForTimeout(20);
            const a2 = await imp({ ...guide, guideVersion: 'v8' });
            assert(a2.id === a1.id && a2.guideVersion === 'v8' && Date.parse(a2.importedAt) > Date.parse(a1.importedAt), 're-import: ' + JSON.stringify({ id: a2.id, v: a2.guideVersion, at: a2.importedAt }));
            const d2 = await day(a2.importedAt);
            const t4 = await cardTag(a2.id, `v8 · imported ${d2} · not synced yet`);
            assert(t4 === `v8 · imported ${d2} · not synced yet`, 'card tag after the re-import: ' + t4);
            const fe2 = await openFE(a2.id);
            assert(fe2.shown && fe2.text === `v8 · imported ${d2} · not synced yet`, 'Full Edit header after the re-import: ' + JSON.stringify(fe2));
            await page.evaluate(() => pages.activityEdit.syncToHub());
            await page.waitForFunction(() => !/not synced yet/.test(document.getElementById('fe-guide-version-tag').textContent), null, { timeout: 8000 });
            assert(await page.evaluate(() => document.getElementById('fe-guide-version-tag').textContent.replace(/\s+/g, ' ').trim()) === `v8 · imported ${d2}`, 'Full Edit header after its Sync');
            // Another assignment's Full Edit doesn't keep this tag on screen
            const fe0 = await openFE(ids.activityId);
            assert(!fe0.shown, 'Full Edit for an assignment never imported shows a tag: ' + JSON.stringify(fe0));

            // 5. A guide with no version: the stored version is cleared; the tag shows the date only
            const g3 = { ...guide }; delete g3.guideVersion;
            await page.waitForTimeout(20);
            const a3 = await imp(g3);
            assert(a3.guideVersion === null && Date.parse(a3.importedAt) > Date.parse(a2.importedAt), 'no version: ' + JSON.stringify({ v: a3.guideVersion, at: a3.importedAt }));
            const want5 = `imported ${await day(a3.importedAt)} · not synced yet`;
            const t5 = await cardTag(a3.id, want5);
            assert(t5 === want5, 'card tag with no version: ' + t5);

            // 6. A number is read as text; a list or an object is refused and nothing is written
            const a4 = await imp({ ...guide, guideVersion: 9 });
            assert(a4.guideVersion === '9', 'a number version: ' + a4.guideVersion);
            const a5 = await imp({ ...guide, guideVersion: { v: 10 } });
            assert(a5.guideVersion === '9' && a5.importedAt === a4.importedAt, 'a bad guideVersion was written: ' + JSON.stringify({ v: a5.guideVersion, at: a5.importedAt }));
            assert(/"guideVersion" must be text, like "v7" \(it's an object\)/.test(a5._warn), 'the refusal does not name guideVersion: ' + a5._warn);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'guide version tag (i388): the tag rules (equal times count as synced, another year shows the year), and guideVersion and importedAt reach the other device by Drive sync; no identity-registry entry (they are not references)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const a = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(a.page);
            const rules = await a.page.evaluate(() => {
                const now = new Date('2026-12-10T17:00:00Z');
                const t = (x) => { const r = guideImportTag(x, now); return r ? r.text : null; };
                return {
                    none: t({ name: 'x' }),
                    bad: t({ importedAt: 'not a date' }),
                    equal: t({ guideVersion: 'v7', importedAt: '2026-12-10T15:00:00.000Z', lastHubSync: '2026-12-10T15:00:00.000Z' }),
                    older: t({ guideVersion: 'v7', importedAt: '2026-12-10T15:00:00.000Z', lastHubSync: '2026-12-10T14:59:59.000Z' }),
                    year: t({ guideVersion: 'v2', importedAt: '2025-06-03T15:00:00.000Z', lastHubSync: '2025-06-04T15:00:00.000Z' }),
                    blank: t({ guideVersion: '  ', importedAt: '2026-12-10T15:00:00.000Z' }),
                    html: guideImportTagHtml({ guideVersion: '<b>v7</b>', importedAt: '2026-12-10T15:00:00.000Z' }),
                    nested: JSON.stringify(identity.NESTED.activities)
                };
            });
            assert(rules.none === null && rules.bad === null, 'a tag with no import: ' + JSON.stringify(rules));
            assert(rules.equal === 'v7 · imported Dec 10', 'equal times: ' + rules.equal);
            assert(rules.older === 'v7 · imported Dec 10 · not synced yet', 'a sync before the import: ' + rules.older);
            assert(rules.year === 'v2 · imported Jun 3, 2025', 'another year: ' + rules.year);
            assert(rules.blank === 'imported Dec 10 · not synced yet', 'a blank version: ' + rules.blank);
            assert(rules.html.startsWith('&lt;b&gt;v7&lt;/b&gt; · imported Dec 10') && /not synced yet<\/strong>$/.test(rules.html), 'the tag is not escaped: ' + rules.html);
            assert(!/guideVersion|importedAt|lastHubSync/.test(rules.nested), 'the identity registry names a tag field');
            // Device A imports a versioned guide and uploads; device B (the iPad) pulls it
            const before = await a.page.evaluate(async () => {
                router.navigate('settings');
                document.getElementById('import-contract-json').value = JSON.stringify({ contractCode: 'E9-FAKE-388S', guideVersion: 'v7', checkpoints: [{ number: 1, title: 'Fake CP' }] });
                await pages.settings.importContractGuide('paste');
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-388S');
                driveSync._dirty = true;
                await driveSync.push();
                return { v: act.guideVersion, at: act.importedAt };
            });
            assert(before.v === 'v7' && before.at, 'device A did not store the fields: ' + JSON.stringify(before));
            const b = await openApp(browser, base, { stub, localStorageInit: ls });
            await b.page.evaluate(() => {
                Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' });
            });
            await b.page.evaluate(async () => { await driveSyncPull.checkOnLoad(); if (driveSyncPull.applyPending) await driveSyncPull.applyPending(); });
            await b.page.waitForTimeout(500);
            const after = await b.page.evaluate(async () => {
                const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-388S');
                return act ? { v: act.guideVersion, at: act.importedAt } : null;
            });
            assert(after && after.v === before.v && after.at === before.at, 'device B after the pull: ' + JSON.stringify(after));
            for (const X of [a, b]) assert(real(X.errors).length === 0, 'page errors: ' + real(X.errors).join(' | '));
            await a.context.close(); await b.context.close();
        }
    },
    // ── i369 (D-029 A): checkpoint timing "By date" badge, teacher-only ──
    {
        name: 'i369 by-date: school days from the target to the tick; weekends, no-school days and absent days don\'t count; delays do; strict rule (D-029 A)',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const r = await page.evaluate(() => {
                const ni = [{ start: '2026-11-09', type: 'no-school' }, { start: '2026-11-10', type: 'delay-2hr' }, { start: '2026-11-23', end: '2026-11-27', type: 'break' }];
                const T = (target, done, absent) => {
                    const x = checkpointTimingFor(target, done, ni, absent || []);
                    return `${x.timing} ${x.schoolDaysDelta} ${x.targetDateAtCompletion}`;
                };
                return {
                    sameDay: T('2026-11-04', '2026-11-04'),                  // ON TIME on the target day
                    sameDayIso: T('2026-11-04T00:00:00', '2026-11-04'),      // a stored date with a time part
                    oneLate: T('2026-11-03', '2026-11-04'),                  // BEHIND 1
                    friMon: T('2026-10-30', '2026-11-02'),                   // weekend skipped: BEHIND 1
                    oneEarly: T('2026-11-05', '2026-11-04'),                 // AHEAD at 1 school day early
                    monEarlyFri: T('2026-11-02', '2026-10-30'),              // Fri before a Mon target: AHEAD 1
                    noSchoolTarget: T('2026-11-09', '2026-11-10'),           // target on a no-school day moves to Tue (a delay): ON TIME
                    delayCounts: T('2026-11-06', '2026-11-10'),              // Mon no school, Tue delay counts: BEHIND 1
                    breakSkipped: T('2026-11-20', '2026-11-30'),             // Thanksgiving break skipped: BEHIND 1
                    absentSkipped: T('2026-11-03', '2026-11-05', ['2026-11-04']), // away Wed: BEHIND 1, not 2
                    absentAll: T('2026-11-03', '2026-11-04', ['2026-11-04']),     // away every late day: ON TIME
                    satAfterFri: T('2026-11-06', '2026-11-07'),              // a Saturday tick counts as Friday: ON TIME
                    satBeforeMon: T('2026-11-16', '2026-11-14'),             // ...and as Friday before a Monday target: AHEAD 1
                    noDate: T(null, '2026-11-04'),
                    badDate: T('soon', '2026-11-04'),
                    badges: [
                        byDateBadgeHtml({ timing: 'behind', schoolDaysDelta: 2 }),
                        byDateBadgeHtml({ timing: 'behind', schoolDaysDelta: 1 }),
                        byDateBadgeHtml({ timing: 'ahead', schoolDaysDelta: -3 }),
                        byDateBadgeHtml({ timing: 'onTime', schoolDaysDelta: 0 }),
                        byDateBadgeHtml({ completed: true })
                    ].map(h => { const d = document.createElement('div'); d.innerHTML = h; return d.textContent; }),
                    counts: byDateCountsText([
                        { completed: true, timing: 'ahead' }, { completed: true, timing: 'onTime' }, { completed: true, timing: 'onTime' },
                        { completed: true, timing: 'behind' }, { completed: true }, { completed: false, timing: 'behind' }
                    ]),
                    none: byDateCountsText([])
                };
            });
            const want = {
                sameDay: 'onTime 0 2026-11-04', sameDayIso: 'onTime 0 2026-11-04', oneLate: 'behind 1 2026-11-03', friMon: 'behind 1 2026-10-30',
                oneEarly: 'ahead -1 2026-11-05', monEarlyFri: 'ahead -1 2026-11-02', noSchoolTarget: 'onTime 0 2026-11-09',
                delayCounts: 'behind 1 2026-11-06', breakSkipped: 'behind 1 2026-11-20', absentSkipped: 'behind 1 2026-11-03',
                absentAll: 'onTime 0 2026-11-03', satAfterFri: 'onTime 0 2026-11-06', satBeforeMon: 'ahead -1 2026-11-16',
                noDate: 'noDate null null', badDate: 'noDate null null'
            };
            for (const [k, v] of Object.entries(want)) assert(r[k] === v, `${k}: got "${r[k]}", want "${v}"`);
            assert(JSON.stringify(r.badges) === JSON.stringify(['By date: ▼ BEHIND · 2 days', 'By date: ▼ BEHIND · 1 day', 'By date: ▲ AHEAD', 'By date: ● ON TIME', 'By date: ○ NO DATE']), 'badges: ' + JSON.stringify(r.badges));
            assert(r.counts === 'By date: 1 ahead · 2 on time · 1 behind · 1 no date', 'counts: ' + r.counts);
            assert(r.none === 'By date: nothing ticked yet', 'empty counts: ' + r.none);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i369 by-date: Mark Checkpoints stores the result beside "Team pacing (your call)", frozen when ticked; un-ticking removes it; an older tick isn\'t backfilled; never in the Hub payload',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base, { clockTime: '2026-12-10T10:00:00-05:00' });   // Thu 10 Dec
            const ids = await seedFakeData(page);
            const r = await page.evaluate(async ({ classId, activityId, teamId, cp, s0, s1 }) => {
                const P = pages.checkpoint;
                const now = new Date().toISOString();
                const out = {};
                const pick = x => x ? { timing: x.timing ?? null, delta: x.schoolDaysDelta ?? null, target: x.targetDateAtCompletion ?? null, pacing: x.pacing ?? null, completed: !!x.completed } : null;
                const row = async (cpId, sid) => pick(await db.checkpointCompletions.where('[checkpointId+studentId]').equals([cpId, sid]).first());
                const text = id => (document.getElementById(id) || {}).textContent || '';
                const tick = (sid, on) => { document.getElementById(`check-${sid}`).checked = on; P.toggleStudent(sid, on); };
                await db.checkpoints.update(cp, { suggestedDate: '2026-12-08' });                     // Tue
                await db.attendance.add({ studentId: String(s1), date: '2026-12-09', period: '1', status: 'absent', createdAt: now, updatedAt: now });
                const cp2 = await db.checkpoints.add({ activityId, number: 2, title: 'Test CP 2', suggestedDate: '2026-12-01', createdAt: now });
                const earlier = '2026-11-20T15:00:00.000Z';
                await db.checkpointCompletions.add({ checkpointId: cp2, studentId: s0, completed: true, completedAt: earlier, pacing: 'on-time', createdAt: earlier, updatedAt: earlier });
                P.reset();
                P.selectedClass = await db.classes.get(classId);
                await P.selectActivity(await db.activities.get(activityId));
                await P.selectTeam(await db.teams.get(teamId));
                await P.selectCheckpoint(await db.checkpoints.get(cp));
                out.label = document.querySelector('.checkpoint__pacing-label').textContent.trim();
                // Her call says Ahead; the dates say Behind. Both are kept, each under its own label.
                P.setPacing('ahead');
                tick(s0, true); tick(s1, true);
                await P.saveProgress();
                out.r0 = await row(cp, s0);
                out.r1 = await row(cp, s1);
                out.badge0 = text(`bydate-${s0}`);
                out.badge1 = text(`bydate-${s1}`);
                out.line = text('checkpoint-bydate');
                // Frozen: a later date change doesn't rewrite a stored result
                await db.checkpoints.update(cp, { suggestedDate: '2026-12-18' });
                await P.saveProgress();
                out.r0b = await row(cp, s0);
                // Un-ticking removes it; ticking again works it out again (against the new date: 6 school days early)
                tick(s1, false);
                out.badge1Unticked = text(`bydate-${s1}`);
                await P.saveProgress();
                out.r1c = await row(cp, s1);
                tick(s1, true);
                await P.saveProgress();
                out.r1d = await row(cp, s1);
                // A tick made before this change has no stored result: NO DATE, and a save doesn't backfill it
                await P.selectCheckpoint(await db.checkpoints.get(cp2));
                await P.saveProgress();
                out.old = await row(cp2, s0);
                out.oldBadge = text(`bydate-${s0}`);
                // Teacher-only: the Hub payload never carries the fields
                const payload = JSON.stringify(await hubSync.buildPayload(await db.activities.get(activityId), 'test-token', {}));
                out.hub = /schoolDaysDelta|targetDateAtCompletion|"timing"/.test(payload);
                return out;
            }, { classId: ids.classId, activityId: ids.activityId, teamId: ids.teamId, cp: ids.checkpointIds[0], s0: ids.studentIds[0], s1: ids.studentIds[1] });
            const j = x => JSON.stringify(x);
            assert(r.label === 'Team pacing (your call):', 'pacing label: ' + r.label);
            assert(j(r.r0) === j({ timing: 'behind', delta: 2, target: '2026-12-08', pacing: 'ahead', completed: true }), 'student 1 row: ' + j(r.r0));
            assert(j(r.r1) === j({ timing: 'behind', delta: 1, target: '2026-12-08', pacing: 'ahead', completed: true }), 'absent Wed, so 1 day: ' + j(r.r1));
            assert(r.badge0 === 'By date: ▼ BEHIND · 2 days' && r.badge1 === 'By date: ▼ BEHIND · 1 day', 'badges: ' + j([r.badge0, r.badge1]));
            assert(r.line.startsWith('By date: 2 behind (target Tue, Dec 8'), 'team line: ' + r.line);
            assert(j(r.r0b) === j(r.r0), 'a stored result changed when the date changed: ' + j(r.r0b));
            assert(r.badge1Unticked === '', 'un-ticked student still shows a badge');
            assert(j(r.r1c) === j({ timing: null, delta: null, target: null, pacing: 'ahead', completed: false }), 'un-ticking kept the result: ' + j(r.r1c));
            assert(j(r.r1d) === j({ timing: 'ahead', delta: -6, target: '2026-12-18', pacing: 'ahead', completed: true }), 'ticked again: ' + j(r.r1d));
            assert(r.old && r.old.timing === null && r.old.completed && r.oldBadge === 'By date: ○ NO DATE', 'older tick: ' + j([r.old, r.oldBadge]));
            assert(r.hub === false, 'the Hub payload carries by-date fields');
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i369 by-date: the Grading tab and Team Progress show "By date" beside "Team pacing (your call)" and "Schedule now", each labelled',
        fn: async ({ browser, base }) => {
            const { page, errors, context } = await openApp(browser, base);
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ classId, activityId, cp, s0, s1 }) => {
                const now = new Date().toISOString();
                const skillId = await db.skills.add({ name: 'Fake By-date Skill', category: 'Design', createdAt: now });
                await db.activitySkills.add({ activityId, skillId });
                await setClassMasteryMode(classId, 'weighted-average');
                await db.checkpointCompletions.add({ checkpointId: cp, studentId: s0, completed: true, completedAt: now, pacing: 'behind', timing: 'behind', schoolDaysDelta: 2, targetDateAtCompletion: '2026-12-01', createdAt: now, updatedAt: now });
                await db.checkpointCompletions.add({ checkpointId: cp, studentId: s1, completed: true, completedAt: now, pacing: 'behind', timing: 'onTime', schoolDaysDelta: 0, targetDateAtCompletion: '2026-12-01', createdAt: now, updatedAt: now });
                state.selectedActivity = activityId;
                router.navigate('activity-detail');
            }, { classId: ids.classId, activityId: ids.activityId, cp: ids.checkpointIds[0], s0: ids.studentIds[0], s1: ids.studentIds[1] });
            await page.waitForTimeout(600);
            const r = await page.evaluate(async ({ activityId, s0 }) => {
                const out = {};
                const act = await db.activities.get(activityId);
                await pages.activityDetail.renderSubmissions(act, excludeDeleted(await db.students.toArray()));
                const boxes = [...document.querySelectorAll('#activity-submissions .mastery-prof-practice')].map(b => b.textContent.replace(/\s+/g, ' ').trim());
                out.grading = boxes.filter(t => /By date/.test(t));
                out.gradingAll = boxes;
                pages.activityDetail.setTab('teams');
                await new Promise(res => setTimeout(res, 600));
                out.teamStatus = document.getElementById('activity-detail-team-status').textContent.replace(/\s+/g, ' ').trim();
                out.teamCards = document.getElementById('activity-detail-teams').textContent.replace(/\s+/g, ' ').trim();
                return out;
            }, { activityId: ids.activityId, s0: ids.studentIds[0] });
            const g = r.grading;
            assert(g.length === 2, 'grading boxes with By date: ' + JSON.stringify(r.gradingAll));
            assert(g.some(t => t.includes('1/1 checkpoints complete • Team pacing (your call): 1 behind') && t.includes('By date: 1 behind')), 'grading (behind): ' + JSON.stringify(g));
            assert(g.some(t => t.includes('Team pacing (your call): 1 behind') && t.includes('By date: 1 on time')), 'grading (on time): ' + JSON.stringify(g));
            assert(!r.gradingAll.some(t => /• Pacing:/.test(t)), 'an unlabelled "Pacing:" is still shown: ' + JSON.stringify(r.gradingAll));
            assert(r.teamStatus.includes('Schedule now: ') && r.teamStatus.includes('By date: 1 on time · 1 behind'), 'team status: ' + r.teamStatus);
            assert(r.teamCards.includes('Schedule now: ') && r.teamCards.includes('CP 1') && r.teamCards.includes('By date: 1 on time · 1 behind'), 'team card: ' + r.teamCards);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'i414 (b097): the Skills grid scrolls both ways in its own box inside the window (1180x820 and 1920x1080, 40 fake students, 30 fake skills); after scrolling right 1000 px and down 600 px the student-name column and the skill-name row stay pinned; a level change there still saves; cell controls 44 px',
        fn: async ({ browser, base }) => {
            const { context, page, errors } = await openApp(browser, base);
            await page.setViewportSize({ width: 1180, height: 820 });
            const ids = await seedFakeData(page);
            await page.evaluate(async ({ classId }) => {
                const now = new Date().toISOString();
                const year = await getActiveSchoolYear();
                for (let i = 5; i <= 40; i++) {
                    const n = String(i).padStart(2, '0');
                    const id = await db.students.add({ firstName: 'Fake', lastName: 'Student ' + n, name: 'Fake Student ' + n, email: 'fake' + n + '@example.test', classId, status: 'active', createdAt: now, updatedAt: now });
                    await db.enrollments.add({ studentId: id, period: '1', schoolYear: year, createdAt: now });
                }
                for (let i = 1; i <= 30; i++) await db.skills.add({ name: 'Fake Skill ' + String(i).padStart(2, '0'), category: 'Design', createdAt: now });
            }, { classId: ids.classId });
            await page.evaluate(() => router.navigate('skills'));
            await page.waitForTimeout(500);
            await page.click('#page-skills .tab-btn:has-text("Student Skills")');
            await page.waitForFunction(() => document.querySelectorAll('#skills-matrix tbody tr').length === 40, null, { timeout: 10000 });
            await page.waitForTimeout(300);
            const measure = () => page.evaluate(async () => {
                const box = document.getElementById('skills-matrix');
                const main = document.querySelector('.main-content');
                main.scrollTop = 0; box.scrollLeft = 0; box.scrollTop = 0;
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                const b0 = box.getBoundingClientRect();
                const out = {
                    rows: box.querySelectorAll('tbody tr').length, cols: box.querySelectorAll('thead th').length,
                    sw: box.scrollWidth, cw: box.clientWidth, sh: box.scrollHeight, ch: box.clientHeight,
                    boxTop: Math.round(b0.top), boxBottom: Math.round(b0.bottom), winH: window.innerHeight, mainScroll: main.scrollTop,
                    selectH: Math.min(...[...box.querySelectorAll('select')].map(s => s.getBoundingClientRect().height))
                };
                box.scrollLeft = 1000; box.scrollTop = 600;
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                const b = box.getBoundingClientRect();
                out.scrolled = [box.scrollLeft, box.scrollTop];
                // The cell in the middle of the box, and the name cell and skill header pinned beside it
                const mid = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
                const td = mid && mid.closest('#skills-matrix tbody td');
                const tr = td && td.parentElement;
                const nameCell = tr && tr.cells[0];
                const head = box.querySelector('thead tr').cells[td ? td.cellIndex : 1];
                out.nameLeft = nameCell ? Math.round(nameCell.getBoundingClientRect().left - b.left) : null;
                out.headTop = head ? Math.round(head.getBoundingClientRect().top - b.top) : null;
                // What is drawn at the pinned spots: the name cell, the skill header, the corner
                const at = (x, y) => { const el = document.elementFromPoint(x, y); return el ? (el.closest('#skills-matrix th, #skills-matrix td') || el).textContent.trim().slice(0, 20) : ''; };
                out.nameAt = nameCell ? at(b.left + 5, nameCell.getBoundingClientRect().top + 5) : '';
                out.nameText = nameCell ? nameCell.textContent.trim() : '';
                out.headAt = head ? at(head.getBoundingClientRect().left + 5, b.top + 5) : '';
                out.headText = head ? head.textContent.trim() : '';
                out.cornerAt = at(b.left + 5, b.top + 5);
                const sel = td && td.querySelector('select');
                if (sel) { document.querySelectorAll('#i414-target').forEach(x => x.removeAttribute('id')); sel.id = 'i414-target'; }
                out.target = !!sel;
                return out;
            });
            const save = async () => {
                const before = await page.evaluate(async () => (await db.skillLevels.toArray()).length);
                const cur = await page.evaluate(() => document.getElementById('i414-target').value);
                const next = cur === 'Proficient' ? 'Advanced' : 'Proficient';
                await page.selectOption('#i414-target', next);
                await page.waitForTimeout(400);
                return page.evaluate(async ({ before, next }) => {
                    const box = document.getElementById('skills-matrix');
                    const rows = await db.skillLevels.toArray();
                    return { before, after: rows.length, saved: rows.some(r => r.level === next), next, scrolled: [box.scrollLeft, box.scrollTop], mainScroll: document.querySelector('.main-content').scrollTop };
                }, { before, next });
            };
            const results = {};
            for (const [w, h] of [[1180, 820], [1920, 1080]]) {
                await page.setViewportSize({ width: w, height: h });
                await page.waitForTimeout(400);
                const m = await measure();
                const s = m.target ? await save() : null;
                results[w + 'x' + h] = { ...m, save: s };
            }
            console.log('      i414 measurements: ' + JSON.stringify(results));
            for (const [k, m] of Object.entries(results)) {
                assert(m.rows === 40 && m.cols === 31, k + ' grid size: ' + JSON.stringify([m.rows, m.cols]));
                assert(m.sw > m.cw && m.sh > m.ch, k + ' the box scrolls both ways: ' + JSON.stringify(m));
                assert(m.boxBottom <= m.winH && m.mainScroll === 0, k + ' the box bottom (and its sideways scrollbar) is inside the window without scrolling the page: ' + JSON.stringify(m));
                assert(m.scrolled[0] >= 1000 && m.scrolled[1] >= 600, k + ' scrolled: ' + JSON.stringify(m.scrolled));
                assert(Math.abs(m.nameLeft) <= 1 && m.nameAt === m.nameText.slice(0, 20), k + ' student-name column pinned at the box left: ' + JSON.stringify(m));
                assert(Math.abs(m.headTop) <= 1 && m.headAt === m.headText.slice(0, 20), k + ' skill-name row pinned at the box top: ' + JSON.stringify(m));
                assert(m.cornerAt === 'Student', k + ' corner pinned both ways: ' + JSON.stringify(m.cornerAt));
                assert(m.selectH >= 44, k + ' cell controls under 44 px: ' + m.selectH);
                assert(m.save && m.save.after === m.save.before + 1 && m.save.saved, k + ' a level change after both scrolls saves: ' + JSON.stringify(m.save));
                assert(m.save.scrolled[0] >= 1000 && m.save.scrolled[1] >= 600 && m.save.mainScroll === 0, k + ' the save keeps the box where it was: ' + JSON.stringify(m.save));
            }
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'q40 (i448): quiet days: on a Saturday, a grading day she marks in Settings and a no-school range, only the critical alert shows; missing work and low stock are folded under a closed "Held until the next school day (2)" she can open; the Dashboard count is 1; no pop-up; the next school day shows all three; no alert or task row written or deleted (fake clock)',
        fn: async ({ browser, base }) => {
            const { context, page, errors } = await openApp(browser, base, { clockTime: '2026-12-12T10:00:00-05:00' });   // Sat 12 Dec
            const ids = await seedFakeData(page);
            await page.evaluate(() => router.navigate('dashboard'));
            await page.waitForTimeout(1500);
            // Fake rows only: one critical alert, one missing-work alert, one low-stock auto task
            await page.evaluate(async ({ s }) => {
                await db.alerts.clear(); await db.tasks.clear();
                await db.alerts.bulkAdd([
                    { alertKey: 'cp-behind-q40-1', type: 'checkpoint', since: '2026-12-09', title: 'QUIET critical', detail: '', linkedEntityType: 'student', linkedEntityId: s[1] },
                    { alertKey: 'overdue-q40-1', type: 'overdue', since: '2026-12-08', title: 'QUIET missing work', detail: '', linkedEntityType: 'student', linkedEntityId: s[0] }
                ]);
                await db.tasks.add({ description: 'QUIET low stock', type: 'auto', autoKey: 'low-inv-q40', status: 'pending', completed: false, linkedEntityType: 'inventory', linkedEntityId: 7, createdAt: '2026-12-07T09:00:00.000Z' });
            }, { s: ids.studentIds });
            const tables = () => page.evaluate(async () => JSON.stringify({ alerts: await db.alerts.toArray(), tasks: await db.tasks.toArray() }));
            const before = await tables();
            const read = async () => {
                await page.evaluate(async () => { await pages.dashboard.loadAlerts(); });
                return page.evaluate(() => {
                    const box = document.getElementById('dashboard-alerts-accordion');
                    const held = box.querySelector('details.alert-board__held');
                    const rows = [...box.querySelectorAll('.alert-board-row')];
                    const badge = document.getElementById('nav-dashboard-badge');
                    return {
                        shown: rows.filter(r => !r.closest('details.alert-board__held')).map(r => r.dataset.kind),
                        held: rows.filter(r => r.closest('details.alert-board__held')).map(r => r.dataset.kind).sort(),
                        heldOpen: held ? held.open : null,
                        heldLabel: held ? held.querySelector('summary').textContent.replace(/\s+/g, ' ').trim() : '',
                        summaryH: held ? held.querySelector('summary').getBoundingClientRect().height : null,
                        badge: badge && !badge.hidden ? badge.textContent : '0'
                    };
                });
            };
            const quietShape = (v, when) => {
                assert(JSON.stringify(v.shown) === '["behind-student"]', when + ': only the critical alert shows: ' + JSON.stringify(v));
                assert(JSON.stringify(v.held) === '["inventory","missing-work"]' && v.heldOpen === false && v.heldLabel === 'Held until the next school day (2)', when + ': the rest is held, closed: ' + JSON.stringify(v));
                assert(v.badge === '1', when + ': the Dashboard count shows urgent only: ' + JSON.stringify(v));
            };
            // Saturday
            let v = await read();
            quietShape(v, 'Saturday');
            assert(v.summaryH >= 44, 'the held section header is under 44 px: ' + v.summaryH);
            await page.click('#dashboard-alerts-accordion details.alert-board__held > summary');
            assert(await page.evaluate(() => document.querySelector('#dashboard-alerts-accordion details.alert-board__held').open), 'she can open the held section');
            // She marks Mon 14 to Tue 15 Dec as grading days in Settings (Calendar tab)
            await page.evaluate(() => router.navigate('settings'));
            await page.waitForTimeout(500);
            await page.click('#page-settings .tab-btn:has-text("Calendar")');
            await page.waitForSelector('#quiet-grading-start', { state: 'visible', timeout: 5000 });
            await page.fill('#quiet-grading-start', '2026-12-14');
            await page.fill('#quiet-grading-end', '2026-12-15');
            await page.click('#quiet-grading-add-btn');
            await page.waitForTimeout(400);
            const stored = await page.evaluate(async () => (await db.settings.get('quiet-grading-days') || {}).value);
            assert(JSON.stringify(stored) === JSON.stringify([{ start: '2026-12-14', end: '2026-12-15' }]), 'stored grading days: ' + JSON.stringify(stored));
            const listText = await page.evaluate(() => document.getElementById('quiet-grading-days-list').textContent.replace(/\s+/g, ' '));
            assert(/Dec 14, 2026/.test(listText) && /Dec 15, 2026/.test(listText), 'the list shows the range: ' + listText);
            // (No dashboard visit here: its refresh rebuilds the device-only alert rows from the data, and these
            // fake ones would go. read() draws the board directly; the badge is in the sidebar.)
            // Monday 14 Dec, a marked grading day: same as Saturday; the missing-work pop-up doesn't open
            await page.clock.setSystemTime(new Date('2026-12-14T10:00:00-05:00'));
            v = await read();
            quietShape(v, 'grading day (Mon)');
            await page.evaluate(async () => { localStorage.removeItem('behind-popup-shown'); await pages.dashboard.maybeShowBehindPopup('1'); });
            const pop = await page.evaluate(() => ({ hidden: document.getElementById('modal-behind-period').classList.contains('hidden'), marked: localStorage.getItem('behind-popup-shown') }));
            assert(pop.hidden && !pop.marked, 'the start-of-period pop-up ran on a quiet day: ' + JSON.stringify(pop));
            // Wednesday 16 Dec, the next school day: everything shows, nothing was dismissed
            await page.clock.setSystemTime(new Date('2026-12-16T10:00:00-05:00'));
            v = await read();
            assert(JSON.stringify(v.shown) === '["behind-student","missing-work","inventory"]' && v.heldOpen === null && v.badge === '3', 'the next school day shows all three: ' + JSON.stringify(v));
            // A no-school range from the calendar settings is quiet (Tue 22 Dec, inside a fake break)
            await page.evaluate(async () => {
                const ni = (await db.settings.get('non-instructional-days'))?.value || [];
                await db.settings.put({ key: 'non-instructional-days', value: [...ni, { name: 'Fake winter break', type: 'break', start: '2026-12-21', end: '2027-01-01' }] });
            });
            await page.clock.setSystemTime(new Date('2026-12-22T10:00:00-05:00'));
            v = await read();
            quietShape(v, 'no-school range');
            // Folding wrote and deleted nothing
            const after = await tables();
            assert(after === before, 'alert or task rows changed: ' + before + ' -> ' + after);
            assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
            await context.close();
        }
    },
    {
        name: 'q40 (i448) sync: the quiet grading days the PC marks reach the iPad, and the iPad\'s removal reaches the PC (one synced settings row, never deleted)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'drive-sync-enabled': 'true', 'drive-sync-password': 'test-sync-pass', 'automations-enabled': 'true' };
            const a = await openApp(browser, base, { stub, localStorageInit: ls });
            await seedFakeData(a.page);
            const push = page => page.evaluate(async () => { driveSync._dirty = true; await driveSync.push(); });
            const pull = page => page.evaluate(async () => { await driveSyncPull.checkOnLoad(); if (driveSyncPull.applyPending) await driveSyncPull.applyPending(); });
            await push(a.page);
            const b = await openApp(browser, base, { stub, localStorageInit: ls });
            await b.page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }); });
            await pull(b.page);
            await b.page.waitForTimeout(500);
            const state = page => page.evaluate(async () => {
                const row = await db.settings.get('quiet-grading-days');
                return { value: row ? row.value : null, quietMon: quietDays.isQuiet('2026-12-14', [], row ? row.value : []), quietThu: quietDays.isQuiet('2026-12-17', [], row ? row.value : []) };
            });
            // The PC marks Mon 14 to Tue 15 Dec and Fri 18 Dec
            await a.page.evaluate(async () => { await quietDays.add('2026-12-14', '2026-12-15'); await quietDays.add('2026-12-18', ''); });
            await push(a.page); await pull(b.page);
            const want = [{ start: '2026-12-14', end: '2026-12-15' }, { start: '2026-12-18', end: null }];
            let sb = await state(b.page);
            assert(JSON.stringify(sb.value) === JSON.stringify(want) && sb.quietMon === true && sb.quietThu === false, 'iPad after sync: ' + JSON.stringify(sb));
            // The iPad removes the range; the PC gets the removal; the row stays on both
            await b.page.evaluate(async () => { await quietDays.remove({ start: '2026-12-14', end: '2026-12-15' }); });
            await push(b.page); await pull(a.page);
            const sa = await state(a.page);
            assert(JSON.stringify(sa.value) === JSON.stringify([{ start: '2026-12-18', end: null }]) && sa.quietMon === false, 'PC after the removal: ' + JSON.stringify(sa));
            sb = await state(b.page);
            assert(JSON.stringify(sb.value) === JSON.stringify(sa.value), 'iPad: ' + JSON.stringify(sb));
            const device = await a.page.evaluate(() => syncHooks.DEVICE_SETTINGS.includes('quiet-grading-days'));
            assert(device === false, 'quiet-grading-days must not be device-only');
            assert(real(a.errors).length === 0 && real(b.errors).length === 0, 'page errors: ' + real(a.errors).concat(real(b.errors)).join(' | '));
            await a.context.close(); await b.context.close();
        }
    }
];


run(tests);

// i375: a fake guide in the real shape (Steps, Roles and Banners reference v3, §3 and §3a): each "endOfDay"
// step closes a day, and the n-th "checkpoint" step is checkpoint n's place. Checkpoint 1 is on day 1, 2 on
// day 3, 3 on day 4; checkpoint 4 has no checkpoint step. "EndOfDay" (wrong capitals) and "upcomingGoals"
// don't close a day, and a banner's own number ("END OF DAY 9") is not the day's number.
function i375Guide() {
    const step = (title, kind) => ({ title, ...(kind ? { kind } : {}), body: 'Fake body ' + title });
    return {
        contractCode: 'E9-FAKE-375',
        instructionSteps: [
            step('Fake sketch'), step('Fake plan check', 'checkpoint'), step('END OF DAY 1 — Fake sketch done', 'endOfDay'),
            step('Fake cut'), step('Fake not a banner', 'EndOfDay'), step('Fake goals', 'upcomingGoals'), step('END OF DAY 9 — Fake parts cut', ' endOfDay '),
            step('Fake sand'), step('Fake sand check', 'checkpoint'), step('END OF DAY 3 — Fake parts sanded', 'endOfDay'),
            step('Fake glue'), step('Fake glue check', 'checkpoint'), step('END OF DAY 4 — Fake frame glued', 'endOfDay')
        ],
        checkpoints: [
            { number: 1, title: 'Fake Plan' },
            { number: 2, title: 'Fake Sand' },
            { number: 3, title: 'Fake Glue' },
            { number: 4, title: 'Fake Present' }
        ]
    };
}
// Imports `guide` as a new assignment, then runs `then` (a page function) with { act, imp, dates, fresh }
// on window.__i375 (the app's CSP has no eval). Returns then()'s result plus `first` (dates after the
// first import) and the import summary toasts.
async function i375Run(page, guide, then) {
    const first = await page.evaluate(async guide => {
        const toasts = [];
        const orig = ui.showToast;
        ui.showToast = function (m, ...rest) { if (/Imported Contract/.test(String(m))) toasts.push(String(m)); return orig.call(this, m, ...rest); };
        const imp = async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); };
        router.navigate('settings');
        await imp(guide);
        const act = (await db.activities.toArray()).find(x => x.contractCode === guide.contractCode);
        const dates = async () => (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((x, y) => x.number - y.number).map(c => c.suggestedDate || null);
        window.__i375 = { act, imp, dates, toasts, fresh: () => JSON.parse(JSON.stringify(guide)) };
        return dates();
    }, guide);
    const out = await page.evaluate(then);
    return { ...out, first, toasts: await page.evaluate(() => window.__i375.toasts) };
}
// i313: imports E9-FAKE-313 with checkpoints Plan, Cut, Sand, Finish (or `first`), gives each checkpoint
// named in `done` that many completion records (one per fake student), then re-imports it with `next`.
// Returns the problems shown under the import box, and the checkpoints and completions before and after.
function i313Cp(number, title) { return { number, title, description: 'Fake v2 ' + title }; }
async function i313Reimport(page, studentIds, done, next, first) {
    return page.evaluate(async ({ studentIds, done, next, first }) => {
        const imp = async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); };
        router.navigate('settings');
        await imp({ contractCode: 'E9-FAKE-313', checkpoints: first || ['Plan', 'Cut', 'Sand', 'Finish'].map((title, i) => ({ number: i + 1, title, description: 'Fake v1 ' + title })) });
        const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-313');
        const cpsNow = async () => (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((x, y) => x.number - y.number)
            .map(c => ({ id: c.id, title: c.title, description: c.description, guideCheckpointId: c.guideCheckpointId }));
        for (const c of await cpsNow()) for (let s = 0; s < (done[c.title] || 0); s++) {
            await db.checkpointCompletions.add({ checkpointId: c.id, studentId: studentIds[s], completed: true, completedAt: new Date().toISOString() });
        }
        const snap = async () => {
            const cps = await cpsNow();
            const comps = (await db.checkpointCompletions.toArray()).map(c => [c.id, (cps.find(x => x.id === c.checkpointId) || { title: null }).title]);
            return { updatedAt: (await db.activities.get(act.id)).updatedAt, cps, comps };
        };
        const before = await snap();
        const log0 = await db.activityLog.count();
        await imp({ contractCode: 'E9-FAKE-313', checkpoints: next });
        const shown = [...document.querySelectorAll('#import-contract-warnings li')].map(li => li.textContent);
        const after = await snap();
        return { shown, before, after, log: [log0, await db.activityLog.count()] };
    }, { studentIds, done, next, first });
}

// q10: a skills-graded fake class with one of each grade gap, and decoys that are not gaps.
// Students (seedFakeData): Ada, Liam (Test Team A), Maya, Noah (no group). Maya has no number.
async function q10Seed(page) {
    const ids = await seedFakeData(page);
    const more = await page.evaluate(async ({ classId, activityId, teamId, s, cp1 }) => {
        const now = new Date().toISOString();
        const yesterday = formatDateString(new Date(Date.now() - 86400000));
        const earlier = formatDateString(new Date(Date.now() - 5 * 86400000));
        const add = (name, category) => db.skills.add({ name, category, createdAt: now });
        const T1 = await add('Fake Tech 1', 'Design'), T2 = await add('Fake Tech 2 <b>x</b>', 'Measurement');
        const P = [];
        for (let i = 1; i <= 4; i++) P.push(await add('Fake Prof ' + i, 'Professional'));
        const X = await add('Fake Override Skill', 'Measurement');   // open only through the class override
        await add('Fake Retired Skill', 'Design').then(id => db.skills.update(id, { retiredAt: now }));
        await db.activities.update(activityId, { startDate: earlier, endDate: yesterday, skillsAssessed: [T1, T2, ...P].map(skillId => ({ skillId })) });
        await db.checkpoints.update(cp1, { skillsAssessable: [T1], suggestedDate: yesterday });
        const cp2 = await db.checkpoints.add({ activityId, number: 2, title: 'Fake CP no skills', createdAt: now });
        await db.settings.put({ key: 'mastery-opportunity-' + classId, value: { open: [X] } });
        let t = 0;
        const rate = (studentId, skillId, rating, checkpointId = null) => db.skillObservations.add({ studentId, skillId, activityId, checkpointId, rating, evidenceType: 'checkpoint_conversation', createdAt: new Date(Date.UTC(2026, 9, 1, 12, t++)).toISOString(), updatedAt: now });
        await rate(s[0], T1, 'Proficient'); await rate(s[0], P[0], 'Advanced');
        await rate(s[1], T1, 'Developing'); await rate(s[1], T2, 'Advanced'); await rate(s[1], P[0], 'Proficient');
        await rate(s[1], T1, 'Proficient', cp1);   // Liam's checkpoint is rated
        const removed = await rate(s[2], T1, 'Advanced', cp1);   // Maya's only checkpoint rating was removed
        await db.skillObservations.update(removed, { deletedAt: now });
        const done = (studentId, checkpointId, completed = true) => db.checkpointCompletions.add({ checkpointId, studentId, completed, completedAt: now, createdAt: now });
        await done(s[0], cp1);          // Ada: complete, not rated (Test Team A) -> gap
        await done(s[1], cp1);          // Liam: complete and rated -> no gap
        await done(s[2], cp1, false);   // Maya: not complete -> no gap
        await done(s[3], cp1);          // Noah: complete, not rated, no group -> gap
        await done(s[0], cp2);          // a checkpoint with no skills to rate -> no gap
        const sub = (studentId, actId, status, extra = {}) => db.submissions.add({ activityId: actId, studentId, status, submittedAt: now, createdAt: now, ...extra });
        await sub(s[0], activityId, 'submitted');                     // gap
        await sub(s[1], activityId, 'graded', { score: 10 });
        await sub(s[2], activityId, 'submitted', { deletedAt: now });  // removed
        await sub(s[3], activityId, 'in-progress');
        const other = await db.classes.add({ name: 'Fake Other Class', color: '#999999', periods: [2], createdAt: now });
        const otherAct = await db.activities.add({ name: 'Fake Other Activity', classId: other, startDate: earlier, endDate: yesterday, status: 'active', createdAt: now, updatedAt: now });
        await sub(s[1], otherAct, 'submitted');                       // another class's assignment
        await db.students.update(s[0], { progressbookId: '1001' });
        await db.students.update(s[1], { progressbookId: '1002' });
        await db.students.update(s[3], { progressbookId: '00456' });
        await setClassMasteryMode(classId, 'weighted-average');
        router.navigate('settings');
        await pages.settings.renderClasses();
        return { cp2, T1, T2, X };
    }, { classId: ids.classId, activityId: ids.activityId, teamId: ids.teamId, s: ids.studentIds, cp1: ids.checkpointIds[0] });
    return { ...ids, ...more, cp1: ids.checkpointIds[0], maya: ids.studentIds[2] };
}

// i334: a fake class with six rated skills for Ada (two tie at Beginning), level descriptors in two
// classes' assignments (teacher-only: since the i410 amendment they must never print), and a retired
// skill, a removed rating and Liam's ratings that must not show.
async function i334Seed(page) {
    const ids = await seedFakeData(page);
    await page.evaluate(async ({ classId, activityId, s }) => {
        const now = new Date().toISOString();
        const yesterday = formatDateString(new Date(Date.now() - 86400000));
        const add = (name, category) => db.skills.add({ name, category, createdAt: now });
        const wiring = await add('Fake Wiring', 'Design'), alpha = await add('Fake Alpha <i>x</i>', 'Design');
        const beta = await add('Fake Beta', 'Measurement'), strong = await add('Fake Strong', 'Design');
        const pHigh = await add('Fake Prof High', 'Professional'), pLow = await add('Fake Prof Low', 'Professional');
        const gone = await add('Fake Retired', 'Design');
        await db.skills.update(gone, { retiredAt: now });
        await db.activities.update(activityId, { endDate: yesterday, skillsAssessed: [
            { skillId: alpha, levels: { Developing: 'Fake: measures twice with a ruler.' } },
            { skillId: beta, levels: { Proficient: 'Fake: not the next level.' } },
            { skillId: pLow, levels: { Proficient: 'Fake: this class says on time, every time.' } },
            { skillId: wiring }, { skillId: strong }, { skillId: pHigh }
        ] });
        const other = await db.classes.add({ name: 'Fake Other Class', color: '#999999', periods: [2], createdAt: now });
        await db.activities.add({ name: 'Fake Other Activity', classId: other, startDate: yesterday, endDate: '2099-01-01', status: 'active', createdAt: now, updatedAt: now,
            skillsAssessed: [{ skillId: pLow, levels: { Proficient: 'Fake: the other class says this.' } }] });
        const rate = (studentId, skillId, rating, day) => db.skillObservations.add({ studentId, skillId, activityId, checkpointId: null, rating, evidenceType: 'checkpoint_conversation', createdAt: new Date(Date.UTC(2026, 9, day, 16)).toISOString(), updatedAt: now });
        await rate(s[0], wiring, 'Proficient', 20);   // added first, but later in time
        await rate(s[0], wiring, 'Developing', 2);
        await rate(s[0], alpha, 'Beginning', 5);
        await rate(s[0], beta, 'Beginning', 6);
        await rate(s[0], strong, 'Proficient', 3); await rate(s[0], strong, 'Advanced', 9);
        const removed = await rate(s[0], strong, 'Beginning', 25);
        await db.skillObservations.update(removed, { deletedAt: now });
        await rate(s[0], pHigh, 'Proficient', 4);
        await rate(s[0], pLow, 'Developing', 7);
        await rate(s[0], gone, 'Advanced', 8);
        await rate(s[1], alpha, 'Advanced', 5);
        await db.students.update(s[0], { progressbookId: '1001' });
        await setClassMasteryMode(classId, 'weighted-average');
    }, { classId: ids.classId, activityId: ids.activityId, s: ids.studentIds });
    return ids;
}

// i410: a fake class where Ada is rated on four Draft 3 skills, one at each level (fake student, real skill names)
async function i410Seed(page) {
    const ids = await seedFakeData(page);
    await page.evaluate(async ({ activityId, s }) => {
        const now = new Date().toISOString();
        const add = (name, category) => db.skills.add({ name, category, createdAt: now });
        const pm = await add('Precision Measurement', 'Measurement'), safety = await add('Shop & Electrical Safety', 'Fabrication');
        const team = await add('Teamwork & Collaboration', 'Professional'), cad = await add('3D Solid Modeling (CAD)', 'Digital/CAD');
        const rate = (studentId, skillId, rating, day) => db.skillObservations.add({ studentId, skillId, activityId, checkpointId: null, rating, evidenceType: 'checkpoint_conversation', createdAt: new Date(Date.UTC(2026, 10, day, 16)).toISOString(), updatedAt: now });
        await rate(s[0], pm, 'Beginning', 2);
        await rate(s[0], safety, 'Developing', 3);
        await rate(s[0], team, 'Proficient', 4);
        await rate(s[0], cad, 'Proficient', 5); await rate(s[0], cad, 'Advanced', 9); await rate(s[0], cad, 'Advanced', 12);
        await rate(s[1], pm, 'Advanced', 5);
    }, { activityId: ids.activityId, s: ids.studentIds });
    await page.evaluate(async c => setClassMasteryMode(c, 'weighted-average'), ids.classId);
    return ids;
}

// i422: fake skills, and the page-side import helper the i422 tests use. Fake Retired is retired; Fake
// Painting is linked to nothing. Returns the skill ids, the seeded class and team, and a student id.
async function i422Setup(page) {
    const seeded = await seedFakeData(page);
    const skills = await page.evaluate(async () => {
        const now = new Date().toISOString();
        const weld = await db.skills.add({ name: 'Fake Welding', category: 'Fabrication', createdAt: now });
        const sketch = await db.skills.add({ name: 'Fake Sketching', category: 'Design', createdAt: now });
        const paint = await db.skills.add({ name: 'Fake Painting', category: 'Design', createdAt: now });
        await db.skills.add({ name: 'Fake Retired', category: 'Design', createdAt: now, retiredAt: now });
        window.i422imp = async g => { document.getElementById('import-contract-json').value = JSON.stringify(g); await pages.settings.importContractGuide('paste'); };
        router.navigate('settings');
        return { weld, sketch, paint };
    });
    return { ...skills, classId: seeded.classId, teamId: seeded.teamId, studentId: seeded.studentIds[0] };
}

// A fake guide: general lines for both skills; checkpoint 1 has its own Welding lines (B and A only),
// checkpoint 2 its own Welding D line; Sketching has no checkpoint lines.
function i422Guide() {
    return {
        contractCode: 'E9-FAKE-422',
        skillsAssessed: [
            { skillName: 'Fake Welding', levelDescriptors: { beginning: 'GEN weld B', proficient: 'GEN weld P' } },
            { skillName: 'Fake Sketching', levelDescriptors: { beginning: 'GEN sketch B' } },
            { skillName: 'Fake Painting', levelDescriptors: {} }
        ],
        checkpoints: [
            { number: 1, title: 'Plan', skillsAssessable: ['Fake Welding', 'Fake Sketching', 'Fake Painting'], skillLevelDescriptors: [
                { skillName: 'fake welding', levelDescriptors: { Advanced: 'CP1 weld A', beginning: 'CP1 weld B' } }] },
            { number: 2, title: 'Build', skillsAssessable: ['Fake Welding'], skillLevelDescriptors: [
                { skillName: 'Fake Welding', levelDescriptors: { developing: 'CP2 weld D' } }] }
        ]
    };
}

// Opens Mark Checkpoints at checkpoint `index` of E9-FAKE-422 (for the seeded team) and reads the rubric
// under `which` skill for the first student: { chevron, text, levels } (text null when there's no rubric).
async function i422Rubric(page, ids, index, which) {
    const skillId = { weld: ids.weld, sketch: ids.sketch, paint: ids.paint }[which];
    return page.evaluate(async ({ ids, index, skillId }) => {
        const act = (await db.activities.toArray()).find(x => x.contractCode === 'E9-FAKE-422');
        await db.activities.update(act.id, { classId: ids.classId });
        const cps = (await db.checkpoints.where('activityId').equals(act.id).toArray()).sort((a, b) => a.number - b.number);
        await pages.checkpoint.openAt(ids.classId, act.id, ids.teamId, cps[index].id);
        for (let i = 0; i < 80; i++) {
            const c = pages.checkpoint;
            if (c.selectedCheckpoint && c.selectedCheckpoint.id === cps[index].id && document.querySelector('#checkpoint-students-list .checkpoint__student-wrapper')) break;
            await new Promise(res => setTimeout(res, 100));
        }
        const sid = ids.studentId;
        const rubric = document.getElementById(`rubric-${sid}-${skillId}`);
        return { chevron: !!document.getElementById(`chevron-rubric-${sid}-${skillId}`),
            text: rubric ? rubric.textContent.replace(/\s+/g, ' ').trim() : null,
            levels: rubric ? [...rubric.querySelectorAll('.checkpoint__rubric-label')].map(x => x.textContent.trim()) : [] };
    }, { ids, index, skillId });
}
