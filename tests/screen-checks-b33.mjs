// ============================================
// Beta B33 (item i608): screen checks for what B33 shows (not a stage-3 screen job). Sample data only.
// Run: node tests/screen-checks-b33.mjs <folder for the PNGs>
// Six views (the Log a contact sheet, the Notes tab with a contact under the Contact filter, the follow-up
// task in Tasks, the Email the team sheet, its hold bar, the quick-look card) x Privacy off and on x three
// sizes (1180x820, 820x1180, 1920x1080). Each view measures B33's own pieces: tap targets (44 px), text
// contrast against the drawn background (4.5:1), sideways scroll, unnamed controls, inline handlers, emoji,
// and with Privacy on any invented student name. With Privacy on the quick-look view checks that no
// opener is drawn and openQuickLook opens nothing. Every name here is invented.
// ============================================
import fs from 'node:fs';
import path from 'node:path';
import { startServer, launch, openApp, seedFakeData } from './harness.mjs';

const OUT = process.argv[2] || 'screens-b33';
fs.mkdirSync(OUT, { recursive: true });
const SIZES = [['ipad-landscape', 1180, 820], ['ipad-portrait', 820, 1180], ['pc', 1920, 1080]];
const LS = { webhook_wildcat: 'https://script.google.com/macros/s/TEST/exec', webhook_absent: 'https://script.google.com/macros/s/TEST/exec',
    webhook_token: 'test-token', 'automations-enabled': 'true', 'ferpa-webhook-acknowledged': 'true', teacher_email: 'fake.teacher@example.test' };
const NAMES = /Ada|Liam|Maya|Noah|Tester|O'Brien|Sample|Fixture/;
const at = hm => new Date(`2026-12-16T${hm}:00-05:00`).toISOString();

async function seed(page) {
    const ids = await seedFakeData(page);
    await page.evaluate(async ids => {
        const now = new Date().toISOString();
        const s = ids.studentIds[0];
        await db.teamMembers.add({ teamId: ids.teamId, studentId: ids.studentIds[2] });
        await db.students.update(ids.studentIds[2], { email: '' });
        await db.checkpointCompletions.add({ checkpointId: ids.checkpointIds[0], studentId: s, completed: true, createdAt: now });
        await db.checkpoints.add({ activityId: ids.activityId, number: 2, title: 'Test CP 2', createdAt: now });
        const sk = await db.skills.add({ name: 'Fake Measuring', category: 'Design', createdAt: now });
        await db.skillLevels.add({ studentId: s, skillId: sk, level: 'Proficient', createdAt: '2026-12-15T15:00:00.000Z' });
        await db.notes.add({ entityType: 'student', entityId: s, content: 'Fake plain note', createdAt: '2026-12-14T15:00:00.000Z', updatedAt: '2026-12-14T15:00:00.000Z' });
        await contactLog.save(s, null, { contactWho: 'Family', contactHow: 'Phone', contactOn: '2026-12-16', content: 'Fake call home about the bridge lab.', followUpOn: '2026-12-16' });
        accommodations.set({ id: s, uid: (await db.students.get(s)).uid }, ACCOMMODATION_FLAGS[0].id, true, 2);
    }, ids);
    return ids;
}
async function notesTab(page, sid) {
    await page.evaluate(id => router.navigate('student-detail', id), sid);
    await page.waitForFunction(id => pages.studentDetail._data && pages.studentDetail._data.student && pages.studentDetail._data.student.id === id, sid);
    await page.evaluate(() => pages.studentDetail.setTab('notes', [...document.querySelectorAll('#page-student-detail .tab-btn')].find(b => b.textContent.trim() === 'Notes')));
    await page.waitForTimeout(400);
}
async function teamPage(page, ids) {
    await page.evaluate(id => router.navigate('team-detail', id), ids.teamId);
    await page.waitForFunction(() => document.querySelectorAll('#team-detail-members-list .student-badge').length === 3);
}

// Measures the pieces under `sel` (one or more selectors)
function measure(page, sels, privacy) {
    return page.evaluate(({ sels, privacy, namesSrc }) => {
        const names = new RegExp(namesSrc);
        const out = { small: [], contrast: [], unnamed: [], inline: [], emoji: [], names: [], found: 0 };
        const lum = c => { const m = c.match(/[\d.]+/g); if (!m) return null; const [r, g, b] = m.slice(0, 3).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return { L: 0.2126 * r + 0.7152 * g + 0.0722 * b, a: m[3] === undefined ? 1 : Number(m[3]) }; };
        const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; const l = lum(c); if (l && l.a > 0.5) return l.L; } return 1; };
        for (const sel of sels) for (const root of document.querySelectorAll(sel)) {
            if (!root.getClientRects().length) continue;
            out.found++;
            if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(root.textContent)) out.emoji.push(sel);
            if (privacy && names.test(root.textContent)) out.names.push(sel + ': ' + root.textContent.replace(/\s+/g, ' ').slice(0, 80));
            for (const el of [root, ...root.querySelectorAll('*')]) {
                for (const a of el.getAttributeNames()) if (/^on/.test(a)) out.inline.push(sel + ' ' + el.tagName + ' ' + a);
                const r = el.getBoundingClientRect();
                if (!r.width || !r.height) continue;
                if (el.matches('button, a, input, select, [role="button"]')) {
                    const min = 44;
                    if (r.height < min - 0.5 || r.width < 44 - 0.5) out.small.push(`${el.className || el.tagName} ${Math.round(r.width)}x${Math.round(r.height)} (min ${min})`);
                    const name = (el.getAttribute('aria-label') || el.textContent || (el.labels && el.labels[0] ? el.labels[0].textContent : '') || '').trim();   // a form field is named by its <label for>
                    if (!name) out.unnamed.push(el.className || el.tagName);
                }
                const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
                if (own) {
                    const fg = lum(getComputedStyle(el).color);
                    const bg = bgOf(el);
                    if (fg) { const ratio = (Math.max(fg.L, bg) + 0.05) / (Math.min(fg.L, bg) + 0.05); if (ratio < 4.5) out.contrast.push(`${el.className || el.tagName} ${ratio.toFixed(2)}`); }
                }
            }
        }
        out.scroll = document.documentElement.scrollWidth > window.innerWidth + 1;
        return out;
    }, { sels, privacy, namesSrc: NAMES.source });
}

const { server, base } = await startServer();
const browser = await launch();
const beta = base.replace('/shopflow/', '/shopflow-beta/');
const totals = { views: 0, small: 0, contrast: 0, scroll: 0, unnamed: 0, inline: 0, emoji: 0, names: 0, errors: 0, missing: 0, openersInPrivacy: 0 };
const lines = [];
try {
    for (const [label, w, h] of SIZES) {
        for (const privacy of [false, true]) {
            const views = [
                { name: 'contact-sheet', sels: ['#modal-contact-log .modal'], go: async (page, ids) => { await notesTab(page, ids.studentIds[0]); await page.click('#log-contact-btn-student'); await page.waitForTimeout(300); } },
                { name: 'notes-contact-filter', sels: ['.contact-log__bar', '#notes-list-student'], go: async (page, ids) => { await notesTab(page, ids.studentIds[0]); await page.click('[data-notes-filter="contact"]'); await page.waitForTimeout(300); } },
                { name: 'follow-up-task', sels: ['.tasks-list'], go: async page => { await page.evaluate(async () => { router.navigate('tasks'); await pages.tasks.setFilter('today'); }); await page.waitForTimeout(400); } },
                { name: 'email-sheet', sels: ['#modal-team-email .modal', '.team-detail__actions'], go: async (page, ids) => { await teamPage(page, ids); await page.click('#team-email-btn'); await page.waitForTimeout(300);
                    await page.fill('#team-email-subject', 'Fake subject'); await page.fill('#team-email-message', 'Fake message for the team.'); } },
                { name: 'email-hold-bar', sels: ['.held-send-bar'], go: async (page, ids) => { await teamPage(page, ids); await page.click('#team-email-btn'); await page.waitForTimeout(200);
                    await page.fill('#team-email-subject', 'Fake subject'); await page.fill('#team-email-message', 'Fake message for the team.'); await page.click('#team-email-send'); await page.waitForTimeout(300); } },
                { name: 'quick-look', sels: privacy ? [] : ['#modal-quick-look .modal', '#students-grid .quick-look-btn'], go: async (page, ids) => {
                    await page.evaluate(() => router.navigate('students')); await page.waitForSelector('#students-grid .student-card');
                    if (!privacy) { await page.click(`#students-grid [data-quick-look="${ids.studentIds[0]}"]`); await page.waitForTimeout(400); }
                    else await page.evaluate(id => openQuickLook(id), ids.studentIds[0]); } }
            ];
            for (const v of views) {
                const ls = { ...LS, ...(privacy ? { 'dashboard-privacy-mode': 'on' } : {}) };
                const { page, errors, context } = await openApp(browser, beta, { clockTime: at('11:20'), localStorageInit: ls, holdSends: true, timezoneId: 'America/New_York' });
                try {
                    await page.setViewportSize({ width: w, height: h });
                    const ids = await seed(page);
                    await v.go(page, ids, context);
                    const m = await measure(page, v.sels, privacy);
                    let extra = '';
                    if (privacy && v.name === 'quick-look') {
                        const q = await page.evaluate(() => ({ openers: document.querySelectorAll('[data-quick-look]').length, open: !document.getElementById('modal-quick-look').classList.contains('hidden') }));
                        totals.openersInPrivacy += q.openers + (q.open ? 1 : 0);
                        extra = `, openers ${q.openers}, card open ${q.open}`;
                        m.found = 1;
                    }
                    const file = path.join(OUT, `b33_${label}_${v.name}${privacy ? '_privacy' : ''}.png`);
                    await page.screenshot({ path: file });
                    const errs = errors.filter(e => !/ResizeObserver/.test(e));
                    totals.views++;
                    if (!m.found) totals.missing++;
                    for (const k of ['small', 'contrast', 'unnamed', 'inline', 'emoji', 'names']) totals[k] += m[k].length;
                    if (m.scroll) totals.scroll++;
                    totals.errors += errs.length;
                    const bad = ['small', 'contrast', 'unnamed', 'inline', 'emoji', 'names'].filter(k => m[k].length).map(k => `${k}: ${m[k].join('; ')}`);
                    lines.push(`${label} ${v.name}${privacy ? ' (privacy)' : ''}: found ${m.found}${extra}${m.scroll ? ', SIDEWAYS SCROLL' : ''}${bad.length ? ', ' + bad.join(' | ') : ''}${errs.length ? ', errors: ' + errs.join(' | ') : ''}`);
                } finally { await context.close(); }
            }
        }
    }
} finally { await browser.close(); server.close(); }
console.log(lines.join('\n'));
console.log('TOTALS ' + JSON.stringify(totals));
