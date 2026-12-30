// ============================================
// Screen checks for Beta B14 (i604): End class (E3) and its pieces, each with Privacy mode off and on, at the
// iPad's two sizes (1180x820, 820x1180) and the PC's (1920x1080). Sample data only (invented "Test Student nn"
// names, @example.test), clock pinned to Fri 11 Dec 2026, 2:00 PM New York (a wins day). The same measures as
// tests/screen-checks-b22.mjs: tap targets under 44 px (Finish class against 52 px), text contrast, sideways
// scroll, unnamed controls, page errors, names in Privacy mode, primaries.
// Run: node tests/screen-checks-b14.mjs [<screenshot folder>]
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { launch, startSites, openApp, ROOT } from './harness.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const VIEWS = ['e3-part-done', 'e3-all-done', 'e3-return-all', 'e3-absence-ticks', 'e3-hub-ticks', 'e3-left-off', 'wildcat-sheet', 'cleanup-board'];
const LS = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_absent: 'https://script.google.com/macros/s/TEST/exec',
    webhook_token: 'test-token', 'automations-enabled': 'true', 'ferpa-webhook-acknowledged': 'true', teacher_email: 'fake.teacher@example.test' };

async function seed(page) {
    return page.evaluate(async () => {
        const now = new Date().toISOString();
        const today = getTodayString();
        const year = await getActiveSchoolYear();
        const classId = await db.classes.add({ name: 'Engineering 1', color: '#3366cc', periods: [3], createdAt: now });
        await db.settings.put({ key: 'period-year-map', value: { 3: classId } });
        const S = {};
        for (let n = 1; n <= 12; n++) {
            const nn = String(n).padStart(2, '0');
            S[n] = await db.students.add({ firstName: 'Test', lastName: 'Student ' + nn, email: `test.student${nn}@example.test`, classId, status: 'active', anonId: 'STU-' + nn, createdAt: now, updatedAt: now });
            await db.enrollments.add({ studentId: S[n], period: '3', schoolYear: year, createdAt: now });
        }
        const act = await db.activities.add({ name: 'Reverse Engineer This', classId, startDate: addDaysToDateString(today, -6), endDate: addDaysToDateString(today, 6), status: 'active', createdAt: now, updatedAt: now });
        const cps = [];
        for (let i = 1; i <= 4; i++) cps.push(await db.checkpoints.add({ activityId: act, number: i, title: 'Sample CP ' + i, suggestedDate: addDaysToDateString(today, -8 + 2 * i), createdAt: now }));
        let t = 0;
        for (const members of [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]]) {
            const id = await db.teams.add({ name: 'Team ' + (++t), classId, period: '3', createdAt: now });
            for (const m of members) await db.teamMembers.add({ teamId: id, studentId: S[m] });
        }
        for (const m of [1, 2, 3, 4, 5, 6]) await db.checkpointCompletions.add({ checkpointId: cps[0], studentId: S[m], completed: true, completedAt: now, createdAt: now });
        for (const m of [4, 7]) await db.attendance.add({ studentId: String(S[m]), date: today, period: '3', status: 'absent', createdAt: now });
        const item = name => db.inventory.add({ name, category: 'tools', quantity: 1, createdAt: now });
        const items = [await item('Digital calipers #4'), await item('Coping saw #2'), await item('Tape measure #9'), await item('Square #1'), await item('Hand drill #3')];
        const cos = [];
        for (const [i, m] of [[0, 2], [1, 5], [2, 9], [3, 11], [4, 12]]) cos.push(await db.checkouts.add({ itemId: items[i], studentId: S[m], period: '3', checkedOutAt: now, createdAt: now }));
        for (const id of cos.slice(0, 3)) await db.checkouts.update(id, { returnedAt: now });
        const skill = await db.skills.add({ name: 'Technical sketching', category: 'Design', createdAt: now });
        await setClassMasteryMode(classId, 'weighted-average');
        await db.skillObservations.add({ studentId: S[1], skillId: skill, activityId: act, rating: 'Proficient', createdAt: now, updatedAt: now });
        return { S };
    });
}
const site = await startSites({ '/shopflow-beta/': { dir: ROOT, build: 'beta' } });
const browser = await launch();
const totals = { small: 0, contrast: 0, sideways: 0, errors: 0, views: 0, unnamed: 0, inline: 0, emoji: 0, mainSmall: 0, missing: 0 };
for (const [label, width, height] of SIZES) {
    const { page, context, errors, logs } = await openApp(browser, site.betaBase, { clockTime: '2026-12-11T14:00:00-05:00', timezoneId: 'America/New_York', localStorageInit: LS });
    await page.setViewportSize({ width, height });
    await seed(page);
    for (const priv of [false, true]) for (const v of VIEWS) {
        const found = await page.evaluate(async ({ v, priv }) => {
            const board = document.getElementById('cleanup-board'); if (board && !board.classList.contains('hidden')) endClassKeepers.closeCleanupBoard();
            ['modal-wildcat', 'modal-beta-would-send'].forEach(id => ui.hideModal(id));
            modals.hideEndClassModal();
            if (privacyMode.isOn() !== priv) privacyMode.set(priv);
            router.navigate('dashboard');
            state.currentPeriod = '3';
            await modals.showEndClass();
            await new Promise(r => setTimeout(r, 300));
            const click = sel => { const e = document.querySelector(sel); if (e) e.click(); return !!e; };
            if (v === 'e3-all-done') {
                for (const b of document.querySelectorAll('#end-class-teams-list button[data-station="good"]')) { await modals.markStationStatus(Number(b.dataset.teamId), 'good', b); }
                const open = (await db.checkouts.toArray()).filter(c => !c.returnedAt);
                for (const c of open) await db.checkouts.update(c.id, { returnedAt: new Date().toISOString() });
                await modals.loadBorrowedTools();
                click('#end-class-restart-show'); click('#end-class-absence-change'); click('#end-class-absence-change');
                endClassSheet._wildcatOpened = true;
                const h = document.querySelector('.hub-sync-checkbox'); if (h) h.click();
                endClassSheet.refresh();
            }
            if (v === 'e3-return-all') click('#end-class-return-all');
            if (v === 'e3-absence-ticks') click('#end-class-absence-change');
            if (v === 'e3-hub-ticks') click('#end-class-hub-change');
            if (v === 'e3-left-off') { const i = document.getElementById('end-class-leftoff-text'); i.value = 'Stopped at step 4 of the bracket sketch'; i.scrollIntoView(); }
            if (v === 'wildcat-sheet') { endClassSheet.openWildcat(); await new Promise(r => setTimeout(r, 300)); }
            if (v === 'cleanup-board') { document.getElementById('end-class-cleanup-btn').click(); await new Promise(r => setTimeout(r, 300)); }
            if (v === 'e3-part-done') { const b = document.querySelector('#end-class-teams-list button[data-station="good"]'); if (b) await modals.markStationStatus(Number(b.dataset.teamId), 'good', b); }
            return true;
        }, { v, priv });
        if (!found) totals.missing++;
        await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => null))));
        await page.waitForTimeout(300);
        const extra = await page.evaluate(() => {
            const board = document.getElementById('cleanup-board');
            const scope = (board && !board.classList.contains('hidden')) ? board : document.querySelector('.modal-backdrop:not(.hidden)');
            const html = scope ? scope.outerHTML : '';
            const fin = document.getElementById('end-class-finish');
            const fb = fin && fin.getClientRects().length ? fin.getBoundingClientRect() : null;
            return { inline: /\son[a-z]+=/i.test(html), emoji: /\p{Extended_Pictographic}/u.test(scope ? scope.innerText : ''), finish: fb ? Math.round(fb.height) : null,
                namesE3: /Test Student/.test(scope ? scope.innerText : '') };
        });
        const r = await page.evaluate(() => {
            const vis = el => { const rs = el.getClientRects(); if (!rs.length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0; };
            const inView = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
            const board0 = document.getElementById('cleanup-board'); const open = (board0 && !board0.classList.contains('hidden')) ? board0 : document.querySelector('.modal-backdrop:not(.hidden)');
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
            const names = /Test Student/.test(scope.innerText + [...scope.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label')).join(' '));
            const primaries = [...scope.querySelectorAll('.btn--primary')].filter(vis).map(b => b.textContent.trim());
            return { small, unnamed, low, sideways: se.scrollWidth > se.clientWidth, names, primaries };
        });
        const name = `${v}${priv ? '-privacy' : ''}`;
        const mainSmall = extra.finish !== null && extra.finish < 52;
        console.log(JSON.stringify({ size: label, view: name, small: r.small, contrast: r.low.length, lowSample: r.low.slice(0, 4), sideways: r.sideways, unnamed: r.unnamed, namesInPrivacy: priv && r.names, primaries: r.primaries, finish: extra.finish, inline: extra.inline, emoji: extra.emoji }));
        totals.small += r.small.length; totals.contrast += r.low.length; totals.sideways += r.sideways ? 1 : 0; totals.unnamed += r.unnamed.length; totals.views++;
        totals.inline += extra.inline ? 1 : 0; totals.emoji += extra.emoji ? 1 : 0; totals.mainSmall += mainSmall ? 1 : 0;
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
