// ============================================
// Beta B30 (item i600): screen checks for what B30 shows (not a stage-3 screen job). Sample data only.
// Run: node tests/screen-checks-b30.mjs <folder for the PNGs>
// Five views (the hold bar, the "emails were waiting" sheet, C1 with the Start line, the Start toast on
// another page, C2 with "Before you go") x Privacy off and on x three sizes (1180x820, 820x1180, 1920x1080).
// Each view measures B30's own pieces: tap targets (44 px; the Start button 52 px, a main in-class
// button), text contrast against the drawn background (4.5:1), sideways scroll, unnamed controls, inline
// handlers, emoji, and with Privacy on any invented student name. Every name here is invented.
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { startServer, launch, openApp, seedFakeData } from './harness.mjs';

const OUT = process.argv[2] || 'screens-b30';
fs.mkdirSync(OUT, { recursive: true });
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const LS = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_absent: 'https://script.google.com/macros/s/TEST/exec',
    webhook_token: 'test-token', 'automations-enabled': 'true', 'ferpa-webhook-acknowledged': 'true', teacher_email: 'fake.teacher@example.test' };
const NAMES = /Ada|Liam|Maya|Noah|Iris|Omar|Tester|O'Brien|Sample|Fixture|Example|Placeholder/;
const at = hm => new Date(`2026-12-16T${hm}:00-05:00`).toISOString();

async function seed(page) {
    const ids = await seedFakeData(page);
    await page.evaluate(async ids => {
        const now = new Date().toISOString();
        const today = getTodayString();
        const year = await getActiveSchoolYear();
        await db.settings.put({ key: 'bell-schedules', value: { normal: { 1: { start: '08:00', end: '08:50' }, 2: { start: '08:54', end: '09:44' }, 3: { start: '09:48', end: '10:38' }, wildcat: { start: '10:42', end: '11:12' } } } });
        const class2 = await db.classes.add({ name: 'Test Engineering 2', color: '#cc6633', periods: [3], createdAt: now });
        await db.settings.put({ key: 'period-year-map', value: { 1: ids.classId, 3: class2 } });
        for (const [firstName, lastName] of [['Iris', 'Example'], ['Omar', 'Placeholder']]) {
            const id = await db.students.add({ firstName, lastName, name: `${firstName} ${lastName}`, classId: class2, status: 'active', createdAt: now, updatedAt: now, wildcatTeacher: 'Fake Teacher', wildcatTeacherEmail: 'fake.teacher@school.test', email: firstName.toLowerCase() + '@example.test' });
            await db.enrollments.add({ studentId: id, period: '3', schoolYear: year, createdAt: now });
            await db.attendance.add({ studentId: String(id), date: today, period: 'wildcat', status: 'absent', createdAt: now });
        }
        for (const sid of ids.studentIds) await db.attendance.add({ studentId: sid, date: today, period: '1', status: 'present', createdAt: now });
        await db.activities.update(ids.activityId, { scoringType: 'points', defaultPoints: 50, startDate: '2026-12-14', endDate: '2026-12-18' });
        for (const [sid, fb] of [[ids.studentIds[0], 'Fake: nice bridge.'], [ids.studentIds[2], 'Fake: square the frame.']]) {
            const row = await db.submissions.where('activityId').equals(ids.activityId).filter(x => x.studentId === sid).first();
            if (row) await db.submissions.update(row.id, { status: 'graded', score: 40, feedback: fb });
            else await db.submissions.add({ activityId: ids.activityId, studentId: sid, status: 'graded', score: 40, feedback: fb, submittedAt: now });
        }
        const tool = await db.inventory.add({ name: 'Fake Coping Saw', category: 'tools', quantity: 3, threshold: 0, unit: 'each', createdAt: now, updatedAt: now });
        await db.checkouts.add({ itemId: tool, studentId: ids.studentIds[0], quantity: 1, checkedOutAt: now, createdAt: now });
        await db.tasks.add({ description: 'Fake: order glue', dueDate: today, priority: 'normal', status: 'pending', completed: false, type: 'manual', createdAt: now, updatedAt: now });
    }, ids);
    return ids;
}

async function home(page) {
    await page.evaluate(async () => {
        if (document.getElementById('page-dashboard').classList.contains('hidden')) router.navigate('dashboard');
        await pages.dashboard.render();
        await new Promise(r => setTimeout(r, 200));
        await pages.dashboard.updateCurrentPeriod();
        await homeView.render();
        ui.hideModal('modal-behind-period');
    });
    await page.waitForTimeout(300);
}

// Measures the pieces under `sel` (one or more selectors)
function measure(page, sels, privacy) {
    return page.evaluate(({ sels, privacy, namesSrc }) => {
        const names = new RegExp(namesSrc);
        const out = { small: [], contrast: [], unnamed: [], inline: [], emoji: [], names: [], found: 0 };
        const lum = c => { const m = c.match(/[\d.]+/g); if (!m) return null; const [r, g, b] = m.slice(0, 3).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return { L: 0.2126 * r + 0.7152 * g + 0.0722 * b, a: m[3] === undefined ? 1 : Number(m[3]) }; };
        const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; const l = lum(c); if (l && l.a > 0.5) return l.L; } return 1; };
        for (const sel of sels) for (const root of document.querySelectorAll(sel)) {
            if (!root.getClientRects().length) continue;
            out.found++;
            if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(root.textContent)) out.emoji.push(sel);
            if (privacy && names.test(root.textContent)) out.names.push(sel + ': ' + root.textContent.replace(/\s+/g, ' ').slice(0, 80));
            for (const el of [root, ...root.querySelectorAll('*')]) {
                for (const a of el.getAttributeNames()) if (/^on/.test(a)) out.inline.push(sel + ' ' + el.tagName + ' ' + a);
                const r = el.getBoundingClientRect();
                if (!r.width || !r.height) continue;
                if (el.matches('button, a, input, select, [role="button"]')) {
                    const min = el.matches('.now-card__start-btn') ? 52 : 44;
                    if (r.height < min - 0.5 || r.width < 44 - 0.5) out.small.push(`${el.className || el.tagName} ${Math.round(r.width)}x${Math.round(r.height)} (min ${min})`);
                    const name = (el.getAttribute('aria-label') || el.textContent || '').trim();
                    if (!name) out.unnamed.push(el.className || el.tagName);
                }
                const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
                if (own) {
                    const fg = lum(getComputedStyle(el).color);
                    const bg = bgOf(el);
                    if (fg) { const ratio = (Math.max(fg.L, bg) + 0.05) / (Math.min(fg.L, bg) + 0.05); if (ratio < 4.5) out.contrast.push(`${el.className || el.tagName} ${ratio.toFixed(2)}`); }
                }
            }
        }
        out.scroll = document.documentElement.scrollWidth > window.innerWidth + 1;
        return out;
    }, { sels, privacy, namesSrc: NAMES.source });
}

const { server, base } = await startServer();
const browser = await launch();
const beta = base.replace('/shopflow/', '/shopflow-beta/');
const totals = { views: 0, small: 0, contrast: 0, scroll: 0, unnamed: 0, inline: 0, emoji: 0, names: 0, errors: 0, missing: 0 };
const lines = [];
try {
    for (const [label, w, h] of SIZES) {
        for (const privacy of [false, true]) {
            const views = [
                { name: 'c1-start-line', time: '09:49', sels: ['#home-start-prompt', '#dashboard-now-card'], go: async page => { await home(page); } },
                { name: 'start-toast-other-page', time: '09:47', sels: ['#toast-container .toast'], go: async page => {
                    await page.evaluate(() => router.navigate('students')); await page.waitForTimeout(300);
                    await page.clock.runFor(61000); await page.waitForTimeout(400); await page.evaluate(() => ui.hideModal('modal-behind-period')); } },
                { name: 'hold-bar', time: '11:20', sels: ['.held-send-bar'], go: async page => {
                    await home(page); await page.evaluate(() => { homeView.showWildcat(); }); await page.waitForTimeout(400);
                    await page.evaluate(() => pages.dashboard.sendRosterNotifications()); await page.waitForTimeout(300); } },
                { name: 'waiting-sheet', time: '11:20', sels: ['#modal-held-sends .modal'], go: async (page, ids, context) => {
                    await page.evaluate(aid => { state.selectedActivity = aid; pages.activityDetail.sendAllFeedback(); }, ids.activityId);
                    await page.waitForTimeout(300);
                    await page.evaluate(() => pages.dashboard.sendRosterNotifications()); await page.waitForTimeout(300);
                    await page.reload({ waitUntil: 'load' });
                    await page.waitForFunction(() => typeof db !== 'undefined' && db.isOpen && db.isOpen());
                    await page.waitForFunction(() => { const s = document.getElementById('pin-lock-screen'); return s && s.style.display && s.style.display !== 'none'; }, null, { timeout: 15000 });
                    await page.evaluate(() => pinLock.unlock()); await page.waitForTimeout(500); } },
                { name: 'c2-before-you-go', time: '14:56', sels: ['#home-closeout'], go: async page => { await home(page); } }
            ];
            for (const v of views) {
                const ls = { ...LS, ...(privacy ? { 'dashboard-privacy-mode': 'on' } : {}) };
                const { page, errors, context } = await openApp(browser, beta, { clockTime: at(v.time), localStorageInit: ls, holdSends: true, timezoneId: 'America/New_York' });
                try {
                    await page.setViewportSize({ width: w, height: h });
                    const ids = await seed(page);
                    await v.go(page, ids, context);
                    const m = await measure(page, v.sels, privacy);
                    const file = path.join(OUT, `b30_${label}_${v.name}${privacy ? '_privacy' : ''}.png`);
                    await page.screenshot({ path: file });
                    const errs = errors.filter(e => !/ResizeObserver/.test(e));
                    totals.views++;
                    if (!m.found) totals.missing++;
                    for (const k of ['small', 'contrast', 'unnamed', 'inline', 'emoji', 'names']) totals[k] += m[k].length;
                    if (m.scroll) totals.scroll++;
                    totals.errors += errs.length;
                    const bad = ['small', 'contrast', 'unnamed', 'inline', 'emoji', 'names'].filter(k => m[k].length).map(k => `${k}: ${m[k].join('; ')}`);
                    lines.push(`${label} ${v.name}${privacy ? ' (privacy)' : ''}: found ${m.found}${m.scroll ? ', SIDEWAYS SCROLL' : ''}${bad.length ? ', ' + bad.join(' | ') : ''}${errs.length ? ', errors: ' + errs.join(' | ') : ''}`);
                } finally { await context.close(); }
            }
        }
    }
} finally { await browser.close(); server.close(); }
console.log(lines.join('\n'));
console.log('TOTALS ' + JSON.stringify(totals));
