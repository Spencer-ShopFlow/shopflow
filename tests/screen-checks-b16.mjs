// ============================================
// Screen checks for Beta B16 (i620): the course page's Skills tab (board F4), at rest, with All open skills, scrolled
// fully right and fully down (32 students x 20 skills), a cell's sheet, Show workings, Bulk update, the two export
// sheets, the empty states and skills grading off, each with Privacy mode off and on, at the iPad's two sizes
// (1180x820, 820x1180) and the PC's (1920x1080). Sample data only (b16Seed and b16Big from tests/smoke.mjs:
// invented names, @example.test), clock pinned to Wed 16 Dec 2026, 10:00 AM New York. The same measures as
// tests/screen-checks-b15.mjs: tap targets under 44 px, text contrast, sideways scroll, page errors, names in
// Privacy mode, the primaries shown; plus the B / D / P / A choices at 52 px.
// Run: node tests/screen-checks-b16.mjs [<screenshot folder>]
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { launch, startSites, openApp, seedFakeData, ROOT } from './harness.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const VIEWS = ['skills-unit', 'skills-open', 'skills-scrolled-right', 'skills-scrolled-down', 'cell-sheet', 'cell-workings',
    'bulk-update', 'progressbook-export', 'ratings-export', 'empty-students', 'empty-skills', 'grading-off'];
// The seeds are the smoke suite's own, read from tests/smoke.mjs so the two never drift
const smoke = fs.readFileSync(path.join(ROOT, 'tests', 'smoke.mjs'), 'utf8');
const fnSrc = name => { const i = smoke.indexOf('async function ' + name + '('); return smoke.slice(i, smoke.indexOf('\n}\n', i) + 2); };
// eslint-disable-next-line no-eval
const b22Seed = eval('(' + fnSrc('b22Seed') + ')');
// eslint-disable-next-line no-eval
const b15Seed = eval('(' + fnSrc('b15Seed') + ')');
// eslint-disable-next-line no-eval
const b16Seed = eval('(' + fnSrc('b16Seed') + ')');
// eslint-disable-next-line no-eval
const b16Big = eval('(' + fnSrc('b16Big') + ')');
async function seed(page) {
    const ids = await b16Seed(page);
    await b16Big(page, ids);
    // Engineering 3 (period 2) has no students; Engineering 4 (period 6) has one and an assignment that rates nothing; Engineering 5 has skills grading off
    ids.e4 = await page.evaluate(async () => {
        const now = new Date().toISOString();
        const e = await db.classes.add({ name: 'Engineering 4', periods: [6], createdAt: now });
        const m = (await db.settings.get('period-year-map')).value; m[6] = e; await db.settings.put({ key: 'period-year-map', value: m });
        const s = await db.students.add({ firstName: 'Fake', lastName: 'Lone', name: 'Fake Lone', email: 'lone@example.test', classId: e, status: 'active', anonId: 'STU-TEST-9', createdAt: now });
        await db.enrollments.add({ studentId: s, period: '6', schoolYear: await getActiveSchoolYear(), createdAt: now });
        await db.activities.add({ name: 'Fake Kickoff', classId: e, startDate: '2026-12-14', endDate: '2026-12-18', status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now });
        await setClassMasteryMode(e, 'weighted-average');
        await setClassMasteryMode((await db.classes.toArray()).find(c => c.name === 'Engineering 3').id, 'weighted-average');
        return e;
    });
    return ids;
}

const site = await startSites({ '/shopflow-beta/': { dir: ROOT, build: 'beta' } });
const browser = await launch();
const totals = { small: 0, contrast: 0, sideways: 0, errors: 0, views: 0, unnamed: 0, rating52: 0 };
for (const [label, width, height] of SIZES) {
    const { page, context, errors, logs } = await openApp(browser, site.betaBase, { clockTime: '2026-12-16T10:00:00-05:00', timezoneId: 'America/New_York', localStorageInit: { 'automations-enabled': 'false', webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token' } });
    await page.setViewportSize({ width, height });
    const ids = await seed(page);
    for (const priv of [false, true]) for (const v of VIEWS) {
        await page.evaluate(async ({ v, priv, ids }) => {
            ['modal-skill-cell', 'modal-bulk-skill', 'modal-progressbook-export', 'modal-ratings-export'].forEach(id => { const m = document.getElementById(id); if (m && !m.classList.contains('hidden')) ui.hideModal(id); });
            if (privacyMode.isOn() !== priv) privacyMode.set(priv);
            const open = (id, tab, period, cols) => { courseSkills.columns = cols || 'unit'; return pages.course.open(id, { tab, period }); };
            const click = sel => { const b = document.querySelector(sel); if (b) b.click(); };
            const wait = ms => new Promise(r => setTimeout(r, ms));
            await setClassMasteryMode(ids.classId, v === 'grading-off' ? 'off' : 'weighted-average');
            if (v === 'skills-unit') await open(ids.classId, 'skills', 'all');
            if (v === 'skills-open') await open(ids.classId, 'skills', 'all', 'open');
            if (v === 'skills-scrolled-right') { await open(ids.classId, 'skills', 'all', 'open'); const b = document.getElementById('cskills-box'); b.scrollLeft = b.scrollWidth; }
            if (v === 'skills-scrolled-down') { await open(ids.classId, 'skills', 'all', 'open'); const b = document.getElementById('cskills-box'); b.scrollTop = b.scrollHeight; }
            if (v === 'cell-sheet' || v === 'cell-workings') {
                await open(ids.classId, 'skills', 'all');
                click(`#cskills-grid .cskills-cell[data-student-id="${ids.three[0]}"][data-skill-id="${ids.skills[1]}"]`); await wait(400);
                if (v === 'cell-workings') { click('#skill-cell-show-workings'); await wait(400); }
            }
            if (v === 'bulk-update') { await open(ids.classId, 'skills', 'all'); click('#cskills-bulk'); }
            if (v === 'progressbook-export') { await open(ids.classId, 'skills', 'all'); click('#cskills-progressbook'); await wait(600); }
            if (v === 'ratings-export') { await open(ids.classId, 'skills', 'all'); click('#cskills-ratings-export'); await wait(200); click('#ratings-export-make'); }
            if (v === 'empty-students') await open((await db.classes.toArray()).find(c => c.name === 'Engineering 3').id, 'skills', 'all');
            if (v === 'empty-skills') await open(ids.e4, 'skills', 'all');
            if (v === 'grading-off') await open(ids.classId, 'skills', 'all');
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
            const rating = [...scope.querySelectorAll('.cskills-level')].filter(vis).map(l => l.getBoundingClientRect()).filter(b => b.width < 52 || b.height < 52).length;
            const frozen = (() => { const box = document.getElementById('cskills-box'); if (!box || open) return null; const n = box.querySelector('tbody tr:nth-child(2) .cskills-name'); const h = box.querySelector('thead th:nth-child(3)'); if (!n || !h) return null; const nr = n.getBoundingClientRect(), hr = h.getBoundingClientRect(); const at = (x, y) => { const e = document.elementFromPoint(x, y); return e ? (e.closest('.cskills-name') ? 'name' : e.closest('.cskills-corner') ? 'corner' : e.closest('thead th') ? 'head' : e.closest('.cskills-cell') ? 'cell' : e.tagName) : null; }; return { scroll: [box.scrollLeft, box.scrollTop], name: at(nr.right - 2, (nr.top + nr.bottom) / 2), head: at((hr.left + hr.right) / 2, hr.bottom - 2) }; })();
            return { small, unnamed, low, sideways: se.scrollWidth > se.clientWidth, names, primaries, rating, frozen };
        });
        const name = `${v}${priv ? '-privacy' : ''}`;
        console.log(JSON.stringify({ size: label, view: name, small: r.small, contrast: r.low.length, lowSample: r.low.slice(0, 4), sideways: r.sideways, unnamed: r.unnamed, namesInPrivacy: priv && r.names, primaries: r.primaries, rating52: r.rating, frozen: r.frozen }));
        totals.small += r.small.length; totals.contrast += r.low.length; totals.sideways += r.sideways ? 1 : 0; totals.unnamed += r.unnamed.length; totals.rating52 += r.rating; totals.views++;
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
