// ============================================
// Beta B24 (i606): the measured screen checks for Settings part 2 (board J2), sample data only (invented names).
// Each view (every section of Connections, Safety and data and You; Recovery tools open with both Release
// Check lines; the Import JSON choice; the export choice sheet; the four lock screens; Take attendance's four empty
// states, from the fix round), with Privacy mode off and on,
// at 1180x820, 820x1180 and 1920x1080: tap targets under 44 px, text contrast, sideways scroll, one primary
// per screen, unnamed controls, page errors, and student names while Privacy mode is on.
// Run: node tests/screen-checks-b24.mjs [<screenshot folder>]
// ============================================
import path from 'node:path';
import { launch, startSites, openApp, seedFakeData, ROOT } from './harness.mjs';

const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const SECTIONS = ['drive', 'hub', 'classroom', 'backups', 'recovery', 'imports', 'import-sheet', 'exports', 'export-sheet', 'deleted', 'pin', 'prefs', 'about', 'lock-unlock', 'lock-setup', 'lock-forgot', 'lock-reset'];
const site = await startSites({ '/shopflow-beta/': { dir: ROOT, build: 'beta' } });
const FILE = new URL('./fixtures/fake-roster.json', import.meta.url).pathname;
const browser = await launch();
const totals = { views: 0, small: 0, contrast: 0, sideways: 0, extraPrimary: 0, unnamed: 0, names: 0, errors: 0 };
for (const [label, width, height] of SIZES) {
    const { page, context, errors } = await openApp(browser, site.betaBase, { localStorageInit: { 'automations-enabled': 'true', 'ferpa-webhook-acknowledged': 'true' } });
    await page.setViewportSize({ width, height });
    const ids = await seedFakeData(page);
    await page.evaluate(async ids => {
        const now = new Date().toISOString();
        await setClassMasteryMode(ids.classId, 'weighted-average');
        await db.teachers.add({ lastName: 'Teacher', email: 'teacher@example.test' });
        await db.skills.add({ name: 'Fake Measuring', category: 'Fake Tools', createdAt: now });
        await db.standards.add({ code: 'FAKE.1', name: 'Fake standard', category: 'Custom', createdAt: now });
        const tool = await db.inventory.add({ name: 'Fake Coping Saw', category: 'tools', quantity: 3, createdAt: now, updatedAt: now });
        await db.certifications.add({ studentId: ids.studentIds[0], toolId: tool, certifiedAt: now });
        // B24: a deleted student and tool, a few log rows, a backup, and both Release Check lines (counts only)
        await db.students.update(ids.studentIds[1], { deletedAt: now });
        await db.inventory.add({ name: 'Fake Clamp', category: 'tools', quantity: 1, createdAt: now, updatedAt: now, deletedAt: now });
        for (let i = 0; i < 5; i++) await db.activityLog.add({ action: 'update', entityType: 'settings', description: 'Fake setting changed ' + i, timestamp: now });
        await autoBackup.save('manual');
        const counts = await releaseCheck.countTables();
        appStorage.local.setItem('release-check', JSON.stringify({ before: { at: '2026-12-17T12:57:00.000Z', version: 'esb-v137', newVersion: null, reason: 'manual', counts },
            auto: { at: '2026-12-17T13:17:00.000Z', version: 'esb-v137', newVersion: 'esb-v138', reason: 'update', counts }, after: { at: '2026-12-17T13:17:08.000Z', version: 'esb-v138', counts }, pendingAfter: false }));
        appStorage.local.setItem('webhook_wildcat', 'https://script.google.com/macros/s/FAKE/exec');
    }, ids);
    const views = [];
    for (const priv of [false, true]) {
        for (const s of SECTIONS) views.push({ v: s, priv });
    }
    for (const { v, priv } of views) {
        await page.evaluate(async ({ v, priv, ids }) => {
            document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach(m => ui.hideModal(m.id));
            if (privacyMode.isOn() !== priv) privacyMode.set(priv);
            pages.settings._dirty.clear();
            router.navigate('settings');
            await new Promise(r => setTimeout(r, 300));
            pinLock.unlock();
            document.getElementById('settings-recovery-tools').open = false;
            if (v.startsWith('lock-')) { pinLock.showPanel(v.slice(5)); return; }
            if (v === 'recovery') { pages.settings.openSection('backups', { force: true }); document.getElementById('settings-recovery-tools').open = true; return; }
            if (v === 'import-sheet') { pages.settings.openSection('imports', { force: true }); return; }
            if (v === 'export-sheet') { pages.settings.openSection('exports', { force: true }); document.getElementById('export-attendance-daily-btn').click(); return; }
            pages.settings.openSection(v, { force: true });
        }, { v, priv, ids });
        if (v === 'import-sheet') { await page.setInputFiles('#import-file-input', FILE); await page.waitForSelector('#modal-import-preview:not(.hidden)'); }
        if (v === 'recovery') { await page.evaluate(() => releaseCheck.render()); await page.waitForTimeout(300); await page.evaluate(() => document.getElementById('settings-recovery-tools').scrollIntoView({ block: 'start' })); }
        await page.waitForTimeout(500);
        const r = await page.evaluate(MEASURE, null);
        const name = v + (priv ? '-privacy' : '');
        record(label, name, priv, r);
        if (shots) await page.screenshot({ path: path.join(shots, `${label}_${name}.png`), fullPage: true });
    }
    totals.errors += errors.length;
    if (errors.length) console.log('ERRORS ' + label + ': ' + errors.join(' | '));
    await context.close();
    await attendanceEmpties(label, width, height);
}
await browser.close(); site.server.close();
console.log('TOTALS ' + JSON.stringify(totals));

function record(label, name, priv, r) {
    const extra = Math.max(0, r.primaries.length - 1);
    const row = { size: label, view: name, small: r.small, contrast: r.low.length, lowSample: r.low.slice(0, 3), sideways: r.sideways, primaries: r.primaries, unnamed: r.unnamed, names: priv ? r.names : [], text: r.emptyText };
    console.log(JSON.stringify(row));
    totals.views++; totals.small += r.small.length; totals.contrast += r.low.length; totals.sideways += r.sideways ? 1 : 0; totals.extraPrimary += extra; totals.unnamed += r.unnamed.length; totals.names += priv ? r.names.length : 0;
}

// Beta B24 fix round: Take attendance's four empty states (B12, row #97), built for real in a fresh profile, as B12's test 13 does
async function attendanceEmpties(label, width, height) {
    for (const priv of [false, true]) {
        const { page, context, errors } = await openApp(browser, site.betaBase);
        await page.setViewportSize({ width, height });
        if (priv) await page.evaluate(() => privacyMode.set(true));
        const states = [
            ['att-empty-no-periods', async () => {}],
            ['att-empty-no-period-chosen', async () => { const c = await db.classes.add({ name: 'Fake Class', periods: [1], createdAt: new Date().toISOString() }); await db.settings.put({ key: 'period-year-map', value: { 1: c } }); }],
            ['att-empty-no-students', async () => { document.getElementById('attendance-period').value = '1'; }],
            ['att-empty-nobody-in-period', async () => { await db.students.add({ firstName: 'Fake', lastName: 'Person', status: 'active', createdAt: new Date().toISOString() }); }],
        ];
        for (const [name, prep] of states) {
            await page.evaluate(`(async () => { document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach(m => ui.hideModal(m.id)); router.navigate('attendance'); await new Promise(r => setTimeout(r, 300)); await (${prep.toString()})(); if (${name !== 'att-empty-no-periods' && name !== 'att-empty-no-period-chosen'}) document.getElementById('attendance-period').value = '1'; await pages.attendance.render(); })()`);
            await page.waitForTimeout(400);
            const r = await page.evaluate(MEASURE, '#page-attendance');
            const full = name + (priv ? '-privacy' : '');
            record(label, full, priv, r);
            if (shots) await page.screenshot({ path: path.join(shots, `${label}_${full}.png`), fullPage: true });
        }
        totals.errors += errors.length;
        if (errors.length) console.log('ERRORS ' + label + ' attendance: ' + errors.join(' | '));
        await context.close();
    }
}

function MEASURE(scopeSel) {
        {
            const vis = el => { const rs = el.getClientRects(); if (!rs.length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0; };
            const inView = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
            const sel = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], summary, label[for], [onclick]';
            const small = [], mainSmall = [];
            const MAIN = /^(Take attendance|Save & next team|Complete End of Class|Finish class|[BDPA])$/;
            for (const el of document.querySelectorAll(sel)) {
                if (!vis(el) || !inView(el) || el.closest('.modal-backdrop.hidden, [hidden]') || !el.checkVisibility()) continue;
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
                if (!vis(el) || !inView(el) || el.closest('svg') || !el.checkVisibility()) continue;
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
            // B23: one primary per screen (the open section, or the open sheet), unnamed controls, and student names
            const sheet = [...document.querySelectorAll('.modal-backdrop:not(.hidden)')].pop();
            const lock = [...document.querySelectorAll('#pin-lock-screen .pin-card')].find(c => c.style.display === 'block' && document.getElementById('pin-lock-screen').style.display !== 'none');
            const scope = scopeSel ? document.querySelector(scopeSel) : (lock || sheet || document.querySelector('#settings-pane .settings-section:not([hidden])') || document.getElementById('settings-menu'));
            const primaries = scope ? [...scope.querySelectorAll('.btn--primary')].filter(b => vis(b)).map(b => b.textContent.trim()) : [];
            const unnamed = [];
            for (const el of (scope || document).querySelectorAll('button, input:not([type=hidden]), select, textarea, [role=switch]')) {
                if (!vis(el) || !el.checkVisibility()) continue;
                const name = (el.getAttribute('aria-label') || el.textContent || '').trim() || (el.labels && el.labels.length && el.labels[0].textContent.trim()) || el.getAttribute('title') || el.getAttribute('placeholder');
                if (!name) unnamed.push(el.id || el.tagName);
            }
            const text = document.body.innerText;
            const names = ['Ada', 'Tester', 'Liam', 'Maya', 'Noah', 'Fixture'].filter(n => new RegExp('\\b' + n + '\\b').test(text));
            const emptyText = (document.querySelector('#attendance-student-list .att-empty__text') || {}).textContent || '';
            return { small, mainSmall, low, sideways: se.scrollWidth > se.clientWidth, primaries, unnamed, names, emptyText, scope: scope ? (scope.id || '') : '' };
        }
}
