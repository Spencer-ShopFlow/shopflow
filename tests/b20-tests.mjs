// ============================================
// Beta B20 (i624): the one editor, part 2 (board G4): the Student guide's folding parts.
// Invented data only (seedFakeData's "Test ..." rows, "Fake ..." values). Spread into smoke.mjs's list:
// ...b20Tests({ real, p20Helpers })
// ============================================
import { openApp, seedFakeData, assert } from './harness.mjs';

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
                    const ae = pages.assignmentEditor, fe = pages.activityEdit;
                    const mine = new Set(ae.GUIDE_PLAIN.map(p => p[1]).concat(ae.GUIDE_LISTS.map(l => l[1])));
                    return { full: fe.KEEP_PLAIN.map(p => p[0]).concat(fe.KEEP_LISTS.map(l => l[0])), mine: [...mine] };
                });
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
    ];
}
