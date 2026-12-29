// ============================================
// Beta B03 (item i578): copy in, refresh and sample data. Ten tests (task file section 5).
// Every test opens the beta (/shopflow-beta/, the beta's settings as committed) with a fake webhook
// (WebhookStub, at an invented address) and the golden backup (tests/fixtures/golden.*.json, made-up
// data, locked with an invented phrase; see tests/fixtures/GOLDEN.md). No real data, no real secrets.
// ============================================

import fs from 'node:fs';
import path from 'node:path';
import { openApp, assert, pinClock, WebhookStub, waitForStartup, ROOT, startSites, NEW_YORK } from './harness.mjs';

const FIX = path.join(ROOT, 'tests/fixtures');
const GOLDEN_SYNC = fs.readFileSync(path.join(FIX, 'golden.sync.json'), 'utf8');
const GOLDEN_BACKUP_PATH = path.join(FIX, 'golden.backup.json');
const GOLDEN = JSON.parse(fs.readFileSync(path.join(FIX, 'golden.counts.json'), 'utf8'));
const PHRASE = 'golden-fake-phrase-0000';
const URL_FAKE = 'https://script.google.com/macros/s/FAKE-B03-WEBHOOK/exec';
const TOKEN_FAKE = 'fake-b03-token-7Q';
const PC_TIME = '2026-12-14T20:00:00.000Z';     // Dec 14, 2026, 3:00 PM New York
const IPAD_TIME = '2026-12-13T21:30:00.000Z';   // Dec 13, 2026, 4:30 PM New York
const LOCAL_ONLY = ['activityLog', 'alerts'];

const betaOf = base => base.replace('/shopflow/', '/shopflow-beta/');
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

// A stub whose Drive holds the golden file as both devices' sync files (the iPad's with another time)
function goldenStub() {
    const stub = new WebhookStub();
    stub.driveFiles.PC = { encryptedData: GOLDEN_SYNC, deviceId: 'PC', timestamp: PC_TIME, schemaVersion: GOLDEN.schemaVersion };
    stub.driveFiles.iPad = { encryptedData: GOLDEN_SYNC, deviceId: 'iPad', timestamp: IPAD_TIME, schemaVersion: GOLDEN.schemaVersion };
    return stub;
}

async function openBeta(browser, base, opts = {}) {
    const o = { stub: opts.stub || goldenStub(), timezoneId: NEW_YORK };
    if (opts.clockTime) o.clockTime = opts.clockTime;
    // the iPad profile: an iPad's navigator.userAgent (syncThisDevice reads it)
    if (opts.ipad) o.initScript = `Object.defineProperty(navigator, 'userAgent', { get: () => ${JSON.stringify(IPAD_UA)} });`;
    return openApp(browser, betaOf(base), o);
}

async function openBetaTab(page) {
    await page.evaluate(() => { router.navigate('settings'); });
    await page.waitForTimeout(150);
    await page.click('#settings-tab-btn-beta');
    await page.waitForFunction(() => !document.getElementById('beta-copy-card').hidden);
}

// Clicks a button of the card and waits for its result line (cleared first, so an old line never counts)
async function clickAndWait(page, selector) {
    await page.evaluate(() => { document.getElementById('beta-copy-status').textContent = ''; });
    await page.click(selector);
    return waitDone(page);
}

async function waitDone(page) {
    await page.waitForFunction(() => { const t = document.getElementById('beta-copy-status').textContent; return t && t !== 'Working…'; }, null, { timeout: 30000 });
    return page.textContent('#beta-copy-status');
}

// Copy in my data, by the screen, typing the secrets when asked
async function copyIn(page, file, { secrets = true } = {}) {
    await openBetaTab(page);
    if (secrets) {
        await page.fill('#beta-copy-url', URL_FAKE);
        await page.fill('#beta-copy-token', TOKEN_FAKE);
        await page.fill('#beta-copy-phrase', PHRASE);
    }
    await page.selectOption('#beta-copy-file', file);
    await page.evaluate(() => { document.getElementById('beta-copy-status').textContent = ''; });
    await page.click('#beta-copy-btn');
    return waitDone(page);
}

async function importFile(page, file, password) {
    await openBetaTab(page);
    await page.fill('#beta-file-password', password);
    await page.evaluate(() => { document.getElementById('beta-copy-status').textContent = ''; });
    await page.setInputFiles('#beta-file-input', file);
    return waitDone(page);
}

const tableCounts = page => page.evaluate(async () => {
    const out = {};
    for (const t of db.tables) out[t.name] = await t.count();
    return out;
});

// T4 (i627): every row of every table, so a copy-in of look-alike data (the golden file is the same
// sample, built on another day, with the same counts) can never pass for "nothing changed". The
// alerts and the activity log are left out: the app rebuilds and appends them by itself on each open.
const tableRows = page => page.evaluate(async () => {
    const out = {};
    for (const t of db.tables) if (t.name !== 'alerts' && t.name !== 'activityLog') out[t.name] = JSON.stringify(await t.toArray());
    return out;
});
function sameRows(got, want, label) {
    const bad = Object.keys(want).filter(t => got[t] !== want[t]);
    if (bad.length) throw new Error(`${label}: these tables' rows changed: ${bad.join(', ')}`);
    return true;
}

// The Data check's counts as the screen shows them (Settings > Data)
async function dataCheckCounts(page) {
    await page.evaluate(async () => {
        router.navigate('settings');
        pages.settings.setTab('data', [...document.querySelectorAll('#page-settings .tab-btn')].find(b => b.textContent === 'Data'));
        await pages.settings.renderDataCheck();
    });
    return page.evaluate(() => {
        const out = {};
        for (const tr of document.querySelectorAll('#data-check-body tr[data-table]')) out[tr.dataset.table] = Number(tr.querySelector('.data-check-total').textContent);
        out.__grand = Number(document.getElementById('data-check-grand').textContent);
        return out;
    });
}

function sameCounts(got, want, label) {
    const bad = Object.keys(want).filter(t => !LOCAL_ONLY.includes(t) && got[t] !== want[t]).map(t => `${t}: ${got[t]} (want ${want[t]})`);
    assert(bad.length === 0, `${label}: counts differ: ${bad.join(', ')}`);
}
const goldenGrand = Object.entries(GOLDEN.counts).filter(([t]) => !LOCAL_ONLY.includes(t)).reduce((s, [, n]) => s + n, 0);

// Calls that left the page for an outside host (everything the fake webhook saw)
const outsideCalls = stub => stub.calls.map(c => c.action);

export function b03Tests({ real }) {
    return [
        {
            name: 'beta B03 (i578) 1 golden copy-in: the Drive route and the file route each give exactly the golden backup\'s Data check counts, and the "Copied from …" line',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openBeta(browser, base);
                try {
                    const msg = await copyIn(page, 'PC');
                    assert(/^Copied from the PC file of Dec 14, 2026, 3:00\s?PM\.$/.test(msg), 'Drive route line: ' + msg);
                    assert(/^Copied from the PC file of Dec 14, 2026/.test(await page.textContent('#beta-copied-from')), 'the Copied from line is not on the card');
                    const shown = await page.textContent('#beta-copy-counts');
                    assert(shown.includes('students: 12') && shown.includes(`Total in synced tables: ${goldenGrand}`), 'the card does not show the Data check counts: ' + shown);
                    const dc = await dataCheckCounts(page);
                    sameCounts(dc, GOLDEN.counts, 'Drive route Data check');
                    assert(dc.__grand === goldenGrand, `Drive route total ${dc.__grand}, golden ${goldenGrand}`);
                    // The file route, on the same beta (Replace All again)
                    const msg2 = await importFile(page, GOLDEN_BACKUP_PATH, PHRASE);
                    assert(/^Copied from a backup file of Dec 14, 2026/.test(msg2), 'file route line: ' + msg2);
                    const dc2 = await dataCheckCounts(page);
                    sameCounts(dc2, GOLDEN.counts, 'file route Data check');
                    assert(dc2.__grand === goldenGrand, `file route total ${dc2.__grand}, golden ${goldenGrand}`);
                    assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); }
            }
        },
        {
            name: 'beta B03 (i578) 2 zero upload calls: through copy-in, refresh, sample data and an hour of use (timers advanced), only load_from_drive leaves the page, and Auto-Sync cannot be switched on',
            fn: async ({ browser, base }) => {
                const stub = goldenStub();
                const { page, errors, context } = await openBeta(browser, base, { stub, clockTime: '2026-12-15T15:00:00.000Z' });
                const outside = [];
                context.on('request', r => { const u = r.url(); if (!u.startsWith(betaOf(base).replace(/\/shopflow-beta\/$/, '')) && !/fonts\.g/.test(u)) outside.push(u); });
                try {
                    await copyIn(page, 'PC');
                    // practice changes, then Refresh by Sync Now (row #260)
                    await page.evaluate(async () => { await db.students.update(1, { firstName: 'Changed' }); });
                    await page.evaluate(() => driveSyncNow());
                    await page.waitForFunction(() => !document.getElementById('beta-refresh-sheet').hidden);
                    await clickAndWait(page, '#beta-refresh-go');
                    await page.evaluate(() => { window.confirm = () => true; });
                    await clickAndWait(page, '#beta-sample-btn');
                    // an hour of use: saves, every push path, timers run
                    await page.evaluate(async () => {
                        for (let i = 0; i < 5; i++) await db.events.add({ title: 'Fake hour event ' + i, date: '2026-12-15', category: 'general' });
                        driveSync.markDirty();
                        await driveSync.push({ manual: true });
                        driveSync._dirty = true;
                        await driveSync.push();
                        await driveSyncUploadOnly();
                        await driveSyncPull.checkOnLoad();
                        await driveSyncPull.checkOnLoad({ manual: true });
                    });
                    await page.clock.fastForward('01:00:00');
                    await page.waitForTimeout(500);
                    // Auto-Sync (row #260): shown off and disabled; forcing it changes nothing
                    await page.evaluate(() => { router.navigate('settings'); pages.settings.setTab('data', [...document.querySelectorAll('#page-settings .tab-btn')].find(b => b.textContent === 'Data')); pages.settings.initDriveSyncToggle(); });
                    const sw = await page.evaluate(() => {
                        const t = document.getElementById('drive-sync-toggle');
                        const before = { checked: t.checked, disabled: t.disabled, why: !document.getElementById('drive-sync-beta-off').hidden };
                        t.disabled = false; t.checked = true; t.dispatchEvent(new Event('change'));
                        return { ...before, after: t.checked, saved: appStorage.local.getItem('drive-sync-enabled') };
                    });
                    assert(!sw.checked && sw.disabled && sw.why && !sw.after && sw.saved !== 'true', 'Auto-Sync switch: ' + JSON.stringify(sw));
                    const actions = outsideCalls(stub);
                    assert(actions.length === 2 && actions.every(a => a === 'load_from_drive'), 'calls that left the page: ' + actions.join(', '));
                    assert(outside.every(u => u.startsWith('https://script.google.com/')) && outside.length === 2, 'requests to outside hosts: ' + outside.join(' | '));
                    assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); }
            }
        },
        {
            name: 'beta B03 (i578) 3 Refresh warns with the right count: k changes after a copy-in give n = k; Cancel changes nothing; Refresh replaces everything',
            fn: async ({ browser, base }) => {
                const { page, errors, context, stub } = await openBeta(browser, base);
                try {
                    await copyIn(page, 'PC');
                    await page.waitForTimeout(20);
                    // k = 4: a changed student, a new event, a finished task, a deleted (soft) note
                    await page.evaluate(async () => {
                        await db.students.update(1, { firstName: 'Changed' });
                        await db.events.add({ title: 'Fake practice event', date: '2026-12-15', category: 'general' });
                        await db.tasks.update(1, { status: 'completed' });
                        await db.notes.update(1, { deletedAt: new Date().toISOString() });
                    });
                    await page.evaluate(() => driveSyncNow());   // Sync Now opens the sheet in the beta
                    await page.waitForFunction(() => !document.getElementById('beta-refresh-sheet').hidden);
                    const text = await page.textContent('#beta-refresh-text');
                    assert(text === 'This replaces everything in the beta, including the 4 changes you made here. Accommodation flags saved on this device stay.', 'sheet: ' + text);
                    const before = await tableCounts(page);
                    await page.click('#beta-refresh-cancel');
                    assert(await page.evaluate(() => document.getElementById('beta-refresh-sheet').hidden), 'Cancel did not close the sheet');
                    const after = await tableCounts(page);
                    assert(JSON.stringify(before) === JSON.stringify(after), 'Cancel changed the data');
                    assert(await page.evaluate(async () => (await db.students.get(1)).firstName) === 'Changed', 'Cancel undid a change');
                    assert(stub.callsFor('load_from_drive').length === 1, 'Cancel asked the webhook');
                    await page.click('#beta-refresh-btn');
                    await page.waitForFunction(() => !document.getElementById('beta-refresh-sheet').hidden);
                    const msg = await clickAndWait(page, '#beta-refresh-go');
                    assert(/^Copied from the PC file/.test(msg), 'Refresh: ' + msg);
                    sameCounts(await tableCounts(page), GOLDEN.counts, 'after Refresh');
                    assert(await page.evaluate(async () => (await db.students.get(1)).firstName) !== 'Changed', 'Refresh kept a practice change');
                    assert(await page.evaluate(() => betaCopy.changesSince()) === 0, 'after Refresh n is not 0');
                    assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); }
            }
        },
        {
            name: 'beta B03 (i578) 4 a half-finished copy rolls back: an error, or the page closing, in the middle of the replace leaves the beta\'s previous data intact, table by table',
            fn: async ({ browser, base }) => {
                pinClock('2026-12-16T11:00:00-05:00');   // I632: Node's and the browser's clock on one school-day instant, so the day it seeds is the day it checks on any date, in any zone
                const { page, errors, context } = await openBeta(browser, base);
                try {
                    await openBetaTab(page);
                    await clickAndWait(page, '#beta-sample-btn');
                    // the app adds its own automatic tasks and alerts when it opens: count after a reopen
                    const reopen = async () => { await page.reload({ waitUntil: 'load' }); await waitForStartup(page); await page.waitForTimeout(1000); };
                    await reopen();
                    const before = await tableCounts(page);
                    const beforeRows = await tableRows(page);
                    const name1 = await page.evaluate(async () => (await db.students.get(1)).name);
                    // (a) the replace throws half-way (after several tables were cleared and refilled)
                    await page.evaluate(() => { let n = 0; betaCopy._testHook = async () => { if (++n === 8) throw new Error('fake failure half-way'); }; });
                    const msg = await copyIn(page, 'PC');
                    assert(/Nothing was changed/.test(msg), 'no plain error line: ' + msg);
                    assert(JSON.stringify(await tableCounts(page)) === JSON.stringify(before), 'a failed replace changed the counts');
                    assert(sameRows(await tableRows(page), beforeRows, 'after the error half-way'));
                    // (b) the page closes half-way: reload in the middle of the transaction. T4 (i627): the hook
                    // keeps the transaction busy with database reads until the page goes. It must never await a
                    // timer: IndexedDB commits a transaction that has no request pending, so the old 5-second
                    // wait committed the first eight tables (students to checkpoints) with the golden file's
                    // rows before the reload. The golden file is this same sample built around Dec 14, so the
                    // counts matched and only the date-based alerts showed it (4 before, 0 after from Dec 18).
                    await page.evaluate(() => { let n = 0; betaCopy._testHook = async () => { if (++n === 8) { location.reload(); for (;;) await db.students.count(); } }; });
                    await openBetaTab(page);
                    await page.click('#beta-copy-btn');
                    await page.waitForEvent('load', { timeout: 30000 });
                    await waitForStartup(page);
                    await page.waitForTimeout(1000);
                    const after = await tableCounts(page);
                    assert(JSON.stringify(after) === JSON.stringify(before), 'after closing half-way: ' + JSON.stringify({ before, after }));
                    assert(sameRows(await tableRows(page), beforeRows, 'after closing half-way'));
                    assert(await page.evaluate(async () => (await db.students.get(1)).name) === name1, 'a record changed');
                    assert(await page.evaluate(async () => (await betaCopy.info()).route) === 'sample', 'the copy details changed');
                    assert(real(errors).filter(e => !/fake failure/.test(e)).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); }
            }
        },
        {
            name: 'beta B03 (i578) 5 the beta stamp: after a copy-in the epoch keeps identity-uid- and uid mode, carries +beta and a beta field; a file made in the beta is refused by today\'s app',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openBeta(browser, base);
                let betaSync, betaExport;
                try {
                    await copyIn(page, 'PC');
                    const r = await page.evaluate(async () => {
                        const row = await db.settings.get('sync-epoch');
                        const sync = await driveSync.buildSyncFile();
                        const exp = await pages.settings.buildExportData();
                        return { local: await localSyncEpoch(), uid: await identity.uidMode(), beta: row.value.beta, syncEpochRow: sync.settings.find(s => s.key === 'sync-epoch').value.id, syncEpoch: syncEpochOf(sync), exportEpoch: syncEpochOf(exp), sync: JSON.stringify(sync), exp: JSON.stringify(exp) };
                    });
                    assert(r.local === GOLDEN.epoch + '+beta', 'local epoch ' + r.local);
                    assert(r.local.startsWith('identity-uid-') && r.uid === true, 'uid mode lost: ' + JSON.stringify({ local: r.local, uid: r.uid }));
                    assert(r.beta && r.beta.route === 'drive' && r.beta.file === 'PC' && r.beta.sourceEpoch === GOLDEN.epoch && r.beta.fileTime === PC_TIME, 'beta field: ' + JSON.stringify(r.beta));
                    assert(r.syncEpochRow === GOLDEN.epoch + '+beta/f2' && r.syncEpoch === GOLDEN.epoch + '+beta' && r.exportEpoch === GOLDEN.epoch + '+beta', 'payload epochs: ' + JSON.stringify([r.syncEpochRow, r.syncEpoch, r.exportEpoch]));
                    betaSync = r.sync; betaExport = r.exp;
                    assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); }
                // Today's app (settings off) on the golden's epoch refuses both beta payloads
                const { server, base: todayBase } = await startSites({ '/shopflow/': { dir: ROOT, build: 'today' } });
                try {
                    const t = await openApp(browser, todayBase, { timezoneId: NEW_YORK });
                    try {
                        const out = await t.page.evaluate(async ({ s, e, epoch }) => {
                            await db.settings.put({ key: 'sync-epoch', value: { id: epoch, at: new Date().toISOString() } });
                            const pulled = await driveSync.applyPulledData(JSON.parse(s), new Date().toISOString());
                            const merge = await pages.settings._validateImport(JSON.parse(e), 'merge');
                            return { pulled, merge };
                        }, { s: betaSync, e: betaExport, epoch: GOLDEN.epoch });
                        assert(out.pulled === 'refused' && /Only Replace All/.test(out.merge || ''), 'today\'s app took a beta file: ' + JSON.stringify(out));
                    } finally { await t.context.close(); }
                } finally { server.close(); }
            }
        },
        {
            name: 'beta B03 (i578) 6 sample data: loads on an empty beta, every page opens without an error, and every address is @example.test',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openBeta(browser, base);
                try {
                    await openBetaTab(page);
                    const msg = await clickAndWait(page, '#beta-sample-btn');
                    assert(/^Sample data \(made up\), loaded/.test(msg), 'sample: ' + msg);
                    const c = await tableCounts(page);
                    for (const t of ['classes', 'students', 'teams', 'activities', 'checkpoints', 'submissions', 'skillLevels', 'certifications', 'inventory', 'events', 'tasks', 'attendance'])
                        assert(c[t] > 0, `the sample has no ${t}`);
                    const cover = await page.evaluate(async () => ({
                        colors: new Set((await db.classes.toArray()).map(x => x.color)).size,
                        levels: [...new Set((await db.skillLevels.toArray()).map(x => x.level))].sort().join(',')
                    }));
                    assert(cover.colors === 4 && cover.levels === 'Advanced,Beginning,Developing,Proficient', 'coverage: ' + JSON.stringify(cover));
                    const ALL = ['dashboard', 'students', 'student-detail', 'attendance', 'teams', 'team-detail', 'activities', 'activity-detail', 'activity-edit', 'checkpoint', 'inventory', 'calendar', 'tasks', 'progress', 'skills', 'settings'];
                    const notShown = [];
                    for (const p of ALL) {
                        await page.evaluate(p => {
                            if (p === 'activity-detail') return pages.activityDetail.open(1);
                            router.navigate(p, p === 'student-detail' ? 1 : p === 'team-detail' ? 1 : undefined);
                        }, p);
                        // B15 (i619) fix 1: today's Teams, Assignments and Progress routes open the course page
                        const home = { teams: 'course', activities: 'course', progress: 'course' }[p] || p;
                        await page.waitForTimeout(home === p ? 250 : 600);
                        if (!(await page.evaluate(p => { const s = document.getElementById('page-' + p); return !!s && s.getClientRects().length > 0; }, home))) notShown.push(p);
                    }
                    assert(notShown.length === 0, 'pages that did not open: ' + notShown.join(', '));
                    const addresses = await page.evaluate(async () => {
                        const all = [];
                        for (const t of db.tables) all.push(JSON.stringify(await t.toArray()));
                        return [...all.join('\n').matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)].map(m => m[0]);
                    });
                    assert(addresses.length > 0 && addresses.every(a => a.endsWith('@example.test')), 'addresses: ' + addresses.filter(a => !a.endsWith('@example.test')).join(', '));
                    assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); }
            }
        },
        {
            name: 'beta B03 (i578) 7 secrets stay put: the webhook address, token and phrase are only in the beta\'s namespace, and in no export, sync file, database, log, screen or would-send record',
            fn: async ({ browser, base }) => {
                const { page, errors, logs, context, stub } = await openBeta(browser, base);
                try {
                    await copyIn(page, 'PC');
                    const r = await page.evaluate(async () => {
                        const ls = {};
                        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = localStorage.getItem(k); }
                        const tables = [];
                        for (const t of db.tables) tables.push(JSON.stringify(await t.toArray()));
                        for (const t of backupDb.tables) tables.push(JSON.stringify(await t.toArray()));
                        const inputs = [...document.querySelectorAll('input')].map(i => i.value).join('\n');
                        return { ls, exp: JSON.stringify(await pages.settings.buildExportData()), sync: JSON.stringify(await driveSync.buildSyncFile()), db: tables.join('\n'), screen: document.body.innerText + '\n' + inputs };
                    });
                    const where = s => Object.entries(r.ls).filter(([, v]) => String(v).includes(s)).map(([k]) => k).sort();
                    assert(JSON.stringify(where(URL_FAKE)) === JSON.stringify(['ShopFlowBeta:beta-copy-webhook']), 'the address is kept under ' + where(URL_FAKE));
                    assert(JSON.stringify(where(TOKEN_FAKE)) === JSON.stringify(['ShopFlowBeta:beta-copy-token']), 'the token is kept under ' + where(TOKEN_FAKE));
                    assert(JSON.stringify(where(PHRASE)) === JSON.stringify(['ShopFlowBeta:beta-copy-phrase']), 'the phrase is kept under ' + where(PHRASE));
                    for (const [label, text] of [['export', r.exp], ['sync file', r.sync], ['databases', r.db], ['screen', r.screen], ['console', logs.join('\n')]]) {
                        for (const s of [URL_FAKE, TOKEN_FAKE, PHRASE]) assert(!text.includes(s), `a secret is in the ${label}`);
                    }
                    // The only call: the one read, to the address she typed, with her token (no phrase ever leaves)
                    assert(stub.calls.length === 1 && stub.calls[0].body.token === TOKEN_FAKE && !JSON.stringify(stub.calls[0].body).includes(PHRASE), 'calls: ' + stub.calls.length);
                    assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); }
            }
        },
        {
            name: 'beta B03 (i578) 8 a bad download replaces nothing: a failed request, an empty reply, a cut-off file, a wrong phrase and a wrong format, by the Drive route and the file route',
            fn: async ({ browser, base }) => {
                const stub = goldenStub();
                const { page, errors, context } = await openBeta(browser, base, { stub });
                const tmp = fs.mkdtempSync(path.join(ROOT, 'tests', '.b03-'));
                try {
                    await openBetaTab(page);
                    await clickAndWait(page, '#beta-sample-btn');
                    const before = await tableCounts(page);
                    await page.evaluate(() => { window.__replaceCalls = 0; const orig = betaCopy.replace; betaCopy.replace = function() { window.__replaceCalls++; return orig.apply(this, arguments); }; });
                    const wrongFormat = await page.evaluate(p => secureStorage.encrypt(JSON.stringify({ hello: 'not a backup', schemaVersion: 1 }), p, { compact: true }), PHRASE);
                    const ok = { status: 'success', deviceId: 'PC', timestamp: PC_TIME };
                    const drive = [
                        ['failed request', () => stub.sequence('load_from_drive', [{ status: 'error', message: 'Fake failure' }])],
                        ['lost reply', () => stub.sequence('load_from_drive', [{ raw: '<html>lost</html>' }, { raw: '<html>lost</html>' }])],
                        ['empty reply', () => stub.sequence('load_from_drive', [{ ...ok, encryptedData: '' }])],
                        ['cut-off file', () => stub.sequence('load_from_drive', [{ ...ok, encryptedData: GOLDEN_SYNC.slice(0, Math.floor(GOLDEN_SYNC.length / 2)) }])],
                        ['wrong format', () => stub.sequence('load_from_drive', [{ ...ok, encryptedData: wrongFormat }])]
                    ];
                    let first = true;
                    for (const [label, arm] of drive) {
                        arm();
                        const msg = await copyIn(page, 'PC', { secrets: first });
                        first = false;
                        assert(/Nothing was changed/.test(msg), `Drive route, ${label}: no plain error line: ${msg}`);
                        assert(JSON.stringify(await tableCounts(page)) === JSON.stringify(before), `Drive route, ${label}: the data changed`);
                    }
                    // wrong phrase
                    await page.evaluate(() => appStorage.local.setItem('beta-copy-phrase', 'not-the-fake-phrase'));
                    const wp = await copyIn(page, 'PC', { secrets: false });
                    assert(/would not unlock/.test(wp), 'Drive route, wrong phrase: ' + wp);
                    assert(JSON.stringify(await tableCounts(page)) === JSON.stringify(before), 'Drive route, wrong phrase: the data changed');
                    // The file route: empty, cut off, wrong password, wrong format
                    const files = {
                        'empty file': '',
                        'cut-off file': fs.readFileSync(GOLDEN_BACKUP_PATH, 'utf8').slice(0, 5000),
                        'wrong format': wrongFormat
                    };
                    for (const [label, text] of Object.entries(files)) {
                        const f = path.join(tmp, label.replace(/\W+/g, '-') + '.json');
                        fs.writeFileSync(f, text);
                        const msg = await importFile(page, f, PHRASE);
                        assert(/Nothing was changed/.test(msg), `file route, ${label}: ${msg}`);
                        assert(JSON.stringify(await tableCounts(page)) === JSON.stringify(before), `file route, ${label}: the data changed`);
                    }
                    const msg = await importFile(page, GOLDEN_BACKUP_PATH, 'not-the-password');
                    assert(/would not unlock/.test(msg), 'file route, wrong password: ' + msg);
                    assert(JSON.stringify(await tableCounts(page)) === JSON.stringify(before), 'file route, wrong password: the data changed');
                    assert(await page.evaluate(() => window.__replaceCalls) === 0, 'the replace step started for a bad file');
                    assert(await page.evaluate(async () => (await betaCopy.info()).route) === 'sample', 'the copy details changed');
                    assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
            }
        },
        {
            name: 'beta B03 (i578) 9 imports never turn syncing on: after a copy-in and Import JSON by Replace All, Sync Setup Only and Merge of a backup made with sync on and its own sync target, Auto-Sync is off and disabled and the beta\'s sync settings are unchanged',
            fn: async ({ browser, base }) => {
                const { page, errors, context } = await openBeta(browser, base);
                const OTHER = 'https://script.google.com/macros/s/FAKE-OTHER-TARGET/exec';
                const syncState = () => page.evaluate(() => {
                    const out = {};
                    for (const k of appStorage.local.keys().sort()) if (/webhook|drive-sync|sync|upload/.test(k)) out[k] = appStorage.local.getItem(k);
                    return out;
                });
                const importAs = async (mode, data) => {
                    await page.evaluate(async ({ mode, data }) => { pages.settings._importStaged = data; await pages.settings.executeImport(mode); }, { mode, data });
                    await page.waitForEvent('load', { timeout: 15000 }).catch(() => {});
                    await waitForStartup(page);
                };
                const check = async (label, want) => {
                    const got = await syncState();
                    assert(JSON.stringify(got) === JSON.stringify(want), `${label}: sync settings changed: ${JSON.stringify({ want, got })}`);
                    await page.evaluate(() => { router.navigate('settings'); pages.settings.initDriveSyncToggle(); });
                    const t = await page.evaluate(() => ({ checked: document.getElementById('drive-sync-toggle').checked, disabled: document.getElementById('drive-sync-toggle').disabled }));
                    assert(!t.checked && t.disabled, `${label}: Auto-Sync is ${JSON.stringify(t)}`);
                };
                try {
                    // Even a forced "on" is put back off when the beta opens
                    await page.evaluate(() => appStorage.local.setItem('drive-sync-enabled', 'true'));
                    await page.reload({ waitUntil: 'load' });
                    await waitForStartup(page);
                    await copyIn(page, 'PC');
                    const want = await syncState();
                    assert(want['drive-sync-enabled'] === 'false', 'after opening and copying in, drive-sync-enabled is ' + want['drive-sync-enabled']);
                    await check('copy-in', want);
                    const withTarget = d => ({ ...d, webhooks: { absent: OTHER, wildcat: OTHER }, webhookUrl: OTHER });
                    // Replace All: the golden backup, with its own sync target
                    const golden = await page.evaluate(async p => JSON.parse(await secureStorage.decrypt(await (await fetch('tests/fixtures/golden.backup.json')).text(), p)), PHRASE);
                    await importAs('replace', withTarget(golden));
                    await check('Replace All', want);
                    // Merge: a backup made in the beta (same epoch), with a sync target
                    const own = await page.evaluate(() => pages.settings.buildExportData());
                    await importAs('merge', withTarget(own));
                    await check('Merge', want);
                    // Sync Setup Only: on sample data (before the identity cutover, where Setup runs)
                    await openBetaTab(page);
                    await clickAndWait(page, '#beta-sample-btn');
                    const sample = await page.evaluate(() => betaCopy.sampleData(getTodayString()));
                    await importAs('setup', withTarget(sample));
                    await check('Sync Setup Only', want);
                    assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); }
            }
        },
        {
            name: 'beta B03 (i578) 10 the right device name: "PC file" sends requestingDevice "iPad" and "iPad file" sends "PC", on a PC and on an iPad profile; the Copied from line names the file picked',
            fn: async ({ browser, base }) => {
                for (const ipad of [false, true]) {
                    const stub = goldenStub();
                    const { page, errors, context } = await openBeta(browser, base, { stub, ipad });
                    try {
                        const device = await page.evaluate(() => syncThisDevice());
                        assert(device === (ipad ? 'iPad' : 'PC'), 'profile: ' + device);
                        await openBetaTab(page);
                        assert(await page.inputValue('#beta-copy-file') === device, 'the default file is not this device\'s');
                        const pc = await copyIn(page, 'PC');
                        assert(stub.calls.at(-1).body.requestingDevice === 'iPad', `${device}: "PC file" sent ${stub.calls.at(-1).body.requestingDevice}`);
                        assert(/^Copied from the PC file of Dec 14, 2026, 3:00\s?PM\.$/.test(pc), `${device}: PC line: ${pc}`);
                        const ip = await copyIn(page, 'iPad', { secrets: false });
                        assert(stub.calls.at(-1).body.requestingDevice === 'PC', `${device}: "iPad file" sent ${stub.calls.at(-1).body.requestingDevice}`);
                        assert(/^Copied from the iPad file of Dec 13, 2026, 4:30\s?PM\.$/.test(ip), `${device}: iPad line: ${ip}`);
                        assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                    } finally { await context.close(); }
                }
            }
        },
        {
            name: 'beta B03 (i578) 11 walk of Settings > Data in the beta: sync line and no pull on open (#31, #32), backup failure line (#36), sync paused (#262), Data check (#264), Look still a read (#265), Release Check (#266), Export JSON writes a local file only (#269), Auto-Backups keep 6 with the size cap (#279), export reminder (#29)',
            fn: async ({ browser, base }) => {
                const { page, errors, context, stub } = await openBeta(browser, base);
                try {
                    await copyIn(page, 'PC');
                    const calls0 = stub.calls.length;
                    // #264: the Data check equals the golden (before the dashboard adds its automatic tasks)
                    sameCounts(await dataCheckCounts(page), GOLDEN.counts, 'Data check');
                    // #31, #32: the dashboard's sync line renders; pull on open does nothing
                    await page.evaluate(() => router.navigate('dashboard'));
                    await page.waitForTimeout(400);
                    const line = await page.evaluate(() => { const el = document.getElementById('dashboard-sync-line'); return el ? el.textContent : null; });
                    assert(line !== null, 'no sync line on the dashboard');
                    assert(await page.evaluate(() => driveSyncPull.checkOnLoad()) === 'disabled', 'pull on open ran in the beta');
                    // #36: a failed automatic backup shows on the dashboard
                    await page.evaluate(() => { appStorage.local.setItem('auto-backup-last-failure', JSON.stringify({ at: new Date().toISOString(), message: 'fake failure' })); pages.dashboard.renderBackupFailure(); });
                    // #262: the sync paused message shows on the sync card and in the Data check
                    await page.evaluate(() => { router.navigate('settings'); pages.settings.setTab('data', [...document.querySelectorAll('#page-settings .tab-btn')].find(b => b.textContent === 'Data')); driveSync.setSyncPaused('Sync paused: fake message.'); });
                    assert(await page.isVisible('#drive-sync-paused'), 'the sync paused line is hidden');
                    await page.evaluate(() => driveSync.setSyncPaused(null));
                    // #266: Release Check renders
                    await page.evaluate(() => releaseCheck.render());
                    // #265: the Look reads the other device's copy and changes nothing (with the app's own sync fields typed in)
                    const before = await tableCounts(page);
                    await page.evaluate(({ url, token, phrase }) => { appStorage.local.setItem('webhook_absent', url); appStorage.local.setItem('webhook_token', token); appStorage.local.setItem('drive-sync-password', phrase); }, { url: URL_FAKE, token: TOKEN_FAKE, phrase: PHRASE });
                    await page.evaluate(() => driveSyncLook.run());
                    assert(/Sync-epoch/.test(await page.textContent('#drive-look-result')), 'the Look showed: ' + await page.textContent('#drive-look-result'));
                    assert(JSON.stringify(await tableCounts(page)) === JSON.stringify(before), 'the Look changed the data');
                    assert(stub.calls.slice(calls0).every(c => c.action === 'load_from_drive'), 'the walk sent: ' + stub.calls.slice(calls0).map(c => c.action));
                    // #269: Export JSON downloads an encrypted file, and nothing is sent
                    const callsBefore = stub.calls.length;
                    const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => pages.settings.exportData())]);
                    const text = fs.readFileSync(await dl.path(), 'utf8');
                    assert(/"isEncrypted":true/.test(text) && stub.calls.length === callsBefore, 'Export JSON: ' + text.slice(0, 40));
                    // #29: the export was recorded (the reminder's clock)
                    assert(await page.evaluate(async () => !!(await db.settings.get('last-manual-export')) || !!appStorage.local.getItem('last-manual-export')), 'the export was not recorded');
                    // #279: the beta keeps 6 Auto-Backups (14 in her live app), and the size cap still applies
                    const ab = await page.evaluate(async () => {
                        for (let i = 0; i < 9; i++) await autoBackup.save('b03-' + i);
                        const kept = await backupDb.backups.count();
                        const cap = autoBackup.MAX_TOTAL_CHARS;
                        autoBackup.MAX_TOTAL_CHARS = 1;   // every snapshot is over: only the newest stays
                        await autoBackup.prune(null);
                        const afterCap = await backupDb.backups.count();
                        autoBackup.MAX_TOTAL_CHARS = cap;
                        return { max: autoBackup.MAX_BACKUPS, kept, afterCap };
                    });
                    assert(ab.max === 6 && ab.kept === 6 && ab.afterCap === 1, 'Auto-Backups: ' + JSON.stringify(ab));
                    assert(real(errors).length === 0, 'page errors: ' + real(errors).join(' | '));
                } finally { await context.close(); }
            }
        }
    ];
}
