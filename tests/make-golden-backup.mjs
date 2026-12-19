// ============================================
// Makes the GOLDEN BACKUP (Beta B03, item i578; build plan 2.3 and 4.4)
// A made-up copy of her data in the esb-v138 sync format, for every later job's copy-in test.
// It is made from the beta's sample data (js/features/betaSample.js, built around 2026-12-14) by the
// base app's own code, opened with TODAY's settings (so nothing of the beta is in it):
//   1. the sample is written to an empty database in one transaction;
//   2. the identity cutover's mark is set (sync-epoch identity-uid-golden-sample) and every row gets
//      a uid (identity.fillMissingUids), as on her devices since Dec 9;
//   3. golden.sync.json:   driveSync.buildSyncFile() + secureStorage.encrypt(…, { compact: true }),
//                          exactly what an upload puts on Drive (what load_from_drive returns);
//      golden.backup.json: pages.settings.buildExportData() + secureStorage.encrypt(…),
//                          exactly what Export JSON (Backup & Export) saves;
//      golden.counts.json: the Data check's counts per table in the app that made them.
// Both files are locked with the invented phrase in GOLDEN_PHRASE (not a real password).
// Run: node tests/make-golden-backup.mjs   (writes tests/fixtures/golden.*.json)
// ============================================

import fs from 'node:fs';
import path from 'node:path';
import { startSites, ROOT, launch, openApp, NEW_YORK } from './harness.mjs';

export const GOLDEN_PHRASE = 'golden-fake-phrase-0000';
export const GOLDEN_DAY = '2026-12-14';
export const GOLDEN_EPOCH = 'identity-uid-golden-sample';

const out = path.join(ROOT, 'tests/fixtures');
const { server, base } = await startSites({ '/shopflow/': { dir: ROOT, build: 'today' } });
const browser = await launch();
try {
    const { page, context } = await openApp(browser, base, { timezoneId: NEW_YORK, clockTime: GOLDEN_DAY + 'T20:00:00.000Z' });
    const made = await page.evaluate(async ({ phrase, day, epoch }) => {
        const data = betaCopy.sampleData(day);
        await db.transaction('rw', db.tables, async () => {
            syncHooks.markBulk();
            for (const t of db.tables) {
                await t.clear();
                if (Array.isArray(data[t.name]) && data[t.name].length) await t.bulkAdd(data[t.name]);
            }
            const at = day + 'T20:00:00.000Z';
            await db.settings.put({ key: 'sync-epoch', value: { id: epoch, at, tool: 'golden-backup' }, createdAt: at, updatedAt: at });
            await db.settings.put({ key: identity.SPACE_KEY, value: identity.newSpaceToken() });
        });
        await identity.fillMissingUids();
        driveSync._dirty = false;
        const counts = {};
        for (const t of db.tables) counts[t.name] = await t.count();
        const sync = await secureStorage.encrypt(JSON.stringify(await driveSync.buildSyncFile()), phrase, { compact: true });
        const backup = await secureStorage.encrypt(JSON.stringify(await pages.settings.buildExportData()), phrase);
        return { counts, sync, backup, schemaVersion: db.verno };
    }, { phrase: GOLDEN_PHRASE, day: GOLDEN_DAY, epoch: GOLDEN_EPOCH });
    await context.close();
    fs.writeFileSync(path.join(out, 'golden.sync.json'), made.sync);
    fs.writeFileSync(path.join(out, 'golden.backup.json'), made.backup);
    fs.writeFileSync(path.join(out, 'golden.counts.json'), JSON.stringify({ day: GOLDEN_DAY, epoch: GOLDEN_EPOCH, schemaVersion: made.schemaVersion, counts: made.counts }, null, 2) + '\n');
    console.log(JSON.stringify(made.counts));
} finally {
    await browser.close();
    server.close();
}
