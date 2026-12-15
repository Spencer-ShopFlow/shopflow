// ============================================
// i436 (B12): a Node harness for the webhook (Apps Script) file, so the missing-work email can be
// tested without Apps Script. It loads one webhook file into a vm context with stand-ins for
// SpreadsheetApp, PropertiesService, MailApp, Classroom, FormApp, DriveApp, LockService, ScriptApp,
// Utilities and ContentService, then:
//   1. runs every self-check function in the file (p29cSelfCheck ... missingWorkSelfCheck), each must be ALL OK;
//   2. calls doPost with queue_missing_plan (store, overwrite, a refused name field, an ignored field);
//   3. runs missingWorkRun on a pinned school morning in OFF, DRY, LIVE (go-live baseline, then a
//      repeat that sends nothing) and on a Saturday;
//   4. (v2) the ids: the sheet stand-in turns digit-only strings into numbers the way Google Sheets
//      does (unless the column is plain text), so a LIVE send followed by the catch-up day must send
//      nothing, a numeric-looking classUid must still overwrite its one row, and a ledger that
//      already holds a number must make LIVE send nothing.
// Only made-up data at example.test. Nothing leaves the process.
//
// The webhook files are not in this repository (they hold her private spreadsheet ids, and the
// fork is public). Run with the file's path:
//   node tests/webhook-missing-work.mjs <path/to/WP_Code_....gs>
// ============================================

import fs from 'node:fs';
import vm from 'node:vm';

const file = process.argv[2] || process.env.WEBHOOK_GS;
if (!file) { console.error('Usage: node tests/webhook-missing-work.mjs <webhook .gs file>'); process.exit(2); }
const SOURCE = fs.readFileSync(file, 'utf8');

const TZ = 'America/New_York';
function nyDate(d) {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    const g = t => p.find(x => x.type === t).value;
    return `${g('year')}-${g('month')}-${g('day')}`;
}

// ── Stand-ins ──
// Google Sheets turns a typed or appended digit-only string into a number (a 21-digit Classroom user id
// becomes 1.17...e+20 and loses its last digits), unless the column's number format is plain text ('@').
const SHEETS_NUMBER = /^\s*-?\d+(\.\d+)?\s*$/;
function colIndex(letters) { let n = 0; for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }
function makeWorld({ now, props = {}, classroom = {}, forms = {} }) {
    const clock = { now };
    const sent = [];
    const logs = [];
    const triggers = [];
    const sheets = {};   // spreadsheetId -> { name -> rows }
    const P = { SECRET_TOKEN: 'test-token', ALLOWED_EMAIL_DOMAIN: 'example.test', ...props };
    const textCols = {};   // spreadsheetId|name -> Set of 1-based column numbers formatted '@'
    function sheetObj(ssId, name) {
        const rows = sheets[ssId][name];
        const key = ssId + '|' + name;
        textCols[key] = textCols[key] || new Set();
        const store = (v, col) => (typeof v === 'string' && !textCols[key].has(col) && SHEETS_NUMBER.test(v) ? Number(v) : v);
        return {
            getName: () => name,
            appendRow: r => { rows.push(r.map((v, j) => store(v, j + 1))); },
            getDataRange: () => ({ getValues: () => (rows.length ? rows.map(r => r.slice()) : [['']]) }),
            getRange: (r, c, nr, nc) => {
                if (typeof r === 'string') {   // A1 notation, whole columns only ('A:A', 'A:B')
                    const m = /^([A-Z]+):([A-Z]+)$/.exec(r);
                    if (!m) throw new Error('getRange stand-in: ' + r);
                    return { setNumberFormat: f => { for (let k = colIndex(m[1]); k <= colIndex(m[2]); k++) { if (f === '@') textCols[key].add(k); else textCols[key].delete(k); } } };
                }
                return {
                    setValues: vals => { for (let i = 0; i < nr; i++) { rows[r - 1 + i] = rows[r - 1 + i] || []; for (let j = 0; j < nc; j++) rows[r - 1 + i][c - 1 + j] = store(vals[i][j], c + j); } },
                    setFontWeight: () => {}
                };
            },
            deleteRow: i => rows.splice(i - 1, 1),
            autoResizeColumns: () => {}
        };
    }
    function ss(id) {
        sheets[id] = sheets[id] || { EmailQueue: [] };
        return {
            getSheetByName: n => (sheets[id][n] ? sheetObj(id, n) : null),
            insertSheet: n => { sheets[id][n] = []; return sheetObj(id, n); },
            getSheets: () => Object.keys(sheets[id]).map(n => sheetObj(id, n)),
            getFormUrl: () => null
        };
    }
    const FakeDate = class extends Date {
        constructor(...a) { if (a.length === 0) super(clock.now); else super(...a); }
        static now() { return new Date(clock.now).getTime(); }
    };
    const page = (list, key) => (id, params) => ({ [key]: list(id) });
    const ctx = {
        console: { log: (...a) => logs.push(a.join(' ')), warn: () => {}, error: () => {} },
        Date: FakeDate, JSON, Math, Object, Array, String, Number, RegExp, Error, isNaN, isFinite, parseInt, parseFloat,
        PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in P ? P[k] : null), setProperty: (k, v) => { P[k] = v; } }) },
        SpreadsheetApp: { openById: id => ss(id) },
        MailApp: { getRemainingDailyQuota: () => (P.__quota !== undefined ? P.__quota : 1500), sendEmail: m => sent.push(m) },
        LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
        ScriptApp: {
            getProjectTriggers: () => triggers.map(t => ({ getHandlerFunction: () => t.fn, _t: t })),
            deleteTrigger: x => { const i = triggers.indexOf(x._t); if (i >= 0) triggers.splice(i, 1); },
            newTrigger: fn => { const t = { fn }; const b = { timeBased: () => b, atHour: h => { t.hour = h; return b; }, nearMinute: m => { t.minute = m; return b; }, everyDays: d => { t.days = d; return b; }, create: () => { triggers.push(t); return t; } }; return b; }
        },
        Utilities: {
            formatDate: (d, tz, fmt) => {
                if (tz !== TZ) throw new Error('formatDate stand-in: ' + tz);
                if (fmt === 'yyyy-MM-dd') return nyDate(d);
                if (fmt === 'Z') {   // New York's offset that moment, e.g. "-0500"
                    const name = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'shortOffset' }).formatToParts(d).find(x => x.type === 'timeZoneName').value;
                    const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
                    return m[1] + String(m[2]).padStart(2, '0') + (m[3] || '00');
                }
                throw new Error('formatDate stand-in: ' + fmt);
            }
        },
        ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ setMimeType: () => ({ getContent: () => s }) }) },
        MimeType: { GOOGLE_FORMS: 'forms' },
        DriveApp: {
            getRootFolder: () => ({ getOwner: () => ({ getEmail: () => 'teacher@example.test' }) }),
            getFileById: id => { if (!forms[id]) throw new Error('not found'); return { getMimeType: () => 'forms', getOwner: () => ({ getEmail: () => 'teacher@example.test' }) }; }
        },
        FormApp: {
            openById: id => {
                const f = forms[id];
                return {
                    getTitle: () => f.title, collectsEmail: () => f.collectsEmail !== false, getItems: () => [],
                    getResponses: () => f.emails.map(e => ({ getRespondentEmail: () => e, getItemResponses: () => [] }))
                };
            },
            openByUrl: () => { throw new Error('no url'); }
        },
        Classroom: {
            Courses: {
                get: id => ({ name: classroom[id].name, alternateLink: 'https://classroom.google.com/c/' + id }),
                Students: { list: page(id => classroom[id].students.map(s => ({ userId: s.userId, profile: { emailAddress: s.email, name: { givenName: s.first, fullName: s.first + ' Fake' } } })), 'students') },
                CourseWork: {
                    get: (c, w) => ({ title: classroom[c].work[w].title }),
                    StudentSubmissions: { list: (c, w) => ({ studentSubmissions: Object.entries(classroom[c].work[w].states).map(([userId, state]) => ({ userId, state })) }) }
                }
            }
        }
    };
    vm.createContext(ctx);
    vm.runInContext(SOURCE, ctx, { filename: file });
    return { ctx, sent, logs, triggers, sheets, P, setNow: t => { clock.now = t; } };
}

const results = [];
function check(name, fn) {
    try { const r = fn(); results.push([name, r === true ? 'PASS' : 'FAIL: ' + r]); }
    catch (e) { results.push([name, 'FAIL: ' + (e && e.message)]); }
}
const post = (w, body) => JSON.parse(w.ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
// The plan shape the app sends (i435, behindList.buildMissingPlan): no names, attendance or grades
const PUSHED = '2026-12-10T21:00:00.000Z';
const planBody = extra => ({
    action: 'queue_missing_plan', token: 'test-token', pushedAt: PUSHED,
    classes: [{ classUid: 'cls-1', pushedAt: PUSHED, assignments: [
        { uid: 'a-1', dueDate: '2026-12-10', classroom: [{ courseId: 'C1', courseWorkId: 'W1' }], form: null, formCourse: null, mode: 'auto', excusedEmails: ['b@example.test'], ...(extra || {}) },
        { uid: 'a-2', dueDate: '2026-12-09', classroom: [{ courseId: 'C1', courseWorkId: 'W2' }], form: null, formCourse: null, mode: 'auto', excusedEmails: [] },
        { uid: 'a-3', dueDate: '2026-12-10', classroom: [], form: { formUrl: 'https://docs.google.com/forms/d/FAKEFORM1/edit', formSpreadsheetId: null }, formCourse: null, mode: 'auto', excusedEmails: [] }
    ] }]
});
const CLASSROOM = { C1: { name: 'Fake Engineering 1', students: [
    { userId: 'u1', email: 'a@example.test', first: 'Avery' }, { userId: 'u2', email: 'b@example.test', first: 'Blake' },
    { userId: 'u3', email: 'c@elsewhere.test', first: 'Casey' }, { userId: 'u4', email: 'd@example.test', first: 'Drew' }],
    work: { W1: { title: 'Fake Bridge', states: { u1: 'CREATED', u2: 'CREATED', u3: 'CREATED', u4: 'RETURNED' } },
        W2: { title: 'Fake Tower', states: { u1: 'TURNED_IN', u4: 'CREATED' } } } } };
const FORMS = { FAKEFORM1: { title: 'Fake Form', emails: ['a@example.test'] } };
const FRI_0630 = '2026-12-11T11:30:00.000Z';   // Fri Dec 11, 6:30 AM New York
const SAT_0630 = '2026-12-12T11:30:00.000Z';
const fn = (w, name) => typeof w.ctx[name] === 'function';

// 1. Every self-check in the file
{
    const w = makeWorld({ now: FRI_0630 });
    const names = Object.keys(w.ctx).filter(k => /SelfCheck$/.test(k) && typeof w.ctx[k] === 'function').sort();
    for (const n of names) check(`${n}: ALL OK`, () => { const r = w.ctx[n](); const bad = Object.keys(r).filter(k => r[k] !== true); return bad.length === 0 || 'false: ' + bad.join(', '); });
    check('missingWorkSelfCheck exists', () => fn(w, 'missingWorkSelfCheck') || 'no missingWorkSelfCheck in this file');
}
// 2. doPost queue_missing_plan
{
    const w = makeWorld({ now: FRI_0630 });
    check('doPost: a wrong token is still refused', () => post(w, { ...planBody(), token: 'nope' }).message === 'Unauthorized' || 'reply changed');
    const r1 = post(w, planBody());
    check('doPost: queue_missing_plan is stored', () => (r1.status === 'success' && r1.classesStored === 1) || JSON.stringify(r1));
    const r2 = post(w, planBody());
    const rows = () => ((w.sheets[Object.keys(w.sheets).find(id => w.sheets[id].MissingWorkPlan)] || {}).MissingWorkPlan || []);
    check('doPost: a repeated push overwrites (one row per class)', () => (r2.status === 'success' && rows().length === 2) || 'rows: ' + rows().length);
    check('doPost: the stored plan keeps no name and is dated in New York', () => { const r = rows()[1]; return (r[0] === 'cls-1' && r[2] === '2026-12-10' && !/name/i.test(r[4])) || JSON.stringify(r); });
    const r3 = post(w, planBody({ firstName: 'Fake' }));
    check('doPost: a plan with a name field is refused and nothing changes', () => (r3.status === 'error' && /Nothing was stored/.test(r3.message) && !/firstName/.test(JSON.stringify(rows()))) || JSON.stringify(r3));
    const r4 = post(w, planBody({ extensions: [{ email: 'a@example.test', until: '2026-12-12' }] }));
    check('doPost: an unknown field is ignored and counted', () => (r4.status === 'success' && r4.ignoredFields === 1 && !/extensions/.test(rows()[1][4])) || JSON.stringify(r4));
}
// 3. missingWorkRun
function runWorld(now, mode, extraProps) {
    const w = makeWorld({ now: FRI_0630, props: { MISSING_WORK_MODE: mode, NO_SCHOOL_DAYS: '2026-12-21..2027-01-01', TEST_RECIPIENT: 'teacher@example.test', ...(extraProps || {}) }, classroom: CLASSROOM, forms: FORMS });
    post(w, planBody());
    return w;
}
const tab = (w, n) => { const id = Object.keys(w.sheets).find(k => w.sheets[k][n]); return id ? w.sheets[id][n] : null; };
check('missingWorkRun: OFF sends nothing and writes nothing', () => {
    const w = runWorld(FRI_0630, 'OFF');
    if (!fn(w, 'missingWorkRun')) return 'no missingWorkRun in this file';
    w.ctx.missingWorkRun();
    return (w.sent.length === 0 && !tab(w, 'MissingWorkLog')) || 'sent ' + w.sent.length;
});
check('missingWorkRun: DRY sends nothing, no ledger row, one counts-only log line', () => {
    const w = runWorld(FRI_0630, 'DRY');
    if (!fn(w, 'missingWorkRun')) return 'no missingWorkRun in this file';
    w.ctx.missingWorkRun();
    const log = tab(w, 'MissingWorkLog'), sentTab = tab(w, 'MissingWorkSent');
    return (w.sent.length === 0 && sentTab.length === 1 && log.length === 2 && log[1][1] === 'DRY' && log[1][4] === 1 && !/@/.test(JSON.stringify(log))) || JSON.stringify({ sent: w.sent.length, ledger: sentTab && sentTab.length, log });
});
check('missingWorkRun: LIVE go-live records the old days as baseline, sends today\'s one email, then never repeats', () => {
    const w = runWorld(FRI_0630, 'LIVE');
    if (!fn(w, 'missingWorkRun')) return 'no missingWorkRun in this file';
    w.ctx.missingWorkRun();
    const first = w.sent.slice();
    w.ctx.missingWorkRun();
    const ledger = tab(w, 'MissingWorkSent').slice(1).map(r => r[0] + '|' + r[1] + '|' + r[2]);
    // Due Thu Dec 10: a-1 (u1 missing; u2 excused; u3 outside the domain; u4 returned) and the Form-only a-3 (no roster).
    // a-2 was due Wed Dec 9, so its day was Dec 10: a go-live baseline, not sent.
    const ok = first.length === 1 && first[0].to === 'a@example.test' && first[0].subject === 'Missing work in Fake Engineering 1' &&
        /Fake Bridge \(due Dec 10\): Classroom turn-in/.test(first[0].body) && !('cc' in first[0]) && !('bcc' in first[0]) &&
        w.sent.length === 1 && ledger.includes('a-1|u1|sent') && ledger.includes('a-2|*|baseline') && ledger.includes('__golive__|*|baseline');
    return ok || JSON.stringify({ sent: w.sent.map(m => [m.to, m.subject]), ledger });
});
check('missingWorkRun: TEST sends one sample to the test recipient only, and no ledger row', () => {
    const w = runWorld(FRI_0630, 'TEST');
    if (!fn(w, 'missingWorkRun')) return 'no missingWorkRun in this file';
    w.ctx.missingWorkRun();
    return (w.sent.length === 1 && w.sent[0].to === 'teacher@example.test' && tab(w, 'MissingWorkSent').length === 1) || JSON.stringify(w.sent.map(m => m.to));
});
check('missingWorkRun: a Saturday sends nothing', () => {
    const w = makeWorld({ now: SAT_0630, props: { MISSING_WORK_MODE: 'LIVE' }, classroom: CLASSROOM, forms: FORMS });
    if (!fn(w, 'missingWorkRun')) return 'no missingWorkRun in this file';
    w.ctx.missingWorkRun();
    return (w.sent.length === 0 && !tab(w, 'MissingWorkLog')) || 'sent ' + w.sent.length;
});
check('setupMissingWorkTrigger: one daily trigger near 6:30, and running it twice keeps one', () => {
    const w = makeWorld({ now: FRI_0630 });
    if (!fn(w, 'setupMissingWorkTrigger')) return 'no setupMissingWorkTrigger in this file';
    w.ctx.setupMissingWorkTrigger(); w.ctx.setupMissingWorkTrigger();
    const t = w.triggers.filter(x => x.fn === 'missingWorkRun');
    return (t.length === 1 && t[0].hour === 6 && t[0].minute === 30 && t[0].days === 1) || JSON.stringify(w.triggers);
});

// 4. (v2) Ids that look like numbers
const LONG = ['117000000000000000001', '117000000000000000002', '117000000000000000003', '117000000000000000004'];
const CLASSROOM_LONG = { C1: { ...CLASSROOM.C1,
    students: CLASSROOM.C1.students.map((s, i) => ({ ...s, userId: LONG[i] })),
    work: { W1: { title: 'Fake Bridge', states: { [LONG[0]]: 'CREATED', [LONG[1]]: 'CREATED', [LONG[2]]: 'CREATED', [LONG[3]]: 'RETURNED' } },
        W2: { title: 'Fake Tower', states: { [LONG[0]]: 'TURNED_IN', [LONG[3]]: 'CREATED' } } } } };
const MON_0630 = '2026-12-14T11:30:00.000Z';   // Mon Dec 14, 6:30 AM New York: the catch-up day for Friday's sends
const longWorld = () => {
    const w = makeWorld({ now: FRI_0630, props: { MISSING_WORK_MODE: 'LIVE', NO_SCHOOL_DAYS: '2026-12-21..2027-01-01' }, classroom: CLASSROOM_LONG, forms: FORMS });
    post(w, planBody());
    return w;
};
check('sheet stand-in: a digit-only string in a column that is not plain text comes back as a number (as in Google Sheets)', () => {
    const w = makeWorld({ now: FRI_0630 });
    const sh = w.ctx.SpreadsheetApp.openById('X').insertSheet('T');
    sh.appendRow(['117000000000000000001', 'a-1']);
    const v = sh.getDataRange().getValues()[0];
    return (typeof v[0] === 'number' && String(v[0]) !== '117000000000000000001' && v[1] === 'a-1') || JSON.stringify(v);
});
check('missingWorkRun: LIVE with 21-digit Classroom ids sends Friday, then the catch-up day (Mon) sends nothing', () => {
    const w = longWorld();
    if (!fn(w, 'missingWorkRun')) return 'no missingWorkRun in this file';
    w.ctx.missingWorkRun();
    const fri = w.sent.length;
    w.setNow(MON_0630);
    w.ctx.missingWorkRun();
    const ledger = tab(w, 'MissingWorkSent').slice(1);
    const idCells = ledger.filter(r => r[0] !== '__golive__').map(r => r[1]);
    const ok = fri === 1 && w.sent.length === 1 && idCells.includes(LONG[0]) && idCells.every(v => typeof v === 'string');
    return ok || JSON.stringify({ friday: fri, total: w.sent.length, to: w.sent.map(m => m.to), ids: idCells.map(v => typeof v + ':' + String(v)) });
});
check('doPost: a numeric-looking classUid still overwrites its one row (no pile-up)', () => {
    const w = makeWorld({ now: FRI_0630 });
    const body = () => { const b = planBody(); b.classes[0].classUid = '123456789012345678901'; return b; };
    post(w, body()); post(w, body()); post(w, body());
    const rows = tab(w, 'MissingWorkPlan');
    return (rows.length === 2 && rows[1][0] === '123456789012345678901') || JSON.stringify(rows.map(r => [typeof r[0], String(r[0])]));
});
check('missingWorkRun: a ledger that already holds an id stored as a number makes LIVE send nothing, and the log counts it', () => {
    const w = longWorld();
    if (!fn(w, 'missingWorkRun')) return 'no missingWorkRun in this file';
    w.ctx.missingWorkRun();   // Friday: creates the tabs (and, in v2, the text format), sends one
    tab(w, 'MissingWorkSent').push(['a-9', 117000000000000000000, 'sent', 'x']);   // a cell Sheets had already turned into a number
    w.setNow(MON_0630);
    const before = w.sent.length;
    w.ctx.missingWorkRun();
    const log = tab(w, 'MissingWorkLog');
    const last = log[log.length - 1];
    return (w.sent.length === before && last[last.length - 1] === 1) || JSON.stringify({ sentMonday: w.sent.length - before, lastLog: last });
});

let failed = 0;
for (const [n, r] of results) { console.log((r === 'PASS' ? 'PASS  ' : 'FAIL  ') + n + (r === 'PASS' ? '' : '\n      ' + r.slice(6))); if (r !== 'PASS') failed++; }
console.log(`\n${results.length - failed} passed, ${failed} failed (${file.split('/').pop()})`);
process.exit(failed ? 1 : 0);
