// ============================================
// Screen checks for the look jobs (Beta B05, i580; B06 and B10 reuse it). Sample data only.
// Opens every page (and every Settings tab) of the beta (settings on) at the iPad's two sizes
// (1180x820, 820x1180) and the PC's (1920x1080), and for each one:
//   - saves a screenshot (when an output folder is given),
//   - counts visible tap targets under 44 px (and main in-class buttons under 52 px),
//   - lists visible text below its contrast (4.5:1; 3:1 for 24 px, or 18.66 px bold, and up),
//   - checks the page does not scroll sideways, and that nothing logs an error.
// Run: node tests/screen-checks.mjs [<app folder, default this tree>] [<screenshot folder>] [rich]
// "rich" (Beta B10 v2, fix 9): home's views only, with the clock pinned to Wed 16 Dec 2026, 10:00 AM New York
// (period 3 is live), a bell schedule, four courses over several periods, a checkpoint due today with team
// squares, skills not yet rated, teams to check on, check-ins, Behind rows, tools out, a Today strip, C2 with
// Done / Now / Next / Later and Next up, and a Wildcat sheet with a no-show. Invented fixture names only.
// "b21" (Beta B21, i588): Inventory's views only (main list, a section, Low stock, an item, the check-out sheet,
// the item form, the shopping list), Privacy mode off and on, invented items; also counts controls with no name
// and adds Add item / Check out n to the 52 px main buttons.
// Prints one JSON summary line per page and size, then the totals.
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { launch, startSites, openApp, seedFakeData, ROOT } from './harness.mjs';

const dir = path.resolve(process.argv[2] || ROOT);
const shots = process.argv[3] ? path.resolve(process.argv[3]) : null;
const RICH = process.argv[4] === 'rich';
// "b21" (Beta B21, i588): Inventory's views only (H1 all, a section, Low stock; H2 an item; the check-out sheet with
// the certification line; the item form; H3), with Privacy mode off and on, on invented items in sections A to S
const B21 = process.argv[4] === 'b21';
const RICH_CLOCK = '2026-12-16T10:00:00-05:00';
const RICH_LS = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_token: 'test-token', 'automations-enabled': 'true', 'drive-sync-enabled': 'true', 'last-drive-sync-push': '2026-12-16T14:55:00.000Z' };
// The rich day (invented): every student is "Test Student NN"
async function richSeed(page, ids) {
    await page.evaluate(async ids => {
        const now = new Date().toISOString(), today = getTodayString(), year = await getActiveSchoolYear();
        await db.settings.put({ key: 'bell-schedules', value: { normal: {
            1: { start: '07:50', end: '08:38' }, 2: { start: '08:42', end: '09:30' }, 3: { start: '09:34', end: '10:22' }, 4: { start: '10:26', end: '11:14' },
            5: { start: '11:18', end: '12:06' }, 6: { start: '12:10', end: '12:58' }, 7: { start: '13:02', end: '13:50' }, 8: { start: '13:54', end: '14:42' },
            wildcat: { start: '14:46', end: '15:15' } } } });
        const e1 = ids.classId;
        await db.classes.update(e1, { name: 'Engineering 1', periods: [3, 4] });
        const e3 = await db.classes.add({ name: 'Engineering 3', color: '#cc3366', periods: [1], createdAt: now });
        const e2 = await db.classes.add({ name: 'Engineering 2', color: '#33cc66', periods: [2], createdAt: now });
        const pe = await db.classes.add({ name: 'Pre-Engineering', color: '#cc9933', periods: [7], createdAt: now });
        await db.settings.put({ key: 'period-year-map', value: { 1: e3, 2: e2, 3: e1, 4: e1, 7: pe } });
        // Rename the base four, then add students so each class period has a roster
        let n = 0;
        const nm = () => { n++; return ['Test', `Student ${String(n).padStart(2, '0')}`]; };
        for (const sid of ids.studentIds) { const [f, l] = nm(); await db.students.update(sid, { firstName: f, lastName: l, name: `${f} ${l}` }); }
        await db.enrollments.clear();
        const roster = { 3: [...ids.studentIds] };
        const add = async (period, classId, count) => {
            roster[period] = roster[period] || [];
            for (let i = 0; i < count; i++) {
                const [f, l] = nm();
                const id = await db.students.add({ firstName: f, lastName: l, name: `${f} ${l}`, classId, status: 'active', anonId: `STU-RICH-${n}`, createdAt: now, updatedAt: now, wildcatTeacher: 'Teacher', wildcatTeacherEmail: 'teacher@example.test' });
                roster[period].push(id);
            }
        };
        await add(3, e1, 2); await add(1, e3, 3); await add(2, e2, 3); await add(4, e1, 3); await add(7, pe, 3);
        for (const [p, list] of Object.entries(roster)) for (const sid of list) await db.enrollments.add({ studentId: sid, period: String(p), schoolYear: year, createdAt: now });
        const p3 = roster[3];
        // Engineering 1's assignment: CP1 due Monday (team 2 missed it: behind), CP2 due today rating one skill
        await db.activities.update(ids.activityId, { name: 'Reverse Engineer This', contractCode: 'C2', startDate: '2026-12-10', endDate: '2026-12-22' });
        await db.checkpoints.update(ids.checkpointIds[0], { title: 'Take it apart', suggestedDate: '2026-12-14' });
        const skill = await db.skills.add({ name: 'Technical sketching', createdAt: now });
        const cp2 = await db.checkpoints.add({ activityId: ids.activityId, number: 2, title: 'Sketch the parts', suggestedDate: today, skillsAssessable: [skill], createdAt: now });
        await db.teamMembers.clear(); await db.teams.clear();
        const teams = [];
        for (let i = 0; i < 3; i++) { const t = await db.teams.add({ name: `Test Team ${i + 1}`, classId: e1, period: '3', createdAt: now }); teams.push(t); for (const sid of p3.slice(i * 2, i * 2 + 2)) await db.teamMembers.add({ teamId: t, studentId: sid }); }
        for (const sid of [...p3.slice(0, 2), ...p3.slice(4, 6)]) await db.checkpointCompletions.add({ checkpointId: ids.checkpointIds[0], studentId: sid, completed: true, completedAt: '2026-12-14T15:00:00.000Z', createdAt: now });
        for (const sid of p3.slice(0, 2)) await db.checkpointCompletions.add({ checkpointId: cp2, studentId: sid, completed: true, completedAt: '2026-12-16T14:50:00.000Z', createdAt: now });
        await db.skillObservations.add({ studentId: p3[0], skillId: skill, activityId: ids.activityId, checkpointId: cp2, rating: 3, date: today, createdAt: now });
        await db.attendance.add({ studentId: p3[4], date: '2026-12-15', period: '3', status: 'absent', createdAt: now });
        // Engineering 2's and Pre-Engineering's assignments (shades on C2's bars)
        await db.activities.add({ name: 'The Hoist Test', classId: e2, startDate: '2026-12-08', endDate: '2026-12-18', status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now });
        await db.activities.add({ name: 'Bridge Basics', classId: pe, startDate: '2026-12-14', endDate: '2026-12-23', status: 'active', scoringType: 'complete-incomplete', createdAt: now, updatedAt: now });
        // Periods 1 and 2 are done: attendance taken, one absent in each
        for (const [p, list] of [[1, roster[1]], [2, roster[2]]]) list.forEach(async (sid, i) => { await db.attendance.add({ studentId: sid, date: today, period: String(p), status: i === 0 ? 'absent' : 'present', createdAt: now }); });
        // Check-ins: two period 3 students with follow-ups
        for (const sid of [p3[0], p3[2]]) await db.tasks.add({ description: 'Fake follow-up: absent', type: 'auto', subtype: 'absence-followup', linkedEntityType: 'student', linkedEntityId: sid, autoKey: `absence-followup-${sid}`, absenceDates: ['2026-12-15'], completed: false, createdAt: now });
        // Tools out, a Today strip, where period 3 left off
        const tool = await db.inventory.add({ name: 'Fake Coping Saw', category: 'tools', quantity: 6, threshold: 0, unit: 'each', createdAt: now, updatedAt: now });
        for (const sid of p3.slice(0, 3)) await db.checkouts.add({ itemId: tool, studentId: sid, quantity: 1, checkedOutAt: now, createdAt: now });
        await db.events.add({ title: 'Fire drill', date: today, type: 'event', createdAt: now });
        await db.settings.put({ key: 'end-class-left-off-3', value: { note: 'Stopped at step 4: parts laid out, not yet labelled', date: '2026-12-14' }, updatedAt: now });
        // Wildcat: three drop-ins (from periods 1 and 2), one marked a no-show
        for (const sid of [roster[1][1], roster[2][1], roster[2][2]]) await db.wildcatSchedule.add({ studentId: sid, targetDate: today, status: 'pending', createdAt: now });
        await db.attendance.add({ studentId: roster[1][1], date: today, period: 'wildcat', status: 'absent', createdAt: now });
    }, ids);
}
// Beta B21 (i588): an invented shop: items in sections A to S (and two not in a section yet), tools out (one late),
// certifications, low materials with and without a source, and a station issue from End class today
async function b21Seed(page, ids) {
    await page.evaluate(async ids => {
        const now = new Date().toISOString(), today = getTodayString();
        const add = o => db.inventory.add({ threshold: 0, notes: '', createdAt: now, updatedAt: now, ...o });
        const cal = await add({ name: 'Fake Calipers', category: 'tools', quantity: 12, location: 'A1' });
        await add({ name: 'Fake Combination Square', category: 'tools', quantity: 8, location: 'A2' });
        await add({ name: 'Fake Bench Vise', category: 'tools', quantity: 4, location: 'A' });
        await add({ name: 'Fake Wood Glue', category: 'materials', consumable: true, quantity: 40, threshold: 100, unit: 'ml', location: 'B1', source: 'Fake Online Supplier' });
        await add({ name: 'Fake Sandpaper', category: 'materials', consumable: true, quantity: 30, threshold: 40, unit: 'sheets', location: 'B2', source: 'Fake Online Supplier' });
        await add({ name: 'Fake Wood Screws', category: 'materials', consumable: true, quantity: 2, threshold: 5, unit: 'boxes', location: 'C4', source: 'Fake Hardware Store' });
        await add({ name: 'Fake Tape', category: 'materials', consumable: true, quantity: 1, threshold: 3, unit: 'rolls', location: 'S12' });
        await add({ name: 'Fake Multimeter', category: 'electronics', quantity: 6, location: 'D3' });
        await add({ name: 'Fake Safety Glasses', category: 'safety', quantity: 30, location: 'Cabinet by the door' });
        await add({ name: 'Fake Loose Clamp', category: 'tools', quantity: 2, location: '' });
        const s = ids.studentIds;
        await db.certifications.add({ studentId: s[0], toolId: cal, certifiedAt: now });
        await db.certifications.add({ studentId: s[1], toolId: cal, certifiedAt: now });
        await db.checkouts.add({ itemId: cal, studentId: s[1], checkedOutAt: '2026-12-14T15:00:00.000Z', dueDate: '2026-12-15', period: '1', returnedAt: null, notes: '' });
        await db.checkouts.add({ itemId: cal, studentId: s[0], checkedOutAt: now, dueDate: today, period: '1', returnedAt: null, notes: '' });
        await db.stationCheckouts.add({ date: today, period: '1', teamId: ids.teamId, status: 'needs-work', notes: '', createdAt: now });
    }, ids);
}
if (shots) fs.mkdirSync(shots, { recursive: true });
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const PAGES = ['dashboard', 'students', 'student-detail', 'attendance', 'teams', 'team-detail', 'activities', 'activity-detail', 'activity-edit', 'checkpoint', 'inventory', 'calendar', 'tasks', 'progress', 'skills', 'settings'];

const site = await startSites({ '/shopflow-beta/': { dir, build: 'beta' } });
const browser = await launch();
const totals = { small: 0, mainSmall: 0, contrast: 0, sideways: 0, errors: 0, views: 0 };
const rows = [];
for (const [label, width, height] of SIZES) {
    const { page, context, errors, logs } = await openApp(browser, site.betaBase, RICH ? { clockTime: RICH_CLOCK, timezoneId: 'America/New_York', localStorageInit: RICH_LS } : {});
    await page.setViewportSize({ width, height });
    const ids = await seedFakeData(page);
    if (RICH) await richSeed(page, ids);
    if (B21) await b21Seed(page, ids);
    // Beta B10 (i586): a little more sample data for home (an event today, where period 1 left off, two
    // Wildcat drop-ins), and home's own views: C1 and C2, the menu (C3), the Wildcat sheet and Quick note,
    // each with Privacy mode off and on
    await page.evaluate(async ids => {
        const now = new Date().toISOString(), today = getTodayString();
        await db.events.add({ title: 'Fake Assembly', date: today, type: 'event', createdAt: now });
        await db.settings.put({ key: 'end-class-left-off-1', value: { note: 'Fake note: stopped at step 4', date: today }, updatedAt: now });
        for (const sid of ids.studentIds.slice(2)) await db.wildcatSchedule.add({ studentId: sid, targetDate: today, status: 'pending', createdAt: now });
    }, ids);
    // Beta B11 (i587): alerts for one student (behind on a checkpoint, a tool past its date, a note) and a second
    // student reminded next week, for the check-in card, the Follow-ups sheet and the Alerts tab (invented data)
    await page.evaluate(async ids => {
        const now = new Date().toISOString(), today = getTodayString();
        const [, , s2, s3] = ids.studentIds;
        for (const sid of [s2, s3]) await db.alerts.add({ alertKey: `cp-behind-${sid}-${ids.activityId}`, type: 'checkpoint', title: 'Fake: behind', detail: '', linkedEntityType: 'student', linkedEntityId: sid, since: today, createdAt: now });
        const tool = await db.inventory.add({ name: 'Fake Coping Saw', category: 'tools', quantity: 3, threshold: 0, unit: 'each', createdAt: now, updatedAt: now });
        await db.checkouts.add({ itemId: tool, studentId: s2, quantity: 1, checkedOutAt: '2026-11-30T14:00:00.000Z', dueDate: '2026-12-01', createdAt: now });
        await db.notes.add({ entityType: 'student', entityId: s2, content: 'Fake note: ask about the saw', createdAt: now });
        await studentAlerts.remindNextWeek(await db.students.get(s3), today);
    }, ids);
    const HOME = ['home-c1', 'home-c2', 'menu', 'wildcat-sheet', 'quick-note', 'follow-checkins', 'follow-snoozed', 'follow-ratings', 'alerts-tab', 'alerts-tab-none'];
    const B21_VIEWS = ['h1-all', 'h1-section-a', 'h1-low-stock', 'h2-item', 'h2-checkout-sheet', 'item-form', 'h3-shopping-list'];
    const views = B21 ? [false, true].flatMap(priv => B21_VIEWS.map(b21 => ({ p: 'inventory', b21, priv }))) : RICH ? [false, true].flatMap(priv => HOME.map(h => ({ p: 'dashboard', home: h, priv }))) : [...PAGES.map(p => ({ p })), ...['schedule', 'calendar', 'periods', 'email', 'data', 'pin', 'deleted', 'about', 'preferences', 'beta'].map(t => ({ p: 'settings', tab: t })),
        ...[false, true].flatMap(priv => HOME.map(h => ({ p: 'dashboard', home: h, priv })))];
    if (RICH) await page.evaluate(() => { window.__rich = true; });
    for (const v of views) {
        await page.evaluate(async ({ v, ids }) => {
            if (v.b21) {
                window.__b21 = true;
                ['modal-checkout', 'modal-inventory'].forEach(id => ui.hideModal(id));
                if (privacyMode.isOn() !== v.priv) privacyMode.set(v.priv);
                router.navigate('inventory');
                await pages.inventory.enter();
                const inv = pages.inventory;
                inv.currentSection = v.b21 === 'h1-section-a' ? 'A' : '';
                inv.currentFilter = v.b21 === 'h1-low-stock' ? 'low-stock' : 'all';
                await inv.render();
                const cal = (await db.inventory.where('name').equals('Fake Calipers').first()).id;
                if (v.b21 === 'h2-item' || v.b21 === 'h2-checkout-sheet') await inv.openItem(cal);
                if (v.b21 === 'h2-checkout-sheet') {
                    await modals.showCheckoutModal(cal);
                    const cb = [...document.querySelectorAll('.checkout-student-checkbox')].find(c => c.closest('.checkout-row').textContent.includes('Not certified'));
                    if (cb) { cb.checked = true; await modals.updateCheckoutCount(); }
                }
                if (v.b21 === 'item-form') await modals.showEditInventoryItem(cal);
                if (v.b21 === 'h3-shopping-list') await inv.showShoppingList();
                return;
            }
            if (v.home) {
                ['modal-wildcat', 'modal-quick-note', 'modal-follow-ups'].forEach(id => ui.hideModal(id));
                menuSheet.close();
                if (privacyMode.isOn() !== v.priv) privacyMode.set(v.priv);
                router.navigate('dashboard');
                await pages.dashboard.render();
                if (v.home === 'home-c2') await homeView.chooseAll();
                else if (window.__rich) { homeView._manual = null; await pages.dashboard.updateCurrentPeriod(); await homeView.render(); }
                else await homeView.choosePeriod('1');
                ui.hideModal('modal-behind-period');
                if (v.home === 'menu') await menuSheet.open();
                if (v.home === 'wildcat-sheet') homeView.showWildcat();
                if (v.home === 'quick-note') await homeView.showQuickNote();
                // Beta B11: the Follow-ups sheet's three views and the student page's Alerts tab (with alerts, with none)
                if (v.home === 'follow-checkins' || v.home === 'follow-snoozed') { homeView._snoozedOpen = v.home === 'follow-snoozed'; await homeView.showFollowUps('checkins'); }
                if (v.home === 'follow-ratings') await homeView.showFollowUps('ratings');
                if (v.home === 'alerts-tab') pages.studentDetail.openAlerts(ids.studentIds[2]);
                if (v.home === 'alerts-tab-none') pages.studentDetail.openAlerts(ids.studentIds[0]);
                return;
            }
            if (v.p === 'activity-detail') return pages.activityDetail.open(ids.activityId);
            router.navigate(v.p, v.p === 'student-detail' ? ids.studentIds[0] : v.p === 'team-detail' ? ids.teamId : undefined);
            if (v.tab) pages.settings.setTab(v.tab, [...document.querySelectorAll('#page-settings .tab-btn')].find(b => (b.getAttribute('onclick') || '').includes(`'${v.tab}'`)) || document.getElementById('settings-tab-btn-' + v.tab));
        }, { v, ids });
        await page.waitForTimeout(500);
        const r = await page.evaluate(() => {
            const vis = el => { const rs = el.getClientRects(); if (!rs.length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0; };
            const inView = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
            const sel = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], summary, label[for], [onclick]';
            const small = [], mainSmall = [];
            const MAIN = window.__b21 ? /^(Take attendance|Save & next team|Complete End of Class|Finish class|[BDPA]|Add item|Check out( \d+)?)$/ : /^(Take attendance|Save & next team|Complete End of Class|Finish class|[BDPA])$/;
            const unnamed = [];
            if (window.__b21) for (const el of document.querySelectorAll('#page-inventory button, #page-inventory input:not([type=hidden]), #page-inventory select, .modal-backdrop:not(.hidden) button, .modal-backdrop:not(.hidden) input:not([type=hidden]), .modal-backdrop:not(.hidden) select, .modal-backdrop:not(.hidden) textarea')) {
                if (!vis(el)) continue;
                const has = (el.getAttribute('aria-label') || '').trim() || (el.getAttribute('aria-labelledby')) || (el.matches('button') && el.textContent.trim()) || (el.labels && el.labels.length) || el.closest('label') || el.title;
                if (!has) unnamed.push(el.id || el.className || el.tagName);
            }
            for (const el of document.querySelectorAll(sel)) {
                if (!vis(el) || !inView(el) || el.closest('.modal-backdrop.hidden, [hidden]')) continue;
                // One rule with the sizes test (B06, fix 15): a label[for] is measured with its control, not
                // on its own: a tick box with its label (below), a text field, select or text box by itself
                if (el.matches('label[for]') && !el.matches('button, [role], [onclick]')) continue;
                let b = el.getBoundingClientRect();
                // A tick box counts with its label
                if (el.matches('input[type=checkbox], input[type=radio]')) { const l = el.closest('label') || (el.id && document.querySelector(`label[for="${el.id}"]`)); if (l) b = l.getBoundingClientRect(); }
                const name = (el.textContent || el.value || el.getAttribute('aria-label') || el.id || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
                if (b.width < 44 || b.height < 44) small.push(`${name} ${Math.round(b.width)}x${Math.round(b.height)}`);
                if (MAIN.test(name) && (b.width < 52 || b.height < 52) && el.matches('button')) mainSmall.push(`${name} ${Math.round(b.width)}x${Math.round(b.height)}`);
            }
            // Text contrast: each visible element with its own text, against its resolved background
            const rgb = c => { const m = c.match(/[\d.]+/g); return m ? m.map(Number) : [0, 0, 0, 0]; };
            const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
            const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if ((c[3] === undefined ? 1 : c[3]) > 0.5) return c; } return rgb(getComputedStyle(document.body).backgroundColor); };
            const low = [];
            for (const el of document.querySelectorAll('body *')) {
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
            return { small, mainSmall, low, unnamed, sideways: se.scrollWidth > se.clientWidth };
        });
        const name = v.b21 ? `${v.b21}${v.priv ? '-privacy' : ''}` : v.home ? `${v.home}${v.priv ? '-privacy' : ''}` : v.p + (v.tab ? '/' + v.tab : '');
        const row = { size: label, view: name, small: r.small.length, mainSmall: r.mainSmall, contrast: r.low.length, lowSample: r.low.slice(0, 4), sideways: r.sideways, ...(B21 ? { unnamed: r.unnamed, smallSample: r.small.slice(0, 6) } : {}) };
        rows.push(row); console.log(JSON.stringify(row));
        totals.small += r.small.length; totals.mainSmall += r.mainSmall.length; totals.contrast += r.low.length; totals.sideways += r.sideways ? 1 : 0; totals.views++;
        if (shots) await page.screenshot({ path: path.join(shots, `${RICH ? 'sample_' : B21 ? 'inventory_' : ''}${label}_${v.home || v.b21 ? name : v.p + (v.tab ? '-' + v.tab : '')}.png`), fullPage: false });
    }
    const consoleErrors = logs.filter(l => /^error: /.test(l) && !/Failed to load resource|ERR_|favicon/.test(l));
    totals.errors += errors.length + consoleErrors.length;
    if (errors.length || consoleErrors.length) console.log('ERRORS ' + label + ': ' + [...errors, ...consoleErrors].join(' | '));
    await context.close();
}
await browser.close(); site.server.close();
console.log('TOTALS ' + JSON.stringify(totals));
