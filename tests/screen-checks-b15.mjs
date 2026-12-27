// ============================================
// Screen checks for Beta B15 (i619): the course page (C4 Overview, F1 Students, F2 Teams, F3 Assignments, the Skills
// tab's interim), its menus and sheets, the shop-wide Students page, the team page, the team builder, the roster
// import preview and the empty states, each with Privacy mode off and on, at the iPad's two sizes (1180x820,
// 820x1180) and the PC's (1920x1080). Sample data only (b15Seed from tests/smoke.mjs: invented names,
// @example.test), clock pinned to Wed 16 Dec 2026, 10:00 AM New York. The same measures as
// tests/screen-checks-b22.mjs: tap targets under 44 px, text contrast, sideways scroll, page errors, names in
// Privacy mode, the primaries shown.
// Run: node tests/screen-checks-b15.mjs [<screenshot folder>]
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { launch, startSites, openApp, seedFakeData, ROOT } from './harness.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const VIEWS = ['course-overview', 'course-overview-p3', 'course-students', 'course-teams', 'course-build-menu', 'course-assignments', 'course-assignment-more',
    'course-skills', 'course-guide-sheet', 'shopwide-students', 'shopwide-more', 'team-page', 'team-builder', 'roster-preview',
    'empty-students', 'empty-teams', 'empty-assignments'];
// The seed is the smoke suite's own (b22Seed, then b15Seed), read from tests/smoke.mjs so the two never drift
const smoke = fs.readFileSync(path.join(ROOT, 'tests', 'smoke.mjs'), 'utf8');
const fnSrc = name => { const i = smoke.indexOf('async function ' + name + '('); return smoke.slice(i, smoke.indexOf('\n}\n', i) + 2); };
// eslint-disable-next-line no-eval
const b22Seed = eval('(' + fnSrc('b22Seed') + ')');
// eslint-disable-next-line no-eval
const b15Seed = eval('(' + fnSrc('b15Seed').replace('await b22Seed(page)', 'await b22SeedRef(page)') + ')');
const b22SeedRef = b22Seed;
async function seed(page) {
    const ids = await b15Seed(page);
    ids.empty = await page.evaluate(async () => {
        const e = await db.classes.add({ name: 'Engineering 4', periods: [6], createdAt: new Date().toISOString() });
        const m = (await db.settings.get('period-year-map')).value; m[6] = e; await db.settings.put({ key: 'period-year-map', value: m });
        return e;
    });
    return ids;
}

const site = await startSites({ '/shopflow-beta/': { dir: ROOT, build: 'beta' } });
const browser = await launch();
const totals = { small: 0, contrast: 0, sideways: 0, errors: 0, views: 0, unnamed: 0 };
for (const [label, width, height] of SIZES) {
    const { page, context, errors, logs } = await openApp(browser, site.betaBase, { clockTime: '2026-12-16T10:00:00-05:00', timezoneId: 'America/New_York', localStorageInit: { 'automations-enabled': 'false', webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' } });
    await page.setViewportSize({ width, height });
    const ids = await seed(page);
    for (const priv of [false, true]) for (const v of VIEWS) {
        await page.evaluate(async ({ v, priv, ids }) => {
            ['modal-team', 'modal-team-builder', 'modal-roster-import', 'modal-course-guide', 'modal-student'].forEach(id => { const m = document.getElementById(id); if (m && !m.classList.contains('hidden')) ui.hideModal(id); });
            if (privacyMode.isOn() !== priv) privacyMode.set(priv);
            const open = (id, tab, period) => pages.course.open(id, { tab, period });
            const click = sel => { const b = document.querySelector(sel); if (b) b.click(); };
            if (v === 'course-overview') await open(ids.classId, 'overview', 'all');
            if (v === 'course-overview-p3') await open(ids.classId, 'overview', '3');
            if (v === 'course-students') await open(ids.classId, 'students', 'all');
            if (v === 'course-teams') await open(ids.classId, 'teams', 'all');
            if (v === 'course-build-menu') { await open(ids.classId, 'teams', '1'); click('#course-build-teams'); }
            if (v === 'course-assignments') await open(ids.classId, 'assignments', 'all');
            if (v === 'course-assignment-more') { await open(ids.classId, 'assignments', 'all'); click(`#course-assignments [data-activity-id="${ids.gear}"] .course-more`); }
            if (v === 'course-skills') await open(ids.classId, 'skills', 'all');
            if (v === 'course-guide-sheet') { await open(ids.classId, 'assignments', 'all'); click('#course-import-guide'); }
            if (v === 'shopwide-students') { router.navigate('students'); await pages.students.setFilter('all'); }
            if (v === 'shopwide-more') { router.navigate('students'); await pages.students.setFilter('all'); await new Promise(r => setTimeout(r, 300)); click('#students-grid .student-row__more'); }
            if (v === 'team-page') { router.navigate('team-detail', ids.teamId); }
            if (v === 'team-builder') { await open(ids.classId, 'teams', '1'); await pages.course.suggestTeams('1'); }
            if (v === 'roster-preview') {
                await open(ids.classId, 'students', 'all');
                const parsed = pages.students._rosterRows('First Name,Last Name,Anonymous ID,Class,Period,Email,Wildcat Teacher\nNew,Person,,Test Engineering 1,3,new.person@example.test,Teacher\n');
                const plan = pages.students._rosterPlanFor(parsed.rows, await pages.students._rosterData());
                pages.students.showRosterPreview(plan, parsed.teacherEmailColumn);
            }
            if (v === 'empty-students') await open(ids.empty, 'students', 'all');
            if (v === 'empty-teams') await open(ids.empty, 'teams', 'all');
            if (v === 'empty-assignments') await open(ids.empty, 'assignments', 'all');
        }, { v, priv, ids });
        await page.waitForTimeout(500);
        const r = await page.evaluate(() => {
            const vis = el => { const rs = el.getClientRects(); if (!rs.length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0; };
            const inView = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
            const open = document.querySelector('.modal-backdrop:not(.hidden)');
            const scope = open || document.querySelector('.page:not(.hidden)');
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
            const names = /Ada|Tester|Liam|O'Brien|Maya|Sample|Noah|Fixture|Zed|Example\b/.test(scope.innerText + [...scope.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label')).join(' '));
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
