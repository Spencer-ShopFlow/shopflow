// ============================================
// Screen checks for Beta B17 (i621): the student page (boards D2-D7, and B11's Alerts tab as left), its Edit sheet
// and the progress report's print view, each with Privacy mode off and on, at the iPad's two sizes (1180x820,
// 820x1180) and the PC's (1920x1080). Sample data only (invented names, @example.test), clock pinned to
// Wed 16 Dec 2026, 10:00 AM New York. The same measures as tests/screen-checks-b22.mjs: tap targets under 44 px,
// text contrast, sideways scroll, unnamed controls, page errors, names in Privacy mode, primaries per screen.
// Run: node tests/screen-checks-b17.mjs [<screenshot folder>]
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { launch, startSites, openApp, seedFakeData, ROOT } from './harness.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const VIEWS = ['alerts', 'overview', 'assignments', 'attendance', 'skills', 'standards', 'notes', 'edit-sheet', 'print-view', 'empty-overview', 'empty-notes', 'skills-history'];

async function seed(page) {
    const ids = await seedFakeData(page);
    const more = await page.evaluate(async ({ classId, activityId, s, cps }) => {
        const now = new Date().toISOString();
        const [ada] = s;
        const year = await getActiveSchoolYear();
        const prior = (y => { const m = /^(\d{4})-(\d{4})$/.exec(y || ''); return m ? `${+m[1] - 1}-${+m[2] - 1}` : '2025-2026'; })(year);
        await db.students.update(ada, { wildcatTeacher: 'Ms. Fake Teacher', wildcatTeacherEmail: 'fake.teacher@example.test' });
        const e3 = await db.classes.add({ name: 'Fake Engineering 3', periods: [3], createdAt: now });
        await db.enrollments.add({ studentId: ada, period: '3', schoolYear: year, classId: e3, endedOn: '2026-12-01', createdAt: now });
        await db.enrollments.add({ studentId: ada, period: '5', schoolYear: prior, classId: e3, createdAt: now });
        await db.settings.put({ key: 'non-instructional-days', value: [{ date: '2026-12-09', type: 'holiday', name: 'Fake day off' }] });
        // skills and the engine
        const measuring = await db.skills.add({ name: 'Fake Measuring', category: 'Fabrication', createdAt: now });
        const teamwork = await db.skills.add({ name: 'Fake Teamwork', category: 'Professional', createdAt: now });
        await db.activities.update(activityId, { startDate: '2026-12-07', endDate: '2026-12-18', skillsAssessed: [{ skillId: measuring }, { skillId: teamwork }] });
        await setClassMasteryMode(classId, 'weighted-average');
        await db.skillObservations.add({ studentId: ada, skillId: measuring, activityId, rating: 'Developing', evidenceType: 'checkpoint_conversation', observedAt: '2026-12-08T15:00:00.000Z', createdAt: '2026-12-08T15:00:00.000Z' });
        await db.skillObservations.add({ studentId: ada, skillId: measuring, activityId, rating: 'Proficient', evidenceType: 'checkpoint_conversation', observedAt: '2026-12-11T15:00:00.000Z', createdAt: '2026-12-11T15:00:00.000Z' });
        await db.skillObservations.add({ studentId: ada, skillId: teamwork, activityId, rating: 'Proficient', evidenceType: 'professional-practice', observedAt: '2026-12-15T15:00:00.000Z', createdAt: '2026-12-15T15:00:00.000Z' });
        // checkpoints
        const [cp1] = cps;
        await db.checkpoints.update(cp1, { suggestedDate: '2026-12-10' });
        const cp2 = await db.checkpoints.add({ activityId, number: 2, title: 'Fake CP two', suggestedDate: '2026-12-14', createdAt: now });
        const saw = await db.inventory.add({ name: 'Fake Saw', category: 'tools', quantity: 1, threshold: 0, createdAt: now });
        const calipers = await db.inventory.add({ name: 'Fake Calipers', category: 'tools', quantity: 1, threshold: 0, createdAt: now });
        const cp3 = await db.checkpoints.add({ activityId, number: 3, title: 'Fake CP three', suggestedDate: '2026-12-17', certificationDemos: [saw], createdAt: now });
        await db.checkpointCompletions.add({ checkpointId: cp1, studentId: ada, completed: true, completedAt: '2026-12-11T15:00:00.000Z', timing: 'onTime', createdAt: now });
        await db.certifications.add({ studentId: ada, toolId: calipers, certifiedAt: '2026-12-02T17:00:00.000Z' });
        // two more assignments
        const past = await db.activities.add({ name: 'Fake Past Lab', classId, startDate: '2026-12-01', endDate: '2026-12-08', status: 'active', scoringType: 'complete-incomplete', createdAt: now });
        const done = await db.activities.add({ name: 'Fake Done Lab', classId, startDate: '2026-11-23', endDate: '2026-12-04', status: 'active', scoringType: 'complete-incomplete', createdAt: now });
        const pcp = await db.checkpoints.add({ activityId: done, number: 1, title: 'Fake done CP', suggestedDate: '2026-12-03', createdAt: now });
        await db.checkpointCompletions.add({ checkpointId: pcp, studentId: ada, completed: true, completedAt: '2026-12-04T15:00:00.000Z', timing: 'behind', createdAt: now });
        await db.submissions.add({ studentId: ada, activityId: done, status: 'graded', gradedAt: '2026-12-05T15:00:00.000Z', createdAt: now });
        await db.notes.add({ entityType: 'feedback-log', entityId: ada, activityId: done, content: 'Fake feedback sent for Fake Done Lab', activityName: 'Fake Done Lab', createdAt: '2026-12-05T16:00:00.000Z' });
        // standards
        const st1 = await db.standards.add({ code: 'ST-1', name: 'Fake standard one', createdAt: now });
        const st2 = await db.standards.add({ code: 'ST-2', name: 'Fake standard two', createdAt: now });
        const st3 = await db.standards.add({ code: 'ST-3', name: 'Fake standard three', createdAt: now });
        const lone = await db.activities.add({ name: 'Fake Later Lab', classId, startDate: '2027-01-04', endDate: '2027-01-15', status: 'active', scoringType: 'complete-incomplete', createdAt: now });
        await db.checkpoints.add({ activityId: lone, number: 1, title: 'Fake later CP', suggestedDate: '2026-12-17', createdAt: now });
        await db.activityStandards.add({ activityId, standardId: st1, createdAt: now });
        await db.activityStandards.add({ activityId: done, standardId: st2, createdAt: now });
        await db.activityStandards.add({ activityId: lone, standardId: st3, createdAt: now });
        // attendance (period 1) and Wildcat
        const att = (date, status, period = '1') => db.attendance.add({ studentId: String(ada), date, period, status, createdAt: now });
        await att('2026-12-16', 'present'); await att('2026-12-15', 'late'); await att('2026-12-14', 'absent');
        await att('2026-12-11', 'present'); await att('2026-12-10', 'absent');
        await att('2026-12-08', 'present', 'wildcat'); await att('2026-12-02', 'absent', 'wildcat');
        // notes of every kind
        await db.notes.add({ entityType: 'student', entityId: ada, content: 'Fake note: brought the calipers back', createdAt: '2026-12-12T15:00:00.000Z' });
        await db.notes.add({ entityType: 'checkpoint-observation', entityId: ada, content: 'Fake checkpoint note', activityId, checkpointId: cp1, createdAt: '2026-12-11T15:00:00.000Z' });
        await db.notes.add({ entityType: 'email-log', entityId: ada, content: 'Absence notification sent for 2026-12-14 (Period 1). Missed: Fake CP two', createdAt: '2026-12-14T20:00:00.000Z' });
        const contact = await db.notes.add({ entityType: 'student', entityId: ada, noteType: 'contact', contactWho: 'Family', contactHow: 'Phone', contactOn: '2026-12-15', followUpOn: '2026-12-17', followUpDoneAt: null, content: 'Fake contact: called home', createdAt: '2026-12-15T21:00:00.000Z' });
        await db.tasks.add({ description: 'Follow up: fake', dueDate: '2026-12-17', linkedEntityType: 'student', linkedEntityId: ada, completed: true, status: 'completed', completedAt: '2026-12-16T14:00:00.000Z', priority: 'medium', type: 'manual', subtype: 'contact-followup', contactNoteId: contact, createdAt: now });
        return { measuring, teamwork, cp2, cp3 };
    }, { classId: ids.classId, activityId: ids.activityId, s: ids.studentIds, cps: ids.checkpointIds });
    return { ...ids, ...more };
}

const site = await startSites({ '/shopflow-beta/': { dir: ROOT, build: 'beta' } });
const browser = await launch();
const totals = { small: 0, contrast: 0, sideways: 0, errors: 0, views: 0, unnamed: 0 };
for (const [label, width, height] of SIZES) {
    const { page, context, errors, logs } = await openApp(browser, site.betaBase, { clockTime: '2026-12-16T10:00:00-05:00', timezoneId: 'America/New_York', localStorageInit: { 'automations-enabled': 'false' } });
    await page.setViewportSize({ width, height });
    const ids = await seed(page);
    const empty = await page.evaluate(async c => db.students.add({ firstName: 'Fake', lastName: 'Empty', classId: c, status: 'active', anonId: 'STU-TEST-9', createdAt: new Date().toISOString() }), ids.classId + 1000);
    // fix round: a student whose class is not skills-graded, with a stored level and two ratings (today's Ratings history on D5)
    const hist = await page.evaluate(async () => {
        const now = new Date().toISOString();
        const c = await db.classes.add({ name: 'Fake Shop Elective', periods: [6], createdAt: now });
        const st = await db.students.add({ firstName: 'Fake', lastName: 'History', classId: c, status: 'active', anonId: 'STU-TEST-8', createdAt: now });
        const k = await db.skills.add({ name: 'Fake Soldering', category: 'Fabrication', createdAt: now });
        await db.skillLevels.add({ studentId: st, skillId: k, level: 'Developing', createdAt: now });
        await db.skillObservations.add({ studentId: st, skillId: k, rating: 'Beginning', evidenceType: 'checkpoint_conversation', createdAt: '2026-12-01T15:00:00.000Z' });
        await db.skillObservations.add({ studentId: st, skillId: k, rating: 'Developing', evidenceType: 'checkpoint_conversation', createdAt: '2026-12-08T15:00:00.000Z' });
        return st;
    });
    for (const priv of [false, true]) for (const v of VIEWS) {
        await page.evaluate(async ({ v, priv, s, empty, hist }) => {
            ['modal-student'].forEach(id => ui.hideModal(id));
            const pr = document.getElementById('progress-report-screen'); if (pr && typeof progressReport !== 'undefined' && progressReport.close) progressReport.close();
            if (privacyMode.isOn() !== priv) privacyMode.set(priv);
            const open = async (id, tab) => { router.navigate('student-detail', id); await new Promise(r => setTimeout(r, 500)); pages.studentDetail.setTab(tab); await new Promise(r => setTimeout(r, 400)); };
            if (['alerts', 'overview', 'assignments', 'attendance', 'skills', 'standards', 'notes'].includes(v)) await open(s, v);
            if (v === 'edit-sheet') { await open(s, 'overview'); document.getElementById('student-edit').click(); }
            if (v === 'print-view') { await open(s, 'overview'); document.getElementById('student-print-progress').click(); }
            if (v === 'empty-overview') await open(empty, 'overview');
            if (v === 'empty-notes') await open(empty, 'notes');
            if (v === 'skills-history') await open(hist, 'skills');
        }, { v, priv, s: ids.studentIds[0], empty, hist });
        await page.waitForTimeout(700);
        const r = await page.evaluate(() => {
            const vis = el => { const rs = el.getClientRects(); if (!rs.length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0; };
            const inView = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
            const open = document.querySelector('.modal-backdrop:not(.hidden)');
            const scope = open || document.getElementById('progress-report-screen') && document.getElementById('progress-report-screen').offsetParent !== null && document.getElementById('progress-report-screen') || document.querySelector('.page:not(.hidden)');
            const sel = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], summary, label[for], [onclick]';
            const small = [], unnamed = [];
            for (const el of scope.querySelectorAll(sel)) {
                if (!vis(el) || !inView(el) || el.closest('.modal-backdrop.hidden, [hidden]')) continue;
                if (el.matches('label[for]') && !el.matches('button, [role], [onclick]')) continue;
                let b = el.getBoundingClientRect();
                if (el.matches('input[type=checkbox], input[type=radio]')) { const l = el.closest('label') || (el.id && document.querySelector(`label[for="${el.id}"]`)); if (l) b = l.getBoundingClientRect(); }
                const name = (el.getAttribute('aria-label') || el.textContent || el.value || (el.labels && el.labels[0] && el.labels[0].textContent) || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ');
                if (!name && !(el.labels && el.labels.length)) unnamed.push(el.id || el.tagName);
                if (b.width < 44 || b.height < 44) small.push(`${name.slice(0, 30) || el.tagName} ${Math.round(b.width)}x${Math.round(b.height)}`);
            }
            const rgb = c => { const m = c.match(/[\d.]+/g); return m ? m.map(Number) : [0, 0, 0, 0]; };
            const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
            const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if ((c[3] === undefined ? 1 : c[3]) > 0.5) return c; } return rgb(getComputedStyle(document.body).backgroundColor); };
            const low = [];
            for (const el of scope.querySelectorAll('*')) {
                if (!vis(el) || !inView(el) || el.closest('svg')) continue;
                if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
                const cs = getComputedStyle(el);
                const fg = rgb(cs.color), bg = bgOf(el);
                const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
                const ratio = (a + 0.05) / (b + 0.05);
                const size = parseFloat(cs.fontSize), bold = parseInt(cs.fontWeight, 10) >= 700;
                const need = (size >= 24 || (size >= 18.66 && bold)) ? 3 : 4.5;
                if (ratio < need && !(el.disabled || el.closest('[disabled]'))) low.push(`${el.textContent.trim().slice(0, 30)} ${ratio.toFixed(2)}`);
            }
            const se = document.scrollingElement;
            const names = /Ada|Tester|Liam|O'Brien|Maya|Sample|Noah|Fixture/.test(scope.innerText + [...scope.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label')).join(' '));
            const primaries = [...scope.querySelectorAll('.btn--primary')].filter(vis).map(b => b.textContent.trim());
            return { small, unnamed, low, sideways: se.scrollWidth > se.clientWidth, names, primaries };
        });
        const name = `${v}${priv ? '-privacy' : ''}`;
        console.log(JSON.stringify({ size: label, view: name, small: r.small, contrast: r.low.length, lowSample: r.low.slice(0, 4), sideways: r.sideways, unnamed: r.unnamed, namesInPrivacy: priv && r.names, primaries: r.primaries }));
        totals.small += r.small.length; totals.contrast += r.low.length; totals.sideways += r.sideways ? 1 : 0; totals.unnamed += r.unnamed.length; totals.views++;
        if (priv && r.names) totals.names = (totals.names || 0) + 1;
        if (shots) await page.screenshot({ path: path.join(shots, `${label}_${name}.png`), fullPage: false });
    }
    const consoleErrors = logs.filter(l => /^error: /.test(l) && !/Failed to load resource|ERR_|favicon/.test(l));
    totals.errors += errors.length + consoleErrors.length;
    if (errors.length || consoleErrors.length) console.log('ERRORS ' + label + ': ' + [...errors, ...consoleErrors].join(' | '));
    await context.close();
}
await browser.close(); site.server.close();
console.log('TOTALS ' + JSON.stringify(totals));
