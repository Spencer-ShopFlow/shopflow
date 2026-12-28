// ============================================
// Beta B15 (i619) fix 4: the golden copy-in walk. Copies B03's golden esb-v138 backup (tests/fixtures/golden.*,
// made-up data, an invented phrase) into the beta by the screen (Settings > Beta > Copy in my data, PC file),
// checks the Data check counts equal the golden's, then walks one copied-in course (the one with the most
// students, teams and assignments) through every course tab, every period, the shop-wide Students page and the
// team page, saves a team note and a team edit there (Change members: one member added), and gives the counts
// before and after. Auto-Sync must stay off. Prints one JSON summary; exits 1 on any failed check.
// Run: DEXIE_LOCAL=<dexie.js> node tests/golden-walk-b15.mjs
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { openApp, WebhookStub, ROOT, startSites, NEW_YORK, launch } from './harness.mjs';

const FIX = path.join(ROOT, 'tests/fixtures');
const GOLDEN_SYNC = fs.readFileSync(path.join(FIX, 'golden.sync.json'), 'utf8');
const GOLDEN = JSON.parse(fs.readFileSync(path.join(FIX, 'golden.counts.json'), 'utf8'));
const PHRASE = 'golden-fake-phrase-0000';
const URL_FAKE = 'https://script.google.com/macros/s/FAKE-B15-WEBHOOK/exec';
const TOKEN_FAKE = 'fake-b15-token-3K';
const LOCAL_ONLY = ['activityLog', 'alerts'];

const fails = [];
const check = (ok, msg) => { if (!ok) fails.push(msg); return ok; };

const stub = new WebhookStub();
stub.driveFiles.PC = { encryptedData: GOLDEN_SYNC, deviceId: 'PC', timestamp: '2026-12-14T20:00:00.000Z', schemaVersion: GOLDEN.schemaVersion };
stub.driveFiles.iPad = { encryptedData: GOLDEN_SYNC, deviceId: 'iPad', timestamp: '2026-12-13T21:30:00.000Z', schemaVersion: GOLDEN.schemaVersion };

const site = await startSites({ '/shopflow-beta/': { dir: ROOT, build: 'beta' } });
const browser = await launch();
const out = {};
try {
    const { page, errors, context } = await openApp(browser, site.betaBase, { stub, timezoneId: NEW_YORK, clockTime: '2026-12-16T15:00:00.000Z' });
    const dataCheck = async () => {
        await page.evaluate(async () => {
            router.navigate('settings');
            pages.settings.setTab('data', [...document.querySelectorAll('#page-settings .tab-btn')].find(b => b.textContent === 'Data'));
            await pages.settings.renderDataCheck();
        });
        return page.evaluate(() => {
            const o = {};
            for (const tr of document.querySelectorAll('#data-check-body tr[data-table]')) o[tr.dataset.table] = Number(tr.querySelector('.data-check-total').textContent);
            return o;
        });
    };
    // Copy in my data (PC file), by the screen
    await page.evaluate(() => router.navigate('settings'));
    await page.waitForTimeout(150);
    await page.click('#settings-tab-btn-beta');
    await page.waitForFunction(() => !document.getElementById('beta-copy-card').hidden);
    await page.fill('#beta-copy-url', URL_FAKE);
    await page.fill('#beta-copy-token', TOKEN_FAKE);
    await page.fill('#beta-copy-phrase', PHRASE);
    await page.selectOption('#beta-copy-file', 'PC');
    await page.evaluate(() => { document.getElementById('beta-copy-status').textContent = ''; });
    await page.click('#beta-copy-btn');
    await page.waitForFunction(() => { const t = document.getElementById('beta-copy-status').textContent; return t && t !== 'Working…'; }, null, { timeout: 30000 });
    out.copyIn = (await page.textContent('#beta-copy-status')).trim();
    const before = await dataCheck();
    const keysBefore = await page.evaluate(async () => (await db.settings.toArray()).map(r => r.key));
    const diff = Object.keys(GOLDEN.counts).filter(t => !LOCAL_ONLY.includes(t) && before[t] !== GOLDEN.counts[t]);
    check(!diff.length, 'Data check after copy-in differs from the golden: ' + diff.map(t => `${t} ${before[t]}/${GOLDEN.counts[t]}`).join(', '));
    out.countsBefore = before;
    // The course with the most students + teams + assignments
    const pick = await page.evaluate(async () => {
        const classes = (await db.classes.toArray()).filter(c => !c.deletedAt);
        const rows = [];
        for (const c of classes) {
            await pages.course.open(c.id, { tab: 'overview' });
            const d = await pages.course.load();
            if (d) rows.push({ id: c.id, name: c.name, periods: d.periods, students: d.students.length, teams: d.teams.length, assignments: d.activities.length });
        }
        rows.sort((a, b) => (b.students + b.teams + b.assignments) - (a.students + a.teams + a.assignments));
        return rows;
    });
    out.courses = pick.map(r => `${r.name}: ${r.students} students, ${r.teams} teams, ${r.assignments} assignments, periods ${r.periods.join('/')}`);
    const course = pick[0];
    check(course && course.students > 0 && course.teams > 0 && course.assignments > 0, 'no copied-in course has students, teams and assignments');
    out.course = course.name;
    // Every tab, for All and for each period
    out.tabs = {};
    for (const period of ['all', ...course.periods]) {
        for (const tab of ['overview', 'students', 'teams', 'assignments', 'skills']) {
            const errBefore = errors.length;
            await page.evaluate(({ id, tab, period }) => pages.course.open(id, { tab, period }), { id: course.id, tab, period });
            await page.waitForTimeout(500);
            const s = await page.evaluate(() => {
                const p = document.getElementById('page-course');
                return {
                    shown: !p.classList.contains('hidden'), tab: p.dataset.tab, period: p.dataset.period,
                    cards: p.querySelectorAll('#course-panel .card').length,
                    studentRows: p.querySelectorAll('#course-students-table tbody tr').length,
                    teamCards: p.querySelectorAll('.course-team').length,
                    assignmentRows: p.querySelectorAll('#course-assignments [data-activity-id]').length,
                    skillRows: p.querySelectorAll('#course-skills-card .course-skill').length,
                    empty: [...p.querySelectorAll('.course-empty')].map(e => e.textContent.trim()).join(' | ')
                    , skillsLine: (p.querySelector('#course-skills-card .card__label') || {}).textContent || ''
                    , current: (p.querySelector('#course-current .card__title') || {}).textContent || ''
                };
            });
            const key = `${period}/${tab}`;
            out.tabs[key] = s;
            check(s.shown && s.tab === tab && s.period === String(period), `${key}: not shown as asked: ${JSON.stringify(s)}`);
            check(errors.length === errBefore, `${key}: page errors: ${errors.slice(errBefore).join(' | ')}`);
        }
    }
    check(out.tabs['all/students'].studentRows === course.students, `Students tab rows ${out.tabs['all/students'].studentRows}, course has ${course.students}`);
    check(out.tabs['all/teams'].teamCards === course.teams, `Teams tab cards ${out.tabs['all/teams'].teamCards}, course has ${course.teams}`);
    check(out.tabs['all/assignments'].assignmentRows === course.assignments, `Assignments rows ${out.tabs['all/assignments'].assignmentRows}, course has ${course.assignments}`);
    // The shop-wide Students page (All)
    await page.evaluate(() => menuSheet.open()); await page.waitForTimeout(300);
    await page.click('#app-menu [data-page="students"]'); await page.waitForTimeout(700);
    await page.click('#students-filter-switch [data-filter="all"]'); await page.waitForTimeout(500);
    out.shopWide = await page.evaluate(async () => ({
        rows: [...document.querySelectorAll('#students-grid .student-row')].filter(r => !r.hidden).length,
        notArchived: (await db.students.toArray()).filter(s => !s.deletedAt && s.status !== 'archived').length
    }));
    check(out.shopWide.rows === out.shopWide.notArchived, 'shop-wide All: ' + JSON.stringify(out.shopWide));
    // The team page, from a Teams card: members, then a team note and a team edit
    await page.evaluate(id => pages.course.open(id, { tab: 'teams', period: 'all' }), course.id); await page.waitForTimeout(700);
    const teamId = await page.evaluate(() => Number(document.querySelector('#page-course .course-team').dataset.teamId));
    await page.click(`#page-course .course-team[data-team-id="${teamId}"]`); await page.waitForTimeout(800);
    out.teamPage = await page.evaluate(() => ({
        shown: !document.getElementById('page-team-detail').classList.contains('hidden'),
        title: document.getElementById('team-detail-title').textContent,
        members: document.querySelectorAll('#team-detail-members-list > *').length,
        notes: document.querySelectorAll('#team-detail-notes-list > *, #notes-list-team > *').length
    }));
    check(out.teamPage.shown && out.teamPage.members > 0, 'team page: ' + JSON.stringify(out.teamPage));
    out.teamPage.title = '(a copied-in team)';   // names stay out of the summary
    await page.fill('#note-input-team', 'Fake golden walk note');
    await page.click('#save-note-btn-team'); await page.waitForTimeout(700);
    // Change members: add one course student who is on no team of this course
    await page.evaluate(id => pages.course.open(id, { tab: 'teams', period: 'all' }), course.id); await page.waitForTimeout(700);
    await page.click('#course-change-members'); await page.waitForTimeout(300);
    const many = await page.evaluate(() => { const m = document.getElementById('course-change-menu'); return !!(m && !m.hidden && m.getClientRects().length && m.querySelector('[data-team-id]')); });
    if (many) { await page.click(`#course-change-menu [data-team-id="${teamId}"]`); }
    await page.waitForTimeout(700);
    const added = await page.evaluate(() => {
        const box = [...document.querySelectorAll('#team-members-list .team-member-checkbox')].find(b => !b.checked && !b.disabled);
        if (!box) return null;
        box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true }));
        return box.value;
    });
    check(added != null, 'Change members: no student to add');
    await page.click('#modal-team .modal__footer .btn--primary'); await page.waitForTimeout(900);
    const after = await dataCheck();
    out.countsAfter = after;
    out.newSettingsKeys = (await page.evaluate(async () => (await db.settings.toArray()).map(r => r.key))).filter(k => !keysBefore.includes(k)).map(k => k.replace(/:.*/, ':<uid>'));
    out.changed = Object.keys(after).filter(t => after[t] !== before[t]).map(t => `${t} ${before[t]} -> ${after[t]}`);
    const teamNote = await page.evaluate(async id => (await db.notes.toArray()).filter(n => n.entityType === 'team' && Number(n.entityId) === id && /Fake golden walk note/.test(n.content || n.text || '')).length, teamId);
    const member = await page.evaluate(async ({ id, sid }) => (await db.teamMembers.toArray()).filter(m => m.teamId === id && String(m.studentId) === String(sid) && !m.deletedAt).length, { id: teamId, sid: added });
    check(teamNote === 1, 'the team note was not saved once: ' + teamNote);
    check(member === 1, 'the team edit did not add the member: ' + member);
    check(after.notes === before.notes + 1, `notes ${before.notes} -> ${after.notes}`);
    check(after.teamMembers === before.teamMembers + 1, `teamMembers ${before.teamMembers} -> ${after.teamMembers}`);
    // Auto-Sync stays off (and cannot be switched on)
    await page.evaluate(() => { router.navigate('settings'); pages.settings.setTab('data', [...document.querySelectorAll('#page-settings .tab-btn')].find(b => b.textContent === 'Data')); pages.settings.initDriveSyncToggle(); });
    out.autoSync = await page.evaluate(() => { const t = document.getElementById('drive-sync-toggle'); return { checked: t.checked, disabled: t.disabled, saved: appStorage.local.getItem('drive-sync-enabled') }; });
    check(!out.autoSync.checked && out.autoSync.disabled && out.autoSync.saved !== 'true', 'Auto-Sync: ' + JSON.stringify(out.autoSync));
    out.outsideCalls = [...new Set(stub.calls.map(c => c.action))];
    check(out.outsideCalls.every(a => a === 'load_from_drive'), 'outside calls: ' + out.outsideCalls.join());
    out.pageErrors = errors.filter(e => !/phosphor/i.test(e));   // the smoke suite's IGNORED list
    check(!out.pageErrors.length, 'page errors: ' + out.pageErrors.join(' | '));
    await context.close();
} catch (e) {
    fails.push('stopped: ' + (e && e.stack || e));
} finally {
    await browser.close();
    site.server.close();
}
out.fails = fails;
console.log(JSON.stringify(out, null, 1));
console.log(fails.length ? `FAIL  golden walk: ${fails.length} failed check(s)` : 'PASS  golden walk');
process.exit(fails.length ? 1 : 0);
