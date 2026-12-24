// ============================================
// Beta B20 (i624) test 3: twins, through the one editor's Student guide parts, of the old tests that drive
// Full Edit's Activity Guide (or Quick Edit), each keeping the old test's assertion (lesson 3). The old tests
// stay in smoke.mjs until the retirement (task file 4.5 step 5) removes the forms; each twin's name says which
// old test it twins. Invented data only (seedFakeData's "Test ..." rows, "Fake ..." values).
// Spread into smoke.mjs's list: ...b20PortTests({ real })
// ============================================
import { openApp, seedFakeData, assert } from './harness.mjs';
import { openBeta, copyIn } from './b03-tests.mjs';
import { B20_GUIDE } from './b20-tests.mjs';

async function pOpen(page, activityId, section = 'guide') {
    const t0 = await page.evaluate(({ id, s }) => { const t = pages.assignmentEditor._token; pages.assignmentEditor.open(id, s); return t; }, { id: activityId, s: section });
    await page.waitForFunction(({ id, s, t0 }) => pages.assignmentEditor._ctx && pages.assignmentEditor._id === id
        && pages.assignmentEditor._token > t0 && pages.assignmentEditor._ready === pages.assignmentEditor._token
        && document.querySelector(`#ae-root .ae-nav__item[data-ae-section="${s}"][aria-current="true"]`), { id: activityId, s: section, t0 }, { timeout: 8000 });
}
async function pPart(page, part) {
    const open = await page.evaluate(p => document.getElementById('ae-part-' + p)?.getAttribute('aria-expanded'), part);
    if (open !== 'true') await page.click('#ae-part-' + part);
    await page.waitForSelector(`#ae-part-${part}[aria-expanded="true"]`);
}
async function pSection(page, s) {
    await page.click(`#ae-root .ae-nav__item[data-ae-section="${s}"]`);
    await page.waitForSelector(`#ae-root .ae-nav__item[data-ae-section="${s}"][aria-current="true"]`);
}
async function pSave(page) {
    await page.evaluate(() => { window.__p20toasts = []; if (!ui.__p20) { const t = ui.showToast; ui.showToast = function (m, ...a) { window.__p20toasts.push(String(m)); return t.call(this, m, ...a); }; ui.__p20 = true; } });
    const t0 = await page.evaluate(() => pages.assignmentEditor._token);
    await page.click('#ae-save');
    await page.waitForTimeout(100);
    const toasts = await page.evaluate(() => window.__p20toasts.slice());
    if (toasts.some(t => /required|Please select|Error|blocked|Nothing was saved|Not saved|Nothing to save/.test(t))) throw new Error('Save refused: ' + toasts.join(' | '));
    await page.waitForFunction(t0 => !guards.isDirty('page-assignment-editor') && pages.assignmentEditor._ctx && pages.assignmentEditor._token > t0 && pages.assignmentEditor._ready === pages.assignmentEditor._token, t0, { timeout: 8000 });
    await page.waitForTimeout(300);
}
const importGuide = (page, g) => page.evaluate(async g => {
    router.navigate('settings');
    await new Promise(r => setTimeout(r, 300));
    document.getElementById('import-contract-json').value = JSON.stringify(g);
    await pages.settings.importContractGuide('paste');
    return (await db.activities.toArray()).find(a => a.contractCode === g.contractCode) || null;
}, g);

export function b20PortTests({ real }) {
    return [
        {
            // Twin of "contract import: a fake v6-shaped guide shows 3 warnings, and Full Edit opens it cleanly (1-12)"
            name: 'beta B20 (i624) port 1-12: a fake v6-shaped guide opens cleanly in the Student guide parts (a text constraints shows as one item, a certification by its name, not [object Object]); a save keeps the certification\'s tool link',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                await seedFakeData(page);
                await page.evaluate(() => db.inventory.add({ name: 'Fake Band Saw', category: 'Tool', quantity: 1, threshold: 0, createdAt: new Date().toISOString() }));
                const guide = {
                    contractCode: 'E9-2627-C9',
                    contractBrief: { clientName: 'Fake Client', problemStatement: 'Fake problem', constraints: 'Must be fake', deliverables: ['Fake prototype'] },
                    assessmentQuestions: ['A plain-text question', { question: 'Fake question with an options list', options: ['A', 'B', 'C', 'D'] },
                        { question: 'A well-formed fake question', optionA: 'a', optionB: 'b', optionC: 'c', optionD: 'd', correctAnswer: 'A' }],
                    certificationsRequired: ['Fake Band Saw'], checkpoints: [],
                };
                const act = await importGuide(page, guide);
                assert(act, 'the guide did not import');
                // A class and dates, as she sets them after an import (the editor's Save checks them, as Full Edit's did)
                const classId = await page.evaluate(() => db.classes.toCollection().first().then(c => c.id));
                await page.evaluate(({ id, classId }) => db.activities.update(id, { classId, startDate: '2026-12-01', endDate: '2026-12-18' }), { id: act.id, classId });
                await pOpen(page, act.id);
                await pPart(page, 'brief');
                const constraints = await page.evaluate(() => [...document.querySelectorAll('#ae-root input[data-ae-g="briefConstraints"][data-ae-gi]')].map(i => i.value));
                assert(constraints.length === 1 && constraints[0] === 'Must be fake', 'constraints shown: ' + JSON.stringify(constraints));
                await pPart(page, 'certs');
                const certs = await page.evaluate(() => [...document.querySelectorAll('#ae-root input[data-ae-g="certificationsRequired"][data-ae-gi]')].map(i => i.value));
                assert(certs.length === 1 && certs[0] === 'Fake Band Saw', 'certifications shown: ' + JSON.stringify(certs));
                assert(!/\[object Object\]/.test(await page.textContent('#ae-root')), 'the editor shows [object Object]');
                // Saving (one other guide field changed: the editor writes only what changed, i611) keeps the tool link
                await pPart(page, 'details');
                await page.fill('#ae-g-unit', 'Fake Unit 1-12');
                await pSave(page);
                const cert = await page.evaluate(id => db.activities.get(id).then(a => a.certificationsRequired[0]), act.id);
                assert(cert && typeof cert === 'object' && cert.name === 'Fake Band Saw' && cert.toolId, 'certification after save: ' + JSON.stringify(cert));
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            // Twin of "full edit: the Slides and Instruction Steps helper texts say steps win over Slides (i185)"
            name: 'beta B20 (i624) port i185: the Slides and Instruction Steps helper texts in the Student guide parts say steps win over Slides',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const { activityId } = await seedFakeData(page);
                await pOpen(page, activityId);
                await pPart(page, 'steps');
                const steps = await page.textContent('#ae-steps-help');
                assert(steps === 'Shown as a step-by-step carousel whenever there is at least one step (a Slides URL then becomes an "Example Notebook →" link). Leave a role blank to hide it on that step.', 'steps helper: ' + steps);
                await pPart(page, 'links');
                const slides = await page.evaluate(() => { const g = document.getElementById('ae-g-slidesUrl').closest('.form-group'); return g.querySelector('.form-helper') ? g.querySelector('.form-helper').textContent : ''; });
                assert(slides === 'Link to the Google Slides workbook. The widget embeds it only when there are no instruction steps; with steps, it shows as an "Example Notebook →" link.', 'slides helper: ' + slides);
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            // Twin of "full edit: a save keeps what it can't show (...); an edited field still saves (i123, 1-18)"
            // (its last step, the old "+ Assignment" dialog's edit (row #291), is dropped with her yes, Dec 16; the
            // editor keeps status and grading type on every save: B19 test 2 and this test's after-edit check)
            name: 'beta B20 (i624) port i123: the Student guide parts keep what they can\'t show (object role tasks read-only, an unlisted phase marked "(not in the list)", a number, extra brief keys, status); an edited field still saves; create mode starts clean',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const { activityId } = await seedFakeData(page);
                const original = {
                    getReadyRoleTasks: { leader: 'Fake: hand out the kit', recorder: 'Fake: open the notebook' },
                    phase: 'Fake Phase 9', classPeriods: 3, status: 'archived', scoringType: 'points', contractCode: 'X9',
                    contractBrief: { clientName: 'Fake Client', problemStatement: 'Fake problem', constraints: 'One fake constraint as text', deliverables: ['Fake deliverable'], context: 'Fake extra key' },
                    pacingMilestones: { ahead: 'Fake ahead', onTime: '', behind: '', note: 'Fake extra pacing key' },
                    getReadyTasks: [{ role: 'leader', task: 'Fake object task' }], unit: 'Fake Unit',
                };
                await page.evaluate(({ id, o }) => db.activities.update(id, o), { id: activityId, o: original });
                await pOpen(page, activityId);
                await pPart(page, 'getready');
                const role = await page.evaluate(() => { const r = document.getElementById('ae-g-getReadyRoleTasks'); return { text: r.value, ro: r.readOnly }; });
                assert(!/\[object Object\]/.test(role.text) && /leader: Fake: hand out the kit/.test(role.text) && role.ro, 'role tasks box: ' + JSON.stringify(role));
                await pPart(page, 'details');
                const ph = await page.evaluate(() => { const p = document.getElementById('ae-g-phase'); return { v: p.value, label: (p.selectedOptions[0] || {}).textContent || '' }; });
                assert(ph.v === 'Fake Phase 9' && ph.label === 'Fake Phase 9 (not in the list)', 'phase dropdown: ' + JSON.stringify(ph));
                // An unchanged open writes nothing (i611), so nothing it can't show can change
                assert(await page.evaluate(() => pages.assignmentEditor.changeCount()) === 0, 'an unchanged open counts changes');
                // An edited field still saves, and the rest stays
                await page.fill('#ae-g-unit', 'Fake Unit Edited');
                await pSection(page, 'checkpoints');
                await page.fill('#ae-f-pacingBehind', 'Fake behind');
                await pSave(page);
                const pick = a => Object.fromEntries(Object.keys(original).map(k => [k, a[k]]));
                const after = await page.evaluate(id => db.activities.get(id), activityId);
                assert(after.unit === 'Fake Unit Edited' && after.pacingMilestones.behind === 'Fake behind' && after.pacingMilestones.note === 'Fake extra pacing key', 'edited fields: ' + JSON.stringify({ unit: after.unit, pacing: after.pacingMilestones }));
                const keep = pick(after); delete keep.unit; delete keep.pacingMilestones;
                const want = { ...original }; delete want.unit; delete want.pacingMilestones;
                assert(JSON.stringify(keep) === JSON.stringify(want), 'kept fields after an edit:\n' + JSON.stringify(keep) + '\nwas\n' + JSON.stringify(want));
                // Create mode starts clean (no read-only box, no left-over option)
                await page.evaluate(() => pages.assignmentEditor.openCreate());
                await page.waitForFunction(() => pages.assignmentEditor._create && pages.assignmentEditor._ready === pages.assignmentEditor._token, null, { timeout: 8000 });
                await pSection(page, 'guide');
                await pPart(page, 'getready');
                const ro = await page.evaluate(() => document.getElementById('ae-g-getReadyRoleTasks').readOnly);
                await pPart(page, 'details');
                const extra = await page.evaluate(() => document.querySelectorAll('#ae-g-phase option[data-unlisted]').length);
                assert(!ro && extra === 0, 'create mode kept the last open\'s marks: ' + JSON.stringify({ ro, extra }));
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            // Twin of "conclusion questions (B27): Full Edit shows each assessment question's skill tag and keeps it on save; ..."
            name: 'beta B20 (i624) port B27: the Student guide parts show each assessment question\'s skill tag (offered from live skills, no inline handler) and keep it on save; a changed tag saves, a cleared tag is removed (rows #158, #159)',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base, {});
                const ids = await seedFakeData(page);
                await page.evaluate(async aid => {
                    const now = new Date().toISOString();
                    await db.skills.add({ name: 'Fake Skill X', category: 'Design', createdAt: now });
                    await db.skills.add({ name: 'Fake Skill Y', category: 'Design', createdAt: now });
                    await db.skills.add({ name: 'Fake Retired', category: 'Design', retiredAt: now, createdAt: now });
                    const q = (n, skill) => ({ question: 'Fake Q' + n + '?', optionA: 'a', optionB: 'b', optionC: 'c', optionD: 'd', correctAnswer: 'A', explanation: 'e', ...(skill ? { skill } : {}) });
                    await db.activities.update(aid, { conclusionQuestions: ['Fake conclusion?'], assessmentQuestions: [q(1, 'Fake Skill X'), q(2, 'Fake Skill X'), q(3, 'Fake Skill X'), q(4)] });
                }, ids.activityId);
                await pOpen(page, ids.activityId);
                await pPart(page, 'questions');
                const shown = await page.evaluate(() => {
                    const inputs = [...document.querySelectorAll('#ae-root [data-ae-g="assessmentQuestions"][data-ae-gp="skill"]')];
                    const inline = inputs.filter(e => [...e.attributes].some(a => /^on/i.test(a.name))).length;
                    return { values: inputs.map(i => i.value), list: inputs.map(i => i.getAttribute('list')), names: [...document.querySelectorAll('#ae-aq-skill-names option')].map(o => o.value), inline };
                });
                assert(JSON.stringify(shown.values) === JSON.stringify(['Fake Skill X', 'Fake Skill X', 'Fake Skill X', '']) && shown.list.every(l => l === 'ae-aq-skill-names') && shown.inline === 0, 'tags shown: ' + JSON.stringify(shown));
                assert(shown.names.includes('Fake Skill X') && shown.names.includes('Fake Skill Y') && !shown.names.includes('Fake Retired'), 'the skill names offered: ' + JSON.stringify(shown.names));
                await page.fill('#ae-g-assessmentQuestions-1-skill', 'Fake Skill Y');
                await page.fill('#ae-g-assessmentQuestions-2-skill', '  ');
                await pSave(page);
                const stored = await page.evaluate(aid => db.activities.get(aid).then(a => ({ aq: a.assessmentQuestions.map(q => ('skill' in q) ? q.skill : null), cq: a.conclusionQuestions, rest: a.assessmentQuestions[0].explanation })), ids.activityId);
                assert(JSON.stringify(stored.aq) === JSON.stringify(['Fake Skill X', 'Fake Skill Y', null, null]) && JSON.stringify(stored.cq) === JSON.stringify(['Fake conclusion?']) && stored.rest === 'e', 'saved: ' + JSON.stringify(stored));
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            // Twin of "guide version tag (i388): ... the card and Full Edit show ...; Full Edit saves keep both; ..." (its Full Edit steps 3 and 4)
            name: 'beta B20 (i624) port i388: the editor\'s re-import note shows "v7 · imported <date>"; an editor save keeps guideVersion and importedAt; after a re-import it says "not synced to students yet", and the editor\'s Sync to Hub clears it; an assignment never imported shows no tag',
            fn: async ({ browser, base }) => {
                const { WebhookStub } = await import('./harness.mjs');
                const stub = new WebhookStub();
                const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true' };
                const { page, errors, context } = await openApp(browser, base, { stub, localStorageInit: ls });
                const ids = await seedFakeData(page);
                const guide = { contractCode: 'E9-FAKE-388', guideVersion: ' v7 ', contractBrief: { clientName: 'Fake Client', problemStatement: 'Fake problem' }, checkpoints: [{ number: 1, title: 'Fake CP 388' }] };
                const day = iso => page.evaluate(iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), iso);
                const tag = () => page.evaluate(() => { const el = document.getElementById('ae-guide-tag'); return el ? el.textContent.replace(/\s+/g, ' ').trim() : null; });
                const a1 = await importGuide(page, guide);
                assert(a1 && a1.guideVersion === 'v7' && a1.importedAt, 'after the import: ' + JSON.stringify(a1 && { v: a1.guideVersion, at: a1.importedAt }));
                await page.evaluate(({ id, classId }) => db.activities.update(id, { classId }), { id: a1.id, classId: ids.classId });
                const d1 = await day(a1.importedAt);
                // A Hub sync from the card clears "not synced" (the card's own test keeps that); then the editor shows the tag without it
                await page.evaluate(id => hubSync.syncFromCard(id, null), a1.id);
                await page.waitForFunction(id => db.activities.get(id).then(a => !!a.lastHubSync), a1.id, { timeout: 8000 });
                await pOpen(page, a1.id, 'basics');
                assert(await tag() === `v7 · imported ${d1}`, 'the editor\'s tag after a sync: ' + await tag());
                await page.fill('#ae-f-description', 'Fake description 388');
                await pSave(page);
                const kept = await page.evaluate(id => db.activities.get(id).then(a => ({ v: a.guideVersion, at: a.importedAt, hub: a.lastHubSync, desc: a.description })), a1.id);
                assert(kept.desc === 'Fake description 388' && kept.v === 'v7' && kept.at === a1.importedAt && !!kept.hub, 'the editor\'s save changed the fields: ' + JSON.stringify(kept));
                // A re-import: the new version, "not synced to students yet" again; the editor's Sync to Hub clears it
                await page.waitForTimeout(20);
                const a2 = await importGuide(page, { ...guide, guideVersion: 'v8' });
                assert(a2.id === a1.id && a2.guideVersion === 'v8' && Date.parse(a2.importedAt) > Date.parse(a1.importedAt), 're-import: ' + JSON.stringify({ id: a2.id, v: a2.guideVersion }));
                const d2 = await day(a2.importedAt);
                await pOpen(page, a2.id, 'hub');
                assert(await tag() === `v8 · imported ${d2} · not synced to students yet`, 'the editor\'s tag after the re-import: ' + await tag());
                await page.click('#ae-root [data-ae="hub-sync"]');
                await page.waitForFunction(() => { const el = document.getElementById('ae-guide-tag'); return el && !/not synced/.test(el.textContent); }, null, { timeout: 8000 });
                assert(await tag() === `v8 · imported ${d2}`, 'the editor\'s tag after its Sync: ' + await tag());
                const sent = JSON.stringify(stub.callsFor('sync_to_hub_sheet').slice(-1)[0].body);
                assert(sent.includes('E9-FAKE-388') && !/guideVersion|importedAt/.test(sent), 'the Hub payload carries guideVersion or importedAt');
                await pOpen(page, ids.activityId, 'basics');
                assert(await tag() === null, 'an assignment never imported shows a tag');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            // Twin of "i434 (B09) test 6: Full Edit opened and saved without a change keeps both lists"
            name: 'beta B20 (i624) port i434 6: an editor save of a guide part keeps both checkpoint lists (since last, before next)',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const ids = await seedFakeData(page);
                const guide = { contractCode: 'E9-FAKE-434P', contractBrief: { clientName: 'Fake Client', problemStatement: 'Fake problem' },
                    checkpoints: [{ number: 1, title: 'Fake CP one' }, { number: 2, title: 'Fake CP two', sinceLastCheckpoint: ['Fake since one', 'Fake since two'], beforeNextCheckpoint: ['Fake before one'] }] };
                const act = await importGuide(page, guide);
                await page.evaluate(({ id, classId }) => db.activities.update(id, { classId, startDate: '2026-12-01', endDate: '2026-12-18' }), { id: act.id, classId: ids.classId });
                const lists = () => page.evaluate(async id => JSON.stringify((await db.checkpoints.where('activityId').equals(id).toArray()).sort((a, b) => a.number - b.number).map(c => [c.sinceLastCheckpoint, c.beforeNextCheckpoint])), act.id);
                const before = await lists();
                assert(/Fake since one/.test(before), 'nothing stored: ' + before);
                await pOpen(page, act.id);
                await pPart(page, 'details');
                await page.fill('#ae-g-lesson', 'Fake lesson 434');
                await pSave(page);
                const after = await lists();
                assert(after === before, 'the editor changed the lists:\n' + after + '\nwas\n' + before);
                assert(await page.evaluate(id => db.activities.get(id).then(a => a.lesson), act.id) === 'Fake lesson 434', 'the edited field did not save');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            // Retirement table row (4.6): Quick Edit's start and end (#116)
            name: 'beta B20 (i624) Quick Edit row (#116): start and end saved in the editor\'s Basics and dates equal what Quick Edit writes on the base, field by field (one missing-work push each, nothing else changed)',
            fn: async ({ browser, base }) => {
                // One page, one row: Quick Edit first, then the row is put back exactly and the editor makes the same edit
                const { page, errors, context } = await openApp(browser, base);
                const { activityId } = await seedFakeData(page);
                await page.evaluate(() => { window.__qp = 0; const p = behindList.pushMissingPlan; behindList.pushMissingPlan = function (...a) { window.__qp++; return p.apply(this, a); }; });
                const before = await page.evaluate(id => db.activities.get(id), activityId);
                const rest = id => page.evaluate(async id => JSON.stringify({ cps: await db.checkpoints.where('activityId').equals(id).toArray(), st: await db.activityStandards.where('activityId').equals(id).toArray(), sk: await db.activitySkills.where('activityId').equals(id).toArray() }), id);
                const rest0 = await rest(activityId);
                // Quick Edit, as today (the assignment page's button)
                await page.evaluate(id => { state.selectedActivity = id; router.navigate('activity-detail'); }, activityId);
                await page.waitForTimeout(400);
                await page.evaluate(id => modals.showQuickEdit(id), activityId);
                await page.waitForSelector('#modal-quick-edit:not(.hidden)');
                await page.fill('#qe-start-date', '2026-12-02');
                await page.fill('#qe-end-date', '2026-12-19');
                await page.evaluate(() => modals.saveQuickEdit());
                await page.waitForFunction(id => db.activities.get(id).then(a => a.endDate === '2026-12-19'), activityId, { timeout: 8000 });
                await page.waitForTimeout(300);
                const quick = await page.evaluate(id => db.activities.get(id), activityId);
                const quickPlans = await page.evaluate(() => window.__qp);
                const quickRest = await rest(activityId);
                // The row put back, then the editor's Basics and dates
                await page.evaluate(b => db.activities.put(b), before);
                await page.evaluate(() => { window.__qp = 0; });
                await pOpen(page, activityId, 'basics');
                await page.fill('#ae-f-startDate', '2026-12-02');
                await page.fill('#ae-f-endDate', '2026-12-19');
                await pSave(page);
                const ed = await page.evaluate(id => db.activities.get(id), activityId);
                const edPlans = await page.evaluate(() => window.__qp);
                const strip = a => { const o = { ...a }; delete o.updatedAt; return o; };
                assert(quick.startDate === '2026-12-02' && quick.endDate === '2026-12-19', 'Quick Edit wrote: ' + JSON.stringify([quick.startDate, quick.endDate]));
                assert(JSON.stringify(strip(ed)) === JSON.stringify(strip(quick)), 'the editor\'s row differs from Quick Edit\'s:\n' + JSON.stringify(strip(ed)) + '\nQuick Edit:\n' + JSON.stringify(strip(quick)));
                assert(ed.updatedAt > before.updatedAt && quick.updatedAt > before.updatedAt, 'updatedAt not moved');
                assert(quickRest === rest0 && await rest(activityId) === rest0, 'checkpoints or links changed');
                assert(quickPlans === 1 && edPlans === 1, `missing-work pushes: Quick Edit ${quickPlans}, editor ${edPlans}`);
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            // Twin of "form link: an old non-Forms link saves unchanged through Full Edit; a changed one is still refused (3-02 follow-up, B7)"
            // (its quick-form twin, "... through the quick edit ...", drives the old Create / Edit Activity dialog, row #291, dropped with her yes)
            name: 'beta B20 (i624) port 3-02 B7: an old non-Forms link saves unchanged through the editor (Questions and submission); a changed one is still refused with the same message; a changed bad sheet id too',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base, {});
                const ids = await seedFakeData(page);
                const OLD_URL = 'https://example.test/old-student-link', OLD_SHEET = 'old-sheet-1';
                await page.evaluate(({ aid, u, s }) => db.activities.update(aid, { formUrl: u, formSpreadsheetId: s }), { aid: ids.activityId, u: OLD_URL, s: OLD_SHEET });
                await page.evaluate(() => { window.__toasts = []; const orig = ui.showToast.bind(ui); ui.showToast = (m, t, d) => { window.__toasts.push({ m, t }); return orig(m, t, d); }; });
                const stored = () => page.evaluate(id => db.activities.get(id).then(a => ({ u: a.formUrl, s: a.formSpreadsheetId, d: a.description })), ids.activityId);
                // Unchanged old values: an unrelated edit saves, and the link and sheet id stay exactly as they were
                await pOpen(page, ids.activityId, 'basics');
                await page.fill('#ae-f-description', 'Fake edited description');
                await pSave(page);
                let r = await stored();
                assert(r.d === 'Fake edited description' && r.u === OLD_URL && r.s === OLD_SHEET, 'unchanged old link did not save as it was: ' + JSON.stringify(r));
                // A changed link that isn't a Forms link is refused, with the same message, and nothing is saved
                await pOpen(page, ids.activityId, 'guide');
                await pPart(page, 'questions');
                assert(await page.inputValue('#ae-root #ae-f-formUrl') === OLD_URL, 'the stored link is not shown');
                await page.fill('#ae-root #ae-f-formUrl', 'https://example.test/another-link');
                await pSection(page, 'basics');
                await page.fill('#ae-f-description', 'Should not save');
                await page.evaluate(() => { window.__toasts = []; });
                await page.click('#ae-save');
                await page.waitForTimeout(500);
                let t = await page.evaluate(() => window.__toasts);
                r = await stored();
                assert(t.some(x => x.t === 'error' && /^The Google Form URL must be a Google Forms link .*Nothing was saved\.$/.test(x.m)), 'no refusal for a changed non-Forms link: ' + JSON.stringify(t));
                assert(r.u === OLD_URL && r.d === 'Fake edited description', 'a refused save changed the record: ' + JSON.stringify(r));
                // A changed sheet id is checked too
                await pOpen(page, ids.activityId, 'guide');
                await page.evaluate(() => { const d = pages.assignmentEditor; if (d.changeCount()) d.undo(); });
                await pPart(page, 'questions');
                await page.fill('#ae-root #ae-f-formSpreadsheetId', 'short');
                await page.evaluate(() => { window.__toasts = []; });
                await page.click('#ae-save');
                await page.waitForTimeout(500);
                t = await page.evaluate(() => window.__toasts);
                assert(t.some(x => x.t === 'error' && /Spreadsheet ID should be the long id/.test(x.m)), 'a changed bad sheet id was not refused: ' + JSON.stringify(t));
                assert((await stored()).s === OLD_SHEET, 'the refused sheet id was saved');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            // Task file 6.4: the golden copy-in walk (B03's golden backup, made-up data)
            name: 'beta B20 (i624) golden copy-in walk (6.4): copied-in assignments (one from a guide, one with no guide, one with a single-string constraints) open in the Student guide parts and save with every field kept; the re-import note shows only for the guide one; Auto-Sync stays off',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openBeta(browser, base);
                try {
                    const msg = await copyIn(page, 'PC');
                    assert(/^Copied from the PC file of/.test(msg), 'copy-in: ' + msg);
                    const list = () => page.evaluate(() => db.activities.toArray().then(l => l.filter(a => !a.deletedAt).map(a => ({ id: a.id, code: a.contractCode || '', c: a.contractBrief && a.contractBrief.constraints, cls: a.classId, s: a.startDate, e: a.endDate }))));
                    let acts = await list();
                    // The golden file holds no assignment from a guide: copied-in assignment 1 gets a contract code, then the
                    // invented every-key guide (B20_GUIDE, made-up) is imported for that code by today's importer, so it updates that row
                    if (!acts.some(a => a.code)) {
                        const first = acts[0].id;
                        await page.evaluate(id => db.activities.update(id, { contractCode: 'FAKE-B20' }), first);
                        const g = { ...B20_GUIDE }; delete g.importedAt; delete g.scoringType; delete g.formUrl; delete g.formSpreadsheetId;
                        await page.evaluate(() => { window.confirm = () => true; });
                        await importGuide(page, g);
                        acts = await list();
                        assert(acts.length === 8 && acts.find(a => a.id === first).code === 'FAKE-B20', 'the guide did not update copied-in assignment ' + first + ': ' + JSON.stringify(acts));
                    }
                    const guided = acts.find(a => a.code && a.cls && a.s && a.e);
                    const plain = acts.find(a => !a.code && a.cls && a.s && a.e);
                    assert(guided && plain, 'the golden file has no assignment from a guide, or none without: ' + JSON.stringify(acts));
                    // A single-string constraints: the copied-in row's own, or (if the golden has none) the guide row's constraints made one string, as an old import stored it
                    let single = acts.find(a => typeof a.c === 'string' && a.c && a.cls && a.s && a.e && a.id !== guided.id);
                    let madeSingle = false;
                    if (!single) {
                        single = acts.find(a => a.cls && a.s && a.e && a.id !== guided.id && a.id !== plain.id) || plain;
                        await page.evaluate(id => db.activities.get(id).then(a => db.activities.update(id, { contractBrief: { ...(a.contractBrief || {}), constraints: 'Fake single constraint' } })), single.id);
                        madeSingle = true;
                    }
                    const walk = async (id, label) => {
                        const before = await page.evaluate(id => db.activities.get(id), id);
                        await pOpen(page, id);
                        const note = await page.evaluate(() => !!document.getElementById('ae-reimport-note'));
                        for (const part of ['details', 'brief', 'goals', 'tools', 'links', 'certs', 'getready', 'steps', 'questions', 'portfolio']) await pPart(page, part);
                        assert(await page.evaluate(() => pages.assignmentEditor.changeCount()) === 0, label + ': opening every part made changes');
                        await pPart(page, 'details');
                        const unit = 'Fake walk unit ' + id;
                        await page.fill('#ae-g-unit', unit);
                        await pSave(page);
                        const after = await page.evaluate(id => db.activities.get(id), id);
                        const strip = a => { const o = { ...a }; delete o.updatedAt; delete o.unit; return o; };
                        assert(after.unit === unit, label + ': the edit did not save');
                        assert(JSON.stringify(strip(after)) === JSON.stringify(strip(before)), label + ': a field changed:\n' + JSON.stringify(strip(after)) + '\nwas\n' + JSON.stringify(strip(before)));
                        return { note, after };
                    };
                    const g = await walk(guided.id, 'from a guide');
                    const p = await walk(plain.id, 'no guide');
                    assert(g.note && !p.note, 'the re-import note: guide ' + g.note + ', no guide ' + p.note);
                    const s1 = await walk(single.id, 'single-string constraints');
                    assert(typeof s1.after.contractBrief.constraints === 'string', 'a save that did not touch the brief changed the single-string constraints (i611 rule)');
                    // Saved through the brief, it becomes a one-item list (today's Full Edit rule)
                    await pOpen(page, single.id);
                    await pPart(page, 'brief');
                    await page.fill('#ae-g-briefClient', 'Fake walk client');
                    await pSave(page);
                    const s2 = await page.evaluate(id => db.activities.get(id).then(a => a.contractBrief.constraints), single.id);
                    assert(Array.isArray(s2) && s2.length === 1, 'the brief save did not make a one-item list: ' + JSON.stringify(s2));
                    // Auto-Sync is still off and disabled
                    await page.evaluate(() => { router.navigate('settings'); pages.settings.initDriveSyncToggle(); });
                    const t = await page.evaluate(() => ({ checked: document.getElementById('drive-sync-toggle').checked, disabled: document.getElementById('drive-sync-toggle').disabled }));
                    assert(!t.checked && t.disabled, 'Auto-Sync is ' + JSON.stringify(t));
                    console.log('      golden walk: guide #' + guided.id + ' (' + guided.code + '), no guide #' + plain.id + ', single-string #' + single.id + (madeSingle ? ' (made single-string by the test: the golden file has none)' : ''));
                    assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); }
            }
        },
    ];
}
