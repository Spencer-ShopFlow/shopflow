// ============================================
// Screen checks for Beta B22 (i598): Calendar (I1) and Tasks (I2), their sheets, each with Privacy mode off
// and on, at the iPad's two sizes (1180x820, 820x1180) and the PC's (1920x1080). Sample data only (invented
// names, @example.test), clock pinned to Wed 16 Dec 2026, 10:00 AM New York. The same measures as
// tests/screen-checks.mjs: tap targets under 44 px, text contrast, sideways scroll, page errors.
// Run: node tests/screen-checks-b22.mjs [<screenshot folder>]
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { launch, startSites, openApp, seedFakeData, ROOT } from './harness.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const VIEWS = ['cal-month', 'cal-week', 'cal-day', 'cal-break-week', 'cal-schedule-day', 'cal-add-event', 'cal-change-day', 'cal-ripple',
    'tasks-open', 'tasks-today', 'tasks-overdue', 'tasks-done', 'tasks-quick-add', 'task-sheet'];

async function seed(page) {
    const ids = await seedFakeData(page);
    await page.evaluate(async ids => {
        const now = new Date().toISOString();
        await db.settings.put({ key: 'bell-schedules', value: {
            normal: { 1: { start: '07:50', end: '08:38' }, 2: { start: '08:42', end: '09:30' }, 3: { start: '09:34', end: '10:22' }, 4: { start: '10:26', end: '11:14' }, 5: { start: '11:18', end: '12:06' }, 6: { start: '12:10', end: '12:58' }, 7: { start: '13:02', end: '13:50' }, wildcat: { start: '14:46', end: '15:15' } },
            'early-dismissal': { 1: { start: '07:50', end: '08:20' }, 2: { start: '08:24', end: '08:54' }, 3: { start: '08:58', end: '09:28' }, wildcat: { start: '12:40', end: '13:10' } } } });
        await db.classes.update(ids.classId, { name: 'Engineering 1', periods: [3, 4] });
        const e3 = await db.classes.add({ name: 'Engineering 3', periods: [1], createdAt: now });
        const e2 = await db.classes.add({ name: 'Engineering 2', periods: [2], createdAt: now });
        const pe = await db.classes.add({ name: 'Pre-Engineering', periods: [7], createdAt: now });
        await db.settings.put({ key: 'period-year-map', value: { 1: e3, 2: e2, 3: ids.classId, 4: ids.classId, 7: pe } });
        await db.activities.update(ids.activityId, { name: 'Reverse Engineer This', startDate: '2026-12-07', endDate: '2026-12-18' });
        await db.checkpoints.update(ids.checkpointIds[0], { number: 3, suggestedDate: '2026-12-16' });
        const mf = await db.activities.add({ name: 'Mini Factory A', classId: e3, startDate: '2026-12-14', endDate: '2026-12-17', status: 'active', classroomLinks: { 'FAKE-COURSE': 'FAKE-CW' }, lastHubSync: now, createdAt: now, updatedAt: now });
        await db.checkpoints.add({ activityId: mf, number: 2, title: 'Line runs', suggestedDate: '2026-12-17', createdAt: now });
        await db.activities.add({ name: 'The Hoist Test', classId: e2, startDate: '2026-12-01', endDate: '2026-12-18', status: 'active', createdAt: now, updatedAt: now });
        await db.activities.add({ name: 'Bridge Basics', classId: pe, startDate: '2026-12-09', endDate: '2027-01-08', status: 'active', createdAt: now, updatedAt: now });
        await db.activities.add({ name: 'Sketch Warm-up', classId: e3, startDate: '2026-12-01', endDate: '2026-12-11', status: 'active', createdAt: now, updatedAt: now });
        await db.settings.put({ key: 'non-instructional-days', value: [{ name: 'Winter Break', type: 'break', start: '2026-12-21', end: '2027-01-01' }, { name: '1:30 dismissal', type: 'early-dismissal', start: '2026-12-17', end: null }] });
        await db.events.add({ title: 'Fire drill', date: '2026-12-16', category: 'general', createdAt: now });
        await db.events.add({ title: 'Holiday concert', date: '2026-12-19', category: 'other', createdAt: now });
        for (const sid of ids.studentIds.slice(1, 3)) await db.wildcatSchedule.add({ studentId: sid, targetDate: '2026-12-16', status: 'pending', createdAt: now });
        const t = (description, dueDate, extra = {}) => db.tasks.add({ description, dueDate, priority: 'medium', status: 'pending', completed: false, type: 'manual', createdAt: now, ...extra });
        await t('Order PLA filament', '2026-12-14', { priority: 'high' });
        await t('Print the Mini Factory checklists', '2026-12-16');
        await t('Sharpen the chisels', '2026-12-18');
        await t('Plan January supply order', '2027-01-05');
        await t('Fix the drill press guard', null);
        await t('Return library books', '2026-12-10', { completed: true, status: 'completed', completedAt: '2026-12-11T15:00:00.000Z' });
        await db.tasks.add({ description: 'Ada Tester was absent 2026-12-15', type: 'auto', subtype: 'absence-followup', autoKey: `absence-followup-${ids.studentIds[0]}`, linkedEntityType: 'student', linkedEntityId: ids.studentIds[0], completed: false, status: 'pending', priority: 'high', createdAt: now });
        await db.tasks.add({ description: 'Grade: Mini Factory A — 3 submissions ready (P1)', type: 'auto', subtype: 'grading-needed', autoKey: `grading-needed-${mf}`, linkedEntityType: 'activity', linkedEntityId: mf, completed: false, status: 'pending', priority: 'normal', createdAt: now });
    }, ids);
    return ids;
}

const site = await startSites({ '/shopflow-beta/': { dir: ROOT, build: 'beta' } });
const browser = await launch();
const totals = { small: 0, contrast: 0, sideways: 0, errors: 0, views: 0, unnamed: 0 };
for (const [label, width, height] of SIZES) {
    const { page, context, errors, logs } = await openApp(browser, site.betaBase, { clockTime: '2026-12-16T10:00:00-05:00', timezoneId: 'America/New_York', localStorageInit: { 'automations-enabled': 'false' } });
    await page.setViewportSize({ width, height });
    await seed(page);
    for (const priv of [false, true]) for (const v of VIEWS) {
        await page.evaluate(async ({ v, priv }) => {
            ['modal-event', 'modal-non-instructional-day', 'modal-snow-day-ripple', 'modal-add-task', 'modal-beta-would-send'].forEach(id => ui.hideModal(id));
            if (privacyMode.isOn() !== priv) privacyMode.set(priv);
            const cal = async (view, date) => { pages.calendar.view = view; pages.calendar.selected = date; pages.calendar.syncMonth(); router.navigate('calendar'); await pages.calendar.render(); };
            if (v === 'cal-month') await cal('month', '2026-12-16');
            if (v === 'cal-week') await cal('week', '2026-12-16');
            if (v === 'cal-day') await cal('day', '2026-12-16');
            if (v === 'cal-break-week') await cal('week', '2026-12-21');
            if (v === 'cal-schedule-day') await cal('month', '2026-12-17');
            if (v === 'cal-add-event') { await cal('month', '2026-12-18'); document.getElementById('calendar-add-event').click(); }
            if (v === 'cal-change-day') { await cal('month', '2026-12-18'); await pages.calendar.changeDay('2026-12-18'); }
            if (v === 'cal-ripple') {
                await cal('month', '2026-12-18');
                const days = (await db.settings.get('non-instructional-days')).value.filter(d => d.name !== 'Snow day');
                await db.settings.put({ key: 'non-instructional-days', value: days });
                await pages.calendar.changeDay('2026-12-18');
                document.getElementById('non-instructional-name').value = 'Snow day';
                document.getElementById('non-instructional-type').value = 'no-school';
                await pages.settings.saveNonInstructionalDay();
                await new Promise(r => setTimeout(r, 300));
                const p = document.getElementById('ripple-preview-btn'); if (p) p.click();
            }
            const tasks = async f => { router.navigate('tasks'); await pages.tasks.setFilter(f); };
            if (v === 'tasks-open') await tasks('all');
            if (v === 'tasks-today') await tasks('today');
            if (v === 'tasks-overdue') await tasks('overdue');
            if (v === 'tasks-done') await tasks('completed');
            if (v === 'tasks-quick-add') { await tasks('all'); const i = document.getElementById('task-quick-add-text'); i.value = 'order PLA filament Friday'; i.focus(); }
            if (v === 'task-sheet') { await tasks('all'); const t = (await db.tasks.toArray()).find(x => x.subtype === 'absence-followup'); await pages.tasks.openTask(t.id); }
        }, { v, priv });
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
