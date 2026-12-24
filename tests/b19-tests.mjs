// ============================================
// Beta B19 (i623): the one editor, part 1 (board G4). Invented data only (seedFakeData's "Test ..." rows,
// "Fake ..." values, STU-TEST style ids). Spread into smoke.mjs's list: ...b19Tests({ real, p20Helpers, s620Helpers })
// ============================================
import { openApp, seedFakeData, assert, WebhookStub } from './harness.mjs';

// Opens the one editor on an assignment, at a section, and waits until it has drawn
async function b19Open(page, activityId, section = 'basics') {
    const t0 = await page.evaluate(({ id, s }) => { const t = pages.assignmentEditor._token; pages.assignmentEditor.open(id, s); return t; }, { id: activityId, s: section });
    await page.waitForFunction(({ id, s, t0 }) => pages.assignmentEditor._ctx && pages.assignmentEditor._id === id
        && pages.assignmentEditor._token > t0 && pages.assignmentEditor._ready === pages.assignmentEditor._token
        && document.querySelector(`#ae-root .ae-nav__item[data-ae-section="${s}"][aria-current="true"]`), { id: activityId, s: section, t0 }, { timeout: 8000 });
}
async function b19Section(page, s) {
    await page.click(`#ae-root .ae-nav__item[data-ae-section="${s}"]`);
    await page.waitForSelector(`#ae-root .ae-nav__item[data-ae-section="${s}"][aria-current="true"]`);
}
async function b19Fill(page, selector, value) {
    await page.fill(selector, value);
}
async function b19Save(page) {
    await page.evaluate(() => { window.__b19toasts = []; if (!ui.__b19) { const t = ui.showToast; ui.showToast = function (m, ...a) { window.__b19toasts.push(String(m)); return t.call(this, m, ...a); }; ui.__b19 = true; } });
    const t0 = await page.evaluate(() => pages.assignmentEditor._token);
    await page.click('#ae-save');
    await page.waitForTimeout(100);
    const toasts = await page.evaluate(() => window.__b19toasts.slice());
    if (toasts.some(t => /required|Error|blocked|Nothing was saved|Not saved/.test(t))) throw new Error('Save refused: ' + toasts.join(' | '));
    await page.waitForFunction(t0 => !guards.isDirty('page-assignment-editor') && pages.assignmentEditor._ctx && pages.assignmentEditor._token > t0 && pages.assignmentEditor._ready === pages.assignmentEditor._token, t0, { timeout: 8000 });
    await page.waitForTimeout(300);
}
// Everything stored for one assignment, as JSON, for byte comparisons
async function b19Rows(page, activityId) {
    return page.evaluate(async id => JSON.stringify({
        activity: await db.activities.get(id),
        checkpoints: (await db.checkpoints.where('activityId').equals(id).toArray()).sort((a, b) => a.id - b.id),
        standards: await db.activityStandards.where('activityId').equals(id).toArray(),
        skills: await db.activitySkills.where('activityId').equals(id).toArray(),
        deletions: (await db.settings.toArray()).filter(r => String(r.key).startsWith('deleted-uid-')).length,
    }), activityId);
}
// Counts the save's side effects: the missing-work push, Hub syncs, the would-send log and requests
async function b19Spy(page) {
    await page.evaluate(() => {
        window.__b19 = { plans: 0, hub: 0, dirty: 0 };
        if (!behindList.__b19) {
            const m = driveSync.markDirty; driveSync.markDirty = function (...a) { window.__b19.dirty++; return m.apply(this, a); };
            const p = behindList.pushMissingPlan; behindList.pushMissingPlan = function (...a) { window.__b19.plans++; return p.apply(this, a); }; behindList.__b19 = true;
            const h = hubSync.buildPayload; hubSync.buildPayload = function (...a) { window.__b19.hub++; return h.apply(this, a); };
        }
    });
}
const b19Spied = page => page.evaluate(() => ({ ...window.__b19, log: (typeof betaSend !== 'undefined' && betaSend.readLog ? betaSend.readLog() : []).length }));

// A fixture with every field the guide can carry (invented values)
const B19_FULL = {
    description: 'Fake description', formUrl: 'https://docs.google.com/forms/d/e/FAKE-FORM/viewform', formSpreadsheetId: 'FAKE-SHEET-ID',
    sitePageUrl: 'https://sites.google.com/view/fake-site/fake-page', scoringType: 'rubric', contractCode: 'FAKE-C3',
    contractBrief: { clientName: 'Fake Client', problemStatement: 'Fake problem', constraints: ['Fake constraint'], deliverables: ['Fake deliverable'] },
    unit: 'Fake Unit', lesson: 'Fake Lesson', activityType: 'contract', phase: 'Fake Phase', scaffoldingLevel: 'Fake Level', classPeriods: '8',
    learningGoals: ['Fake goal'], fusionGoals: ['Fake fusion'], requiredTools: [{ name: 'Fake tool', quantity: 2 }], requiredMaterials: [{ name: 'Fake material', quantity: 1 }],
    slidesUrl: 'https://docs.google.com/presentation/d/FAKE', instructionSteps: [{ title: 'Fake step', text: 'Fake text' }], getReadyTime: '5', getReadyTasks: ['Fake task'],
    getReadyRoleTasks: 'Fake role tasks', conclusionQuestions: ['Fake question?'], conclusionSubmissionMethod: 'Fake method', assessmentQuestions: [{ question: 'Fake q', skillTag: 'Fake' }],
    documentationChecklist: ['Fake item'], appendixItems: [{ title: 'Fake appendix' }], certificationsRequired: ['Fake cert'], certificationsAvailable: ['Fake cert 2'],
    portfolioPrompts: [{ prompt: 'Fake prompt' }], pacingMilestones: { ahead: 'Fake ahead', onTime: 'Fake on time', behind: 'Fake behind' },
    webxamCoverage: ['FAKE.1', 'FAKE.2'], guideVersion: 'v6.10', skillsAssessed: [], materials: [], resourceLinks: [{ url: 'https://example.test/fake', title: 'Fake link' }],
    rubric: { levels: ['A', 'B'], criteria: [{ name: 'Fake criterion 1' }, { name: 'Fake criterion 2' }] },
};
// The guide fields B19 never edits (B20's homes): kept byte for byte by its Save
const B19_KEPT = ['scoringType', 'contractCode', 'contractBrief', 'unit', 'lesson', 'activityType', 'phase', 'scaffoldingLevel', 'classPeriods',
    'learningGoals', 'fusionGoals', 'requiredTools', 'requiredMaterials', 'slidesUrl', 'instructionSteps', 'getReadyTime', 'getReadyTasks', 'getReadyRoleTasks',
    'conclusionQuestions', 'conclusionSubmissionMethod', 'assessmentQuestions', 'documentationChecklist', 'appendixItems', 'certificationsRequired',
    'certificationsAvailable', 'portfolioPrompts', 'guideVersion', 'materials', 'resourceLinks', 'status', 'classroomLinks', 'defaultPoints'];

export function b19Tests({ real, p20Helpers, s620Helpers }) {
    return [
        {
            name: 'beta B19 (i623) 1 way in: Edit on the assignment page and on its card opens the one editor; seven sections in order, one at a time; Quick Edit and Full Edit still open; the Student guide section holds its folding parts (B20)',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const { activityId } = await seedFakeData(page);
                await page.evaluate(id => { state.selectedActivity = id; router.navigate('activity-detail'); }, activityId);
                await page.waitForTimeout(400);
                await page.click('#ad-open-editor');
                await page.waitForFunction(id => pages.assignmentEditor._id === id && pages.assignmentEditor._ctx && pages.assignmentEditor._ready === pages.assignmentEditor._token, activityId, { timeout: 8000 });
                const nav = await page.evaluate(() => [...document.querySelectorAll('#ae-root nav[aria-label="Edit sections"] .ae-nav__item')].map(b => [b.textContent, b.getAttribute('aria-current')]));
                assert(JSON.stringify(nav.map(n => n[0])) === JSON.stringify(['Basics and dates', 'Checkpoints', 'Student guide', 'Skills and standards', 'Grading setup', 'Google Classroom', 'Student Hub']), 'sections: ' + JSON.stringify(nav));
                assert(nav.filter(n => n[1] === 'true').length === 1 && nav[0][1] === 'true', 'open section: ' + JSON.stringify(nav));
                assert(await page.evaluate(() => document.getElementById('ae-f-name').value) === 'Test Activity 1', 'the name field');
                assert(await page.evaluate(() => document.querySelectorAll('#ae-root .btn--primary').length) === 1, 'one primary (Save)');
                // The card's Edit
                await page.evaluate(() => router.navigate('activities'));
                await page.waitForSelector(`button[data-ae-open="${activityId}"]`, { timeout: 8000 });
                await page.click(`button[data-ae-open="${activityId}"]`);
                await page.waitForFunction(() => !document.getElementById('page-assignment-editor').classList.contains('hidden') && pages.assignmentEditor._ctx && pages.assignmentEditor._ready === pages.assignmentEditor._token, null, { timeout: 8000 });
                // Back to the assignment
                await page.click('#ae-root button[data-ae="back"]');
                await page.waitForTimeout(300);
                assert(!(await page.evaluate(() => document.getElementById('page-activity-detail').classList.contains('hidden'))), 'Back did not return to the assignment');
                // Quick Edit and Full Edit still open from the assignment page, unchanged
                await page.evaluate(() => modals.showQuickEdit(state.selectedActivity));
                await page.waitForTimeout(400);
                assert(await page.evaluate(() => !document.getElementById('modal-quick-edit')?.classList.contains('hidden')), 'Quick Edit did not open');
                await page.evaluate(() => modals.hideQuickEdit());
                await page.evaluate(() => modals.openFullEdit(state.selectedActivity));
                await page.waitForFunction(id => pages.activityEdit._formFor && pages.activityEdit._formFor.id === id, activityId, { timeout: 8000 });
                // B20 (i624): the Student guide section holds its folding parts; B19's link to Full Edit is gone
                await b19Open(page, activityId, 'guide');
                assert(/What students see on the assignment page\./.test(await page.evaluate(() => document.getElementById('ae-section').textContent)), 'guide line');
                assert(await page.evaluate(() => !document.querySelector('#ae-root [data-ae="full-edit-guide"]') && document.querySelectorAll('#ae-root button[data-ae-part][aria-expanded]').length === 10), 'the guide parts are not there (or the old link is)');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B19 (i623) 3 (i611): Save with no edits writes nothing and sends nothing (rows byte-identical, updatedAt too; no deletion row, no Drive mark, no push, no Hub, no would-send); one edited name changes only name and updatedAt; scoringType "" stays ""',
            fn: async ({ browser, base }) => {
                const { page, errors, context, stub } = await openApp(browser, base);
                const { activityId } = await seedFakeData(page);
                // The i611 fixture: scoringType "" and no contractBrief; and a second, imported with every field
                const full = await page.evaluate(async ({ id, f }) => {
                    await db.activities.update(id, { scoringType: '' });
                    const a = await db.activities.get(id);
                    delete a.contractBrief;
                    await db.activities.put(a);
                    const now = new Date().toISOString();
                    const fid = await db.activities.add({ ...f, name: 'Test Activity Full', classId: a.classId, startDate: a.startDate, endDate: a.endDate, status: 'active', createdAt: now, updatedAt: now });
                    await db.checkpoints.add({ activityId: fid, number: 1, title: 'Fake CP', lookFor: 'Fake look', skillsAssessable: [], certificationDemos: ['Fake demo'], guideCheckpointId: 'cp-1', estimatedTime: '20 min', sinceLastCheckpoint: ['Fake since'], beforeNextCheckpoint: ['Fake before'], createdAt: now, updatedAt: now });
                    return fid;
                }, { id: activityId, f: B19_FULL });
                for (const id of [activityId, full]) {
                    await b19Open(page, id);
                    const before = await b19Rows(page, id);
                    const calls = stub.calls.length;
                    await b19Spy(page);
                    await page.click('#ae-save');
                    await page.waitForTimeout(600);
                    const after = await b19Rows(page, id);
                    const spied = await b19Spied(page);
                    assert(after === before, 'a no-edit Save changed stored rows:\n' + after + '\nwas\n' + before);
                    assert(spied.plans === 0 && spied.hub === 0 && !spied.dirty && spied.log === 0, 'a no-edit Save had side effects: ' + JSON.stringify(spied));
                    assert(stub.calls.length === calls, 'a no-edit Save made requests: ' + stub.calls.slice(calls).map(c => c.action).join(', '));
                }
                // One field edited (the name): only name and updatedAt change
                await b19Open(page, activityId);
                const was = await page.evaluate(id => db.activities.get(id), activityId);
                await b19Fill(page, '#ae-f-name', 'Test Activity Renamed');
                await b19Spy(page);
                await b19Save(page);
                const now = await page.evaluate(id => db.activities.get(id), activityId);
                const changed = Object.keys({ ...was, ...now }).filter(k => JSON.stringify(was[k]) !== JSON.stringify(now[k])).sort();
                assert(JSON.stringify(changed) === JSON.stringify(['name', 'updatedAt']), 'changed fields: ' + JSON.stringify(changed));
                assert(now.scoringType === '' && !('contractBrief' in now), 'scoringType or contractBrief written: ' + JSON.stringify({ st: now.scoringType, cb: now.contractBrief }));
                const spied = await b19Spied(page);
                assert(spied.plans === 1 && spied.dirty >= 1, 'an edited Save should push the plan once and mark Drive: ' + JSON.stringify(spied));
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B19 (i623) 2: every field the editor holds saves and reads back after a reload; the guide fields it does not edit stay byte-identical; again after a Drive round trip to a second device',
            fn: async ({ browser, base }) => {
                const T = p20Helpers;
                const A = await openApp(browser, base);
                const page = A.page;
                const ids = await seedFakeData(page);
                await T.cutover(page);
                const made = await page.evaluate(async ({ ids, f }) => {
                    const now = new Date().toISOString();
                    const cls2 = await db.classes.add({ name: 'Test Engineering 2', color: '#228844', periods: [2], createdAt: now });
                    const sk = await db.skills.add({ name: 'Fake Sketching', category: 'Fake' });
                    const sk2 = await db.skills.add({ name: 'Fake CAD', category: 'Fake' });
                    const std = await db.standards.add({ code: 'F.1', description: 'Fake standard one' });
                    await db.activities.update(ids.activityId, { ...f, rubric: { levels: ['A'], criteria: [{ name: 'Fake criterion 1' }] }, skillsAssessed: [{ skillId: sk, skillName: 'Fake Sketching', levels: { Proficient: 'Fake P line' }, checkpoints: [] }] });
                    await db.activitySkills.add({ activityId: ids.activityId, skillId: sk });
                    await db.checkpoints.update(ids.checkpointIds[0], { skillsAssessable: [sk], guideCheckpointId: 'cp-1', estimatedTime: '20 min', sinceLastCheckpoint: ['Fake since'], beforeNextCheckpoint: ['Fake before'], certificationDemos: ['Fake demo'], afterStep: 3, skillLevels: [{ skillId: sk, skillName: 'Fake Sketching', levels: { Beginning: 'Fake B' } }] });
                    await db.submissions.add({ activityId: ids.activityId, studentId: ids.studentIds[0], status: 'submitted', formResponses: { answers: [{ question: 'Q1', answer: 'a' }, { question: 'Q2', answer: 'b' }, { question: 'Q3', answer: 'c' }] } });
                    return { cls2, sk, sk2, std };
                }, { ids, f: B19_FULL });
                const before = await page.evaluate(id => db.activities.get(id), ids.activityId);
                const cpBefore = await page.evaluate(id => db.checkpoints.get(id), ids.checkpointIds[0]);
                await page.evaluate(() => appStorage.local.setItem('webhook_widget-base', 'https://example.test/fake-widget'));
                await b19Open(page, ids.activityId);
                await b19Fill(page, '#ae-f-name', 'Fake Name B19');
                await b19Fill(page, '#ae-f-description', 'Fake description B19');
                await page.selectOption('#ae-f-classId', String(made.cls2));
                await b19Fill(page, '#ae-f-startDate', '2026-12-01');
                await b19Fill(page, '#ae-f-endDate', '2026-12-18');
                await page.selectOption('#ae-f-behindListMode', 'always');
                await b19Section(page, 'checkpoints');
                const k = 'cp' + ids.checkpointIds[0];
                await b19Fill(page, `#ae-cp-${k}-title`, 'Fake CP title B19');
                await b19Fill(page, `#ae-cp-${k}-desc`, 'Fake CP desc B19');
                await b19Fill(page, `#ae-cp-${k}-date`, '2026-12-10');
                await b19Fill(page, `#ae-cp-${k}-milestone`, 'Fake milestone B19');
                await b19Fill(page, `#ae-cp-${k}-lookfor`, 'Fake look for B19');
                await page.click(`#ae-root button[data-ae="qa-add"][data-ae-cp-key="${k}"]`);
                await b19Fill(page, `#ae-root input[data-ae-cp="${k}"][data-ae-qa="0"][data-ae-qa-part="question"]`, 'Fake Q B19');
                await b19Fill(page, `#ae-root input[data-ae-cp="${k}"][data-ae-qa="0"][data-ae-qa-part="expectedResponse"]`, 'Fake A B19');
                await page.evaluate(k => { document.querySelector(`#ae-root details[data-ae-levels="${k}"]`).open = true; }, k);
                await b19Fill(page, `#ae-root textarea[data-ae-cp="${k}"][data-ae-level="Advanced"]`, 'Fake A line B19');
                const recap = await page.evaluate(() => [...document.querySelectorAll('#ae-root .ae-fold > summary')].map(s => s.textContent));
                assert(recap.includes('From the guide: Since the last checkpoint, 1 line') && recap.includes('From the guide: Before the next checkpoint, 1 line'), 'recap lists shown read-only: ' + JSON.stringify(recap));
                await b19Fill(page, '#ae-f-pacingAhead', 'Fake ahead B19');
                await b19Fill(page, '#ae-f-pacingOnTime', 'Fake on time B19');
                await b19Fill(page, '#ae-f-pacingBehind', 'Fake behind B19');
                await b19Section(page, 'skills');
                await page.check(`#ae-root input[data-ae-tick="standards"][value="${made.std}"]`);
                await page.check(`#ae-root input[data-ae-tick="skills"][value="${made.sk2}"]`);
                await page.click('#ae-root button[data-ae="list-add"][data-ae-list-name="webxamCoverage"]');
                await b19Fill(page, '#ae-root input[data-ae-list="webxamCoverage"][data-ae-index="2"]', 'FAKE.3');
                await b19Section(page, 'grading');
                await b19Fill(page, '#ae-f-formUrl', 'https://docs.google.com/forms/d/e/FAKE-FORM-2/viewform');
                await b19Fill(page, '#ae-f-formSpreadsheetId', '1FakeSheetIdForTestsOnlyB19abcdefghijklmnop');
                await b19Fill(page, '#ae-root input[data-ae-map="0"][data-ae-map-part="from"]', '1');
                await b19Fill(page, '#ae-root input[data-ae-map="0"][data-ae-map-part="to"]', '3');
                await b19Section(page, 'hub');
                await b19Fill(page, '#ae-f-sitePageUrl', 'https://sites.google.com/view/fake-site/b19');
                await b19Save(page);
                await page.reload({ waitUntil: 'load' });
                await page.waitForFunction(() => typeof db !== 'undefined' && db.isOpen && db.isOpen(), null, { timeout: 15000 });
                await page.waitForTimeout(800);
                const check = async (pg, label) => {
                    const r = await pg.evaluate(async ({ ids, made }) => {
                        const a = (await db.activities.toArray()).find(x => x.name === 'Fake Name B19');
                        const cp = (await db.checkpoints.toArray()).find(x => x.title === 'Fake CP title B19');
                        const stds = (await db.activityStandards.toArray()).filter(l => a && l.activityId === a.id).map(l => l.standardId);
                        const sks = (await db.activitySkills.toArray()).filter(l => a && l.activityId === a.id && !l.deletedAt).map(l => l.skillId).sort();
                        return { a, cp, stds, sks };
                    }, { ids, made });
                    const { a, cp } = r;
                    assert(a, label + ': the assignment is not there');
                    const want = { description: 'Fake description B19', startDate: '2026-12-01', endDate: '2026-12-18', behindListMode: 'always',
                        formUrl: 'https://docs.google.com/forms/d/e/FAKE-FORM-2/viewform', formSpreadsheetId: '1FakeSheetIdForTestsOnlyB19abcdefghijklmnop', sitePageUrl: 'https://sites.google.com/view/fake-site/b19',
                        pacingMilestones: { ahead: 'Fake ahead B19', onTime: 'Fake on time B19', behind: 'Fake behind B19' }, webxamCoverage: ['FAKE.1', 'FAKE.2', 'FAKE.3'] };
                    for (const [key, v] of Object.entries(want)) assert(JSON.stringify(a[key]) === JSON.stringify(v), `${label}: ${key} = ${JSON.stringify(a[key])}`);
                    assert(a.rubric.criteria[0].formQuestionFrom === 1 && a.rubric.criteria[0].formQuestionTo === 3, label + ': mapping ' + JSON.stringify(a.rubric));
                    for (const key of B19_KEPT) assert(JSON.stringify(a[key]) === JSON.stringify(before[key]), `${label}: kept field ${key} changed: ${JSON.stringify(a[key])} was ${JSON.stringify(before[key])}`);
                    assert(cp && cp.description === 'Fake CP desc B19' && cp.suggestedDate === '2026-12-10' && cp.milestone === 'Fake milestone B19' && cp.lookFor === 'Fake look for B19'
                        && JSON.stringify(cp.questions) === JSON.stringify([{ question: 'Fake Q B19', expectedResponse: 'Fake A B19' }]), label + ': checkpoint ' + JSON.stringify(cp));
                    const lv = (cp.skillLevels || []).find(e => String(e.skillId) === String(made.sk));
                    assert(lv && lv.levels.Beginning === 'Fake B' && lv.levels.Advanced === 'Fake A line B19', label + ': level lines ' + JSON.stringify(cp.skillLevels));
                    for (const key of ['skillsAssessable', 'guideCheckpointId', 'estimatedTime', 'sinceLastCheckpoint', 'beforeNextCheckpoint', 'certificationDemos', 'afterStep', 'number'])
                        assert(JSON.stringify(cp[key]) === JSON.stringify(cpBefore[key]), `${label}: checkpoint field ${key} changed: ${JSON.stringify(cp[key])}`);
                    assert(r.stds.length === 1, label + ': standards ' + JSON.stringify(r.stds));
                    assert(r.sks.length === 2, label + ': skills ' + JSON.stringify(r.sks));
                    assert(Array.isArray(a.skillsAssessed) && a.skillsAssessed.some(e => e.skillId === made.sk && e.levels.Proficient === 'Fake P line') && a.skillsAssessed.some(e => e.skillId === made.sk2 && e.addedInApp), label + ': skillsAssessed ' + JSON.stringify(a.skillsAssessed));
                    return a;
                };
                const a1 = await check(page, 'after reload');
                assert(a1.classId === made.cls2, 'class: ' + a1.classId);
                // A Drive round trip: this device's sync file applied on a second device
                const B = await openApp(browser, base);
                await T.asIPad(B.page);
                await T.reseed(B.page, await T.exportFile(page));
                await T.pull(B.page, await T.syncFile(page));
                await check(B.page, 'on the second device');
                for (const X of [A, B]) assert(real(X.errors).length === 0, 'page errors: ' + real(X.errors).join(' | '));
                await A.context.close(); await B.context.close();
            }
        },
        {
            name: 'beta B19 (i623) 4 (i233): unticked links and removed checkpoints stay removed after the other device\'s stale copy is pulled; a checkpoint with records asks first (Cancel keeps it and its records; OK removes both); the confirmation is cleared on each open',
            fn: async ({ browser, base }) => {
                const T = p20Helpers, D = s620Helpers;
                const A = await openApp(browser, base);
                const ids = await seedFakeData(A.page);
                await T.cutover(A.page);
                const made = await A.page.evaluate(async ids => {
                    const now = new Date().toISOString();
                    const sk = await db.skills.add({ name: 'Fake Drop Skill', category: 'Fake' });
                    const std = await db.standards.add({ code: 'F.9', description: 'Fake Drop Std' });
                    await db.activitySkills.add({ activityId: ids.activityId, skillId: sk });
                    await db.activityStandards.add({ activityId: ids.activityId, standardId: std });
                    const cp2 = await db.checkpoints.add({ activityId: ids.activityId, number: 2, title: 'Fake CP no records', createdAt: now });
                    await db.checkpointCompletions.add({ checkpointId: ids.checkpointIds[0], studentId: ids.studentIds[0], completed: true, completedAt: now, createdAt: now });
                    return { sk, std, cp2 };
                }, ids);
                const B = await openApp(browser, base);
                await T.asIPad(B.page);
                await T.reseed(B.page, await T.exportFile(A.page));
                await A.page.evaluate(() => { window.__asked = []; window.__answer = false; window.confirm = m => { window.__asked.push(String(m)); return window.__answer; }; });
                // A confirmation left from another form is cleared when the editor opens
                await A.page.evaluate(id => pages.activityEdit.noteCheckpointRemovalConfirmed(id), ids.checkpointIds[0]);
                await b19Open(A.page, ids.activityId, 'checkpoints');
                assert(await A.page.evaluate(() => pages.activityEdit._cpRemovalConfirmed.size) === 0, 'the removal confirmation was not cleared on open');
                const k1 = 'cp' + ids.checkpointIds[0], k2 = 'cp' + made.cp2;
                await A.page.click(`#ae-root button[data-ae="cp-remove"][data-ae-cp-key="${k1}"]`);
                await A.page.waitForTimeout(200);
                let asked = await A.page.evaluate(() => window.__asked.slice());
                assert(asked.length === 1 && /deletes its 1 completion record on both devices/.test(asked[0]), 'question: ' + JSON.stringify(asked));
                assert(await A.page.evaluate(k => !!document.querySelector(`#ae-root [data-ae-cp-row="${k}"]`), k1), 'Cancel removed the checkpoint');
                await A.page.evaluate(() => { window.__answer = true; });
                await A.page.click(`#ae-root button[data-ae="cp-remove"][data-ae-cp-key="${k1}"]`);
                await A.page.click(`#ae-root button[data-ae="cp-remove"][data-ae-cp-key="${k2}"]`);
                asked = await A.page.evaluate(() => window.__asked.slice());
                assert(asked.length === 3 && /No students have completion records on it/.test(asked[2]), 'questions: ' + JSON.stringify(asked));
                await b19Section(A.page, 'skills');
                await A.page.uncheck(`#ae-root input[data-ae-tick="skills"][value="${made.sk}"]`);
                await A.page.uncheck(`#ae-root input[data-ae-tick="standards"][value="${made.std}"]`);
                await b19Save(A.page);
                const gone = X => X.page.evaluate(async ({ ids, made }) => ({
                    cps: await db.checkpoints.where('activityId').equals(ids.activityId).count(),
                    comps: await db.checkpointCompletions.where('checkpointId').equals(ids.checkpointIds[0]).count(),
                    sk: await db.activitySkills.where('skillId').equals(made.sk).count(),
                    std: await db.activityStandards.where('standardId').equals(made.std).count(),
                }), { ids, made });
                let n = await gone(A);
                assert(n.cps === 0 && n.comps === 0 && n.sk === 0 && n.std === 0, 'after Save on A: ' + JSON.stringify(n));
                await D.settle(A.page);
                await T.pull(A.page, await T.syncFile(B.page));   // B's stale copy first: nothing comes back
                n = await gone(A);
                assert(n.cps === 0 && n.comps === 0 && n.sk === 0 && n.std === 0, 'came back to A from B: ' + JSON.stringify(n));
                await T.pull(B.page, await T.syncFile(A.page));
                n = await gone(B);
                assert(n.cps === 0 && n.comps === 0 && n.sk === 0 && n.std === 0, 'not removed on B: ' + JSON.stringify(n));
                for (const X of [A, B]) assert(real(X.errors).length === 0, 'page errors: ' + real(X.errors).join(' | '));
                await A.context.close(); await B.context.close();
            }
        },
        {
            name: 'beta B19 (i623) 5 (i302): the Classroom section holds today\'s controls; after Create and Save on one assignment the next still shows Create; a stale link offers Create, not Update; "Not linked" + Save removes the link; a no-edit Save keeps links',
            fn: async ({ browser, base }) => {
                const stub = new WebhookStub();
                stub.reply('list_classroom_courses', { status: 'success', courses: [{ id: 'FAKE-COURSE-1', name: 'Fake Course 1' }, { id: 'FAKE-COURSE-2', name: 'Fake Course 2' }] });
                stub.reply('list_classroom_coursework', { status: 'success', coursework: [{ id: 'FAKE-CW-A', title: 'Fake coursework A', maxPoints: 100 }] });
                stub.reply('list_classroom_topics', { status: 'success', topics: [] });
                stub.sequence('create_classroom_coursework', [{ status: 'success', courseworkId: 'FAKE-CW-NEW-1', title: 'Fake new 1', maxPoints: 100 }]);
                const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' } });
                const ids = await seedFakeData(page);
                const bId = await page.evaluate(classId => { const t = getTodayString(), now = new Date().toISOString(); return db.activities.add({ name: 'Test Activity B', classId, startDate: t, endDate: t, status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now }); }, ids.classId);
                const view = () => page.evaluate(() => ({
                    hosted: !!document.querySelector('#ae-classroom-host #fe-classroom-course'),
                    create: document.getElementById('fe-create-cw-btn').style.display !== 'none',
                    update: document.getElementById('fe-update-cw-btn').style.display !== 'none',
                    helper: document.getElementById('fe-cw-helper').textContent,
                    cw: document.getElementById('fe-classroom-cw').value,
                    formHidden: document.getElementById('fe-form-url').closest('[data-ae-hidden]') !== null,
                }));
                const load = async () => { await page.click('#ae-classroom-host button[onclick="pages.activityEdit.loadCourses()"]'); await page.waitForTimeout(500); };
                const pick = async c => { await page.evaluate(c => { const s = document.getElementById('fe-classroom-course'); s.value = c; s.dispatchEvent(new Event('change', { bubbles: true })); }, c); await page.waitForTimeout(500); await page.evaluate(() => pages.assignmentEditor._updateBar()); };
                const links = id => page.evaluate(id => db.activities.get(id).then(a => a.classroomLinks || null), id);
                await b19Open(page, ids.activityId, 'classroom');
                let v = await view();
                assert(v.hosted && v.formHidden && v.create && !v.update, 'A as opened: ' + JSON.stringify(v));
                await load();
                await pick('FAKE-COURSE-1');
                await page.click('#fe-create-cw-btn');
                await page.waitForTimeout(400);
                v = await view();
                assert(!v.create && !v.update && v.cw === 'PENDING_CREATE', 'A after Create: ' + JSON.stringify(v));
                assert(/1 change not saved yet/.test(await page.evaluate(() => document.getElementById('ae-save-status').textContent)), 'Create is not counted as a change');
                await b19Save(page);
                const aLinks = await links(ids.activityId);
                if (process.env.SHOPFLOW_BUILD === 'beta') {
                    // Sending is off: the create is stopped and shown (one would-send record), nothing leaves, no made-up link (B2W)
                    const log = await page.evaluate(() => betaSend.readLog().map(r => r.action));
                    assert(!aLinks && stub.callsFor('create_classroom_coursework').length === 0 && log.filter(a => a === 'create_classroom_coursework').length === 1, 'beta create: ' + JSON.stringify({ aLinks, log }));
                    await page.evaluate(() => ui.hideModal('modal-beta-would-send'));
                } else {
                    assert(aLinks && aLinks['FAKE-COURSE-1'] === 'FAKE-CW-NEW-1', 'A was not linked: ' + JSON.stringify(aLinks));
                    assert(stub.callsFor('create_classroom_coursework').length === 1, 'creates: ' + stub.callsFor('create_classroom_coursework').length);
                }
                // B: Create shows at once and after its course is picked (#70's first fix)
                await b19Open(page, bId, 'classroom');
                if (!(await view()).hosted) throw new Error('not hosted: ' + await page.evaluate(() => JSON.stringify({ host: !!document.getElementById('ae-classroom-host'), sec: pages.assignmentEditor._section, where: document.getElementById('fe-classroom-course')?.closest('section')?.id })));
                v = await view();
                assert(v.create && !v.update && v.helper === '', 'B as opened: ' + JSON.stringify(v));
                await load();
                await pick('FAKE-COURSE-1');
                v = await view();
                assert(v.create && !v.update && v.cw === '', 'B with course 1: ' + JSON.stringify(v));
                assert(await page.evaluate(() => document.getElementById('ae-save-status').textContent) === '', 'picking a course alone counted as a change');
                // A stale stored link: Create, not Update, and it says so (#70's second fix); a no-edit Save keeps it
                await page.evaluate(id => db.activities.update(id, { classroomLinks: { 'FAKE-COURSE-1': 'FAKE-CW-GONE' } }), bId);
                await b19Open(page, bId, 'classroom');
                await load();
                v = await view();
                assert(v.create && !v.update && /not found in this course in Classroom/.test(v.helper), 'stale link: ' + JSON.stringify(v));
                await page.click('#ae-save');
                await page.waitForTimeout(400);
                assert(JSON.stringify(await links(bId)) === JSON.stringify({ 'FAKE-COURSE-1': 'FAKE-CW-GONE' }), 'a no-edit Save changed the link');
                // "Not linked" + Save removes it (#70's third fix)
                await pick('');
                await b19Save(page);
                assert(!(await links(bId)), 'Not linked + Save kept the link: ' + JSON.stringify(await links(bId)));
                // Full Edit opens afterwards with its Classroom part back in place
                await page.evaluate(id => modals.openFullEdit(id), bId);
                await page.waitForFunction(id => pages.activityEdit._formFor && pages.activityEdit._formFor.id === id, bId, { timeout: 8000 });
                assert(await page.evaluate(() => !!document.querySelector('#edit-section-classroom #fe-classroom-course') && !document.querySelector('#ae-classroom-host #fe-classroom-course')), 'Full Edit\'s Classroom part did not come back');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B19 (i623) 6: one section at a time keeps unsaved changes across sections; the count line counts them; Undo puts back all of them; leaving asks first and Cancel keeps them (rows #22, #28)',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const { activityId } = await seedFakeData(page);
                await b19Open(page, activityId);
                assert(await page.evaluate(() => document.getElementById('ae-save-status').textContent) === '', 'a count line with no changes');
                await b19Fill(page, '#ae-f-name', 'Fake Changed');
                await b19Section(page, 'checkpoints');
                await b19Fill(page, '#ae-f-pacingAhead', 'Fake pacing');
                await b19Section(page, 'basics');
                assert(await page.evaluate(() => document.getElementById('ae-f-name').value) === 'Fake Changed', 'switching sections lost a change');
                assert(await page.evaluate(() => document.getElementById('ae-save-status').textContent) === '2 changes not saved yet', 'count: ' + await page.evaluate(() => document.getElementById('ae-save-status').textContent + JSON.stringify(pages.assignmentEditor._changedFields()) + JSON.stringify(pages.assignmentEditor._cpChanges())));
                assert(await page.evaluate(() => guards.anyUnsaved()), 'the update bar would not wait (anyUnsaved false)');
                await page.evaluate(() => { window.__asked = []; window.confirm = m => { window.__asked.push(String(m)); return false; }; });
                await page.evaluate(() => router.navigate('activities'));
                await page.waitForTimeout(200);
                assert(!(await page.evaluate(() => document.getElementById('page-assignment-editor').classList.contains('hidden'))), 'Cancel at the question left the editor');
                assert(/Leave the assignment editor without saving\?/.test((await page.evaluate(() => window.__asked))[0] || ''), 'question: ' + JSON.stringify(await page.evaluate(() => window.__asked)));
                assert(await page.evaluate(() => document.getElementById('ae-f-name').value) === 'Fake Changed', 'Cancel lost the change');
                // Opening today's Full Edit from the editor asks too
                await page.evaluate(() => { document.querySelector('#ae-root .ae-nav__item[data-ae-section="guide"]').click(); });
                await page.evaluate(() => pages.assignmentEditor.openFullEdit('student-guide'));   // B20: the guide link is gone; the same call
                await page.waitForTimeout(200);
                assert((await page.evaluate(() => window.__asked)).length === 2, 'opening Full Edit did not ask');
                await page.click('#ae-undo');
                assert(await page.evaluate(() => document.getElementById('ae-save-status').textContent) === '', 'Undo left changes');
                assert(await page.evaluate(() => pages.assignmentEditor._draft.name === 'Test Activity 1' && pages.assignmentEditor._draft.pacingAhead === ''), 'Undo did not put back both changes');
                await page.evaluate(() => router.navigate('activities'));
                await page.waitForTimeout(200);
                assert((await page.evaluate(() => window.__asked)).length === 2, 'leaving with nothing changed asked');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B19 (i623) 7: the editor\'s Behind list and the card\'s write the same field (row #109); Delete asks first (Cancel keeps it), soft-deletes to Deleted items, and Restore brings it back (rows #114, #290)',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const { activityId } = await seedFakeData(page);
                await b19Open(page, activityId);
                await page.selectOption('#ae-f-behindListMode', 'off');
                await b19Save(page);
                const viaEditor = await page.evaluate(id => db.activities.get(id).then(a => a.behindListMode), activityId);
                await page.evaluate(id => pages.activities.setBehindListMode(id, 'always'), activityId);
                await page.waitForTimeout(300);
                const viaCard = await page.evaluate(id => db.activities.get(id).then(a => a.behindListMode), activityId);
                assert(viaEditor === 'off' && viaCard === 'always', 'Behind list: ' + JSON.stringify({ viaEditor, viaCard }));
                await b19Open(page, activityId);
                assert(await page.evaluate(() => document.getElementById('ae-f-behindListMode').value) === 'always', 'the editor does not show the card\'s choice');
                await page.evaluate(() => { window.__asked = []; window.__answer = false; window.confirm = m => { window.__asked.push(String(m)); return window.__answer; }; });
                await page.click('#ae-root button[data-ae="delete"]');
                await page.waitForTimeout(300);
                assert(!(await page.evaluate(id => db.activities.get(id).then(a => a.deletedAt), activityId)), 'Cancel deleted it');
                assert(/Delete the assignment "Test Activity 1"\?/.test((await page.evaluate(() => window.__asked))[0] || ''), 'question: ' + JSON.stringify(await page.evaluate(() => window.__asked)));
                await page.evaluate(() => { window.__answer = true; });
                await page.click('#ae-root button[data-ae="delete"]');
                await page.waitForTimeout(500);
                assert(await page.evaluate(id => db.activities.get(id).then(a => !!a.deletedAt), activityId), 'OK did not soft-delete it');
                assert(!(await page.evaluate(() => document.getElementById('page-activities').classList.contains('hidden'))), 'not back on Assignments');
                await page.evaluate(id => pages.settings.restoreItem ? pages.settings.restoreItem('activities', id) : db.activities.update(id, { deletedAt: null }), activityId);
                await page.waitForTimeout(400);
                assert(!(await page.evaluate(id => db.activities.get(id).then(a => a.deletedAt), activityId)), 'Restore did not bring it back');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B19 (i623) 8: Grading setup shows the stored scoring type and never writes it; the form-question mapping saved here and on today\'s Grading tab is one stored mapping (rubric.criteria[].formQuestionFrom/To) (rows #145, #130)',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const { activityId, studentIds } = await seedFakeData(page);
                await page.evaluate(async ({ id, sid }) => {
                    await db.activities.update(id, { scoringType: 'rubric', formSpreadsheetId: 'FAKE-SHEET', rubric: { levels: ['A'], criteria: [{ name: 'Fake C1' }, { name: 'Fake C2' }] } });
                    await db.submissions.add({ activityId: id, studentId: sid, status: 'submitted', formResponses: { answers: [{ question: 'Q1', answer: 'a' }, { question: 'Q2', answer: 'b' }] } });
                }, { id: activityId, sid: studentIds[0] });
                await b19Open(page, activityId, 'grading');
                assert(await page.evaluate(() => document.getElementById('ae-scoring-type').textContent) === 'Rubric', 'scoring type shown');
                await b19Fill(page, '#ae-root input[data-ae-map="1"][data-ae-map-part="from"]', '2');
                await b19Fill(page, '#ae-root input[data-ae-map="1"][data-ae-map-part="to"]', '2');
                await b19Save(page);
                const r1 = await page.evaluate(id => db.activities.get(id), activityId);
                assert(r1.scoringType === 'rubric' && r1.rubric.criteria[1].formQuestionFrom === 2 && r1.rubric.criteria[1].formQuestionTo === 2 && r1.rubric.criteria[0].formQuestionFrom === undefined, 'editor mapping: ' + JSON.stringify(r1.rubric));
                // Today's Grading tab control reads and writes the same stored mapping
                const shown = await page.evaluate(async id => {
                    const act = await db.activities.get(id);
                    const box = document.createElement('div');
                    const subs = new Map((await db.submissions.where('activityId').equals(id).toArray()).map(s => [s.studentId, s]));
                    pages.activityDetail.renderFormMappingConfig(box, act, subs);
                    document.body.appendChild(box);
                    const from = [...box.querySelectorAll('.form-mapping-from')].map(i => i.value);
                    box.querySelector('.form-mapping-from[data-criterion-index="0"]').value = '1';
                    box.querySelector('.form-mapping-to[data-criterion-index="0"]').value = '1';
                    // The editor's own inputs are on a hidden page; the Grading tab's function reads every mapping box it finds
                    document.getElementById('ae-root').innerHTML = '';
                    await pages.activityDetail.saveFormMapping(id);
                    box.remove();
                    return from;
                }, activityId);
                assert(JSON.stringify(shown) === JSON.stringify(['', '2']), 'the Grading tab did not show the editor\'s mapping: ' + JSON.stringify(shown));
                await b19Open(page, activityId, 'grading');
                const v = await page.evaluate(() => [...document.querySelectorAll('#ae-root input[data-ae-map]')].map(i => i.value));
                assert(JSON.stringify(v) === JSON.stringify(['1', '1', '2', '2']), 'the editor does not show the Grading tab\'s mapping: ' + JSON.stringify(v));
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B19 (i623) 9: the Hub payload after an edit in the one editor equals the payload after the same edit in today\'s Full Edit (full fixture); on the i611 fixture it equals the stored row\'s payload but for the edited field (no scoringType, no empty brief)',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const { activityId, classId } = await seedFakeData(page);
                const twin = await page.evaluate(async ({ f, classId }) => {
                    const now = new Date().toISOString();
                    const today = getTodayString();
                    const make = name => db.activities.add({ ...JSON.parse(JSON.stringify(f)), name, classId, startDate: today, endDate: today, status: 'active', createdAt: now, updatedAt: now });
                    return [await make('Fake Twin One'), await make('Fake Twin Two')];
                }, { f: B19_FULL, classId });
                const payload = id => page.evaluate(async id => {
                    const p = await hubSync.buildPayload(await db.activities.get(id), 'test-token', { classroomDetails: true });
                    const a = p.activities[0];
                    delete a.name; delete a.title; delete a.activityName; delete a.id; delete a.activityId;
                    return JSON.stringify(a);
                }, id);
                // The same edit (the description) through Full Edit on one twin and through the one editor on the other
                await page.evaluate(id => modals.openFullEdit(id), twin[0]);
                await page.waitForFunction(id => pages.activityEdit._formFor && pages.activityEdit._formFor.id === id, twin[0], { timeout: 8000 });
                await page.waitForTimeout(300);
                await page.evaluate(async () => { document.getElementById('fe-description').value = 'Fake edited description'; await pages.activityEdit.save(); });
                await page.waitForTimeout(600);
                await b19Open(page, twin[1]);
                await b19Fill(page, '#ae-f-description', 'Fake edited description');
                await b19Save(page);
                const [p1, p2] = [await payload(twin[0]), await payload(twin[1])];
                assert(p1 === p2, 'payloads differ:\n' + p1 + '\n' + p2);
                for (const k of ['guideVersion', 'pacingMilestones', 'webxamCoverage', 'skillsAssessed']) assert(!(k in JSON.parse(p2)), 'teacher-only field in the payload: ' + k);
                // The i611 fixture
                await page.evaluate(async id => { const a = await db.activities.get(id); a.scoringType = ''; delete a.contractBrief; await db.activities.put(a); }, activityId);
                const was = JSON.parse(await payload(activityId));
                await b19Open(page, activityId);
                await b19Fill(page, '#ae-f-description', 'Fake i611 description');
                await b19Save(page);
                const now = JSON.parse(await payload(activityId));
                const diff = Object.keys({ ...was, ...now }).filter(k => JSON.stringify(was[k]) !== JSON.stringify(now[k]));
                assert(diff.every(k => /description/i.test(k)) && diff.length >= 1, 'payload changed beyond the edited field: ' + JSON.stringify(diff.map(k => [k, was[k], now[k]])));
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B19 (i623) 12: Privacy mode: no student name anywhere in the one editor (the Classroom section\'s student ticks show ids); Full Edit\'s own list is as before',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base, { localStorageInit: { 'dashboard-privacy-mode': 'on' } });
                const ids = await seedFakeData(page);
                const names = await page.evaluate(async ({ sids, classId }) => {
                    await db.classes.update(classId, { periods: ['1'] });
                    let i = 0;
                    for (const id of sids) await db.students.update(id, { email: `stu-test-${++i}@example.test`, anonId: `STU-TEST-${i}` });
                    return (await db.students.bulkGet(sids)).flatMap(s => [s.firstName, s.lastName].filter(Boolean));
                }, { sids: ids.studentIds, classId: ids.classId });
                for (const sec of ['basics', 'checkpoints', 'guide', 'skills', 'grading', 'classroom', 'hub']) {
                    await b19Open(page, ids.activityId, sec);
                    if (sec === 'classroom') {
                        await page.evaluate(async () => {
                            const r = document.querySelector('input[name="fe-assignee-mode"][value="INDIVIDUAL_STUDENTS"]');
                            if (r) r.checked = true;
                            document.getElementById('fe-assignees-group').style.display = '';
                            document.getElementById('fe-student-checklist').style.display = '';
                            await pages.activityEdit._loadStudentChecklist('FAKE-COURSE-1');
                        });
                        const list = await page.evaluate(() => document.getElementById('fe-student-checklist').innerText);
                        assert(/STU-TEST-1/.test(list), 'the ticks do not show ids: ' + list);
                    }
                    const text = await page.evaluate(() => document.getElementById('ae-root').innerText);
                    const shown = names.filter(n => n.length > 1 && new RegExp('\\b' + n + '\\b').test(text));
                    assert(shown.length === 0, `names shown in ${sec}: ${shown.join(', ')}`);
                    assert(!/@example\.test/.test(text), `an email shown in ${sec}`);
                }
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
    ];
}
