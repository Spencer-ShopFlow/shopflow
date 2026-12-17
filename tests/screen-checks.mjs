// ============================================
// Screen checks for the look jobs (Beta B05, i580; B06 and B10 reuse it). Sample data only.
// Opens every page (and every Settings tab) of the beta (settings on) at the iPad's two sizes
// (1180x820, 820x1180) and the PC's (1920x1080), and for each one:
//   - saves a screenshot (when an output folder is given),
//   - counts visible tap targets under 44 px (and main in-class buttons under 52 px),
//   - lists visible text below its contrast (4.5:1; 3:1 for 24 px, or 18.66 px bold, and up),
//   - checks the page does not scroll sideways, and that nothing logs an error.
// Run: node tests/screen-checks.mjs [<app folder, default this tree>] [<screenshot folder>]
// Prints one JSON summary line per page and size, then the totals.
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { launch, startSites, openApp, seedFakeData, ROOT } from './harness.mjs';

const dir = path.resolve(process.argv[2] || ROOT);
const shots = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const PAGES = ['dashboard', 'students', 'student-detail', 'attendance', 'teams', 'team-detail', 'activities', 'activity-detail', 'activity-edit', 'checkpoint', 'inventory', 'calendar', 'tasks', 'progress', 'skills', 'settings'];

const site = await startSites({ '/shopflow-beta/': { dir, build: 'beta' } });
const browser = await launch();
const totals = { small: 0, mainSmall: 0, contrast: 0, sideways: 0, errors: 0, views: 0 };
const rows = [];
for (const [label, width, height] of SIZES) {
    const { page, context, errors, logs } = await openApp(browser, site.betaBase);
    await page.setViewportSize({ width, height });
    const ids = await seedFakeData(page);
    // Beta B10 (i586): a little more sample data for home (an event today, where period 1 left off, two
    // Wildcat drop-ins), and home's own views: C1 and C2, the menu (C3), the Wildcat sheet and Quick note,
    // each with Privacy mode off and on
    await page.evaluate(async ids => {
        const now = new Date().toISOString(), today = getTodayString();
        await db.events.add({ title: 'Fake Assembly', date: today, type: 'event', createdAt: now });
        await db.settings.put({ key: 'end-class-left-off', value: { 1: { note: 'Fake note: stopped at step 4', date: today } }, updatedAt: now });
        for (const sid of ids.studentIds.slice(2)) await db.wildcatSchedule.add({ studentId: sid, targetDate: today, status: 'pending', createdAt: now });
    }, ids);
    const HOME = ['home-c1', 'home-c2', 'menu', 'wildcat-sheet', 'quick-note'];
    const views = [...PAGES.map(p => ({ p })), ...['schedule', 'calendar', 'periods', 'email', 'data', 'pin', 'deleted', 'about', 'preferences'].map(t => ({ p: 'settings', tab: t })),
        ...[false, true].flatMap(priv => HOME.map(h => ({ p: 'dashboard', home: h, priv })))];
    for (const v of views) {
        await page.evaluate(async ({ v, ids }) => {
            if (v.home) {
                ['modal-wildcat', 'modal-quick-note'].forEach(id => ui.hideModal(id));
                menuSheet.close();
                if (privacyMode.isOn() !== v.priv) privacyMode.set(v.priv);
                router.navigate('dashboard');
                await pages.dashboard.render();
                if (v.home === 'home-c2') await homeView.chooseAll(); else await homeView.choosePeriod('1');
                if (v.home === 'menu') await menuSheet.open();
                if (v.home === 'wildcat-sheet') homeView.showWildcat();
                if (v.home === 'quick-note') await homeView.showQuickNote();
                return;
            }
            if (v.p === 'activity-detail') return pages.activityDetail.open(ids.activityId);
            router.navigate(v.p, v.p === 'student-detail' ? ids.studentIds[0] : v.p === 'team-detail' ? ids.teamId : undefined);
            if (v.tab) pages.settings.setTab(v.tab, [...document.querySelectorAll('#page-settings .tab-btn')].find(b => (b.getAttribute('onclick') || '').includes(`'${v.tab}'`)));
        }, { v, ids });
        await page.waitForTimeout(500);
        const r = await page.evaluate(() => {
            const vis = el => { const rs = el.getClientRects(); if (!rs.length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0; };
            const inView = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
            const sel = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], summary, label[for], [onclick]';
            const small = [], mainSmall = [];
            const MAIN = /^(Take attendance|Save & next team|Complete End of Class|Finish class|[BDPA])$/;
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
            return { small, mainSmall, low, sideways: se.scrollWidth > se.clientWidth };
        });
        const name = v.home ? `${v.home}${v.priv ? '-privacy' : ''}` : v.p + (v.tab ? '/' + v.tab : '');
        const row = { size: label, view: name, small: r.small.length, mainSmall: r.mainSmall, contrast: r.low.length, lowSample: r.low.slice(0, 4), sideways: r.sideways };
        rows.push(row); console.log(JSON.stringify(row));
        totals.small += r.small.length; totals.mainSmall += r.mainSmall.length; totals.contrast += r.low.length; totals.sideways += r.sideways ? 1 : 0; totals.views++;
        if (shots) await page.screenshot({ path: path.join(shots, `${label}_${v.home ? name : v.p + (v.tab ? '-' + v.tab : '')}.png`), fullPage: false });
    }
    const consoleErrors = logs.filter(l => /^error: /.test(l) && !/Failed to load resource|ERR_|favicon/.test(l));
    totals.errors += errors.length + consoleErrors.length;
    if (errors.length || consoleErrors.length) console.log('ERRORS ' + label + ': ' + [...errors, ...consoleErrors].join(' | '));
    await context.close();
}
await browser.close(); site.server.close();
console.log('TOTALS ' + JSON.stringify(totals));
