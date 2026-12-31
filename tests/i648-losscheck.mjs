// ============================================
// I648 (i648): tests for the counts-only loss check (tools/i648-losscheck.js)
// The script is read only: it opens the app's two databases read-only, downloads the two Drive
// sync copies through the stubbed webhook, and prints counts and internal ids only.
// Invented data only: the harness's fake roster, renamed to STU-TEST ids; "Fake criterion" names.
// Run: TZ=America/New_York node tests/i648-losscheck.mjs ["filter" …]
//      TZ=Asia/Tokyo SHOPFLOW_TEST_TZ=Asia/Tokyo node tests/i648-losscheck.mjs
// I648_BREAK=1 runs the tests against a deliberately broken copy (the drop is ignored).
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, WebhookStub, openApp, waitForStartup, seedFakeData, run, assert, NEW_YORK } from './harness.mjs';

const SCRIPT_PATH = path.join(ROOT, 'tools', 'i648-losscheck.js');
let SCRIPT = fs.readFileSync(SCRIPT_PATH, 'utf8');
if (process.env.I648_BREAK) {
    const from = 'if (nowCount >= p.scored.size) continue;';
    const n = SCRIPT.split(from).length - 1;
    if (n !== 1) throw new Error('I648_BREAK: the line to break was found ' + n + ' times');
    SCRIPT = SCRIPT.replace(from, 'if (true) continue;');
    console.log('I648_BREAK: the comparison now ignores every drop');
}

const PW = 'fake-sync-pass-9';
const TOKEN = 'fake-token-i648';
const HOOK = 'https://script.google.com/macros/s/FAKE-I648/exec';
const SYNC_LS = { 'drive-sync-enabled': 'true', 'drive-sync-password': PW, webhook_absent: HOOK, webhook_token: TOKEN };
const CRIT = ['Fake criterion one', 'Fake criterion two', 'Fake criterion three'];
const LEVELS = ['Got it', 'Almost', 'Not yet'];
// Nothing of these may ever appear in the check's output
const FORBIDDEN = ['STU-TEST', '@example.test', 'Ada', 'Tester', 'Liam', 'Maya', 'Noah', 'Fixture', 'Sample', 'Fake criterion', 'Got it', 'Almost', 'Not yet', 'Test Activity', PW, TOKEN, 'FAKE-I648', 'script.google'];

async function setup(page) {
    const ids = await seedFakeData(page);
    await page.evaluate(async ({ aid, CRIT, LEVELS }) => {
        for (const s of await db.students.toArray()) {
            if (!/^STU-TEST-\d+$/.test(s.anonId || '')) continue;
            await db.students.update(s.id, { firstName: s.anonId, lastName: '', name: s.anonId, email: s.anonId.toLowerCase() + '@example.test' });
        }
        await db.activities.update(aid, { scoringType: 'rubric', rubric: { levels: LEVELS, criteria: CRIT.map(name => ({ name })) } });
        pages.activityDetail._data = pages.activityDetail._data || { allStudents: [] };
    }, { aid: ids.activityId, CRIT, LEVELS });
    return ids;
}
// The real rubric button (saveRubricScore); tapping the same level again resets the criterion
async function score(page, aid, sid, ci, li = 0) {
    await page.evaluate(({ aid, sid, c, l }) => pages.activityDetail.saveRubricScore(aid, sid, c, l), { aid, sid, c: CRIT[ci], l: LEVELS[li] });
    await page.waitForTimeout(30);
}
const asIPad = page => page.evaluate(() => { window.syncThisDevice = () => 'iPad'; });
const push = page => page.evaluate(async () => { driveSync._dirty = true; return driveSync.push({ manual: true }); });
const snapshot = (page, slot = 'noon') => page.evaluate(s => autoBackup.save(s), slot);
// The real pull of the other device's Drive copy (as Sync Now's download does)
const pull = page => page.evaluate(() => driveSyncPull.checkOnLoad({ manual: true }));
async function pinRealPull(page) {
    // A pull right after the upload can share its timestamp; clear the pull clock so it applies
    await page.evaluate(() => localStorage.removeItem('last-drive-sync-remote-ts'));
    const r = await pull(page);
    assert(r === 'applied', 'pull not applied: ' + r);
}

// Every table of both databases, the database list and localStorage, read with raw IndexedDB
const DUMP = async () => {
    const list = indexedDB.databases ? (await indexedDB.databases()).map(d => d.name + '@' + d.version).sort() : [];
    const listText = list.join(',');
    const out = { list: listText, ls: JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])) };
    for (const name of ['EngineeringSecondBrain', 'EngineeringSecondBrain_Backups']) {
        if (!list.some(x => x.startsWith(name + '@'))) continue;
        const idb = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        for (const st of [...idb.objectStoreNames]) {
            out[name + '.' + st] = JSON.stringify(await new Promise((res, rej) => { const r = idb.transaction(st, 'readonly').objectStore(st).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
        }
        idb.close();
    }
    return out;
};

// Closes the app page and opens the manifest (no app code) in the same browser profile, then
// runs the exact script text there. Checks that nothing changed and nothing was uploaded.
async function runCheck(dev, { where = 'manifest.json', base } = {}) {
    await dev.page.close();
    const page = await dev.context.newPage();
    const logs = [];
    page.on('console', m => logs.push(m.text()));
    await page.goto(base + where, { waitUntil: 'load' });
    if (where === 'manifest.json') assert(await page.evaluate(() => typeof db === 'undefined' && typeof Dexie === 'undefined'), 'app code ran on the manifest page');
    const before = await page.evaluate(DUMP);
    const callsBefore = dev.stub.calls.length;
    const text = await page.evaluate(t => eval(t), SCRIPT);
    const after = await page.evaluate(DUMP);
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) assert(before[k] === after[k], 'the check changed ' + k);
    const newCalls = dev.stub.calls.slice(callsBefore);
    assert(newCalls.every(c => c.action === 'load_from_drive'), 'the check called ' + newCalls.map(c => c.action).join(','));
    const printed = logs.join('\n');
    assert(printed.includes(text), 'the console output is not the returned text');
    for (const f of FORBIDDEN) assert(!printed.includes(f), 'the output contains a forbidden string (' + f.slice(0, 4) + '…)');
    dev.page = page;
    if (process.env.I648_SHOW) console.log('      ' + text.split('\n').join('\n      '));
    return { text, calls: newCalls, lines: text.split('\n') };
}
// "assignment A · student S: before B, now N · <copy>[ · moved…]" lines
function pairs(text) {
    return [...text.matchAll(/^ {2}assignment (\S+) · student (\S+): before (\d+), now (\d+) · (.*)$/gm)].map(m => ({ aid: m[1], sid: m[2], before: +m[3], now: +m[4], rest: m[5], moved: /moved to an earlier attempt/.test(m[5]) }));
}
const fixTree = page => page.evaluate(() => typeof rubricMerge !== 'undefined');
const errs = list => list.filter(e => !/Failed to fetch|net::|fonts|phosphor/i.test(e));

const tests = [
    {
        name: 'I648 1: planted loss by a real sync (path f), found in a snapshot and in both Drive copies; reset is a candidate; a new form attempt is moved (id mode)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const pc = await openApp(browser, base, { stub, localStorageInit: SYNC_LS });
            const ipad = await openApp(browser, base, { stub, localStorageInit: SYNC_LS });
            await asIPad(ipad.page);
            const ids = await setup(pc.page);
            await setup(ipad.page);
            const aid = ids.activityId, [s1, s2, s3, s4] = ids.studentIds;
            const fixed = await fixTree(pc.page);
            // PC: S1 all three, S2 one, S4 all three; snapshot; S2 a second; upload
            for (const c of [0, 1, 2]) await score(pc.page, aid, s1, c);
            await score(pc.page, aid, s2, 0);
            for (const c of [0, 1, 2]) await score(pc.page, aid, s4, c);
            assert(await snapshot(pc.page), 'snapshot failed');
            await score(pc.page, aid, s2, 1);
            assert(await push(pc.page), 'PC upload failed');
            // iPad (never pulled): one tap on S1 (newer row, one criterion); S3 two; upload
            await pc.page.waitForTimeout(20);
            await score(ipad.page, aid, s1, 0);
            await score(ipad.page, aid, s3, 0);
            await score(ipad.page, aid, s3, 1);
            assert(await push(ipad.page), 'iPad upload failed');
            // PC: the real pull of the iPad's copy (path f), then her own reset of S3's second criterion
            await pinRealPull(pc.page);
            await score(pc.page, aid, s3, 1);   // same level again = reset
            // PC: a newer form response for S4 moves its graded scores into attempts[]
            const r = await pc.page.evaluate(async ({ aid, sid }) => {
                const act = await db.activities.get(aid);
                const ex = await db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).first();
                return formImport.applyResponse(act, sid, { timestamp: '2027-06-01T12:00:00Z', answers: [] }, ex);
            }, { aid, sid: s4 });
            assert(r === 'new-attempt', 'form response: ' + r);
            const s1now = await pc.page.evaluate(({ aid, sid }) => db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).first().then(x => Object.keys(x.rubricScores || {}).length), { aid, sid: s1 });
            assert(s1now === (fixed ? 3 : 1), `S1 after the pull has ${s1now} criteria (fix tree: ${fixed})`);
            await ipad.context.close();

            const { text, calls } = await runCheck(pc, { base });
            assert(calls.length === 2, 'expected 2 Drive downloads, got ' + calls.length);
            const p = pairs(text);
            const by = sid => p.filter(x => x.sid === String(sid));
            const want = [];
            if (!fixed) want.push({ sid: s1, before: 3, now: 1, copy: /^snapshot .*\(\+1 more copy\)$/, moved: false });
            want.push({ sid: s3, before: 2, now: 1, copy: /^iPad Drive copy uploaded/, moved: false });
            want.push({ sid: s4, before: 3, now: 0, copy: /^snapshot .*\(\+1 more copy\) · moved to an earlier attempt$/, moved: true });
            assert(p.length === want.length, `expected ${want.length} pair lines, got ${p.length}:\n${text}`);
            for (const w of want) {
                const got = by(w.sid);
                assert(got.length === 1 && got[0].aid === String(aid) && got[0].before === w.before && got[0].now === w.now && got[0].moved === w.moved && w.copy.test(got[0].rest), `pair for student ${w.sid} wrong:\n${text}`);
            }
            assert(by(s2).length === 0, 'S2 (more now than before) listed');
            assert(text.includes(`Candidates: ${fixed ? 1 : 2} pairs. A candidate is not proof`), 'candidate total wrong:\n' + text);
            assert(text.includes('Moved to an earlier attempt (not lost): 1 pairs'), 'moved total wrong');
            assert(/^Snapshots read: 1 /m.test(text), 'snapshot line missing');
            assert(/^iPad Drive copy uploaded .*: 2 pairs compared, 1 candidates$/m.test(text), 'iPad copy line wrong:\n' + text);
            assert(/^PC Drive copy \(this device's last upload\) uploaded .*: 3 pairs compared, \d candidates, 1 moved/m.test(text), 'PC copy line wrong:\n' + text);
            assert(text.includes('Not read: none'), 'some copy not read:\n' + text);
            assert(/ · id mode · /.test(text), 'mode not id');
            console.log('      output:\n      ' + text.split('\n').join('\n      '));
            assert(errs(pc.errors).length === 0, 'page errors: ' + pc.errors.join(' | '));
            await pc.context.close();
        }
    },
    {
        name: 'I648 2: clean copies give zero candidates (more now, merged row in-progress with a new gradedAt, empty auto-made rows, two rows for one pair, fix-written reset markers)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const pc = await openApp(browser, base, { stub, localStorageInit: SYNC_LS });
            const ids = await setup(pc.page);
            const aid = ids.activityId, [s1, s2, s3, s4] = ids.studentIds;
            for (const c of [0, 1]) await score(pc.page, aid, s1, c);
            await score(pc.page, aid, s2, 0);
            await score(pc.page, aid, s2, 1);
            await score(pc.page, aid, s4, 0);
            assert(await snapshot(pc.page), 'snapshot failed');
            assert(await push(pc.page), 'upload failed');
            // An iPad copy equal to the PC's (its upload of the same data)
            const ipadCopy = await pc.page.evaluate(async () => JSON.parse(JSON.stringify(await driveSync.buildSyncFile())));
            await pc.page.evaluate(async ({ f, PW }) => {
                window.__i648 = await secureStorage.encrypt(JSON.stringify(f), PW, { compact: true });
            }, { f: ipadCopy, PW });
            stub.driveFiles.iPad = { encryptedData: await pc.page.evaluate(() => window.__i648), deviceId: 'iPad', timestamp: new Date().toISOString(), schemaVersion: ipadCopy.schemaVersion };
            await pc.page.evaluate(async ({ aid, s1, s2, s3, s4, CRIT }) => {
                const now = new Date(Date.now() + 60000).toISOString();
                const row = sid => db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).first();
                // S1: a third criterion now (more than before); the row reads in-progress with a new gradedAt
                const r1 = await row(s1);
                await db.submissions.update(r1.id, { rubricScores: { ...r1.rubricScores, [CRIT[2]]: 'Almost' }, status: 'in-progress', gradedAt: now, updatedAt: now });
                // S2: its two criteria split over two rows for the same pair (union = 2)
                const r2 = await row(s2);
                await db.submissions.update(r2.id, { rubricScores: { [CRIT[0]]: r2.rubricScores[CRIT[0]] }, updatedAt: now });
                await db.submissions.add({ activityId: aid, studentId: s2, status: 'in-progress', rubricScores: { [CRIT[1]]: 'Got it' }, submittedAt: now, updatedAt: now });
                // S3: an empty row made automatically (no scores before either)
                await db.submissions.add({ activityId: aid, studentId: s3, status: 'in-progress', submittedAt: now, updatedAt: now });
                // S4: a fix-written row: its score kept, plus reset markers for two other criteria
                const r4 = await row(s4);
                await db.submissions.update(r4.id, { rubricScoreTimes: { [CRIT[0]]: now, [CRIT[1]]: now, [CRIT[2]]: now }, updatedAt: now });
            }, { aid, s1, s2, s3, s4, CRIT });
            const { text } = await runCheck(pc, { base });
            assert(pairs(text).length === 0, 'pairs listed on a clean copy:\n' + text);
            assert(text.includes('No candidate found in the copies listed.'), 'zero line missing:\n' + text);
            assert(!/nothing was lost/i.test(text), 'says nothing was lost');
            assert(/^iPad Drive copy uploaded .*: 3 pairs compared, 0 candidates$/m.test(text), 'iPad line:\n' + text);
            assert(/^PC Drive copy \(this device's last upload\) uploaded .*: 3 pairs compared, 0 candidates$/m.test(text), 'PC line:\n' + text);
            assert(/^ {2}\S+ \S+, \S+ \S+ 3\/0$/m.test(text), 'snapshot counts:\n' + text);
            assert(text.includes('Not read: none'), 'not read:\n' + text);
            await pc.context.close();
        }
    },
    {
        name: 'I648 3: uid mode: the other device\'s copy with different local ids is matched by uid; a reset marker row (fix-written) counts no score',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const pc = await openApp(browser, base, { stub, localStorageInit: SYNC_LS });
            const ids = await setup(pc.page);
            const aid = ids.activityId, [s1, s2] = ids.studentIds;
            for (const c of [0, 1]) await score(pc.page, aid, s1, c);
            await score(pc.page, aid, s2, 0);
            await pc.page.evaluate(async () => {
                localStorage.setItem('drive-sync-enabled', 'false');
                await db.settings.put({ key: 'last-manual-export', value: new Date().toISOString() });
                const r = await identityMigration.run();
                if (!r.ok) throw new Error('cutover failed: ' + JSON.stringify(r));
                localStorage.setItem('drive-sync-enabled', 'true');
            });
            // The iPad's copy: the same rows (same uids) under other local ids (+1000)
            const f = await pc.page.evaluate(async () => JSON.parse(JSON.stringify(await driveSync.buildSyncFile())));
            assert(f.syncFormat === 2 && f.students.every(s => s.uid), 'not a uid-mode file');
            const shift = v => (v === null || v === undefined ? v : Number(v) + 1000);
            for (const t of ['students', 'activities']) f[t] = f[t].map(r => ({ ...r, id: shift(r.id) }));
            f.submissions = f.submissions.map(r => ({ ...r, id: shift(r.id), activityId: shift(r.activityId), studentId: shift(r.studentId) }));
            f.syncDevice = 'iPad';
            const enc = await pc.page.evaluate(({ f, PW }) => secureStorage.encrypt(JSON.stringify(f), PW, { compact: true }), { f, PW });
            stub.driveFiles.iPad = { encryptedData: enc, deviceId: 'iPad', timestamp: new Date().toISOString(), schemaVersion: f.schemaVersion };
            // Now on the PC: S1's second criterion reset, written as the fix writes it (a reset marker, no score)
            await pc.page.evaluate(async ({ aid, sid, CRIT }) => {
                const now = new Date(Date.now() + 60000).toISOString();
                const r = await db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).first();
                const sc = { ...r.rubricScores }; delete sc[CRIT[1]];
                await db.submissions.update(r.id, { rubricScores: sc, rubricScoreTimes: { [CRIT[0]]: r.updatedAt, [CRIT[1]]: now }, status: 'in-progress', updatedAt: now });
            }, { aid, sid: s1, CRIT });
            const { text } = await runCheck(pc, { base });
            assert(/ · uid mode · /.test(text), 'mode not uid:\n' + text);
            const p = pairs(text).filter(x => /^iPad Drive copy/.test(x.rest));
            assert(p.length === 1 && p[0].aid === String(aid) && p[0].sid === String(s1) && p[0].before === 2 && p[0].now === 1, 'uid match wrong:\n' + text);
            assert(/^iPad Drive copy uploaded .*: 2 pairs compared, 1 candidates$/m.test(text), 'iPad line:\n' + text);
            assert(pairs(text).every(x => x.sid === String(s1)), 'another pair listed:\n' + text);
            assert(/PC Drive copy \(this device's last upload\) \(none on Drive\)/.test(text), 'own copy line:\n' + text);
            await pc.context.close();
        }
    },
    {
        name: 'I648 4: copies it cannot read are named, never counted as zero (no database, no snapshots, no password, offline, a script refusal)',
        fn: async ({ browser, base }) => {
            // a. A browser with no ShopFlow database: nothing is created
            const ctx = await browser.newContext({ serviceWorkers: 'block' });
            const pg = await ctx.newPage();
            await pg.goto(base + 'manifest.json');
            const t0 = await pg.evaluate(t => eval(t), SCRIPT);
            assert(/Not read: the app database \(none on this browser at this address\)/.test(t0), 'no-db text:\n' + t0);
            assert((await pg.evaluate(() => indexedDB.databases())).length === 0, 'the check created a database');
            await ctx.close();
            // b. Data, no snapshots, no sync password
            const b = await openApp(browser, base, { stub: new WebhookStub() });
            const ids = await setup(b.page);
            await score(b.page, ids.activityId, ids.studentIds[0], 0);
            const rb = await runCheck(b, { base });
            assert(/Not read: snapshots \((none on this device|no snapshot database on this device)\); iPad Drive copy \(no sync password on this device\); PC Drive copy \(this device's last upload\) \(no sync password on this device\)$/m.test(rb.text), 'b:\n' + rb.text);
            assert(rb.text.includes('No copy could be read, so nothing was compared.') && !rb.text.includes('No candidate found'), 'b says zero found:\n' + rb.text);
            assert(rb.calls.length === 0, 'b called the webhook');
            await b.context.close();
            // c. Offline (snapshot read; both Drive copies named)
            const stub = new WebhookStub();
            const c = await openApp(browser, base, { stub, localStorageInit: SYNC_LS });
            const idc = await setup(c.page);
            await score(c.page, idc.activityId, idc.studentIds[0], 0);
            assert(await snapshot(c.page), 'snapshot failed');
            // (the manifest page needs the network to load: open it, then go offline, then run)
            await c.page.close();
            const page = await c.context.newPage();
            await page.goto(base + 'manifest.json');
            await c.context.setOffline(true);
            const tc = await page.evaluate(t => eval(t), SCRIPT);
            await c.context.setOffline(false);
            assert(/Not read: iPad Drive copy \(this device is offline\); PC Drive copy \(this device's last upload\) \(this device is offline\)$/m.test(tc), 'c:\n' + tc);
            assert(/^Snapshots read: 1 /m.test(tc) && tc.includes('No candidate found in the copies listed.'), 'c snapshot:\n' + tc);
            // d. Online, the script refuses (wrong token) and the other copy is missing
            stub.reply('load_from_drive', { status: 'error', message: 'Unauthorized' });
            const td = await page.evaluate(t => eval(t), SCRIPT);
            assert(/iPad Drive copy \(the script refused: unauthorized\); PC Drive copy \(this device's last upload\) \(the script refused: unauthorized\)/.test(td), 'd:\n' + td);
            assert(!td.includes(TOKEN) && !td.includes(PW) && !td.includes('FAKE-I648'), 'd printed a secret');
            await c.context.close();
        }
    },
    {
        name: 'I648 5: the check runs the same in the app page itself (no app function used, nothing changed)',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const pc = await openApp(browser, base, { stub, localStorageInit: SYNC_LS });
            const ids = await setup(pc.page);
            for (const c of [0, 1]) await score(pc.page, ids.activityId, ids.studentIds[0], c);
            assert(await snapshot(pc.page), 'snapshot failed');
            await score(pc.page, ids.activityId, ids.studentIds[0], 1);   // reset: 2 → 1
            const before = await pc.page.evaluate(DUMP);
            const text = await pc.page.evaluate(t => eval(t), SCRIPT);
            const after = await pc.page.evaluate(DUMP);
            for (const k of Object.keys(before)) assert(before[k] === after[k], 'changed ' + k);
            const p = pairs(text);
            assert(p.length === 1 && p[0].before === 2 && p[0].now === 1, 'app page result:\n' + text);
            assert(stub.callsFor('save_to_drive').length === 0, 'uploaded');
            await pc.context.close();
        }
    },
    {
        name: 'I648 6: measurement: opening the app at 12:30 with sync on takes a snapshot (the oldest of 14 is dropped) and applies the other device\'s copy; the manifest page runs no app code',
        fn: async ({ browser, base }) => {
            const stub = new WebhookStub();
            const ls = { ...SYNC_LS, 'automations-enabled': 'true' };
            const pc = await openApp(browser, base, { stub, localStorageInit: ls, clockTime: '2026-12-31T09:00:00-05:00', timezoneId: NEW_YORK });
            const ids = await setup(pc.page);
            const aid = ids.activityId, s1 = ids.studentIds[0];
            for (const c of [0, 1, 2]) await score(pc.page, aid, s1, c);
            // 14 older snapshots (two a day), as her device keeps them
            await pc.page.evaluate(async () => {
                const data = JSON.stringify({ submissions: [] });
                for (let i = 0; i < 14; i++) {
                    const d = new Date(Date.UTC(2026, 11, 23 + Math.floor(i / 2), i % 2 ? 21 : 17, 1));
                    await backupDb.backups.add({ createdAt: d.toISOString(), localDate: d.toISOString().slice(0, 10), label: 'old ' + i, slot: i % 2 ? '4pm' : 'noon', size: data.length, data });
                }
            });
            // The iPad's copy (as an iPad on esb-v138 writes it, no rubricScoreTimes): the same data, S1's row newer with one criterion
            const f = await pc.page.evaluate(async ({ aid, sid }) => {
                const file = JSON.parse(JSON.stringify(await driveSync.buildSyncFile()));
                const r = file.submissions.find(s => s.activityId === aid && s.studentId === sid);
                r.rubricScores = { [Object.keys(r.rubricScores)[0]]: 'Got it' }; delete r.rubricScoreTimes; r.status = 'in-progress'; r.updatedAt = '2026-12-31T16:00:00.000Z';
                return file;
            }, { aid, sid: s1 });
            const enc = await pc.page.evaluate(({ f, PW }) => secureStorage.encrypt(JSON.stringify(f), PW, { compact: true }), { f, PW });
            stub.driveFiles.iPad = { encryptedData: enc, deviceId: 'iPad', timestamp: '2026-12-31T16:00:00.000Z' };
            const before = await pc.page.evaluate(async () => (await backupDb.backups.orderBy('createdAt').toArray()).map(b => b.id));
            await pc.page.close();
            // Open the manifest first: no app code, no change
            const m = await pc.context.newPage();
            await m.clock.install({ time: new Date('2026-12-31T12:30:00-05:00') });
            await m.goto(base + 'manifest.json');
            assert(await m.evaluate(() => typeof db === 'undefined'), 'app code on the manifest page');
            const calls0 = stub.calls.length;
            await m.waitForTimeout(500);
            assert(stub.calls.length === calls0, 'the manifest page called the webhook');
            await m.close();
            // Now open the app itself at 12:30 PM
            const p = await pc.context.newPage();
            await p.clock.install({ time: new Date('2026-12-31T12:30:00-05:00') });
            await p.goto(base, { waitUntil: 'load' });
            await waitForStartup(p);
            await p.waitForTimeout(1500);
            const after = await p.evaluate(async () => (await backupDb.backups.orderBy('createdAt').toArray()).map(b => b.id));
            const s1n = await p.evaluate(({ aid, sid }) => db.submissions.where('activityId').equals(aid).filter(s => s.studentId === sid).first().then(x => Object.keys(x.rubricScores || {}).length), { aid, sid: s1 });
            const fixed = await fixTree(p);
            assert(after.length === 14 && !after.includes(before[0]) && after[after.length - 1] > before[before.length - 1], `snapshots: before ${before.length}, after ${after.length}, oldest kept: ${after.includes(before[0])}`);
            assert(stub.callsFor('load_from_drive').length >= 1, 'no download at start-up');
            assert(s1n === (fixed ? 3 : 1), `S1 after start-up: ${s1n} criteria (fix tree ${fixed})`);
            // Does the open app replace this device's Drive copy (an upload) within a minute, with no tap?
            await p.clock.fastForward(65000);
            await p.waitForTimeout(1500);
            const ups = stub.callsFor('save_to_drive').length;
            console.log(`      measured: start-up dropped the oldest snapshot (14 → 14, a new one added); downloads ${stub.callsFor('load_from_drive').length}; S1 criteria 3 → ${s1n}; uploads within 65 s, no tap: ${ups}`);
            await pc.context.close();
        }
    },
    {
        name: 'I648 7: measurement: with the service worker installed, the manifest address answers the manifest, not the app page',
        fn: async ({ browser, base }) => {
            const ctx = await browser.newContext({ serviceWorkers: 'allow' });
            const dexie = process.env.DEXIE_LOCAL ? fs.readFileSync(process.env.DEXIE_LOCAL, 'utf8') : null;
            await ctx.route('https://unpkg.com/dexie@*/**', r => dexie ? r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: dexie }) : r.continue());
            await ctx.route('https://unpkg.com/@phosphor-icons/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
            await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
            const stub = new WebhookStub();
            await ctx.route(/script\.google(usercontent)?\.com/, r => stub.handle(r));
            const page = await ctx.newPage();
            await page.goto(base, { waitUntil: 'load' });
            await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.ready.then(() => true), null, { timeout: 15000 });
            await page.evaluate(() => navigator.serviceWorker.ready);
            await page.reload({ waitUntil: 'load' });
            assert(await page.evaluate(() => !!navigator.serviceWorker.controller), 'the service worker does not control the page');
            const resp = await page.goto(base + 'manifest.json', { waitUntil: 'load' });
            const fromSW = resp.fromServiceWorker();
            const info = await page.evaluate(() => ({ type: document.contentType, app: typeof db !== 'undefined', pin: !!document.getElementById('pin-lock-screen'), controlled: !!navigator.serviceWorker.controller }));
            assert(info.type === 'application/json' && !info.app && !info.pin, 'manifest page: ' + JSON.stringify(info));
            console.log(`      measured: manifest.json answered by the service worker: ${fromSW}; content type ${info.type}; app code: ${info.app}; page controlled: ${info.controlled}`);
            await ctx.close();
        }
    }
];

run(tests);
