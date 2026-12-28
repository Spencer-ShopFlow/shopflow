// ============================================
// Beta B20 (i624): the one editor, part 2 (board G4): the Student guide's folding parts.
// Invented data only (seedFakeData's "Test ..." rows, "Fake ..." values). Spread into smoke.mjs's list:
// ...b20Tests({ real, p20Helpers })
// ============================================
import { openApp, seedFakeData, assert } from './harness.mjs';
import fs from 'node:fs';
// META item 8: today's Full Edit's results, recorded at B19's approved head 15b698c (tests/fixtures)
const B20_RECORDED = JSON.parse(fs.readFileSync(new URL('./fixtures/b20-fulledit-15b698c.json', import.meta.url), 'utf8'));

async function b20Open(page, activityId, section = 'guide') {
    const t0 = await page.evaluate(({ id, s }) => { const t = pages.assignmentEditor._token; pages.assignmentEditor.open(id, s); return t; }, { id: activityId, s: section });
    await page.waitForFunction(({ id, s, t0 }) => pages.assignmentEditor._ctx && pages.assignmentEditor._id === id
        && pages.assignmentEditor._token > t0 && pages.assignmentEditor._ready === pages.assignmentEditor._token
        && document.querySelector(`#ae-root .ae-nav__item[data-ae-section="${s}"][aria-current="true"]`), { id: activityId, s: section, t0 }, { timeout: 8000 });
}
async function b20Part(page, part) {
    const open = await page.evaluate(p => document.getElementById('ae-part-' + p)?.getAttribute('aria-expanded'), part);
    if (open !== 'true') await page.click('#ae-part-' + part);
    await page.waitForSelector(`#ae-part-${part}[aria-expanded="true"]`);
}
async function b20Save(page) {
    await page.evaluate(() => { window.__b20toasts = []; if (!ui.__b20) { const t = ui.showToast; ui.showToast = function (m, ...a) { window.__b20toasts.push(String(m)); return t.call(this, m, ...a); }; ui.__b20 = true; } });
    const t0 = await page.evaluate(() => pages.assignmentEditor._token);
    await page.click('#ae-save');
    await page.waitForTimeout(100);
    const toasts = await page.evaluate(() => window.__b20toasts.slice());
    if (toasts.some(t => /required|Error|blocked|Nothing was saved|Not saved/.test(t))) throw new Error('Save refused: ' + toasts.join(' | '));
    await page.waitForFunction(t0 => !guards.isDirty('page-assignment-editor') && pages.assignmentEditor._ctx && pages.assignmentEditor._token > t0 && pages.assignmentEditor._ready === pages.assignmentEditor._token, t0, { timeout: 8000 });
    await page.waitForTimeout(300);
}

// A fixture guide that carries every Template v6.10 section 12 key, distinct values (invented)
export const B20_GUIDE = {
    contractCode: 'FAKE-B20', guideVersion: 'v7', unit: 'Fake Unit 20', lesson: 'Fake Lesson 20', activityType: 'Contract', phase: 'Phase 2 (Bootcamp)',
    scaffoldingLevel: 'Moderate', classPeriods: '8', studentGuideText: 'Fake overview 20',
    contractBrief: { clientName: 'Fake Client 20', problemStatement: 'Fake problem 20', constraints: ['Fake constraint 1', 'Fake constraint 2', 'Fake constraint 3'], deliverables: ['Fake deliverable 1', 'Fake deliverable 2'] },
    learningGoals: ['Fake goal 1', 'Fake goal 2'], fusionGoals: ['Fake fusion 1'],
    requiredTools: [{ name: 'Fake tool 1', quantity: '2' }, { name: 'Fake tool 2', quantity: '1 per team' }], requiredMaterials: [{ name: 'Fake material 1', quantity: '10' }],
    resourceLinks: [{ url: 'https://example.test/fake-1', title: 'Fake link 1' }, { url: 'https://example.test/fake-2', title: 'Fake link 2' }],
    slidesUrl: 'https://docs.google.com/presentation/d/FAKE-B20',
    certificationsRequired: [{ name: 'Fake Band Saw', toolId: 'fake-tool-1' }, 'Fake Drill Press'], certificationsAvailable: ['Fake Laser'],
    getReadyTime: '10 min', getReadyTasks: ['Fake ready 1', 'Fake ready 2'], getReadyRoleTasks: 'Fake role tasks 20',
    instructionSteps: [
        { title: 'Fake step 1', time: '10 min', body: 'Fake body 1\n- fake bullet', roles: { leader: 'Fake lead 1', recorder: '', materials: '', timekeeper: '' } },
        { kind: 'checkpoint', title: 'Fake checkpoint banner', body: '- Fake tick 1\n- Fake tick 2' },
        { title: 'Fake step 2', time: '15 min', body: 'Fake body 2', roles: { leader: '', recorder: 'Fake rec 2', materials: '', timekeeper: '' } },
        { kind: 'endOfDay', title: 'END OF DAY: Fake day 1', body: 'Fake summary' },
        { title: 'Fake step 3', time: '5 min', body: 'Fake body 3', roles: {} },
    ],
    conclusionQuestions: ['Fake conclusion 1?', 'Fake conclusion 2?'], conclusionSubmissionMethod: 'Fake method 20',
    assessmentQuestions: [{ question: 'Fake aq 1', optionA: 'Fake A', optionB: 'Fake B', optionC: 'Fake C', optionD: 'Fake D', correctAnswer: 'B', explanation: 'Fake why', skill: 'Fake Skill Tag' }],
    documentationChecklist: ['Fake check 1'], portfolioPrompts: [{ title: 'Fake prompt 1', promptText: 'Fake prompt text', linkedCheckpoint: '1' }],
    appendixItems: [{ title: 'Fake appendix 1', content: 'Fake appendix content' }, { title: 'Fake appendix 2', content: 'Fake 2' }],
    pacingMilestones: { ahead: 'Fake ahead', onTime: 'Fake on time', behind: 'Fake behind' }, webxamCoverage: ['FAKE.1'],
    formUrl: 'https://docs.google.com/forms/d/e/FAKE-FORM-B20/viewform', formSpreadsheetId: 'FAKE-SHEET-B20', scoringType: 'mastery', importedAt: '2026-12-07T15:00:00.000Z',
};
// Full Edit's Activity Guide fields that live in B19's sections, not in the guide parts
const B19_HOMES = ['materials', 'sitePageUrl', 'pacingMilestones.ahead', 'pacingMilestones.onTime', 'pacingMilestones.behind', 'webxamCoverage'];

export function b20Tests({ real, p20Helpers }) {
    return [
        {
            name: 'beta B20 (i624) 1 the table is whole: every guide key of Template v6.10 section 12 and every field today\'s Full Edit Activity Guide edits has a home in the Student guide parts (or a B19 section), with a control on screen; ten folding parts, each a real disclosure; B19\'s Full Edit link is gone',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const ids = await seedFakeData(page);
                await page.evaluate(async ({ id, f }) => db.activities.update(id, f), { id: ids.activityId, f: B20_GUIDE });
                await b20Open(page, ids.activityId);
                const parts = await page.evaluate(() => [...document.querySelectorAll('#ae-root button[data-ae-part]')].map(b => [b.querySelector('.ae-part__name').textContent, b.getAttribute('aria-expanded'), b.tagName]));
                assert(JSON.stringify(parts.map(p => p[0])) === JSON.stringify(['Guide details', 'The brief', 'Goals', 'Tools and materials', 'Links and videos', 'Certifications', 'Get ready', 'Step-by-step instructions', 'Questions and submission', 'Portfolio and appendix']), 'parts: ' + JSON.stringify(parts));
                assert(parts.every(p => p[2] === 'BUTTON' && p[1] === 'false'), 'every part starts closed, as a button: ' + JSON.stringify(parts));
                assert(await page.evaluate(() => !document.querySelector('[data-ae="full-edit-guide"]') && !/Full Edit for now/.test(document.getElementById('ae-root').textContent)), 'B19\'s link is still there');
                // Every stored path Full Edit's Activity Guide edits (its own keep lists) has a home here or in B19's sections
                const homes = await page.evaluate(() => {
                    const ae = pages.assignmentEditor;
                    const mine = new Set(ae.GUIDE_PLAIN.map(p => p[1]).concat(ae.GUIDE_LISTS.map(l => l[1])));
                    return { mine: [...mine] };
                });
                homes.full = B20_RECORDED.b20_1_fullEditPaths;   // Full Edit's keep lists, recorded at 15b698c
                assert(homes.full.length === 35, 'the recorded Full Edit paths: ' + homes.full.length);
                for (const path of homes.full) assert(homes.mine.includes(path) || B19_HOMES.includes(path), 'no home for Full Edit field ' + path);
                // Template v6.10 section 12's keys (the fixture carries each): each in the guide parts, B19's sections or the re-import note
                const NOT_PARTS = { guideVersion: 'the re-import note (B20 part 2)', pacingMilestones: 'Checkpoints (B19)', webxamCoverage: 'Skills and standards (B19)', formUrl: 'Questions and submission', formSpreadsheetId: 'Questions and submission', scoringType: 'Grading setup (B19)', importedAt: 'the re-import note' };
                for (const key of Object.keys(B20_GUIDE)) {
                    if (NOT_PARTS[key]) continue;
                    assert(homes.mine.some(p => p === key || p.startsWith(key + '.')), 'guide key without a part: ' + key);
                }
                // A control on screen per field: open each part and find it
                const SEL = {
                    details: ['contractCode', 'unit', 'lesson', 'activityType', 'phase', 'scaffoldingLevel', 'classPeriods', 'studentGuideText'],
                    brief: ['briefClient', 'briefProblem', 'briefConstraints-0', 'briefDeliverables-0'],
                    goals: ['learningGoals-0', 'fusionGoals-0'], tools: ['requiredTools-0-name', 'requiredTools-0-quantity', 'requiredMaterials-0-name'],
                    links: ['resourceLinks-0-title', 'resourceLinks-0-url', 'slidesUrl'], certs: ['certificationsRequired-0-name', 'certificationsAvailable-0-name'],
                    getready: ['getReadyTime', 'getReadyTasks-0', 'getReadyRoleTasks'],
                    steps: ['instructionSteps-0-title', 'instructionSteps-0-time', 'instructionSteps-0-body', 'instructionSteps-0-roles-leader', 'instructionSteps-0-roles-recorder', 'instructionSteps-0-roles-materials', 'instructionSteps-0-roles-timekeeper'],
                    questions: ['conclusionQuestions-0', 'conclusionSubmissionMethod', 'assessmentQuestions-0-question', 'assessmentQuestions-0-optionA', 'assessmentQuestions-0-optionD', 'assessmentQuestions-0-correctAnswer', 'assessmentQuestions-0-explanation', 'assessmentQuestions-0-skill'],
                    portfolio: ['documentationChecklist-0', 'portfolioPrompts-0-title', 'portfolioPrompts-0-promptText', 'portfolioPrompts-0-linkedCheckpoint', 'appendixItems-0-title', 'appendixItems-0-content'],
                };
                for (const [part, list] of Object.entries(SEL)) {
                    await b20Part(page, part);
                    const open = await page.evaluate(() => [...document.querySelectorAll('#ae-root button[data-ae-part]')].filter(b => b.getAttribute('aria-expanded') === 'true').length);
                    assert(open === 1, part + ': ' + open + ' parts open');
                    for (const s of list) assert(await page.evaluate(id => { const el = document.getElementById(id); return !!el && !!document.querySelector(`label[for="${id}"]`); }, 'ae-g-' + s), `${part}: no labelled control ae-g-${s}`);
                    if (part === 'questions') for (const s of ['ae-f-formUrl', 'ae-f-formSpreadsheetId']) assert(await page.evaluate(id => !!document.getElementById(id), s), 'questions: no ' + s);
                }
                // The summaries are counted from the stored values
                const sums = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#ae-root [data-ae-sum]')].map(e => [e.dataset.aeSum, e.textContent])));
                const want = { details: '8 of 8 filled', brief: 'client, problem, 3 constraints, 2 deliverables', goals: '2 learning goals, 1 fusion goal', tools: '2 tools, 1 material', links: '2 links, slides',
                    certs: '2 required, 1 available', getready: '2 tasks, 10 min', steps: '3 steps over 2 days', questions: '3 questions, 1 form', portfolio: '1 prompt, 2 items, 1 checklist item' };
                assert(JSON.stringify(sums) === JSON.stringify(want), 'summaries: ' + JSON.stringify(sums));
                // A banner step shows its banner, has no time or roles, and no kind control anywhere
                await b20Part(page, 'steps');
                const heads = await page.evaluate(() => [...document.querySelectorAll('#ae-root [data-ae-glist="instructionSteps"] .ae-cp__num')].map(e => e.textContent));
                assert(JSON.stringify(heads) === JSON.stringify(['Step 1', 'Step 2: CHECKPOINT', 'Step 3', 'Step 4: END OF DAY', 'Step 5']), 'step heads: ' + JSON.stringify(heads));
                assert(await page.evaluate(() => !document.getElementById('ae-g-instructionSteps-1-time') && !document.querySelector('#ae-root [data-ae-gp="kind"]')), 'a banner step shows a time, or a kind control exists');
                assert(await page.evaluate(() => document.querySelectorAll('#ae-root .btn--primary').length) === 1, 'one primary (Save)');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B20 (i624) 2 save each field and read it back: every guide-part field changed once, Save, reload and a Drive round trip read each one back; the fields not changed are byte-identical; a single-string constraints becomes a one-item list; a banner step keeps its kind after an edit and a move; a step added is standard',
            fn: async ({ browser, base }) => {
                const T = p20Helpers;
                const A = await openApp(browser, base);
                const page = A.page;
                const ids = await seedFakeData(page);
                await T.cutover(page);
                await page.evaluate(async ({ id, f }) => db.activities.update(id, f), { id: ids.activityId, f: B20_GUIDE });
                const before = await page.evaluate(id => db.activities.get(id), ids.activityId);
                await b20Open(page, ids.activityId);
                // Every text control in every part gets a distinct new value; every select its last option
                const changed = [];
                for (const [part] of await page.evaluate(() => pages.assignmentEditor.GUIDE_PARTS)) {
                    await b20Part(page, part);
                    const els = await page.evaluate(() => [...document.querySelectorAll('#ae-part-body-' + pages.assignmentEditor._openPart + ' [data-ae-g]:is(input, textarea, select)')]
                        .map(e => ({ id: e.id, tag: e.tagName, g: e.dataset.aeG, gi: e.dataset.aeGi, gp: e.dataset.aeGp, opts: e.tagName === 'SELECT' ? [...e.options].map(o => o.value).filter(Boolean) : null, value: e.value })));
                    for (const e of els) {
                        if (e.g === 'contractCode') continue;   // asks first: changed below
                        let v;
                        if (e.tag === 'SELECT') { v = e.opts.find(o => o !== e.value); if (!v) continue; await page.selectOption('#' + e.id, v); }
                        else { v = (e.id.includes('url') || e.g === 'slidesUrl') ? 'https://example.test/' + e.id : 'Fake B20 ' + e.id; await page.fill('#' + e.id, v); }
                        changed.push({ ...e, v });
                    }
                }
                assert(changed.length >= 50, 'only ' + changed.length + ' fields changed');
                // The contract code: changing it asks first; Cancel saves nothing
                await b20Part(page, 'details');
                await page.fill('#ae-g-contractCode', 'FAKE-B20X');
                await page.evaluate(() => { window.__asked = []; window.confirm = m => { window.__asked.push(String(m)); return false; }; });
                await page.click('#ae-save');
                await page.waitForTimeout(300);
                assert(/Re-imports match on this code/.test((await page.evaluate(() => window.__asked))[0] || ''), 'the code change did not ask');
                assert(JSON.stringify(await page.evaluate(id => db.activities.get(id), ids.activityId)) === JSON.stringify(before), 'Cancel at the code question saved something');
                await page.evaluate(() => { window.confirm = () => true; });
                // Steps: edit the banner step's title (done above) and move it down; add one step
                await b20Part(page, 'steps');
                await page.click('#ae-root button[data-ae="g-down"][data-ae-g="instructionSteps"][data-ae-gi="1"]');
                await page.click('#ae-root button[data-ae="g-add"][data-ae-g="instructionSteps"]');
                await page.fill('#ae-g-instructionSteps-5-title', 'Fake added step');
                await b20Save(page);
                await page.reload({ waitUntil: 'load' });
                await page.waitForFunction(() => typeof db !== 'undefined' && db.isOpen && db.isOpen(), null, { timeout: 15000 });
                await page.waitForTimeout(800);
                // The expected row: the fixture with each change applied by hand (Full Edit's rules: plain text trimmed, lists as edited)
                const exp = JSON.parse(JSON.stringify(before));
                const PATH = { briefClient: 'contractBrief.clientName', briefProblem: 'contractBrief.problemStatement', briefConstraints: 'contractBrief.constraints', briefDeliverables: 'contractBrief.deliverables' };
                const set = (o, path, v) => { const k = path.split('.'); let x = o; for (const p of k.slice(0, -1)) x = x[p]; x[k[k.length - 1]] = v; };
                const get = (o, path) => path.split('.').reduce((x, p) => x[p], o);
                exp.contractCode = 'FAKE-B20X';
                for (const c of changed) {
                    if (c.g === 'formUrl' || c.g === 'formSpreadsheetId') continue;
                    const path = PATH[c.g] || c.g;
                    if (c.gi === undefined) { set(exp, path, c.v); continue; }
                    const list = get(exp, path);
                    const i = Number(c.gi);
                    if (!c.gp) list[i] = c.v;
                    else if (c.gp === 'name' && (path === 'certificationsRequired' || path === 'certificationsAvailable')) list[i] = typeof list[i] === 'object' ? { ...list[i], name: c.v, toolId: null } : c.v;
                    else if (c.gp.startsWith('roles.')) { list[i].roles = list[i].roles || {}; list[i].roles[c.gp.slice(6)] = c.v; }
                    else list[i][c.gp] = c.v;
                }
                const st = exp.instructionSteps;
                [st[1], st[2]] = [st[2], st[1]];
                st.push({ title: 'Fake added step', time: '', body: '', roles: { leader: '', recorder: '', materials: '', timekeeper: '' } });
                const check = async (pg, label) => {
                    const a = await pg.evaluate(id => db.activities.get(id), ids.activityId);
                    for (const key of Object.keys(exp)) {
                        if (key === 'updatedAt') continue;
                        assert(JSON.stringify(a[key]) === JSON.stringify(exp[key]), `${label}: ${key} = ${JSON.stringify(a[key])}, expected ${JSON.stringify(exp[key])}`);
                    }
                    assert(a.instructionSteps[2].kind === 'checkpoint' && a.instructionSteps[3].kind === 'endOfDay' && a.instructionSteps[5].kind === undefined, label + ': step kinds ' + JSON.stringify(a.instructionSteps.map(s => s.kind)));
                    const extra = Object.keys(a).filter(k => !(k in exp));
                    assert(extra.length === 0, label + ': new fields written: ' + extra.join(', '));
                };
                await check(page, 'after reload');
                const B = await openApp(browser, base);
                await T.asIPad(B.page);
                await T.reseed(B.page, await T.exportFile(page));
                await T.pull(B.page, await T.syncFile(page));
                await check(B.page, 'on the second device');
                // A stored single-string constraints becomes a one-item list on save (as Full Edit); untouched, it is left alone (a fresh app: the reload above locks with the PIN)
                const C = await openApp(browser, base);
                const cids = await seedFakeData(C.page);
                {
                const page = C.page, ids = cids;
                await page.evaluate(async id => { const a = await db.activities.get(id); a.contractBrief = { clientName: 'Fake', problemStatement: 'Fake p', constraints: 'Fake single constraint', deliverables: 'Fake single deliverable' }; await db.activities.put(a); }, ids.activityId);
                await b20Open(page, ids.activityId);
                await b20Part(page, 'details');
                await page.fill('#ae-g-unit', 'Fake unit only');
                await b20Save(page);
                assert(JSON.stringify((await page.evaluate(id => db.activities.get(id), ids.activityId)).contractBrief.constraints) === '"Fake single constraint"', 'an untouched brief was rewritten');
                await b20Part(page, 'brief');
                await page.fill('#ae-g-briefClient', 'Fake client 2');
                await b20Save(page);
                const brief = (await page.evaluate(id => db.activities.get(id), ids.activityId)).contractBrief;
                assert(JSON.stringify(brief) === JSON.stringify({ clientName: 'Fake client 2', problemStatement: 'Fake p', constraints: ['Fake single constraint'], deliverables: ['Fake single deliverable'] }), 'brief: ' + JSON.stringify(brief));
                }
                for (const X of [A, B, C]) assert(real(X.errors).length === 0, 'page errors: ' + real(X.errors).join(' | '));
                await A.context.close(); await B.context.close(); await C.context.close();
            }
        },
        {
            name: 'beta B20 (i624) 4 Preview as a student: the sheet shows what the Hub payload builder gives students for the same values (saved plus not saved), never a teacher-only field; it makes no request, no would-send record and no stored change; "Includes n changes not saved yet" counts right',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const ids = await seedFakeData(page);
                await page.evaluate(async ({ id, f }) => {
                    await db.activities.update(id, f);
                    const cp = (await db.checkpoints.where('activityId').equals(id).toArray())[0];
                    await db.checkpoints.update(cp.id, { lookFor: 'Fake LOOKFOR secret', sinceLastCheckpoint: ['Fake SINCE secret'], beforeNextCheckpoint: ['Fake BEFORE secret'], certificationDemos: ['Fake DEMO secret'] });
                }, { id: ids.activityId, f: B20_GUIDE });
                await b20Open(page, ids.activityId);
                // With nothing changed, the preview's fields equal the payload builder's for the saved row, less the teacher-only list
                const same = await page.evaluate(async id => {
                    const a = await db.activities.get(id);
                    const built = (await hubSync.buildPayload(a, '', {})).activities[0];
                    const mine = await pages.assignmentEditor.previewPayload();
                    const left = Object.keys(built).filter(k => !(k in mine));
                    const diff = Object.keys(mine).filter(k => k !== 'assessmentQuestions' && JSON.stringify(mine[k]) !== JSON.stringify(built[k]));
                    return { left: left.sort(), diff };
                }, ids.activityId);
                assert(JSON.stringify(same.left) === JSON.stringify(['certificationsAvailable', 'getReadyRoleTasks', 'scaffoldingLevel', 'scoringType', 'students']), 'left out: ' + JSON.stringify(same.left));
                assert(same.diff.length === 0, 'differs from the payload: ' + same.diff.join(', '));
                // One change not saved yet, then open the preview, watching the network, the would-send log and the store
                await b20Part(page, 'brief');
                await page.fill('#ae-g-briefClient', 'Fake Preview Client');
                const rowBefore = await page.evaluate(id => db.activities.get(id).then(a => JSON.stringify(a)), ids.activityId);
                const logBefore = await page.evaluate(() => (typeof betaSend !== 'undefined' && betaSend.readLog ? betaSend.readLog() : []).length);
                const reqs = [];
                page.on('request', r => { if (!/^(data|blob):/.test(r.url()) && !/\/(js|css|fonts|icons|vendor)\/|\.(png|svg|json|webmanifest)$|index\.html|\/$/.test(r.url())) reqs.push(r.url()); });
                await page.click('#ae-root button[data-ae="preview"]');
                await page.waitForSelector('#ae-preview-sheet');
                await page.waitForTimeout(300);
                const text = await page.evaluate(() => document.getElementById('ae-preview-sheet').textContent);
                assert(/Close to what students see\. The Student Hub draws the real page\./.test(text), 'the label line');
                assert(/Includes 1 change not saved yet/.test(text), 'unsaved line: ' + text.slice(0, 300));
                for (const v of ['Fake Preview Client', 'Fake problem 20', 'Fake constraint 3', 'Fake goal 2', 'Fake tool 2', 'Fake link 2', 'Fake Band Saw', 'Fake ready 2', 'Fake body 3', 'CHECKPOINT', 'END OF DAY', 'Fake conclusion 2?', 'Fake aq 1', 'Fake prompt text', 'Fake appendix content', 'Fake check 1', 'Fake overview 20'])
                    assert(text.includes(v), 'the preview lacks ' + v);
                for (const v of ['Fake Client 20', 'Moderate', 'Fake Laser', 'Fake role tasks 20', 'Fake Skill Tag', 'Fake ahead', 'FAKE.1', 'v7', 'LOOKFOR', 'SINCE secret', 'BEFORE secret', 'DEMO secret', 'Test Student', '@example'])
                    assert(!text.includes(v), 'the preview shows ' + v);
                assert(await page.evaluate(() => document.querySelectorAll('#ae-preview-sheet .btn--primary').length) === 0, 'a primary in the preview');
                assert(await page.evaluate(() => document.querySelectorAll('#ae-preview-sheet .step-packet__ticks').length) >= 1, 'the checkpoint step\'s list is not drawn as tick boxes');
                await page.click('#ae-preview-sheet [data-ae-sheet="close"]');
                assert(await page.evaluate(() => !document.getElementById('ae-preview-sheet')), 'Close did not close');
                assert(reqs.length === 0, 'requests: ' + reqs.join(' | '));
                assert(await page.evaluate(() => (typeof betaSend !== 'undefined' && betaSend.readLog ? betaSend.readLog() : []).length) === logBefore, 'a would-send record');
                assert(await page.evaluate(id => db.activities.get(id).then(a => JSON.stringify(a)), ids.activityId) === rowBefore, 'the preview changed the store');
                assert(await page.evaluate(() => pages.assignmentEditor.changeCount()) === 1, 'the preview changed the draft');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B20 (i624) 5 + Assignment: "+ Create Assignment" opens the one editor in create mode (Basics and dates); Save creates one assignment whose record equals today\'s Full Edit create for the same values, field by field, with one missing-work push each; Undo and leaving create nothing',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const ids = await seedFakeData(page);
                // Every create entry point, by script over the markup: one, "+ Create Assignment"
                const entries = await page.evaluate(() => [...document.querySelectorAll('[data-ae-create], [onclick*="openFullEdit(null"], [onclick*="showAddActivity"]')].map(e => e.id || e.textContent.trim()));
                assert(JSON.stringify(entries) === JSON.stringify(['activities-create']), 'create entry points: ' + JSON.stringify(entries));
                await page.evaluate(() => router.navigate('activities'));
                await page.waitForSelector('#activities-create');
                await page.click('#activities-create');
                await page.waitForFunction(() => pages.assignmentEditor._create && pages.assignmentEditor._ready === pages.assignmentEditor._token, null, { timeout: 8000 });
                assert(await page.evaluate(() => document.getElementById('ae-title').textContent === 'Create assignment' && document.querySelector('#ae-root .ae-nav__item[aria-current="true"]').dataset.aeSection === 'basics' && document.getElementById('ae-f-name').value === ''), 'create mode did not open at Basics with empty fields');
                const countBefore = await page.evaluate(() => db.activities.count());
                // Undo discards; leaving with a change asks, Cancel stays; nothing is created
                await page.fill('#ae-f-name', 'Fake Undo');
                await page.click('#ae-undo');
                assert(await page.evaluate(() => document.getElementById('ae-f-name').value) === '', 'Undo kept the name');
                await page.fill('#ae-f-name', 'Fake Leave');
                await page.evaluate(() => { window.__asked = []; window.confirm = m => { window.__asked.push(String(m)); return false; }; });
                await page.evaluate(() => router.navigate('activities'));
                await page.waitForTimeout(200);
                assert((await page.evaluate(() => window.__asked)).length === 1, 'leaving did not ask');
                assert(await page.evaluate(() => db.activities.count()) === countBefore, 'Undo or leaving created something');
                await page.evaluate(() => { window.confirm = () => true; });
                await page.click('#ae-undo');
                // The same values through the editor and through today's Full Edit create
                await page.evaluate(() => { window.__plans = 0; const p = behindList.pushMissingPlan; behindList.pushMissingPlan = function (...a) { window.__plans++; return p.apply(this, a); }; });
                const fill = { name: 'Fake Created', description: 'Fake created description', start: '2026-12-01', end: '2026-12-18' };
                await page.fill('#ae-f-name', fill.name + ' A');
                await page.fill('#ae-f-description', fill.description);
                await page.selectOption('#ae-f-classId', String(ids.classId));
                await page.fill('#ae-f-startDate', fill.start);
                await page.fill('#ae-f-endDate', fill.end);
                await page.evaluate(() => { window.__t5 = []; const t = ui.showToast; ui.showToast = function (m, ...a) { window.__t5.push(String(m)); return t.call(this, m, ...a); }; });
                await page.click('#ae-save');
                await page.waitForFunction(() => !document.getElementById('page-activity-detail').classList.contains('hidden'), null, { timeout: 8000 }).catch(async e => { throw new Error('create did not finish: ' + JSON.stringify(await page.evaluate(() => window.__t5)) + ' ' + real(errors).join(' | ')); });
                await page.waitForTimeout(300);
                const plansA = await page.evaluate(() => window.__plans);
                // Today's Full Edit create for the same values (name "Fake Created B"), recorded at 15b698c
                const rows = await page.evaluate(async () => (await db.activities.toArray()).filter(a => /^Fake Created /.test(a.name)));
                assert(rows.length === 1, 'created: ' + rows.length);
                const A = rows[0], B = B20_RECORDED.b20_5_created, plansB = B20_RECORDED.b20_5_plans;
                const skip = new Set(['id', 'name', 'createdAt', 'updatedAt', 'uid']);
                const val = (k, v) => k === 'classId' ? (v === ids.classId ? '<classId>' : v) : v;
                const keys = [...new Set([...Object.keys(A), ...Object.keys(B)])].filter(k => !skip.has(k)).sort();
                const diff = keys.filter(k => JSON.stringify(val(k, A[k])) !== JSON.stringify(B[k]));
                assert(diff.length === 0, 'the records differ in ' + diff.map(k => `${k}: ${JSON.stringify(A[k])} vs ${JSON.stringify(B[k])}`).join('; '));
                assert(plansA === 1 && plansB === 1, `missing-work pushes: editor ${plansA}, Full Edit ${plansB}`);
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B20 (i624) 6 re-import from the note: one changed field updates and status, dates, class, name, Form URL and responses sheet stay; a guide that removes or adds a checkpoint asks first and Cancel imports nothing; a guide for another code asks first and Cancel imports nothing; unsaved changes ask first; the note shows the import date and the version tag',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const ids = await seedFakeData(page);
                const G = { contractCode: 'FAKE-B20R', guideVersion: 'v7', unit: 'Fake Unit R1', contractBrief: { clientName: 'Fake R client', problemStatement: 'Fake R problem', constraints: [], deliverables: [] }, checkpoints: [{ number: 1, title: 'Fake R CP1' }, { number: 2, title: 'Fake R CP2' }] };
                const id = await page.evaluate(async ({ g, cls }) => {
                    router.navigate('settings');
                    document.getElementById('import-contract-json').value = JSON.stringify(g);
                    await pages.settings.importContractGuide('paste');
                    const a = (await db.activities.toArray()).find(x => x.contractCode === g.contractCode);
                    await db.activities.update(a.id, { name: 'Fake Renamed R', classId: cls, startDate: '2026-12-01', endDate: '2026-12-20', status: 'active', formUrl: 'https://docs.google.com/forms/d/e/FAKE-R/viewform', formSpreadsheetId: 'FAKE-SHEET-R' });
                    return a.id;
                }, { g: G, cls: ids.classId });
                await b20Open(page, id, 'basics');
                const note = await page.evaluate(() => document.getElementById('ae-reimport-note')?.textContent.replace(/\s+/g, ' ').trim());
                const day = await page.evaluate(id => db.activities.get(id).then(a => new Date(a.importedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })), id);
                assert(note && note.includes(`Imported from the contract guide on ${day}. Re-importing keeps your status and dates.`) && note.includes(`v7 · imported ${day} · not synced to students yet`), 'note: ' + note);
                const keep = await page.evaluate(id => db.activities.get(id).then(a => ({ status: a.status, startDate: a.startDate, endDate: a.endDate, classId: a.classId, name: a.name, formUrl: a.formUrl, formSpreadsheetId: a.formSpreadsheetId })), id);
                const paste = async g => {
                    await page.click('#ae-root button[data-ae="reimport"]');
                    await page.waitForSelector('#ae-reimport-sheet');
                    await page.fill('#ae-reimport-json', JSON.stringify(g));
                    const t0 = await page.evaluate(() => pages.assignmentEditor._token);
                    await page.click('#ae-reimport-sheet [data-ae-sheet="paste"]');
                    await page.waitForTimeout(1200);
                    return t0;
                };
                // One changed field
                await paste({ ...G, unit: 'Fake Unit R2' });
                const a1 = await page.evaluate(id => db.activities.get(id), id);
                assert(a1.unit === 'Fake Unit R2', 'unit not updated: ' + a1.unit);
                for (const [k, v] of Object.entries(keep)) assert(JSON.stringify(a1[k]) === JSON.stringify(v), `re-import changed ${k}: ${JSON.stringify(a1[k])}`);
                assert(await page.evaluate(() => pages.assignmentEditor._draft.g.unit) === 'Fake Unit R2', 'the editor did not reload from the store');
                await page.click('#ae-reimport-sheet [data-ae-sheet="close"]');
                // A guide that changes the checkpoints asks first (today's importer); Cancel imports nothing
                await page.evaluate(() => { window.__asked = []; window.confirm = m => { window.__asked.push(String(m)); return false; }; });
                const rowA = await page.evaluate(id => db.activities.get(id).then(a => JSON.stringify(a)), id);
                await paste({ ...G, unit: 'Fake Unit R3', checkpoints: [{ number: 1, title: 'Fake R CP1' }] });
                assert((await page.evaluate(() => window.__asked)).length >= 1, 'removing a checkpoint did not ask');
                assert(await page.evaluate(id => db.activities.get(id).then(a => JSON.stringify(a)), id) === rowA, 'Cancel imported something');
                await page.click('#ae-reimport-sheet [data-ae-sheet="close"]');
                // A guide that adds a checkpoint asks first too (task file test 6); Cancel imports nothing
                await page.evaluate(() => { window.__asked = []; });
                const cpsA = await page.evaluate(id => db.checkpoints.where('activityId').equals(id).count(), id);
                await paste({ ...G, unit: 'Fake Unit R4', checkpoints: [...G.checkpoints, { number: 3, title: 'Fake R CP3' }] });
                const askedAdd = await page.evaluate(() => window.__asked);
                assert(askedAdd.length >= 1 && /1 new checkpoint/.test(askedAdd[0]), 'adding a checkpoint did not ask: ' + JSON.stringify(askedAdd));
                assert(await page.evaluate(id => db.activities.get(id).then(a => JSON.stringify(a)), id) === rowA, 'Cancel (add) imported something');
                assert(await page.evaluate(id => db.checkpoints.where('activityId').equals(id).count(), id) === cpsA, 'Cancel (add) added a checkpoint');
                await page.click('#ae-reimport-sheet [data-ae-sheet="close"]');
                // A guide for another code asks first; Cancel imports nothing
                await page.evaluate(() => { window.__asked = []; });
                await paste({ ...G, contractCode: 'FAKE-OTHER' });
                assert(/This guide is for FAKE-OTHER, not this assignment\. It will update or create FAKE-OTHER\./.test((await page.evaluate(() => window.__asked))[0] || ''), 'other code: ' + JSON.stringify(await page.evaluate(() => window.__asked)));
                assert(await page.evaluate(() => db.activities.toArray().then(l => !l.some(a => a.contractCode === 'FAKE-OTHER'))), 'Cancel created the other code');
                await page.click('#ae-reimport-sheet [data-ae-sheet="close"]');
                // Unsaved changes ask first; Cancel twice imports nothing and keeps the change
                await page.fill('#ae-f-name', 'Fake Unsaved R');
                await page.evaluate(() => { window.__asked = []; });
                await paste({ ...G, unit: 'Fake Unit R4' });
                const asked = await page.evaluate(() => window.__asked);
                assert(/1 change not saved yet\. Save them before re-importing\?/.test(asked[0] || '') && /Discard your changes and re-import\?/.test(asked[1] || ''), 'unsaved: ' + JSON.stringify(asked));
                assert((await page.evaluate(id => db.activities.get(id), id)).unit === 'Fake Unit R2', 'imported with unsaved changes');
                assert(await page.evaluate(() => pages.assignmentEditor._draft.name) === 'Fake Unsaved R', 'the unsaved change was lost');
                await page.click('#ae-reimport-sheet [data-ae-sheet="close"]');
                // No note without a contract code
                await page.click('#ae-undo');
                await b20Open(page, ids.activityId, 'basics');
                assert(await page.evaluate(() => !document.getElementById('ae-reimport-note')), 'a note without a contract code');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B20 (i624) 7 retirement: no code or markup refers to Full Edit\'s page, the Quick Edit dialog, the old Create / Edit Activity dialog (#291), showAddActivity or showEditActivity; the card\'s Edit and the assignment page\'s Edit open the one editor at Basics and dates, "+ Create Assignment" in create mode; no Quick Edit or Full Edit button is left',
            fn: async ({ browser, base }) => {
                // Static: every app file (index.html, sw.js, js/**) by script
                const root = new URL('..', import.meta.url).pathname;
                const files = ['index.html', 'sw.js'];
                (function walk(dir) { for (const e of fs.readdirSync(root + dir, { withFileTypes: true })) { const rel = dir + '/' + e.name; if (e.isDirectory()) walk(rel); else if (e.name.endsWith('.js')) files.push(rel); } })('js');
                const GONE = [/page-activity-edit/, /modal-quick-edit/, /\bmodal-activity\b(?!-)/, /showAddActivity/, /showEditActivity/, /openFullEdit/, /showQuickEdit/, /hideQuickEdit/, /saveQuickEdit/,
                    /pages\.activityEdit\b/, /['"]activity-edit['"]/, /full-edit-guide/, /Full Edit for now/, /\bqe-(start|end)-date\b/, /\bfe-(name|description|class-id|start-date|end-date|form-url|form-spreadsheet|guide-version-tag)\b/];
                const hits = [];
                for (const f of files) {
                    const text = fs.readFileSync(root + f, 'utf8');
                    text.split('\n').forEach((line, i) => { for (const re of GONE) if (re.test(line)) hits.push(`${f}:${i + 1} ${re}`); });
                }
                assert(hits.length === 0, `${hits.length} reference(s) to a retired form: ` + hits.slice(0, 12).join(' | '));
                // In the app: each way in opens the one editor at the right section
                const { page, errors, context } = await openApp(browser, base);
                const ids = await seedFakeData(page);
                const at = () => page.evaluate(() => ({ shown: !document.getElementById('page-assignment-editor').classList.contains('hidden'), id: pages.assignmentEditor._id, create: !!pages.assignmentEditor._create,
                    section: (document.querySelector('#ae-root .ae-nav__item[aria-current="true"]') || { dataset: {} }).dataset.aeSection }));
                const ready = () => page.waitForFunction(() => pages.assignmentEditor._ready === pages.assignmentEditor._token && pages.assignmentEditor._ctx, null, { timeout: 8000 });
                await page.evaluate(() => { pages.activities.currentFilter = 'all'; router.navigate('activities'); });
                await page.waitForSelector(`button[data-ae-open="${ids.activityId}"]`, { timeout: 8000 });
                const old = async () => page.evaluate(() => [...document.querySelectorAll('button, a')].filter(b => b.getClientRects().length && /^(Quick Edit|Full Edit|Open Full Editor)/.test(b.textContent.trim())).map(b => b.textContent.trim()));
                const oldCard = await old();
                await page.click(`button[data-ae-open="${ids.activityId}"]`);
                await ready();
                const card = await at();
                await page.evaluate(id => pages.activityDetail.open(id), ids.activityId);
                await page.waitForSelector('#ad-open-editor', { state: 'visible', timeout: 8000 });
                const oldPage = await old();
                await page.click('#ad-open-editor');
                await ready();
                const fromPage = await at();
                await page.evaluate(() => router.navigate('activities'));
                await page.waitForSelector('#activities-create', { state: 'visible', timeout: 8000 });
                await page.click('#activities-create');
                await page.waitForFunction(() => pages.assignmentEditor._create && pages.assignmentEditor._ready === pages.assignmentEditor._token, null, { timeout: 8000 });
                const create = await at();
                assert(card.shown && card.id === ids.activityId && !card.create && card.section === 'basics', 'the card\'s Edit: ' + JSON.stringify(card));
                assert(fromPage.shown && fromPage.id === ids.activityId && !fromPage.create && fromPage.section === 'basics', 'the assignment page\'s Edit: ' + JSON.stringify(fromPage));
                assert(create.shown && create.create && create.section === 'basics', '"+ Create Assignment": ' + JSON.stringify(create));
                assert(oldCard.length === 0 && oldPage.length === 0, 'an old button is left: ' + JSON.stringify({ oldCard, oldPage }));
                assert(await page.evaluate(() => typeof pages.activityEdit === 'undefined' && typeof modals.showQuickEdit === 'undefined' && typeof modals.openFullEdit === 'undefined' && typeof modals.showAddActivity === 'undefined' && typeof modals.showEditActivity === 'undefined' && typeof modals.saveActivity === 'undefined'), 'an old form\'s code is still loaded');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B20 (i624) 9 the Hub payload is unchanged, without the i611 bug: an edit in a guide part gives the payload today\'s Full Edit gives for the same edit (full fixture); on the i611 fixture a guide-part edit changes only the edited field (no scoringType, no empty brief)',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const ids = await seedFakeData(page);
                await page.evaluate(async ({ id, f }) => db.activities.update(id, f), { id: ids.activityId, f: B20_GUIDE });
                const payload = id => page.evaluate(async id => { const p = (await hubSync.buildPayload(await db.activities.get(id), '', {})).activities[0]; delete p.name; delete p.title; delete p.students; return JSON.stringify(p); }, id);
                // (a) the editor: the second learning goal; today's Full Edit's payload for the same edit was recorded at 15b698c
                await b20Open(page, ids.activityId);
                await b20Part(page, 'goals');
                await page.fill('#ae-g-learningGoals-1', 'Fake goal edited');
                await b20Save(page);
                const pa = await page.evaluate(async id => { const row = await db.activities.get(id); const p = (await hubSync.buildPayload(row, '', {})).activities[0]; delete p.name; delete p.title; delete p.students;
                    let t = JSON.stringify(p); for (const [v, k] of [[row.startDate, '<start>'], [row.endDate, '<end>'], [getTodayString(), '<today>']]) if (v) t = t.split(v).join(k); return t; }, ids.activityId);
                const pb = B20_RECORDED.b20_9_payload;
                { const A = JSON.parse(pa), B = JSON.parse(pb); const d = Object.keys({ ...A, ...B }).filter(k => JSON.stringify(A[k]) !== JSON.stringify(B[k])); assert(d.length === 0, 'payloads differ in ' + d.map(k => k + ': ' + JSON.stringify(A[k]).slice(0, 200) + ' vs ' + JSON.stringify(B[k]).slice(0, 200)).join('; ')); }
                // (b) the i611 fixture: no scoringType, no brief; an edit to the unit in Guide details
                const i611 = await page.evaluate(async cls => {
                    const now = new Date().toISOString();
                    return db.activities.add({ name: 'Test i611', classId: cls, startDate: '2026-12-01', endDate: '2026-12-18', status: 'active', scoringType: '', createdAt: now, updatedAt: now });
                }, ids.classId);
                const before = JSON.parse(await payload(i611));
                await b20Open(page, i611);
                await b20Part(page, 'details');
                await page.fill('#ae-g-unit', 'Fake i611 unit');
                await b20Save(page);
                const after = JSON.parse(await payload(i611));
                const diff = Object.keys({ ...before, ...after }).filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
                assert(JSON.stringify(diff) === '["unit"]' && after.unit === 'Fake i611 unit', 'i611 payload differs in ' + JSON.stringify(diff));
                const row = await page.evaluate(id => db.activities.get(id), i611);
                assert(row.scoringType === '' && !('contractBrief' in row), 'the i611 row gained ' + JSON.stringify({ scoringType: row.scoringType, brief: row.contractBrief }));
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B20 (i624) 10 Privacy mode: no student name in the Student guide parts, the preview, the re-import sheet or create mode',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base, { localStorageInit: { 'dashboard-privacy-mode': 'on' } });
                const ids = await seedFakeData(page);
                const names = await page.evaluate(async ({ sids, id, f }) => {
                    await db.activities.update(id, f);
                    return (await db.students.bulkGet(sids)).flatMap(s => [s.firstName, s.lastName].filter(Boolean));
                }, { sids: ids.studentIds, id: ids.activityId, f: B20_GUIDE });
                const seen = [];
                const look = async label => { const t = await page.evaluate(() => document.body.innerText); for (const n of names) if (t.includes(n)) seen.push(label + ': ' + n); };
                await b20Open(page, ids.activityId);
                for (const [part] of await page.evaluate(() => pages.assignmentEditor.GUIDE_PARTS)) { await b20Part(page, part); await look(part); }
                await page.click('#ae-root button[data-ae="preview"]');
                await page.waitForSelector('#ae-preview-sheet');
                await look('preview');
                await page.click('#ae-preview-sheet [data-ae-sheet="close"]');
                await page.click('#ae-root button[data-ae="reimport"]');
                await page.waitForSelector('#ae-reimport-sheet');
                await look('re-import');
                await page.click('#ae-reimport-sheet [data-ae-sheet="close"]');
                await page.evaluate(() => pages.assignmentEditor.openCreate());
                await page.waitForFunction(() => pages.assignmentEditor._create && pages.assignmentEditor._ready === pages.assignmentEditor._token, null, { timeout: 8000 });
                for (const sec of ['basics', 'guide']) { await page.click(`#ae-root .ae-nav__item[data-ae-section="${sec}"]`); await look('create ' + sec); }
                assert(seen.length === 0, 'names shown: ' + seen.join(' | '));
                assert(await page.evaluate(() => !document.querySelector('#ae-root iframe, .ae-sheet iframe')), 'a frame');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            name: 'beta B20 (i624) 11 "Teacher only" labels: scaffolding level, certifications available, role tasks and each assessment question\'s skill tag show a visible "Teacher only" label in their accessible name; no student-facing field carries one',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openApp(browser, base);
                const ids = await seedFakeData(page);
                await page.evaluate(async ({ id, f }) => db.activities.update(id, f), { id: ids.activityId, f: B20_GUIDE });
                await b20Open(page, ids.activityId);
                const labelled = [];
                for (const [part] of await page.evaluate(() => pages.assignmentEditor.GUIDE_PARTS)) {
                    await b20Part(page, part);
                    labelled.push(...await page.evaluate(() => [...document.querySelectorAll('#ae-root .ae-teacher-only')].map(t => {
                        const lab = t.closest('label, h5');
                        const ctl = lab && lab.tagName === 'LABEL' ? document.getElementById(lab.htmlFor) : null;
                        const vis = t.getBoundingClientRect().width > 0 && getComputedStyle(t).visibility !== 'hidden';
                        return { field: ctl ? ctl.dataset.aeG + (ctl.dataset.aeGp ? '.' + ctl.dataset.aeGp : '') : (lab ? 'list:' + lab.closest('[data-ae-glist]').dataset.aeGlist : '?'), name: lab ? lab.textContent : '', vis };
                    })));
                }
                const fields = [...new Set(labelled.map(l => l.field))].sort();
                assert(JSON.stringify(fields) === JSON.stringify(['assessmentQuestions.skill', 'certificationsAvailable.name', 'getReadyRoleTasks', 'list:certificationsAvailable', 'scaffoldingLevel']), 'labelled: ' + JSON.stringify(fields));
                assert(labelled.every(l => l.vis && /Teacher only/.test(l.name)), 'a label is hidden or not in the name: ' + JSON.stringify(labelled));
                // The accessible name (label text) of the skill tag carries both words
                await b20Part(page, 'questions');
                assert(await page.evaluate(() => { const el = document.getElementById('ae-g-assessmentQuestions-0-skill'); return el && /Skill \(optional\)/.test(el.labels[0].textContent) && /Teacher only/.test(el.labels[0].textContent); }), 'the skill tag label');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
        {
            // B20 fixes v2, fix 2: in create mode the Classroom part reads the editor draft's start date (as in edit mode)
            name: 'beta B20 (i624) 12 create mode\'s Classroom "On start date": a create-mode Save makes one would-send Classroom create whose scheduled time is 6:00 AM on the start date typed in Basics and dates',
            fn: async ({ browser, base }) => {
                // The beta's address: sending is off in every run, so the create ends in a would-send record
                const ls = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' };
                const { page, errors, stub, context } = await openApp(browser, base.replace('/shopflow/', '/shopflow-beta/'), { localStorageInit: ls, clockTime: '2026-12-10T09:00:00-05:00' });
                const ids = await seedFakeData(page);
                await page.evaluate(() => router.navigate('activities'));
                await page.waitForSelector('#activities-create');
                await page.click('#activities-create');
                await page.waitForFunction(() => pages.assignmentEditor._create && pages.assignmentEditor._ready === pages.assignmentEditor._token, null, { timeout: 8000 });
                await page.fill('#ae-f-name', 'Fake Start Date Create');
                await page.fill('#ae-f-description', 'Fake description 12');
                await page.selectOption('#ae-f-classId', String(ids.classId));
                await page.fill('#ae-f-startDate', '2026-12-16');
                await page.fill('#ae-f-endDate', '2026-12-18');
                await page.click('#ae-root .ae-nav__item[data-ae-section="classroom"]');
                await page.waitForFunction(() => document.querySelector('#ae-root #fe-classroom-course') && assignmentShared._formFor && assignmentShared._formFor.mode === 'create', null, { timeout: 8000 });
                const pending = await page.evaluate(async () => {
                    const course = document.getElementById('fe-classroom-course');
                    course.innerHTML = '<option value="FAKE-COURSE-12">Fake course 12</option>';
                    course.value = 'FAKE-COURSE-12';
                    document.querySelectorAll('input[name="fe-publish-mode"]').forEach(r => { r.checked = r.value === 'ON_START_DATE'; });
                    state._classroomPendingCreate = {};
                    await assignmentShared.createCoursework();
                    const p = state._classroomPendingCreate['FAKE-COURSE-12'] || {};
                    return { publishState: p.publishState, scheduledTime: p.scheduledTime };
                });
                // 6:00 AM on Wed Dec 16 on this run's clock (New York or Tokyo), worked out without the app's helper
                const expected = await page.evaluate(() => new Date(2026, 11, 16, 6, 0, 0).toISOString());
                assert(pending.publishState === 'SCHEDULED' && pending.scheduledTime === expected, `Create in Classroom read no start date: ${JSON.stringify(pending)}, expected SCHEDULED at ${expected}`);
                await page.evaluate(() => appStorage.local.removeItem('beta-would-send-log'));
                await page.click('#ae-save');
                await page.waitForFunction(() => !document.getElementById('page-activity-detail').classList.contains('hidden'), null, { timeout: 8000 });
                await page.waitForTimeout(300);
                const creates = await page.evaluate(() => betaSend.readLog().filter(r => r.action === 'create_classroom_coursework').map(r => JSON.parse(r.content)));
                assert(creates.length === 1, 'would-send Classroom creates: ' + creates.length);
                assert(creates[0].publishState === 'SCHEDULED' && creates[0].scheduledTime === expected && creates[0].courseId === 'FAKE-COURSE-12' && creates[0].title === 'Fake Start Date Create', 'the would-send create: ' + JSON.stringify(creates[0]));
                assert(stub.callsFor('create_classroom_coursework').length === 0, 'a Classroom create left the app');
                assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                await context.close();
            }
        },
    ];
}
