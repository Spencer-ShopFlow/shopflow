// ============================================
// Screen checks for Beta I643 (i643): C1's "Students to check in with" card with no ticked note, with one, and
// with several long ones (notes ticked "At next check-in"), Privacy mode off and on, at B06's three sizes (the
// iPad's 1180x820 and 820x1180, the PC's 1920x1080). Sample data only (invented names), clock pinned to
// Wed 16 Dec 2026, 8:20 AM New York (period 1). Measures, on the card: each student line's place and size, the
// card's head, anything cut off (a box narrower or shorter than its content), boxes that overlap, tap targets
// under 44 px, text contrast; and sideways scroll and page errors. It runs the same on the base (no notes are
// drawn there), so the two outputs compare line by line.
// Run: node tests/screen-checks-i643.mjs [<screenshot folder>]
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { launch, startSites, openApp, seedFakeData, ROOT } from './harness.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const LONG = n => `Fake note ${n}: a long one on purpose, to see the card wrap it. Ask how the bridge test went, whether the gusset plates held at the second load, what the team would change before the next build, and whether the measuring tape came back to the cart; then the safety glasses and the sign-out sheet for the coping saws.`;
const STATES = ['none', 'one', 'several'];

const site = await startSites({ '/shopflow-beta/': { dir: ROOT, build: 'beta' } });
const browser = await launch();
const totals = { views: 0, cut: 0, overlap: 0, sideways: 0, small: 0, contrast: 0, errors: 0, namesInPrivacy: 0 };
for (const [label, width, height] of SIZES) {
    const { page, context, errors, logs } = await openApp(browser, site.betaBase, { clockTime: '2026-12-16T08:20:00-05:00', timezoneId: 'America/New_York', localStorageInit: { 'automations-enabled': 'false' } });
    await page.setViewportSize({ width, height });
    const ids = await seedFakeData(page);
    const n = await page.evaluate(async ({ s, long }) => {
        const [, liam, maya, noah] = s;
        await db.settings.put({ key: 'bell-schedules', value: { normal: { 1: { start: '08:00', end: '08:50' }, 2: { start: '08:54', end: '09:44' }, 3: { start: '09:48', end: '10:38' }, wildcat: { start: '10:42', end: '11:12' } } } });
        const add = (entityId, content, min) => db.notes.add({ entityType: 'student', entityId, content, createdAt: `2026-12-15T17:${String(20 + min).padStart(2, '0')}:00.000Z`, updatedAt: '2026-12-15T17:20:00.000Z' });
        return { liam: await add(liam, 'Fake note: no tick', 0), maya: await add(maya, 'Fake note: bring up the bridge', 1), noah: [await add(noah, long[0], 2), await add(noah, long[1], 3), await add(noah, long[2], 4)] };
    }, { s: ids.studentIds, long: [LONG(1), LONG(2), LONG(3)] });
    for (const state of STATES) {
        const ticked = state === 'none' ? [] : state === 'one' ? [n.maya] : [n.maya, ...n.noah];
        await page.evaluate(async ticked => {
            for (const x of await db.notes.toArray()) { if (ticked.includes(x.id)) await db.notes.update(x.id, { atNextCheckIn: true }); else await db.notes.update(x.id, { atNextCheckIn: undefined }); }
        }, ticked);
        for (const priv of [false, true]) {
            await page.evaluate(async priv => {
                if (privacyMode.isOn() !== priv) privacyMode.set(priv);
                if (document.getElementById('page-dashboard').classList.contains('hidden')) router.navigate('dashboard');
                await pages.dashboard.render();
                await new Promise(r => setTimeout(r, 200));
                await pages.dashboard.updateCurrentPeriod();
                await homeView.render();
                ui.hideModal('modal-behind-period');
                document.getElementById('home-checkins').scrollIntoView({ block: 'start' });
            }, priv);
            await page.waitForTimeout(500);
            const r = await page.evaluate(() => {
                const card = document.getElementById('home-checkins');
                const vis = el => { const rs = el.getClientRects(); if (!rs.length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none'; };
                const box = el => { const b = el.getBoundingClientRect(); const c = card.getBoundingClientRect(); return { x: Math.round(b.left - c.left), y: Math.round(b.top - c.top), w: Math.round(b.width), h: Math.round(b.height) }; };
                const rows = [...card.querySelectorAll('.home-row')].filter(vis).map(el => ({ text: el.innerText.replace(/\s+/g, ' ').trim(), ...box(el) }));
                const head = box(card.querySelector('.home-card__head'));
                const lists = [...card.querySelectorAll('.home-row__notes')].filter(vis).map(el => ({ student: el.dataset.studentId, notes: el.querySelectorAll('.home-row__note').length, ...box(el) }));
                // Cut off: any box on the card whose content is wider or taller than the box and is clipped
                const cut = [...card.querySelectorAll('*')].filter(vis).filter(el => {
                    const cs = getComputedStyle(el);
                    const clips = /hidden|clip|scroll|auto/.test(cs.overflowX + cs.overflowY) || cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none' && cs.webkitLineClamp;
                    return clips && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
                }).map(el => el.className || el.tagName);
                const cr = card.getBoundingClientRect();
                const outside = [...card.querySelectorAll('.home-row, .home-row__notes, .home-row__note')].filter(vis).filter(el => { const b = el.getBoundingClientRect(); return b.left < cr.left - 1 || b.right > cr.right + 1 || b.bottom > cr.bottom + 1; }).map(el => el.className);
                // Overlap: the card body's direct children (lines, note lists, "n more") must not overlap each other
                const kids = [...card.querySelectorAll('.home-card__head, .home-card__body > *')].filter(vis).map(el => [el.className, el.getBoundingClientRect()]);
                const overlap = [];
                for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
                    const a = kids[i][1], b = kids[j][1];
                    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlap.push(kids[i][0] + ' / ' + kids[j][0]);
                }
                const small = [...card.querySelectorAll('button, a[href], [role=button]')].filter(vis).filter(el => { const b = el.getBoundingClientRect(); return b.width < 44 || b.height < 44; }).map(el => el.textContent.trim().slice(0, 30));
                const rgb = c => { const m = c.match(/[\d.]+/g); return m ? m.map(Number) : [0, 0, 0, 0]; };
                const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
                const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if ((c[3] === undefined ? 1 : c[3]) > 0.5) return c; } return rgb(getComputedStyle(document.body).backgroundColor); };
                const low = [];
                for (const el of card.querySelectorAll('*')) {
                    if (!vis(el) || ![...el.childNodes].some(x => x.nodeType === 3 && x.textContent.trim())) continue;
                    const cs = getComputedStyle(el);
                    const [a, b] = [lum(rgb(cs.color)), lum(bgOf(el))].sort((x, y) => y - x);
                    const ratio = (a + 0.05) / (b + 0.05);
                    const need = (parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && parseInt(cs.fontWeight, 10) >= 700)) ? 3 : 4.5;
                    if (ratio < need) low.push(`${el.textContent.trim().slice(0, 30)} ${ratio.toFixed(2)}`);
                }
                const se = document.scrollingElement;
                const names = /Ada|Tester|Liam|O'Brien|Maya|Sample|Noah|Fixture/.test(card.innerText + [...card.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label')).join(' '));
                const noteWords = /Fake note/.test(card.innerText);
                return { head, card: { w: Math.round(cr.width), h: Math.round(cr.height) }, rows, lists, cut: cut.concat(outside), overlap, small, low, sideways: se.scrollWidth > se.clientWidth, names, noteWords };
            });
            const view = `${state}${priv ? '-privacy' : ''}`;
            console.log(JSON.stringify({ size: label, view, ...r }));
            totals.views++; totals.cut += r.cut.length; totals.overlap += r.overlap.length; totals.sideways += r.sideways ? 1 : 0; totals.small += r.small.length; totals.contrast += r.low.length;
            if (priv && (r.names || r.noteWords)) totals.namesInPrivacy++;
            if (shots) { await page.screenshot({ path: path.join(shots, `${label}_${view}.png`) }); await page.locator('#home-checkins').screenshot({ path: path.join(shots, `${label}_${view}_card.png`) }); }
        }
    }
    const consoleErrors = logs.filter(l => /^error: /.test(l) && !/Failed to load resource|ERR_|favicon/.test(l));
    totals.errors += errors.length + consoleErrors.length;
    if (errors.length || consoleErrors.length) console.log('ERRORS ' + label + ': ' + [...errors, ...consoleErrors].join(' | '));
    await context.close();
}
await browser.close(); site.server.close();
console.log('TOTALS ' + JSON.stringify(totals));
